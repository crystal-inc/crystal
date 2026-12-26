//! A stable lock file extends an in-process gate across running apps.
//! Never unlink it: that would split coordination across two files.
use super::disk::{io_error, open_file, private_directory};
use std::{
    fs::{File, OpenOptions},
    path::Path,
};

pub struct Lock(File);

impl Drop for Lock {
    fn drop(&mut self) {
        let _ = self.0.unlock();
    }
}

fn open(data: &Path, name: &str) -> Result<File, String> {
    private_directory(data)?;
    let directory = data.join(".locks");
    private_directory(&directory)?;
    open_file(
        &directory.join(name),
        OpenOptions::new()
            .read(true)
            .write(true)
            .create(true)
            .truncate(false),
    )
    .map_err(io_error)
}

// Rust 1.96 forwards EINTR from flock. Keep waiting after a signal, just
// like the existing Mac installer, without retrying any other I/O error.
fn acquire(mut operation: impl FnMut() -> std::io::Result<()>) -> std::io::Result<()> {
    loop {
        match operation() {
            Err(error) if error.kind() == std::io::ErrorKind::Interrupted => continue,
            result => return result,
        }
    }
}

pub fn exclusive(data: &Path, name: &str) -> Result<Lock, String> {
    let file = open(data, name)?;
    acquire(|| file.lock()).map_err(io_error)?;
    Ok(Lock(file))
}

/// Keep the existing Mac installer lease API. Rust's file locks use flock
/// on macOS, interworking with older Crystal processes holding these leases.
#[cfg(target_os = "macos")]
pub fn lock(data: &Path, name: &str, operation: i32) -> Result<Option<Lock>, String> {
    if operation == libc::LOCK_EX {
        return exclusive(data, name).map(Some);
    }
    let file = open(data, name)?;
    let result = acquire(|| match operation {
        libc::LOCK_SH => file.lock_shared(),
        op if op == (libc::LOCK_EX | libc::LOCK_NB) => file.try_lock().map_err(Into::into),
        _ => Err(std::io::ErrorKind::InvalidInput.into()),
    });
    match result {
        Ok(()) => Ok(Some(Lock(file))),
        Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => Ok(None),
        Err(error) => Err(io_error(error)),
    }
}
