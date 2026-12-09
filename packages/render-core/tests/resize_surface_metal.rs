//! SURFACE RESIZE integration test (the "canvas does not change size after a resize"
//! fix). Drives a real `RenderState` over an offscreen Metal surface and proves
//! `RenderState::resize_screen`:
//!
//!   The scene has a RED rect in the top region (40,40)-(160,160) and a BLUE rect
//!   far below at (40,700)-(160,820). On a SHORT 512-tall surface the blue rect is
//!   off-screen. After `resize_screen` grows the surface to 900 tall — reusing the
//!   SAME context + the already-cached tiles — the next render recomposites onto
//!   the new surface AND the now-visible blue region paints. So a read at y≈760:
//!     • BEFORE resize → not blue (out of the 512 surface)
//!     • AFTER resize  → blue (the surface tracks the new size, content follows)
//!   while the red rect stays put — proving caches survived the swap.
//!
//! Skipped (logged, not failed) on a headless box with no system-default Metal
//! device, exactly like the other native GPU tests.

#![cfg(all(target_os = "macos", feature = "metal"))]

use std::time::Instant;

use objc2::rc::Retained;
use objc2_metal::{MTLCreateSystemDefaultDevice, MTLDevice};

use skia_safe::{
    gpu::{self, mtl, Budgeted, SurfaceOrigin},
    AlphaType, ColorType, ImageInfo, Surface,
};

use render_core::delta::generated_layout_v2::{
    BLEND_NORMAL, CORE_FLAG_VISIBLE, DELTA_MAGIC_BYTES, DELTA_V2_VERSION, HEADER_FLAG_BULK,
    KIND_RECT, OFFSET_BLENDMODE, OFFSET_FLAGS, OFFSET_H, OFFSET_ID, OFFSET_KIND, OFFSET_OPACITY,
    OFFSET_PARENT, OFFSET_SECTIONMASK, OFFSET_W, OFFSET_X, OFFSET_Y, OP_UPSERT, PAINT_SOLID,
    SECTION_BIT_FILLS, UPSERT_CORE_SIZE,
};
use render_core::render::{Clock, RenderState, Viewport};

struct InstantClock {
    start: Instant,
}
impl Clock for InstantClock {
    fn now_ms(&self) -> f64 {
        self.start.elapsed().as_secs_f64() * 1000.0
    }
}

/// Make a Metal context + an offscreen surface of `(w, h)`. Returns the device's
/// context too so a later `resize_screen` factory can wrap a fresh target on it.
fn make_metal(w: i32, h: i32) -> Option<(gpu::DirectContext, Surface)> {
    let device = MTLCreateSystemDefaultDevice()?;
    let command_queue = device.newCommandQueue()?;
    let backend = unsafe {
        mtl::BackendContext::new(
            Retained::as_ptr(&device) as mtl::Handle,
            Retained::as_ptr(&command_queue) as mtl::Handle,
        )
    };
    let mut ctx = gpu::direct_contexts::make_metal(&backend, None)?;
    let surface = offscreen(&mut ctx, w, h)?;
    Some((ctx, surface))
}

/// A fresh offscreen RGBA8 surface of `(w, h)` over `ctx` — the native stand-in
/// for the web's GL-framebuffer re-wrap that `resize_screen` performs.
fn offscreen(ctx: &mut gpu::DirectContext, w: i32, h: i32) -> Option<Surface> {
    let info = ImageInfo::new((w, h), ColorType::RGBA8888, AlphaType::Premul, None);
    gpu::surfaces::render_target(
        ctx,
        Budgeted::Yes,
        &info,
        None,
        SurfaceOrigin::TopLeft,
        None,
        false,
        None,
    )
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

const RED: u32 = 0xFF0000FF;
const BLUE: u32 = 0x0000FFFF;

/// RED rect at (40,40)-(160,160); BLUE rect far below at (40,700)-(160,820).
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

fn render_at(state: &mut RenderState, w: i32, h: i32) {
    state.set_viewport(0.0, 0.0, 1.0, w as f32, h as f32, 1.0);
    let clock = InstantClock {
        start: Instant::now(),
    };
    state.render(1000.0, &clock); // generous budget → a Full frame
}

fn is_red(px: [u8; 4]) -> bool {
    px[0] > 200 && px[1] < 60 && px[2] < 60
}
fn is_blue(px: [u8; 4]) -> bool {
    px[2] > 200 && px[0] < 60 && px[1] < 60
}

#[test]
fn resize_screen_grows_surface_keeps_caches_and_reveals_offscreen_content() {
    let Some((ctx, screen)) = make_metal(512, 512) else {
        eprintln!("resize_surface: no system-default Metal device — skipping");
        return;
    };
    let viewport = Viewport {
        scale: 1.0,
        dpr: 1.0,
        surface_w: 512.0,
        surface_h: 512.0,
        ..Viewport::default()
    };
    let mut state = RenderState::new(ctx, screen, viewport);
    render_core::testing::configure_test_background(&mut state);
    state.apply_deltas(&two_rect_scene());

    // ── BEFORE: a 512-tall surface. The red rect paints; the blue rect at y=700 is
    // off-screen (a read at y=760 is outside the surface → not blue).
    render_at(&mut state, 512, 512);
    let red_before = state.screen_pixel(80, 80);
    let blue_before = state.screen_pixel(80, 760);
    assert!(
        is_red(red_before),
        "red rect visible before resize, got {red_before:?}"
    );
    assert!(
        !is_blue(blue_before),
        "blue rect is off the 512-tall surface before resize, got {blue_before:?}"
    );

    // The canvas grew taller (the web shell resized `canvas.height`; here we hand a
    // fresh, taller offscreen surface through the SAME factory shape). Caches (the
    // red tile) are untouched — only the screen target is swapped.
    let resized = state.resize_screen(512.0, 900.0, |ctx| offscreen(ctx, 512, 900));
    assert!(resized, "resize_screen wrapped the new surface");

    // ── AFTER: the next render recomposites onto the new surface. The red rect is
    // STILL there (cache survived the swap) AND the blue rect — now within the
    // taller viewport — paints. This is exactly what was broken: content tracks the
    // canvas size again.
    render_at(&mut state, 512, 900);
    let red_after = state.screen_pixel(80, 80);
    let blue_after = state.screen_pixel(80, 760);
    assert!(
        is_red(red_after),
        "red rect still painted after resize (caches survived), got {red_after:?}"
    );
    assert!(
        is_blue(blue_after),
        "blue rect now visible on the grown surface (content tracks size), got {blue_after:?}"
    );
    eprintln!(
        "{{\"event\":\"resize_surface\",\"red_before\":{red_before:?},\"blue_before\":{blue_before:?},\"red_after\":{red_after:?},\"blue_after\":{blue_after:?}}}"
    );
}

#[test]
fn failed_layer_resize_preserves_output_and_same_size_retry_recovers() {
    use objc2_core_foundation::CGSize;
    use objc2_quartz_core::CAMetalLayer;
    use render_core::native_api::FrameTarget;
    use render_core::platform::metal::{
        layer_screen_surface, layer_surface_resize, make_context, LayerTarget, SendLayer,
    };
    use std::cell::Cell;
    use std::rc::Rc;

    let Some(mut metal) = make_context() else {
        eprintln!("no system-default Metal device — skipping resize recovery");
        return;
    };
    // The swapchain-format screen the host renders into: presenting copies it.
    let screen = layer_screen_surface(&mut metal.skia, 64, 48).unwrap();
    let mut state = RenderState::new(
        metal.skia.clone(),
        screen,
        Viewport {
            surface_w: 64.0,
            surface_h: 48.0,
            ..Viewport::default()
        },
    );
    let layer = CAMetalLayer::new();
    layer.setDevice(Some(&metal.device));
    layer.setPixelFormat(objc2_metal::MTLPixelFormat::BGRA8Unorm);
    layer.setFramebufferOnly(false);
    layer.setDrawableSize(CGSize::new(64.0, 48.0));
    let fail = Rc::new(Cell::new(true));
    let allocation_fails = fail.clone();
    let mut resize = layer_surface_resize(
        layer.clone(),
        Box::new(move |ctx, w, h| {
            if allocation_fails.get() {
                None
            } else {
                layer_screen_surface(ctx, w, h)
            }
        }),
    );
    assert!(!state.resize_screen(80.0, 60.0, |ctx| resize(ctx, 80, 60)));
    assert_eq!(state.screen_size(), (64, 48));
    assert_eq!(
        layer.drawableSize(),
        CGSize::new(64.0, 48.0),
        "failed allocation must not publish desired dimensions"
    );

    // AppKit can change drawable dimensions independently through layer bounds.
    // The frame owner must reconcile that drift with the retained screen too.
    layer.setDrawableSize(CGSize::new(80.0, 60.0));
    // SAFETY: layer and target remain on this test thread, with render-role use.
    let mut target = LayerTarget::new(
        unsafe { SendLayer::new_unchecked(layer.clone()) },
        metal.queue,
    );
    assert!(target.begin_frame(&mut metal.skia, &mut state));
    let acquired = target.acquire_presentation(&mut metal.skia, &mut state);
    assert_eq!(
        layer.drawableSize(),
        CGSize::new(64.0, 48.0),
        "frame acquisition must restore committed size after bounds drift"
    );
    assert!(
        acquired,
        "old output must acquire a drawable after failed resize and bounds drift"
    );
    target.end_frame(&mut metal.skia);

    fail.set(false);
    assert!(
        state.resize_screen(80.0, 60.0, |ctx| resize(ctx, 80, 60)),
        "same desired size can succeed after transient failure"
    );
    assert_eq!(state.screen_size(), (80, 60));
    assert_eq!(layer.drawableSize(), CGSize::new(80.0, 60.0));
    assert!(target.begin_frame(&mut metal.skia, &mut state));
    let acquired = target.acquire_presentation(&mut metal.skia, &mut state);
    assert_eq!(state.screen_size(), (80, 60));
    assert!(
        acquired,
        "successful retry must acquire the new-size drawable"
    );
    target.end_frame(&mut metal.skia);
}
