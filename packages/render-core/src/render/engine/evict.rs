use super::tile_space::{tile_on_screen, viewport_center_tile, visible_interest_rects};
use super::tiles::drop_tile;
use super::RenderState;
use crate::render::eviction::{EvictPool, EvictionReport, WarmSet};
use crate::render::snapshot_cache::SnapshotKey;
use crate::tiles::grid::Tile;
use skia_safe::gpu;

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
    /// The estimate suggests reclaimable scratch accounts for the excess.
    /// Attempt reclamation before touching a cached tile or draining the queue.
    PurgeThenNothing,
    /// The PINNED working set itself exceeds the target → reclaim scratch first,
    /// then evict pools against whatever remains resident.
    PurgeThenEvict,
}

/// Select a pressure action using Skia's budgeted total and purgeable bytes.
/// Their difference estimates locked usage: cached surfaces cannot be purged,
/// while dropped tiles and bake scratch often can. It is not exact pinned VRAM,
/// because purgeable bytes also include resources outside the budgeted total.
/// The caller must re-read actual usage after reclamation before skipping the
/// pressure drain. This avoids evicting useful tiles merely because scratch
/// inflated the total, without trusting the estimate as a memory limit.
fn over_target_action(
    soft_target: usize,
    resource_bytes: usize,
    purgeable: usize,
) -> OverTargetAction {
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
    #[cfg(debug_assertions)]
    let _diagnostic_scope = crate::diagnostics::functions::Scope::enter(
        crate::diagnostics::functions::Function::TileEviction,
    );

    // Optional raster scratch is cheaper to discard than document content when
    // the pinned working set crosses the hard ceiling. In-flight snapshots stay
    // charged until the existing pressure drain below completes.
    let usage = state.ctx.resource_cache_usage().resource_bytes;
    let pinned = usage.saturating_sub(state.ctx.resource_cache_purgeable_bytes());
    if pinned > state.budget.cap_bytes() {
        state.coverage.clear();
    }
    let soft_target = state.budget.soft_target_bytes();
    let (_, resource_bytes, purgeable) = crate::metrics::read_vram(&state.ctx);

    // THE CHEAP COMMON PATH: at or under the soft target on the RAW read → one
    // resource-cache read, no sync, no eviction work. Every steady-state frame
    // takes this exit.
    let action = over_target_action(soft_target, resource_bytes, purgeable);
    if action == OverTargetAction::Nothing {
        return EvictionReport::default();
    }
    state.invalidate_zoom_preview();

    // Reclaim already-unlocked resources before waiting for work in flight.
    // The existing estimate selects a cheap attempt, not permission to skip the
    // pressure drain: Skia's budgeted total and purgeable bytes need not cover
    // the same resources. Only a fresh TOTAL at/below the target proves that
    // reclamation sufficed. Otherwise retain the synchronized fallback below.
    if action == OverTargetAction::PurgeThenNothing {
        state
            .ctx
            .purge_unlocked_resources(gpu::PurgeResourceOptions::AllResources);
        let (_, resource_bytes, _) = crate::metrics::read_vram(&state.ctx);
        if resource_bytes <= soft_target {
            return EvictionReport::default();
        }
    }

    // GPU-QUEUE DRAIN UNDER PRESSURE (the forced-eviction "line held" fix).
    // In-flight (submitted-but-unfinished) command buffers PIN every texture they
    // reference — including tiles/images this frame already DROPPED — so when the
    // CPU runs ahead of the GPU (an unpaced burst of frames) the raw
    // `resource_bytes` read is INFLATED by the whole in-flight set (measured:
    // ~+0.3 MB/frame accumulating, purgeable = 0, resource COUNT climbing), and an
    // eviction decided on it frees NOTHING until the GPU catches up — the line
    // breaks in the exact frame it should hold. Draining the queue (flush +
    // submit(SyncCpu)) releases the completed work's refs, so the re-read below is
    // ground truth and the eviction that follows actually frees memory. The sync
    // is paid ONLY if pressure remains (never in steady state), and doubling
    // as BACKPRESSURE there is desirable: under memory pressure a CPU that
    // outruns the GPU is the pathology, not the goal.
    state.ctx.flush_submit_and_sync_cpu();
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
    WarmSet {
        warm_assets: state
            .resource_needs
            .images
            .iter()
            .map(|image| image.asset)
            .chain(state.resource_needs.current_image_assets())
            .collect(),
        warm_variants: state.resource_needs.variants.clone(),
        visible: interest,
    }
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
            EvictPool::RetainedPrev => {
                freed += evict_retained_prev(state, need - freed, &mut report);
            }
            EvictPool::ColdTiles => {
                freed += evict_cold_tiles(state, warm, need - freed, &mut report);
            }
            EvictPool::ColdInstances => {
                freed += evict_cold_instances(state, warm, need - freed, &mut report);
            }
            EvictPool::ColdImages => {
                freed += evict_cold_images(state, warm, need - freed, &mut report);
            }
            EvictPool::OversizedImages => {
                freed += shrink_oversized_images(state, need - freed, &mut report);
            }
            EvictPool::Level2Layers => {
                // P3: shed cold PROGRAM-EFFECT bakes (any not drawn this frame
                // — `evict_lru` never takes one stamped this frame), oldest
                // first; the pre-pass bakes them again when they come back.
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
                // On-demand occurrence bakes are rebuilt on the next paint
                // that needs them: shed every one the last render did not use
                // (never one it drew with, or a tile holding several large
                // occurrences would never converge).
                let occurrence_freed = state.program_effect_occurrences.get_mut().evict_unused();
                if occurrence_freed > 0 {
                    freed += occurrence_freed;
                    crate::metrics::bump_evictions();
                }
                if freed >= need {
                    continue;
                }
                // Program states not stepped in this logical frame or the one
                // before: their node is off screen or too small to repaint.
                // A released state starts again (`firstFrame`) when its node
                // is next drawn.
                let (state_freed, released) = state
                    .programs
                    .evict_states(state.program_frame_id.saturating_sub(1), need - freed);
                if released > 0 {
                    freed += state_freed;
                    report.program_states += released;
                    for _ in 0..released {
                        crate::metrics::bump_evictions();
                    }
                }
                if freed >= need {
                    continue;
                }
                let frame = state.frame_counter;
                let (snap_freed, dropped) = state.snapshot_pool.evict_lru(
                    need - freed,
                    |key| matches!(key, SnapshotKey::ResolvedInstance { .. }),
                    frame,
                );
                // Observability parity with every other slot (the audit's missing
                // piece): tally the dropped leaves + bump the eviction counter, so
                // the slot's work shows up in `EvictionReport` and `frame_metrics`.
                report.leaves += dropped;
                for _ in 0..dropped {
                    crate::metrics::bump_evictions();
                }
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

/// (0) Evict RETAINED PREVIOUS-GENERATION tile snapshots (FIX #18) — the
/// zoom-settle anti-blank under-layer. Runs FIRST (see `EvictPool::RetainedPrev`
/// for the priority rationale): the layer is transient by construction (the
/// per-frame coverage-drain empties it within frames), one generation stale, and
/// its loss under pressure costs at most a momentary periphery blank during the
/// settle — the cheapest bytes on the board. Off-screen entries shed before
/// on-screen ones (an off-screen retained tile has NO visible cost at all; the
/// coverage-drain would drop it this frame anyway).
///
/// Freed-bytes estimate: each snapshot's `w × h × 4`. Skia's copy-on-write means
/// a snapshot whose live surface was NOT yet rewritten still SHARES the texture
/// (dropping it frees ~nothing until the re-bake lands), so this can
/// over-estimate — same estimate-then-correct contract as the rest of the pass
/// (the next frame's ground-truth read corrects any drift).
fn evict_retained_prev(state: &mut RenderState, need: usize, report: &mut EvictionReport) -> usize {
    if state.retained_prev.is_empty() {
        return 0;
    }
    let live = state.content_viewport();
    let mut entries: Vec<(f32, Tile, usize, bool)> = state
        .retained_prev
        .entries()
        .filter_map(|(factor, tile, image)| {
            let image = image.as_ref()?;
            let px = (image.width() as usize) * (image.height() as usize) * 4;
            Some((factor, tile, px, tile_on_screen(tile, factor, &live)))
        })
        .collect();
    // Off-screen first (zero visible cost), on-screen after (momentary blank at
    // the settle periphery — acceptable under genuine pressure). `false < true`.
    // Within each, the OLDEST generation goes first (`entries` is oldest first and
    // the sort is stable): it is the one newer generations are most likely to
    // cover already.
    entries.sort_by_key(|&(_, _, _, on_screen)| on_screen);

    let mut freed = 0;
    for (factor, tile, px, _) in entries {
        if freed >= need {
            break;
        }
        state.retained_prev.remove(factor, tile);
        freed += px;
        report.retained += 1;
        crate::metrics::bump_evictions();
    }
    freed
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
        .filter(|t| !warm.tile_is_visible(*t) && state.textures.get(*t).is_some())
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
            // Protect warm variants (referenced by a visible instance this frame) —
            // every B.1a override group of a warm variant is protected together.
            SnapshotKey::ResolvedInstance { variant_id, .. } => {
                warm.warm_variants.contains(variant_id)
            }
            // Program-effect bakes shed at the `Level2Layers` slot.
            SnapshotKey::ProgramEffect { .. } => true,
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
        // ANY variant is fair game now — including near-viewport statics.
        |_key| false,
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
            (e.gpu_texture.is_some() || e.detail.is_some())
                && !warm.warm_assets.contains(*id)
                // This-frame protection: an asset referenced/uploaded this frame
                // is immediately re-needed — never evict it (the thrash guard).
                && e.last_used != frame
        })
        .map(|(id, e)| (*id, e.last_used))
        .collect();
    if !cold.is_empty() {
        state.invalidate_paint_commands();
    }
    cold.sort_by_key(|&(_, last_used)| last_used); // oldest first

    let mut freed = 0;
    for (id, _) in cold {
        if freed >= need {
            break;
        }
        super::resource_needs::release_text_image_paints(state, id);
        if let Some(entry) = state.assets.get_mut(&id) {
            if let Some(detail) = entry.detail.take() {
                freed += detail.bytes();
            }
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

impl RenderState {
    /// TEST PROBE: whether the last frame kept a tile at its previous
    /// generation while an image it draws waited for its texture.
    pub fn image_tiles_held_for_test(&self) -> bool {
        self.image_hold.is_holding()
    }

    /// TEST PROBE: run the VRAM tier that shrinks on-screen image textures held
    /// above their current target, as if every byte were needed. Returns how
    /// many textures were shrunk.
    pub fn shrink_oversized_images_for_test(&mut self) -> u32 {
        let mut report = EvictionReport::default();
        shrink_oversized_images(self, usize::MAX, &mut report);
        report.oversized_images
    }
}

/// (3b) Shrink on-screen image textures held above their current target (not
/// yet replaced at it), largest surplus first, until `need` is freed. Each
/// shrink changes the pixels its users sampled, so their cached tiles and
/// snapshots are invalidated exactly as for any other upload. Image details
/// a zoom-out left unused go first (`drop_unused_details`).
fn shrink_oversized_images(
    state: &mut RenderState,
    need: usize,
    report: &mut EvictionReport,
) -> usize {
    let freed = drop_unused_details(state, need, report);
    if freed >= need {
        return freed;
    }
    freed + shrink_oversized_textures(state, need - freed, report)
}

/// Drop image details (`render::images::detail`) of images whose whole
/// texture is no longer held below its footprint: they draw it at about its
/// own size, never enlarged, so no draw reads the detail. Like a texture kept
/// above its target, a detail stays through a zoom-out, so a zoom back in
/// finds it, until memory is needed. Largest first. No pixels change.
fn drop_unused_details(state: &mut RenderState, need: usize, report: &mut EvictionReport) -> usize {
    let cap = crate::render::images::MAX_IMAGE_UPLOAD_PX;
    let mut unused: Vec<(u32, usize)> = state
        .assets
        .iter()
        .filter_map(|(id, e)| {
            let detail = e.detail.as_ref()?;
            let enlarged = e.target_px.0 >= cap || e.target_px.1 >= cap;
            (!enlarged && e.target_px != (0, 0)).then(|| (*id, detail.bytes()))
        })
        .collect();
    unused.sort_by_key(|&(id, bytes)| (std::cmp::Reverse(bytes), id));
    if !unused.is_empty() {
        // Recorded paint may still hold the texture it drew.
        state.invalidate_paint_commands();
    }
    let mut freed = 0;
    for (id, bytes) in unused {
        if freed >= need {
            break;
        }
        if let Some(entry) = state.assets.get_mut(&id) {
            entry.detail = None;
            freed += bytes;
            report.oversized_images += 1;
            crate::metrics::bump_evictions();
        }
    }
    freed
}

fn shrink_oversized_textures(
    state: &mut RenderState,
    need: usize,
    report: &mut EvictionReport,
) -> usize {
    let mut oversized: Vec<(u32, usize)> = state
        .assets
        .iter()
        .filter(|(_, e)| {
            e.gpu_texture.is_some()
                && e.target_px != (0, 0)
                && (e.upload_px.0.max(0) as u32 > e.target_px.0
                    || e.upload_px.1.max(0) as u32 > e.target_px.1)
        })
        .map(|(id, e)| {
            let held = (e.upload_px.0.max(0) as usize) * (e.upload_px.1.max(0) as usize);
            let wanted = (e.target_px.0 as usize) * (e.target_px.1 as usize);
            (*id, held.saturating_sub(wanted))
        })
        .collect();
    oversized.sort_by_key(|&(id, surplus)| (std::cmp::Reverse(surplus), id));
    let mut freed = 0;
    let mut shrunk = Vec::new();
    for (id, _) in oversized {
        if freed >= need {
            break;
        }
        super::resource_needs::release_text_image_paints(state, id);
        let RenderState { assets, ctx, .. } = &mut *state;
        let Some(entry) = assets.get_mut(&id) else {
            continue;
        };
        if let Some(bytes) = super::raster::shrink_to_target(entry, ctx) {
            freed += bytes;
            report.oversized_images += 1;
            crate::metrics::bump_evictions();
            shrunk.push(id);
        }
    }
    for id in shrunk {
        super::resource_needs::invalidate_resource_users(state, id);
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
