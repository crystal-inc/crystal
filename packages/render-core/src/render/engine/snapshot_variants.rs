use skia_safe::Image;
use crate::render::snapshot_variant;
use crate::render::effects::painted_outset;
use crate::render::instances::{referenced_variant_ids, snapshot_factor_stepped};
use crate::render::snapshot_cache::{SnapshotKey, stepped_snapshot_step};
use crate::scene::modifiers::Modifiers;
use crate::scene::shapes_pool::ShapesPool;
use crate::tiles::grid::{Bounds, TileRange, world_to_tiles};
use super::{MAX_SNAPSHOT_BAKES_PER_FRAME, RenderState, SETTLE_FRAMES, alloc_render_target};
use super::providers::DecodedAssets;
use super::tile_space::visible_interest_rects;
use super::tiles::update_subtree_tiles;


/// Snapshot bakes performed SO FAR this frame, across BOTH pre-passes (variant
/// snapshots + effect leaves). Read off the per-frame metrics — each ACTUAL bake
/// bumps `instance_rebakes` / `effect_rebakes` (a cache hit / blit does not), and
/// the counters are reset at frame start — so their sum is the live bake tally the
/// `MAX_SNAPSHOT_BAKES_PER_FRAME` budget gates on. The variant pre-pass runs first,
/// so by the time `bake_effect_leaves` reads this the variant bakes are already
/// counted, giving the two pre-passes one SHARED budget.
pub(super) fn snapshot_bakes_this_frame() -> u32 {
    let m = crate::metrics::frame_metrics();
    m.instance_rebakes.saturating_add(m.effect_rebakes)
}


/// Whether node `id`'s painted-outset world AABB maps to a tile range that
/// overlaps `range` (phase 8b.2). The visible/cold gate for the upload + snapshot
/// pre-passes: an off-screen node's GPU texture / snapshot isn't sampled this
/// frame, so it's not uploaded (it stays CPU-only / un-baked until on-screen).
pub(super) fn node_overlaps_range(
    pool: &ShapesPool,
    modifiers: &Modifiers,
    id: u32,
    range: TileRange,
    scale: f32,
    dpr: f32,
) -> bool {
    let Some(shape) = pool.get(id) else {
        return false;
    };
    let Some(aabb) = pool.world_aabb(id, modifiers) else {
        return false;
    };
    let aabb = aabb.outset(painted_outset(shape));
    let node_range = world_to_tiles(
        &Bounds {
            x: aabb.x,
            y: aabb.y,
            w: aabb.w,
            h: aabb.h,
        },
        scale,
        dpr,
    );
    if node_range.is_empty() || range.is_empty() {
        return false;
    }
    node_range.min_col <= range.max_col
        && node_range.max_col >= range.min_col
        && node_range.min_row <= range.max_row
        && node_range.max_row >= range.min_row
}


/// The DEBOUNCED snapshot bake step — `stepped_snapshot_step` of the EXACT
/// settled `bake_scale` (the SAME anchor tiles bake at after a settle re-tile),
/// NOT the live scale and NOT a ladder band. A continuous zoom sweep keeps every
/// snapshot at its current step (`bake_scale` only moves on settle / the
/// mid-sweep stretch cap; the blit stretches + the canvas matrix re-projects to
/// the live scale) and a mass re-bake fires once the zoom settles + the grid
/// re-tiles — at which point the snapshot is exactly as sharp as the tiles
/// around it. (The old ladder band left an intra-band settle — e.g. zoom 1.5 on
/// the [1,2) band — baked at 1.0 and stretched 1.5×: visibly soft against
/// pixel-exact tiles, snapping sharp only at a band crossing — the reported
/// instances-1k sharpness pulsing.)
pub(super) fn band_snapshot_step(state: &RenderState) -> f32 {
    stepped_snapshot_step(state.bake_scale, state.viewport.dpr)
}


/// Whether the zoom is still MOVING — a continuous sweep past the cold first frame.
/// The bake pre-passes do NOT bake new snapshots while this holds (a fast zoom that
/// brings many nodes on-screen at once would be a bake storm); they blit the existing
/// stretched snapshots and re-bake once the zoom SETTLES. Render-driven, shared by
/// the variant + effect-leaf pre-passes.
pub(super) fn is_mid_zoom_sweep(state: &RenderState) -> bool {
    state.render_settle_frames < SETTLE_FRAMES && state.frame_counter > 1
}


/// VARIANT-SNAPSHOT PRE-PASS (C.7 + ZOOM-STEPPED 8d.3): walk the pool for
/// `Kind::Instance` nodes and bake any referenced-but-missing/stale VARIANT subtree
/// into the unified `SnapshotPool` keyed `SnapshotKey::Variant(id)`, SHARED across
/// every instance of that variant (TS parity: one texture per variant). Runs ONCE
/// per `render()` before the tile walk (AFTER the image decode pre-pass, so a
/// variant containing images snapshots them too). Returns the extracted
/// `variant_id → (Image, local_w, local_h)` map the paint walk's `RenderedInstances`
/// provider blits — the local `(w, h)` rides alongside because the bake is now
/// zoom-stepped, so the snapshot's PIXEL size (`box × step`) differs from the box.
///
/// ZOOM-STEPPED (8d.3, supersedes the C.7 flat-1.0 bake). The snapshot bakes at
/// `snapshot_factor_stepped(box, step)` where `step = stepped_snapshot_step` of the
/// DEBOUNCED tile band — so an instance zoomed to a higher band is SHARP, the step is
/// constant within a band (no per-band re-bake), and the cap (`MAX_SNAPSHOT_PX`,
/// 4096) lowers the step for a large variant rather than exceeding the texture limit.
///
/// RE-BAKE TRIGGERS: a zoom-STEP crossing (the `step` is part of the pool key, like
/// effect leaves) bakes sharper; a CONTENT change is invalidated by `apply_deltas`
/// (`invalidate_variant_snapshots` drops the variant's key when it OR a descendant is
/// touched); a pure pan/within-band zoom REUSES the snapshot (blitted stretched).
///
/// Mirrors `bake_effect_leaves`: an O(1) instance-count short-circuit, a mid-sweep
/// skip (blit existing stretched, don't bake during a continuous zoom), a
/// visible-only gate (off-screen variants aren't baked/LRU-stamped), and the same
/// debounced step. A variant id with no live pool shape (a stale `_reserved` id
/// whose variant left the scene) is skipped → its instances paint nothing.
/// P7 promotion threshold: a variant is snapshot-baked (paint once, blit per
/// instance) only when at least this many VISIBLE instances reference it.
/// Below it the instances paint the variant subtree inline (see the walk's
/// INLINE FALLBACK) — sharper at zoom and cheaper in VRAM for the common
/// used-once-or-twice component.
pub(super) const VARIANT_SNAPSHOT_MIN_INSTANCES: u32 = 3;

pub(super) fn snapshot_referenced_variants(
    state: &mut RenderState,
) -> std::collections::HashMap<u32, (Image, f32, f32)> {
    let mut out: std::collections::HashMap<u32, (Image, f32, f32)> =
        std::collections::HashMap::new();

    // O(1) SHORT-CIRCUIT: no instance nodes → no variant is referenced. The pool
    // keeps `instance_count` incrementally on delta apply, so a scene without
    // instances (flat-100k) pays nothing here. Any lingering variant snapshot was
    // already dropped by the no-longer-referenced retain on the last delta /
    // invalidation; the pool ages cold entries out under pressure regardless.
    if state.pool.instance_count() == 0 {
        return out;
    }

    // Referenced variant ids (each instance's `instance_variant`) — distinct
    // instances of one variant collapse to a single id → one shared snapshot.
    let referenced = referenced_variant_ids(&state.pool);

    // Drop snapshots for variants no longer referenced (every instance of them was
    // deleted / re-pointed) — keeps the pool from growing unbounded across edits.
    // The pool drops every `Variant` key NOT in the referenced set in one pass.
    state
        .snapshot_pool
        .retain_variants(|id| referenced.contains(&id));

    // DEBOUNCED BAKE STEP (mirrors the tile re-tiling debounce): the snapshot
    // step is derived from the EXACT settled `bake_scale` (the same anchor tiles
    // bake at), NOT the live scale — so a continuous zoom SWEEP keeps every
    // snapshot at its current step and the blit just stretches it (the canvas
    // matrix re-projects to the live scale), and a mass re-bake happens once the
    // zoom SETTLES and the grid re-tiles — landing the snapshot exactly as sharp
    // as the surrounding tiles (no intra-band softness pulsing).
    let step = band_snapshot_step(state);
    let frame = state.frame_counter;

    // MID-ZOOM-SWEEP SKIP (mirrors `bake_effect_leaves`). While the zoom is still
    // moving (`render_settle_frames < SETTLE_FRAMES`, past the cold first frame) we do
    // NOT bake new variant snapshots: a fast zoom that brings many instances on-screen
    // at once would be a bake storm. Instead, hand the paint walk every snapshot already
    // valid at the baked step so mid-sweep frames BLIT (stretched) the cached variants;
    // variants without one paint nothing this frame and bake once the zoom SETTLES.
    // Render-driven, not the event-driven `stable_frames` that froze after a zoom-stop
    // (re-bake then only fired on a later pan); lockstep with `start_settle_retile`,
    // which advances `bake_scale` earlier in the same settle frame.
    if is_mid_zoom_sweep(state) {
        for variant_id in &referenced {
            let Some(variant) = state.pool.get(*variant_id) else {
                continue;
            };
            let (vw, vh) = (variant.w, variant.h);
            // We never BAKE mid-sweep. Blit whatever step this variant last baked —
            // the current band's snapshot if it's valid, OR an earlier step as a soft
            // fallback (#1-instance): once the sweep's `step` reflects the new band,
            // a variant only holding the OLD band's snapshot is NOT valid here, and
            // blitting nothing flashed it BLANK. `peek_any` blits the old band stretched
            // (the canvas matrix re-projects to the live scale) until the settle bakes it.
            if let Some(img) = state
                .snapshot_pool
                .peek_any(SnapshotKey::Variant(*variant_id), frame)
            {
                out.insert(*variant_id, (img.clone(), vw, vh));
            }
        }
        return out;
    }

    // PHASE 8b.2: only bake (and LRU-stamp) variants referenced by a VISIBLE
    // instance — an off-screen instance's snapshot isn't sampled this frame, so
    // baking it would just be re-evicted. A cold cached snapshot stays in the pool
    // (un-stamped, ages out under pressure) until an instance scrolls on-screen.
    // BAKE space (matches the schedule's visible range, see decode pre-pass).
    let bake_vp = state.bake_viewport();
    let (_, interest) = visible_interest_rects(&bake_vp);
    let scale = bake_vp.scale;
    let dpr = bake_vp.dpr;
    // Iterate ONLY the instance-node bucket (O(nodes-per-kind), not O(scene)) — same working set as
    // `referenced_variant_ids`, gated to the visible/interest ring here.
    let instance_ids: Vec<u32> = state.pool.instance_ids().collect();
    // P7 PROMOTION GATE: count ALL instances per variant (scene-wide, NOT
    // visibility-filtered). A variant referenced by fewer than
    // `VARIANT_SNAPSHOT_MIN_INSTANCES` instances TOTAL is never baked — its
    // instances paint the variant subtree INLINE in the walk (always sharp at
    // any zoom, no snapshot VRAM). Counting only VISIBLE instances here was a
    // measured mistake: the camera position flipped variants between snapshot
    // and inline mid-scene (zoom-1x sees 2 of a variant's 50 instances → the
    // SSIM corpus caught the inline/snapshot pixel divergence as a NEW parity
    // failure). The promotion decision must be camera-independent; VISIBILITY
    // still gates WHICH promoted variants bake this frame (below) — an
    // off-screen variant's snapshot isn't sampled, so baking it would just be
    // re-evicted.
    let mut total_variant_counts: std::collections::HashMap<u32, u32> =
        std::collections::HashMap::new();
    for &id in &instance_ids {
        if let Some(variant) = state.pool.get(id).and_then(|s| s.instance_variant) {
            *total_variant_counts.entry(variant).or_insert(0) += 1;
        }
    }
    let visible_variants: std::collections::HashSet<u32> = instance_ids
        .iter()
        .filter(|&&id| node_overlaps_range(&state.pool, &state.modifiers, id, interest, scale, dpr))
        .filter_map(|&id| state.pool.get(id).and_then(|s| s.instance_variant))
        .filter(|v| total_variant_counts.get(v).copied().unwrap_or(0) >= VARIANT_SNAPSHOT_MIN_INSTANCES)
        .collect();

    // Variants whose snapshot ACTUALLY (re)baked this frame — their instances must
    // repaint with the new pixels (the post-loop dirty below). #1-instance.
    let mut baked_now: Vec<u32> = Vec::new();
    for variant_id in referenced {
        if !visible_variants.contains(&variant_id) {
            continue; // off-screen this frame — don't bake/stamp (let it age out)
        }
        // SETTLE-BAKE BUDGET (shared with `bake_effect_leaves`). Over budget → blit
        // only an already-valid snapshot, never bake a new one this frame; the rest
        // bake on later frames as the budget refreshes (the settle storm is spread).
        if snapshot_bakes_this_frame() >= MAX_SNAPSHOT_BAKES_PER_FRAME {
            let Some(variant) = state.pool.get(variant_id) else {
                continue;
            };
            let (vw, vh) = (variant.w, variant.h);
            // Over budget: never bake here. If the current-step snapshot isn't valid,
            // DEFER the re-bake (record it so `render` forces `Partial` and the loop
            // stays awake to bake it next frame; no tile re-dirty — the instance is
            // painted THIS frame from the fallback below). EITHER WAY blit whatever
            // step this variant last baked (`peek_any`) — the current band's snapshot
            // if valid, else the old band's as a soft fallback (#1-instance) — so a
            // deferred instance never flashes BLANK while its re-bake is pending.
            if !state
                .snapshot_pool
                .is_valid(SnapshotKey::Variant(variant_id), step, 0)
            {
                state.deferred_bake_ids.push(variant_id);
            }
            if let Some(img) = state
                .snapshot_pool
                .peek_any(SnapshotKey::Variant(variant_id), frame)
            {
                out.insert(variant_id, (img.clone(), vw, vh));
            }
            continue;
        }
        // Whether the current-step snapshot was ALREADY valid before this bake — if
        // not, the closure below produces FRESH pixels and the instances must repaint.
        let was_valid = state
            .snapshot_pool
            .is_valid(SnapshotKey::Variant(variant_id), step, 0);
        let Some(variant) = state.pool.get(variant_id).cloned() else {
            continue; // stale variant id — the subtree left the scene
        };
        let (vx, vy, vw, vh) = (variant.x, variant.y, variant.w, variant.h);
        // Zoom-stepped factor + device size, capped at MAX_SNAPSHOT_PX (4096). A
        // large variant at a high band has its step reduced to fit (down to flat 1.0).
        let Some((factor, surf_w, surf_h)) = snapshot_factor_stepped(vw, vh, step) else {
            continue; // degenerate variant box — nothing to snapshot
        };

        // Split the borrow: `get_or_bake` needs `&mut snapshot_pool`; the bake
        // closure needs `&mut ctx` + `&pool` + `&assets` + `&fonts`. Destructure so
        // the closure captures only those, not all of `state`.
        let RenderState {
            ctx,
            snapshot_pool,
            pool,
            assets,
            modifiers,
            fonts,
            ..
        } = state;
        let image = snapshot_pool
            .get_or_bake(SnapshotKey::Variant(variant_id), step, 0, frame, || {
                let surface = alloc_render_target(ctx, surf_w, surf_h);
                // GPU alloc failure → no cache this frame (the instance paints
                // nothing, retried next frame). Never panic on the render thread.
                let mut surface = surface?;
                // Render the variant subtree into the offscreen surface. The image
                // provider lets nested images in the variant resolve; nested
                // instances get an empty provider inside `snapshot_variant`.
                let images = DecodedAssets(assets);
                snapshot_variant(
                    surface.canvas(),
                    pool,
                    modifiers,
                    &images,
                    fonts,
                    variant_id,
                    vx,
                    vy,
                    factor,
                );
                let snapshot = surface.image_snapshot();
                // METRICS (8d.3): one ACTUAL variant re-bake. A cache hit / shared
                // blit never reaches this closure, so `instance_rebakes` counts
                // re-bakes — the cold frame bakes once per variant (shared across its
                // instances), a warm idle frame bakes 0.
                crate::metrics::bump_instance_rebakes();
                // Exact VRAM footprint: surf_w × surf_h × 4 (RGBA8) — the SAME
                // number `vram_report`'s snapshot estimate sums.
                let bytes = (surf_w as usize) * (surf_h as usize) * 4;
                Some((snapshot, bytes))
            })
            .cloned();

        if let Some(image) = image {
            out.insert(variant_id, (image, vw, vh));
            if !was_valid {
                baked_now.push(variant_id);
            }
        }
    }

    // #1-instance: a variant that JUST (re)baked has NEW snapshot pixels its instances
    // must show. The instances sit elsewhere on the canvas, so on a non-cold frame
    // (a budget-DEFERRED bake landing a frame late, or a band-step re-bake) their tiles
    // are already clean and would keep showing the pre-bake state — blank on the first
    // bake, the old step after a band cross. Dirty them HERE, before `render` builds
    // the tile schedule (which drains `grid.take_dirty()`), so the SAME frame repaints
    // them with the fresh snapshot. `instances_of` returns an owned Vec, so the `&pool`
    // borrow ends before `update_subtree_tiles` takes `&mut state`.
    for v in baked_now {
        for inst in state.pool.instances_of(v) {
            update_subtree_tiles(state, inst);
        }
    }

    out
}
