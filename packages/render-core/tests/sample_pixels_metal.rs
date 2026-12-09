//! Eyedropper pixel read-back integration test (phase 9b.7). Drives a real
//! `RenderState` over an offscreen Metal surface and proves `sample_pixels`:
//!
//!   (a) COLOR — a 1×1 read over a painted solid rect returns that rect's color
//!       (within GPU-rasterization rounding).
//!   (b) COORD — a multi-color scene returns the RIGHT color at the RIGHT screen
//!       coordinate (a read over a different rect returns the OTHER color).
//!   (c) Y-FLIP — the read is in TOP-LEFT screen space, not GL bottom-left. A rect
//!       painted in the TOP half of the canvas is found by a small-y read, NOT a
//!       large-y read. (Skia's `SkSurface::readPixels` always returns top-left
//!       pixels regardless of the surface origin — this asserts the contract holds
//!       end-to-end so the web Ganesh-GL path, whose framebuffer is bottom-left,
//!       reads the same screen space the native Metal top-left surface does.)
//!
//! Skipped (logged, not failed) on a headless box with no system-default Metal
//! device, exactly like the golden/reorder/eviction native tests.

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

struct InstantClock {
    start: Instant,
}
impl Clock for InstantClock {
    fn now_ms(&self) -> f64 {
        self.start.elapsed().as_secs_f64() * 1000.0
    }
}

/// The schema-generated CORE block for one node.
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

/// One opaque FILL item with a solid paint, count-prefixed.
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
        &fills_section(RED),
    );
    write_upsert(
        &mut buf,
        &core_bytes(2, 0, KIND_RECT, 40.0, 700.0, 120.0, 120.0, mask),
        &fills_section(BLUE),
    );
    buf
}

fn render_once(state: &mut RenderState) {
    state.set_viewport(0.0, 0.0, 1.0, SURFACE as f32, SURFACE as f32, 1.0);
    let clock = InstantClock {
        start: Instant::now(),
    };
    state.render(1000.0, &clock); // generous budget → a Full frame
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
fn sample_pixels_returns_color_at_coord_with_top_left_origin() {
    let Some((ctx, screen)) = make_metal() else {
        eprintln!("sample_pixels: no system-default Metal device — skipping");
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

    // (b) COORD: a 1×1 read over the BLUE rect's interior returns BLUE — the SAME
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
