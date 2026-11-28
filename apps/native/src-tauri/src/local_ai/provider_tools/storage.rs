use super::{
    catalog::{Artifact, Format},
    registry,
};
use crate::local_ai::downloads::{disk::bounded_output_with_timeout, signature};
use flate2::read::GzDecoder;
use std::{
    fs,
    io::{Read, Write},
    os::unix::fs::PermissionsExt,
    path::{Path, PathBuf},
    process::Command,
    time::Duration,
};

// The provider layout uses the shared disk helpers under its own names.
pub use crate::local_ai::downloads::disk::{
    admission_bytes, file_digest, io_error, private_directory, require_space, shortfall, Staging,
    RESERVE_BYTES,
};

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
        let signed = if artifact.format == Format::CodexPackage {
            let root = executable
                .parent()
                .and_then(Path::parent)
                .ok_or("PROVIDER_UNSAFE_STORAGE")?;
            super::providers::codex::package::signed_paths(root)?
        } else {
            vec![executable.to_path_buf()]
        };
        signature::verify_team(&signed, policy.team)?;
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
