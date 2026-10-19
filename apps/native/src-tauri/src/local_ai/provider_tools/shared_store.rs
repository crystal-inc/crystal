//! One immutable provider store per macOS user, independent of app/worktree profiles.
//! File locks extend the existing in-process gates across independently running apps.
use super::{catalog::Artifact, storage};
use sha2::{Digest, Sha256};
use std::{
    fs::{File, OpenOptions},
    os::unix::{
        fs::{MetadataExt, OpenOptionsExt},
        io::AsRawFd,
    },
    path::{Path, PathBuf},
};

pub fn roots(data: PathBuf, cache: PathBuf) -> (PathBuf, PathBuf) {
    // Keep the production namespace even for dev/E2E bundle identifiers.
    (
        data.join("com.crystal.design/provider-tools"),
        cache.join("com.crystal.design/provider-tools"),
    )
}

pub struct Lock(File);
impl Drop for Lock {
    fn drop(&mut self) {
        unsafe {
            libc::flock(self.0.as_raw_fd(), libc::LOCK_UN);
        }
    }
}
fn open(data: &Path, name: &str) -> Result<File, String> {
    storage::private_directory(data)?;
    let directory = data.join(".locks");
    storage::private_directory(&directory)?;
    let file = OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .mode(0o600)
        .custom_flags(libc::O_NOFOLLOW)
        .open(directory.join(name))
        .map_err(storage::io_error)?;
    let metadata = file.metadata().map_err(storage::io_error)?;
    if !metadata.is_file() || metadata.nlink() != 1 {
        return Err("PROVIDER_UNSAFE_STORAGE".into());
    }
    Ok(file)
}
fn lock(data: &Path, name: &str, operation: i32) -> Result<Option<Lock>, String> {
    let file = open(data, name)?;
    loop {
        if unsafe { libc::flock(file.as_raw_fd(), operation) } == 0 {
            return Ok(Some(Lock(file)));
        }
        let error = std::io::Error::last_os_error();
        if error.kind() == std::io::ErrorKind::Interrupted {
            continue;
        }
        if error.kind() == std::io::ErrorKind::WouldBlock {
            return Ok(None);
        }
        return Err(storage::io_error(error));
    }
}
pub fn metadata(data: &Path) -> Result<Lock, String> {
    lock(data, "metadata", libc::LOCK_EX)?.ok_or("PROVIDER_STORAGE_FAILED".into())
}
pub fn try_metadata(data: &Path) -> Result<Option<Lock>, String> {
    lock(data, "metadata", libc::LOCK_EX | libc::LOCK_NB)
}
fn installation_name(data: &Path, artifact: &Artifact) -> String {
    format!("install-{}", lease_name(data, artifact))
}
pub async fn installation(data: PathBuf, artifact: Artifact) -> Result<Lock, String> {
    tauri::async_runtime::spawn_blocking(move || {
        lock(&data, &installation_name(&data, &artifact), libc::LOCK_EX)?
            .ok_or("PROVIDER_STORAGE_FAILED".into())
    })
    .await
    .map_err(|_| "PROVIDER_STORAGE_FAILED")?
}
fn lease_name(data: &Path, artifact: &Artifact) -> String {
    let slot = storage::installation_directory(data, artifact);
    format!(
        "lease-{:x}",
        Sha256::digest(slot.as_os_str().as_encoded_bytes())
    )
}
pub fn pin(data: &Path, artifact: &Artifact) -> Result<Lock, String> {
    lock(data, &lease_name(data, artifact), libc::LOCK_SH)?.ok_or("PROVIDER_STORAGE_FAILED".into())
}
/// Never wait for a download or delete a selected CLI, even between CLI turns.
/// The lock files are stable: unlinking one would split the coordination inode.
pub fn removal(data: &Path, artifact: &Artifact) -> Result<Option<(Lock, Lock)>, String> {
    let Some(provider) = lock(
        data,
        &installation_name(data, artifact),
        libc::LOCK_EX | libc::LOCK_NB,
    )?
    else {
        return Ok(None);
    };
    Ok(lock(
        data,
        &lease_name(data, artifact),
        libc::LOCK_EX | libc::LOCK_NB,
    )?
    .map(|lease| (provider, lease)))
}
