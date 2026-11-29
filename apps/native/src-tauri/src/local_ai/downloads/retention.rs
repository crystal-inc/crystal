//! What every cleanup of managed downloads (the provider CLIs, the Node runtime) decides the same
//! way: whether a tree is still in use by a running process — whichever app started it — whether
//! a stamp is recent, and which kind of app is cleaning up. Each owner keeps its own rules for
//! what it protects beyond that.
use std::{
    collections::HashSet,
    fs,
    os::unix::ffi::OsStrExt,
    path::{Path, PathBuf},
    time::{Duration, SystemTime},
};

/// The production app removes what no app needs as soon as it has its own; development apps
/// (dev slots, E2E builds) share the store with each other and keep recently used versions.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum AppKind {
    Release,
    Development,
}

impl AppKind {
    /// Only the canonical bundle identifier is the production app.
    pub fn of(identifier: &str) -> Self {
        if identifier == "com.crystal.design" {
            Self::Release
        } else {
            Self::Development
        }
    }
}

/// The executables running on this Mac at one moment.
pub struct Running(HashSet<PathBuf>);

impl Running {
    /// Fails when the inventory is incomplete: a cleanup then removes nothing.
    pub fn now() -> Result<Self, String> {
        running_executables().map(Self)
    }

    #[cfg(test)]
    pub fn of(executables: impl IntoIterator<Item = PathBuf>) -> Self {
        Self(executables.into_iter().collect())
    }

    /// Whether any running executable lives inside `tree` (or `tree` cannot be resolved).
    pub fn runs_from(&self, tree: &Path) -> bool {
        match fs::canonicalize(tree) {
            Ok(real) => self
                .0
                .iter()
                .any(|executable| executable.starts_with(&real)),
            Err(_) => true,
        }
    }
}

/// Whether `path` was modified less than `window` ago. A time from the future (a clock set back)
/// counts as recent; a missing file does not.
pub fn modified_within(path: &Path, now: SystemTime, window: Duration) -> bool {
    fs::metadata(path)
        .and_then(|m| m.modified())
        .is_ok_and(|at| now.duration_since(at).map_or(true, |age| age < window))
}

/// libproc reports the executable used by each real process, including tools
/// older than the bounded rollback catalog. Incomplete inventory skips cleanup.
fn running_executables() -> Result<HashSet<PathBuf>, String> {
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
