//! Explorer supplies CF_HDROP. Never interpret text as a list of paths.
use std::path::{Component, PathBuf, Prefix};
use std::ptr::null_mut;
use windows_sys::Win32::{
    System::{
        DataExchange::{
            CloseClipboard, GetClipboardData, IsClipboardFormatAvailable, OpenClipboard,
        },
        Ole::CF_HDROP,
    },
    UI::Shell::DragQueryFileW,
};

struct OpenClipboardGuard;

impl Drop for OpenClipboardGuard {
    fn drop(&mut self) {
        // SAFETY: this guard only exists after a successful OpenClipboard and
        // is dropped on the same thread, before any filesystem work.
        unsafe { CloseClipboard() };
    }
}

pub(crate) fn read_paths() -> Result<Vec<PathBuf>, String> {
    let format = u32::from(CF_HDROP);
    // SAFETY: a read-only clipboard consumer needs no owner window. The
    // system retains the HDROP. Copy names before closing and never free it.
    unsafe {
        if OpenClipboard(null_mut()) == 0 {
            return Err(std::io::Error::last_os_error().to_string());
        }
        let _clipboard = OpenClipboardGuard;
        if IsClipboardFormatAvailable(format) == 0 {
            return Ok(Vec::new());
        }
        let drop = GetClipboardData(format);
        if drop.is_null() {
            return Err(std::io::Error::last_os_error().to_string());
        }
        let count = DragQueryFileW(drop, u32::MAX, null_mut(), 0);
        let mut paths = Vec::new();
        for index in 0..count {
            let len = DragQueryFileW(drop, index, null_mut(), 0);
            // The Windows extended path limit includes the trailing NUL.
            if len == 0 || len >= 32_768 {
                continue;
            }
            let mut buffer = vec![0u16; len as usize + 1];
            if DragQueryFileW(drop, index, buffer.as_mut_ptr(), len + 1) != len {
                continue;
            }
            let Ok(name) = String::from_utf16(&buffer[..len as usize]) else {
                continue;
            };
            let path = PathBuf::from(name);
            // Do not probe a network share or device named by a clipboard owner.
            if let Some(Component::Prefix(prefix)) = path.components().next() {
                if path.is_absolute()
                    && matches!(prefix.kind(), Prefix::Disk(_) | Prefix::VerbatimDisk(_))
                {
                    paths.push(path);
                }
            }
        }
        Ok(paths)
    }
}
