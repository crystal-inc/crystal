//! Spawns the render-core `RenderHost` over the injected `CAMetalLayer`.
//!
//! Mirrors `packages/render-core/examples/metal_window.rs` (the reference native
//! driver): the builder closure runs ON the render thread because
//! `DirectContext` / `Surface` / the `FrameTarget` are `!Send`. It unifies the
//! layer's device with Skia's, creates a device-size offscreen placeholder screen
//! (the first `begin_frame` swaps a real drawable in over it), and wires a resize
//! closure that applies explicit `setDrawableSize` updates on the render thread.
//! Main-thread bounds/autoresizing can still re-derive layer geometry; the target
//! detects that transient mismatch and skips presenting until surface sizes agree.

use objc2::rc::Retained;
use objc2::runtime::ProtocolObject;
use objc2_core_foundation::CGSize;
use objc2_metal::MTLCommandQueue;
use objc2_quartz_core::CAMetalLayer;

use render_core::native_api::{
    BuiltTarget, HostConfig, OffscreenTarget, RenderDrivePolicy, RenderHost, ResizeFn, SpawnError,
};
use render_core::platform::metal::{make_context, offscreen_surface, LayerTarget, SendLayer};
use render_core::render::Viewport;
#[cfg(debug_assertions)]
use render_core::trace::NativeTraceRuntime;

/// Spawn the render thread whose builder wires a `LayerTarget` over `send_layer`.
/// `initial_drawable` is the initial drawable size in DEVICE pixels; `viewport`
/// seeds the host's camera. Returns `SpawnError` if no Metal target can be built
/// (e.g. no GPU / no GUI session).
pub fn spawn_render_host(
    send_layer: SendLayer,
    initial_drawable: (f64, f64),
    viewport: Viewport,
    #[cfg(debug_assertions)] trace: Option<NativeTraceRuntime>,
) -> Result<RenderHost, SpawnError> {
    let dev_w = initial_drawable.0 as i32;
    let dev_h = initial_drawable.1 as i32;

    let build = move || {
        // Capture the WHOLE `SendLayer` so the explicit unsafe boundary, not
        // a !Send raw layer, is what crosses into this render-thread builder.
        let send_layer = send_layer;
        // Build the GPU context ON the render thread (DirectContext is !Send).
        let metal = make_context()?;
        // SAFETY: the builder is executing on the render thread. The handle
        // was created as the render half of `split_layer_handles`; from here
        // it is used only for Metal device/drawable operations.
        let layer = unsafe { send_layer.into_raw_unchecked() };
        // Unify devices: the layer draws with the SAME device Skia renders
        // with (and the queue presents on).
        layer.setDevice(Some(&metal.device));
        let mut skia = metal.skia;

        // Initial screen = a device-size offscreen placeholder; the first
        // `begin_frame` swaps a real drawable in over it.
        let screen = offscreen_surface(&mut skia, dev_w, dev_h)?;

        // The `resize` closure runs ON the render thread inside
        // `resize_screen`, so it owns `setDrawableSize` — keeping the CA
        // drawable in lockstep with the rebuilt screen surface. Main-thread
        // bounds/autoresizing may independently change the layer geometry;
        // `LayerTarget::begin_frame` detects and skips a size mismatch.
        let resize_layer: Retained<CAMetalLayer> = layer.clone();
        let resize: ResizeFn = Box::new(move |ctx, w, h| {
            resize_layer.setDrawableSize(CGSize::new(w as f64, h as f64));
            offscreen_surface(ctx, w, h)
        });

        let queue: Retained<ProtocolObject<dyn MTLCommandQueue>> = metal.queue;
        // SAFETY: this retained clone stays inside the same render thread and
        // is accessed by `LayerTarget` only for drawable/device operations.
        let target_layer = unsafe { SendLayer::new_unchecked(layer) };
        let target = Box::new(LayerTarget::new(target_layer, queue));

        Some(BuiltTarget {
            ctx: skia,
            screen,
            target,
            resize,
        })
    };
    let config = HostConfig {
        viewport,
        budget: None,
        frame_budget_ms: 16.0,
        render_drive: RenderDrivePolicy::Autonomous,
    };
    #[cfg(debug_assertions)]
    {
        match trace {
            Some(trace) => RenderHost::spawn_with_trace(build, config, trace),
            None => RenderHost::spawn(build, config),
        }
    }
    #[cfg(not(debug_assertions))]
    {
        RenderHost::spawn(build, config)
    }
}

/// Spawn a detached 1×1 offscreen Metal host in explicit-drive mode.
pub fn spawn_offscreen_render_host() -> Result<RenderHost, SpawnError> {
    let viewport = Viewport {
        scale: 1.0,
        dpr: 1.0,
        surface_w: 1.0,
        surface_h: 1.0,
        ..Viewport::default()
    };
    RenderHost::spawn(
        || OffscreenTarget::build_metal(1, 1),
        HostConfig {
            viewport,
            budget: None,
            frame_budget_ms: 16.0,
            render_drive: RenderDrivePolicy::Explicit,
        },
    )
}
