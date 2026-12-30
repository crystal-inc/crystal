//! The small still of the settled screen that opening a file shows first. Drives
//! a real `RenderState` over an offscreen Metal surface.
//!
//! Skipped (logged, not failed) on a box with no system-default Metal device.

#![cfg(all(target_os = "macos", feature = "metal"))]

use render_core::budget::VramBudget;
use render_core::delta::generated_layout_v2::{KIND_RECT, SECTION_BIT_FILLS};
use render_core::platform::metal::offscreen_pair;
use render_core::render::InstantClock;
use render_core::render::{RenderState, Viewport};
use render_core::testing::delta::{bulk_header, core_bytes, solid_fills, write_upsert};

const WIDTH: i32 = 1024;
const HEIGHT: i32 = 640;
const RED: u32 = 0xFF0000FF;

fn painted() -> Option<RenderState> {
    let (ctx, screen) = offscreen_pair(WIDTH, HEIGHT)?;
    let viewport = Viewport {
        scale: 1.0,
        dpr: 1.0,
        surface_w: WIDTH as f32,
        surface_h: HEIGHT as f32,
        ..Viewport::default()
    };
    let mut state = RenderState::with_budget(ctx, screen, viewport, VramBudget::desktop());
    render_core::testing::configure_test_background(&mut state);
    let mut delta = bulk_header(1);
    write_upsert(
        &mut delta,
        // The top left quarter of the screen.
        &core_bytes(1, 0, KIND_RECT, 0.0, 0.0, 512.0, 320.0, SECTION_BIT_FILLS),
        &solid_fills(RED),
    );
    state.apply_deltas(&delta);
    state.render(1000.0, &InstantClock::new());
    Some(state)
}

#[test]
fn a_still_is_the_whole_screen_reduced_to_the_side_asked_for() {
    let Some(mut state) = painted() else {
        eprintln!("screen_still: no system-default Metal device, skipping");
        return;
    };
    let still = state.screen_still(256).expect("a painted screen");
    assert_eq!((still.width, still.height), (256, 160));
    assert_eq!(still.pixels.len(), 256 * 160 * 4);
    let at = |x: usize, y: usize| {
        let start = (y * 256 + x) * 4;
        [
            still.pixels[start],
            still.pixels[start + 1],
            still.pixels[start + 2],
            still.pixels[start + 3],
        ]
    };
    // Every corner of the quarter, a pixel inside its edge, and the same beyond it.
    for (x, y) in [(1, 1), (126, 1), (1, 78), (126, 78)] {
        assert_eq!(at(x, y), state.sample_pixels(100, 100, 1, 1)[..], "{x},{y}");
    }
    for (x, y) in [(130, 1), (1, 82), (254, 158)] {
        let [r, g, b, a] = at(x, y);
        assert!(!(r > 200 && g < 60 && b < 60) && a == 255, "{x},{y}");
    }
}

#[test]
fn a_still_never_enlarges_and_leaves_the_screen_as_it_was() {
    let Some(mut state) = painted() else {
        eprintln!("screen_still: no system-default Metal device, skipping");
        return;
    };
    let before = state.sample_pixels(0, 0, WIDTH, HEIGHT);
    let still = state.screen_still(5000).expect("a painted screen");
    assert_eq!((still.width, still.height), (WIDTH, HEIGHT));
    assert!(still.pixels == before);
    assert!(state.screen_still(0).is_none());
    assert!(state.sample_pixels(0, 0, WIDTH, HEIGHT) == before);
}
