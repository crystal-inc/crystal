//! Per-tile region work (grid query, ancestor closure, paint plan, content
//! hash) runs on recycled buffers: steady state allocates nothing, and reuse
//! never leaks one tile's ids into the next.
use std::collections::HashSet;

use super::compose::query_paint_region;
use super::staleness::tile_content_hash;
use crate::render::paint::RegionPaintPlan;
use crate::scene::modifiers::Modifiers;
use crate::scene::shape::Shape;
use crate::scene::shapes_pool::ShapesPool;
use crate::scratch::counting::allocations;
use crate::tiles::grid::{tile_baked_world_rect, TileGrid, TileRange};

/// A frame per 4×4 block, with children indexed in each tile.
fn scene(cols: i32, rows: i32, children_per_tile: usize) -> (TileGrid, ShapesPool) {
    let mut grid = TileGrid::new();
    let mut pool = ShapesPool::new();
    let mut next = 1;
    for col in 0..cols {
        for row in 0..rows {
            let frame = 10_000 + (col / 4 * 100 + row / 4) as u32;
            if pool.get(frame).is_none() {
                pool.upsert(Shape {
                    id: frame,
                    parent: 0,
                    kind: crate::scene::shape::Kind::Frame,
                    blend_mode: crate::scene::paint_data::BlendMode::PassThrough,
                    ..Shape::default()
                });
            }
            for _ in 0..children_per_tile {
                pool.upsert(Shape {
                    id: next,
                    parent: frame,
                    ..Shape::default()
                });
                let one = TileRange {
                    min_col: col,
                    min_row: row,
                    max_col: col,
                    max_row: row,
                };
                grid.insert(next, one);
                next += 1;
            }
        }
    }
    (grid, pool)
}

fn tile_work(grid: &TileGrid, pool: &ShapesPool, modifiers: &Modifiers, tile: (i32, i32)) -> usize {
    let region = query_paint_region(grid, pool, tile_baked_world_rect(tile, 1.0), 1.0, modifiers);
    let relevant = region.into_relevant(pool);
    let plan = RegionPaintPlan::new(&relevant, pool);
    let hash = tile_content_hash(grid, pool, modifiers, tile, 1.0);
    plan.unit_count() + relevant.len() + (hash as usize & 1)
}

#[test]
fn steady_state_region_work_allocates_nothing_for_48_tiles() {
    for children_per_tile in [4, 200] {
        let (grid, mut pool) = scene(8, 6, children_per_tile);
        assert_steady_region_allocations(&grid, &pool);
        // Exercise region expansion and the shared ancestor's effect context.
        let mut frame = pool.get(10_000).unwrap().clone();
        frame.effects.push(crate::scene::paint_data::Effect {
            kind: crate::scene::paint_data::EffectKind::Blur,
            visible: true,
            radius: 12.,
            rgba: 0,
            offset: (0., 0.),
            spread: 0.,
            blend_mode: crate::scene::paint_data::BlendMode::Normal,
            program: None,
        });
        pool.upsert(frame);
        assert_steady_region_allocations(&grid, &pool);
    }
}

fn assert_steady_region_allocations(grid: &TileGrid, pool: &ShapesPool) {
    let modifiers = Modifiers::new();
    let tiles: Vec<_> = (0..8).flat_map(|c| (0..6).map(move |r| (c, r))).collect();
    for &tile in &tiles {
        tile_work(grid, pool, &modifiers, tile);
    }
    let mut sink = 0;
    let count = allocations(|| {
        for &tile in &tiles {
            sink += tile_work(grid, pool, &modifiers, tile);
        }
    });
    assert!(sink > 0);
    assert_eq!(
        count, 0,
        "steady per-tile region work must reuse its buffers"
    );
}

proptest::proptest! {
    /// Compare with a fresh union of grid cells and a fresh parent walk after
    /// slot removal, reuse and forward references, across arbitrary tile order.
    #[test]
    fn recycled_region_queries_match_fresh_ones(
        edits in proptest::collection::vec((1_u32..48, -2_i32..5, -2_i32..5, 0_i32..4, 0_i32..4, proptest::bool::ANY), 1..64),
        order in proptest::collection::vec((-2_i32..7, -2_i32..7, 0_u8..3), 1..32),
    ) {
        let (mut grid, mut pool) = scene(4, 4, 4);
        for (id, col, row, w, h, exists) in edits {
            if exists {
                pool.upsert(Shape { id, parent: 10_000, ..Shape::default() });
            } else {
                pool.remove(id);
            }
            grid.update(id, TileRange { min_col: col, min_row: row, max_col: col + w, max_row: row + h });
        }
        let modifiers = Modifiers::new();
        for (col, row, zoom) in order {
            let factor = [0.5, 1., 2.][zoom as usize];
            let world = tile_baked_world_rect((col, row), factor);
            let fresh: HashSet<u32> = TileGrid::index_range(&world).tiles()
                .filter_map(|tile| grid.ids_in(tile)).flatten().copied().collect();
            let mut expected = fresh.clone();
            for &id in &fresh {
                let mut next = pool.get(id);
                while let Some(shape) = next {
                    if shape.parent == 0 { break; }
                    expected.insert(shape.parent);
                    next = pool.get(shape.parent);
                }
            }
            let region = query_paint_region(&grid, &pool, world, factor, &modifiers);
            proptest::prop_assert_eq!(region.candidates().len(), fresh.len());
            proptest::prop_assert_eq!(region.candidates().iter().copied().collect::<HashSet<_>>(), fresh);
            proptest::prop_assert_eq!(&*region.into_relevant(&pool), &expected);
        }
    }
}

#[cfg(all(target_os = "macos", feature = "metal"))]
#[test]
fn moved_tile_regions_match_the_full_metal_paint_byte_for_byte() {
    use super::compose::{query_paint_region_including, query_paint_region_with};
    use super::moving_paint_regions::MovingPaintRegions;
    use super::RenderState;
    use crate::render::instances::EmptyInstanceProvider;
    use crate::render::programs::NoPrograms;
    use crate::render::{paint_tile, EmptyImageProvider, EmptyTextLayoutProvider, Viewport};
    use crate::scene::paint_data::{BlendMode, Effect, EffectKind};
    use skia_safe::{AlphaType, ColorType, ImageInfo};

    let (ctx, screen) =
        crate::platform::metal::offscreen_pair(1536, 512).expect("real Metal required");
    let mut state = RenderState::new(
        ctx,
        screen,
        Viewport {
            surface_w: 1536.,
            surface_h: 512.,
            ..Viewport::default()
        },
    );
    assert_eq!(
        state.apply_deltas(&crate::testing::tiny_scene_delta_v2().0),
        0
    );
    let mut parent = state.pool.get(1).unwrap().clone();
    parent.x = -1280.;
    parent.rotation = 3.;
    parent.clip_content = false;
    parent.effects.push(Effect {
        kind: EffectKind::Blur,
        visible: true,
        radius: 16.,
        rgba: 0,
        offset: (0., 0.),
        spread: 0.,
        blend_mode: BlendMode::Normal,
        program: None,
    });
    let mut child = parent.clone();
    child.id = 2;
    child.parent = 1;
    child.x = 1540.;
    child.w = 194.;
    child.h = 120.;
    child.rotation = 0.;
    child.effects.clear();
    let mut backdrop = child.clone();
    backdrop.id = 3;
    backdrop.parent = 0;
    backdrop.x = 476.;
    backdrop.effects = parent.effects.clone();
    backdrop.effects[0].kind = EffectKind::BackgroundBlur;
    let mut remote = child.clone();
    remote.id = 4;
    remote.x = -8000.;
    for shape in [parent, child, backdrop, remote] {
        state.pool.upsert(shape);
    }
    super::tiles::reindex_grid(&mut state);

    for dx in [220.25, 731.5, -187.75] {
        state.set_modifier_group(&[1], dx, 0.);
        let moved = state.translated_subtrees.get(&state.pool, &state.modifiers);
        let regions = MovingPaintRegions::new(&state, &moved, 1.);
        let mut painted = 0;
        for col in [1, 0, 2] {
            let tile = (col, 0);
            let world = tile_baked_world_rect(tile, 1.);
            let original = query_paint_region_including(
                &state.grid,
                &state.pool,
                world,
                1.,
                &state.modifiers,
                moved.iter().copied(),
            );
            let actual = query_paint_region_with(
                &state.grid,
                &state.pool,
                world,
                1.,
                &state.modifiers,
                regions.bleed,
                |bounds, add| regions.extend(bounds, add),
            );
            assert_eq!(actual.bucket(), original.bucket());
            assert!(actual.bucket() > 0);
            assert!(!actual.candidates().contains(&4));
            let margin = actual.bucket();
            let relevant = actual.into_relevant(&state.pool);
            let mut render = |ids: Option<&HashSet<u32>>| {
                let side = 512 + margin * 2;
                let mut surface =
                    crate::platform::metal::offscreen_surface(&mut state.ctx, side, side)
                        .expect("Metal render target");
                crate::render::bleed::prepare_region_with_bleed(&mut surface, margin, true);
                paint_tile(
                    surface.canvas(),
                    tile,
                    margin,
                    &state.pool,
                    &state.modifiers,
                    &state.viewport,
                    &EmptyImageProvider,
                    &EmptyInstanceProvider,
                    &EmptyTextLayoutProvider,
                    &NoPrograms,
                    state.lod_flags,
                    false,
                    ids,
                );
                let info = ImageInfo::new((512, 512), ColorType::RGBA8888, AlphaType::Premul, None);
                let mut bytes = vec![0; 512 * 512 * 4];
                assert!(surface.read_pixels(&info, &mut bytes, 512 * 4, (margin, margin)));
                bytes
            };
            let actual = render(Some(&relevant));
            let oracle = render(None);
            assert_eq!(
                actual.iter().zip(&oracle).filter(|(a, b)| a != b).count(),
                0,
                "tile {tile:?} at dx {dx}"
            );
            let ink = actual.chunks_exact(4).filter(|rgba| rgba[3] > 0).count();
            if dx > 700. && col == 2 {
                assert!(ink > 1000, "overflowing moved child entered a fresh tile");
            }
            painted += ink;
        }
        assert!(painted > 1000);
    }
}
