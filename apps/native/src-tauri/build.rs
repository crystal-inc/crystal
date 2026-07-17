use std::{env, path::PathBuf, process::Command};

fn main() {
    #[cfg(target_os = "macos")]
    build_macos_plugin_host();
    tauri_build::build()
}

#[cfg(target_os = "macos")]
fn build_macos_plugin_host() {
    let manifest_dir = PathBuf::from(env::var_os("CARGO_MANIFEST_DIR").expect("manifest dir"));
    let source_dir = manifest_dir.join("macos/plugin-host");
    for source in [
        "client.m",
        "main.m",
        "Info.plist",
        "plugin-host.entitlements",
        "build-plugin-host.sh",
    ] {
        println!(
            "cargo:rerun-if-changed={}",
            source_dir.join(source).display()
        );
    }
    println!(
        "cargo:rerun-if-changed={}",
        manifest_dir
            .join("../../../packages/plugins/plugin-runtime-native/src")
            .display()
    );

    cc::Build::new()
        .file(source_dir.join("client.m"))
        .flag("-fobjc-arc")
        .flag("-mmacosx-version-min=13.0")
        .compile("glaze_plugin_xpc_client");
    println!("cargo:rustc-link-lib=framework=Foundation");

    let status = Command::new(source_dir.join("build-plugin-host.sh"))
        .current_dir(&manifest_dir)
        .status()
        .expect("launch macOS plugin host build");
    assert!(status.success(), "macOS plugin host build failed");
}
