//! Removing runtime trees no Crystal app on this Mac still uses.
//!
//! The store is shared by every Crystal app of the user — releases, dev slots, a rolled-back
//! install — and each may pin another version. So a tree goes only when all of these hold: it is
//! not the runtime this app runs, no app used it for `RETENTION` (each app stamps the tree it uses
//! whenever it hands a helper the runtime, `mark_used`), nothing is running from it, and nobody is
//! installing it (its install lock is free; we hold it while removing). Two apps pinning
//! different versions therefore both keep theirs, and an app returning after the window
//! re-downloads its runtime instead of finding a half-removed one.
use crate::local_ai::downloads::{
    disk::{io_error, private_directory},
    locks,
};
use std::{
    collections::HashSet,
    fs,
    path::{Path, PathBuf},
    time::{Duration, SystemTime},
};

pub const RETENTION: Duration = Duration::from_secs(30 * 24 * 60 * 60);
const USED: &str = ".used";

/// Version and architecture names as the catalog writes them; anything else in the store
/// (`.locks`, `.used`, an install's `.staging-*`) is never touched.
fn safe(name: &str) -> bool {
    !name.is_empty()
        && !name.starts_with('.')
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"._-+".contains(&b))
}

fn directories(path: &Path) -> Vec<(String, PathBuf)> {
    fs::read_dir(path)
        .into_iter()
        .flatten()
        .filter_map(Result::ok)
        // `file_type` does not follow links: a link is never a tree to remove.
        .filter(|entry| entry.file_type().is_ok_and(|t| t.is_dir()))
        .filter_map(|entry| {
            let name = entry.file_name().into_string().ok()?;
            safe(&name).then(|| (name, entry.path()))
        })
        .collect()
}

fn stamp(data: &Path, version: &str, architecture: &str) -> PathBuf {
    data.join(USED).join(format!("{version}-{architecture}"))
}

/// Record that this app uses `version`/`architecture` now. Kept outside the tree, whose every
/// file is covered by its pinned digest.
pub fn mark_used(data: &Path, version: &str, architecture: &str) -> Result<(), String> {
    private_directory(&data.join(USED))?;
    let file = fs::File::create(stamp(data, version, architecture)).map_err(io_error)?;
    file.set_modified(SystemTime::now()).map_err(io_error)
}

fn recently_used(data: &Path, version: &str, architecture: &str, now: SystemTime) -> bool {
    fs::metadata(stamp(data, version, architecture))
        .and_then(|m| m.modified())
        // A stamp from the future (a clock set back) counts as recent.
        .is_ok_and(|used| now.duration_since(used).map_or(true, |age| age < RETENTION))
}

/// Remove unused trees other than `current`, and partial downloads nobody resumed for the
/// window. Returns what went.
pub fn remove_unused(
    data: &Path,
    cache: &Path,
    current: (&str, &str),
    current_archive: &Path,
    running: &HashSet<PathBuf>,
    now: SystemTime,
) -> Result<Vec<PathBuf>, String> {
    let mut removed = Vec::new();
    for (version, version_directory) in directories(data) {
        for (architecture, tree) in directories(&version_directory) {
            if (version.as_str(), architecture.as_str()) == current
                || recently_used(data, &version, &architecture, now)
            {
                continue;
            }
            // Held for the removal: an app installing this version waits, then installs afresh.
            let lock = format!("install-{version}-{architecture}");
            let Some(_lock) = locks::lock(data, &lock, libc::LOCK_EX | libc::LOCK_NB)? else {
                continue;
            };
            let Ok(real) = fs::canonicalize(&tree) else {
                continue;
            };
            if running
                .iter()
                .any(|executable| executable.starts_with(&real))
            {
                continue;
            }
            fs::remove_dir_all(&tree).map_err(io_error)?;
            let _ = fs::remove_file(stamp(data, &version, &architecture));
            removed.push(tree);
        }
        // Only an emptied version directory goes (another architecture or a staging keeps it).
        let _ = fs::remove_dir(&version_directory);
    }
    for entry in fs::read_dir(cache)
        .into_iter()
        .flatten()
        .filter_map(Result::ok)
    {
        let path = entry.path();
        let ours = path == current_archive || path == current_archive.with_extension("json");
        let stale = entry
            .metadata()
            .and_then(|m| m.modified())
            .is_ok_and(|at| now.duration_since(at).is_ok_and(|age| age >= RETENTION));
        if !ours && stale && entry.file_type().is_ok_and(|t| t.is_file()) {
            fs::remove_file(&path).map_err(io_error)?;
            removed.push(path);
        }
    }
    Ok(removed)
}
