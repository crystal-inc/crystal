use skia_safe::{gpu};
use crate::render::eviction::{EvictPool, EvictionReport, WarmSet, compute_warm_set};
use crate::render::snapshot_cache::SnapshotKey;
use crate::tiles::grid::Tile;
use super::RenderState;
use super::tile_space::{viewport_center_tile, visible_interest_rects};
use super::tiles::drop_tile;

/// CROSS-POOL PRIORITY EVICTION ENTRY (phase 8b.2). Read total VRAM; if it is at
/// or below the soft target nothing happens (the cheap common path — one
/// resource-cache read). Otherwise build the warm set and run the priority-order
/// eviction until total estimated VRAM is back under the target. Returns the
/// per-pool `EvictionReport` (used by the forced-eviction test to assert the
/// pool ORDER; pure observability otherwise).
/// What the over-target handler should do, decided purely from the budget target
/// and Skia's `(resource_bytes, purgeable)` reading — split out so the THRESHOLD
/// policy (the bug was judging on TOTAL, not PINNED) is unit-tested without Skia.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum OverTargetAction {
    /// Under target on pinned bytes AND nothing reclaimable over target → no-op.
    Nothing,
    /// Pinned working set fits, but the TOTAL is over target because Skia is still
    /// holding purgeable scratch (our own evicted tiles + bake scratch) → reclaim
    /// it; never touch a cached tile.
    PurgeThenNothing,
    /// The PINNED working set itself exceeds the target → reclaim scratch first,
    /// then evict pools against whatever remains resident.
    PurgeThenEvict,
}


/// Decide the over-target action from the budget soft target and Skia's resource
/// reading. PINNED = `resource_bytes − purgeable`: our CACHED tiles are LOCKED
/// (the pool holds their `Surface` refs) so they are not purgeable, whereas the
/// purgeable bytes are overwhelmingly our OWN just-evicted tile textures + bake
/// scratch Skia hasn't reclaimed. Judging on the inflated TOTAL evicts still-cached
/// tiles needlessly and the re-raster churn refills the purgeable pile — a
/// self-sustaining eviction loop (measured: ~53% tile cache hit-rate, thousands of
/// evictions, VRAM pinned at the cap). Judging on PINNED breaks the loop.
fn over_target_action(soft_target: usize, resource_bytes: usize, purgeable: usize) -> OverTargetAction {
    let pinned = resource_bytes.saturating_sub(purgeable);
    if pinned > soft_target {
        OverTargetAction::PurgeThenEvict
    } else if resource_bytes > soft_target && purgeable > 0 {
        OverTargetAction::PurgeThenNothing
    } else {
        OverTargetAction::Nothing
    }
}


pub(super) fn run_priority_eviction_if_over_target(state: &mut RenderState) -> EvictionReport {
    let soft_target = state.budget.soft_target_bytes();
    let (_, resource_bytes, purgeable) = crate::metrics::read_vram(&state.ctx);

    match over_target_action(soft_target, resource_bytes, purgeable) {
        OverTargetAction::Nothing => EvictionReport::default(),
        OverTargetAction::PurgeThenNothing => {
            // Reclaim the purgeable scratch so the cache total reflects reality and
            // leaves headroom — `AllResources` purges only UNLOCKED resources
            // (scratch + our already-dropped tiles); a locked/in-use texture (a
            // cached tile, the live atlas) is never freed.
            state
                .ctx
                .purge_unlocked_resources(gpu::PurgeResourceOptions::AllResources);
            EvictionReport::default()
        }
        OverTargetAction::PurgeThenEvict => {
            // Genuinely over budget on PINNED bytes (working set too big for the
            // cap). Reclaim scratch first (free, no tile loss), then size the pool
            // eviction against whatever is still resident after the purge.
            state
                .ctx
                .purge_unlocked_resources(gpu::PurgeResourceOptions::AllResources);
            let (_, resource_bytes, _) = crate::metrics::read_vram(&state.ctx);
            if resource_bytes <= soft_target {
                return EvictionReport::default();
            }
            let need = resource_bytes - soft_target;
            let warm = build_warm_set(state);
            run_priority_eviction(state, &warm, need)
        }
    }
}


/// Build the frame's WARM set from the current viewport's visible tile range —
/// the SAME range the paint schedule used, so the cold/warm signal can never
/// disagree with what's on screen.
fn build_warm_set(state: &RenderState) -> WarmSet {
    // BAKE space — the SAME tile space the paint schedule + grid use, so the
    // warm/cold signal can never disagree with which baked tiles are on screen
    // (a live-scale range here would protect the wrong tiles at any unsettled zoom).
    let bake_vp = state.bake_viewport();
    // Protect the INTEREST range (visible + one ring), not just visible: the
    // schedule now pre-bakes that margin (overscan), so a just-off-screen tile must
    // survive eviction until it scrolls in — else it bakes then immediately evicts
    // (thrash) and the leading edge blanks anyway. Interest is a superset of
    // visible, so on-screen tiles stay protected.
    let (_visible, interest) = visible_interest_rects(&bake_vp);
    compute_warm_set(
        &state.pool,
        &state.modifiers,
        interest,
        bake_vp.scale,
        bake_vp.dpr,
    )
}


/// Run the cross-pool eviction in PRIORITY ORDER (`EvictPool::ORDER`), freeing
/// entries until the estimated freed bytes reach `need` (back under the soft
/// target) or every evictable pool is exhausted. Each pool's eviction is
/// COLD-first + LRU-within-cold; the order guarantees a cold off-screen tile /
/// instance / image goes BEFORE any near-viewport static — and a VISIBLE tile or
/// an on-screen texture is NEVER touched (they're excluded from the cold set).
///
/// Estimating freed bytes (rather than re-reading `resource_bytes` per eviction)
/// avoids a GPU flush per drop; the post-frame Skia backstop + next frame's read
/// correct any estimate drift, and the test asserts the LINE is held with a real
/// `read_vram` after the camera script.
fn run_priority_eviction(state: &mut RenderState, warm: &WarmSet, need: usize) -> EvictionReport {
    let mut report = EvictionReport::default();
    let mut freed: usize = 0;

    for pool in EvictPool::ORDER {
        if freed >= need {
            break;
        }
        match pool {
            EvictPool::ColdTiles => {
                freed += evict_cold_tiles(state, warm, need - freed, &mut report);
            }
            EvictPool::ColdInstances => {
                freed += evict_cold_instances(state, warm, need - freed, &mut report);
            }
            EvictPool::ColdImages => {
                freed += evict_cold_images(state, warm, need - freed, &mut report);
            }
            EvictPool::Level2Layers => {
                // 8d.1: shed cold EFFECT-LEAF snapshots from the unified
                // SnapshotPool (the variant snapshots shed at the ColdInstances /
                // NearStatics slots above/below — keep them protected here so the
                // priority order holds: instances before this slot's leaves). A
                // snapshot used THIS frame (baked/blitted, stamped `last_used ==
                // frame_counter`) is warm and never a candidate — `evict_lru`
                // excludes this-frame entries by construction, so a visible leaf's
                // snapshot is protected without a per-id warm set. Cold leaves shed
                // LRU-oldest first; they re-bake on next reference (safe). When
                // 8d.2a adds level-2 layers they share this same pool + slot.
                let frame = state.frame_counter;
                let (snap_freed, _) = state.snapshot_pool.evict_lru(
                    need - freed,
                    |key| matches!(key, SnapshotKey::Variant(_)),
                    frame,
                );
                freed += snap_freed;
            }
            EvictPool::NearStatics => {
                // LAST app resort before the Skia backstop: relax the instance
                // cold filter to ANY snapshot (near-viewport statics included),
                // LRU-oldest first. Only reached when 1–3 didn't free enough.
                freed += evict_any_instances_lru(state, need - freed, &mut report);
            }
        }
    }
    report
}


/// (1) Evict COLD off-screen cached TILES — those whose baked world footprint
/// maps to a tile fully outside the visible range — farthest-from-view first
/// (Chebyshev, the SAME metric the tile pool's own eviction uses), until `need`
/// bytes are freed or no cold tile remains. VISIBLE tiles are never candidates.
fn evict_cold_tiles(
    state: &mut RenderState,
    warm: &WarmSet,
    need: usize,
    report: &mut EvictionReport,
) -> usize {
    use crate::tiles::pool::TILE_BYTES;
    // BAKE space — `bake_factors` keys + the warm set's visible range are all in
    // bake tile space, so the center this Chebyshev-sorts against must match.
    let center = viewport_center_tile(&state.bake_viewport());
    // Cold = a cached tile NOT in the visible range. Sort farthest-first so the
    // least-likely-to-be-looked-at tile sheds first (mirrors the pool policy).
    let mut cold: Vec<Tile> = state
        .bake_factors
        .keys()
        .copied()
        .filter(|t| !warm.tile_is_visible(*t))
        .collect();
    cold.sort_by_key(|t| std::cmp::Reverse(crate::tiles::pending::chebyshev(*t, center)));

    let mut freed = 0;
    for tile in cold {
        if freed >= need {
            break;
        }
        if drop_tile(state, tile).is_some() {
            freed += TILE_BYTES;
            report.tiles += 1;
            crate::metrics::bump_evictions();
        }
    }
    freed
}


/// (2) Evict COLD off-screen INSTANCE snapshots (8d.3) — `SnapshotKey::Variant`
/// entries whose variant is NOT referenced by any visible instance — LRU (oldest
/// `last_used`) first, until `need` bytes freed. The variant snapshots live in the
/// unified `SnapshotPool`, so this calls `evict_lru` with a `keep` filter that
/// PROTECTS every effect-leaf entry (a different pool slot) AND every warm variant.
/// Re-bakeable: the pre-pass re-snapshots on the next reference, so safe.
fn evict_cold_instances(
    state: &mut RenderState,
    warm: &WarmSet,
    need: usize,
    report: &mut EvictionReport,
) -> usize {
    let frame = state.frame_counter;
    let (freed, dropped) = state.snapshot_pool.evict_lru(
        need,
        |key| match key {
            // Protect effect-leaf snapshots (Level2Layers slot owns those) AND warm
            // variants (referenced by a visible instance this frame).
            SnapshotKey::EffectLeaf(_) => true,
            SnapshotKey::Variant(id) => warm.warm_variants.contains(id),
        },
        frame,
    );
    report.instances += dropped;
    for _ in 0..dropped {
        crate::metrics::bump_evictions();
    }
    freed
}


/// (5) LAST-RESORT instance eviction (8d.3): ANY variant snapshot (cold OR
/// near-viewport static), LRU-oldest first. Reached only when cold tiles/instances/
/// images didn't free enough — the near-viewport statics this sheds are the
/// highest-value app-evictable pool before the Skia backstop takes over. Still
/// protects effect-leaf entries (their slot ran already); the near-static variant
/// drops are re-attributed to the `statics` tally.
fn evict_any_instances_lru(
    state: &mut RenderState,
    need: usize,
    report: &mut EvictionReport,
) -> usize {
    let frame = state.frame_counter;
    let (freed, dropped) = state.snapshot_pool.evict_lru(
        need,
        // Keep only effect leaves (their pool slot owns them); ANY variant is fair
        // game now — including near-viewport statics.
        |key| matches!(key, SnapshotKey::EffectLeaf(_)),
        frame,
    );
    report.statics += dropped;
    for _ in 0..dropped {
        crate::metrics::bump_evictions();
    }
    freed
}


/// (3) Evict COLD IMAGE textures — assets NOT referenced by any visible image
/// node — LRU (oldest `last_used`) first. KEEPS THE CPU SOURCE: only the
/// `gpu_texture` is dropped (freeing VRAM); `cpu_source` + `bytes` stay, so the
/// next reference re-uploads via `new_texture_image` with NO re-decode (the
/// keep-source contract). Frees the texture's estimated VRAM (`px × 4 × 1.33`).
///
/// LEVER 2 (8e.2): a VISIBLE image's texture is NEVER a candidate — dropping a
/// texture a node draws THIS frame just forces an immediate re-upload next frame
/// (the thrash the profiler caught: evict→re-upload→over-budget→evict, up to a
/// 2.5s freeze). An asset is protected when it's in the warm set (its node's AABB
/// overlaps the visible screen) OR it was referenced/uploaded THIS frame
/// (`last_used == frame_counter` — the interest ring `decode_referenced_assets`
/// uploads one ring wider than `warm` protects, mirroring the snapshot pools'
/// this-frame protection). Only truly OFF-SCREEN, not-this-frame assets shed.
fn evict_cold_images(
    state: &mut RenderState,
    warm: &WarmSet,
    need: usize,
    report: &mut EvictionReport,
) -> usize {
    let frame = state.frame_counter;
    let mut cold: Vec<(u32, u64)> = state
        .assets
        .iter()
        .filter(|(id, e)| {
            e.gpu_texture.is_some()
                && !warm.warm_assets.contains(*id)
                // This-frame protection: an asset referenced/uploaded this frame
                // is immediately re-needed — never evict it (the thrash guard).
                && e.last_used != frame
        })
        .map(|(id, e)| (*id, e.last_used))
        .collect();
    cold.sort_by_key(|&(_, last_used)| last_used); // oldest first

    let mut freed = 0;
    for (id, _) in cold {
        if freed >= need {
            break;
        }
        if let Some(entry) = state.assets.get_mut(&id) {
            if let Some(tex) = entry.gpu_texture.take() {
                // Estimated VRAM the dropped texture held (mip overhead ×1.33),
                // matching `vram_report`'s image_est formula.
                let px = (tex.width() as usize) * (tex.height() as usize) * 4;
                freed += px + px / 3;
                report.images += 1;
                crate::metrics::bump_evictions();
                // `tex` drops here → the GPU texture is released; `cpu_source`
                // stays on the entry for a cheap re-upload.
            }
        }
    }
    freed
}


#[cfg(test)]
mod eviction_policy_tests {
    //! The over-target threshold policy: eviction must judge PINNED bytes
    //! (`resource_bytes − purgeable`), not the inflated TOTAL. Locks the fix for
    //! the self-sustaining eviction loop (evict tiles → re-raster → purgeable
    //! refills total → evict again → ~53% cache hit-rate).
    use super::{over_target_action, OverTargetAction};

    const MB: usize = 1024 * 1024;

    #[test]
    fn purgeable_inflated_total_with_room_pinned_only_purges_never_evicts() {
        // The measured bug scenario: total 451 MB is over the 410 MB target, but
        // 296 MB of it is purgeable scratch → pinned 155 MB is well under target.
        // The OLD code evicted tiles here (churn); the fix only reclaims scratch.
        let target = 410 * MB;
        assert_eq!(
            over_target_action(target, 451 * MB, 296 * MB),
            OverTargetAction::PurgeThenNothing
        );
    }

    #[test]
    fn pinned_working_set_over_target_still_evicts_pools() {
        // Genuinely too much LOCKED (in-use) VRAM for the cap → must evict.
        let target = 410 * MB;
        assert_eq!(
            over_target_action(target, 500 * MB, 20 * MB),
            OverTargetAction::PurgeThenEvict
        );
    }

    #[test]
    fn comfortably_under_target_is_a_no_op() {
        let target = 410 * MB;
        assert_eq!(
            over_target_action(target, 250 * MB, 40 * MB),
            OverTargetAction::Nothing
        );
    }

    #[test]
    fn total_at_target_with_no_purgeable_is_a_no_op() {
        // Boundary: total == target, nothing reclaimable → nothing to do.
        let target = 410 * MB;
        assert_eq!(
            over_target_action(target, 410 * MB, 0),
            OverTargetAction::Nothing
        );
    }
}
