//! Ganesh on Vulkan. Initialization and all queue access belong to the render
//! thread. Both output kinds use the same device selection and Skia callbacks.

mod device;
mod gpu_timing;
mod loader;
mod presentation;
mod retirement;
mod swapchain;

use std::path::Path;

use crate::native_api::{offscreen_surface, BuiltTarget, OffscreenTarget};
pub use device::AdapterInfo;
use device::VulkanDevice;
pub use presentation::build_window;
#[cfg(target_os = "linux")]
pub use presentation::{build_window_with_viewport, WaylandViewport};

/// Build inside the RenderHost factory. The system loader must provide a GPU.
pub fn build_offscreen(width: i32, height: i32) -> Result<BuiltTarget, String> {
    // SAFETY: No custom library is loaded.
    unsafe { build_offscreen_for_probe(width, height, None) }.map(|(target, _)| target)
}

/// Like [`build_offscreen`], also reporting the adapter used by a diagnostic
/// run. Only an explicit driver path permits a software device.
///
/// # Safety
/// If supplied, `loader` must name a trusted Vulkan library with a compatible ABI.
pub unsafe fn build_offscreen_for_probe(
    width: i32,
    height: i32,
    loader: Option<&Path>,
) -> Result<(BuiltTarget, AdapterInfo), String> {
    if width <= 0 || height <= 0 {
        return Err(format!("Invalid offscreen dimensions {width}x{height}"));
    }
    let device = unsafe { VulkanDevice::offscreen(loader) }?;
    let mut ctx = device.make_context()?;
    let screen = offscreen_surface(&mut ctx, width, height).ok_or_else(|| {
        format!(
            "Ganesh could not allocate RGBA8 {width}x{height} on {}",
            device.info
        )
    })?;
    Ok((
        BuiltTarget {
            ctx,
            screen,
            target: Box::new(OffscreenTarget),
            resize: Box::new(offscreen_surface),
        },
        device.info.clone(),
    ))
}
