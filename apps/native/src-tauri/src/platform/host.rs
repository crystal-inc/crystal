//! One render host per native canvas. Only the target builder is platform-specific.
#[cfg(target_os = "linux")]
pub(crate) use super::linux::CanvasView as CanvasLayer;
#[cfg(target_os = "windows")]
pub(crate) use super::windows::CanvasView as CanvasLayer;
#[cfg(target_vendor = "apple")]
pub(crate) use render_core::platform::metal::SendLayer as CanvasLayer;
#[cfg(not(target_vendor = "apple"))]
use render_core::platform::vulkan;
#[cfg(not(target_vendor = "apple"))]
use std::sync::Arc;

use render_core::budget::VramBudget;
use render_core::native_api::{HostConfig, RenderDrivePolicy, RenderHost, SpawnError};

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

/// Keep the UI role alive until shutdown. WSI may synchronously message it.
pub fn spawn_render_host(
    send_layer: CanvasLayer,
    initial_drawable: (f64, f64),
    viewport: Viewport,
    budget: Option<VramBudget>,
    #[cfg(debug_assertions)] trace: Option<NativeTraceRuntime>,
) -> Result<RenderHost, String> {
    let dev_w = initial_drawable.0 as i32;
    let dev_h = initial_drawable.1 as i32;

    #[cfg(target_vendor = "apple")]
    let build = move || render_core::platform::metal::LayerTarget::build(send_layer, dev_w, dev_h);
    #[cfg(not(target_vendor = "apple"))]
    let reason = Arc::new(std::sync::OnceLock::new());
    #[cfg(not(target_vendor = "apple"))]
    let build = {
        let reason = reason.clone();
        move || {
            let (display, window) = send_layer.handles();
            // SAFETY: the owner retains the window until the render thread joins.
            // A probe loader, if supplied, is fixed by the developer at build time.
            #[cfg(target_os = "linux")]
            let built = unsafe {
                vulkan::build_window_with_viewport(
                    display,
                    window,
                    dev_w,
                    dev_h,
                    probe_loader(),
                    send_layer.wayland_viewport(),
                )
            };
            #[cfg(target_os = "windows")]
            let built =
                unsafe { vulkan::build_window(display, window, dev_w, dev_h, probe_loader()) };
            built.map_err(|error| reason.set(error)).ok()
        }
    };
    let config = HostConfig {
        viewport,
        budget,
        frame_budget_ms: 16.0,
        render_drive: RenderDrivePolicy::Autonomous,
    };
    #[cfg(debug_assertions)]
    let spawned = match trace {
        Some(trace) => RenderHost::spawn_with_trace(build, config, trace),
        None => RenderHost::spawn(build, config),
    };
    #[cfg(not(debug_assertions))]
    let spawned = RenderHost::spawn(build, config);
    spawned.map_err(|error| {
        #[cfg(not(target_vendor = "apple"))]
        if let Some(message) = reason.get() {
            return message.clone();
        }
        format!("native render host: {error:?}")
    })
}

// A developer can opt a Windows debug build into a trusted absolute Vulkan
// library for software diagnostics. No runtime override or release fallback.
#[cfg(not(target_vendor = "apple"))]
fn probe_loader() -> Option<&'static std::path::Path> {
    #[cfg(all(debug_assertions, target_os = "windows"))]
    {
        option_env!("CRYSTAL_VULKAN_PROBE_LIBRARY").map(std::path::Path::new)
    }
    #[cfg(not(all(debug_assertions, target_os = "windows")))]
    {
        None
    }
}

/// Spawn a detached 1×1 offscreen host in explicit-drive mode.
pub fn spawn_offscreen_render_host() -> Result<RenderHost, SpawnError> {
    let viewport = Viewport {
        scale: 1.0,
        dpr: 1.0,
        surface_w: 1.0,
        surface_h: 1.0,
        ..Viewport::default()
    };
    RenderHost::spawn(
        #[cfg(target_vendor = "apple")]
        || render_core::native_api::OffscreenTarget::build_metal(1, 1),
        #[cfg(not(target_vendor = "apple"))]
        || {
            // SAFETY: same build-time trust boundary as the visible host.
            unsafe { vulkan::build_offscreen_for_probe(1, 1, probe_loader()) }
                .ok()
                .map(|(target, _)| target)
        },
        HostConfig {
            viewport,
            budget: None,
            frame_budget_ms: 16.0,
            render_drive: RenderDrivePolicy::Explicit,
        },
    )
}
