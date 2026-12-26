use super::{development_cap, io_error};
use std::{
    fs::{self, File, OpenOptions},
    os::unix::fs::{MetadataExt, OpenOptionsExt, PermissionsExt},
    path::Path,
};

pub fn private_directory(path: &Path) -> Result<(), String> {
    fs::create_dir_all(path).map_err(io_error)?;
    if !fs::symlink_metadata(path).map_err(io_error)?.is_dir() {
        return Err("PROVIDER_UNSAFE_STORAGE".into());
    }
    fs::set_permissions(path, fs::Permissions::from_mode(0o700)).map_err(io_error)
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
    // fsblkcnt_t is 32-bit on macOS and 64-bit on desktop Linux.
    #[allow(clippy::unnecessary_cast)]
    let blocks = stats.f_bavail as u64;
    Ok(development_cap(blocks.saturating_mul(stats.f_frsize)))
}

pub(crate) fn open_regular_file(path: &Path, options: &mut OpenOptions) -> std::io::Result<File> {
    let file = options
        .mode(0o600)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(path)?;
    if !file.metadata()?.is_file() {
        return Err(std::io::ErrorKind::InvalidData.into());
    }
    Ok(file)
}

pub(crate) fn open_file(path: &Path, options: &mut OpenOptions) -> std::io::Result<File> {
    let file = open_regular_file(path, options)?;
    if file.metadata()?.nlink() != 1 {
        return Err(std::io::ErrorKind::InvalidData.into());
    }
    Ok(file)
}
