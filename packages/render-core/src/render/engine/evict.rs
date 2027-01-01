use super::tile_space::{viewport_center_tile, visible_interest_rects};
use super::RenderState;
#[cfg(not(feature = "blood"))]
use super::{tile_space::tile_on_screen, tiles::drop_tile};
#[cfg(feature = "blood")]
use super::{tile_space::BloodView, tiles::drop_tiles};
use crate::render::eviction::{EvictPool, EvictionReport, WarmSet};
use crate::render::snapshot_cache::SnapshotKey;
use crate::tiles::grid::Tile;
#[cfg(feature = "blood")]
use crate::tiles::grid::TileRange;
use skia_safe::gpu;

#[cfg(feature = "blood")]
use crate::tiles::grid::BloodTile;

#[cfg(feature = "blood")]
#[repr(C)]
struct PressureAsset {
    last_use: u64,
    detail_bytes: usize,
    id: u32,
    width: u32,
    height: u32,
    warm: bool,
    has_texture: bool,
    has_detail: bool,
}

#[cfg(feature = "blood")]
fn pressure_assets(
    state: &RenderState,
    warm: Option<&WarmSet>,
) -> impl Iterator<Item = (u32, usize)> {
    let mut candidates: Vec<_> = state
        .assets
        .iter()
        .map(|(&id, entry)| PressureAsset {
            last_use: entry.last_used,
            detail_bytes: entry.detail.as_ref().map_or(0, |detail| detail.bytes()),
            id,
            width: entry.target_px.0,
            height: entry.target_px.1,
            warm: warm.is_some_and(|set| set.warm_assets.contains(&id)),
            has_texture: entry.gpu_texture.is_some(),
            has_detail: entry.detail.is_some(),
        })
        .collect();
    // SAFETY: Blood compacts and orders this owned C-layout buffer in place.
    let len = crate::blood::checked(|| unsafe {
        crystal_pressure_assets(
            candidates.as_mut_ptr(),
            candidates.len(),
            state.frame_counter,
            crate::render::images::MAX_IMAGE_UPLOAD_PX,
            warm.is_none(),
        )
    });
    candidates.truncate(len);
    candidates
        .into_iter()
        .map(|entry| (entry.id, entry.detail_bytes))
}

#[cfg(feature = "blood")]
#[repr(C)]
struct TilePressureRetained {
    tile: BloodTile,
    factor: f32,
    bytes: usize,
}

#[cfg(feature = "blood")]
#[repr(C)]
struct TilePressureSelection {
    count: usize,
    bytes: usize,
}

#[cfg(feature = "blood")]
unsafe extern "C" {
    fn crystal_pressure_assets(
        assets: *mut PressureAsset,
        len: usize,
        frame: u64,
        cap: u32,
        detail_only: bool,
    ) -> usize;
    fn crystal_tile_pressure_retained(
        entries: *const TilePressureRetained,
        len: usize,
        view: &BloodView,
        needed: usize,
        evicted: *mut usize,
        evicted_len: usize,
    ) -> TilePressureSelection;
    fn crystal_tile_pressure_cold(
        cached: *mut BloodTile,
        len: usize,
        warm: &TileRange,
        center: &BloodTile,
        needed: usize,
        tile_bytes: usize,
    ) -> usize;
    fn crystal_pressure_step(
        previous: u8,
        cap: usize,
        target: usize,
        resident: usize,
        purgeable: usize,
    ) -> u8;
}

#[cfg(any(not(feature = "blood"), test))]
/// Choose the first step before considering a GPU queue drain.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum OverTargetAction {
    /// Even the raw total fits.
    Nothing,
    /// Reclaimable scratch might account for all the excess.
    TryPurge,
    /// Even the estimated locked set is too large. Drain in-flight work.
    Drain,
}

/// Select a pressure action using Skia's budgeted total and purgeable bytes.
/// Their difference estimates locked usage: cached surfaces cannot be purged,
/// while dropped tiles and bake scratch often can. It is not exact pinned VRAM,
/// because purgeable bytes also include resources outside the budgeted total.
/// The caller must re-read actual usage after reclamation before skipping the
/// pressure drain. This avoids evicting useful tiles merely because scratch
/// inflated the total, without trusting the estimate as a memory limit.
#[cfg(any(not(feature = "blood"), test))]
fn over_target_action(
    soft_target: usize,
    resource_bytes: usize,
    purgeable: usize,
) -> OverTargetAction {
    if resource_bytes <= soft_target {
        OverTargetAction::Nothing
    } else if resource_bytes.saturating_sub(purgeable) <= soft_target {
        OverTargetAction::TryPurge
    } else {
        OverTargetAction::Drain
    }
}

/// Only a fresh budgeted total can confirm how much the purge released.
fn resident_after_purge(ctx: &mut gpu::DirectContext) -> usize {
    if ctx.resource_cache_purgeable_bytes() > 0 {
        ctx.purge_unlocked_resources(gpu::PurgeResourceOptions::AllResources);
    }
    ctx.resource_cache_usage().resource_bytes
}

pub(super) fn run_priority_eviction_if_over_target(state: &mut RenderState) -> EvictionReport {
    #[cfg(debug_assertions)]
    let _diagnostic_scope = crate::diagnostics::functions::Scope::enter(
        crate::diagnostics::functions::Function::TileEviction,
    );

    #[cfg(feature = "blood")]
    {
        let budget = state.budget.beside(state.overlay_bytes_at_frame_start);
        let target = budget.soft_target_bytes();
        let (_, mut resident, mut purgeable) = crate::metrics::read_vram(&state.ctx);
        let mut previous = 0;
        loop {
            // SAFETY: scalars only. Each command consumes one observation and
            // chooses the next Skia operation before we measure residency again.
            previous = crate::blood::checked(|| unsafe {
                crystal_pressure_step(previous, budget.cap_bytes(), target, resident, purgeable)
            });
            match previous {
                0 => return EvictionReport::default(),
                1 => {
                    state.coverage.clear();
                    (_, resident, purgeable) = crate::metrics::read_vram(&state.ctx);
                }
                2 | 4 => resident = resident_after_purge(&mut state.ctx),
                3 => {
                    let _ = state.ctx.flush_submit_and_sync_cpu();
                    resident = state.ctx.resource_cache_usage().resource_bytes;
                }
                5 => {
                    state.release_zoom_preview();
                    resident = resident_after_purge(&mut state.ctx);
                }
                6 => {
                    let warm = build_warm_set(state);
                    return run_priority_eviction(state, &warm, resident - target);
                }
                _ => unreachable!("invalid Blood memory pressure action {previous}"),
            }
        }
    }

    #[cfg(not(feature = "blood"))]
    {
        // Optional raster scratch is cheaper to discard than document content when
        // the pinned working set crosses the hard ceiling. In-flight snapshots stay
        // charged until the existing pressure drain below completes.
        let (_, mut resource_bytes, mut purgeable) = crate::metrics::read_vram(&state.ctx);
        let budget = state.budget.beside(state.overlay_bytes_at_frame_start);
        if resource_bytes.saturating_sub(purgeable) > budget.cap_bytes() {
            state.coverage.clear();
            (_, resource_bytes, purgeable) = crate::metrics::read_vram(&state.ctx);
        }
        let soft_target = budget.soft_target_bytes();
        let action = over_target_action(soft_target, resource_bytes, purgeable);
        if action == OverTargetAction::Nothing
            || (action == OverTargetAction::TryPurge
                && resident_after_purge(&mut state.ctx) <= soft_target)
        {
            return EvictionReport::default();
        }

        // Work in flight keeps discarded textures pinned. Drain the queue only
        // under unresolved pressure, then reclaim what completion unlocked.
        let _ = state.ctx.flush_submit_and_sync_cpu();
        // Keep the preview whenever the measured total fits, even if the
        // initial estimate suggested the locked set was too large.
        if state.ctx.resource_cache_usage().resource_bytes <= soft_target
            || resident_after_purge(&mut state.ctx) <= soft_target
        {
            return EvictionReport::default();
        }

        // Some preview textures may still be shared with a presentation or a
        // retained tile. Credit only what Skia actually releases before sizing
        // the remaining cross-pool eviction.
        state.release_zoom_preview();
        let resident = resident_after_purge(&mut state.ctx);
        if resident <= soft_target {
            return EvictionReport::default();
        }
        let warm = build_warm_set(state);
        run_priority_eviction(state, &warm, resident - soft_target)
    }
}

/// Build the frame's WARM set from the current viewport's visible tile range:
/// the SAME range the paint schedule used, so the cold/warm signal can never
/// disagree with what's on screen.
fn build_warm_set(state: &RenderState) -> WarmSet {
    // BAKE space: the SAME tile space the paint schedule + grid use, so the
    // warm/cold signal can never disagree with which baked tiles are on screen
    // (a live-scale range here would protect the wrong tiles at any unsettled zoom).
    let bake_vp = state.bake_viewport();
    // Protect the INTEREST range (visible + one ring), not just visible: the
    // schedule now pre-bakes that margin (overscan), so a just-off-screen tile must
    // survive eviction until it scrolls in; else it bakes then immediately evicts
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
/// instance / image goes BEFORE any near-viewport static, and a VISIBLE tile or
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
                // P3: shed cold PROGRAM-EFFECT bakes (any not drawn this frame:
                // `evict_lru` never takes one stamped this frame), oldest
                // first; the pre-pass bakes them again when they come back.
                // 8d.1: shed cold EFFECT-LEAF snapshots from the unified
                // SnapshotPool (the variant snapshots shed at the ColdInstances /
                // NearStatics slots above/below; keep them protected here so the
                // priority order holds: instances before this slot's leaves). A
                // snapshot used THIS frame (baked/blitted, stamped `last_used ==
                // frame_counter`) is warm and never a candidate: `evict_lru`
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

/// (0) Evict RETAINED PREVIOUS-GENERATION tile snapshots (FIX #18): the
/// zoom-settle anti-blank under-layer. Runs FIRST (see `EvictPool::RetainedPrev`
/// for the priority rationale): the layer is transient by construction (the
/// per-frame coverage-drain empties it within frames), one generation stale, and
/// its loss under pressure costs at most a momentary periphery blank during the
/// settle, the cheapest bytes on the board. Off-screen entries shed before
/// on-screen ones (an off-screen retained tile has NO visible cost at all; the
/// coverage-drain would drop it this frame anyway).
///
/// Freed-bytes estimate: each snapshot's `w × h × 4`. Skia's copy-on-write means
/// a snapshot whose live surface was NOT yet rewritten still SHARES the texture
/// (dropping it frees ~nothing until the re-bake lands), so this can
/// over-estimate: same estimate-then-correct contract as the rest of the pass
/// (the next frame's ground-truth read corrects any drift).
#[cfg(feature = "blood")]
fn evict_retained_prev(state: &mut RenderState, need: usize, report: &mut EvictionReport) -> usize {
    if state.retained_prev.is_empty() {
        return 0;
    }
    let entries: Vec<_> = state
        .retained_prev
        .entries()
        .filter_map(|(factor, tile, image)| {
            let image = image.as_ref()?;
            Some(TilePressureRetained {
                tile: tile.into(),
                factor,
                bytes: (image.width() as usize) * (image.height() as usize) * 4,
            })
        })
        .collect();
    let mut evicted = vec![0; entries.len()];
    let selection = crate::blood::checked(|| unsafe {
        crystal_tile_pressure_retained(
            entries.as_ptr(),
            entries.len(),
            &(&state.content_viewport()).into(),
            need,
            evicted.as_mut_ptr(),
            evicted.len(),
        )
    });
    let keys = evicted[..selection.count].iter().map(|&index| {
        let entry = &entries[index];
        (entry.factor, entry.tile.into())
    });
    state.retained_prev.remove_tiles(keys);
    report.retained += selection.count as u32;
    for _ in 0..selection.count {
        crate::metrics::bump_evictions();
    }
    selection.bytes
}

#[cfg(not(feature = "blood"))]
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
    // the settle periphery: acceptable under genuine pressure). `false < true`.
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

/// (1) Evict COLD off-screen cached TILES (those whose baked world footprint
/// maps to a tile fully outside the visible range) farthest-from-view first
/// (Chebyshev, the SAME metric the tile pool's own eviction uses), until `need`
/// bytes are freed or no cold tile remains. VISIBLE tiles are never candidates.
#[cfg(feature = "blood")]
fn evict_cold_tiles(
    state: &mut RenderState,
    warm: &WarmSet,
    need: usize,
    report: &mut EvictionReport,
) -> usize {
    use crate::tiles::pool::TILE_BYTES;
    let center = viewport_center_tile(&state.bake_viewport());
    let mut candidates: Vec<_> = state
        .bake_factors
        .keys()
        .copied()
        .filter(|&tile| state.textures.get(tile).is_some())
        .map(BloodTile::from)
        .collect();
    let count = crate::blood::checked(|| unsafe {
        crystal_tile_pressure_cold(
            candidates.as_mut_ptr(),
            candidates.len(),
            &warm.visible,
            &center.into(),
            need,
            TILE_BYTES,
        )
    });
    let victims: Vec<_> = candidates[..count]
        .iter()
        .copied()
        .map(Tile::from)
        .collect();
    let dropped = drop_tiles(state, &victims).into_iter().flatten().count();
    report.tiles += dropped as u32;
    for _ in 0..dropped {
        crate::metrics::bump_evictions();
    }
    dropped * TILE_BYTES
}

#[cfg(not(feature = "blood"))]
fn evict_cold_tiles(
    state: &mut RenderState,
    warm: &WarmSet,
    need: usize,
    report: &mut EvictionReport,
) -> usize {
    use crate::tiles::pool::TILE_BYTES;
    // BAKE space: `bake_factors` keys + the warm set's visible range are all in
    // bake tile space, so the center this Chebyshev-sorts against must match.
    let center = viewport_center_tile(&state.bake_viewport());
    // Cold = a cached tile NOT in the visible range. Sort farthest-first so the
    // least-likely-to-be-looked-at tile sheds first (mirrors the pool policy).
    let cold = state
        .bake_factors
        .keys()
        .copied()
        .filter(|t| !warm.tile_is_visible(*t) && state.textures.get(*t).is_some());
    let cold = {
        let mut tiles: Vec<Tile> = cold.collect();
        tiles.sort_by_key(|t| std::cmp::Reverse(crate::tiles::pending::chebyshev(*t, center)));
        tiles
    };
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

/// (2) Evict COLD off-screen INSTANCE snapshots (8d.3) (`SnapshotKey::Variant`
/// entries whose variant is NOT referenced by any visible instance) LRU (oldest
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
            // Protect warm variants (referenced by a visible instance this frame):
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
/// images didn't free enough: the near-viewport statics this sheds are the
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
        // ANY variant is fair game now, including near-viewport statics.
        |_key| false,
        frame,
    );
    report.statics += dropped;
    for _ in 0..dropped {
        crate::metrics::bump_evictions();
    }
    freed
}

/// (3) Evict COLD IMAGE textures, assets NOT referenced by any visible image
/// node, LRU (oldest `last_used`) first. KEEPS THE CPU SOURCE: only the
/// `gpu_texture` is dropped (freeing VRAM); `cpu_source` + `bytes` stay, so the
/// next reference re-uploads via `new_texture_image` with NO re-decode (the
/// keep-source contract). Frees the texture's estimated VRAM (`px × 4 × 1.33`).
///
/// LEVER 2 (8e.2): a VISIBLE image's texture is NEVER a candidate, dropping a
/// texture a node draws THIS frame just forces an immediate re-upload next frame
/// (the thrash the profiler caught: evict→re-upload→over-budget→evict, up to a
/// 2.5s freeze). An asset is protected when it's in the warm set (its node's AABB
/// overlaps the visible screen) OR it was referenced/uploaded THIS frame
/// (`last_used == frame_counter`: the interest ring `decode_referenced_assets`
/// uploads one ring wider than `warm` protects, mirroring the snapshot pools'
/// this-frame protection). Only truly OFF-SCREEN, not-this-frame assets shed.
fn evict_cold_images(
    state: &mut RenderState,
    warm: &WarmSet,
    need: usize,
    report: &mut EvictionReport,
) -> usize {
    #[cfg(feature = "blood")]
    let cold = pressure_assets(state, Some(warm));
    #[cfg(not(feature = "blood"))]
    let cold = {
        let frame = state.frame_counter;
        let mut cold: Vec<(u32, u64)> = state
            .assets
            .iter()
            .filter(|(id, e)| {
                (e.gpu_texture.is_some() || e.detail.is_some())
                && !warm.warm_assets.contains(*id)
                // This-frame protection: an asset referenced/uploaded this frame
                // is immediately re-needed, never evict it (the thrash guard).
                && e.last_used != frame
            })
            .map(|(id, e)| (*id, e.last_used))
            .collect();
        cold.sort_by_key(|&(_, last_used)| last_used);
        cold.into_iter()
    };
    let mut cold = cold.peekable();
    if cold.peek().is_some() {
        state.invalidate_paint_commands();
    }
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
    /// Preview charge to the live tile pool, including leased overviews.
    #[cfg(desktop_zoom_preview)]
    pub fn zoom_preview_bytes_for_test(&mut self) -> usize {
        self.zoom_preview_bytes()
    }

    /// TEST PROBE: whether the last frame kept a tile at its previous
    /// generation while an image it draws waited for its texture.
    pub fn image_tiles_held_for_test(&self) -> bool {
        self.image_hold.is_holding()
    }

    /// TEST PROBE: run the VRAM tier that drops unused image details, as if
    /// every byte were needed. Returns how many were dropped.
    pub fn shrink_oversized_images_for_test(&mut self) -> u32 {
        let mut report = EvictionReport::default();
        shrink_oversized_images(self, usize::MAX, &mut report);
        report.oversized_images
    }
}

/// (3b) Drop image details (`render::images::detail`) of images whose whole
/// texture is no longer held below its footprint: they draw it at about its
/// own size, never enlarged, so no draw reads the detail. A detail stays
/// through a zoom-out, so a zoom back in finds it, until memory is needed.
/// Largest first. No pixels change. A whole texture needs no tier of its own:
/// it is replaced at its target once a zoom settles.
fn shrink_oversized_images(
    state: &mut RenderState,
    need: usize,
    report: &mut EvictionReport,
) -> usize {
    #[cfg(feature = "blood")]
    let unused = pressure_assets(state, None);
    #[cfg(not(feature = "blood"))]
    let unused = {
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
        unused.into_iter()
    };
    let mut unused = unused.peekable();
    if unused.peek().is_some() {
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
            OverTargetAction::TryPurge
        );
    }

    #[test]
    fn pinned_working_set_over_target_still_evicts_pools() {
        // Genuinely too much LOCKED (in-use) VRAM for the cap → must evict.
        let target = 410 * MB;
        assert_eq!(
            over_target_action(target, 500 * MB, 20 * MB),
            OverTargetAction::Drain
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
