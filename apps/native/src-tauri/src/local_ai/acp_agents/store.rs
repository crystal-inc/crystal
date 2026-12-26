//! The agent store on disk: `<root>/<registry id>/<version>/<arch | npm-node<major>>` holds an installed
//! agent next to its receipt, `<root>/<registry id>/<version>/.used` records its last use, and
//! `<root>/<registry id>/.staging-*` is an install in progress. Nothing here touches the
//! provider-tools store.
use super::plan::{AgentId, RegistryLaunch, RelativeCmd, Version};
use super::{Binding, Runtime, Source};
use crate::local_ai::downloads::{
    disk::io_error,
    locks,
    retention::{modified_within, Running},
};
use serde::{Deserialize, Serialize};
use std::cmp::Ordering;
use std::fs;
use std::io::{Read, Write};
use std::os::unix::fs::OpenOptionsExt;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

pub(super) const RECEIPT: &str = ".agent.json";
const USED: &str = ".used";
/// An npm tree is built for one Node major: apps pinning different majors share the store, so
/// each keeps its own folder and never replaces another's.
const NPM_PREFIX: &str = "npm-node";
const RECEIPT_LIMIT: u64 = 16 * 1024;
/// A version used this recently is kept even when it is not the newest.
pub(super) const KEEP_USED_FOR: Duration = Duration::from_secs(7 * 24 * 60 * 60);
/// An install that has not touched its staging directory for this long was abandoned.
pub(super) const STALE_STAGING: Duration = Duration::from_secs(60 * 60);
/// A download left in the cache by an install that never finished.
const STALE_DOWNLOAD: Duration = Duration::from_secs(60 * 60);

/// Written inside an installed tree once it is complete: what to run and how. The store is
/// shared by every Crystal app, whatever its version: fields this build does not know are
/// ignored, and the ones it needs are validated.
#[derive(Serialize, Deserialize)]
pub(super) struct Receipt {
    /// Relative to the tree the receipt sits in.
    pub executable: String,
    pub runtime: Runtime,
    pub verified: bool,
    pub version: String,
    /// The major of the Node an npm agent was installed with; its dependencies are built for it.
    #[serde(default, rename = "nodeMajor", skip_serializing_if = "Option::is_none")]
    pub node_major: Option<u32>,
    #[serde(
        default,
        rename = "registryLaunch",
        skip_serializing_if = "Option::is_none"
    )]
    pub registry_launch: Option<RegistryLaunch>,
}

/// The folder of one installed tree for this machine: the architecture for a binary,
/// `npm-node<major>` of this app's Node for npm.
pub(super) fn tree(agent_dir: &Path, version: &str, npm: bool) -> PathBuf {
    tree_for(
        agent_dir,
        version,
        npm.then(crate::local_ai::node_runtime::major),
    )
}

fn tree_for(agent_dir: &Path, version: &str, npm_major: Option<u32>) -> PathBuf {
    agent_dir.join(version).join(match npm_major {
        Some(major) => format!("{NPM_PREFIX}{major}"),
        None => crate::local_ai::node_runtime::architecture().to_owned(),
    })
}

/// The Node major an npm tree folder was made for; `None` for any other folder (a binary's, or
/// an unversioned `npm` folder of an earlier build, which is never bound).
fn folder_major(tree: &Path) -> Option<u32> {
    let name = tree.file_name()?.to_str()?;
    let major: u32 = name.strip_prefix(NPM_PREFIX)?.parse().ok()?;
    // Only the name `tree_for` writes: `npm-node022` and `npm-node+22` are not trees of ours.
    (name == format!("{NPM_PREFIX}{major}")).then_some(major)
}

fn read_receipt(tree: &Path) -> Option<String> {
    let path = tree.join(RECEIPT);
    let metadata = fs::symlink_metadata(&path).ok()?;
    if !metadata.is_file() || metadata.len() > RECEIPT_LIMIT {
        return None;
    }
    let mut text = String::new();
    fs::File::open(&path)
        .ok()?
        .take(RECEIPT_LIMIT)
        .read_to_string(&mut text)
        .ok()?;
    Some(text)
}

/// The binding of an installed tree, when its receipt is complete and names a file that is
/// still there (and executable, for a native program).
pub(super) fn bound(tree: &Path, version: &str) -> Option<Binding> {
    let text = read_receipt(tree)?;
    let receipt: Receipt = serde_json::from_str(&text).ok()?;
    if receipt.version != version {
        return None;
    }
    // The receipt must agree with the folder's Node major; a tree that does not is damaged.
    if receipt.runtime == Runtime::Node
        && (receipt.node_major.is_none() || receipt.node_major != folder_major(tree))
    {
        return None;
    }
    let relative = RelativeCmd::new(&receipt.executable).ok()?;
    let executable = tree.join(relative.as_path());
    let real = fs::canonicalize(&executable).ok()?;
    if !real.starts_with(fs::canonicalize(tree).ok()?) {
        return None;
    }
    let runnable = match receipt.runtime {
        Runtime::Node => real.is_file(),
        Runtime::Native => super::executable::runnable(&real),
    };
    if !runnable {
        return None;
    }
    Some(Binding {
        path: executable,
        runtime: receipt.runtime,
        version: version.to_owned(),
        source: Source::Crystal,
        verified: receipt.verified,
        registry_launch: receipt
            .registry_launch
            .map(RegistryLaunch::validate)
            .transpose()
            .ok()?,
    })
}

/// Called under the install lock, only for a matching version with a legacy receipt.
/// Keep fields written by other Crystal versions intact.
pub(super) fn record_registry_launch(tree: &Path, launch: &RegistryLaunch) -> Result<(), String> {
    let error = || "LOCAL_AI_AGENT_STORAGE_FAILED".to_owned();
    // Archive tree, version, agent, and store must belong to this installation layout.
    for directory in tree.ancestors().take(4) {
        if !fs::symlink_metadata(directory).map_err(io_error)?.is_dir() {
            return Err(error());
        }
    }
    let text = read_receipt(tree).ok_or_else(error)?;
    let mut receipt: serde_json::Value = serde_json::from_str(&text).map_err(|_| error())?;
    receipt.as_object_mut().ok_or_else(error)?.insert(
        "registryLaunch".into(),
        serde_json::to_value(launch).map_err(|_| error())?,
    );
    let encoded = serde_json::to_vec(&receipt).map_err(|_| error())?;
    if encoded.len() as u64 > RECEIPT_LIMIT {
        return Err(error());
    }
    let mut file = atomic_write_file::AtomicWriteFile::options()
        .mode(0o600)
        .open(tree.join(RECEIPT))
        .map_err(io_error)?;
    file.write_all(&encoded).map_err(io_error)?;
    file.commit().map_err(io_error)
}

pub(super) fn write_receipt(tree: &Path, receipt: &Receipt) -> Result<(), String> {
    let path = tree.join(RECEIPT);
    // An archive may carry a file of this name; the receipt is ours, written after extraction.
    match fs::symlink_metadata(&path) {
        Ok(metadata) if metadata.is_dir() => fs::remove_dir_all(&path).map_err(io_error)?,
        Ok(_) => fs::remove_file(&path).map_err(io_error)?,
        Err(_) => {}
    }
    let mut file = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .custom_flags(libc::O_NOFOLLOW)
        .open(&path)
        .map_err(io_error)?;
    std::io::Write::write_all(
        &mut file,
        &serde_json::to_vec(receipt).map_err(|_| "LOCAL_AI_AGENT_STORAGE_FAILED")?,
    )
    .map_err(io_error)?;
    file.sync_all().map_err(io_error)
}

/// Stamps `<version>/.used` with `now`.
pub(super) fn touch_used(agent_dir: &Path, version: &str, now: SystemTime) -> Result<(), String> {
    let file = fs::OpenOptions::new()
        .write(true)
        .create(true)
        .truncate(false)
        .mode(0o600)
        .custom_flags(libc::O_NOFOLLOW)
        .open(agent_dir.join(version).join(USED))
        .map_err(io_error)?;
    file.set_modified(now).map_err(io_error)
}

/// `compareVersions` of the helper: numeric `x.y.z` (a part that is not a number counts as 0,
/// a missing part as 0), then the plain text, so that two different names never tie.
pub(super) fn compare_versions(a: &str, b: &str) -> Ordering {
    let parts = |text: &str| -> Vec<u64> {
        text.split('.')
            .map(|part| {
                let digits: String = part.chars().take_while(char::is_ascii_digit).collect();
                digits.parse().unwrap_or(0)
            })
            .collect()
    };
    let (left, right) = (parts(a), parts(b));
    for index in 0..left.len().max(right.len()) {
        let order = left
            .get(index)
            .unwrap_or(&0)
            .cmp(right.get(index).unwrap_or(&0));
        if order != Ordering::Equal {
            return order;
        }
    }
    a.cmp(b)
}

/// The version folders of one agent, newest first.
fn versions(agent_dir: &Path) -> Vec<String> {
    let mut found: Vec<String> = fs::read_dir(agent_dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_dir()))
        .filter_map(|entry| entry.file_name().into_string().ok())
        .filter(|name| Version::new(name).is_ok())
        .collect();
    found.sort_by(|a, b| compare_versions(b, a));
    found
}

/// The newest version with a complete install for this machine and this app's Node.
pub(super) fn newest(agent_dir: &Path) -> Option<(String, Binding)> {
    newest_for(agent_dir, crate::local_ai::node_runtime::major())
}

pub(super) fn newest_for(agent_dir: &Path, major: u32) -> Option<(String, Binding)> {
    versions(agent_dir).into_iter().find_map(|version| {
        [None, Some(major)]
            .into_iter()
            .find_map(|npm| bound(&tree_for(agent_dir, &version, npm), &version))
            .map(|binding| (version, binding))
    })
}

fn agent_directories(entries: fs::ReadDir) -> impl Iterator<Item = (AgentId, PathBuf)> {
    entries.flatten().filter_map(|entry| {
        if !entry.file_type().ok()?.is_dir() {
            return None;
        }
        let name = entry.file_name().into_string().ok()?;
        let id = AgentId::new(&format!("acp:{name}")).ok()?;
        Some((id, entry.path()))
    })
}

/// Bind only complete installs for this Mac and the app's Node runtime.
pub(super) fn installed(root: &Path) -> Vec<(AgentId, Binding)> {
    fs::read_dir(root)
        .into_iter()
        .flat_map(agent_directories)
        .filter_map(|(id, path)| newest(&path).map(|(_, binding)| (id, binding)))
        .collect()
}

/// The Node majors whose newest tree is kept: this app's own, and every other major that has an
/// npm tree under this agent while a Crystal Node runtime of that major is still installed
/// (`runtime_majors`), since an app can still run it. Without one, no app can, and that major's
/// trees fall under the ordinary rules.
fn node_majors(agent_dir: &Path, runtime_majors: &[u32]) -> Vec<u32> {
    let mut majors = vec![crate::local_ai::node_runtime::major()];
    for version in versions(agent_dir) {
        for entry in fs::read_dir(agent_dir.join(&version))
            .into_iter()
            .flatten()
            .flatten()
        {
            if let Some(major) = folder_major(&entry.path()) {
                if runtime_majors.contains(&major) && !majors.contains(&major) {
                    majors.push(major);
                }
            }
        }
    }
    majors
}

/// Decision 10. Keeps, per agent, the newest installed version for each Node major that an
/// installed runtime (`runtime_majors`) or this app can still run, any version used within seven
/// days, any tree a running process executes from and every version of an agent whose install
/// lock is held; removes the rest, abandoned staging directories and stale downloads.
/// Errors on one agent leave it as it was and do not stop the others.
pub(super) fn sweep(
    root: &Path,
    cache: &Path,
    running: &Running,
    runtime_majors: &[u32],
    now: SystemTime,
) -> Result<(), String> {
    let mut first_error = None;
    for (id, path) in agent_directories(fs::read_dir(root).map_err(io_error)?) {
        if let Err(error) = sweep_agent(root, id.registry_id(), &path, running, runtime_majors, now)
        {
            first_error.get_or_insert(error);
        }
    }
    for download in fs::read_dir(cache).into_iter().flatten().flatten() {
        let path = download.path();
        let is_file = download.file_type().is_ok_and(|kind| kind.is_file());
        if is_file && !modified_within(&path, now, STALE_DOWNLOAD) {
            let _ = fs::remove_file(path);
        }
    }
    first_error.map_or(Ok(()), Err)
}

fn sweep_agent(
    root: &Path,
    id: &str,
    agent_dir: &Path,
    running: &Running,
    runtime_majors: &[u32],
    now: SystemTime,
) -> Result<(), String> {
    // Held while removing: an install of this agent in another app waits, and one already
    // running keeps everything it may be building beside.
    let Some(_lock) = locks::lock(root, &lock_name(id), libc::LOCK_EX | libc::LOCK_NB)? else {
        return Ok(());
    };
    // The newest *installed* version, for each Node major that an app can still run (this
    // app's, or one whose runtime is installed): an empty or half-written folder never takes
    // its place, and an app on another Node keeps its own.
    let kept: Vec<String> = node_majors(agent_dir, runtime_majors)
        .into_iter()
        .filter_map(|major| newest_for(agent_dir, major))
        .map(|(version, _)| version)
        .collect();
    let mut first_error = None;
    for entry in fs::read_dir(agent_dir).map_err(io_error)?.flatten() {
        let Ok(name) = entry.file_name().into_string() else {
            continue;
        };
        let path = entry.path();
        let removable = if name.starts_with(".staging-") {
            !modified_within(&path, now, STALE_STAGING)
        } else if Version::new(&name).is_ok() && entry.file_type().is_ok_and(|k| k.is_dir()) {
            !kept.contains(&name) && !used_recently(&path, now) && !running.runs_from(&path)
        } else {
            false
        };
        if removable {
            if let Err(error) = fs::remove_dir_all(&path) {
                first_error.get_or_insert(io_error(error));
            }
        }
    }
    first_error.map_or(Ok(()), Err)
}

fn used_recently(version_dir: &Path, now: SystemTime) -> bool {
    // A tree never stamped counts by its own age.
    let stamp = version_dir.join(USED);
    let stamp = if fs::symlink_metadata(&stamp).is_ok() {
        stamp
    } else {
        version_dir.to_path_buf()
    };
    modified_within(&stamp, now, KEEP_USED_FOR)
}

pub(super) fn lock_name(registry_id: &str) -> String {
    format!("install-{registry_id}")
}
