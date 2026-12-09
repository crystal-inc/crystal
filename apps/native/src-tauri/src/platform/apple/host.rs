//! Spawns the render-core `RenderHost` over the injected `CAMetalLayer`.
//!
//! The builder runs `LayerTarget::build` ON the render thread because
//! `DirectContext` / `Surface` / the `FrameTarget` are `!Send` — the same recipe
//! as `packages/render-core/examples/metal_window.rs`: one device for layer,
//! Skia and present queue, a persistent device-size screen in the swapchain
//! format, and a resize that keeps `drawableSize` in lockstep with it.

use render_core::budget::VramBudget;
use render_core::native_api::{
    HostConfig, OffscreenTarget, RenderDrivePolicy, RenderHost, SpawnError,
};
use render_core::platform::metal::{LayerTarget, SendLayer};
use render_core::render::Viewport;

#[cfg(debug_assertions)]
use render_core::trace::NativeTraceRuntime;

/// The GPU budget of the main canvas: sized to the device on macOS
/// (`VramBudget::for_device`), the fixed default elsewhere. Further canvas
/// outputs keep the fixed default, so opening several never multiplies the
/// device-sized share.
pub fn main_canvas_budget() -> Option<VramBudget> {
    #[cfg(target_os = "macos")]
    {
        Some(render_core::platform::metal::device_budget())
    }
    #[cfg(not(target_os = "macos"))]
    {
        None
    }
}

/// Spawn the render thread whose builder wires a `LayerTarget` over `send_layer`.
/// `initial_drawable` is the initial drawable size in DEVICE pixels; `viewport`
/// seeds the host's camera. Returns `SpawnError` if no Metal target can be built
/// (e.g. no GPU / no GUI session).
pub fn spawn_render_host(
    send_layer: SendLayer,
    initial_drawable: (f64, f64),
    viewport: Viewport,
    budget: Option<VramBudget>,
    #[cfg(debug_assertions)] trace: Option<NativeTraceRuntime>,
) -> Result<RenderHost, SpawnError> {
    let dev_w = initial_drawable.0 as i32;
    let dev_h = initial_drawable.1 as i32;

    // Capture the WHOLE `SendLayer` so the explicit unsafe boundary, not a
    // !Send raw layer, crosses into the render-thread builder (DirectContext,
    // Surface and the target are !Send and are built there).
    let build = move || LayerTarget::build(send_layer, dev_w, dev_h);
    let config = HostConfig {
        viewport,
        budget,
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
