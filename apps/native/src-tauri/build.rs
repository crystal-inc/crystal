use std::{env, fs, path::PathBuf, process::Command};

use sha2::{Digest, Sha256};

fn validate_preview_build() {
    assert_eq!(env::var("CARGO_CFG_TARGET_OS").as_deref(), Ok("macos"));
    assert!(env::var_os("CARGO_FEATURE_DEV_ACCOUNT").is_none());
    assert!(env::var_os("CARGO_FEATURE_E2E_RUNTIME").is_none());
    // Tauri strips createUpdaterArtifacts from the embedded runtime config.
    // Check the packaging override here, before a release can be bundled.
    println!("cargo:rerun-if-env-changed=TAURI_CONFIG");
    if env::var("PROFILE").as_deref() == Ok("release") {
        let config: serde_json::Value = serde_json::from_str(
            &env::var("TAURI_CONFIG").expect("Missing Crystal Preview configuration"),
        )
        .expect("Invalid Crystal Preview configuration");
        assert!(
            config["identifier"] == "com.crystal.design.preview"
                && config.pointer("/plugins/updater") == Some(&serde_json::Value::Null)
                && config["bundle"]["createUpdaterArtifacts"] == false,
            "Preview packaging requires the isolated app ID and disabled updater"
        );
    }
    for name in [
        "CRYSTAL_RELEASE_DECISION_PUBLIC_KEY",
        "CRYSTAL_RELEASE_DECISION_PRIVATE_KEY",
        "CRYSTAL_RELEASE_BUILD_ID",
        "CRYSTAL_RELEASE_BUILD_DATE",
        "CRYSTAL_RELEASE_BUILD_NUMBER",
        "CRYSTAL_RELEASE_NIGHTLY_NUMBER",
        "TAURI_SIGNING_PRIVATE_KEY",
        "TAURI_SIGNING_PRIVATE_KEY_PATH",
        "TAURI_SIGNING_PRIVATE_KEY_PASSWORD",
    ] {
        println!("cargo:rerun-if-env-changed={name}");
        assert!(
            env::var_os(name).is_none(),
            "{name} cannot be set for Preview"
        );
    }
    println!("cargo:rerun-if-env-changed=CRYSTAL_SIGNED_UPDATES");
    if let Some(enabled) = env::var_os("CRYSTAL_SIGNED_UPDATES") {
        assert_eq!(enabled, "0", "Preview cannot enable signed app updates");
    }
    if let Some(origin) = env::var_os("CRYSTAL_LOCAL_LIBRARY_API_URL") {
        assert_eq!(
            origin, "https://api.crystal.design",
            "Preview requires the hosted API"
        );
    }
}

fn main() {
    if env::var_os("CARGO_FEATURE_RELEASE_PREVIEW").is_some() {
        validate_preview_build();
    }
    println!("cargo:rerun-if-env-changed=CRYSTAL_LOCAL_LIBRARY_API_URL");
    let library_commands = &[
        "native_auth_request",
        "native_http_open",
        "native_http_write",
        "native_http_send",
        "native_http_read",
        "native_http_cancel",
        "native_realtime_open",
        "native_realtime_receive",
        "native_realtime_send",
        "native_realtime_close",
        "local_close_arm",
        "local_close_disarm",
        "local_close_progress",
        "local_close_cancel",
        "local_close_complete",
        "local_close_abandon",
        "local_library_verify_account",
        "local_library_read_identity",
        "local_library_recovery_copies",
        "local_library_restore_copy",
        "local_library_recovery_reveal",
        "local_library_remember_identity",
        "local_library_forget_identity",
        "local_library_open",
        "local_library_close",
        "local_library_io",
        "local_library_reveal",
    ];
    watch_frontend_dist();
    let canonical_app_bundle_id = canonical_app_bundle_id();
    let plugin_host_bundle_id = format!("{canonical_app_bundle_id}.plugin-host");
    write_build_identity(&canonical_app_bundle_id, &plugin_host_bundle_id);
    #[cfg(target_os = "macos")]
    if env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        build_macos_plugin_host(&plugin_host_bundle_id);
    }
    if env::var_os("CARGO_FEATURE_E2E_RUNTIME").is_some() {
        // The live gate loads the loopback development frontend. Remote pages
        // need explicit app-command permissions as well as plugin permissions.
        // Keep the additional test grants out of normal builds; both manifests
        // share the trusted product and account-bound local-library permissions.
        println!("cargo:rerun-if-changed=permissions");
        println!("cargo:rerun-if-changed=e2e-permissions");
        tauri_build::try_build(
            tauri_build::Attributes::new().app_manifest(
                tauri_build::AppManifest::new()
                    .commands(library_commands)
                    // Read both source directories directly so shared product grants
                    // need no duplicate manifest or filesystem symlink.
                    .permissions_path_pattern("*permissions/*.toml"),
            ),
        )
        .expect("build native E2E permissions");
    } else {
        tauri_build::try_build(
            tauri_build::Attributes::new()
                .app_manifest(tauri_build::AppManifest::new().commands(library_commands)),
        )
        .expect("build native permissions")
    }
}

fn write_build_identity(canonical_app_bundle_id: &str, plugin_host_bundle_id: &str) {
    let workspace_root = manifest_dir()
        .join("../../..")
        .canonicalize()
        .expect("canonical native workspace root");
    let workspace_digest = hex::encode(Sha256::digest(
        workspace_root.as_os_str().as_encoded_bytes(),
    ));
    let plugin_host_code_signing_requirement = format!("identifier \"{plugin_host_bundle_id}\"");
    let generated = format!(
        "#[cfg(any(test, desktop))]\n\
         pub const CANONICAL_APP_BUNDLE_ID: &str = {canonical_app_bundle_id:?};\n\
         #[cfg(any(test, all(desktop, any(debug_assertions, feature = \"e2e-runtime\"))))]\n\
         pub const WORKSPACE_DIGEST: &str = {:?};\n\
         #[cfg(target_os = \"macos\")]\n\
         pub const PLUGIN_HOST_BUNDLE_ID: &str = {plugin_host_bundle_id:?};\n\
         #[cfg(target_os = \"macos\")]\n\
         pub const PLUGIN_HOST_CODE_SIGNING_REQUIREMENT: &str = {plugin_host_code_signing_requirement:?};\n",
        &workspace_digest[..12],
    );
    let output = PathBuf::from(env::var_os("OUT_DIR").expect("build output directory"))
        .join("native_build_identity.rs");
    fs::write(output, generated).expect("write native build identity");
}

fn canonical_app_bundle_id() -> String {
    let config_path = manifest_dir().join("tauri.conf.json");
    println!("cargo:rerun-if-changed={}", config_path.display());
    let config: serde_json::Value =
        serde_json::from_slice(&fs::read(&config_path).expect("read native Tauri config"))
            .expect("parse native Tauri config");
    config
        .get("identifier")
        .and_then(serde_json::Value::as_str)
        .filter(|identifier| !identifier.is_empty())
        .expect("native Tauri config requires an identifier")
        .to_owned()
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
fn build_macos_plugin_host(plugin_host_bundle_id: &str) {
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
        .arg(plugin_host_bundle_id)
        .arg("--out-dir")
        .arg(&out_dir)
        .status()
        .expect("launch macOS plugin host build");
    assert!(status.success(), "macOS plugin host build failed");

    // File-provider workspaces can attach Finder metadata to the generated XPC
    // directory. macOS codesign rejects those attributes when Tauri embeds and
    // signs the app, so normalize this exact build artifact before bundling.
    let xpc_bundle = out_dir.join("CrystalPluginHost.xpc");
    let status = Command::new("/usr/bin/xattr")
        .args(["-c", "-r"])
        .arg(&xpc_bundle)
        .status()
        .expect("sanitize generated macOS plugin host metadata");
    assert!(status.success(), "sanitize macOS plugin host failed");
}
