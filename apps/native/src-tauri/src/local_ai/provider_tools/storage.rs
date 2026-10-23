use super::{
    catalog::{Artifact, Format},
    registry,
};
use flate2::read::GzDecoder;
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::{Read, Write},
    os::unix::fs::PermissionsExt,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    time::{Duration, Instant},
};

pub const RESERVE_BYTES: u64 = 64 * 1024 * 1024;

/// One layout owner for installation and conservative receipt-based retention.
pub fn installation_directory(data: &Path, artifact: &Artifact) -> PathBuf {
    data.join(artifact.provider.id())
        .join(&artifact.version)
        .join(if artifact.format == Format::CodexPackage {
            // Legacy single binaries can remain pinned by in-flight sessions.
            format!("{}-package", artifact.architecture)
        } else {
            artifact.architecture.clone()
        })
}
pub fn partial_directory(cache: &Path, artifact: &Artifact) -> PathBuf {
    cache.join(format!(
        "{}-{}-{}-{}",
        artifact.provider.id(),
        artifact.version,
        artifact.architecture,
        artifact.download_sha256
    ))
}

pub fn private_directory(path: &Path) -> Result<(), String> {
    fs::create_dir_all(path).map_err(io_error)?;
    if fs::symlink_metadata(path)
        .map_err(io_error)?
        .file_type()
        .is_symlink()
    {
        return Err("PROVIDER_UNSAFE_STORAGE".into());
    }
    fs::set_permissions(path, fs::Permissions::from_mode(0o700)).map_err(io_error)
}

pub fn io_error(error: std::io::Error) -> String {
    if error.raw_os_error() == Some(libc::ENOSPC) {
        "PROVIDER_INSUFFICIENT_SPACE"
    } else {
        "PROVIDER_STORAGE_FAILED"
    }
    .into()
}

pub fn available_bytes(path: &Path) -> Result<u64, String> {
    use std::os::unix::ffi::OsStrExt;
    let path = std::ffi::CString::new(path.as_os_str().as_bytes())
        .map_err(|_| "PROVIDER_UNSAFE_STORAGE")?;
    let mut stats = std::mem::MaybeUninit::<libc::statvfs>::uninit();
    if unsafe { libc::statvfs(path.as_ptr(), stats.as_mut_ptr()) } != 0 {
        return Err("PROVIDER_STORAGE_FAILED".into());
    }
    let stats = unsafe { stats.assume_init() };
    Ok(u64::from(stats.f_bavail).saturating_mul(stats.f_frsize))
}

/// Foundation distinguishes reclaimable space for speculative downloads from
/// capacity available for a user-requested installation. Physical free space
/// remains the conservative fallback and is rechecked before every write.
pub fn admission_bytes(path: &Path, background: bool) -> Result<u64, String> {
    use objc2_foundation::{
        NSNumber, NSString, NSURLVolumeAvailableCapacityForImportantUsageKey,
        NSURLVolumeAvailableCapacityForOpportunisticUsageKey, NSURL,
    };
    let url = NSURL::fileURLWithPath(&NSString::from_str(
        path.to_str().ok_or("PROVIDER_UNSAFE_STORAGE")?,
    ));
    let mut value = None;
    let key = unsafe {
        if background {
            NSURLVolumeAvailableCapacityForOpportunisticUsageKey
        } else {
            NSURLVolumeAvailableCapacityForImportantUsageKey
        }
    };
    // These resource keys return NSNumber byte counts; the dynamic cast also
    // rejects an unexpected OS value without trusting its representation.
    if unsafe { url.getResourceValue_forKey_error(&mut value, key) }.is_ok() {
        if let Some(number) = value.and_then(|v| v.downcast::<NSNumber>().ok()) {
            return Ok(number.unsignedLongLongValue());
        }
    }
    available_bytes(path)
}

pub fn require_space(path: &Path, needed: u64, capacity: Option<u64>) -> Result<(), String> {
    if capacity.map_or_else(|| available_bytes(path), Ok)? < needed.saturating_add(RESERVE_BYTES) {
        return Err("PROVIDER_INSUFFICIENT_SPACE".into());
    }
    Ok(())
}

pub fn file_digest(path: &Path) -> Result<String, String> {
    let mut file = fs::File::open(path).map_err(io_error)?;
    let mut digest = Sha256::new();
    let mut bytes = [0; 64 * 1024];
    loop {
        let count = file.read(&mut bytes).map_err(io_error)?;
        if count == 0 {
            break;
        }
        digest.update(&bytes[..count]);
    }
    Ok(format!("{:x}", digest.finalize()))
}

pub fn stage(
    archive: &Path,
    staging: &Path,
    artifact: &Artifact,
    mut write: impl FnMut(&mut fs::File, &[u8]) -> Result<(), String>,
) -> Result<PathBuf, String> {
    if artifact.format == Format::CodexPackage {
        return super::providers::codex::package::stage(archive, staging, artifact, write);
    }
    if matches!(artifact.format, Format::Executable) {
        let executable = staging.join(&artifact.executable_name);
        let mut source = fs::File::open(archive).map_err(io_error)?;
        let mut output = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&executable)
            .map_err(io_error)?;
        copy_artifact(&mut source, &mut output, &mut write)?;
        output.sync_all().map_err(io_error)?;
        fs::set_permissions(&executable, fs::Permissions::from_mode(0o755)).map_err(io_error)?;
        return Ok(executable);
    }
    let compressed = fs::File::open(archive).map_err(io_error)?;
    let mut archive = tar::Archive::new(GzDecoder::new(compressed));
    let mut found = false;
    let executable = staging.join(&artifact.executable_name);
    for entry in archive.entries().map_err(|_| "PROVIDER_UNSAFE_ARCHIVE")? {
        let mut entry = entry.map_err(|_| "PROVIDER_UNSAFE_ARCHIVE")?;
        if found
            || !entry.header().entry_type().is_file()
            || entry
                .path()
                .map_err(|_| "PROVIDER_UNSAFE_ARCHIVE")?
                .as_ref()
                != Path::new(&artifact.executable_name)
            || entry.size() == 0
            || entry.size() > artifact.installation_budget()
            || artifact
                .installed_bytes
                .is_some_and(|size| entry.size() != size)
        {
            return Err("PROVIDER_UNSAFE_ARCHIVE".into());
        }
        let mut output = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&executable)
            .map_err(io_error)?;
        copy_artifact(&mut entry, &mut output, &mut write)?;
        output.flush().map_err(io_error)?;
        output.sync_all().map_err(io_error)?;
        fs::set_permissions(&executable, fs::Permissions::from_mode(0o755)).map_err(io_error)?;
        found = true;
    }
    if !found {
        return Err("PROVIDER_UNSAFE_ARCHIVE".into());
    }
    Ok(executable)
}

fn copy_artifact(
    source: &mut impl Read,
    output: &mut fs::File,
    write: &mut impl FnMut(&mut fs::File, &[u8]) -> Result<(), String>,
) -> Result<(), String> {
    let mut bytes = [0u8; 64 * 1024];
    loop {
        let count = source.read(&mut bytes).map_err(io_error)?;
        if count == 0 {
            return Ok(());
        }
        write(output, &bytes[..count])?;
    }
}

/// Only the four owned installation directories are guarded. System ancestors
/// such as macOS /var may legitimately be symlinks and are outside this owner.
pub fn validate_owned_ancestors(executable: &Path) -> Result<(), String> {
    let directories: Vec<_> = executable
        .parent()
        .ok_or("PROVIDER_UNSAFE_STORAGE")?
        .ancestors()
        .take(4)
        .collect();
    if directories.len() != 4 {
        return Err("PROVIDER_UNSAFE_STORAGE".into());
    }
    for directory in directories.into_iter().rev() {
        let metadata = fs::symlink_metadata(directory).map_err(io_error)?;
        if !metadata.is_dir() || metadata.file_type().is_symlink() {
            return Err("PROVIDER_UNSAFE_STORAGE".into());
        }
    }
    Ok(())
}

pub fn validate(executable: &Path, artifact: &Artifact, verify_signer: bool) -> Result<(), String> {
    if artifact.format == Format::CodexPackage {
        super::providers::codex::package::validate(executable, artifact)?;
    }
    let policy = registry::policy(artifact.provider);
    let metadata = fs::symlink_metadata(executable).map_err(io_error)?;
    if !metadata.is_file()
        || metadata.len() == 0
        || metadata.len() > artifact.installation_budget()
        || artifact
            .installed_bytes
            .is_some_and(|size| metadata.len() != size)
        || metadata.permissions().mode() & 0o111 == 0
    {
        return Err("PROVIDER_INTEGRITY_FAILED".into());
    }
    if let Some(digest) = &artifact.executable_sha256 {
        if file_digest(executable)? != *digest {
            return Err("PROVIDER_INTEGRITY_FAILED".into());
        }
    }
    if verify_signer || artifact.executable_sha256.is_none() {
        let mut signer = Command::new("/usr/bin/codesign");
        let requirement = format!(
            "=anchor apple generic and certificate leaf[subject.OU] = \"{}\"",
            policy.team
        );
        signer.args(["--verify", "--strict", "-R", &requirement]);
        if artifact.format == Format::CodexPackage {
            let root = executable
                .parent()
                .and_then(Path::parent)
                .ok_or("PROVIDER_UNSAFE_STORAGE")?;
            signer.args(super::providers::codex::package::signed_paths(root)?);
        } else {
            signer.arg(executable);
        }
        if !bounded_output(&mut signer)?.status.success() {
            return Err("PROVIDER_SIGNATURE_FAILED".into());
        }
    }
    // --version runs with empty app-owned homes and no inherited credentials.
    // Several apps can qualify the same immutable package concurrently. Keep
    // probe state outside its inventory, with a private home for every probe.
    let home = tempfile::Builder::new()
        .prefix("crystal-provider-probe-")
        .tempdir()
        .map_err(io_error)?;
    let mut command = Command::new(executable);
    command
        .arg("--version")
        .env_clear()
        .env("HOME", home.path())
        .env("CODEX_HOME", home.path())
        .env("CLAUDE_CONFIG_DIR", home.path())
        .env("CLAUDE_SECURESTORAGE_CONFIG_DIR", home.path())
        .env("DISABLE_UPDATES", "1")
        .env("DISABLE_AUTOUPDATER", "1")
        .env("PATH", "/usr/bin:/bin");
    // Cross-architecture qualification on Apple Silicon invokes Rosetta's
    // cold translation (measured at 41 s for the official 0.161 CLI). Native
    // installations still use the existing 15 s probe deadline.
    let timeout = if cfg!(target_arch = "aarch64") && artifact.architecture == "x86_64" {
        Duration::from_secs(60)
    } else {
        Duration::from_secs(15)
    };
    let result = bounded_output_with_timeout(&mut command, timeout);
    let result = result?;
    if !result.status.success()
        || String::from_utf8_lossy(&result.stdout).trim()
            != (policy.version_output)(&artifact.version)
    {
        return Err("PROVIDER_VERSION_FAILED".into());
    }
    Ok(())
}

pub fn validate_installation_ancestors(
    executable: &Path,
    artifact: &Artifact,
) -> Result<(), String> {
    if artifact.format == Format::CodexPackage {
        // Treat bin as an additional owned ancestor, then check the same four
        // profile/provider/version/slot directories as the legacy layout.
        let bin = executable.parent().ok_or("PROVIDER_UNSAFE_STORAGE")?;
        if !fs::symlink_metadata(bin).is_ok_and(|m| m.is_dir() && !m.file_type().is_symlink()) {
            return Err("PROVIDER_UNSAFE_STORAGE".into());
        }
        validate_owned_ancestors(bin)
    } else {
        validate_owned_ancestors(executable)
    }
}

pub struct Staging(pub PathBuf);
impl Drop for Staging {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn bounded_output(command: &mut Command) -> Result<std::process::Output, String> {
    bounded_output_with_timeout(command, Duration::from_secs(15))
}
fn bounded_output_with_timeout(
    command: &mut Command,
    timeout: Duration,
) -> Result<std::process::Output, String> {
    let mut child = command
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| "PROVIDER_EXECUTABLE_FAILED")?;
    let deadline = Instant::now() + timeout;
    loop {
        match child.try_wait() {
            Ok(Some(_)) => {
                return child
                    .wait_with_output()
                    .map_err(|_| "PROVIDER_EXECUTABLE_FAILED".into())
            }
            Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(20)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return Err("PROVIDER_EXECUTABLE_TIMEOUT".into());
            }
        }
    }
}
