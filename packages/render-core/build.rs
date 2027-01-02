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

fn visit_renderer_sources(
    root: &Path,
    directory: &Path,
    blood: bool,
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
            if !blood && path == root.join("src/blood") {
                continue;
            }
            visit_renderer_sources(root, &path, blood, output)?;
        } else if path
            .extension()
            .is_some_and(|ext| ext == "rs" || (blood && ext == "blood"))
        {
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
    visit_renderer_sources(
        manifest_dir,
        &manifest_dir.join("src"),
        env::var_os("CARGO_FEATURE_BLOOD").is_some(),
        &mut paths,
    )?;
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

// Build the optional desktop experiment in the same Blood package so that
// renderer and editor share a single runtime. No editor code enters A or B.
fn editor_sources(manifest: &Path, out: &Path) -> Result<PathBuf, String> {
    let editor = manifest.join("examples/native_editor");
    println!("cargo:rerun-if-changed=examples/native_editor/native_contract.h");
    for name in ["window", "chrome"] {
        println!("cargo:rerun-if-changed=examples/native_editor/{name}.m");
        let object = out.join(format!("{name}.o"));
        let status = Command::new("xcrun")
            .current_dir(&editor)
            .args([
                "clang",
                "-fobjc-arc",
                "-fblocks",
                "-O2",
                "-Wall",
                "-Werror",
                "-c",
            ])
            .arg(format!("{name}.m"))
            .arg("-o")
            .arg(&object)
            .status()
            .map_err(|e| format!("compile {name}.m: {e}"))?;
        if !status.success() {
            return Err(format!("compile {name}.m failed with {status}"));
        }
    }
    let archive = Command::new("xcrun")
        .current_dir(out)
        .args(["ar", "rcs", "libcrystal_editor.a", "window.o", "chrome.o"])
        .status()
        .map_err(|e| format!("archive native editor: {e}"))?;
    if !archive.success() {
        return Err(format!("archive native editor failed with {archive}"));
    }
    let staged = out.join("native-editor-blood");
    let prepare = || -> std::io::Result<()> {
        if staged.exists() {
            fs::remove_dir_all(&staged)?;
        }
        fs::create_dir(&staged)?;
        println!("cargo:rerun-if-changed=examples/native_editor/blood");
        for dir in [manifest.join("src/blood"), editor.join("blood")] {
            for entry in fs::read_dir(dir)? {
                let path = entry?.path();
                if path.extension().is_some_and(|ext| ext == "blood") {
                    fs::copy(&path, staged.join(path.file_name().unwrap()))?;
                }
            }
        }
        Ok(())
    };
    prepare().map_err(|e| format!("stage native editor sources: {e}"))?;
    Ok(staged)
}

fn build_blood(manifest: &Path) -> Result<(), String> {
    if required_env("TARGET")? != "aarch64-apple-darwin" {
        return Err("the Blood renderer requires an Apple Silicon Mac".into());
    }
    let out = PathBuf::from(required_env("OUT_DIR")?);
    let compiler = env::var_os("BLOOD").unwrap_or_else(|| "blood".into());
    println!("cargo:rerun-if-env-changed=BLOOD");
    println!("cargo:rerun-if-changed=src/blood");
    let version = Command::new(&compiler)
        .arg("--version")
        .output()
        .map_err(|error| format!("set BLOOD to the absolute path of Blood 0.0.30: {error}"))?;
    if !version.status.success() || !version.stdout.starts_with(b"blood 0.0.30 ") {
        return Err("the renderer requires Blood 0.0.30".into());
    }
    let source = if env::var_os("CARGO_FEATURE_NATIVE_EDITOR").is_some() {
        editor_sources(manifest, &out)?
    } else {
        manifest.join("src/blood")
    };
    let status = Command::new(compiler)
        .current_dir(source)
        .args([
            "build",
            "crystal",
            "--emit",
            "staticlib",
            "--release",
            "--offline",
        ])
        .arg("--emit-header")
        .arg(out.join("crystal.h"))
        .arg("-o")
        .arg(out.join("libcrystal_blood.a"))
        .status()
        .map_err(|e| format!("Blood build: {e}"))?;
    if !status.success() {
        return Err(format!("Blood build failed with {status}"));
    }
    println!("cargo:rustc-link-search=native={}", out.display());
    println!("cargo:rustc-link-lib=static=crystal_blood");
    Ok(())
}

fn run() -> Result<(), String> {
    let manifest_dir = PathBuf::from(required_env("CARGO_MANIFEST_DIR")?);
    emit_rerun_inputs(&manifest_dir)?;
    if env::var_os("CARGO_FEATURE_BLOOD").is_some() {
        build_blood(&manifest_dir)?;
    }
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
