//! Cleanup is restricted to receipted tool directories; no profile-wide deletion.
use super::{
    catalog::{Artifact, Provider},
    shared_store,
    storage::validate_owned_ancestors,
};
use crate::local_ai::downloads::disk::io_error;
use std::{
    collections::HashSet,
    fs,
    io::{Read, Write},
    os::unix::{ffi::OsStrExt, fs::MetadataExt},
    path::{Path, PathBuf},
};
const RECEIPT: &str = ".managed-artifact.json";
const STATE: &str = ".managed-retention.json";
const LIMIT: u64 = 64 * 1024;
#[derive(Default, serde::Serialize, serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct Retention {
    current: Vec<Artifact>,
    rollback: Vec<Artifact>,
    future: Vec<Artifact>,
}
fn read<T: serde::de::DeserializeOwned>(path: &Path) -> Result<T, String> {
    validate_owned_ancestors(path)?;
    let metadata = fs::symlink_metadata(path).map_err(io_error)?;
    if !metadata.is_file() || metadata.nlink() != 1 || metadata.len() > LIMIT {
        return Err("PROVIDER_UNSAFE_STORAGE".into());
    }
    let mut bytes = Vec::new();
    fs::File::open(path)
        .map_err(io_error)?
        .take(LIMIT + 1)
        .read_to_end(&mut bytes)
        .map_err(io_error)?;
    serde_json::from_slice(&bytes).map_err(|_| "PROVIDER_UNSAFE_STORAGE".into())
}
fn state(data: &Path) -> Result<Retention, String> {
    match fs::symlink_metadata(data.join(STATE)) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Retention::default()),
        Err(e) => Err(io_error(e)),
        Ok(_) => read(&data.join(STATE)),
    }
}
fn write<T: serde::Serialize>(path: &Path, value: &T) -> Result<(), String> {
    validate_owned_ancestors(path)?;
    if fs::symlink_metadata(path).is_ok_and(|m| !m.is_file() || m.nlink() != 1) {
        return Err("PROVIDER_UNSAFE_STORAGE".into());
    }
    let mut file = atomic_write_file::AtomicWriteFile::open(path).map_err(io_error)?;
    file.write_all(&serde_json::to_vec(value).map_err(|_| "PROVIDER_STORAGE_FAILED")?)
        .map_err(io_error)?;
    file.commit().map_err(io_error)
}
pub fn mark(directory: &Path, artifact: &Artifact) -> Result<(), String> {
    write(&directory.join(RECEIPT), artifact)
}
pub fn current(data: &Path) -> Result<Vec<Artifact>, String> {
    Ok(state(data)?.current)
}
pub fn record_current(data: &Path, artifacts: &[Artifact]) -> Result<(), String> {
    let _metadata = shared_store::metadata(data)?;
    let mut state = state(data)?;
    let mut artifacts = artifacts.to_vec();
    // Independent apps can finish their provider updates in either order.
    // Never let a stale snapshot downgrade the other provider's selection.
    for saved in &state.current {
        if let Some(candidate) = artifacts
            .iter_mut()
            .find(|a| a.provider == saved.provider && a.architecture == saved.architecture)
        {
            if saved.format == candidate.format
                && semver::Version::parse(&saved.version)
                    .ok()
                    .zip(semver::Version::parse(&candidate.version).ok())
                    .is_some_and(|(saved, candidate)| saved > candidate)
            {
                *candidate = saved.clone();
            }
        } else {
            artifacts.push(saved.clone());
        }
    }
    artifacts.sort_by_key(Artifact::identity);
    if state.current != artifacts {
        state.rollback = state.current;
        state.current = artifacts.to_vec();
    }
    state.future.retain(|a| !artifacts.contains(a));
    write(&data.join(STATE), &state)
}
pub fn record_future(data: &Path, artifacts: &[Artifact]) -> Result<(), String> {
    let _metadata = shared_store::metadata(data)?;
    let mut state = state(data)?;
    state.future = artifacts.to_vec();
    write(&data.join(STATE), &state)
}
fn slot(data: &Path, a: &Artifact) -> Option<PathBuf> {
    let safe = |s: &str| {
        !s.is_empty()
            && s != "."
            && s != ".."
            && s.bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
    };
    if !safe(&a.version) || !safe(&a.architecture) || !safe(&a.executable_name) {
        return None;
    }
    Some(super::storage::installation_directory(data, a))
}
fn cache_slot(cache: &Path, a: &Artifact) -> Option<PathBuf> {
    slot(cache, a)?;
    if a.download_sha256.len() != 64 || !a.download_sha256.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    Some(super::storage::partial_directory(cache, a))
}
fn children(path: &Path) -> Vec<PathBuf> {
    if fs::symlink_metadata(path).is_ok_and(|m| m.is_dir() && !m.file_type().is_symlink())
        && validate_owned_ancestors(path).is_ok()
    {
        fs::read_dir(path)
            .into_iter()
            .flatten()
            .filter_map(Result::ok)
            .map(|e| e.path())
            .collect()
    } else {
        Vec::new()
    }
}
/// Refuse trees with anything besides the managed executable/cache and receipt.
/// Unknown files, links and directories are retained, never traversed/deleted.
fn remove_managed(
    data: &Path,
    path: &Path,
    artifact: &Artifact,
    cache: bool,
) -> Result<(), String> {
    let Some(_unused) = shared_store::removal(data, artifact)? else {
        return Ok(());
    };
    validate_owned_ancestors(path)?;
    if !cache && artifact.format == super::catalog::Format::CodexPackage {
        if super::providers::codex::package::validate_directory(path, artifact).is_ok() {
            fs::remove_dir_all(path).map_err(io_error)?;
        }
        return Ok(());
    }
    let files = fs::read_dir(path).map_err(io_error)?;
    for file in files {
        let file = file.map_err(io_error)?;
        let meta = fs::symlink_metadata(file.path()).map_err(io_error)?;
        let name = file.file_name();
        let allowed = if cache {
            [RECEIPT, "artifact", "artifact.json", "artifact.next"]
                .iter()
                .any(|n| name == *n)
        } else {
            name == RECEIPT || name == artifact.executable_name.as_str()
        };
        if !allowed || !meta.is_file() || meta.nlink() != 1 {
            return Ok(());
        }
    }
    fs::remove_dir_all(path).map_err(io_error)
}
/// libproc reports the executable used by each real process, including tools
/// older than the bounded rollback catalog. Incomplete inventory skips cleanup.
fn running_executables() -> Result<HashSet<PathBuf>, String> {
    unsafe extern "C" {
        fn proc_listpids(
            kind: u32,
            typeinfo: u32,
            buffer: *mut std::ffi::c_void,
            buffersize: libc::c_int,
        ) -> libc::c_int;
        fn proc_pidpath(
            pid: libc::c_int,
            buffer: *mut std::ffi::c_void,
            buffersize: u32,
        ) -> libc::c_int;
    }
    let mut pids = vec![0i32; 32768];
    let bytes = unsafe { proc_listpids(1, 0, pids.as_mut_ptr().cast(), (pids.len() * 4) as i32) };
    if bytes <= 0 || bytes as usize >= pids.len() * 4 {
        return Err("PROVIDER_PROCESS_INVENTORY_UNAVAILABLE".into());
    }
    let mut result = HashSet::new();
    for pid in pids.into_iter().take(bytes as usize / 4).filter(|p| *p > 0) {
        let mut path = vec![0u8; 4096];
        let count = unsafe { proc_pidpath(pid, path.as_mut_ptr().cast(), path.len() as u32) };
        if count <= 0 {
            let error = std::io::Error::last_os_error();
            if matches!(error.raw_os_error(), Some(libc::EACCES | libc::EPERM)) {
                return Err("PROVIDER_PROCESS_INVENTORY_UNAVAILABLE".into());
            }
            continue;
        }
        path.truncate(path.iter().position(|b| *b == 0).unwrap_or(count as usize));
        result.insert(PathBuf::from(std::ffi::OsStr::from_bytes(&path)));
    }
    Ok(result)
}
pub fn cleanup(data: &Path, cache: &Path, in_flight: &[Artifact]) -> Result<(), String> {
    let Some(_metadata) = shared_store::try_metadata(data)? else {
        return Ok(());
    };
    let state = state(data)?;
    let protected: Vec<_> = state
        .current
        .iter()
        .chain(&state.rollback)
        .chain(&state.future)
        .chain(in_flight)
        .collect();
    let active = running_executables()?;
    let mut protected_slots: HashSet<_> = protected.iter().filter_map(|a| slot(data, a)).collect();
    for provider in [Provider::Codex, Provider::Claude] {
        for version in children(&data.join(provider.id())) {
            for directory in children(&version) {
                if fs::canonicalize(&directory)
                    .is_ok_and(|real| active.iter().any(|p| p.starts_with(&real)))
                {
                    protected_slots.insert(directory);
                }
            }
        }
    }
    for provider in [Provider::Codex, Provider::Claude] {
        for version in children(&data.join(provider.id())) {
            for directory in children(&version) {
                if protected_slots.contains(&directory) {
                    continue;
                }
                if let Ok(artifact) = read::<Artifact>(&directory.join(RECEIPT)) {
                    if slot(data, &artifact).as_ref() == Some(&directory) {
                        remove_managed(data, &directory, &artifact, false)?;
                    }
                }
            }
        }
    }
    for directory in children(cache) {
        if let Ok(artifact) = read::<Artifact>(&directory.join(RECEIPT)) {
            if cache_slot(cache, &artifact).as_ref() == Some(&directory)
                && slot(data, &artifact).is_some_and(|p| !protected_slots.contains(&p))
            {
                remove_managed(data, &directory, &artifact, true)?;
            }
        }
    }
    Ok(())
}
