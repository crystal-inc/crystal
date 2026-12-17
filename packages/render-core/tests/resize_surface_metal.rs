//! SURFACE RESIZE integration test (the "canvas does not change size after a resize"
//! fix). Drives a real `RenderState` over an offscreen Metal surface and proves
//! `RenderState::resize_screen`:
//!
//!   The scene has a RED rect in the top region (40,40)-(160,160) and a BLUE rect
//!   far below at (40,700)-(160,820). On a SHORT 512-tall surface the blue rect is
//!   off-screen. After `resize_screen` grows the surface to 900 tall, reusing the
//!   SAME context + the already-cached tiles, the next render recomposites onto
//!   the new surface AND the now-visible blue region paints. So a read at y≈760:
//!     • BEFORE resize → not blue (out of the 512 surface)
//!     • AFTER resize  → blue (the surface tracks the new size, content follows)
//!   while the red rect stays put, proving caches survived the swap.
//!
//! Skipped (logged, not failed) on a headless box with no system-default Metal
//! device, exactly like the other native GPU tests.

#![cfg(all(target_os = "macos", feature = "metal"))]

use render_core::delta::generated_layout_v2::{KIND_RECT, SECTION_BIT_FILLS};
use render_core::platform::metal::{offscreen_pair, offscreen_surface};
use render_core::render::InstantClock;
use render_core::render::{RenderState, Viewport};
use render_core::testing::delta::{bulk_header, core_bytes, solid_fills, write_upsert};

const RED: u32 = 0xFF0000FF;
const BLUE: u32 = 0x0000FFFF;

/// RED rect at (40,40)-(160,160); BLUE rect far below at (40,700)-(160,820).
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

fn render_at(state: &mut RenderState, w: i32, h: i32) {
    state.set_viewport(0.0, 0.0, 1.0, w as f32, h as f32, 1.0);
    let clock = InstantClock::new();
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
    let Some((ctx, screen)) = offscreen_pair(512, 512) else {
        eprintln!("resize_surface: no system-default Metal device, skipping");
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
    // red tile) are untouched: only the screen target is swapped.
    let resized = state.resize_screen(512.0, 900.0, |ctx| offscreen_surface(ctx, 512, 900));
    assert!(resized, "resize_screen wrapped the new surface");

    // ── AFTER: the next render recomposites onto the new surface. The red rect is
    // STILL there (cache survived the swap) AND the blue rect, now within the
    // taller viewport, paints. This is exactly what was broken: content tracks the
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
    use render_core::platform::metal::{
        layer_screen_surface, layer_surface_resize, make_context, LayerTarget, SendLayer,
    };
    use std::cell::Cell;
    use std::rc::Rc;

    let Some(mut metal) = make_context() else {
        eprintln!("no system-default Metal device, skipping resize recovery");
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
    let presented = present(&mut target, &mut metal.skia, &mut state);
    assert_eq!(
        layer.drawableSize(),
        CGSize::new(64.0, 48.0),
        "frame acquisition must restore committed size after bounds drift"
    );
    assert!(
        presented,
        "old output must acquire a drawable after failed resize and bounds drift"
    );

    fail.set(false);
    assert!(
        state.resize_screen(80.0, 60.0, |ctx| resize(ctx, 80, 60)),
        "same desired size can succeed after transient failure"
    );
    assert_eq!(state.screen_size(), (80, 60));
    assert_eq!(layer.drawableSize(), CGSize::new(80.0, 60.0));
    let presented = present(&mut target, &mut metal.skia, &mut state);
    assert_eq!(state.screen_size(), (80, 60));
    assert!(
        presented,
        "successful retry must acquire the new-size drawable"
    );
}

/// Run frames the way the host loop does until one reaches the display.
///
/// On macOS a `LayerTarget` hands frames to its camera presenter, which
/// allocates the snapshot texture for a screen size on its own worker thread.
/// Until that slot exists a frame reports a missed drawable, and the host
/// keeps its work armed and tries again on a later frame
/// (`native_api::loop`), so the first attempts at a new size can miss.
/// Gives up after two seconds.
fn present(
    target: &mut render_core::platform::metal::LayerTarget,
    ctx: &mut skia_safe::gpu::DirectContext,
    state: &mut RenderState,
) -> bool {
    use render_core::native_api::FrameTarget;
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(2);
    loop {
        assert!(target.begin_frame(ctx, state));
        if target.acquire_presentation(ctx, state) {
            target.end_frame(ctx);
            return true;
        }
        if std::time::Instant::now() > deadline {
            return false;
        }
        std::thread::sleep(std::time::Duration::from_millis(1));
    }
}
