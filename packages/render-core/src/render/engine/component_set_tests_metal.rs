//! A Component Set's wrapper follows its variant count on cached tiles, even
//! when an edit touches only a variant and never re-sends the set.
use super::*;
use crate::render::{FrameType, InstantClock};
use crate::scene::paint_data::{BlendMode, Fill, Paint};
use crate::scene::shape::{Kind, Shape};

const SIZE: (i32, i32) = (2048, 1024);
const SET: u32 = 10;

fn set() -> Shape {
    Shape {
        id: SET,
        kind: Kind::Frame,
        w: SIZE.0 as f32,
        h: SIZE.1 as f32,
        component_set: true,
        blend_mode: BlendMode::PassThrough,
        ..Shape::default()
    }
}

fn variant(id: u32, x: f32) -> Shape {
    Shape {
        id,
        parent: SET,
        kind: Kind::Frame,
        x,
        y: 40.,
        w: 80.,
        h: 80.,
        component_variant: true,
        fills: vec![Fill {
            visible: true,
            blend_mode: BlendMode::Normal,
            opacity: 1.,
            paint: Paint::Solid { rgba: 0x2040A0FF },
        }],
        ..Shape::default()
    }
}

fn fixture(variants: &[u32]) -> RenderState {
    let (ctx, surface) =
        crate::platform::metal::offscreen_pair(SIZE.0, SIZE.1).expect("real Metal required");
    let mut state = RenderState::new(
        ctx,
        surface,
        Viewport {
            surface_w: SIZE.0 as f32,
            surface_h: SIZE.1 as f32,
            ..Default::default()
        },
    );
    crate::testing::configure_test_background(&mut state);
    state.pool.upsert(set());
    for (index, &id) in variants.iter().enumerate() {
        state.pool.upsert(variant(id, 40. + 120. * index as f32));
    }
    tiles::reindex_grid(&mut state);
    settle(&mut state);
    state
}

fn settle(state: &mut RenderState) {
    for _ in 0..64 {
        if state.render(1000., &InstantClock::new()) == FrameType::Full {
            return;
        }
    }
    panic!("the scene must settle");
}

/// Purple wrapper pixels along the set's bottom edge in the far-right tile,
/// well away from every variant.
fn far_edge_wrapper_pixels(state: &mut RenderState) -> usize {
    let pixels = state.read_screen_rgba_for_test();
    let y = SIZE.1 as usize - 1;
    (1600..2000)
        .filter(|&x| {
            let at = (y * SIZE.0 as usize + x) * 4;
            let [r, g, b] = [0, 1, 2].map(|c| i32::from(pixels[at + c]));
            b > g + 40 && r > g + 20
        })
        .count()
}

#[test]
fn removing_a_variant_drops_the_wrapper_on_far_tiles() {
    let mut state = fixture(&[11, 12]);
    assert!(
        far_edge_wrapper_pixels(&mut state) > 0,
        "two variants show it"
    );
    state.apply_edit_for_test(Vec::new(), &[12]);
    settle(&mut state);
    assert_eq!(far_edge_wrapper_pixels(&mut state), 0);
}

#[test]
fn adding_a_variant_shows_the_wrapper_on_far_tiles() {
    let mut state = fixture(&[11]);
    assert_eq!(
        far_edge_wrapper_pixels(&mut state),
        0,
        "one variant hides it"
    );
    state.apply_edit_for_test(vec![variant(12, 160.)], &[]);
    settle(&mut state);
    assert!(far_edge_wrapper_pixels(&mut state) > 0);
}

#[test]
fn moving_a_variant_out_drops_the_wrapper_on_far_tiles() {
    let mut state = fixture(&[11, 12]);
    let mut moved = variant(12, 160.);
    moved.parent = 0;
    state.apply_edit_for_test(vec![moved], &[]);
    settle(&mut state);
    assert_eq!(far_edge_wrapper_pixels(&mut state), 0);
}

#[test]
fn editing_inside_a_wrapped_set_repaints_only_the_variant() {
    let mut state = fixture(&[11, 12]);
    state.grid.take_dirty();
    let mut recolored = variant(12, 160.);
    recolored.opacity = 0.5;
    state.apply_edit_for_test(vec![recolored], &[]);
    let dirty = state.grid.take_dirty();
    let set_tiles = state.grid.tiles_of(SET).expect("the set is indexed");
    assert!(
        dirty.len() < set_tiles.tiles().count(),
        "a variant edit must not repaint the whole set",
    );
    assert!(far_edge_wrapper_pixels(&mut state) > 0);
}

#[test]
fn deleting_inside_the_only_variant_dirties_only_the_deleted_layer_tile() {
    use crate::testing::delta::{header, write_remove};

    let mut state = fixture(&[11]);
    let mut leaf = variant(30, 12.);
    leaf.parent = 11;
    leaf.kind = Kind::Rect;
    leaf.component_variant = false;
    leaf.w = 12.;
    leaf.h = 12.;
    state.apply_edit_for_test(vec![leaf], &[]);
    settle(&mut state);
    state.grid.take_dirty();

    let mut edit = header(1, 0);
    write_remove(&mut edit, 30);
    assert_eq!(state.apply_deltas(&edit), 0);
    assert_eq!(state.grid.take_dirty().len(), 1);
}
