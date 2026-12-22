//! SQLite commits sync their own WAL. Initial databases and recovery copies
//! also cross a filesystem publication boundary after their writer closes.
use super::LocalLibraryError;
use std::{fs, path::Path};

pub(super) fn reject_link(path: &Path) -> Result<(), LocalLibraryError> {
    let metadata = match fs::symlink_metadata(path) {
        Ok(metadata) => metadata,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(error) => return Err(error.into()),
    };
    #[cfg(windows)]
    let linked = {
        use std::os::windows::fs::MetadataExt;
        // A junction can redirect a library directory just like a symlink.
        metadata.file_attributes()
            & windows_sys::Win32::Storage::FileSystem::FILE_ATTRIBUTE_REPARSE_POINT
            != 0
    };
    #[cfg(unix)]
    let linked = metadata.file_type().is_symlink();
    if linked {
        return Err(LocalLibraryError::InvalidIdentity);
    }
    Ok(())
}

pub(super) fn sync_file(path: &Path) -> std::io::Result<()> {
    // Windows FlushFileBuffers requires a handle with write access.
    fs::OpenOptions::new()
        .read(true)
        .write(cfg!(windows))
        .open(path)?
        .sync_all()
}

#[cfg(unix)]
pub(super) fn publish(source: &Path, destination: &Path) -> Result<(), LocalLibraryError> {
    let from = source.parent().ok_or(LocalLibraryError::InvalidIdentity)?;
    let to = destination
        .parent()
        .ok_or(LocalLibraryError::InvalidIdentity)?;
    fs::rename(source, destination)?;
    fs::File::open(to)?.sync_all()?;
    if from != to {
        fs::File::open(from)?.sync_all()?;
    }
    Ok(())
}

#[cfg(windows)]
pub(super) fn publish(source: &Path, destination: &Path) -> Result<(), LocalLibraryError> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Storage::FileSystem::{MoveFileExW, MOVEFILE_WRITE_THROUGH};
    // Win32 cannot fsync a directory. Request write-through on the same-volume
    // rename itself. No overwrite or copy fallback is permitted.
    let wide = |path: &Path| {
        path.as_os_str()
            .encode_wide()
            .chain([0])
            .collect::<Vec<_>>()
    };
    let (from, to) = (wide(source), wide(destination));
    // SAFETY: both owned NUL-terminated buffers outlive this synchronous call.
    if unsafe { MoveFileExW(from.as_ptr(), to.as_ptr(), MOVEFILE_WRITE_THROUGH) } == 0 {
        return Err(std::io::Error::last_os_error().into());
    }
    Ok(())
}
