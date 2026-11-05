//! Installations that already passed full integrity and signature verification.
//!
//! Handing a provider CLI to the helper verifies it completely: every file of a Codex package
//! (≈440 MB) and the Claude executable (≈280 MB) are hashed and code-signed. The relay hands the
//! bindings over before EVERY on-device agent request, so repeating that work per request made
//! each request wait seconds (≈10 s in a debug build) behind one serialized refresh, and a chat's
//! event stream queued behind them.
//!
//! Owner: `validate_installed`. Validity: a verdict holds only while every file and directory of
//! the verified installation keeps the identity it had when it was verified — device, inode, type,
//! mode, link count, size, and modification and status-change times. Any write, replacement,
//! rename, chmod or added/removed entry changes one of them (a write always moves `ctime`), and the
//! next check verifies in full again. Only a success is remembered, and only when the installation
//! did not change while it was being verified. Capacity: one verdict per executable path, at most
//! `MAX_VERDICTS` (installed versions are few; past the bound every verdict is dropped).
use std::{
    collections::HashMap,
    fs,
    os::unix::fs::MetadataExt,
    path::{Path, PathBuf},
    sync::Mutex,
};

const MAX_VERDICTS: usize = 32;
/// More entries than any qualified package holds; a larger tree is verified every time.
const MAX_FINGERPRINT_ENTRIES: usize = 4096;

#[derive(Clone, Debug, PartialEq, Eq)]
struct Identity {
    path: PathBuf,
    dev: u64,
    ino: u64,
    mode: u32,
    nlink: u64,
    size: u64,
    mtime: (i64, i64),
    ctime: (i64, i64),
}

fn identity(path: &Path) -> Option<Identity> {
    let metadata = fs::symlink_metadata(path).ok()?;
    Some(Identity {
        path: path.to_path_buf(),
        dev: metadata.dev(),
        ino: metadata.ino(),
        mode: metadata.mode(),
        nlink: metadata.nlink(),
        size: metadata.len(),
        mtime: (metadata.mtime(), metadata.mtime_nsec()),
        ctime: (metadata.ctime(), metadata.ctime_nsec()),
    })
}

fn is_directory(identity: &Identity) -> bool {
    identity.mode & libc::S_IFMT as u32 == libc::S_IFDIR as u32
}

/// The identities of everything under `root` (itself included), in a stable order; `None` when
/// any of it cannot be read or the tree is unexpectedly large.
fn fingerprint(root: &Path) -> Option<Vec<Identity>> {
    let top = identity(root)?;
    let mut pending = if is_directory(&top) {
        vec![root.to_path_buf()]
    } else {
        Vec::new()
    };
    let mut entries = vec![top];
    while let Some(directory) = pending.pop() {
        let mut children: Vec<PathBuf> = fs::read_dir(&directory)
            .ok()?
            .map(|entry| entry.map(|entry| entry.path()))
            .collect::<Result<_, _>>()
            .ok()?;
        children.sort();
        for child in children {
            let found = identity(&child)?;
            if is_directory(&found) {
                pending.push(child);
            }
            entries.push(found);
            if entries.len() > MAX_FINGERPRINT_ENTRIES {
                return None;
            }
        }
    }
    entries.sort_by(|a, b| a.path.cmp(&b.path));
    Some(entries)
}

#[derive(Default)]
pub(super) struct VerifiedInstallations {
    verdicts: Mutex<HashMap<PathBuf, (String, Vec<Identity>)>>,
}

impl VerifiedInstallations {
    /// Runs `verify` unless the installation rooted at `root` (holding `executable`, verified for
    /// the artifact `identity`) already passed it and has not changed since.
    pub(super) fn check(
        &self,
        executable: &Path,
        root: &Path,
        artifact_identity: &str,
        verify: impl FnOnce() -> Result<(), String>,
    ) -> Result<(), String> {
        let before = fingerprint(root);
        if let Some(current) = &before {
            let verdicts = self
                .verdicts
                .lock()
                .unwrap_or_else(|error| error.into_inner());
            if verdicts
                .get(executable)
                .is_some_and(|(identity, verified)| {
                    identity == artifact_identity && verified == current
                })
            {
                return Ok(());
            }
        }
        let result = verify();
        let mut verdicts = self
            .verdicts
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        verdicts.remove(executable);
        if result.is_ok() {
            if let Some(verified) =
                before.filter(|before| fingerprint(root).as_ref() == Some(before))
            {
                if verdicts.len() >= MAX_VERDICTS {
                    verdicts.clear();
                }
                verdicts.insert(
                    executable.to_path_buf(),
                    (artifact_identity.to_owned(), verified),
                );
            }
        }
        result
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::Cell;

    fn package() -> (tempfile::TempDir, PathBuf, PathBuf) {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("package");
        fs::create_dir_all(root.join("bin")).unwrap();
        fs::create_dir_all(root.join("resources")).unwrap();
        let executable = root.join("bin/codex");
        fs::write(&executable, b"cli").unwrap();
        fs::write(root.join("resources/lib.dylib"), b"library").unwrap();
        (dir, root, executable)
    }

    #[test]
    fn an_unchanged_installation_is_verified_once() {
        let (_dir, root, executable) = package();
        let verified = VerifiedInstallations::default();
        let runs = Cell::new(0);
        for _ in 0..3 {
            verified
                .check(&executable, &root, "codex-1", || {
                    runs.set(runs.get() + 1);
                    Ok(())
                })
                .unwrap();
        }
        assert_eq!(runs.get(), 1);
    }

    #[test]
    fn any_change_to_the_installation_is_verified_again() {
        let (_dir, root, executable) = package();
        let verified = VerifiedInstallations::default();
        let runs = Cell::new(0);
        let ok = || {
            runs.set(runs.get() + 1);
            Ok(())
        };
        verified.check(&executable, &root, "codex-1", ok).unwrap();
        // Same size, different bytes, in a nested file.
        fs::write(root.join("resources/lib.dylib"), b"LIBRARY").unwrap();
        assert_eq!(
            verified.check(&executable, &root, "codex-1", || Err(
                "PROVIDER_INTEGRITY_FAILED".into()
            )),
            Err("PROVIDER_INTEGRITY_FAILED".into())
        );
        // A failure is never remembered.
        assert!(verified
            .check(&executable, &root, "codex-1", || Err("again".into()))
            .is_err());
        verified.check(&executable, &root, "codex-1", ok).unwrap();
        // An added entry, and another artifact for the same path, verify again too.
        fs::write(root.join("bin/extra"), b"x").unwrap();
        verified.check(&executable, &root, "codex-1", ok).unwrap();
        verified.check(&executable, &root, "codex-2", ok).unwrap();
        assert_eq!(runs.get(), 4);
    }

    #[test]
    fn an_installation_changed_while_it_was_verified_is_not_remembered() {
        let (_dir, root, executable) = package();
        let verified = VerifiedInstallations::default();
        let runs = Cell::new(0);
        let mut change = Some(root.join("resources/lib.dylib"));
        for _ in 0..2 {
            verified
                .check(&executable, &root, "codex-1", || {
                    runs.set(runs.get() + 1);
                    if let Some(path) = change.take() {
                        fs::write(path, b"swapped mid-verify").unwrap();
                    }
                    Ok(())
                })
                .unwrap();
        }
        assert_eq!(runs.get(), 2);
    }
}
