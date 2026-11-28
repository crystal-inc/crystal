//! Advisory file locks that extend an in-process gate across independently running apps.
//! The lock files are stable: unlinking one would split the coordination inode.
use super::disk::{io_error, private_directory};
use std::{
    fs::{File, OpenOptions},
    os::unix::{
        fs::{MetadataExt, OpenOptionsExt},
        io::AsRawFd,
    },
    path::Path,
};

pub struct Lock(File);
impl Drop for Lock {
    fn drop(&mut self) {
        unsafe {
            libc::flock(self.0.as_raw_fd(), libc::LOCK_UN);
        }
    }
}

fn open(data: &Path, name: &str) -> Result<File, String> {
    private_directory(data)?;
    let directory = data.join(".locks");
    private_directory(&directory)?;
    let file = OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .mode(0o600)
        .custom_flags(libc::O_NOFOLLOW)
        .open(directory.join(name))
        .map_err(io_error)?;
    let metadata = file.metadata().map_err(io_error)?;
    if !metadata.is_file() || metadata.nlink() != 1 {
        return Err("PROVIDER_UNSAFE_STORAGE".into());
    }
    Ok(file)
}

/// `operation` is an `flock` operation; with `LOCK_NB`, a held lock yields `None`.
pub fn lock(data: &Path, name: &str, operation: i32) -> Result<Option<Lock>, String> {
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
        return Err(io_error(error));
    }
}
