//! Run the same scene and evidence checks as vulkan_offscreen on Metal.
#[cfg(target_os = "macos")]
mod vulkan_probe;

#[cfg(target_os = "macos")]
fn main() -> Result<(), String> {
    use render_core::native_api::{OffscreenTarget, RenderHost};
    let config = vulkan_probe::host_config();
    let width = config.viewport.surface_w as i32;
    let height = config.viewport.surface_h as i32;
    let host = RenderHost::spawn(move || OffscreenTarget::build_metal(width, height), config)
        .map_err(|e| format!("Metal startup: {e:?}"))?;
    let result = vulkan_probe::render_scene(&host);
    host.shutdown();
    result
}

#[cfg(not(target_os = "macos"))]
fn main() {
    eprintln!("Metal diagnostics require macOS");
}
