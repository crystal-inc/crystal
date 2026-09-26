use super::tile_space::{clamped_bake_scale, mark_bake_tile_dirty, tile_on_screen};
use super::{RenderState, RetainedTile};
use crate::render::instances::{resolved_painted_outset, resolved_painted_outset_per_side};
use crate::render::text::text_paint_extent;
use crate::scene::shape::Kind;
use crate::scene::shapes_pool::{local_affine, Affine};
use crate::tiles::grid::{bounds_overlap, tile_baked_world_rect, world_to_tiles, Bounds, Tile};
use skia_safe::Surface;

/// Drop a tile's cached texture plus its companion bake-factor / content-version
/// map entries — the lockstep triple every per-tile eviction performs. Returns the
/// removed `Surface` (if any) so the VRAM eviction can account for the freed bytes;
/// the other callers discard it. The three maps are independent, so the removal
/// order is unobservable. `textures` is a `TexturePool<Surface>` (remove BY VALUE →
/// returns the surface); `bake_factors` / `tile_content_versions` are `HashMap`
/// (remove by ref).
pub(super) fn drop_tile(state: &mut RenderState, tile: Tile) -> Option<Surface> {
    state.bake_factors.remove(&tile);
    state.tile_content_versions.remove(&tile);
    state.content_hash_cache.remove(tile);
    state.textures.remove(tile)
}

/// Rebuild the tile grid from the current pool + viewport scale/dpr: drop ids
/// the pool no longer knows about (dirtying their vacated tiles), then re-derive
/// every root subtree. Used for BULK resets; a zoom-settle is a `bake_scale` bump
/// (`start_settle_retile`), not a rebuild, and the incremental delta path touches
/// only the affected subtrees.
pub(super) fn reindex_grid(state: &mut RenderState) {
    let live: std::collections::HashSet<u32> = state.pool.ids().collect();

    // Drop ids that left the pool since the last index — their old tiles become
    // dirty so the vacated region re-rasterizes (clearing the stale paint).
    let removed: Vec<u32> = state
        .tracked_ids
        .iter()
        .copied()
        .filter(|id| !live.contains(id))
        .collect();
    for id in removed {
        state.grid.remove(id);
        state.tracked_ids.remove(&id);
    }

    // (Re)derive every live shape's tiles, walking each root subtree so WORLD
    // positions accumulate ancestor offsets.
    let roots: Vec<u32> = state.pool.roots().to_vec();
    for root in roots {
        update_subtree_tiles(state, root);
    }
}

pub(super) fn invalidate_stale_textures(state: &mut RenderState, upserted: &[u32]) {
    if state.bake_factors.is_empty() || upserted.is_empty() {
        return;
    }
    // Gather the world regions of every touched id AND its descendants — a moved
    // container shifts its children's world AABBs, and their baked tiles are stale
    // too (mirrors `update_subtree_tiles`' subtree sweep).
    let mut regions: Vec<Bounds> = Vec::new();
    let mut stack: Vec<u32> = upserted.to_vec();
    let mut hops = 0usize;
    while let Some(id) = stack.pop() {
        hops += 1;
        if hops > 1_000_000 {
            break; // guard a malformed cycle
        }
        if let Some(aabb) = state.pool.world_aabb(id, &state.modifiers) {
            // Resolved through an instance to its variant, like the indexer
            // below: a stale texture must be invalidated across everything the
            // node paints, which for an instance includes its variant's reach.
            let reach = state
                .pool
                .get(id)
                .map(|shape| resolved_painted_outset(&state.pool, shape))
                .unwrap_or(0.0);
            let aabb = aabb.outset(reach);
            regions.push(Bounds {
                x: aabb.x,
                y: aabb.y,
                w: aabb.w,
                h: aabb.h,
            });
        }
        for &child in state.pool.children_of(id) {
            stack.push(child);
        }
    }
    if regions.is_empty() {
        return;
    }

    // Find every cached tile (at any baked factor) whose baked world footprint
    // overlaps any touched region. B2 (no-flicker): a VISIBLE such tile is NOT
    // dropped — its grid entry is already dirtied (the delta path called
    // `update_subtree_tiles` before this), so it re-bakes IN PLACE this frame and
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
            // is BAKE-space (keyed off `bake_factors`) — convert to canonical space
            // before dirtying (see `mark_bake_tile_dirty`).
            mark_bake_tile_dirty(&mut state.grid, tile, bf);
        } else {
            drop_tile(state, tile);
        }
    }
}

/// On zoom-settle, advance the bake anchor to the new live scale. The tile→shape
/// index is SCALE-INVARIANT (canonical, `ids_in_world`), so a zoom needs NO grid
/// rebuild — the index is already correct at the new scale. This bumps `bake_scale`
/// so the visible BAKE tiles get fresh coords → uncached → the schedule re-bakes
/// them at the new scale (O(visible)). The OLD `bake_factors` textures are KEPT —
/// the stale-scale blit stretches them over the screen until the new-band tiles
/// bake in (Chrome-cc model), so the screen never goes blank during the settle.
/// (This replaced the old O(scene) timesliced grid reindex — the 300–566 ms zoom
/// stall — with a scalar bump + a fresh schedule.)
pub(super) fn start_settle_retile(state: &mut RenderState) {
    #[cfg(debug_assertions)]
    let _diagnostic_scope = crate::diagnostics::functions::Scope::enter(
        crate::diagnostics::functions::Function::TileRetile,
    );

    // RETAIN the OUTGOING band as a previous generation so the settle re-bake never
    // blanks (coverage-aware retain — Chromium `cc`'s model, one generation deep).
    // Snapshot each on-screen cached tile BEFORE the bump: Skia copy-on-write keeps
    // the pre-overwrite pixels on a distinct texture at ZERO FBO allocs (the live
    // surface is still overwritten in place by the new-factor bake, fast). Bounded to
    // ONE generation — clear the prior one first. `blit_visible` draws these UNDER the
    // fresh tiles; the per-frame coverage-drain drops each once covered.
    state.retained_prev.clear();
    let vp = state.content_viewport(); // already the NEW live scale (the settle just fired)
    let outgoing: Vec<(Tile, f32)> = state
        .bake_factors
        .iter()
        .filter(|(&tile, &bf)| tile_on_screen(tile, bf, &vp))
        .map(|(&tile, &bf)| (tile, bf))
        .collect();
    for (tile, factor) in outgoing {
        if let Some(surface) = state.textures.get_mut(tile) {
            state.retained_prev.insert(
                tile,
                RetainedTile {
                    image: surface.image_snapshot(),
                    factor,
                },
            );
        }
    }

    // B3: clamp to the giant-tile floor so an extreme zoom-out bakes bounded-coverage
    // tiles (the blit stretches them down) instead of scene-spanning monsters.
    state.bake_scale = clamped_bake_scale(state.viewport.scale, state.viewport.dpr);
    state.baked_step = state.zoom_step;
    state.pending = None; // the carried schedule was built in the OLD bake space
}

/// Re-derive tile ranges for `root` and every descendant, at the stable BAKE
/// scale (`bake_scale`) and live dpr. World bounds follow the D10 hierarchical
/// matrix composition
/// (center-pivot rotation + flip through the ancestor chain), with the
/// gesture overlays (translation / box / corner) folded in per id via
/// `Modifiers::effective_local` (a dragged/resized container carries its
/// children — mirrors the paint walk's matrix). Each AABB is inflated by the
/// shape's PAINTED reach (`painted_outset_per_side` — stroke outset + filter write-extent
/// effect padding SUMMED, max'd with arrowhead reach, C.1 step 1b), the SAME
/// function the
/// paint cull uses, so a shadow/stroke/arrowhead overhang schedules its
/// tiles dirty exactly where the paint walk will draw it.
///
/// O(subtree), zero per-node allocations: the ancestor chain above `root` is
/// composed ONCE (`parent_world_affine`), then the DFS threads the precomposed
/// parent `Affine` through its stack — each visited node composes exactly one
/// `local_affine` and derives its AABB from the composed matrix locally,
/// instead of re-walking node→root per descendant. The grid's `update` dirties
/// the union of each shape's old + new tiles.
pub(super) fn update_subtree_tiles(state: &mut RenderState, root: u32) {
    #[cfg(debug_assertions)]
    let _scope = crate::diagnostics::functions::Scope::enter(
        crate::diagnostics::functions::Function::SubtreeIndex,
    );
    // Index at the FIXED CANONICAL factor (scale 1 × dpr 1) — SCALE-INVARIANT — NOT
    // the bake scale. The index is keyed once in world-cell space and never re-keyed
    // on zoom, so a zoom no longer triggers an O(scene) reindex; the schedule queries
    // it by each bake tile's WORLD footprint (`grid.ids_in_world`). A side effect:
    // at the canonical factor each node spans few cells, so even the BULK/settle
    // re-derivation is cheap (it was O(scene × tiles-per-node), exploding at zoom).
    let scale = crate::tiles::grid::CANONICAL_INDEX_FACTOR;
    let dpr = 1.0;

    let Some(root_parent_affine) = state.pool.parent_world_affine(root, &state.modifiers) else {
        return;
    };

    // DEFENSE-IN-DEPTH (P0 #13): `apply_delta_v2`'s `would_create_parent_cycle`
    // guard is the primary defense against a parent-link cycle ever entering
    // the pool; `visited` is the backstop — without it, a self-parent or
    // A→B→A cycle's `children_of` re-discovers the same id forever, growing
    // this stack unbounded (mirrors `ShapesPool::remove`'s same fix). A
    // legitimate subtree never revisits an id.
    let mut visited: std::collections::HashSet<u32> = std::collections::HashSet::new();
    let mut stack: Vec<(u32, Affine)> = vec![(root, root_parent_affine)];
    while let Some((id, parent_affine)) = stack.pop() {
        if !visited.insert(id) {
            continue;
        }
        let Some(shape) = state.pool.get(id) else {
            continue;
        };
        let eff = state.modifiers.effective_local(shape);
        let world = parent_affine.concat(&local_affine(&eff));
        // A TEXT node paints OUTSIDE its box in every direction — a swash past
        // the right edge, a slant, a negative left side bearing, ink above the
        // origin at a small line height, an authored underline below the block —
        // so the AABB covers `text_paint_extent`, not the box. A tile the node is
        // not indexed for excludes it, the paint walk prunes it there, and the
        // overhang is cut. `text_paint_extent` falls back to the box when the
        // layout isn't cached yet (first frame); the pre-pass re-derives this
        // node's range once it lays out (see `layout_text_nodes`).
        let [body_l, body_t, body_r, body_b] = if matches!(shape.kind, Kind::Text) {
            text_paint_extent(
                shape.text.as_ref(),
                eff.w,
                eff.h,
                state.valid_cached_text(id),
            )
        } else {
            [0.0, 0.0, eff.w, eff.h]
        };
        // PER-SIDE REACH (P3): inflate the LOCAL rect per side (the shadow
        // offset is local — it rotates with the node), THEN map to a world
        // AABB. Matches the per-tile cull twin in `paint/walk.rs`.
        // Resolved through an instance to its variant: the snapshot an instance
        // blits covers the variant's reach, so the tiles that hold its shadow have
        // to be indexed for it.
        let [reach_l, reach_t, reach_r, reach_b] =
            resolved_painted_outset_per_side(&state.pool, shape);
        let aabb = world.map_rect_aabb_ltrb(
            body_l - reach_l,
            body_t - reach_t,
            body_r + reach_r,
            body_b + reach_b,
        );

        for &child in state.pool.children_of(id) {
            stack.push((child, world));
        }

        let range = world_to_tiles(
            &Bounds {
                x: aabb.x,
                y: aabb.y,
                w: aabb.w,
                h: aabb.h,
            },
            scale,
            dpr,
        );
        state.grid.update(id, range);
        state.tracked_ids.insert(id);
    }
}
