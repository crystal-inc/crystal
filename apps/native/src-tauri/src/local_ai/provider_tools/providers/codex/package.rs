//! Preserve the official package layout and qualify the entire runtime payload.
use crate::local_ai::provider_tools::{catalog::Artifact, storage};
use flate2::read::GzDecoder;
use serde::{Deserialize, Serialize};
use std::{
    collections::BTreeMap,
    fs,
    io::Read,
    os::unix::fs::{MetadataExt, PermissionsExt},
    path::{Component, Path, PathBuf},
};

const INVENTORY: &str = ".managed-package.json";
const LIMIT: u64 = 1024 * 1024;
const MAX_ENTRIES: usize = 2048;
// Runtime entrypoints used by the provider integration.
const REQUIRED: [&str; 3] = ["bin/codex", "bin/codex-code-mode-host", "codex-path/rg"];
fn invalid() -> String {
    "PROVIDER_INTEGRITY_FAILED".into()
}

#[derive(Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
struct Entry {
    bytes: u64,
    digest: Option<String>,
    executable: bool,
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Inventory {
    artifact: String,
    entries: BTreeMap<String, Entry>,
}

fn safe_path(path: &Path) -> bool {
    let Some(text) = path.to_str() else {
        return false;
    };
    !text.is_empty()
        && text.len() <= 1024
        && path
            .components()
            .all(|part| matches!(part, Component::Normal(_)))
        && matches!(path.components().next(), Some(Component::Normal(root))
            if root == "bin" || root == "codex-path" || root == "codex-resources" || path == Path::new("codex-package.json"))
}

pub(crate) fn stage(
    archive: &Path,
    staging: &Path,
    artifact: &Artifact,
    mut write: impl FnMut(&mut fs::File, &[u8]) -> Result<(), String>,
) -> Result<PathBuf, String> {
    let mut archive = tar::Archive::new(GzDecoder::new(
        fs::File::open(archive).map_err(storage::io_error)?,
    ));
    let mut paths = std::collections::HashSet::new();
    let mut total = 0u64;
    for entry in archive.entries().map_err(|_| "PROVIDER_UNSAFE_ARCHIVE")? {
        let mut entry = entry.map_err(|_| "PROVIDER_UNSAFE_ARCHIVE")?;
        let path = entry
            .path()
            .map_err(|_| "PROVIDER_UNSAFE_ARCHIVE")?
            .into_owned();
        let kind = entry.header().entry_type();
        if !safe_path(&path)
            || !paths.insert(path.clone())
            || paths.len() > MAX_ENTRIES
            || !(kind.is_file() || kind.is_dir())
        {
            return Err("PROVIDER_UNSAFE_ARCHIVE".into());
        }
        total = total
            .checked_add(entry.size())
            .ok_or("PROVIDER_UNSAFE_ARCHIVE")?;
        if total > artifact.installation_budget() {
            return Err("PROVIDER_UNSAFE_ARCHIVE".into());
        }
        let destination = staging.join(&path);
        if kind.is_dir() {
            storage::private_directory(&destination)?;
            continue;
        }
        storage::private_directory(destination.parent().ok_or("PROVIDER_UNSAFE_ARCHIVE")?)?;
        let mut output = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&destination)
            .map_err(storage::io_error)?;
        let mut buffer = [0; 64 * 1024];
        loop {
            let count = entry
                .read(&mut buffer)
                .map_err(|_| "PROVIDER_UNSAFE_ARCHIVE")?;
            if count == 0 {
                break;
            }
            write(&mut output, &buffer[..count])?;
        }
        output.sync_all().map_err(storage::io_error)?;
        let executable = entry
            .header()
            .mode()
            .map_err(|_| "PROVIDER_UNSAFE_ARCHIVE")?
            & 0o111
            != 0;
        fs::set_permissions(
            &destination,
            fs::Permissions::from_mode(if executable { 0o755 } else { 0o644 }),
        )
        .map_err(storage::io_error)?;
    }
    check_metadata(staging, artifact)?;
    let inventory = Inventory {
        artifact: artifact.download_sha256.clone(),
        entries: collect(staging, artifact)?,
    };
    let bytes = serde_json::to_vec(&inventory).map_err(|_| invalid())?;
    if bytes.len() as u64 > LIMIT {
        return Err(invalid());
    }
    let mut file = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(staging.join(INVENTORY))
        .map_err(storage::io_error)?;
    // Metadata is part of the same staging reservation as the package files.
    write(&mut file, &bytes)?;
    file.sync_all().map_err(storage::io_error)?;
    Ok(staging.join(artifact.executable_relative_path()))
}

fn read_json<T: serde::de::DeserializeOwned>(path: &Path) -> Result<T, String> {
    let metadata = fs::symlink_metadata(path).map_err(|_| invalid())?;
    if !metadata.is_file() || metadata.nlink() != 1 || metadata.len() > LIMIT {
        return Err(invalid());
    }
    let mut bytes = Vec::new();
    fs::File::open(path)
        .map_err(storage::io_error)?
        .take(LIMIT + 1)
        .read_to_end(&mut bytes)
        .map_err(storage::io_error)?;
    serde_json::from_slice(&bytes).map_err(|_| invalid())
}
fn check_metadata(root: &Path, artifact: &Artifact) -> Result<(), String> {
    let metadata: serde_json::Value = read_json(&root.join("codex-package.json"))?;
    for (key, expected) in [
        ("layoutVersion", serde_json::json!(1)),
        ("version", serde_json::json!(artifact.version)),
        (
            "target",
            serde_json::json!(format!("{}-apple-darwin", artifact.architecture)),
        ),
        ("variant", serde_json::json!("codex")),
        ("entrypoint", serde_json::json!("bin/codex")),
        ("resourcesDir", serde_json::json!("codex-resources")),
        ("pathDir", serde_json::json!("codex-path")),
    ] {
        if metadata.get(key) != Some(&expected) {
            return Err(invalid());
        }
    }
    for path in REQUIRED {
        let metadata = fs::symlink_metadata(root.join(path)).map_err(|_| invalid())?;
        if !metadata.is_file() || metadata.len() == 0 || metadata.permissions().mode() & 0o111 == 0
        {
            return Err(invalid());
        }
    }
    Ok(())
}

fn collect(root: &Path, artifact: &Artifact) -> Result<BTreeMap<String, Entry>, String> {
    let mut entries = BTreeMap::new();
    let mut pending = vec![PathBuf::new()];
    let mut bytes = 0u64;
    while let Some(directory) = pending.pop() {
        for entry in fs::read_dir(root.join(&directory)).map_err(storage::io_error)? {
            let entry = entry.map_err(storage::io_error)?;
            let path = directory.join(entry.file_name());
            if path == Path::new(INVENTORY) || path == Path::new(".managed-artifact.json") {
                continue;
            }
            if !safe_path(&path) {
                return Err(invalid());
            }
            let metadata = fs::symlink_metadata(entry.path()).map_err(storage::io_error)?;
            let value = if metadata.is_dir() && !metadata.file_type().is_symlink() {
                pending.push(path.clone());
                Entry {
                    bytes: 0,
                    digest: None,
                    executable: false,
                }
            } else if metadata.is_file() && metadata.nlink() == 1 {
                bytes = bytes.checked_add(metadata.len()).ok_or_else(invalid)?;
                Entry {
                    bytes: metadata.len(),
                    digest: Some(storage::file_digest(&entry.path())?),
                    executable: metadata.permissions().mode() & 0o111 != 0,
                }
            } else {
                return Err(invalid());
            };
            if bytes > artifact.installation_budget() || entries.len() >= MAX_ENTRIES {
                return Err(invalid());
            }
            entries.insert(path.to_str().ok_or_else(invalid)?.to_owned(), value);
        }
    }
    Ok(entries)
}
pub(crate) fn validate(executable: &Path, artifact: &Artifact) -> Result<(), String> {
    let root = executable
        .parent()
        .and_then(Path::parent)
        .ok_or_else(invalid)?;
    validate_directory(root, artifact)
}
pub(crate) fn validate_directory(root: &Path, artifact: &Artifact) -> Result<(), String> {
    let inventory: Inventory = read_json(&root.join(INVENTORY))?;
    if inventory.artifact != artifact.download_sha256 || inventory.entries.len() > MAX_ENTRIES {
        return Err(invalid());
    }
    if inventory.entries != collect(root, artifact)? {
        return Err(invalid());
    }
    check_metadata(root, artifact)
}

/// OpenAI signs all executable programs and dynamic libraries in its macOS
/// package. Authenticate these independently of the local integrity inventory.
pub(crate) fn signed_paths(root: &Path) -> Result<Vec<PathBuf>, String> {
    let inventory: Inventory = read_json(&root.join(INVENTORY))?;
    let mut paths = Vec::new();
    for (path, entry) in inventory.entries {
        if entry.digest.is_none() {
            continue;
        }
        let file = root.join(&path);
        let mut magic = [0; 4];
        fs::File::open(&file)
            .map_err(storage::io_error)?
            .read_exact(&mut magic)
            .ok();
        // The upstream voice runtime.json also has an executable permission bit.
        // Code-sign Mach-O payloads, plus every required program/library even
        // if its magic has been damaged; data permissions do not imply code.
        if REQUIRED.contains(&path.as_str())
            || Path::new(&path)
                .extension()
                .is_some_and(|ext| ext == "dylib")
            || matches!(
                magic,
                [0xcf, 0xfa, 0xed, 0xfe]
                    | [0xce, 0xfa, 0xed, 0xfe]
                    | [0xca, 0xfe, 0xba, 0xbe]
                    | [0xbe, 0xba, 0xfe, 0xca]
            )
        {
            paths.push(file);
        }
    }
    Ok(paths)
}
