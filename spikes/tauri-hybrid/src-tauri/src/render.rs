//! Off-main Skia-Metal render loop — adapted from spikes/native-hybrid (spike #0c).
//! The render thread creates its OWN MTLDevice + queue + DirectContext
//! (DirectContext is !Send); only the CAMetalLayer crosses threads.

use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Instant;

use objc2::rc::{autoreleasepool, Retained};
use objc2::runtime::ProtocolObject;
use objc2_core_foundation::CGSize;
use objc2_metal::{MTLCommandBuffer, MTLCommandQueue, MTLCreateSystemDefaultDevice, MTLDevice};
use objc2_quartz_core::{CAMetalDrawable, CAMetalLayer};
use skia_safe::{
    gpu::{self, backend_render_targets, mtl, SurfaceOrigin},
    scalar, Color, Color4f, ColorType, Paint, Point, Rect as SkRect, TileMode,
};

/// The CAMetalLayer is created on the main thread but drawable acquisition +
/// present happen off-main. Core Animation permits nextDrawable/present from a
/// background thread (each frame in its own autoreleasepool). Only the render
/// thread touches drawables after spawn; the main thread only sets frame /
/// contentsScale (internally synchronized CA property writes).
pub struct SendLayer(pub Retained<CAMetalLayer>);
unsafe impl Send for SendLayer {}

pub struct RenderShared {
    /// f32 stored as bit pattern — last pointer X inside the canvas hole (CSS px).
    pub cursor_x_bits: AtomicU32,
    /// Physical pixels (already × dpr). Render thread owns setDrawableSize.
    pub drawable_size: Mutex<(f64, f64)>,
    /// Total apply_deltas calls — drawn as a growing bar for visual IPC confirmation.
    pub delta_count: AtomicU64,
    pub stop: AtomicBool,
    pub pause: AtomicBool,
}

impl RenderShared {
    pub fn new(initial_drawable: (f64, f64)) -> Self {
        Self {
            cursor_x_bits: AtomicU32::new(0f32.to_bits()),
            drawable_size: Mutex::new(initial_drawable),
            delta_count: AtomicU64::new(0),
            stop: AtomicBool::new(false),
            pause: AtomicBool::new(false),
        }
    }
}

pub fn render_thread_main(send_layer: SendLayer, shared: Arc<RenderShared>) {
    let layer = send_layer.0;

    let device = MTLCreateSystemDefaultDevice().expect("render thread: no Metal device");
    let command_queue = device.newCommandQueue().expect("render thread: command queue");
    let backend = unsafe {
        mtl::BackendContext::new(
            Retained::as_ptr(&device) as mtl::Handle,
            Retained::as_ptr(&command_queue) as mtl::Handle,
        )
    };
    let mut skia =
        gpu::direct_contexts::make_metal(&backend, None).expect("render thread: make_metal");

    let start = Instant::now();
    let mut applied_size = *shared.drawable_size.lock().unwrap();
    layer.setDrawableSize(CGSize::new(applied_size.0, applied_size.1));

    loop {
        if shared.stop.load(Ordering::SeqCst) {
            break;
        }
        if shared.pause.load(Ordering::SeqCst) {
            std::thread::sleep(std::time::Duration::from_millis(4));
            continue;
        }

        {
            let want = *shared.drawable_size.lock().unwrap();
            if want != applied_size {
                applied_size = want;
                layer.setDrawableSize(CGSize::new(want.0, want.1));
            }
        }

        let cursor_x = f32::from_bits(shared.cursor_x_bits.load(Ordering::Relaxed));
        let delta_count = shared.delta_count.load(Ordering::Relaxed);
        let elapsed = start.elapsed().as_secs_f32();

        autoreleasepool(|_| {
            let Some(drawable) = layer.nextDrawable() else {
                return; // drawable pool exhausted this instant — skip the frame
            };
            let (dw, dh) = {
                let s = layer.drawableSize();
                (s.width as scalar, s.height as scalar)
            };

            let mut surface = {
                let texture_info = unsafe {
                    mtl::TextureInfo::new(Retained::as_ptr(&drawable.texture()) as mtl::Handle)
                };
                let backend_rt =
                    backend_render_targets::make_mtl((dw as i32, dh as i32), &texture_info);
                match gpu::surfaces::wrap_backend_render_target(
                    &mut skia,
                    &backend_rt,
                    SurfaceOrigin::TopLeft,
                    ColorType::BGRA8888,
                    None,
                    None,
                ) {
                    Some(s) => s,
                    None => return,
                }
            };

            draw_frame(surface.canvas(), dw, dh, cursor_x, elapsed, delta_count);

            skia.flush_and_submit();
            drop(surface);

            let cmd = match command_queue.commandBuffer() {
                Some(c) => c,
                None => return,
            };
            let drawable: Retained<ProtocolObject<dyn objc2_metal::MTLDrawable>> =
                (&drawable).into();
            cmd.presentDrawable(&drawable);
            cmd.commit();
        });
    }
}

/// Vertical gradient + 3 rects + a mover tracking the IPC-forwarded pointer X
/// + a thin bar whose length visualizes apply_deltas call count (IPC liveness).
fn draw_frame(
    canvas: &skia_safe::Canvas,
    w: f32,
    h: f32,
    cursor_x: f32,
    t: f32,
    delta_count: u64,
) {
    canvas.clear(Color::WHITE);

    let mut bg = Paint::default();
    bg.set_anti_alias(true);
    bg.set_shader(skia_safe::gradient_shader::linear(
        (Point::new(0.0, 0.0), Point::new(0.0, h)),
        &[Color::from_rgb(40, 60, 120), Color::from_rgb(180, 60, 90)][..],
        None,
        TileMode::Clamp,
        None,
        None,
    ));
    canvas.draw_rect(SkRect::from_xywh(0.0, 0.0, w, h), &bg);

    let colors = [
        Color4f::new(0.95, 0.85, 0.20, 1.0),
        Color4f::new(0.20, 0.80, 0.50, 1.0),
        Color4f::new(0.90, 0.30, 0.30, 1.0),
    ];
    let rect_w = w * 0.18;
    let rect_h = h * 0.25;
    let gap = w * 0.04;
    let total = rect_w * 3.0 + gap * 2.0;
    let start_x = (w - total) / 2.0;
    let y = h * 0.15;
    for (i, c) in colors.iter().enumerate() {
        let x = start_x + (rect_w + gap) * i as f32;
        let mut p = Paint::new(*c, None);
        p.set_anti_alias(true);
        canvas.draw_rect(SkRect::from_xywh(x, y, rect_w, rect_h), &p);
    }

    let mut mover = Paint::new(Color4f::new(1.0, 1.0, 1.0, 0.9), None);
    mover.set_anti_alias(true);
    let mw = 60.0_f32;
    let mh = 60.0_f32;
    let mx = (cursor_x - mw / 2.0).clamp(0.0, (w - mw).max(0.0));
    let my = h * 0.6 + (t * 2.0).sin() * h * 0.1;
    canvas.draw_rect(SkRect::from_xywh(mx, my, mw, mh), &mover);

    // IPC liveness bar: grows with delta calls, wraps at full width.
    let mut bar = Paint::new(Color4f::new(0.1, 0.9, 0.9, 0.9), None);
    bar.set_anti_alias(false);
    let bar_w = ((delta_count % 600) as f32 / 600.0) * w;
    canvas.draw_rect(SkRect::from_xywh(0.0, h - 8.0, bar_w, 8.0), &bar);
}
