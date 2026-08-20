use std::{env, path::PathBuf, process::Command};

fn main() {
    watch_frontend_dist();
    #[cfg(target_os = "macos")]
    build_macos_plugin_host();
    tauri_build::build()
}

fn manifest_dir() -> PathBuf {
    PathBuf::from(env::var_os("CARGO_MANIFEST_DIR").expect("manifest dir"))
}

/// Tauri embeds the already-built frontend into the native executable. Cargo
/// cannot otherwise see a Vite asset change because those files are outside
/// the Rust source graph, so make the configured frontend directory an exact
/// build input.
fn watch_frontend_dist() {
    let frontend_dist = manifest_dir().join("../dist");
    println!("cargo:rerun-if-changed={}", frontend_dist.display());
}

/// Build the macOS XPC plugin host from the plugin platform crate.
///
/// The host itself (service, client, bundle assets, build script) lives in
/// `packages/plugins/plugin-runtime-native`; this app only invokes its packaged
/// build with ITS bundle id and points Tauri at the produced `.xpc`
/// (`tauri.conf.json` maps `macos/plugin-host-build/CrystalPluginHost.xpc` into
/// `Contents/XPCServices/`). A second desktop app would do the same with its own id.
#[cfg(target_os = "macos")]
fn build_macos_plugin_host() {
    let manifest_dir = manifest_dir();
    let crate_dir = manifest_dir.join("../../../packages/plugins/plugin-runtime-native");
    let script = crate_dir.join("scripts/build-macos-host.sh");
    let out_dir = manifest_dir.join("macos/plugin-host-build");

    // Rebuild when the host sources, bundle assets, or the build script change.
    for path in [
        crate_dir.join("src"),
        crate_dir.join("macos"),
        crate_dir.join("scripts/build-macos-host.sh"),
    ] {
        println!("cargo:rerun-if-changed={}", path.display());
    }

    let status = Command::new("sh")
        .arg(&script)
        .arg("--bundle-id")
        .arg("com.crystal.design.plugin-host")
        .arg("--out-dir")
        .arg(&out_dir)
        .status()
        .expect("launch macOS plugin host build");
    assert!(status.success(), "macOS plugin host build failed");
}
