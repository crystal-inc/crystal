//! Delta indexing and cached pixels use one paint projection at every bake factor.
use super::*;
use crate::delta::generated_layout_v2::{DELTA_MAGIC_LE, DELTA_V2_VERSION, OP_POSITION};
use crate::scene::shape::{Kind, Shape};

fn fresh() -> RenderState {
    let (ctx, surface) = crate::platform::metal::offscreen_pair(128, 128)
        .expect("Metal required for cached tile ownership");
    RenderState::new(
        ctx,
        surface,
        Viewport {
            scale: 1.,
            dpr: 1.,
            surface_w: 128.,
            surface_h: 128.,
            ..Default::default()
        },
    )
}

fn cache(state: &mut RenderState, tile: crate::tiles::grid::Tile, factor: f32) {
    let surface = alloc_render_target(&mut state.ctx, 512, 512).unwrap();
    state.textures.insert_directly(tile, surface);
    state.bake_factors.insert(tile, factor);
    state.tile_content_versions.insert(tile, 17);
}

fn position(state: &mut RenderState, id: u32, x: f32, y: f32) {
    let mut bytes = Vec::new();
    bytes.extend_from_slice(&DELTA_MAGIC_LE.to_le_bytes());
    bytes.extend_from_slice(&DELTA_V2_VERSION.to_le_bytes());
    bytes.extend_from_slice(&1u32.to_le_bytes());
    bytes.extend_from_slice(&0u16.to_le_bytes());
    bytes.extend_from_slice(&[OP_POSITION, 0, 0, 0]);
    bytes.extend_from_slice(&12u32.to_le_bytes());
    bytes.extend_from_slice(&id.to_le_bytes());
    bytes.extend_from_slice(&x.to_le_bytes());
    bytes.extend_from_slice(&y.to_le_bytes());
    assert_eq!(state.apply_deltas(&bytes), 0);
}

fn assert_cached(state: &RenderState, tile: crate::tiles::grid::Tile, exists: bool) {
    assert_eq!(state.textures.contains(tile), exists, "texture {tile:?}");
    assert_eq!(
        state.bake_factors.contains_key(&tile),
        exists,
        "factor {tile:?}"
    );
    assert_eq!(
        state.tile_content_versions.contains_key(&tile),
        exists,
        "version {tile:?}"
    );
}

#[test]
fn delta_drops_overlapping_offscreen_tiles_at_different_bake_factors() {
    let mut state = fresh();
    state.pool.upsert(Shape {
        id: 1,
        x: 4096.,
        y: 16.,
        w: 64.,
        h: 64.,
        ..Default::default()
    });
    tiles::reindex_grid(&mut state);
    state.grid.take_dirty();
    for (tile, factor) in [((8, 0), 1.), ((4, 0), 0.5), ((0, 0), 1.), ((100, 100), 2.)] {
        cache(&mut state, tile, factor);
    }
    position(&mut state, 1, 4200., 16.);
    assert_cached(&state, (8, 0), false);
    assert_cached(&state, (4, 0), false);
    assert_cached(&state, (0, 0), true);
    assert_cached(&state, (100, 100), true);
    assert!(state.grid.take_dirty().contains(&(8, 0)));
}

#[test]
fn delta_keeps_visible_pixels_and_marks_them_for_replacement() {
    let mut state = fresh();
    state.pool.upsert(Shape {
        id: 1,
        x: 8.,
        y: 8.,
        w: 64.,
        h: 64.,
        ..Default::default()
    });
    tiles::reindex_grid(&mut state);
    state.grid.take_dirty();
    cache(&mut state, (0, 0), 0.5);
    position(&mut state, 1, 24., 16.);
    assert_cached(&state, (0, 0), true);
    assert!(state.grid.take_dirty().contains(&(0, 0)));
}

#[test]
fn moving_a_parent_invalidates_its_descendant_pixels() {
    let mut state = fresh();
    state.pool.upsert(Shape {
        id: 1,
        kind: Kind::Frame,
        w: 1.,
        h: 1.,
        clip_content: false,
        ..Default::default()
    });
    state.pool.upsert(Shape {
        id: 2,
        parent: 1,
        x: 4200.,
        y: 16.,
        w: 64.,
        h: 64.,
        ..Default::default()
    });
    tiles::reindex_grid(&mut state);
    state.grid.take_dirty();
    cache(&mut state, (8, 0), 1.);
    cache(&mut state, (4, 0), 0.5);
    position(&mut state, 1, 64., 0.);
    assert_eq!(
        state.pool.get(2).unwrap().x,
        4200.,
        "local child placement stays canonical"
    );
    assert_cached(&state, (8, 0), false);
    assert_cached(&state, (4, 0), false);
    assert!(state.grid.take_dirty().contains(&(8, 0)));
}

#[test]
fn noop_position_does_not_invalidate_cached_tiles() {
    let mut state = fresh();
    state.pool.upsert(Shape {
        id: 1,
        x: 8.,
        y: 8.,
        w: 64.,
        h: 64.,
        ..Default::default()
    });
    tiles::reindex_grid(&mut state);
    state.grid.take_dirty();
    cache(&mut state, (0, 0), 1.);
    cache(&mut state, (100, 100), 0.5);
    let revision = state.grid.membership_revision();
    position(&mut state, 1, 8., 8.);
    assert_eq!(state.grid.membership_revision(), revision);
    assert!(state.grid.take_dirty().is_empty());
    assert_cached(&state, (0, 0), true);
    assert_cached(&state, (100, 100), true);
}

#[test]
fn committing_a_settled_partial_translation_group_restores_canonical_tiles() {
    let mut state = fresh();
    for (id, x) in [(1, 20.0), (2, 3000.0)] {
        state.pool.upsert(Shape {
            id,
            x,
            y: 20.0,
            w: 40.0,
            h: 40.0,
            ..Default::default()
        });
    }
    tiles::reindex_grid(&mut state);
    assert!(state.set_modifier_group(&[1], 600.0, 0.0));
    // The live frame settles a subset of roots onto the direct group paint path.
    state.prepare_pending_modifiers_for_frame();
    assert!(state.direct_modifier_paint);
    assert!(state.pending_modifier_ids.is_empty());
    assert!(!state.modifier_group_changed);
    assert!(state.compositor_translation.is_none());
    // Same order as the native frame owner: committed POSITION, then CLEAN.
    position(&mut state, 1, 620.0, 20.0);
    assert!(state.clean_modifiers());
    state.prepare_pending_modifiers_for_frame();
    assert_eq!(state.pool.get(1).unwrap().x, 620.0);
    assert!(state.modifiers.is_empty());
    assert_eq!(
        state
            .modifiers
            .effective_local(state.pool.get(1).unwrap())
            .x,
        620.0
    );
    let moved = state
        .grid
        .tiles_of(1)
        .expect("committed root must remain indexed");
    assert_eq!((moved.min_col, moved.max_col), (1, 1));
    let untouched = state
        .grid
        .tiles_of(2)
        .expect("unselected root must remain indexed");
    assert_eq!((untouched.min_col, untouched.max_col), (5, 5));
}
