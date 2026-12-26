//! Removing runtime trees no Crystal app on this Mac needs any more.
//!
//! The store is shared by every Crystal app of the user, and each may pin another version. A tree
//! is never removed while it is the runtime this app runs, while anything runs from it, or while
//! someone installs it (its install lock is held; we hold it while removing). Beyond that, the
//! app's kind decides (`downloads::retention::AppKind`):
//!
//! - **Release**: once its own runtime is verified, every other version goes, at the next helper
//!   launch at the latest when a process still ran from it. An older release returning later
//!   downloads its runtime again.
//! - **Development** (dev slots, E2E builds): a tree goes only after no app used it for
//!   `RETENTION`, because several such apps on one Mac pin different versions and would otherwise
//!   remove each other's runtime on every start.
//!
//! Each app stamps the version it uses whenever it hands a helper the runtime (`mark_used`), per
//! kind; a release also keeps what a development app used within the window, so a developer's
//! production app never takes a dev slot's runtime away.
use crate::local_ai::downloads::{
    disk::{io_error, private_directory},
    locks,
    retention::{modified_within, AppKind, Running},
};
use std::{
    fs,
    path::{Path, PathBuf},
    time::{Duration, SystemTime},
};

pub const RETENTION: Duration = Duration::from_secs(30 * 24 * 60 * 60);
/// A partial download untouched this long is no longer being written.
const ABANDONED_DOWNLOAD: Duration = Duration::from_secs(60 * 60);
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

/// The Node majors of the runtimes installed in this store, whatever app pinned them: an
/// `<version>/<architecture>` tree holding `bin/node`. Other versions are still here only while
/// their kind's retention keeps them, so this is the set of majors some app may yet run.
pub fn installed_majors(data: &Path) -> Vec<u32> {
    let mut majors = Vec::new();
    for (version, directory) in directories(data) {
        let Some(major) = version
            .split('.')
            .next()
            .and_then(|m| m.parse::<u32>().ok())
        else {
            continue;
        };
        let installed = directories(&directory)
            .iter()
            .any(|(_, tree)| tree.join(super::install::NODE).is_file());
        if installed && !majors.contains(&major) {
            majors.push(major);
        }
    }
    majors
}

fn stamp(data: &Path, kind: AppKind, version: &str, architecture: &str) -> PathBuf {
    let directory = data.join(USED);
    let directory = match kind {
        AppKind::Release => directory.join("release"),
        AppKind::Development => directory,
    };
    directory.join(format!("{version}-{architecture}"))
}

/// Record that an app of `kind` uses `version`/`architecture` now. Kept outside the tree, whose
/// every file is covered by its pinned digest.
pub fn mark_used(
    data: &Path,
    kind: AppKind,
    version: &str,
    architecture: &str,
) -> Result<(), String> {
    let path = stamp(data, kind, version, architecture);
    private_directory(&data.join(USED))?;
    private_directory(path.parent().unwrap_or(data))?;
    let file = fs::File::create(path).map_err(io_error)?;
    file.set_modified(SystemTime::now()).map_err(io_error)
}

/// Whether the sweep of an app of `kind` keeps a version for its recent use.
fn kept_for_use(
    data: &Path,
    kind: AppKind,
    version: &str,
    architecture: &str,
    now: SystemTime,
) -> bool {
    let recent = |by| modified_within(&stamp(data, by, version, architecture), now, RETENTION);
    match kind {
        AppKind::Release => recent(AppKind::Development),
        AppKind::Development => recent(AppKind::Development) || recent(AppKind::Release),
    }
}

/// Remove trees other than `current` that the policy of `kind` no longer keeps, and partial
/// downloads of other versions nobody is writing. Returns what went.
pub fn remove_unused(
    data: &Path,
    cache: &Path,
    kind: AppKind,
    current: (&str, &str),
    current_archive: &Path,
    running: &Running,
    now: SystemTime,
) -> Result<Vec<PathBuf>, String> {
    let mut removed = Vec::new();
    for (version, version_directory) in directories(data) {
        for (architecture, tree) in directories(&version_directory) {
            if (version.as_str(), architecture.as_str()) == current
                || kept_for_use(data, kind, &version, &architecture, now)
            {
                continue;
            }
            // Held for the removal: an app installing this version waits, then installs afresh.
            let lock = format!("install-{version}-{architecture}");
            let Some(_lock) = locks::lock(data, &lock, libc::LOCK_EX | libc::LOCK_NB)? else {
                continue;
            };
            if running.runs_from(&tree) {
                continue;
            }
            fs::remove_dir_all(&tree).map_err(io_error)?;
            for by in [AppKind::Release, AppKind::Development] {
                let _ = fs::remove_file(stamp(data, by, &version, &architecture));
            }
            removed.push(tree);
        }
        // Only an emptied version directory goes (another architecture or a staging keeps it).
        let _ = fs::remove_dir(&version_directory);
    }
    let abandoned = match kind {
        AppKind::Release => ABANDONED_DOWNLOAD,
        AppKind::Development => RETENTION,
    };
    for entry in fs::read_dir(cache)
        .into_iter()
        .flatten()
        .filter_map(Result::ok)
    {
        let path = entry.path();
        let ours = path == current_archive || path == current_archive.with_extension("json");
        let written = modified_within(&path, now, abandoned);
        if !ours && !written && entry.file_type().is_ok_and(|t| t.is_file()) {
            fs::remove_file(&path).map_err(io_error)?;
            removed.push(path);
        }
    }
    Ok(removed)
}
