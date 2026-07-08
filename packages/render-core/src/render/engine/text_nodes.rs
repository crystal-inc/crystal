use std::collections::HashSet;

use crate::render::text::{CachedText, TextStroke, caret_rect_for as caret_rect_query, effective_layout_box, layout_text, override_text_data, override_text_hash, pm_pos_at_point as pm_pos_at_point_query, selection_rects_for as selection_rects_query, serialize_layout_snapshot, text_extents as text_extents_query};
use crate::scene::paint_data::{AutoResize, Paint as PaintData, VerticalAlign};
use crate::scene::shape::{Kind, PropValue};
use crate::text::doc::TextData;
use crate::text::fonts::measure_label_width;
use crate::tiles::grid::{Bounds, tile_baked_world_rect};
use super::tile_space::visible_interest_rects;
use super::tiles::update_subtree_tiles;
use super::RenderState;

/// TEXT-LAYOUT PRE-PASS (B.1) — the SPEED MECHANISM. Walk the pool for
/// `Kind::Text` nodes and lay out (EXPENSIVE: HarfBuzz + ICU) any whose cache is
/// missing or stale, caching the result keyed by node id. Runs ONCE per
/// `render()` BEFORE the tile walk (mirrors `decode_referenced_assets` /
/// `snapshot_referenced_variants`), so the subsequent paint takes a read-only
/// `&CachedText` provider and NEVER lays out.
///
/// STALENESS is precise: re-lay-out only when the node's text version
/// (`pool.version_of`, bumped per text upsert) diverges from the cached version,
/// OR its layout box width (`shape.w`, which drives wrapping) changed. So
/// editing one text node re-lays-out only that node — not the whole scene.
///
/// Entries for ids no longer in the pool (removed / replaced) are dropped so the
/// cache doesn't grow unbounded across edits.
///
/// TEXT IS ALWAYS LAID OUT — no greeking, no LOD cull. Every text node is laid
/// out and painted as real glyphs at every zoom; there is no gray-bar fallback
/// and no sub-pixel skip. At extreme zoom-out a glyph just collapses into a cheap
/// sub-pixel smudge (Skia clips it to a couple of device px), exactly like a
/// resolution-independent renderer — never replaced by a box. Layout is cached on
/// the version/box key (scale-independent), so zooming never re-lays-out; only a
/// content / box-size edit does.
/// BLOK 3.1: hard per-frame cap on text (re)layouts — the deterministic
/// backstop under the shared S1 deadline. A zoom-to-fit that brings a big doc's
/// whole text set on-screen at once lays out at most this many nodes per frame
/// and DEFERS the rest (the frame reports Partial via `deferred_bake_ids`, the
/// loop stays awake, later frames drain). Deferred nodes paint no glyphs for
/// the frames they wait (FOUT-style, like a font mid-load); when their layout
/// lands, their tiles are re-dirtied so the textless bakes are overwritten.
pub const MAX_TEXT_LAYOUTS_PER_FRAME: u32 = 64;

/// B#22 PROGRESS GUARANTEE: even when the shared S1 deadline is already spent
/// (earlier passes ate the whole frame budget), lay out at least this many
/// nodes — otherwise a heavy frame could defer EVERYTHING every frame and the
/// drain would never converge (perpetual Partial, text never appearing).
pub(super) const MIN_TEXT_LAYOUT_PROGRESS: u32 = 8;

/// BLOK 3b(i) — COST-AWARE bound on the min-progress guarantee. Min-progress is
/// a CONVERGENCE guarantee, not a license to spend unbounded time: eight
/// pathological nodes (10k+ glyphs each) would otherwise eat several frames'
/// worth of wall clock inside one frame. Past this many ms BEYOND the deadline
/// the loop yields even under the 8-node floor — at least ONE node lays out per
/// frame regardless (the pre-check runs before each job, so job #1 always
/// runs), which keeps the drain converging, just spread over more frames.
pub(super) const MIN_PROGRESS_HARD_EXTRA_MS: f64 = 24.0;

pub(super) fn layout_text_nodes(state: &mut RenderState, deadline_ms: f64, now_ms: impl Fn() -> f64) {
    // O(1) SHORT-CIRCUIT: no text nodes → nothing to lay out. Drop any lingering
    // cache (equivalent to the `retain` against an empty live set below) and skip
    // the O(N) pool scan. The pool keeps `text_count` incrementally on delta apply,
    // so a text-free scene (flat-100k) pays nothing here.
    if state.pool.text_count() == 0 {
        if !state.text_layout.is_empty() {
            state.text_layout.clear();
        }
        return;
    }
    // VISIBLE-SET CULL: shape a text node only when a tile containing it paints —
    // never all text every frame. Ours used to
    // scan the WHOLE text bucket each frame (O(all text)): the profiler measured
    // 5000 scanned / 0 laid-out / 6.6 ms during a pure PAN — pure scan for nothing.
    // Now we lay out ONLY text whose tiles are (re)baked this frame: the ids the
    // grid placed in the INTEREST tile range (visible ∪ overscan ring — the same
    // range `bake_effect_leaves` bakes against), filtered to text. An off-screen
    // text node is not laid out (and its cache entry is dropped below) until it
    // re-enters the ring — exactly the "shape it when its tile paints" model.
    // The staleness key (version + effective box) is UNCHANGED; only the candidate
    // SET shrank from all-text to visible-text, so a re-entering node re-lays-out
    // (a cache miss), re-shaped on first paint.
    //
    // The candidate query goes through WORLD space, not per bake-device tile. The
    // grid is indexed at `CANONICAL_INDEX_FACTOR` (scale-invariant), so a bake-scale
    // tile key only coincides with the index at scale 1: `ids_in(tile)` hits at 1×
    // but MISSES at any zoom (the profiler measured `text_nodes_scanned = 0` → text
    // blanking out on zoom-in). `ids_in_world` — the same call `staleness` +
    // `compose` use — converts a world rect to canonical tiles internally, so it
    // finds the visible text at EVERY zoom. One query over the interest range's
    // world footprint (candidate SUPERSET, like `bake_effect_leaves`: over-inclusive
    // by a canonical cell is harmless; never under-inclusive, so no visible text is
    // missed).
    let bake_vp = state.bake_viewport();
    let (_, interest) = visible_interest_rects(&bake_vp);
    let mut visible: std::collections::HashSet<u32> = std::collections::HashSet::new();
    if !interest.is_empty() {
        let factor = bake_vp.factor();
        let tl = tile_baked_world_rect((interest.min_col, interest.min_row), factor);
        let br = tile_baked_world_rect((interest.max_col, interest.max_row), factor);
        let world = Bounds {
            x: tl.x,
            y: tl.y,
            w: (br.x + br.w) - tl.x,
            h: (br.y + br.h) - tl.y,
        };
        for id in state.grid.ids_in_world(&world) {
            if state.pool.get(id).is_some_and(|s| s.text.is_some()) {
                visible.insert(id);
            }
        }
    }

    // Build the layout inputs for the VISIBLE text only (immutable pool borrow),
    // then build/refresh entries below (mutable cache borrow) — the two borrows
    // don't overlap. version + effective box are the staleness key.
    // B.9: the v1 single text stroke (decision D15) is the FIRST visible stroke,
    // extracted from the node's `Shape.strokes` (width + solid color). A gradient
    // stroke on text is out of v1 scope — only `Paint::Solid` contributes a color;
    // a non-solid first visible stroke yields `None` (no stroke painted). The stroke
    // rides the node's text version (`version_of` bumps on any node edit, incl. a
    // stroke change), so the existing staleness key already re-lays-out when the
    // stroke changes — no extra key needed.
    let jobs: Vec<(u32, u64, f32, f32, Option<TextStroke>)> = visible
        .iter()
        .filter_map(|&id| state.pool.get(id).map(|s| (id, s)))
        // The EFFECTIVE layout width (auto-resize aware), not the raw box width:
        // auto-width nodes hug content (lay out unbounded). Keying staleness on
        // this means toggling auto-width re-lays-out. The box HEIGHT (B.8) drives
        // the truncation height-fit budget, so it's part of the staleness key too.
        .map(|(id, s)| {
            let mode = s.text.as_ref().map(|t| t.auto_resize).unwrap_or_default();
            let stroke = s
                .strokes
                .iter()
                .find(|st| st.visible && st.width > 0.0)
                .and_then(|st| match &st.paint {
                    PaintData::Solid { rgba } => Some(TextStroke {
                        width: st.width,
                        color: *rgba,
                        position: st.position,
                    }),
                    _ => None,
                });
            // LIVE-RESIZE RE-WRAP: while a resize/scale gesture is in flight the
            // renderer writes a per-id box override (`set_modifier_box`) every frame
            // with the live width/height — the committed `Shape` is untouched until
            // commit. Lay out at the EFFECTIVE box (modifier wins when active) so the
            // paragraph re-wraps to the dragged width per frame instead of staying
            // wrapped to the stale committed width. `effective_layout_box` also folds
            // in the auto-resize mode (auto-width still hugs content). The effective
            // dims are part of the staleness key below, so each frame's new modifier
            // box re-lays-out the node (single text node per frame — cheap).
            let (box_w, box_h) =
                effective_layout_box(mode, (s.w, s.h), state.modifiers.box_dims(id));
            (id, state.pool.version_of(id), box_w, box_h, stroke)
        })
        .collect();

    // TEXT PRE-PASS INSTRUMENTATION: the scan count (every text node iterated) — the
    // O(N) cost driver, set once here regardless of how many actually re-lay-out.
    crate::metrics::set_text_scanned(jobs.len() as u32);

    // Drop cache entries for text NOT visible this frame (off-screen or removed) —
    // the cache now tracks the working set, re-laid-out on re-entry (the cache
    // never holds shaped text for shapes it isn't painting). The deferred set
    // follows the same working-set rule (an off-screen deferred node re-enters
    // as a plain cache miss).
    state.text_layout.retain(|id, _| visible.contains(id));
    state.deferred_text_ids.retain(|id| visible.contains(id));

    // Text nodes whose laid-out glyphs OVERFLOW their box (`total_height > box_h`) need
    // their grid tile-range re-derived to cover the overflow — the range built by
    // `update_subtree_tiles` used the box (the layout didn't exist yet), so the tiles
    // BELOW the box exclude the node and the paint walk prunes it there → the bottom of
    // the text ragged-cuts. Collected here, re-indexed AFTER the layout loop (below) —
    // before this frame's schedule is built, so the overflow tiles bake this frame.
    let mut reindex_overflow: Vec<u32> = Vec::new();
    // BLOK 3.1 BUDGET: hard cap + the shared S1 deadline. Past either, remaining
    // cache-miss jobs are DEFERRED — recorded so (a) this frame reports Partial
    // (the render loop stays awake to drain), (b) when a deferred node's layout
    // finally lands, its tiles are re-dirtied (they may have baked TEXTLESS in
    // the waiting frames — the same overwrite-in-place model as a LOD flip).
    let mut laid_out_this_frame: u32 = 0;
    let mut over_budget = false;
    for (id, version, box_w, box_h, stroke) in jobs {
        // Skip a fresh, same-box entry — the cache is hot for this node. Height is
        // part of the key so resizing a truncated box re-fits the ellipsis.
        if let Some(cached) = state.text_layout.get(&id) {
            if cached.version == version && cached.box_w == box_w && cached.box_h == box_h {
                continue;
            }
        }
        if over_budget
            || laid_out_this_frame >= MAX_TEXT_LAYOUTS_PER_FRAME
            || (laid_out_this_frame >= MIN_TEXT_LAYOUT_PROGRESS && now_ms() >= deadline_ms)
            || (laid_out_this_frame >= 1
                && now_ms() >= deadline_ms + MIN_PROGRESS_HARD_EXTRA_MS)
        {
            over_budget = true;
            state.deferred_text_ids.insert(id);
            state.deferred_bake_ids.push(id); // force Partial → the loop drains
            continue;
        }
        // (Re)lay-out: EXPENSIVE, paid here ONCE, never per tile.
        let Some(shape) = state.pool.get(id) else {
            continue;
        };
        let Some(text) = shape.text.as_ref() else {
            continue;
        };
        // INSTRUMENTATION: count only nodes that reach the actual layout (cache-miss).
        crate::metrics::bump_text_laid_out();
        laid_out_this_frame += 1;
        let cached = layout_text(&state.fonts, text, box_w, box_h, version, stroke);
        let overflows = cached.total_height > box_h;
        state.text_layout.insert(id, cached);
        // A previously-DEFERRED node caught up: its tiles may hold textless
        // bakes from the waiting frames — re-derive + dirty its range so the
        // glyphs paint (grid.update dirties even an unchanged range).
        if state.deferred_text_ids.remove(&id) || overflows {
            reindex_overflow.push(id);
        }
    }
    // Re-derive the grid range for any overflowing text NOW (layout is cached, so
    // `update_subtree_tiles` reads the glyph extent via `text_extent_height`), before
    // the schedule is built — so the overflow tiles are scheduled + painted this frame.
    for id in reindex_overflow {
        update_subtree_tiles(state, id);
    }
}


/// CP-D — TEXT-OVERRIDE LAYOUT PRE-PASS. For every instance carrying a characters
/// override, walk its variant subtree for text nodes bound to a `characters` def
/// (slot 1) and lay out the instance's override STRING ONCE — in the node's BASE
/// style (`override_text_data`) — keyed `(node_id, override_text_hash)`. The per-tile
/// paint walk then blits that cached layout (inside the instance's override lens)
/// instead of the node's own base text; a miss falls back to the base layout, so an
/// un-overridden node is unchanged.
///
/// Runs AFTER `layout_text_nodes` (it needs no base layout — the base STYLE comes
/// straight off the node's `TextData`) and BEFORE the tile walk. STALENESS mirrors the
/// base pass: a `(node, hash)` entry re-lays-out only when the node's version or
/// effective box changed (the string is IN the key, so a different override is a
/// distinct entry). Entries no longer referenced this frame — instance deleted, value
/// changed to a different string, or the ref/def dropped — are pruned, so the cache
/// tracks the live override set.
pub(super) fn layout_override_text_nodes(state: &mut RenderState) {
    // O(1) SHORT-CIRCUIT: no instances OR no text → no characters override possible.
    if state.pool.instance_count() == 0 || state.pool.text_count() == 0 {
        if !state.text_override_layout.is_empty() {
            state.text_override_layout.clear();
        }
        return;
    }

    /// One override-layout job — owned so no pool borrow is held across the layout.
    struct Job {
        node: u32,
        hash: u64,
        data: TextData,
        box_w: f32,
        box_h: f32,
        version: u64,
        stroke: Option<TextStroke>,
    }
    let mut jobs: Vec<Job> = Vec::new();
    // Every `(node, hash)` referenced this frame — retention set (prunes stale keys).
    let mut seen: HashSet<(u32, u64)> = HashSet::new();

    let instance_ids: Vec<u32> = state.pool.instance_ids().collect();
    for iid in instance_ids {
        let Some(inst) = state.pool.get(iid) else { continue };
        let Some(vid) = inst.instance_variant else { continue };
        let Some(props) = inst.component_props.as_deref() else { continue };
        // Only an instance carrying at least one Text value can override characters
        // (a Text PropValue is produced ONLY by a text/characters property).
        if !props.iter().any(|(_, v)| matches!(v, PropValue::Text(_))) {
            continue;
        }
        // Walk the variant subtree (iterative DFS, hop-capped like `collect_referenced_defids`).
        let mut stack: Vec<u32> = vec![vid];
        let mut hops = 0usize;
        while let Some(nid) = stack.pop() {
            hops += 1;
            if hops > 10_000 {
                break;
            }
            let Some(n) = state.pool.get(nid) else { continue };
            stack.extend(state.pool.children_of(nid).iter().copied());
            if !matches!(n.kind, Kind::Text) {
                continue;
            }
            // The text node's `characters` ref (slot 1) → the instance's Text value.
            let Some(char_def) = n.component_prop_refs.and_then(|r| r[1]) else { continue };
            let Some(PropValue::Text(s)) =
                props.iter().find(|(d, _)| *d == char_def).map(|(_, v)| v)
            else {
                continue;
            };
            let hash = override_text_hash(s);
            let key = (nid, hash);
            seen.insert(key);

            let Some(text) = n.text.as_ref() else { continue }; // no base style — skip gracefully
            let mode = text.auto_resize;
            let (box_w, box_h) = effective_layout_box(mode, (n.w, n.h), None);
            let version = state.pool.version_of(nid);
            // Skip a fresh, same-box entry — the override is hot for this (node, string).
            if let Some(cached) = state.text_override_layout.get(&key) {
                if cached.version == version && cached.box_w == box_w && cached.box_h == box_h {
                    continue;
                }
            }
            let Some(data) = override_text_data(text, s) else { continue };
            let stroke = n
                .strokes
                .iter()
                .find(|st| st.visible && st.width > 0.0)
                .and_then(|st| match &st.paint {
                    PaintData::Solid { rgba } => Some(TextStroke {
                        width: st.width,
                        color: *rgba,
                        position: st.position,
                    }),
                    _ => None,
                });
            jobs.push(Job { node: nid, hash, data, box_w, box_h, version, stroke });
        }
    }

    // Prune entries no longer referenced (instance removed, value changed, ref dropped).
    state.text_override_layout.retain(|k, _| seen.contains(k));

    // (Re)lay-out the collected jobs. `state.fonts` (shared) + `state.text_override_layout`
    // (mut) are disjoint fields; `layout_text` returns an owned `CachedText` so the
    // borrows don't overlap.
    for job in jobs {
        let cached = layout_text(&state.fonts, &job.data, job.box_w, job.box_h, job.version, job.stroke);
        state.text_override_layout.insert((job.node, job.hash), cached);
    }
}


/// The node's vertical-align shift in node-local paint space — identical to the
/// paint walk's `v_offset` (only a FIXED-box node distributes slack; auto modes
/// hug content so it's a no-op). Reads the cached `total_height`, no layout.
fn text_v_offset(state: &RenderState, id: u32, cached: &CachedText) -> f32 {
    let Some(shape) = state.pool.get(id) else {
        return 0.0;
    };
    match shape.text.as_ref().map(|t| t.auto_resize) {
        Some(AutoResize::Fixed) => {
            match shape.text.as_ref().map(|t| t.vertical_align).unwrap_or_default() {
                VerticalAlign::Top => 0.0,
                VerticalAlign::Middle => ((shape.h - cached.total_height) / 2.0).max(0.0),
                VerticalAlign::Bottom => (shape.h - cached.total_height).max(0.0),
            }
        }
        _ => 0.0,
    }
}


impl RenderState {
    /// Caret rect (packed `[x, y, height]`) for node-level PM `pm_pos` against text
    /// node `id`'s cached layout, node-local with `v_offset` folded in. A cache
    /// miss returns `[0, 0, 0]`.
    pub fn caret_rect_for(&self, id: u32, pm_pos: u32) -> [f32; 3] {
        if let Some(cached) = self.text_layout.get(&id) {
            let (x, y, h) = caret_rect_query(cached, pm_pos);
            let v = text_v_offset(self, id, cached);
            [x, y + v, h]
        } else {
            [0.0, 0.0, 0.0]
        }
    }

    /// Selection rects for node-level PM range `from..to` against text node `id`'s
    /// cached layout. Returns a length-prefixed LE buffer: `u32 rect_count`, then
    /// `rect_count × [f32 x, f32 y, f32 w, f32 h]` — each rect node-local with
    /// `v_offset` folded in. A cache miss / collapsed range yields a zero count.
    pub fn selection_rects_for(&self, id: u32, from: u32, to: u32) -> Vec<u8> {
        let mut buf = Vec::new();
        if let Some(cached) = self.text_layout.get(&id) {
            let rects = selection_rects_query(cached, from, to);
            let v = text_v_offset(self, id, cached);
            buf.extend_from_slice(&(rects.len() as u32).to_le_bytes());
            for (x, y, w, h) in rects {
                buf.extend_from_slice(&x.to_le_bytes());
                buf.extend_from_slice(&(y + v).to_le_bytes());
                buf.extend_from_slice(&w.to_le_bytes());
                buf.extend_from_slice(&h.to_le_bytes());
            }
        } else {
            buf.extend_from_slice(&0u32.to_le_bytes());
        }
        buf
    }

    /// Node-local PAINT point `(x, y)` → nearest node-level PM position for text
    /// node `id`. The `v_offset` is subtracted before the query so the result
    /// round-trips with `caret_rect_for`. A cache miss returns 0.
    pub fn pm_pos_at_point(&self, id: u32, x: f32, y: f32) -> u32 {
        if let Some(cached) = self.text_layout.get(&id) {
            let v = text_v_offset(self, id, cached);
            pm_pos_at_point_query(cached, x, y - v)
        } else {
            0
        }
    }

    /// Serialize the minimal layout snapshot for text node `id` (a length-prefixed
    /// per-line + per-run binary buffer C.3 decodes into a `LayoutResult`). A cache
    /// miss / no source text yields an empty buffer.
    pub fn text_layout_snapshot(&self, id: u32) -> Vec<u8> {
        match (self.text_layout.get(&id), self.pool.get(id)) {
            (Some(cached), Some(shape)) => match shape.text.as_ref() {
                Some(text) => serialize_layout_snapshot(cached, text),
                None => Vec::new(),
            },
            _ => Vec::new(),
        }
    }

    /// Laid-out extents (packed `[content_width, total_height]`) for text node
    /// `id`'s cached layout. A cache miss returns `[0, 0]`.
    pub fn text_extents(&self, id: u32) -> [f32; 2] {
        match self.text_layout.get(&id) {
            Some(cached) => {
                let (w, h) = text_extents_query(cached);
                [w, h]
            }
            None => [0.0, 0.0],
        }
    }

    /// Rendered width of the UTF-8 label string measured with the bundled Inter at
    /// `font_size` (device units). Single-line advance width via `SkFont::measure_str`
    /// — no SkParagraph layout. Returns 0.0 on a non-positive `font_size` or a
    /// missing bundled Inter typeface.
    pub fn measure_label(&self, text: &str, font_size: f32) -> f32 {
        self.fonts
            .inter_typeface()
            .map(|tf| measure_label_width(tf, text, font_size))
            .unwrap_or(0.0)
    }

}
