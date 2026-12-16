//! A Component Set's wrapper follows its variant count on cached tiles, even
//! when an edit touches only a variant and never re-sends the set.
use super::*;
use crate::render::{FrameType, InstantClock};
use crate::scene::paint_data::{BlendMode, Effect, EffectKind, Fill, Paint};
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

fn offscreen_state(width: i32, height: i32) -> RenderState {
    let (ctx, surface) =
        crate::platform::metal::offscreen_pair(width, height).expect("real Metal required");
    let mut state = RenderState::new(
        ctx,
        surface,
        Viewport {
            surface_w: width as f32,
            surface_h: height as f32,
            ..Default::default()
        },
    );
    crate::testing::configure_test_background(&mut state);
    state
}

fn fixture(variants: &[u32]) -> RenderState {
    let mut state = offscreen_state(SIZE.0, SIZE.1);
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

fn assert_backdrop_excludes_outline(nested: bool, translucent: bool) {
    let mut state = offscreen_state(512, 320);
    let parent = if nested {
        state.pool.upsert(Shape {
            id: 1,
            kind: Kind::Frame,
            w: 312.0,
            h: 280.0,
            opacity: 0.7,
            clip_content: true,
            blend_mode: BlendMode::PassThrough,
            ..Shape::default()
        });
        1
    } else {
        0
    };
    let solid = |rgba| Fill {
        visible: true,
        opacity: 1.0,
        blend_mode: BlendMode::Normal,
        paint: Paint::Solid { rgba },
    };
    for (id, x, rgba) in [(2, 0.0, 0x164D9EFF), (3, 256.0, 0xE98D19FF)] {
        state.pool.upsert(Shape {
            id,
            parent,
            x,
            w: 256.0,
            h: 320.0,
            fills: vec![solid(if translucent {
                (rgba & !0xFF) | 0x80
            } else {
                rgba
            })],
            ..Shape::default()
        });
    }
    let mut component_set = Shape {
        parent,
        x: 56.0,
        y: 80.0,
        w: 360.0,
        h: 170.0,
        ..set()
    };
    state.pool.upsert(component_set.clone());
    state.pool.upsert(variant(11, 40.0));
    state.pool.upsert(variant(12, 160.0));
    let mut pane = Shape {
        id: 13,
        parent,
        kind: Kind::Frame,
        x: 174.0,
        y: 54.0,
        w: 160.0,
        h: 56.0,
        blend_mode: BlendMode::PassThrough,
        fills: vec![solid(0xFFFFFF33)],
        effects: vec![Effect {
            program: None,
            kind: EffectKind::BackgroundBlur,
            visible: true,
            blend_mode: BlendMode::Normal,
            radius: 16.0,
            rgba: 0,
            offset: (0.0, 0.0),
            spread: 0.0,
        }],
        ..Shape::default()
    };
    state.pool.upsert(pane.clone());
    tiles::reindex_grid(&mut state);
    settle(&mut state);

    // Sample on both sides of the backdrop's colour seam, including the row
    // occupied by the Component Set's top edge.
    let frosted = state.sample_pixels(184, 60, 116, 44);
    // Include the halo immediately outside the pane's left edge. Ignoring
    // the whole sampling footprint would leave a gap in the visible guide.
    let guide_outside = state.sample_pixels(145, 80, 28, 1);
    assert_eq!(frosted.len(), 116 * 44 * 4);
    assert_eq!(guide_outside.len(), 28 * 4);

    // The control paints the exact same artwork, without the editor outline.
    component_set.component_set = false;
    state.apply_edit_for_test(vec![component_set], &[]);
    settle(&mut state);
    let clean = state.sample_pixels(184, 60, 116, 44);
    let clean_outside = state.sample_pixels(145, 80, 28, 1);
    assert_eq!(clean.len(), frosted.len());
    assert_eq!(clean_outside.len(), guide_outside.len());
    assert!(
        guide_outside
            .iter()
            .zip(clean_outside)
            .any(|(actual, clean)| actual.abs_diff(clean) > 20),
        "the Component Set outline remains visible outside the pane"
    );
    let peak = frosted
        .iter()
        .zip(&clean)
        .map(|(actual, clean)| actual.abs_diff(*clean))
        .max()
        .unwrap();
    assert!(
        peak <= 1,
        "the pane should cover the outline and frost only the artwork (max channel error {peak})"
    );

    // Guard against accidentally turning the effect off to get equal pixels.
    pane.effects.clear();
    state.apply_edit_for_test(vec![pane], &[]);
    settle(&mut state);
    let unblurred = state.sample_pixels(184, 60, 116, 44);
    assert_eq!(unblurred.len(), clean.len());
    assert!(
        clean
            .iter()
            .zip(unblurred)
            .any(|(blurred, plain)| blurred.abs_diff(plain) > 20),
        "the pane visibly blurs the split backdrop"
    );
}

#[test]
fn background_blur_excludes_a_lower_component_set_outline() {
    assert_backdrop_excludes_outline(false, false);
}

#[test]
fn clipped_translucent_group_keeps_its_backdrop_free_of_component_set_outlines() {
    assert_backdrop_excludes_outline(true, false);
}

#[test]
fn background_blur_covers_the_outline_over_translucent_artwork() {
    assert_backdrop_excludes_outline(false, true);
}
