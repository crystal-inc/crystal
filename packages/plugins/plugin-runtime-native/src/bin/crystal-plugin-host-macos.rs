//! The macOS XPC service executable — bundled as `CrystalPluginHost.xpc`.
//!
//! Thin entry point: hand off to the platform host embedding, which runs the
//! `xpc_main` loop and never returns. All logic lives in the crate so a second
//! desktop app reuses it by building this same bin.

fn main() -> ! {
    crystal_plugin_runtime_native::platform::macos::service::run()
}
