//! Eyedropper pixel read-back integration test (phase 9b.7). Drives a real
//! `RenderState` over an offscreen Metal surface and proves `sample_pixels`:
//!
//!   (a) COLOR: a 1×1 read over a painted solid rect returns that rect's color
//!       (within GPU-rasterization rounding).
//!   (b) COORD: a multi-color scene returns the RIGHT color at the RIGHT screen
//!       coordinate (a read over a different rect returns the OTHER color).
//!   (c) Y-FLIP: the read is in TOP-LEFT screen space, not GL bottom-left. A rect
//!       painted in the TOP half of the canvas is found by a small-y read, NOT a
//!       large-y read. (Skia's `SkSurface::readPixels` always returns top-left
//!       pixels regardless of the surface origin; this asserts the contract holds
//!       end-to-end so the web Ganesh-GL path, whose framebuffer is bottom-left,
//!       reads the same screen space the native Metal top-left surface does.)
//!
//! Skipped (logged, not failed) on a headless box with no system-default Metal
//! device, exactly like the golden/reorder/eviction native tests.

#![cfg(all(target_os = "macos", feature = "metal"))]

use render_core::budget::VramBudget;
use render_core::delta::generated_layout_v2::{KIND_RECT, SECTION_BIT_FILLS};
use render_core::platform::metal::offscreen_pair;
use render_core::render::InstantClock;
use render_core::render::{RenderState, Viewport};
use render_core::testing::delta::{bulk_header, core_bytes, solid_fills, write_upsert};

const SURFACE: i32 = 1024;

const RED: u32 = 0xFF0000FF;
const BLUE: u32 = 0x0000FFFF;

/// A RED rect in the TOP-LEFT region (40,40)-(160,160) and a BLUE rect in the
/// BOTTOM region (40,700)-(160,820). The vertical separation lets the Y-flip
/// assertion distinguish a top-left read from a bottom-left one.
fn two_rect_scene() -> Vec<u8> {
    let mask = SECTION_BIT_FILLS;
    let mut buf = bulk_header(2);
    write_upsert(
        &mut buf,
        &core_bytes(1, 0, KIND_RECT, 40.0, 40.0, 120.0, 120.0, mask),
        &solid_fills(RED),
    );
    write_upsert(
        &mut buf,
        &core_bytes(2, 0, KIND_RECT, 40.0, 700.0, 120.0, 120.0, mask),
        &solid_fills(BLUE),
    );
    buf
}

fn render_once(state: &mut RenderState) {
    state.set_viewport(0.0, 0.0, 1.0, SURFACE as f32, SURFACE as f32, 1.0);
    let clock = InstantClock::new();
    state.render(1000.0, &clock); // generous budget → a Full frame
}

#[test]
fn sample_pixels_returns_color_at_coord_with_top_left_origin() {
    let Some((ctx, screen)) = offscreen_pair(SURFACE, SURFACE) else {
        eprintln!("sample_pixels: no system-default Metal device, skipping");
        return;
    };
    let viewport = Viewport {
        scale: 1.0,
        dpr: 1.0,
        surface_w: SURFACE as f32,
        surface_h: SURFACE as f32,
        ..Viewport::default()
    };
    let mut state = RenderState::with_budget(ctx, screen, viewport, VramBudget::desktop());
    render_core::testing::configure_test_background(&mut state);
    state.apply_deltas(&two_rect_scene());
    render_once(&mut state);

    // (a) COLOR: a 1×1 read over the RED rect's interior returns RED.
    let red = state.sample_pixels(100, 100, 1, 1);
    assert_eq!(red.len(), 4, "a 1×1 read returns exactly 4 RGBA bytes");
    assert!(
        red[0] > 200 && red[1] < 60 && red[2] < 60 && red[3] > 200,
        "1×1 read over the RED rect should be opaque red, got rgba={red:?}"
    );

    // (b) COORD: a 1×1 read over the BLUE rect's interior returns BLUE; the SAME
    // call at a different screen coord returns the OTHER color, proving the coord
    // selects the pixel.
    let blue = state.sample_pixels(100, 760, 1, 1);
    assert_eq!(blue.len(), 4);
    assert!(
        blue[2] > 200 && blue[0] < 60 && blue[1] < 60 && blue[3] > 200,
        "1×1 read over the BLUE rect should be opaque blue, got rgba={blue:?}"
    );

    // (c) Y-FLIP: the RED rect lives in the TOP of the canvas (y≈40..160). A
    // small-y read finds it; a large-y read (the GL bottom-left interpretation of
    // the same screen point) would land in empty page background, NOT red. Assert
    // the small-y read is red AND the mirror-y read is NOT red.
    let top = state.sample_pixels(100, 100, 1, 1);
    assert!(
        top[0] > 200 && top[1] < 60 && top[2] < 60,
        "top-left-origin read at y=100 must hit the top RED rect, got rgba={top:?}"
    );
    let mirrored_y = SURFACE - 1 - 100; // where a GL bottom-left read would land
    let bottom = state.sample_pixels(100, mirrored_y, 1, 1);
    assert!(
        !(bottom[0] > 200 && bottom[1] < 60 && bottom[2] < 60),
        "a read at the GL-mirrored y must NOT be the top RED rect (Y-flip applied), \
         got rgba={bottom:?}"
    );

    // A small w×h read returns w*h*4 bytes packed row-major, top-left first.
    let block = state.sample_pixels(100, 100, 2, 2);
    assert_eq!(block.len(), 2 * 2 * 4, "2×2 read returns 16 RGBA bytes");
    assert!(
        block[0] > 200 && block[1] < 60 && block[2] < 60,
        "first pixel of the 2×2 block over RED should be red, got {:?}",
        &block[0..4]
    );
}
