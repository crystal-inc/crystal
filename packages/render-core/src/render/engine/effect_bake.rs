use skia_safe::{Color, Image};
use crate::render::effect_cache::{bake_effect_leaf, padded_local_box, should_cache_effect_leaf};
use crate::render::effects::painted_outset;
use crate::render::snapshot_cache::{SnapshotKey, fits_cap};
use super::{MAX_SNAPSHOT_BAKES_PER_FRAME, RenderState, alloc_render_target};
use super::snapshot_variants::{MIN_CACHE_DEVICE_PX, band_snapshot_step, is_mid_zoom_sweep, node_overlaps_range, snapshot_bakes_this_frame};
use super::tile_space::visible_interest_rects;

/// EFFECT-LEAF BAKE PRE-PASS (8d.1) — the SPEED MECHANISM for the effects-2k
/// scene. Walk the pool for VISIBLE, ELIGIBLE effect leaves (`should_cache_effect_
/// leaf` + within the 4096² cap at the current zoom step) and bake any whose
/// snapshot is missing/stale into the shared `SnapshotPool` at `stepped_snapshot_
/// step` resolution. Runs ONCE per `render()` BEFORE the tile walk (mirrors
/// `snapshot_referenced_variants`), so the per-tile paint takes a read-only `&Image`
/// provider that BLITS each cached leaf instead of rebuilding the live filter chain
/// in every tile it touches.
///
/// Returns the extracted `node_id → Image` map fed to `EffectSnapshots` (the pool
/// borrow can't coexist with the read-only paint provider — like `RenderedInstances`
/// the immutable handles are pulled up front).
///
/// VISIBLE-ONLY (mirrors the instance/asset gates): only leaves overlapping the
/// interest range are baked + LRU-stamped this frame. An off-screen leaf isn't
/// blitted, so baking it would just be re-evicted — its cached entry (if any) stays
/// un-stamped and ages out under pressure.
///
/// RE-BAKE TRIGGERS (correctness): the `SnapshotPool` key is `(node id, step)`; a
/// zoom-STEP crossing (`stepped_snapshot_step` changed) re-bakes at the new
/// resolution, a CONTENT change is invalidated by `apply_deltas` (the touched-set
/// drops the entry → bakes fresh), and a pure pan/move REUSES the entry (it
/// translates for free at the blit). Each ACTUAL bake bumps `effect_rebakes` (the
/// 8a counter, now a re-bake count — a blitted hit is NOT a re-bake).
///
/// LOD: shadows-off (`show_shadows == false`, far zoom-out) means the leaf paints
/// no drop/inner shadows live, so there's nothing expensive to cache — the whole
/// pre-pass is skipped and the paint walk's `effect_cached` gate (also `show_shadows`
/// gated) takes the live (now shadow-free) path. The held LOD flip already cleared
/// the tile textures, so no stale cached pixels survive the flag change.
pub(super) fn bake_effect_leaves(state: &mut RenderState) -> std::collections::HashMap<u32, Image> {
    let mut out: std::collections::HashMap<u32, Image> = std::collections::HashMap::new();

    // Shadows off → no effect chain is painted live, so there's nothing to cache.
    if !state.lod_flags.show_shadows {
        return out;
    }

    // O(1) SHORT-CIRCUIT: no node carries a visible effect → no leaf is eligible to
    // bake. The pool keeps `effect_node_count` (shapes with ≥1 visible effect)
    // incrementally on delta apply, so an effect-free scene (flat-100k) skips BOTH
    // the mid-sweep scan and the candidate-collection scan below. (`effect_node_
    // count` is a superset of the full per-node `should_cache_effect_leaf`
    // eligibility — when it's 0, no node can be eligible, so the skip is sound.)
    if state.pool.effect_node_count() == 0 {
        return out;
    }

    // MID-ZOOM-SWEEP SKIP (mirrors the tile re-tiling debounce). While the zoom is
    // still moving (`render_settle_frames < SETTLE_FRAMES`) we do NOT bake new
    // snapshots: a fast zoom-out can bring a whole shadow-heavy scene on-screen at
    // once, and baking every newly-visible leaf in one frame is a stall (the bench's
    // zoom-sweep spike). Instead, leaves that already have a snapshot keep blitting
    // it STRETCHED (the canvas matrix re-projects to the live scale, exactly like the
    // stale-scale tile blit), and leaves WITHOUT one paint live (cheap mid-sweep —
    // they're shrinking toward sub-pixel). When the zoom SETTLES (`render_settle_frames`
    // reaches `SETTLE_FRAMES`) the bake resumes and the now-stable visible leaves bake
    // once. Render-driven, not the event-driven `stable_frames` that froze after a
    // zoom-stop (re-bake then only fired on a later pan). The very first frame
    // (`frame_counter <= 1`, the cold paint) is allowed through so the initial view
    // caches. Returning the (still-valid) extracted snapshots below keeps mid-sweep
    // blits working off the existing pool.
    if is_mid_zoom_sweep(state) {
        // Still hand the paint walk every snapshot that's currently valid at the
        // baked step so mid-sweep frames BLIT (not re-bake) the cached leaves.
        let step = band_snapshot_step(state);
        let frame = state.frame_counter;
        // Only effect-bearing nodes can have an effect-leaf snapshot — iterate the
        // bucket, not the whole pool (O(nodes-per-kind), not O(scene)).
        let referenced: Vec<u32> = state.pool.effect_node_ids().collect();
        for id in referenced {
            if state
                .snapshot_pool
                .is_valid(SnapshotKey::EffectLeaf(id), step, 0)
            {
                if let Some(img) = state.snapshot_pool.get_or_bake(
                    SnapshotKey::EffectLeaf(id),
                    step,
                    0,
                    frame,
                    || None, // valid → never invoked; just stamps + returns the image
                ) {
                    out.insert(id, img.clone());
                }
            }
        }
        return out;
    }

    // BAKE scale/dpr for VISIBILITY classification (`node_overlaps_range` below) so
    // an effect leaf that WILL paint into a scheduled tile is baked — matching the
    // schedule's bake-space visible range. The MIN-DEVICE-SIZE gate further down
    // uses the LIVE factor instead (it's about the live on-screen pixel size).
    let bake_vp = state.bake_viewport();
    let scale = bake_vp.scale;
    let dpr = bake_vp.dpr;
    // DEBOUNCED BAKE STEP (mirrors the tile re-tiling debounce). The snapshot step
    // is derived from the DEBOUNCED tile band (`baked_step`), NOT the live scale —
    // so a continuous zoom SWEEP (which never settles) keeps every snapshot at its
    // current step and the paint blit just STRETCHES it (the canvas world matrix
    // re-projects to the live scale), exactly like the stale-scale tile blit. The
    // step (and thus a mass re-bake) only advances when the zoom SETTLES and the
    // grid re-tiles at the new band — so the sweep stays cheap (no per-band re-bake
    // storm) and the view sharpens once on settle. Without this, every band crossing
    // mid-sweep re-baked all visible leaves (the 8d.1 review regression).
    let step = band_snapshot_step(state);
    let frame = state.frame_counter;
    let (_, interest) = visible_interest_rects(&bake_vp);

    // Collect eligible VISIBLE effect-leaf ids first (immutable pool borrow), then
    // bake the missing/stale ones (mutable pool/ctx borrow) — mirrors the
    // snapshot/decode pre-passes' two-phase shape.
    //
    // MIN-DEVICE-SIZE GATE (the zoom-out regression fix). A leaf whose painted
    // DEVICE footprint at the live scale is below `MIN_CACHE_DEVICE_PX` is NOT baked
    // — its live shadow filter is a tiny kernel (cheap), so caching it isn't worth a
    // bake, and a fast zoom-OUT that brings the whole shadow-heavy scene on-screen
    // at once would otherwise bake thousands of soon-sub-pixel leaves in one frame
    // (the burst the bench exposed). The paint walk's `effect_cached` is then a MISS
    // → the cheap live path runs. The cache's value is at NORMAL working zoom where
    // shadows are large and expensive; this keeps it there. Any already-cached entry
    // for a now-too-small leaf is dropped (it ages out / re-bakes if it grows back).
    let live_factor = state.viewport.factor();
    let mut candidates: Vec<u32> = Vec::new();
    let mut too_small: Vec<u32> = Vec::new();
    // Iterate ONLY the effect-node bucket (O(nodes-per-kind), not O(scene)): a node with no visible
    // effect can never be an effect-leaf candidate, so scanning the whole pool was
    // pure waste. `should_cache_effect_leaf` still applies the FULL eligibility per
    // bucketed node (the bucket is a superset of that predicate).
    let effect_ids: Vec<u32> = state.pool.effect_node_ids().collect();
    for id in effect_ids {
        let Some(s) = state.pool.get(id) else { continue };
        if !should_cache_effect_leaf(s, &state.pool, &state.modifiers) {
            continue;
        }
        if !node_overlaps_range(&state.pool, &state.modifiers, id, interest, scale, dpr) {
            continue;
        }
        // Largest painted dimension × live device factor. Below the threshold the
        // live filter is a tiny cheap kernel → don't cache.
        let painted = (s.w.max(s.h) + 2.0 * painted_outset(s)) * live_factor;
        if painted < MIN_CACHE_DEVICE_PX {
            too_small.push(id);
        } else {
            candidates.push(id);
        }
    }
    // Drop any cached entry for a now-too-small leaf (separate pass — can't mutate
    // the pool while the immutable id walk above borrows it).
    for id in too_small {
        state.snapshot_pool.invalidate(SnapshotKey::EffectLeaf(id));
    }

    for id in candidates {
        // SETTLE-BAKE BUDGET. Once this frame has spent its combined snapshot-bake
        // budget (variants baked earlier in `snapshot_referenced_variants` + effect
        // leaves baked so far), stop baking NEW snapshots — but keep handing the paint
        // walk any leaf whose snapshot is ALREADY valid at this step (a blit, not a
        // bake). A leaf without one paints live this frame and bakes on a later frame
        // once the budget refreshes — the storm is spread, not stalled.
        if snapshot_bakes_this_frame() >= MAX_SNAPSHOT_BAKES_PER_FRAME {
            // Only blit an entry already VALID at this step; leave a stale-step entry
            // untouched (it still stretch-blits) and never bake here. Record the id as
            // DEFERRED so `render` re-dirties its tiles + stays awake to bake it next
            // frame (unless it's already valid → nothing to defer).
            if state
                .snapshot_pool
                .is_valid(SnapshotKey::EffectLeaf(id), step, 0)
            {
                if let Some(img) = state.snapshot_pool.get_or_bake(
                    SnapshotKey::EffectLeaf(id),
                    step,
                    0,
                    frame,
                    || None,
                ) {
                    out.insert(id, img.clone());
                }
            } else {
                state.deferred_bake_ids.push(id);
            }
            continue;
        }
        let Some(shape) = state.pool.get(id).cloned() else {
            continue;
        };
        let eff = state.modifiers.effective_local(&shape);
        let (_, _, padded_w, padded_h) = padded_local_box(&shape, &eff);
        if padded_w <= 0.0 || padded_h <= 0.0 {
            continue; // degenerate box — nothing to bake
        }
        // 4096² CAP: a padded box whose device size exceeds the cap at this step
        // FALLS BACK to the live filter (no cache) — the paint walk's miss is the
        // live path. Drop any stale entry so it doesn't blit at the wrong res.
        if !fits_cap(padded_w, padded_h, step) {
            state.snapshot_pool.invalidate(SnapshotKey::EffectLeaf(id));
            continue;
        }

        let key = SnapshotKey::EffectLeaf(id);
        // CONTENT VERSION: effect-leaf content invalidation is driven by the delta
        // touched-set (`apply_deltas` drops the entry), so the pool's content key is
        // a constant 0 — staleness is "entry present" vs "invalidated". The STEP is
        // the live re-bake key (a zoom-step crossing re-bakes); a within-band pan
        // reuses. `get_or_bake` runs the bake closure only on a miss/step-change.
        let surf_w = (padded_w * step).ceil().max(1.0) as i32;
        let surf_h = (padded_h * step).ceil().max(1.0) as i32;
        let show_shadows = state.lod_flags.show_shadows;

        // Split the borrow: `get_or_bake` needs `&mut snapshot_pool` while the bake
        // closure needs `&mut ctx` + `&pool` + `&shape`. Destructure so the closure
        // captures only `ctx` (+ the by-value shape/eff/dims), not all of `state`.
        let RenderState {
            ctx,
            snapshot_pool,
            ..
        } = state;
        let image = snapshot_pool
            .get_or_bake(key, step, 0, frame, || {
                let surface = alloc_render_target(ctx, surf_w, surf_h);
                // GPU alloc failure → no cache this frame (the leaf paints live,
                // retried next frame). Never panic on the render thread.
                let mut surface = surface?;
                surface.canvas().clear(Color::TRANSPARENT);
                surface.canvas().scale((step, step));
                bake_effect_leaf(surface.canvas(), &shape, &eff, show_shadows);
                let snapshot = surface.image_snapshot();
                // METRICS (8a.1, re-baselined by 8d.1): one ACTUAL effect re-bake.
                // A blitted cache hit does NOT reach here, so `effect_rebakes` now
                // counts re-bakes, not every build — the counter the cache must drop.
                crate::metrics::bump_effect_rebakes(1);
                let bytes = (surf_w as usize) * (surf_h as usize) * 4;
                Some((snapshot, bytes))
            })
            .cloned();

        if let Some(image) = image {
            out.insert(id, image);
        }
    }

    out
}
