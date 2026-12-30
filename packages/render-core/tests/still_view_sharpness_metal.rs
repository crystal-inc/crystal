//! A still view shows the pixels its tiles were baked with, wherever the pan before it
//! ended. A tile drawn between two device pixels is a blend of neighbours: softer than
//! the content, for as long as the view does not move.

#![cfg(all(target_os = "macos", feature = "metal"))]

use render_core::delta::generated_layout_v2::{KIND_RECT, SECTION_BIT_FILLS};
use render_core::platform::metal::offscreen_pair;
use render_core::render::{InstantClock, RenderState, Viewport};
use render_core::testing::delta::{bulk_header, solid_fills, write_upsert, CoreSpec};

const SIDE: i32 = 512;
const BLACK: u32 = 0x0000_00FF;
const WHITE: u32 = 0xFFFF_FFFF;

/// Rectangles 1,000 units high: `(x, width, color)`, the first one at the back.
fn page(rects: &[(f32, f32, u32)]) -> Option<RenderState> {
    let (ctx, screen) = offscreen_pair(SIDE, SIDE)?;
    let viewport = Viewport {
        scale: 1.0,
        dpr: 1.0,
        surface_w: SIDE as f32,
        surface_h: SIDE as f32,
        ..Default::default()
    };
    let mut state = RenderState::new(ctx, screen, viewport);
    render_core::testing::configure_test_background(&mut state);
    let mut scene = bulk_header(rects.len() as u32);
    for (id, &(x, width, color)) in (1..).zip(rects) {
        let core = CoreSpec::boxed(id, 0, KIND_RECT, x, 0.0, width, 1000.0, SECTION_BIT_FILLS);
        write_upsert(&mut scene, &core.bytes(), &solid_fills(color));
    }
    assert_eq!(state.apply_deltas(&scene), 0);
    Some(state)
}

/// How many pixels of the top row are neither black nor white once the view is still.
fn mixed_pixels(state: &mut RenderState, x: f32, scale: f32) -> usize {
    let clock = InstantClock::new();
    let side = SIDE as f32;
    state.set_viewport(x, -100.0, scale, side, side, 1.0);
    for _ in 0..24 {
        state.render(1000.0, &clock);
    }
    let picture = state.read_screen_rgba_for_test();
    let row = picture[..SIDE as usize * 4].chunks_exact(4);
    let black = row.clone().filter(|pixel| pixel[0] == 0).count();
    assert!(black > 0, "something black is in view at {x}");
    row.filter(|pixel| !matches!(pixel[0], 0 | 255)).count()
}

#[test]
fn a_line_keeps_its_contrast_wherever_a_pan_ends() {
    let mut rects = vec![(-100.0, 1000.0, WHITE)];
    rects.extend((0..100).map(|line| (8.0 * line as f32, 1.0, BLACK)));
    let Some(mut state) = page(&rects) else {
        eprintln!("still_view_sharpness: no system-default Metal device, skipping");
        return;
    };
    for x in [0.0, 0.5, -3.25, 7.8, 0.0] {
        assert_eq!(mixed_pixels(&mut state, x, 1.0), 0, "after a pan to {x}");
    }
}

/// The pan is sent in world units, which f32 brings back a fraction of a pixel off.
/// Far from the origin that fraction must not come back as a filter.
#[test]
fn a_view_far_from_the_origin_is_copied_too() {
    let edge = 300_000.0;
    let sides = [(edge - 1000.0, 1000.0, WHITE), (edge, 1000.0, BLACK)];
    let Some(mut state) = page(&sides) else {
        eprintln!("still_view_sharpness: no system-default Metal device, skipping");
        return;
    };
    let scale = 3.0;
    for offset in [100.0_f32, 100.37] {
        let mixed = mixed_pixels(&mut state, offset / scale - edge, scale);
        assert_eq!(mixed, 0, "the edge {offset} pixels into the view");
    }
}

/// Edges painted in motion are not smoothed. A moving view keeps its own fraction of a
/// pixel and the filter that comes with it, which softens their steps; the same view at
/// rest is copied.
#[test]
fn a_moving_view_is_filtered_until_it_rests() {
    let Some(mut state) = page(&[(-100.0, 1000.0, WHITE), (100.0, 50.0, BLACK)]) else {
        eprintln!("still_view_sharpness: no system-default Metal device, skipping");
        return;
    };
    state.set_fast_mode(true);
    assert_eq!(
        mixed_pixels(&mut state, 0.5, 1.0),
        2,
        "both sides, in motion"
    );
    state.set_fast_mode(false);
    assert_eq!(mixed_pixels(&mut state, 0.5, 1.0), 0, "at rest");
}
