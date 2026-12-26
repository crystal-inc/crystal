use sha2::{Digest, Sha256};
use std::env;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

const VERSION: &str = "render-core-compiled-build-id-v1";
const CONSUMER_LOCK_LABEL: &str = "consumer-lock:apps/native/src-tauri/Cargo.lock";
const STANDALONE_MARKER: &str = "consumer-lock:unavailable-standalone-nonmetal";
const INTER_FONT_PATH: &str = "src/text/text_fonts/Inter-Regular.ttf";
const MISSING_CONSUMER_LOCK: &str =
    "render-core build identity: active native consumer lock is unavailable";

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ManifestEntry {
    label: String,
    bytes: Vec<u8>,
}

impl ManifestEntry {
    pub fn new(label: impl Into<String>, bytes: impl AsRef<[u8]>) -> Self {
        Self {
            label: label.into(),
            bytes: bytes.as_ref().to_vec(),
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct NativeEnvironment {
    values: Vec<(String, String)>,
}

impl NativeEnvironment {
    pub fn fixture() -> Self {
        Self {
            values: vec![
                ("rustc".into(), "rustc fixture".into()),
                ("cargo".into(), "cargo fixture".into()),
                ("target".into(), "aarch64-apple-darwin".into()),
                ("profile".into(), "debug".into()),
                ("opt-level".into(), "0".into()),
                ("debug".into(), "true".into()),
                ("features".into(), "metal".into()),
                ("target-features".into(), "".into()),
                ("encoded-rustflags".into(), "".into()),
            ],
        }
    }

    fn current() -> Result<Self, String> {
        let command_output = |program: &str, argument: &str| -> Result<String, String> {
            let output = Command::new(program)
                .arg(argument)
                .output()
                .map_err(|_| format!("render-core build identity: {program} is unavailable"))?;
            if !output.status.success() {
                return Err(format!(
                    "render-core build identity: {program} version command failed"
                ));
            }
            String::from_utf8(output.stdout)
                .map(|value| value.trim().to_owned())
                .map_err(|_| {
                    format!("render-core build identity: invalid {program} version output")
                })
        };
        let mut features = env::vars()
            .filter_map(|(key, value)| {
                key.strip_prefix("CARGO_FEATURE_")
                    .filter(|_| value == "1")
                    .map(|feature| feature.to_ascii_lowercase().replace('_', "-"))
            })
            .collect::<Vec<_>>();
        features.sort();
        Ok(Self {
            values: vec![
                ("rustc".into(), command_output("rustc", "-vV")?),
                ("cargo".into(), command_output("cargo", "-V")?),
                ("target".into(), required_env("TARGET")?),
                ("profile".into(), required_env("PROFILE")?),
                ("opt-level".into(), required_env("OPT_LEVEL")?),
                ("debug".into(), required_env("DEBUG")?),
                ("features".into(), features.join(",")),
                (
                    "target-features".into(),
                    env::var("CARGO_CFG_TARGET_FEATURE").unwrap_or_default(),
                ),
                (
                    "encoded-rustflags".into(),
                    env::var("CARGO_ENCODED_RUSTFLAGS").unwrap_or_default(),
                ),
            ],
        })
    }
}

fn required_env(name: &str) -> Result<String, String> {
    env::var(name).map_err(|_| format!("render-core build identity: missing {name}"))
}

pub fn hash_manifest(entries: &[ManifestEntry], environment: &[(&str, &str)]) -> String {
    let mut entries = entries.to_vec();
    entries.sort_by(|left, right| left.label.cmp(&right.label));
    let mut environment = environment.to_vec();
    environment.sort_by(|left, right| left.0.cmp(right.0));
    let mut hasher = Sha256::new();
    hash_part(&mut hasher, "version", VERSION.as_bytes());
    for (label, value) in environment {
        hash_part(&mut hasher, &format!("env:{label}"), value.as_bytes());
    }
    for entry in entries {
        hash_part(&mut hasher, &entry.label, &entry.bytes);
    }
    hex::encode(hasher.finalize())
}

fn hash_part(hasher: &mut Sha256, label: &str, bytes: &[u8]) {
    hasher.update((label.len() as u64).to_le_bytes());
    hasher.update(label.as_bytes());
    hasher.update((bytes.len() as u64).to_le_bytes());
    hasher.update(bytes);
}

fn visit_rust_sources(
    root: &Path,
    directory: &Path,
    output: &mut Vec<PathBuf>,
) -> Result<(), String> {
    let mut entries = fs::read_dir(directory)
        .map_err(|error| {
            format!(
                "render-core build identity: cannot read {}: {error}",
                directory.display()
            )
        })?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|error| {
            format!("render-core build identity: cannot enumerate sources: {error}")
        })?;
    entries.sort_by_key(|entry| entry.path());
    for entry in entries {
        let path = entry.path();
        if path.is_dir() {
            visit_rust_sources(root, &path, output)?;
        } else if path.extension().and_then(|value| value.to_str()) == Some("rs") {
            output.push(
                path.strip_prefix(root)
                    .map_err(|_| "render-core build identity: invalid source path")?
                    .to_path_buf(),
            );
        }
    }
    Ok(())
}

fn compiled_source_paths(manifest_dir: &Path) -> Result<Vec<PathBuf>, String> {
    let mut paths = Vec::new();
    visit_rust_sources(manifest_dir, &manifest_dir.join("src"), &mut paths)?;
    paths.push(PathBuf::from(INTER_FONT_PATH));
    paths.sort();
    Ok(paths)
}

fn source_entries(manifest_dir: &Path) -> Result<Vec<ManifestEntry>, String> {
    let mut paths = vec![
        PathBuf::from("Cargo.toml"),
        PathBuf::from("Cargo.lock"),
        PathBuf::from("build.rs"),
    ];
    paths.extend(compiled_source_paths(manifest_dir)?);
    paths.sort();
    paths
        .into_iter()
        .map(|relative| {
            let bytes = fs::read(manifest_dir.join(&relative)).map_err(|error| {
                format!(
                    "render-core build identity: cannot read {}: {error}",
                    relative.display()
                )
            })?;
            Ok(ManifestEntry::new(
                format!(
                    "render-core:{}",
                    relative.to_string_lossy().replace('\\', "/")
                ),
                bytes,
            ))
        })
        .collect()
}

fn repository_root(manifest_dir: &Path) -> Result<&Path, String> {
    manifest_dir
        .parent()
        .and_then(Path::parent)
        .ok_or_else(|| "render-core build identity: invalid manifest location".to_owned())
}

pub fn native_manifest_id(
    manifest_dir: &Path,
    metal_enabled: bool,
    environment: &NativeEnvironment,
) -> Result<String, String> {
    let mut entries = source_entries(manifest_dir)?;
    let consumer_lock = repository_root(manifest_dir)?.join("apps/native/src-tauri/Cargo.lock");
    match fs::read(consumer_lock) {
        Ok(bytes) => entries.push(ManifestEntry::new(CONSUMER_LOCK_LABEL, bytes)),
        Err(_) if metal_enabled => return Err(MISSING_CONSUMER_LOCK.to_owned()),
        Err(_) => entries.push(ManifestEntry::new(STANDALONE_MARKER, b"v1")),
    }
    let environment = environment
        .values
        .iter()
        .map(|(key, value)| (key.as_str(), value.as_str()))
        .collect::<Vec<_>>();
    Ok(hash_manifest(&entries, &environment))
}

fn emscripten_fallback_id(
    manifest_dir: &Path,
    environment: &NativeEnvironment,
) -> Result<String, String> {
    let entries = source_entries(manifest_dir)?;
    let environment = environment
        .values
        .iter()
        .map(|(key, value)| (key.as_str(), value.as_str()))
        .collect::<Vec<_>>();
    Ok(hash_manifest(&entries, &environment))
}

fn is_lower_hex_64(value: &str) -> bool {
    value.len() == 64
        && value
            .bytes()
            .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
}

fn emit_rerun_inputs(manifest_dir: &Path) -> Result<(), String> {
    println!("cargo:rerun-if-changed=Cargo.toml");
    println!("cargo:rerun-if-changed=Cargo.lock");
    println!("cargo:rerun-if-changed=build.rs");
    for source in compiled_source_paths(manifest_dir)? {
        println!("cargo:rerun-if-changed={}", source.display());
    }
    println!("cargo:rerun-if-changed=../../apps/native/src-tauri/Cargo.lock");
    for name in [
        "RENDER_CORE_BUILD_ID",
        "TARGET",
        "PROFILE",
        "OPT_LEVEL",
        "DEBUG",
        "CARGO_CFG_TARGET_OS",
        "CARGO_CFG_TARGET_FEATURE",
        "CARGO_ENCODED_RUSTFLAGS",
    ] {
        println!("cargo:rerun-if-env-changed={name}");
    }
    Ok(())
}

fn run() -> Result<(), String> {
    let manifest_dir = PathBuf::from(required_env("CARGO_MANIFEST_DIR")?);
    emit_rerun_inputs(&manifest_dir)?;
    let environment = NativeEnvironment::current()?;
    let target_os = required_env("CARGO_CFG_TARGET_OS")?;
    let build_id = if target_os == "emscripten" {
        match env::var("RENDER_CORE_BUILD_ID") {
            Ok(value) if is_lower_hex_64(&value) => value,
            Ok(_) => {
                return Err(
                    "render-core build identity: RENDER_CORE_BUILD_ID must be 64 lowercase hex characters on Emscripten"
                        .to_owned(),
                )
            }
            Err(_) => emscripten_fallback_id(&manifest_dir, &environment)?,
        }
    } else {
        let metal_enabled = env::var_os("CARGO_FEATURE_METAL").is_some();
        native_manifest_id(&manifest_dir, metal_enabled, &environment)?
    };
    if !is_lower_hex_64(&build_id) {
        return Err("render-core build identity: computed identity invariant failed".to_owned());
    }
    println!("cargo:rustc-env=RENDER_CORE_COMPILED_BUILD_ID={build_id}");
    Ok(())
}

fn main() {
    // One gate for every part of the preview lifetime, including eviction and
    // accounting. Mobile, browser and backend-free builds do not retain tiles.
    println!("cargo:rustc-check-cfg=cfg(desktop_zoom_preview)");
    let desktop_preview = match env::var("CARGO_CFG_TARGET_OS").as_deref() {
        Ok("macos") => env::var_os("CARGO_FEATURE_METAL").is_some(),
        Ok("windows" | "linux") => env::var_os("CARGO_FEATURE_VULKAN").is_some(),
        _ => false,
    };
    if desktop_preview {
        println!("cargo:rustc-cfg=desktop_zoom_preview");
    }
    if let Err(error) = run() {
        panic!("{error}");
    }
}
