//! Private directories, free-space accounting, digests and bounded helper processes.
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::Read,
    os::unix::fs::PermissionsExt,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    time::{Duration, Instant},
};

pub const RESERVE_BYTES: u64 = 64 * 1024 * 1024;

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
    Ok(development_cap(
        u64::from(stats.f_bavail).saturating_mul(stats.f_frsize),
    ))
}

/// Development builds only: `CRYSTAL_DEV_LOCAL_AI_FREE_BYTES_FILE` names a file whose byte count
/// caps the free space every check sees. It is read on every check, so a manual test changes
/// it without restarting; an empty or missing file means the real value.
fn development_cap(free: u64) -> u64 {
    #[cfg(debug_assertions)]
    {
        let cap = std::env::var_os("CRYSTAL_DEV_LOCAL_AI_FREE_BYTES_FILE")
            .and_then(|path| fs::read_to_string(path).ok())
            .and_then(|text| text.trim().parse::<u64>().ok());
        if let Some(cap) = cap {
            return free.min(cap);
        }
    }
    free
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
            return Ok(development_cap(number.unsignedLongLongValue()));
        }
    }
    available_bytes(path)
}

/// How many more bytes must be freed before `needed` (plus the reserve) fits on the volume of
/// every path, judged as for a user request. `0` when it already fits or space cannot be read.
pub fn shortfall(paths: &[&Path], needed: u64) -> u64 {
    let free = paths
        .iter()
        .filter_map(|path| admission_bytes(path, false).ok())
        .min();
    free.map_or(0, |free| {
        needed.saturating_add(RESERVE_BYTES).saturating_sub(free)
    })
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

/// A staging directory beside its destination, removed unless it was renamed into place.
pub struct Staging(pub PathBuf);
impl Drop for Staging {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

pub fn bounded_output(command: &mut Command) -> Result<std::process::Output, String> {
    bounded_output_with_timeout(command, Duration::from_secs(15))
}
pub fn bounded_output_with_timeout(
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
