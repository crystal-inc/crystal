//! Which executables are running on this Mac, so cleanup never removes a tree a process still
//! runs from — whichever app started it.
use std::{collections::HashSet, os::unix::ffi::OsStrExt, path::PathBuf};

/// libproc reports the executable used by each real process, including tools
/// older than the bounded rollback catalog. Incomplete inventory skips cleanup.
pub fn running_executables() -> Result<HashSet<PathBuf>, String> {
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
