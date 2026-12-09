//! Pixel-grid OVER-content z-order integration test.
//!
//! The PR's headline: at high zoom the fine 1px pixel grid is a screen-wide OVERLAY
//! drawn AFTER the content tile blit (before chrome), so it reads on TOP of
//! elements — not behind them. The unit/golden tests exercise `paint_pixel_grid_
//! overlay` in isolation; this drives a REAL `RenderState` frame (content delta →
//! render at a zoom where the grid is full) and SAMPLES pixels to prove, end to
//! end, that the grid tints the content pixels (grid over content) while the
//! content still shows through between the lines.
//!
//! Skipped (logged, not failed) on a headless box with no system-default Metal
//! device, exactly like the golden / sample-pixels native tests.

#![cfg(all(target_os = "macos", feature = "metal"))]

use std::time::Instant;

use objc2::rc::Retained;
use objc2_metal::{MTLCreateSystemDefaultDevice, MTLDevice};

use skia_safe::{
    gpu::{self, mtl, Budgeted, SurfaceOrigin},
    AlphaType, ColorType, ImageInfo,
};

use render_core::budget::VramBudget;
use render_core::delta::generated_layout_v2::{
    BLEND_NORMAL, CORE_FLAG_VISIBLE, DELTA_MAGIC_BYTES, DELTA_V2_VERSION, HEADER_FLAG_BULK,
    KIND_RECT, OFFSET_BLENDMODE, OFFSET_FLAGS, OFFSET_H, OFFSET_ID, OFFSET_KIND, OFFSET_OPACITY,
    OFFSET_PARENT, OFFSET_SECTIONMASK, OFFSET_W, OFFSET_X, OFFSET_Y, OP_UPSERT, PAINT_SOLID,
    SECTION_BIT_FILLS, UPSERT_CORE_SIZE,
};
use render_core::render::{Clock, RenderState, Viewport};

const SURFACE: i32 = 1024;
/// A zoom at/above `PIXEL_GRID_FULL` (5×) so the pixel-grid overlay is fully present
/// (and, at 5×, the dot grid has crossfaded fully OUT — only content + grid paint).
const GRID_SCALE: f32 = 5.0;
const RED: u32 = 0xFF0000FF; // opaque red content — the grey grid tints it visibly

struct InstantClock {
    start: Instant,
}
impl Clock for InstantClock {
    fn now_ms(&self) -> f64 {
        self.start.elapsed().as_secs_f64() * 1000.0
    }
}

#[allow(clippy::too_many_arguments)]
fn core_bytes(
    id: u32,
    parent: u32,
    kind: u8,
    x: f32,
    y: f32,
    w: f32,
    h: f32,
    mask: u16,
) -> Vec<u8> {
    let mut core = vec![0u8; UPSERT_CORE_SIZE];
    core[OFFSET_ID..OFFSET_ID + 4].copy_from_slice(&id.to_le_bytes());
    core[OFFSET_PARENT..OFFSET_PARENT + 4].copy_from_slice(&parent.to_le_bytes());
    core[OFFSET_KIND] = kind;
    core[OFFSET_FLAGS] = CORE_FLAG_VISIBLE;
    core[OFFSET_BLENDMODE] = BLEND_NORMAL;
    core[OFFSET_X..OFFSET_X + 4].copy_from_slice(&x.to_le_bytes());
    core[OFFSET_Y..OFFSET_Y + 4].copy_from_slice(&y.to_le_bytes());
    core[OFFSET_W..OFFSET_W + 4].copy_from_slice(&w.to_le_bytes());
    core[OFFSET_H..OFFSET_H + 4].copy_from_slice(&h.to_le_bytes());
    core[OFFSET_OPACITY..OFFSET_OPACITY + 4].copy_from_slice(&1.0f32.to_le_bytes());
    core[OFFSET_SECTIONMASK..OFFSET_SECTIONMASK + 2].copy_from_slice(&mask.to_le_bytes());
    core
}

fn fills_section(rgba: u32) -> Vec<u8> {
    let mut b = Vec::new();
    b.extend_from_slice(&1u16.to_le_bytes()); // count
    b.push(1); // visible
    b.push(BLEND_NORMAL);
    b.extend_from_slice(&[0u8; 2]); // pad
    b.extend_from_slice(&1.0f32.to_le_bytes()); // opacity
    b.push(PAINT_SOLID);
    b.extend_from_slice(&rgba.to_le_bytes());
    b
}

fn write_upsert(buf: &mut Vec<u8>, core: &[u8], sections: &[u8]) {
    buf.push(OP_UPSERT);
    buf.extend_from_slice(&[0u8; 3]); // pad
    buf.extend_from_slice(&((UPSERT_CORE_SIZE + sections.len()) as u32).to_le_bytes());
    buf.extend_from_slice(core);
    buf.extend_from_slice(sections);
}

fn bulk_header(count: u32) -> Vec<u8> {
    let mut buf = Vec::new();
    buf.extend_from_slice(&DELTA_MAGIC_BYTES);
    buf.extend_from_slice(&DELTA_V2_VERSION.to_le_bytes());
    buf.extend_from_slice(&count.to_le_bytes());
    buf.extend_from_slice(&HEADER_FLAG_BULK.to_le_bytes());
    buf
}

/// One RED rect big enough that at `GRID_SCALE` it covers the whole surface, so the
/// grid overlay is entirely OVER content (world 0,0,300,300 → 1500 device px @ 5×).
fn full_content_scene() -> Vec<u8> {
    let mut buf = bulk_header(1);
    write_upsert(
        &mut buf,
        &core_bytes(1, 0, KIND_RECT, 0.0, 0.0, 300.0, 300.0, SECTION_BIT_FILLS),
        &fills_section(RED),
    );
    buf
}

fn make_metal() -> Option<(gpu::DirectContext, skia_safe::Surface)> {
    let device = MTLCreateSystemDefaultDevice()?;
    let command_queue = device.newCommandQueue()?;
    let backend = unsafe {
        mtl::BackendContext::new(
            Retained::as_ptr(&device) as mtl::Handle,
            Retained::as_ptr(&command_queue) as mtl::Handle,
        )
    };
    let mut ctx = gpu::direct_contexts::make_metal(&backend, None)?;
    let image_info = ImageInfo::new(
        (SURFACE, SURFACE),
        ColorType::RGBA8888,
        AlphaType::Premul,
        None,
    );
    let surface = gpu::surfaces::render_target(
        &mut ctx,
        Budgeted::Yes,
        &image_info,
        None,
        SurfaceOrigin::TopLeft,
        None,
        false,
        None,
    )?;
    Some((ctx, surface))
}

#[test]
fn pixel_grid_overlay_paints_over_content() {
    let Some((ctx, screen)) = make_metal() else {
        eprintln!("pixel_grid_over_content: no system-default Metal device — skipping");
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
    state.render(
        1000.0,
        &InstantClock {
            start: Instant::now(),
        },
    ); // generous budget → Full frame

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
