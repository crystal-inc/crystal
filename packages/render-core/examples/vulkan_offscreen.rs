//! Run with the system Vulkan loader by default. A trusted absolute path to
//! a diagnostic ICD can be supplied manually for a software-only VM.

#[cfg(any(target_os = "windows", target_os = "linux"))]
mod vulkan_probe;

#[cfg(any(target_os = "windows", target_os = "linux"))]
fn main() -> Result<(), String> {
    use render_core::{native_api::RenderHost, platform::vulkan};
    let loader = std::env::args_os().nth(1).map(std::path::PathBuf::from);
    if loader.as_ref().is_some_and(|p| !p.is_absolute()) {
        return Err("an explicit Vulkan library must be an absolute path".into());
    }
    let config = vulkan_probe::host_config();
    let (width, height) = (
        config.viewport.surface_w as i32,
        config.viewport.surface_h as i32,
    );
    let host = RenderHost::spawn(
        move || {
            // SAFETY: this diagnostic accepts only a user-provided, trusted local
            // driver. The production shell always selects the system loader.
            match unsafe { vulkan::build_offscreen_for_probe(width, height, loader.as_deref()) } {
                Ok((target, adapter)) => {
                    println!("adapter={adapter:?}");
                    Some(target)
                }
                Err(error) => {
                    eprintln!("{error}");
                    None
                }
            }
        },
        config,
    )
    .map_err(|e| format!("Vulkan startup: {e:?}"))?;
    let result = vulkan_probe::render_scene(&host);
    host.shutdown();
    result
}

#[cfg(not(any(target_os = "windows", target_os = "linux")))]
fn main() {
    eprintln!("Vulkan diagnostics require Windows or Linux");
}
