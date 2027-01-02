use super::resource_needs::BaseTextPlan;
use super::tiles::update_subtree_tiles;
use super::{RenderState, TextLayoutCache};
#[cfg(debug_assertions)]
use crate::diagnostics::{self, Pass, PassGuard, Phase, PhaseTimer};
use crate::render::text::{
    caret_rect_for as caret_rect_query, effective_layout_box, layout_text,
    measure_text_layout_payload, outline_text_layout_payload,
    pm_pos_at_point as pm_pos_at_point_query, selection_rects_for as selection_rects_query,
    serialize_layout_snapshot, snapshot_text_layout_payload, text_paint_extent,
    text_vertical_offset, CachedText, TextStroke, TEXT_LAYOUT_METRICS_BYTES,
};
use crate::scene::modifiers::Modifiers;
use crate::scene::paint_data::Paint as PaintData;
use crate::scene::shapes_pool::ShapeSource;
use crate::text::fonts::{measure_label_width, FontStore};

/// TEXT-LAYOUT PRE-PASS (B.1): the SPEED MECHANISM. Walk the pool for
/// `Kind::Text` nodes and lay out (EXPENSIVE: HarfBuzz + ICU) any whose cache is
/// missing or stale, caching the result keyed by node id. Runs ONCE per
/// `render()` BEFORE the tile walk (mirrors `decode_referenced_assets` /
/// `snapshot_referenced_variants`), so the subsequent paint takes a read-only
/// `&CachedText` provider and NEVER lays out.
///
/// STALENESS is precise: re-lay-out only when the node's text version
/// (`pool.text_version`, changed only by layout-bearing inputs) diverges from the cached version,
/// OR its layout box width (`shape.w`, which drives wrapping) changed. So
/// editing one text node re-lays-out only that node, not the whole scene.
///
/// Entries for ids no longer in the pool (removed / replaced) are dropped so the
/// cache doesn't grow unbounded across edits.
///
/// TEXT IS ALWAYS LAID OUT: no greeking, no LOD cull. Every text node is laid
/// out and painted as real glyphs at every zoom; there is no gray-bar fallback
/// and no sub-pixel skip. At extreme zoom-out a glyph just collapses into a cheap
/// sub-pixel smudge (Skia clips it to a couple of device px), exactly like a
/// resolution-independent renderer, never replaced by a box. Layout is cached on
/// the version/box key (scale-independent), so zooming never re-lays-out; only a
/// content / box-size edit does.
/// BLOK 3.1: hard per-frame cap on text (re)layouts; the deterministic
/// backstop under the shared S1 deadline. A zoom-to-fit that brings a big doc's
/// whole text set on-screen at once lays out at most this many nodes per frame
/// and DEFERS the rest (the frame reports Partial via `deferred_bake_ids`, the
/// loop stays awake, later frames drain). Deferred nodes paint no glyphs for
/// the frames they wait (FOUT-style, like a font mid-load); when their layout
/// lands, their tiles are re-dirtied so the textless bakes are overwritten.
pub const MAX_TEXT_LAYOUTS_PER_FRAME: u32 = 64;

/// B#22 PROGRESS GUARANTEE: even when the shared S1 deadline is already spent
/// (earlier passes ate the whole frame budget), lay out at least this many
/// nodes; otherwise a heavy frame could defer EVERYTHING every frame and the
/// drain would never converge (perpetual Partial, text never appearing).
pub(super) const MIN_TEXT_LAYOUT_PROGRESS: u32 = 8;

/// BLOK 3b(i): COST-AWARE bound on the min-progress guarantee. Min-progress is
/// a CONVERGENCE guarantee, not a license to spend unbounded time: eight
/// pathological nodes (10k+ glyphs each) would otherwise eat several frames'
/// worth of wall clock inside one frame. Past this many ms BEYOND the deadline
/// the loop yields even under the 8-node floor, at least ONE node lays out per
/// frame regardless (the pre-check runs before each job, so job #1 always
/// runs), which keeps the drain converging, just spread over more frames.
pub(super) const MIN_PROGRESS_HARD_EXTRA_MS: f64 = 24.0;

/// Canonical layout and derived Fill preparation spend the same work units.
pub(super) struct TextPreparationBudget {
    pub spent: u32,
    pub deadline_ms: f64,
    pub max_work: u32,
    pub min_progress: u32,
    pub hard_extra_ms: f64,
}

impl TextPreparationBudget {
    pub fn admit(&mut self, now: f64) -> bool {
        if self.spent >= self.max_work
            || (self.spent >= self.min_progress && now >= self.deadline_ms)
            || (self.spent >= 1 && now >= self.deadline_ms + self.hard_extra_ms)
        {
            return false;
        }
        self.spent += 1;
        true
    }
}

/// The per-node layout INPUTS for text node `id`: the staleness key + the single
/// v1 stroke that BOTH the render pre-pass (`layout_text_nodes`) and the offscreen
/// export (`RenderState::export_node`) feed into `layout_text`. ONE definition so
/// the two call sites can never drift.
///
/// Returns `None` when `id` is not a text node (no `TextData`), so a caller can
/// `filter_map` over a candidate set. `version` is the node's text-input revision;
/// `(box_w, box_h)` is the EFFECTIVE layout box (auto-resize aware + honoring an
/// active resize-gesture modifier box); `stroke` is the FIRST visible `width > 0`
/// stroke whose paint is `Solid` (a non-solid or absent stroke yields `None`, so no
/// stroke is painted: B.9 / D15).
pub(super) fn text_layout_job(
    pool: &dyn ShapeSource,
    modifiers: &Modifiers,
    id: u32,
) -> Option<(u64, f32, f32, Option<TextStroke>)> {
    let s = pool.get(id)?;
    let text = s.text.as_ref()?;
    let mode = text.auto_resize;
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
    let (box_w, box_h) = effective_layout_box(mode, (s.w, s.h), modifiers.box_dims(id));
    Some((pool.text_version(id), box_w, box_h, stroke))
}

/// Scene upserts version all text inputs (including stroke); fonts explicitly
/// evict affected entries. Camera scale/DPR are deliberately absent from this key.
fn layout_is_current(
    pool: &dyn ShapeSource,
    modifiers: &Modifiers,
    id: u32,
    cached: &CachedText,
) -> bool {
    text_layout_job(pool, modifiers, id).is_some_and(|(version, box_w, box_h, _)| {
        cached.version == version && cached.box_w == box_w && cached.box_h == box_h
    })
}

/// ONE budgeted text-layout batch: the candidate ids, where the layouts land, and
/// the budget that bounds the work. A params struct because the loop has FIVE stop
/// conditions: a positional argument list would let a caller silently swap two
/// budget numbers, and the whole point of this type is that the render pre-pass and
/// the offscreen export spend text layout under the SAME rules.
pub(super) struct TextLayoutBatch<'a> {
    /// The ids to consider, in priority order. Non-text ids are tolerated (skipped).
    pub candidates: &'a [u32],
    /// Where a fresh layout lands. Deliberately NOT `hot`: the render pre-pass reads
    /// its live cache while writing a staging map, so one batch never sees its own
    /// output (and the borrow checker keeps that honest).
    pub destination: &'a mut TextLayoutCache,
    /// Absolute deadline on the caller's clock.
    pub deadline_ms: f64,
    /// Hard cap on layouts in this batch, whatever the clock says.
    pub max_layouts: u32,
    /// Lay out at least this many before the deadline may stop the loop. The render
    /// pre-pass passes `MIN_TEXT_LAYOUT_PROGRESS`; the export passes
    /// `EXPORT_TEXT_LAYOUTS_PER_STEP` (it keeps its own queue, so it needs only a
    /// progress guarantee). Past a SPENT deadline this is also the ceiling, the
    /// gate below fires the moment `laid_out` reaches it, which is what makes it
    /// the caller's indivisible unit of text, not `max_layouts`.
    pub min_progress: u32,
    /// Past `deadline_ms + this`, stop even under `min_progress`, but never before
    /// ONE node has been laid out, so the drain always converges.
    pub hard_extra_ms: f64,
}

/// What a batch spent, what it pushed out, and what needs re-indexing after it.
pub(super) struct TextLayoutBatchResult {
    /// How many entries of `candidates` were consumed, so a caller resumes by
    /// slicing `candidates[consumed..]`. Cache hits and non-text ids count as
    /// consumed. Once the budget is spent this FREEZES: every later entry is
    /// re-examined on the next batch, so nothing can be skipped by a resume.
    pub consumed: usize,
    /// Ids the budget pushed out: real cache misses that were NOT laid out. A hot
    /// or non-text id in the tail is not here (it needs no work), which is exactly
    /// what the render pre-pass records as "tiles may hold a TEXTLESS bake".
    pub deferred: Vec<u32>,
    /// Ids laid out whose painted marks escape their box in ANY direction: a
    /// swash past the right edge, a slant, a negative left side bearing, ink
    /// above the origin, a block or an authored underline below it.
    pub overflowed: Vec<u32>,
    /// How many candidates this batch actually laid out (cache misses that got
    /// through the budget gates).
    ///
    /// REPORTED rather than counted into `FrameMetrics` here, because this loop
    /// has two callers and only one of them is a frame. `reset_frame_metrics()`
    /// runs in `render()` alone, and `export_step` runs BETWEEN frames, so an
    /// export bumping the shared counter would pile its layouts onto the last
    /// frame's tally and make `laid_out` exceed `scanned`, falsifying the relation
    /// the wasm frame-metrics wire documents. The frame pre-pass adds this to the
    /// counter; the export does not.
    pub laid_out: u32,
}

/// The BUDGETED LAYOUT LOOP, shared by the render pre-pass and the offscreen export.
/// Walks `candidates`, lays out every stale one into `batch.destination`, and stops
/// on the first of FIVE conditions: the cap, the deadline once `min_progress` is
/// met, the hard extra past that deadline, the end of the candidates, or nothing
/// left to do. Everything the caller must react to comes back in the result; this
/// function touches no `RenderState`, so it is callable off the on-screen camera.
///
/// `hot` is the cache consulted for a still-valid entry (version + box match), so an
/// already-laid-out node costs one hash lookup.
#[cfg(test)]
pub(super) fn layout_text_batch(
    pool: &dyn ShapeSource,
    fonts: &FontStore,
    modifiers: &Modifiers,
    hot: &TextLayoutCache,
    batch: TextLayoutBatch<'_>,
    now_ms: impl Fn() -> f64,
) -> TextLayoutBatchResult {
    layout_text_batch_with_paints(
        pool,
        fonts,
        &crate::render::images::EmptyImageProvider,
        modifiers,
        hot,
        batch,
        now_ms,
    )
}

pub(super) fn layout_text_batch_with_paints(
    pool: &dyn ShapeSource,
    fonts: &FontStore,
    images: &dyn crate::render::images::ImageProvider,
    modifiers: &Modifiers,
    hot: &TextLayoutCache,
    batch: TextLayoutBatch<'_>,
    now_ms: impl Fn() -> f64,
) -> TextLayoutBatchResult {
    #[cfg(debug_assertions)]
    let _function_scope = crate::diagnostics::functions::Scope::enter(
        crate::diagnostics::functions::Function::TextBatch,
    );
    // CONVERGENCE PRECONDITION. A batch that is allowed to lay out nothing returns
    // `consumed == 0` on a blown deadline (gate 2 fires at `laid_out == 0`), so a
    // caller draining until `consumed == candidates.len()` would spin forever. Both
    // budgets must admit at least one layout: asserted HERE, at the definition, so it
    // binds every caller rather than only the one in view.
    debug_assert!(
        batch.max_layouts >= 1 && batch.min_progress >= 1,
        "a batch that can lay out nothing cannot converge"
    );

    let mut laid_out: u32 = 0;
    let mut consumed = 0usize;
    let mut deferred = Vec::new();
    let mut overflowed = Vec::new();
    let mut over_budget = false;
    let mut admission = TextPreparationBudget {
        spent: 0,
        deadline_ms: batch.deadline_ms,
        max_work: batch.max_layouts,
        min_progress: batch.min_progress,
        hard_extra_ms: batch.hard_extra_ms,
    };

    for (i, &nid) in batch.candidates.iter().enumerate() {
        #[cfg(debug_assertions)]
        let prepare_timer = PhaseTimer::start(Phase::Prepare);
        // `consumed` advances only while the budget holds. Past it the resume point
        // is frozen at the FIRST deferred id, so a caller slicing `[consumed..]`
        // re-examines the tail (hot / non-text entries there cost one lookup) and
        // can never skip a node that still owes a layout.
        let Some((version, box_w, box_h, stroke)) = text_layout_job(pool, modifiers, nid) else {
            // Not a text node. Nothing to lay out and nothing to defer.
            if !over_budget {
                consumed = i + 1;
            }
            continue;
        };
        // Skip a fresh, same-box entry: the cache is hot for this node. Height is
        // part of the key so resizing a truncated box re-fits the ellipsis. Checked
        // BEFORE the budget so a hot node is never reported as deferred: it owes no
        // work, and marking it would tell the caller its tiles hold a textless bake.
        #[cfg(debug_assertions)]
        diagnostics::cache_lookup(
            || hot.get(&nid).map(|c| (c.version, c.box_w, c.box_h)),
            version,
            box_w,
            box_h,
        );
        if let Some(cached) = hot.get(&nid) {
            if cached.version == version && cached.box_w == box_w && cached.box_h == box_h {
                if !over_budget {
                    consumed = i + 1;
                }
                continue;
            }
        }
        if over_budget {
            deferred.push(nid);
            continue;
        }
        // The three budget gates, in the SAME order and with the same semantics as
        // the render pre-pass they were lifted from. One clock sample per candidate,
        // so gate 2 and gate 3 can never disagree about "now".
        let now = now_ms();
        if !admission.admit(now) {
            over_budget = true;
            deferred.push(nid);
            continue;
        }
        // (Re)lay-out: EXPENSIVE, paid here ONCE, never per tile.
        let Some(shape) = pool.get(nid) else {
            consumed = i + 1;
            continue;
        };
        let Some(text) = shape.text.as_ref() else {
            consumed = i + 1;
            continue;
        };
        #[cfg(debug_assertions)]
        drop(prepare_timer);
        #[cfg(debug_assertions)]
        let _layout_timer = PhaseTimer::start(Phase::Layout);
        #[cfg(debug_assertions)]
        diagnostics::record(|d| d.layouts = d.layouts.saturating_add(1));
        laid_out += 1;
        let mut cached = layout_text(fonts, text, box_w, box_h, version, stroke);
        let node_box = modifiers.effective_local(shape);
        crate::render::text::prepare_text_paints(
            fonts,
            text,
            &mut cached,
            images,
            node_box.w,
            node_box.h,
        );
        // Did the layout put anything OUTSIDE the node's box, in any direction?
        // `update_subtree_tiles` had only the box to index this node by (the
        // layout did not exist yet), so anything outside it needs the range
        // re-derived or it is culled in the tiles it escapes into. Measured
        // against the node's OWN box, not the layout constraint `box_w`, which is
        // unbounded for the auto-width modes.
        let [l, t, r, b] = text_paint_extent(Some(text), node_box.w, node_box.h, Some(&cached));
        if l < 0.0 || t < 0.0 || r > node_box.w || b > node_box.h {
            overflowed.push(nid);
        }
        batch.destination.insert(nid, cached);
        consumed = i + 1;
    }

    #[cfg(debug_assertions)]
    diagnostics::record(|d| d.deferred = d.deferred.saturating_add(deferred.len() as u64));
    let result = TextLayoutBatchResult {
        consumed,
        deferred,
        overflowed,
        laid_out,
    };
    // PROGRESS POSTCONDITION (B#22), the other half of the precondition above. A batch
    // that pushed work out must have laid out at least one node AND advanced its resume
    // point; otherwise a caller draining `candidates[consumed..]` re-examines the same
    // prefix forever and the text never appears. Delivered by the `laid_out >=` guard on
    // every gate plus the `consumed = i + 1` after each layout; asserted so that dropping
    // either one is caught here rather than as a scene that silently never finishes.
    debug_assert!(
        result.deferred.is_empty() || (laid_out >= 1 && result.consumed >= 1),
        "a deferring batch laid out nothing: the text drain cannot converge"
    );
    result
}

/// Budgeted batches should finish nearby paragraphs together. A scattered batch
/// dirties every dense tile again even though only a few glyphs in each arrived.
/// A shared source paragraph takes the priority of its closest visible use.
fn text_candidates(state: &mut RenderState) -> super::resource_needs::TextCandidates {
    use super::tile_space::{viewport_center_tile, visible_interest_rects};
    use crate::tiles::grid::{world_to_tiles, CANONICAL_INDEX_FACTOR};
    use std::collections::HashMap;

    let viewport = state.bake_viewport();
    let center = viewport_center_tile(&viewport);
    let (screen, _) = visible_interest_rects(&viewport);
    let priority = |id| {
        // The grid indexes painted extents at the canonical factor. Choose the
        // nearest covered bake tile, including for text spanning several tiles.
        let tile = state
            .grid
            .tiles_of(id)
            .and_then(|range| {
                let world = super::resource_needs::range_world(range, CANONICAL_INDEX_FACTOR);
                let range = world_to_tiles(&world, viewport.scale, viewport.dpr);
                (!range.is_empty()).then(|| {
                    (
                        center.0.clamp(range.min_col, range.max_col),
                        center.1.clamp(range.min_row, range.max_row),
                    )
                })
            })
            .unwrap_or(center);
        (
            !screen.contains(tile),
            center.0.abs_diff(tile.0).max(center.1.abs_diff(tile.1)),
            tile,
        )
    };
    let mut paragraphs = HashMap::new();
    let mut variants = HashMap::new();
    #[cfg(debug_assertions)]
    diagnostics::record(|d| {
        d.source_nodes_visited = d
            .source_nodes_visited
            .saturating_add(state.resource_needs.candidates.len() as u64)
    });
    for &id in &state.resource_needs.candidates {
        let Some(shape) = state.pool.get(id) else {
            continue;
        };
        if shape.text.is_some() {
            paragraphs.insert(id, priority(id));
        }
        // Its own component, and what its swaps put in place of one.
        let drawn = shape.drawn_variants();
        if !drawn.is_empty() {
            let rank = priority(id);
            for variant in drawn {
                let best = variants.entry(variant).or_insert(rank);
                *best = (*best).min(rank);
            }
            #[cfg(debug_assertions)]
            diagnostics::record(|d| d.instances_visited = d.instances_visited.saturating_add(1));
        }
    }
    if !variants.is_empty() {
        super::snapshot_variants::ensure_variant_facts(state, variants.keys().copied());
        for (variant, rank) in variants {
            for &id in super::snapshot_variants::variant_text_ids(state, variant) {
                let best = paragraphs.entry(id).or_insert(rank);
                *best = (*best).min(rank);
            }
        }
    }
    let visible = paragraphs.keys().copied().collect();
    let mut ranked: Vec<_> = paragraphs
        .into_iter()
        .map(|(id, rank)| (rank, id))
        .collect();
    ranked.sort_unstable();
    let ordered = ranked.into_iter().map(|(_, id)| id).collect();
    super::resource_needs::TextCandidates { visible, ordered }
}

pub(super) fn layout_text_nodes(
    state: &mut RenderState,
    deadline_ms: f64,
    now_ms: impl Fn() -> f64,
) {
    #[cfg(debug_assertions)]
    let _function_scope = crate::diagnostics::functions::Scope::enter(
        crate::diagnostics::functions::Function::TextPrepare,
    );
    #[cfg(debug_assertions)]
    let _pass = PassGuard::begin(Pass::Base);
    // O(1) SHORT-CIRCUIT: no text nodes → nothing to lay out. Drop any lingering
    // cache (equivalent to the `retain` against an empty live set below) and skip
    // the O(N) pool scan. The pool keeps `text_count` incrementally on delta apply,
    // so a text-free scene (flat-100k) pays nothing here.
    if state.pool.text_count() == 0 {
        if !state.text_layout.is_empty() {
            #[cfg(debug_assertions)]
            let _retain_timer = PhaseTimer::start(Phase::Retain);
            #[cfg(debug_assertions)]
            diagnostics::record(|d| {
                d.cache_removed = d
                    .cache_removed
                    .saturating_add(state.text_layout.len() as u64)
            });
            state.invalidate_paint_commands();
            state.text_layout.clear();
        }
        state.retained_text_layout.clear();
        return;
    }
    // Visibility selects preparation work, not paragraph validity. Reuse valid
    // offscreen paragraphs under an explicit CPU retention budget; the active
    // set remains pinned so budgeted layout always converges.
    #[cfg(debug_assertions)]
    let traversal_timer = PhaseTimer::start(Phase::Traversal);
    // A ready plan covers exactly the hot set. Font evictions and a rejected
    // delta shrink it; a readback adding any paragraph drops the plan. Check
    // the full modifier revision even when translation shares a raster key.
    if matches!(
        state.resource_needs.base_text,
        BaseTextPlan::Ready { paragraphs, modifiers }
            if paragraphs == state.text_layout.len() && modifiers == state.modifiers.revision()
    ) {
        return;
    }
    let membership = match std::mem::take(&mut state.resource_needs.base_text) {
        BaseTextPlan::Candidates(membership) => membership,
        _ => text_candidates(state),
    };
    let visible = &membership.visible;

    // TEXT PRE-PASS INSTRUMENTATION: the scan count (every text node iterated); the
    // O(N) cost driver, set once here regardless of how many actually re-lay-out.
    // `visible` IS the scanned set: it admits an id under exactly the predicate
    // `text_layout_job` returns `Some` under (`pool.get(id)` present + `text` present),
    // and the pool is not touched in between, so every visible id maps to a job.
    crate::metrics::set_text_scanned(visible.len() as u32);

    // Restore arrivals BEFORE admitting departures: pressure must not evict a
    // paragraph this frame is about to use. Restoration is a cache hit, never a
    // caught-up layout, and therefore does not dirty/reindex unchanged text.
    #[cfg(debug_assertions)]
    drop(traversal_timer);
    #[cfg(debug_assertions)]
    let retain_timer = PhaseTimer::start(Phase::Retain);
    #[cfg(debug_assertions)]
    let previous_entries = state.text_layout.len() + state.retained_text_layout.len();
    let mut restored = Vec::new();
    for &id in visible {
        if let Some(cached) = state.retained_text_layout.take(id) {
            if layout_is_current(&state.pool, &state.modifiers, id, &cached) {
                restored.push(id);
                state.text_layout.insert(id, cached);
            }
        }
    }
    let outgoing: Vec<u32> = state
        .text_layout
        .keys()
        .filter(|id| !visible.contains(id))
        .copied()
        .collect();
    if !restored.is_empty() || !outgoing.is_empty() {
        state.invalidate_text_recordings(restored.into_iter().chain(outgoing.iter().copied()));
    }
    for id in outgoing {
        let cached = state.text_layout.remove(&id).expect("outgoing layout");
        if layout_is_current(&state.pool, &state.modifiers, id, &cached) {
            if let Some(bytes) = state
                .pool
                .get(id)
                .and_then(|shape| shape.text.as_ref())
                .and_then(|text| {
                    crate::render::text::text_layout_working_bytes(
                        text,
                        cached.stroke_paragraphs.is_some(),
                    )
                })
            {
                state.retained_text_layout.insert(id, cached, bytes);
            }
        }
    }
    state.deferred_text_ids.retain(|id| visible.contains(id));
    #[cfg(debug_assertions)]
    diagnostics::record(|d| {
        d.cache_removed = d.cache_removed.saturating_add(
            previous_entries
                .saturating_sub(state.text_layout.len() + state.retained_text_layout.len())
                as u64,
        )
    });
    #[cfg(debug_assertions)]
    drop(retain_timer);

    // Text nodes whose laid-out glyphs OVERFLOW their box (`total_height > box_h`) need
    // their grid tile-range re-derived to cover the overflow: the range built by
    // `update_subtree_tiles` used the box (the layout didn't exist yet), so the tiles
    // BELOW the box exclude the node and the paint walk prunes it there → the bottom of
    // the text ragged-cuts. Reported by the batch below and re-indexed right after it,
    // before this frame's schedule is built, so the overflow tiles bake this frame.
    //
    // BLOK 3.1 BUDGET: hard cap + the shared S1 deadline, spent by `layout_text_batch`
    // (shared with the offscreen export so the two can never drift). Past either,
    // remaining cache-miss jobs come back DEFERRED: recorded so (a) this frame
    // reports Partial (the render loop stays awake to drain), (b) when a deferred
    // node's layout finally lands, its tiles are re-dirtied (they may have baked
    // TEXTLESS in the waiting frames: the same overwrite-in-place model as a LOD
    // flip). The batch writes into a STAGING map rather than `state.text_layout`,
    // which it reads as the hot cache; both land below.
    //
    // The batch computes each candidate's staleness key itself via `text_layout_job`:
    // the single source of that key, shared with the offscreen export so the two can
    // never drift. The pre-pass therefore hands it bare ids and never computes the key
    // a second time.
    #[cfg(debug_assertions)]
    let candidate_timer = PhaseTimer::start(Phase::Prepare);
    let candidates = &membership.ordered;
    let mut fresh = TextLayoutCache::new();
    #[cfg(debug_assertions)]
    drop(candidate_timer);
    let result = layout_text_batch_with_paints(
        &state.pool,
        &state.fonts,
        &super::providers::DecodedAssets(&state.assets),
        &state.modifiers,
        &state.text_layout,
        TextLayoutBatch {
            candidates: candidates.as_slice(),
            destination: &mut fresh,
            deadline_ms,
            max_layouts: MAX_TEXT_LAYOUTS_PER_FRAME,
            min_progress: MIN_TEXT_LAYOUT_PROGRESS,
            hard_extra_ms: MIN_PROGRESS_HARD_EXTRA_MS,
        },
        &now_ms,
    );
    // INSTRUMENTATION: count only nodes that reached the actual layout (cache
    // miss). Bumped HERE rather than inside the shared batch, because the batch's
    // other caller is the offscreen export, which runs between frames and would
    // otherwise attribute its layouts to whichever frame ran last (see
    // `TextLayoutBatchResult::laid_out`).
    crate::metrics::bump_text_laid_out(result.laid_out);
    let mut paint_budget = TextPreparationBudget {
        spent: result.laid_out,
        deadline_ms,
        max_work: MAX_TEXT_LAYOUTS_PER_FRAME,
        min_progress: MIN_TEXT_LAYOUT_PROGRESS,
        hard_extra_ms: MIN_PROGRESS_HARD_EXTRA_MS,
    };
    publish_text_layout_batch(state, fresh, result);
    // A NaN constraint never matches the batch's cache key, even immediately
    // after layout. A visible instance can still require that source paragraph.
    if state.text_layout.values().all(|cached| {
        cached.has_simple_paints() && !cached.box_w.is_nan() && !cached.box_h.is_nan()
    }) {
        state.resource_needs.base_text =
            if state.deferred_text_ids.is_empty() && state.text_layout.len() == visible.len() {
                BaseTextPlan::Ready {
                    paragraphs: visible.len(),
                    modifiers: state.modifiers.revision(),
                }
            } else {
                BaseTextPlan::Candidates(membership)
            };
        return;
    }
    let paints = refresh_text_node_paints(
        &state.pool,
        &state.fonts,
        &state.modifiers,
        &super::providers::DecodedAssets(&state.assets),
        candidates,
        &mut state.text_layout,
        &mut paint_budget,
        &now_ms,
    );
    let prepared = paints.changed.len() as u32;
    let fresh_paints = paints
        .changed
        .into_iter()
        .filter_map(|id| state.text_layout.remove(&id).map(|cached| (id, cached)))
        .collect();
    publish_text_layout_batch(
        state,
        fresh_paints,
        TextLayoutBatchResult {
            consumed: candidates.len(),
            deferred: paints.deferred,
            overflowed: Vec::new(),
            laid_out: 0,
        },
    );
    crate::metrics::bump_text_laid_out(prepared);
    state.resource_needs.base_text = BaseTextPlan::Candidates(membership);
}

/// Hidden text queued for layout ahead of its reveal, each id once: a hidden
/// ancestor re-upserted every delta re-walks its text without growing the queue.
#[derive(Default)]
pub(super) struct StagedText {
    order: std::collections::VecDeque<u32>,
    queued: std::collections::HashSet<u32>,
}

impl StagedText {
    pub(super) fn push_back(&mut self, id: u32) {
        if self.queued.insert(id) {
            self.order.push_back(id);
        }
    }
    pub(super) fn push_front(&mut self, id: u32) {
        if self.queued.insert(id) {
            self.order.push_front(id);
        }
    }
    pub(super) fn pop_front(&mut self) -> Option<u32> {
        let id = self.order.pop_front()?;
        self.queued.remove(&id);
        Some(id)
    }
    pub(super) fn clear(&mut self) {
        self.order.clear();
        self.queued.clear();
    }
    pub(super) fn is_empty(&self) -> bool {
        self.order.is_empty()
    }
    #[cfg(test)]
    pub(super) fn len(&self) -> usize {
        self.order.len()
    }
}

/// Hidden text laid out ahead of its reveal per frame, at most.
pub(super) const MAX_STAGED_TEXT_LAYOUTS_PER_FRAME: u32 = 16;

/// Lay out hidden text a scene edit staged (`RenderState::staged_text`) into the
/// retained cache, so the frames that reveal it find its paragraphs ready and
/// index its painted extent exactly. Background work: only while no visible text
/// is owed, only before the frame deadline, and at most
/// `MAX_STAGED_TEXT_LAYOUTS_PER_FRAME`, on frames rendered for other work: it never
/// keeps the loop awake. Paint is prepared on reveal, as for any
/// paragraph restored from the retained cache.
pub(super) fn prelayout_staged_text(
    state: &mut RenderState,
    deadline_ms: f64,
    now_ms: impl Fn() -> f64,
) {
    if state.staged_text.is_empty()
        || !state.deferred_text_ids.is_empty()
        || now_ms() >= deadline_ms
    {
        return;
    }
    let mut batch = Vec::new();
    while batch.len() < MAX_STAGED_TEXT_LAYOUTS_PER_FRAME as usize {
        let Some(id) = state.staged_text.pop_front() else {
            break;
        };
        let owed = state.pool.get(id).is_some_and(|shape| shape.text.is_some())
            && !super::frame::shown_with_ancestors(&state.pool, id)
            && state.valid_cached_text(id).is_none();
        if owed {
            batch.push(id);
        }
    }
    if batch.is_empty() {
        return;
    }
    let mut fresh = TextLayoutCache::new();
    let result = layout_text_batch_with_paints(
        &state.pool,
        &state.fonts,
        &super::providers::DecodedAssets(&state.assets),
        &state.modifiers,
        &state.text_layout,
        TextLayoutBatch {
            candidates: &batch,
            destination: &mut fresh,
            deadline_ms,
            max_layouts: MAX_STAGED_TEXT_LAYOUTS_PER_FRAME,
            min_progress: 1,
            hard_extra_ms: 0.0,
        },
        &now_ms,
    );
    for &id in batch[result.consumed..].iter().rev() {
        state.staged_text.push_front(id);
    }
    for (id, cached) in fresh {
        let bytes = state
            .pool
            .get(id)
            .and_then(|shape| shape.text.as_ref())
            .and_then(|text| {
                crate::render::text::text_layout_working_bytes(
                    text,
                    cached.stroke_paragraphs.is_some(),
                )
            });
        if let Some(bytes) = bytes {
            state.retained_text_layout.insert(id, cached, bytes);
        }
    }
}

/// Prepare Fill paint at the layout boundary; a paint walk only reads cached paragraphs.
pub(super) struct TextPaintRefresh {
    pub changed: Vec<u32>,
    pub deferred: Vec<u32>,
}

#[allow(clippy::too_many_arguments)]
pub(super) fn refresh_text_node_paints(
    pool: &dyn ShapeSource,
    fonts: &FontStore,
    modifiers: &Modifiers,
    images: &dyn crate::render::images::ImageProvider,
    candidates: &[u32],
    layouts: &mut TextLayoutCache,
    budget: &mut TextPreparationBudget,
    now_ms: impl Fn() -> f64,
) -> TextPaintRefresh {
    let mut changed = Vec::new();
    let mut deferred = Vec::new();
    for &id in candidates {
        let Some(cached) = layouts.get_mut(&id) else {
            continue;
        };
        if cached.has_simple_paints() || !layout_is_current(pool, modifiers, id, cached) {
            continue;
        }
        let Some(shape) = pool.get(id) else {
            continue;
        };
        let Some(text) = shape.text.as_ref() else {
            continue;
        };
        let eff = modifiers.effective_local(shape);
        if !crate::render::text::text_paints_need_refresh(cached, images, eff.w, eff.h) {
            continue;
        }
        if !budget.admit(now_ms()) {
            crate::render::text::release_text_paints(cached);
            deferred.push(id);
            continue;
        }
        if crate::render::text::prepare_text_paints(fonts, text, cached, images, eff.w, eff.h) {
            changed.push(id);
        }
    }
    TextPaintRefresh { changed, deferred }
}

/// Publish through the same invalidation path for frame preparation and local reads.
fn publish_text_layout_batch(
    state: &mut RenderState,
    fresh: TextLayoutCache,
    result: TextLayoutBatchResult,
) {
    if !fresh.is_empty() {
        // Previously drawn tiles may contain a placeholder or the old glyph paints.
        state.invalidate_zoom_preview();
        state.invalidate_text_recordings(fresh.keys().copied());
    }

    #[cfg(debug_assertions)]
    let _reindex_timer = PhaseTimer::start(Phase::Reindex);
    for id in result.deferred {
        state.deferred_text_ids.insert(id);
        state.deferred_bake_ids.push(id); // force Partial → the loop drains
    }
    let mut reindex_overflow: Vec<u32> = result.overflowed;
    // A previously-DEFERRED node caught up: its tiles may hold textless bakes from
    // the waiting frames; re-derive + dirty its range so the glyphs paint
    // (grid.update dirties even an unchanged range).
    for &id in fresh.keys() {
        if state.deferred_text_ids.remove(&id) {
            reindex_overflow.push(id);
        }
    }
    state.text_layout.extend(fresh);
    reindex_overflow.sort_unstable();
    reindex_overflow.dedup();
    // A prepared caption can change the painted bounds of every enclosing
    // instance, including nested uses whose source is parked off screen.
    let owners = state
        .pool
        .revealed_variants(reindex_overflow.iter().copied());
    if !owners.is_empty() {
        #[cfg(debug_assertions)]
        diagnostics::record(|d| {
            d.invalidated_owners = d.invalidated_owners.saturating_add(owners.len() as u64)
        });
        super::delta::invalidate_variants_and_repaint_instances(state, owners);
    }
    // Re-derive the grid range for any overflowing text NOW (layout is cached, so
    // `update_subtree_tiles` reads the painted region via `text_paint_extent`), before
    // the schedule is built, so the overflow tiles are scheduled + painted this frame.
    for id in reindex_overflow {
        #[cfg(debug_assertions)]
        diagnostics::record(|d| d.reindexed = d.reindexed.saturating_add(1));
        update_subtree_tiles(state, id);
    }
}

/// The node's vertical-align shift in node-local paint space: the SAME
/// `text_vertical_offset` the paint walk positions the glyphs by and
/// `text_paint_extent` covers them at, so a caret cannot land in a different
/// place from the text it sits in. Reads the cached `total_height`, no layout.
///
/// Measured against the COMMITTED `shape.h` rather than a modifier box: a
/// read-back answers about the committed document.
fn text_v_offset(state: &RenderState, id: u32, cached: &CachedText) -> f32 {
    let Some(shape) = state.pool.get(id) else {
        return 0.0;
    };
    text_vertical_offset(shape.text.as_ref(), shape.h, cached.total_height)
}

impl RenderState {
    /// Prepare only the requested paragraph dependency, regardless of viewport or
    /// surface readiness. Returns whether publishing it may require a repaint.
    /// A missing node is an authoritative miss, not a request to drain the screen.
    pub fn prepare_text_read(&mut self, id: u32) -> bool {
        if self.valid_cached_text(id).is_some()
            || text_layout_job(&self.pool, &self.modifiers, id).is_none()
        {
            return false;
        }
        let mut fresh = TextLayoutCache::new();
        let result = layout_text_batch_with_paints(
            &self.pool,
            &self.fonts,
            &super::providers::DecodedAssets(&self.assets),
            &self.modifiers,
            &self.text_layout,
            TextLayoutBatch {
                candidates: &[id],
                destination: &mut fresh,
                deadline_ms: f64::INFINITY,
                max_layouts: 1,
                min_progress: 1,
                hard_extra_ms: 0.0,
            },
            || 0.0,
        );
        let prepared = !fresh.is_empty();
        // An offscreen read can replace an evicted paragraph without
        // changing the total. Keep the order of a still pending batch.
        if prepared && matches!(self.resource_needs.base_text, BaseTextPlan::Ready { .. }) {
            self.resource_needs.base_text = BaseTextPlan::New;
        }
        publish_text_layout_batch(self, fresh, result);
        prepared
    }

    /// Apply the same layout-input key used by preparation and readbacks at the
    /// scene mutation boundary. Translation changes source revisions, but does
    /// not change local paragraph geometry. Invalid hot and retained entries
    /// are reclaimed independently, including removed or repurposed node ids.
    pub(super) fn evict_stale_text_layout(&mut self, id: u32) {
        if self
            .text_layout
            .get(&id)
            .is_some_and(|cached| !layout_is_current(&self.pool, &self.modifiers, id, cached))
        {
            self.text_layout.remove(&id);
        }
        if self
            .retained_text_layout
            .get(id)
            .is_some_and(|cached| !layout_is_current(&self.pool, &self.modifiers, id, cached))
        {
            self.retained_text_layout.take(id);
        }
    }

    /// Readbacks can arrive between scene/gesture changes and the next render,
    /// including for offscreen text. Never expose an old paragraph with new
    /// source text or geometry. An invalid entry follows the existing miss API.
    pub(super) fn valid_cached_text(&self, id: u32) -> Option<&CachedText> {
        self.text_layout
            .get(&id)
            .or_else(|| self.retained_text_layout.get(id))
            .filter(|cached| layout_is_current(&self.pool, &self.modifiers, id, cached))
    }

    /// Caret rect (packed `[x, y, height]`) for node-level PM `pm_pos` against text
    /// node `id`'s cached layout, node-local with `v_offset` folded in. A cache
    /// miss returns `[0, 0, 0]`.
    pub fn caret_rect_for(&self, id: u32, pm_pos: u32) -> [f32; 3] {
        if let Some(cached) = self.valid_cached_text(id) {
            let (x, y, h) = caret_rect_query(cached, pm_pos);
            let v = text_v_offset(self, id, cached);
            [x, y + v, h]
        } else {
            [0.0, 0.0, 0.0]
        }
    }

    /// Selection rects for node-level PM range `from..to` against text node `id`'s
    /// cached layout. Returns a length-prefixed LE buffer: `u32 rect_count`, then
    /// `rect_count × [f32 x, f32 y, f32 w, f32 h]`; each rect node-local with
    /// `v_offset` folded in. A cache miss / collapsed range yields a zero count.
    pub fn selection_rects_for(&self, id: u32, from: u32, to: u32) -> Vec<u8> {
        let mut buf = Vec::new();
        if let Some(cached) = self.valid_cached_text(id) {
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
        if let Some(cached) = self.valid_cached_text(id) {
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
        match (self.valid_cached_text(id), self.pool.get(id)) {
            (Some(cached), Some(shape)) => match shape.text.as_ref() {
                Some(text) => serialize_layout_snapshot(
                    cached,
                    text,
                    text_v_offset(self, id, cached),
                    self.pool.text_readback_revision(id),
                ),
                None => Vec::new(),
            },
            _ => Vec::new(),
        }
    }

    /// Rendered width of the UTF-8 label string measured with the bundled Inter at
    /// `font_size` (device units). Single-line advance width via `SkFont::measure_str`:
    /// no SkParagraph layout. Returns 0.0 on a non-positive `font_size` or a
    /// missing bundled Inter typeface.
    pub fn measure_label(&self, text: &str, font_size: f32) -> f32 {
        self.fonts
            .inter_typeface()
            .map(|tf| measure_label_width(tf, text, font_size))
            .unwrap_or(0.0)
    }

    /// Canonical text-layout metrics for the payload the caller is
    /// holding, encoded for the cross-host wire. `None` when the payload cannot
    /// be decoded, never an estimate.
    ///
    /// The ONLY thing this borrows from `RenderState` is the font store: the
    /// registered faces and the fallback chain that decide what the text shapes
    /// as. It reads no shape, no layout cache and no painted surface, which is
    /// exactly why it can answer for a payload that has never been rendered.
    /// Both WASM instances route through the same `measure_text_layout_payload`,
    /// so painting and measurement cannot answer differently.
    pub fn text_layout_metrics(
        &self,
        document: &[u8],
        box_w: f32,
        box_h: f32,
        revision: u32,
    ) -> Option<[u8; TEXT_LAYOUT_METRICS_BYTES]> {
        measure_text_layout_payload(&self.fonts, document, box_w, box_h, revision).ok()
    }

    /// Canonical payload-in/positions-out twin of `text_layout_metrics` for a
    /// materialized occurrence that has no physical retained node id.
    pub fn text_layout_payload_snapshot(
        &self,
        document: &[u8],
        box_w: f32,
        box_h: f32,
        revision: u32,
    ) -> Option<Vec<u8>> {
        snapshot_text_layout_payload(&self.fonts, document, box_w, box_h, revision).ok()
    }

    /// Payload-in/outlines-out: every mark of a TEXT payload as vector paths.
    pub fn text_layout_payload_outlines(
        &self,
        document: &[u8],
        box_w: f32,
        box_h: f32,
        revision: u32,
    ) -> Option<Vec<u8>> {
        outline_text_layout_payload(&self.fonts, document, box_w, box_h, revision).ok()
    }
}

/// Fixtures for the budgeted-batch tests. `layout_text_batch` is CPU-only (pool +
/// font store, no GPU / no `RenderState`), so its contract is exercised directly.
#[cfg(test)]
pub(super) mod testing {
    use crate::scene::paint_data::{
        LetterSpacingUnit, LineHeightUnit, ListStyle, TextAlign, TextCase, TextDecoration,
    };
    use crate::scene::shape::{Kind, Shape};
    use crate::scene::shapes_pool::{ShapesPool, ROOT_PARENT};
    use crate::text::doc::{TextData, TextParagraph, TextSpan};
    use crate::text::fonts::FontStore;

    /// A root text node ("Lay me out", bundled Inter 24px opaque black) with a
    /// 200×100 fixed box: the same span shape the export tests rasterize.
    pub fn text_shape(id: u32) -> Shape {
        let span = TextSpan {
            font_id: 0,
            font_alias: "inter-400-normal".to_string(),
            pm_start: 0,
            text: "Lay me out".to_string(),
            font_size: 24.0,
            font_weight: 400,
            fills: vec![crate::scene::paint_data::Fill {
                visible: true,
                opacity: 1.0,
                blend_mode: crate::scene::paint_data::BlendMode::Normal,
                paint: crate::scene::paint_data::Paint::Solid { rgba: 0x000000FF },
            }],
            letter_spacing: 0.0,
            letter_spacing_unit: LetterSpacingUnit::default(),
            line_height: 0.0,
            line_height_unit: LineHeightUnit::default(),
            italic: false,
            text_case: TextCase::default(),
            decoration: TextDecoration::default(),
            decoration_style: 0,
            decoration_color: 0,
            decoration_thickness: 0.0,
            decoration_offset: 0.0,
        };
        let text = TextData {
            paragraphs: vec![TextParagraph {
                align: TextAlign::default(),
                list_style: ListStyle::default(),
                paragraph_spacing: 0.0,
                paragraph_indent: 0.0,
                list_level: 0,
                wrap_strategy: Default::default(),
                spans: vec![span],
            }],
            ..Default::default()
        };
        Shape {
            id,
            parent: ROOT_PARENT,
            kind: Kind::Text,
            x: 0.0,
            y: 0.0,
            w: 200.0,
            h: 100.0,
            opacity: 1.0,
            visible: true,
            text: Some(text),
            ..Shape::default()
        }
    }

    /// A pool holding text nodes `1..=5` plus the bundled-Inter font store.
    pub fn five_text_nodes() -> (ShapesPool, FontStore) {
        let mut pool = ShapesPool::new();
        for id in 1..=5u32 {
            pool.upsert(text_shape(id));
        }
        (pool, FontStore::with_bundled())
    }
}

#[cfg(test)]
mod layout_batch_tests {
    use super::*;

    #[test]
    fn simple_text_paint_refresh_needs_no_scene_reads() {
        use crate::render::images::EmptyImageProvider;
        use crate::render::text::{OccurrenceTextLayoutKey, OccurrenceTextSource};
        use crate::scene::Shape;

        struct NoReads;
        impl ShapeSource for NoReads {
            fn get(&self, _: u32) -> Option<&Shape> {
                panic!("simple foregrounds cannot depend on the current box or images")
            }
            fn children_of(&self, _: u32) -> &[u32] {
                unreachable!()
            }
            fn text_version(&self, _: u32) -> u64 {
                unreachable!()
            }
        }

        let shape = super::testing::text_shape(1);
        let fonts = FontStore::with_bundled();
        let key = OccurrenceTextLayoutKey::new(
            1,
            OccurrenceTextSource::Base { node: 1 },
            200.,
            100.,
            None,
        );
        let cached = layout_text(
            &fonts,
            shape.text.as_ref().unwrap(),
            200.,
            100.,
            key.revision,
            None,
        );
        let mut budget = TextPreparationBudget {
            spent: 0,
            deadline_ms: f64::INFINITY,
            max_work: 2,
            min_progress: 1,
            hard_extra_ms: 0.,
        };
        let mut layouts = TextLayoutCache::new();
        layouts.insert(1, cached);
        let base = refresh_text_node_paints(
            &NoReads,
            &fonts,
            &Modifiers::new(),
            &EmptyImageProvider,
            &[1],
            &mut layouts,
            &mut budget,
            || 0.,
        );
        assert!(base.changed.is_empty() && base.deferred.is_empty());

        let mut overrides = super::super::OverrideTextLayoutCache::new();
        overrides.insert((1, key), layouts.remove(&1).unwrap());
        let effective = super::super::text_overrides::refresh_effective_text_paints(
            &NoReads,
            &fonts,
            &EmptyImageProvider,
            &mut overrides,
            &mut budget,
            || 0.,
        );
        assert!(effective.changed.is_empty() && effective.deferred.is_empty());
        assert_eq!(budget.spent, 0);
    }

    #[test]
    fn fresh_and_hot_complex_paints_obey_the_canonical_work_budget() {
        use crate::render::images::{EmptyImageProvider, ImageProvider};
        use crate::scene::paint_data::{BlendMode, Fill, ImageRef, Paint};
        let (mut pool, fonts) = super::testing::five_text_nodes();
        let modifiers = Modifiers::new();
        for id in 1..=5 {
            let mut shape = pool.get(id).unwrap().clone();
            shape.text.as_mut().unwrap().paragraphs[0].spans[0].fills = vec![Fill {
                visible: true,
                opacity: 1.,
                blend_mode: BlendMode::Normal,
                paint: Paint::Image {
                    image: ImageRef {
                        asset_id: 7,
                        ..Default::default()
                    },
                },
            }];
            pool.upsert(shape);
        }
        let ids = [1, 2, 3, 4, 5];
        let mut fresh = TextLayoutCache::new();
        let result = layout_text_batch_with_paints(
            &pool,
            &fonts,
            &EmptyImageProvider,
            &modifiers,
            &TextLayoutCache::new(),
            TextLayoutBatch {
                candidates: &ids,
                destination: &mut fresh,
                deadline_ms: f64::INFINITY,
                max_layouts: 2,
                min_progress: 1,
                hard_extra_ms: 0.,
            },
            || 0.,
        );
        assert_eq!(result.laid_out, 2);
        assert_eq!(result.deferred.len(), 3);
        assert!(fresh.values().all(crate::render::text::text_paints_ready));
        for id in 3..=5 {
            let shape = pool.get(id).unwrap();
            let text = shape.text.as_ref().unwrap();
            let mut cached = layout_text(&fonts, text, 200., 100., pool.text_version(id), None);
            crate::render::text::prepare_text_paints(
                &fonts,
                text,
                &mut cached,
                &EmptyImageProvider,
                200.,
                100.,
            );
            fresh.insert(id, cached);
        }
        struct Ready(skia_safe::Image);
        impl ImageProvider for Ready {
            fn image(&self, _: u32) -> Option<(&skia_safe::Image, bool, (u32, u32))> {
                Some((&self.0, false, (1, 1)))
            }
        }
        let mut surface = skia_safe::surfaces::raster_n32_premul((1, 1)).unwrap();
        surface.canvas().clear(skia_safe::Color::BLUE);
        let images = Ready(surface.image_snapshot());
        let mut budget = TextPreparationBudget {
            spent: 0,
            deadline_ms: 0.,
            max_work: 2,
            min_progress: 1,
            hard_extra_ms: 0.,
        };
        let paints = refresh_text_node_paints(
            &pool,
            &fonts,
            &modifiers,
            &images,
            &ids,
            &mut fresh,
            &mut budget,
            || 1.,
        );
        assert_eq!(
            paints.changed.len(),
            1,
            "expired work still makes exactly one progress unit"
        );
        assert_eq!(paints.deferred.len(), 4);
        assert_eq!(
            fresh
                .values()
                .filter(|cached| crate::render::text::text_paints_ready(cached))
                .count(),
            1
        );
        for expected_ready in [3, 5] {
            let mut budget = TextPreparationBudget {
                spent: 0,
                deadline_ms: f64::INFINITY,
                max_work: 2,
                min_progress: 1,
                hard_extra_ms: 0.,
            };
            let paints = refresh_text_node_paints(
                &pool,
                &fonts,
                &modifiers,
                &images,
                &ids,
                &mut fresh,
                &mut budget,
                || 0.,
            );
            assert_eq!(paints.changed.len(), 2);
            assert_eq!(
                budget.spent, 2,
                "hot paint hits must not consume preparation budget"
            );
            assert_eq!(
                fresh
                    .values()
                    .filter(|cached| crate::render::text::text_paints_ready(cached))
                    .count(),
                expected_ready
            );
        }
    }

    #[test]
    fn released_override_paints_never_reconstruct_from_a_newer_source_revision() {
        use crate::render::images::EmptyImageProvider;
        use crate::render::text::{OccurrenceTextLayoutKey, OccurrenceTextSource};
        use crate::scene::paint_data::{BlendMode, Fill, ImageRef, Paint};
        let (mut pool, fonts) = super::testing::five_text_nodes();
        let mut shape = pool.get(1).unwrap().clone();
        let text = shape.text.as_mut().unwrap();
        text.paragraphs[0].spans[0].fills = vec![Fill {
            visible: true,
            opacity: 1.,
            blend_mode: BlendMode::Normal,
            paint: Paint::Image {
                image: ImageRef {
                    asset_id: 7,
                    ..Default::default()
                },
            },
        }];
        text.paragraphs.push(text.paragraphs[0].clone());
        pool.upsert(shape.clone());
        let key = OccurrenceTextLayoutKey::new(
            pool.text_version(1),
            OccurrenceTextSource::Base { node: 1 },
            200.,
            100.,
            None,
        );
        let cached = layout_text(
            &fonts,
            shape.text.as_ref().unwrap(),
            200.,
            100.,
            key.revision,
            None,
        );
        let mut layouts = super::super::OverrideTextLayoutCache::new();
        layouts.insert((1, key), cached);
        shape.text.as_mut().unwrap().paragraphs.pop();
        pool.upsert(shape);
        let mut budget = TextPreparationBudget {
            spent: 0,
            deadline_ms: f64::INFINITY,
            max_work: 2,
            min_progress: 1,
            hard_extra_ms: 0.,
        };
        let refresh = super::super::text_overrides::refresh_effective_text_paints(
            &pool,
            &fonts,
            &EmptyImageProvider,
            &mut layouts,
            &mut budget,
            || 0.,
        );
        assert!(refresh.changed.is_empty());
        assert!(refresh.deferred.is_empty());
        assert_eq!(
            budget.spent, 0,
            "a stale source is never admitted as paint work"
        );
        assert_eq!(
            layouts[&(1, key)].paragraphs.len(),
            2,
            "existing discovery owns stale layout retirement"
        );
    }

    #[cfg(debug_assertions)]
    #[test]
    fn text_diagnostics_count_hot_tail_hits_and_only_actual_layouts() {
        use crate::diagnostics::{self, Pass, PassGuard};
        let (mut pool, fonts) = super::testing::five_text_nodes();
        let mut modifiers = Modifiers::new();
        let mut hot = TextLayoutCache::new();
        layout_text_batch(
            &pool,
            &fonts,
            &modifiers,
            &TextLayoutCache::new(),
            TextLayoutBatch {
                candidates: &[3],
                destination: &mut hot,
                deadline_ms: f64::INFINITY,
                max_layouts: 1,
                min_progress: 1,
                hard_extra_ms: f64::INFINITY,
            },
            || 0.0,
        );
        diagnostics::set_enabled(true);
        diagnostics::reset();
        let mut out = TextLayoutCache::new();
        {
            let _pass = PassGuard::begin(Pass::Base);
            layout_text_batch(
                &pool,
                &fonts,
                &modifiers,
                &hot,
                TextLayoutBatch {
                    candidates: &[1, 2, 3, 4],
                    destination: &mut out,
                    deadline_ms: f64::INFINITY,
                    max_layouts: 1,
                    min_progress: 1,
                    hard_extra_ms: f64::INFINITY,
                },
                || 0.0,
            );
        }
        let sample = diagnostics::snapshot().base;
        assert_eq!(sample.candidates, 4);
        assert_eq!(sample.cache_checked, 4);
        assert_eq!(sample.cache_hits, 1);
        assert_eq!(sample.cache_miss_absent, 3);
        assert_eq!(sample.layouts, 1);
        assert_eq!(sample.deferred, 2);
        assert!(sample.layout_ms > 0.0);
        assert!(sample.prepare_ms > 0.0);
        assert_eq!(out.len(), 1);
        hot.extend(out.drain());
        let mut changed = pool.get(3).expect("fixture node").clone();
        changed.text.as_mut().expect("fixture text").paragraphs[0].spans[0].text =
            "Edited text".to_string();
        pool.upsert(changed);
        modifiers.set_box(1, 0.0, 0.0, 50.0, 100.0, 0.0, 0.0, false);
        diagnostics::reset();
        {
            let _pass = PassGuard::begin(Pass::Base);
            layout_text_batch(
                &pool,
                &fonts,
                &modifiers,
                &hot,
                TextLayoutBatch {
                    candidates: &[1, 3],
                    destination: &mut out,
                    deadline_ms: f64::INFINITY,
                    max_layouts: 2,
                    min_progress: 1,
                    hard_extra_ms: f64::INFINITY,
                },
                || 0.0,
            );
        }
        let changed = diagnostics::snapshot().base;
        assert_eq!(changed.cache_miss_version, 1);
        assert_eq!(changed.cache_miss_box, 1);
        assert_eq!(changed.cache_miss_absent, 0);
        assert_eq!(changed.layouts, 2);
        diagnostics::set_enabled(false);
        diagnostics::reset();
        layout_text_batch(
            &pool,
            &fonts,
            &modifiers,
            &hot,
            TextLayoutBatch {
                candidates: &[1, 2, 3, 4],
                destination: &mut out,
                deadline_ms: f64::INFINITY,
                max_layouts: 1,
                min_progress: 1,
                hard_extra_ms: f64::INFINITY,
            },
            || 0.0,
        );
        assert_eq!(
            diagnostics::snapshot(),
            diagnostics::TextDiagnosticsSnapshot::default()
        );
    }

    /// Opt-in observer-cost probe: real warmed Inter layouts, no timing gate.
    #[cfg(debug_assertions)]
    #[test]
    #[ignore = "manual diagnostics observer-cost probe"]
    fn text_diagnostics_warm_batch_observer_cost() {
        use crate::diagnostics::{self, Pass, PassGuard};
        use std::time::Instant;
        let (pool, fonts) = super::testing::five_text_nodes();
        let modifiers = Modifiers::new();
        let mut hot = TextLayoutCache::new();
        let mut out = TextLayoutCache::new();
        let ids = [1, 2, 3, 4, 5];
        layout_text_batch(
            &pool,
            &fonts,
            &modifiers,
            &out,
            TextLayoutBatch {
                candidates: &ids,
                destination: &mut hot,
                deadline_ms: f64::INFINITY,
                max_layouts: 5,
                min_progress: 1,
                hard_extra_ms: f64::INFINITY,
            },
            || 0.0,
        );
        for round in 0..5 {
            // Alternate the order to expose drift instead of favoring one mode.
            for enabled in if round % 2 == 0 {
                [false, true]
            } else {
                [true, false]
            } {
                diagnostics::set_enabled(enabled);
                diagnostics::reset();
                let start = Instant::now();
                for _ in 0..2000 {
                    let _pass = PassGuard::begin(Pass::Base);
                    let result = layout_text_batch(
                        &pool,
                        &fonts,
                        &modifiers,
                        &hot,
                        TextLayoutBatch {
                            candidates: &ids,
                            destination: &mut out,
                            deadline_ms: f64::INFINITY,
                            max_layouts: 5,
                            min_progress: 1,
                            hard_extra_ms: f64::INFINITY,
                        },
                        || 0.0,
                    );
                    assert_eq!(result.laid_out, 0);
                }
                let elapsed = start.elapsed().as_secs_f64() * 1000.0;
                println!("warm text probe round={round} enabled={enabled} batches=2000 nodes_per_batch=5 elapsed_ms={elapsed:.3}");
                let sample = diagnostics::snapshot().base;
                assert_eq!(sample.cache_hits, if enabled { 10000 } else { 0 });
                assert!(out.is_empty());
            }
        }
        diagnostics::set_enabled(false);
        diagnostics::reset();
    }

    /// The cap bounds one batch and the caller resumes by slicing.
    #[test]
    fn the_cap_bounds_a_batch_and_the_caller_resumes_by_slicing() {
        let (pool, fonts) = super::testing::five_text_nodes();
        let modifiers = Modifiers::new();
        let hot = TextLayoutCache::new();
        let ids = [1u32, 2, 3, 4, 5];
        let mut out = TextLayoutCache::new();

        let first = layout_text_batch(
            &pool,
            &fonts,
            &modifiers,
            &hot,
            TextLayoutBatch {
                candidates: &ids,
                destination: &mut out,
                deadline_ms: f64::INFINITY,
                max_layouts: 2,
                min_progress: 1,
                hard_extra_ms: f64::INFINITY,
            },
            || 0.0,
        );
        assert_eq!(first.consumed, 2);
        assert_eq!(out.len(), 2);
        assert_eq!(
            first.deferred,
            vec![3, 4, 5],
            "the rest are reported, not dropped"
        );

        let rest = layout_text_batch(
            &pool,
            &fonts,
            &modifiers,
            &hot,
            TextLayoutBatch {
                candidates: &ids[first.consumed..],
                destination: &mut out,
                deadline_ms: f64::INFINITY,
                max_layouts: 64,
                min_progress: 1,
                hard_extra_ms: f64::INFINITY,
            },
            || 0.0,
        );
        assert_eq!(rest.consumed, 3);
        assert_eq!(out.len(), 5, "every node laid out exactly once");
    }

    /// B#22: a deadline already blown must still lay out `min_progress` nodes,
    /// or a heavy frame defers everything every frame and never converges.
    #[test]
    fn a_blown_deadline_still_makes_min_progress() {
        let (pool, fonts) = super::testing::five_text_nodes();
        let modifiers = Modifiers::new();
        let hot = TextLayoutCache::new();
        let ids = [1u32, 2, 3, 4, 5];
        let mut out = TextLayoutCache::new();

        let result = layout_text_batch(
            &pool,
            &fonts,
            &modifiers,
            &hot,
            TextLayoutBatch {
                candidates: &ids,
                destination: &mut out,
                deadline_ms: 0.0, // already past
                max_layouts: 64,
                min_progress: 3,
                hard_extra_ms: f64::INFINITY,
            },
            || 1000.0, // far beyond the deadline
        );
        assert_eq!(out.len(), 3, "the floor is honoured even past the deadline");
        assert_eq!(result.deferred, vec![4, 5]);
    }

    /// The hard extra caps the floor: past it, the loop yields after one node.
    #[test]
    fn the_hard_extra_caps_the_progress_floor_at_one_node() {
        let (pool, fonts) = super::testing::five_text_nodes();
        let modifiers = Modifiers::new();
        let hot = TextLayoutCache::new();
        let ids = [1u32, 2, 3, 4, 5];
        let mut out = TextLayoutCache::new();

        let result = layout_text_batch(
            &pool,
            &fonts,
            &modifiers,
            &hot,
            TextLayoutBatch {
                candidates: &ids,
                destination: &mut out,
                deadline_ms: 0.0,
                max_layouts: 64,
                min_progress: 8,
                hard_extra_ms: 10.0,
            },
            || 1000.0, // past deadline + hard_extra
        );
        assert_eq!(out.len(), 1, "one node always runs, so the drain converges");
        assert_eq!(result.consumed, 1);
    }

    /// A node whose cache is already hot is CONSUMED, never re-laid-out and never
    /// deferred: the on-screen node that costs nothing.
    #[test]
    fn a_hot_cache_entry_is_consumed_without_laying_out() {
        let (pool, fonts) = super::testing::five_text_nodes();
        let modifiers = Modifiers::new();
        let ids = [1u32, 2, 3, 4, 5];

        // Warm every id into `hot` by laying the whole set out once.
        let mut hot = TextLayoutCache::new();
        let warm = layout_text_batch(
            &pool,
            &fonts,
            &modifiers,
            &TextLayoutCache::new(),
            TextLayoutBatch {
                candidates: &ids,
                destination: &mut hot,
                deadline_ms: f64::INFINITY,
                max_layouts: 64,
                min_progress: 1,
                hard_extra_ms: f64::INFINITY,
            },
            || 0.0,
        );
        assert_eq!(warm.consumed, 5);

        // A cap of ONE now bounds nothing: every candidate is a cache hit, so no
        // layout is spent and nothing is deferred.
        let mut out = TextLayoutCache::new();
        let result = layout_text_batch(
            &pool,
            &fonts,
            &modifiers,
            &hot,
            TextLayoutBatch {
                candidates: &ids,
                destination: &mut out,
                deadline_ms: 0.0,
                max_layouts: 1,
                min_progress: 1,
                hard_extra_ms: 0.0,
            },
            || 1000.0,
        );
        assert_eq!(result.consumed, 5, "hot entries are consumed");
        assert!(out.is_empty(), "no layout was spent");
        assert!(result.deferred.is_empty(), "a hot node is never deferred");
    }

    /// THE ORDERING GUARD. A hot node sitting in the TAIL, past the point the budget
    /// ran out, is skipped, never deferred: it owes no work, and reporting it would
    /// tell the render pre-pass its tiles hold a textless bake, costing a spurious
    /// `deferred_bake_ids` entry and a stale `deferred_text_ids` membership that only
    /// clears on the node's next real re-layout. This is the one behaviour that breaks
    /// if the `over_budget` short-circuit is ever hoisted above the hot-cache check.
    #[test]
    fn a_hot_node_in_the_deferred_tail_is_skipped_not_deferred() {
        let (pool, fonts) = super::testing::five_text_nodes();
        let modifiers = Modifiers::new();

        // Warm ONLY id 3, so the candidate run is cold, cold, HOT, cold.
        let mut hot = TextLayoutCache::new();
        layout_text_batch(
            &pool,
            &fonts,
            &modifiers,
            &TextLayoutCache::new(),
            TextLayoutBatch {
                candidates: &[3u32],
                destination: &mut hot,
                deadline_ms: f64::INFINITY,
                max_layouts: 64,
                min_progress: 1,
                hard_extra_ms: f64::INFINITY,
            },
            || 0.0,
        );
        assert_eq!(hot.len(), 1, "only id 3 is hot");

        let mut out = TextLayoutCache::new();
        let result = layout_text_batch(
            &pool,
            &fonts,
            &modifiers,
            &hot,
            TextLayoutBatch {
                candidates: &[1u32, 2, 3, 4],
                destination: &mut out,
                deadline_ms: f64::INFINITY,
                max_layouts: 1, // spent on id 1; ids 2, 3, 4 are all past the budget
                min_progress: 1,
                hard_extra_ms: f64::INFINITY,
            },
            || 0.0,
        );
        assert!(
            !result.deferred.contains(&3),
            "a hot node in the tail owes no layout, so it is never deferred"
        );
        assert_eq!(
            result.deferred,
            vec![2, 4],
            "only the COLD tail entries are deferred"
        );
        assert_eq!(
            result.consumed, 1,
            "the resume point freezes at the first deferral"
        );
    }

    /// Text whose glyphs escape their box is reported so the caller can re-derive
    /// its grid range: the fix for the ragged bottom cut.
    #[test]
    fn glyphs_escaping_the_box_are_reported_as_overflowed() {
        let (mut pool, fonts) = super::testing::five_text_nodes();
        let modifiers = Modifiers::new();
        // Squeeze node 1 to a box far shorter than one 24px line.
        let mut squeezed = pool.get(1).expect("node 1").clone();
        squeezed.h = 2.0;
        pool.upsert(squeezed);

        let mut out = TextLayoutCache::new();
        let result = layout_text_batch(
            &pool,
            &fonts,
            &modifiers,
            &TextLayoutCache::new(),
            TextLayoutBatch {
                candidates: &[1u32, 2],
                destination: &mut out,
                deadline_ms: f64::INFINITY,
                max_layouts: 64,
                min_progress: 1,
                hard_extra_ms: f64::INFINITY,
            },
            || 0.0,
        );
        assert_eq!(result.consumed, 2);
        assert_eq!(
            result.overflowed,
            vec![1],
            "only the node whose total_height exceeds its box"
        );
    }

    /// A non-text id is consumed, not deferred and not laid out: a caller may
    /// hand the batch a mixed candidate set.
    #[test]
    fn a_non_text_candidate_is_consumed_and_skipped() {
        let (mut pool, fonts) = super::testing::five_text_nodes();
        let modifiers = Modifiers::new();
        pool.upsert(crate::scene::shape::Shape {
            id: 9,
            parent: crate::scene::shapes_pool::ROOT_PARENT,
            kind: crate::scene::shape::Kind::Rect,
            w: 10.0,
            h: 10.0,
            ..crate::scene::shape::Shape::default()
        });

        let mut out = TextLayoutCache::new();
        let result = layout_text_batch(
            &pool,
            &fonts,
            &modifiers,
            &TextLayoutCache::new(),
            TextLayoutBatch {
                candidates: &[9u32, 1],
                destination: &mut out,
                deadline_ms: f64::INFINITY,
                max_layouts: 64,
                min_progress: 1,
                hard_extra_ms: f64::INFINITY,
            },
            || 0.0,
        );
        assert_eq!(result.consumed, 2);
        assert_eq!(out.len(), 1, "only the text node was laid out");
        assert!(result.deferred.is_empty());
    }
}
