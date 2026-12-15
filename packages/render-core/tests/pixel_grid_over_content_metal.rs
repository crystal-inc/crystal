//! Pixel-grid OVER-content z-order integration test.
//!
//! The PR's headline: at high zoom the fine 1px pixel grid is a screen-wide OVERLAY
//! drawn AFTER the content tile blit (before chrome), so it reads on TOP of
//! elements, not behind them. The unit/golden tests exercise `paint_pixel_grid_
//! overlay` in isolation; this drives a REAL `RenderState` frame (content delta →
//! render at a zoom where the grid is full) and SAMPLES pixels to prove, end to
//! end, that the grid tints the content pixels (grid over content) while the
//! content still shows through between the lines.
//!
//! Skipped (logged, not failed) on a headless box with no system-default Metal
//! device, exactly like the golden / sample-pixels native tests.

#![cfg(all(target_os = "macos", feature = "metal"))]

use render_core::budget::VramBudget;
use render_core::delta::generated_layout_v2::{KIND_RECT, SECTION_BIT_FILLS};
use render_core::platform::metal::offscreen_pair;
use render_core::render::InstantClock;
use render_core::render::{RenderState, Viewport};
use render_core::testing::delta::{bulk_header, core_bytes, solid_fills, write_upsert};

const SURFACE: i32 = 1024;
/// A zoom at/above `PIXEL_GRID_FULL` (5×) so the pixel-grid overlay is fully present
/// (and, at 5×, the dot grid has crossfaded fully OUT: only content + grid paint).
const GRID_SCALE: f32 = 5.0;
const RED: u32 = 0xFF0000FF; // opaque red content: the grey grid tints it visibly

/// One RED rect big enough that at `GRID_SCALE` it covers the whole surface, so the
/// grid overlay is entirely OVER content (world 0,0,300,300 → 1500 device px @ 5×).
fn full_content_scene() -> Vec<u8> {
    let mut buf = bulk_header(1);
    write_upsert(
        &mut buf,
        &core_bytes(1, 0, KIND_RECT, 0.0, 0.0, 300.0, 300.0, SECTION_BIT_FILLS),
        &solid_fills(RED),
    );
    buf
}

#[test]
fn pixel_grid_overlay_paints_over_content() {
    let Some((ctx, screen)) = offscreen_pair(SURFACE, SURFACE) else {
        eprintln!("pixel_grid_over_content: no system-default Metal device, skipping");
        return;
    };
    let viewport = Viewport {
        scale: GRID_SCALE,
        dpr: 1.0,
        surface_w: SURFACE as f32,
        surface_h: SURFACE as f32,
        ..Viewport::default()
    };
    let mut state = RenderState::with_budget(ctx, screen, viewport, VramBudget::desktop());
    render_core::testing::configure_test_background(&mut state);
    state.apply_deltas(&full_content_scene());
    state.set_viewport(0.0, 0.0, GRID_SCALE, SURFACE as f32, SURFACE as f32, 1.0);
    state.render(1000.0, &InstantClock::new()); // generous budget → Full frame

    // Read a horizontal strip well inside the RED content. At 5× the vertical grid
    // lines land every 5 device px, so a 40px strip crosses several of them: line
    // pixels are the grey grid tinting the red (raising G/B), between-line pixels
    // stay near-pure red. If the grid painted UNDER content it'd be occluded and the
    // strip would be uniform red; if it OVER-painted opaquely, none would be red.
    let strip = state.sample_pixels(480, 512, 40, 1);
    assert_eq!(strip.len(), 40 * 4, "40×1 read returns 160 RGBA bytes");

    let mut max_g = 0u8;
    let mut min_g = 255u8;
    let mut min_r = 255u8;
    for px in strip.chunks_exact(4) {
        min_r = min_r.min(px[0]);
        max_g = max_g.max(px[1]);
        min_g = min_g.min(px[1]);
    }

    // Content shows through everywhere (every pixel is still red-dominant).
    assert!(
        min_r > 180,
        "content should stay red under the grid, min R = {min_r}"
    );
    // A grid line tinted at least one pixel grey (green channel lifted well off 0)...
    assert!(
        max_g > 20,
        "no grid line found over the content (max G = {max_g})"
    );
    // ...while between the lines the red content is essentially untinted.
    assert!(
        min_g < 15,
        "content never shows through between grid lines (min G = {min_g})"
    );
}
