use super::paint_bounds::{world_paint_bounds, PaintBoundsWalk, ProjectedNode};
use super::tile_space::{clamped_bake_scale, mark_bake_tile_dirty, tile_on_screen};
use super::RenderState;
use crate::render::instances::subtree_painted_outset_per_side;
use crate::render::paint_extent::body_paint_extent;
#[cfg(not(feature = "blood"))]
use crate::tiles::grid::{bounds_overlap, tile_baked_world_rect, world_to_tiles};
use crate::tiles::grid::{Bounds, Tile, TileRange};
use skia_safe::Surface;

#[cfg(feature = "blood")]
use super::tile_space::{BloodStampedTile, BloodView};
#[cfg(feature = "blood")]
use crate::tiles::grid::{BloodTile, TileGridEdit};

#[cfg(feature = "blood")]
#[repr(C)]
struct BloodEdgeCandidate {
    tile: BloodTile,
    same_factor: bool,
    fast: bool,
}

#[cfg(feature = "blood")]
unsafe extern "C" {
    fn crystal_tiles_invalidation(
        cached: *const BloodStampedTile,
        cached_len: usize,
        regions: *const Bounds,
        regions_len: usize,
        view: &BloodView,
        actions: *mut u8,
        actions_len: usize,
    );
    fn crystal_tiles_restore_edges(
        candidates: *const BloodEdgeCandidate,
        candidates_len: usize,
        whole_view: bool,
        repainting: *const BloodTile,
        repainting_len: usize,
        selected: *mut BloodTile,
        selected_len: usize,
    ) -> u64;
}

/// Drop the cached texture and its companion bake metadata. VRAM eviction
/// uses the returned surface to account for the freed bytes.
pub(super) fn drop_tile(state: &mut RenderState, tile: Tile) -> Option<Surface> {
    forget_tile_bake(state, tile);
    state.textures.remove(tile)
}

#[cfg(feature = "blood")]
pub(super) fn drop_tiles(state: &mut RenderState, tiles: &[Tile]) -> Vec<Option<Surface>> {
    for &tile in tiles {
        forget_tile_bake(state, tile);
    }
    state.textures.remove_tiles(tiles)
}

fn forget_tile_bake(state: &mut RenderState, tile: Tile) {
    state.bake_factors.remove(&tile);
    state.fast_baked_tiles.remove(&tile);
    state.tile_content_versions.remove(&tile);
    state.content_hash_cache.remove(tile);
}

/// Nothing moves: repaint in place the visible tiles that were painted while
/// something did, with their edges left aliased. The aliased tile stays on screen
/// until then. It may have been painted ahead of the view and brought in by a pan too
/// slow to count as motion, so this asks on every still frame, not only on the first.
/// A pan over tiles painted at rest owes nothing.
///
/// A tile of another scale is left to the schedule, which knows what holds it back, and
/// one in a paint that spans several frames is being repainted already. A background
/// blur reads as far as the batch its tile was painted in, so a page that has one is
/// repainted as one view when the motion ends.
#[cfg(feature = "blood")]
pub(super) fn restore_edges(state: &mut RenderState, visible: TileRange, bake_factor: f32) {
    let whole_view = state.was_interacting && state.pool.has_backdrop_or_spatial_filter();
    if !whole_view && state.fast_baked_tiles.is_empty() {
        return;
    }
    let candidates: Vec<_> = visible
        .tiles()
        .map(|tile| BloodEdgeCandidate {
            tile: tile.into(),
            same_factor: state.bake_factors.get(&tile) == Some(&bake_factor),
            fast: state.fast_baked_tiles.contains(&tile),
        })
        .collect();
    let repainting: Vec<_> = state
        .inflight_metatile
        .as_ref()
        .map_or_else(Vec::new, |job| {
            job.batch().tiles().map(BloodTile::from).collect()
        });
    let mut selected = vec![BloodTile::default(); candidates.len()];
    let count = crate::blood::checked(|| unsafe {
        crystal_tiles_restore_edges(
            candidates.as_ptr(),
            candidates.len(),
            whole_view,
            repainting.as_ptr(),
            repainting.len(),
            selected.as_mut_ptr(),
            selected.len(),
        )
    });
    for &tile in &selected[..count as usize] {
        mark_bake_tile_dirty(&mut state.rebake_tiles, tile.into(), bake_factor);
    }
}

#[cfg(not(feature = "blood"))]
pub(super) fn restore_edges(state: &mut RenderState, visible: TileRange, bake_factor: f32) {
    let whole_view = state.was_interacting && state.pool.has_backdrop_or_spatial_filter();
    if !whole_view && state.fast_baked_tiles.is_empty() {
        return;
    }
    let job = state.inflight_metatile.as_ref();
    let repainting = |tile: Tile| job.is_some_and(|job| job.batch().tiles().any(|own| own == tile));
    for tile in visible.tiles() {
        if state.bake_factors.get(&tile) == Some(&bake_factor)
            && (whole_view || state.fast_baked_tiles.contains(&tile))
            && !repainting(tile)
        {
            mark_bake_tile_dirty(&mut state.rebake_tiles, tile, bake_factor);
        }
    }
}

/// Rebuild the tile grid from the current pool + viewport scale/dpr: drop ids
/// the pool no longer knows about (dirtying their vacated tiles), then re-derive
/// every root subtree. Used for BULK resets; a zoom-settle is a `bake_scale` bump
/// (`start_retile`), not a rebuild, and the incremental delta path touches
/// only the affected subtrees.
pub(super) fn reindex_grid(state: &mut RenderState) {
    let live: std::collections::HashSet<u32> = state.pool.ids().collect();

    // Drop ids that left the pool since the last index: their old tiles become
    // dirty so the vacated region re-rasterizes (clearing the stale paint).
    let removed: Vec<u32> = state
        .tracked_ids
        .iter()
        .copied()
        .filter(|id| !live.contains(id))
        .collect();
    #[cfg(feature = "blood")]
    {
        let edits: Vec<_> = removed.iter().copied().map(TileGridEdit::remove).collect();
        state.grid.apply_edits(&edits);
    }
    for id in removed {
        #[cfg(not(feature = "blood"))]
        state.grid.remove(id);
        state.tracked_ids.remove(&id);
    }

    // (Re)derive every live shape's tiles, walking each root subtree so WORLD
    // positions accumulate ancestor offsets.
    let roots: Vec<u32> = state.pool.roots().to_vec();
    update_subtrees_tiles(state, &roots);
}

/// Index the changed forest and invalidate cached pixels from that same
/// projection. Grid membership does not change the scene, modifier or text
/// inputs of the bounds, so neither the hierarchy nor its paint reach needs a
/// second walk. Regions belong only to this call and are collected only when
/// cached textures can consume them.
pub(super) fn update_subtrees_tiles_and_invalidate(state: &mut RenderState, roots: &[u32]) {
    let regions = {
        #[cfg(debug_assertions)]
        let _scope = crate::diagnostics::functions::Scope::enter(
            crate::diagnostics::functions::Function::DeltaGridUpdate,
        );
        project_subtrees_tiles(state, roots, !state.bake_factors.is_empty(), true)
    };
    #[cfg(debug_assertions)]
    let _scope = crate::diagnostics::functions::Scope::enter(
        crate::diagnostics::functions::Function::DeltaTextureInvalidate,
    );
    invalidate_projected_textures(state, &regions);
}

#[cfg(feature = "blood")]
fn invalidate_projected_textures(state: &mut RenderState, regions: &[Bounds]) {
    if regions.is_empty() {
        return;
    }
    let cached: Vec<_> = state
        .bake_factors
        .iter()
        .map(|(&tile, &factor)| BloodStampedTile {
            tile: tile.into(),
            factor,
        })
        .collect();
    let mut actions = vec![0u8; cached.len()];
    let view = state.content_viewport();
    crate::blood::checked(|| unsafe {
        crystal_tiles_invalidation(
            cached.as_ptr(),
            cached.len(),
            regions.as_ptr(),
            regions.len(),
            &(&view).into(),
            actions.as_mut_ptr(),
            actions.len(),
        )
    });
    let mut stale = Vec::new();
    for (entry, action) in cached.into_iter().zip(actions) {
        let tile = entry.tile.into();
        match action {
            0 => {}
            1 => mark_bake_tile_dirty(&mut state.rebake_tiles, tile, entry.factor),
            2 => stale.push(tile),
            _ => unreachable!("invalid tile invalidation action"),
        }
    }
    drop(drop_tiles(state, &stale));
}

#[cfg(not(feature = "blood"))]
fn invalidate_projected_textures(state: &mut RenderState, regions: &[Bounds]) {
    if regions.is_empty() {
        return;
    }

    // Find every cached tile (at any baked factor) whose baked world footprint
    // overlaps any touched region. B2 (no-flicker): a VISIBLE such tile is NOT
    // dropped; its grid entry is already dirtied (the delta path called
    // `project_subtrees_tiles` before this), so it re-bakes IN PLACE this frame and
    // the stale pixels are overwritten, never blanked. Only an OFF-SCREEN stale
    // tile is removed immediately (freeing it costs nothing visible; it re-bakes
    // when it scrolls back in). The rule is "overwrite changed tiles, never
    // clear a visible one."
    let vp = state.content_viewport();
    let overlapping: Vec<(Tile, f32)> = state
        .bake_factors
        .iter()
        .filter(|(&tile, &bf)| {
            let tile_world = tile_baked_world_rect(tile, bf);
            regions.iter().any(|r| bounds_overlap(&tile_world, r))
        })
        .map(|(&tile, &bf)| (tile, bf))
        .collect();
    for (tile, bf) in overlapping {
        if tile_on_screen(tile, bf, &vp) {
            // Visible → keep the texture (drawn stale) + re-bake in place. The grid
            // entry was dirtied by `update_subtree_tiles` already; marking it
            // explicitly is belt-and-suspenders so a tile whose only shape left the
            // pool (no `update_subtree_tiles` re-dirty) still re-bakes here. `tile`
            // is BAKE-space (keyed off `bake_factors`): convert to canonical space
            // before dirtying (see `mark_bake_tile_dirty`).
            mark_bake_tile_dirty(&mut state.rebake_tiles, tile, bf);
        } else {
            drop_tile(state, tile);
        }
    }
}

impl RenderState {
    /// Nothing moves: hold the camera on device pixels, where tiles at their own scale
    /// are copied. In motion it stays as it was pushed, however slow the zoom: rounded at
    /// every step, the view would tremble around the pointer. A gesture that starts at
    /// rest (a drag) keeps the camera the view rested at.
    pub(super) fn rest_camera(&mut self) {
        let rest = super::tile_space::on_device_pixels(self.viewport, self.bake_scale);
        if (rest.tx, rest.ty) != (self.viewport.tx, self.viewport.ty) {
            self.viewport = rest;
            self.scene_presentation.invalidate();
        }
    }
}

/// Move the bake anchor to `scale`: the live one once a zoom settles, or the one
/// it is about to reach. The tile→shape
/// index is SCALE-INVARIANT (canonical, `ids_in_world`), so a zoom needs NO grid
/// rebuild: the index is already correct at the new scale. This bumps `bake_scale`
/// so the visible BAKE tiles get fresh coords → uncached → the schedule re-bakes
/// them at the new scale (O(visible)). The OLD `bake_factors` textures are KEPT:
/// the stale-scale blit stretches them over the screen until the new-band tiles
/// bake in (Chrome-cc model), so the screen never goes blank during the settle.
/// (This replaced the old O(scene) timesliced grid reindex, the 300–566 ms zoom
/// stall, with a scalar bump + a fresh schedule.)
pub(super) fn start_retile(state: &mut RenderState, scale: f32) {
    #[cfg(debug_assertions)]
    let _diagnostic_scope = crate::diagnostics::functions::Scope::enter(
        crate::diagnostics::functions::Function::TileRetile,
    );

    // RETAIN the OUTGOING band as the newest previous generation so the settle
    // re-bake never blanks (coverage-aware retain: Chromium `cc`'s model). Snapshot
    // each on-screen cached tile BEFORE the bump: Skia copy-on-write keeps the
    // pre-overwrite pixels without an explicit copy. A zoom preview may take
    // ownership of the original surface after that snapshot. Older generations
    // stay: a settle can follow the previous one before it finished re-baking, and
    // those generations are still what covers the rest of the screen.
    // `blit_visible` draws them UNDER the fresh tiles; the per-frame coverage-drain
    // drops each tile once something newer covers it. Until an edit, a coarser
    // tile painted ahead of a zoom-out only fills gaps in sharper coverage.
    let vp = state.content_viewport(); // the live scale, even when painting ahead
    let outgoing_factor = state.bake_scale * state.viewport.dpr;
    let outgoing: Vec<Tile> = state
        .bake_factors
        .iter()
        .filter(|(&tile, &bf)| {
            bf == outgoing_factor && tile_on_screen(tile, bf, &vp) && state.textures.contains(tile)
        })
        .map(|(&tile, _)| tile)
        .collect();
    let snapshots: Vec<_> = outgoing
        .into_iter()
        .map(|tile| {
            let image = state.textures.get_mut(tile).map(Surface::image_snapshot);
            #[cfg(desktop_zoom_preview)]
            super::zoom_preview::retire(state, tile, outgoing_factor);
            (tile, image)
        })
        .collect();
    state
        .retained_prev
        .push_generation(outgoing_factor, snapshots);
    state.sync_tile_pool_target();

    // B3: clamp to the giant-tile floor so an extreme zoom-out bakes bounded-coverage
    // tiles (the blit stretches them down) instead of scene-spanning monsters.
    state.bake_scale = clamped_bake_scale(scale, state.viewport.dpr);
    state.painted_ahead = scale < state.viewport.scale;
    state.baked_step = state.zoom_step;
    #[cfg(desktop_zoom_preview)]
    super::zoom_preview::restore(state);
    // Held reveal pixels belong to the outgoing band; the settle shows the
    // new one as it bakes.
    state.reveal_hold.release();
}

/// Re-derive tile ranges for `root` and every descendant, at the stable BAKE
/// scale (`bake_scale`) and live dpr. World bounds follow the D10 hierarchical
/// matrix composition
/// (center-pivot rotation + flip through the ancestor chain), with the
/// gesture overlays (translation / box / corner) folded in per id via
/// `Modifiers::effective_local` (a dragged/resized container carries its
/// children: mirrors the paint walk's matrix). Each AABB is inflated by the
/// shape's PAINTED reach (`painted_outset_per_side`: stroke outset + filter write-extent
/// effect padding SUMMED, max'd with arrowhead reach, C.1 step 1b), the SAME
/// function the
/// paint cull uses, so a shadow/stroke/arrowhead overhang schedules its
/// tiles dirty exactly where the paint walk will draw it.
///
/// O(subtree), zero per-node allocations: the ancestor chain above `root` is
/// composed ONCE (`parent_world_affine`), then the DFS threads the precomposed
/// parent `Affine` through its stack; each visited node composes exactly one
/// `local_affine` and derives its AABB from the composed matrix locally,
/// instead of re-walking node→root per descendant. The grid's `update` dirties
/// the union of each shape's old + new tiles.
pub(super) fn update_subtree_tiles(state: &mut RenderState, root: u32) {
    update_subtrees_tiles(state, &[root]);
}

pub(super) fn update_subtrees_tiles(state: &mut RenderState, roots: &[u32]) {
    project_subtrees_tiles(state, roots, false, false);
}

/// `stage_hidden_text`: queue hidden text that has no layout yet, so it is laid
/// out ahead of its reveal. Only scene edits stage; a bulk reindex does not, or
/// every hidden layer of an opened document would be laid out in the background.
fn project_subtrees_tiles(
    state: &mut RenderState,
    roots: &[u32],
    collect_regions: bool,
    stage_hidden_text: bool,
) -> Vec<Bounds> {
    let mut regions = Vec::new();
    #[cfg(debug_assertions)]
    let _scope = crate::diagnostics::functions::Scope::enter(
        crate::diagnostics::functions::Function::SubtreeIndex,
    );
    // Index at the FIXED CANONICAL factor (scale 1 × dpr 1), SCALE-INVARIANT, NOT
    // the bake scale. The index is keyed once in world-cell space and never re-keyed
    // on zoom, so a zoom no longer triggers an O(scene) reindex; the schedule queries
    // it by each bake tile's WORLD footprint (`grid.ids_in_world`). A side effect:
    // at the canonical factor each node spans few cells, so even the BULK/settle
    // re-derivation is cheap (it was O(scene × tiles-per-node), exploding at zoom).
    let scale = crate::tiles::grid::CANONICAL_INDEX_FACTOR;
    #[cfg(not(feature = "blood"))]
    let dpr = 1.0;

    // Screen-only translations never enter cached tile pixels. Keep scene
    // edits and resource arrivals on their committed coordinates even when the
    // direct painter currently shows a translated subset of the scene.
    let committed_modifiers = crate::scene::modifiers::Modifiers::default();
    let raster_modifiers = if state.tiles_use_committed_geometry() {
        &committed_modifiers
    } else {
        &state.modifiers
    };
    // A change anywhere below a program-effect node changes everything that
    // effect may draw (it samples the whole subtree), so the node itself is
    // re-projected too: its whole output repaints and its bake goes stale.
    state.projection_epoch = state.projection_epoch.wrapping_add(1);
    let effect_ancestors = super::program_effects::program_effect_ancestors(state, roots);
    let seeds: std::borrow::Cow<[u32]> = if effect_ancestors.is_empty() {
        std::borrow::Cow::Borrowed(roots)
    } else {
        std::borrow::Cow::Owned(roots.iter().copied().chain(effect_ancestors).collect())
    };
    let mut projected_hosts = Vec::new();
    #[cfg(feature = "blood")]
    let mut membership = Vec::new();
    let mut walk = PaintBoundsWalk::new(&state.pool, raster_modifiers, &seeds);
    while let Some((node, hidden)) = walk.next_with_visibility() {
        if hidden {
            // A hidden subtree paints nothing, so no tile holds it: adding or
            // editing it schedules no bake. A node indexed while it was visible
            // leaves its tiles, which repaint without it. It is indexed again,
            // and its tiles dirtied, when it becomes visible.
            if state.tracked_ids.remove(&node.id) {
                if collect_regions {
                    if let Some(range) = state.grid.tiles_of(node.id) {
                        regions.push(super::resource_needs::range_world(range, scale));
                    }
                }
                #[cfg(feature = "blood")]
                membership.push(TileGridEdit::remove(node.id));
                #[cfg(not(feature = "blood"))]
                state.grid.remove(node.id);
            }
            if stage_hidden_text
                && state
                    .pool
                    .get(node.id)
                    .is_some_and(|shape| shape.text.is_some())
                && state.valid_cached_text(node.id).is_none()
            {
                state.staged_text.push_back(node.id);
            }
            continue;
        }
        let bounds = projected_paint_bounds(state, &node, raster_modifiers);
        #[cfg(feature = "blood")]
        membership.push(TileGridEdit::projected(node.id, bounds));
        #[cfg(not(feature = "blood"))]
        state
            .grid
            .update(node.id, world_to_tiles(&bounds, scale, dpr));
        state.tracked_ids.insert(node.id);
        if collect_regions {
            regions.push(bounds);
        }
        if state.program_users.is_effect_host(node.id) {
            projected_hosts.push(node.id);
        }
    }
    #[cfg(feature = "blood")]
    state.grid.apply_edits(&membership);
    for id in projected_hosts {
        super::program_effects::note_projected(state, id);
    }
    regions
}

/// Map the complete local body reach first, then add ancestor filter support.
/// The index and invalidation use this exact projection, including cached text
/// ink and rotation of displaced shadows. Ancestor clips are not subtracted:
/// the spatial index is a conservative superset of the final painted output.
pub(super) fn projected_paint_bounds(
    state: &RenderState,
    node: &ProjectedNode,
    modifiers: &crate::scene::modifiers::Modifiers,
) -> Bounds {
    let shape = state
        .pool
        .get(node.id)
        .expect("a projected node belongs to its source");
    let local_body = body_paint_extent(shape, node.local.w, node.local.h, || {
        state.valid_cached_text(node.id)
    });
    let reach =
        subtree_painted_outset_per_side(&state.pool, shape, modifiers, &state.text_layouts());
    let aabb = world_paint_bounds(&node.world, local_body, reach);
    let [x, y] = node.ancestor_filter_support;
    Bounds {
        x: aabb.x - x,
        y: aabb.y - y,
        w: aabb.w + 2.0 * x,
        h: aabb.h + 2.0 * y,
    }
}

#[cfg(all(test, feature = "metal", target_os = "macos"))]
mod camera_rest_tests {
    use crate::render::{Clock, FrameType, Viewport};
    use std::cell::Cell;

    struct ManualClock(Cell<f64>);
    impl Clock for ManualClock {
        fn now_ms(&self) -> f64 {
            self.0.get()
        }
    }

    /// Three percent a second: the zoom settle takes it for a view at rest.
    fn slow_pinch(quiet_ms: f64) {
        let target =
            crate::native_api::OffscreenTarget::build_metal(512, 512).expect("Metal target");
        let viewport = Viewport {
            scale: 1.0,
            dpr: 1.0,
            surface_w: 512.0,
            surface_h: 512.0,
            ..Default::default()
        };
        let mut state = super::RenderState::new(target.ctx, target.screen, viewport);
        crate::testing::configure_test_background(&mut state);
        assert_eq!(
            state.apply_deltas(&crate::testing::grid_scene_delta_v2(4, 4)),
            0
        );
        state.set_settle_quiet_ms(quiet_ms);
        let clock = ManualClock(Cell::new(1000.0));
        // The first frame of a scene only places it.
        state.render(1000.0, &clock);
        let (mut scale, mut retiles) = (1.0_f32, 0);
        let mut frame = FrameType::Full;
        for step in 0..120 {
            scale *= 1.0005;
            // The point under the pointer, 100.3 pixels from the corner, stays there.
            let pan = 100.3 / scale - 100.3;
            clock.0.set(clock.0.get() + 16.0);
            state.set_viewport(pan, pan, scale, 512.0, 512.0, 1.0);
            let baked = state.bake_scale;
            frame = state.render(1000.0, &clock);
            retiles += usize::from(state.bake_scale != baked);
            assert_eq!(state.viewport.tx, pan, "step {step} follows the pointer");
        }
        assert!((1..=6).contains(&retiles), "{retiles} retiles over 6 %");

        // The host comes back for the rest, awake or by the clock.
        if quiet_ms > 0.0 {
            let due = state.settle_due_ms().expect("the zoom has not rested");
            assert!(due <= clock.0.get() + quiet_ms);
        } else {
            assert_eq!(frame, FrameType::Partial);
        }
        clock.0.set(clock.0.get() + quiet_ms);
        for _ in 0..3 {
            state.render(1000.0, &clock);
        }
        assert_eq!(state.bake_scale, scale);
        let pan = state.viewport.tx * scale;
        assert!((pan - pan.round()).abs() < 1e-3, "rests {pan} pixels in");
        assert_eq!(state.settle_due_ms(), None);
    }

    #[test]
    fn placement_after_bulk_is_the_first_scale_sample() {
        let target =
            crate::native_api::OffscreenTarget::build_metal(256, 256).expect("Metal target");
        let viewport = Viewport {
            scale: 1.,
            dpr: 1.,
            surface_w: 256.,
            surface_h: 256.,
            ..Default::default()
        };
        let mut state = super::RenderState::new(target.ctx, target.screen, viewport);
        crate::testing::configure_test_background(&mut state);
        state.set_settle_quiet_ms(100.);
        let clock = ManualClock(Cell::new(0.));
        state.render(1000., &clock);
        assert_eq!(
            state.apply_deltas(&crate::testing::delta::bulk_header(0)),
            0
        );
        state.set_viewport(0., 0., 0.83, 256., 256., 1.);
        clock.0.set(10.);
        state.render(1000., &clock);
        assert!(state.scale_rests);
        assert_eq!(state.scale_motion.quiet_until(state.settle_clock), None);
        state.set_viewport(0., 0., 0.8301, 256., 256., 1.);
        clock.0.set(20.);
        state.render(1000., &clock);
        assert!(!state.scale_rests);
        assert_eq!(
            state.scale_motion.quiet_until(state.settle_clock),
            Some(120.)
        );
    }

    #[test]
    fn a_slow_pinch_follows_the_pointer_when_the_host_renders_per_input() {
        slow_pinch(0.0);
    }

    #[test]
    fn a_slow_pinch_follows_the_pointer_when_the_host_rests_by_time() {
        slow_pinch(100.0);
    }
}
