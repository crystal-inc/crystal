//! Unpacking and verifying the runtime tree.
//!
//! The published archive holds exactly `bin/node`, the `bin/npm` and `bin/npx` launchers and
//! npm under `lib/node_modules/npm/` — the official Node layout, without symlinks. Its identity
//! is the tree digest pinned in the catalog: a sha256 over one line per regular file,
//! `<path>\t<x|->\t<sha256>\n` in byte order of the path. `nodeRuntime.ts` computes the same digest
//! when it builds the archive, so a tree that verifies is byte-for-byte the published one.
use crate::local_ai::downloads::disk::{file_digest, io_error, private_directory};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, HashSet},
    fs,
    io::Read,
    os::unix::fs::PermissionsExt,
    path::{Component, Path, PathBuf},
};

pub const NODE: &str = "bin/node";
const MAX_ENTRIES: usize = 4096;
/// The archive is xz (`xz -9e`, a 64 MiB dictionary). The decoder refuses anything needing
/// more memory than this, so a hostile header cannot make it allocate without bound.
const DECODER_MEMORY_LIMIT: u64 = 128 * 1024 * 1024;

fn unsafe_archive() -> String {
    "NODE_RUNTIME_UNSAFE_ARCHIVE".into()
}
fn integrity() -> String {
    "NODE_RUNTIME_INTEGRITY_FAILED".into()
}

fn allowed(path: &Path) -> bool {
    if !path
        .components()
        .all(|part| matches!(part, Component::Normal(_)))
    {
        return false;
    }
    // Archivers write directories as `bin/`; compare the normalized path.
    let normalized: PathBuf = path.components().collect();
    let Some(text) = normalized.to_str() else {
        return false;
    };
    !text.is_empty()
        && text.len() <= 1024
        && ([
            "bin",
            "bin/node",
            "bin/npm",
            "bin/npx",
            "lib",
            "lib/node_modules",
        ]
        .contains(&text)
            || text == "lib/node_modules/npm"
            || text.starts_with("lib/node_modules/npm/"))
}

/// Unpack `archive` into the empty `staging` directory, refusing anything but the expected
/// regular files and directories. `write` accounts every byte against the reservation.
pub fn stage(
    archive: &Path,
    staging: &Path,
    installed_bytes: u64,
    mut write: impl FnMut(&mut fs::File, &[u8]) -> Result<(), String>,
) -> Result<(), String> {
    let decoder = liblzma::stream::Stream::new_stream_decoder(DECODER_MEMORY_LIMIT, 0)
        .map_err(|_| unsafe_archive())?;
    let mut archive = tar::Archive::new(liblzma::read::XzDecoder::new_stream(
        fs::File::open(archive).map_err(io_error)?,
        decoder,
    ));
    let mut paths = HashSet::new();
    let mut total = 0u64;
    for entry in archive.entries().map_err(|_| unsafe_archive())? {
        let mut entry = entry.map_err(|_| unsafe_archive())?;
        let path = entry.path().map_err(|_| unsafe_archive())?.into_owned();
        let kind = entry.header().entry_type();
        if !allowed(&path)
            || !paths.insert(path.clone())
            || paths.len() > MAX_ENTRIES
            || !(kind.is_file() || kind.is_dir())
        {
            return Err(unsafe_archive());
        }
        total = total.checked_add(entry.size()).ok_or_else(unsafe_archive)?;
        if total > installed_bytes {
            return Err(unsafe_archive());
        }
        let destination = staging.join(&path);
        if kind.is_dir() {
            private_directory(&destination)?;
            continue;
        }
        private_directory(destination.parent().ok_or_else(unsafe_archive)?)?;
        let mut output = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&destination)
            .map_err(io_error)?;
        let mut buffer = [0; 64 * 1024];
        loop {
            let count = entry.read(&mut buffer).map_err(|_| unsafe_archive())?;
            if count == 0 {
                break;
            }
            write(&mut output, &buffer[..count])?;
        }
        // No per-file fsync: on macOS it is a full flush (~10 ms) for each of ~2,000 files. A
        // tree torn by a crash never runs — it fails verification and is installed again.
        let executable = entry.header().mode().map_err(|_| unsafe_archive())? & 0o111 != 0;
        fs::set_permissions(
            &destination,
            fs::Permissions::from_mode(if executable { 0o755 } else { 0o644 }),
        )
        .map_err(io_error)?;
    }
    if total != installed_bytes {
        return Err(unsafe_archive());
    }
    Ok(())
}

/// The digest of the tree rooted at `root`, and its total file size. Any entry that is neither a
/// regular file nor a directory (a symlink, say) fails the tree.
pub fn tree_digest(root: &Path) -> Result<(String, u64), String> {
    let mut files = BTreeMap::<String, (bool, PathBuf)>::new();
    let mut pending = vec![root.to_path_buf()];
    while let Some(directory) = pending.pop() {
        for entry in fs::read_dir(&directory).map_err(|_| integrity())? {
            let path = entry.map_err(|_| integrity())?.path();
            // Finder writes folder metadata wherever someone looks; nothing ever reads it.
            if path.file_name().is_some_and(|name| name == ".DS_Store") {
                continue;
            }
            let metadata = fs::symlink_metadata(&path).map_err(|_| integrity())?;
            if metadata.is_dir() {
                pending.push(path);
                continue;
            }
            if !metadata.is_file() || files.len() >= MAX_ENTRIES {
                return Err(integrity());
            }
            let relative = path
                .strip_prefix(root)
                .map_err(|_| integrity())?
                .to_str()
                .ok_or_else(integrity)?
                .to_owned();
            files.insert(relative, (metadata.permissions().mode() & 0o111 != 0, path));
        }
    }
    let mut digest = Sha256::new();
    let mut bytes = 0u64;
    for (relative, (executable, path)) in files {
        bytes = bytes
            .checked_add(fs::metadata(&path).map_err(|_| integrity())?.len())
            .ok_or_else(integrity)?;
        digest.update(format!(
            "{relative}\t{}\t{}\n",
            if executable { "x" } else { "-" },
            file_digest(&path)?
        ));
    }
    Ok((hex::encode(digest.finalize()), bytes))
}

/// The tree is exactly the pinned one, and its `node` carries the expected signature.
pub fn verify(
    root: &Path,
    tree_sha256: &str,
    installed_bytes: u64,
    team: Option<&str>,
) -> Result<(), String> {
    if !fs::symlink_metadata(root).is_ok_and(|m| m.is_dir() && !m.file_type().is_symlink()) {
        return Err(integrity());
    }
    if tree_digest(root)? != (tree_sha256.to_owned(), installed_bytes) {
        return Err(integrity());
    }
    if let Some(team) = team {
        crate::local_ai::downloads::signature::verify_team(&[root.join(NODE)], team)?;
    }
    Ok(())
}

#[cfg(test)]
pub(super) mod fixture {
    use sha2::{Digest, Sha256};

    pub fn xz(bytes: &[u8]) -> Vec<u8> {
        let mut encoder = liblzma::write::XzEncoder::new(Vec::new(), 6);
        std::io::Write::write_all(&mut encoder, bytes).unwrap();
        encoder.finish().unwrap()
    }

    /// An archive of the published layout, its tree digest and installed size.
    pub fn archive(files: &[(&str, &[u8], bool)]) -> (Vec<u8>, String, u64) {
        let mut tar = tar::Builder::new(Vec::new());
        // Directory entries as bsdtar writes them, with a trailing slash.
        for directory in ["bin/", "lib/", "lib/node_modules/", "lib/node_modules/npm/"] {
            let mut header = tar::Header::new_ustar();
            header.set_entry_type(tar::EntryType::Directory);
            header.set_path(directory).unwrap();
            header.set_size(0);
            header.set_mode(0o755);
            header.set_cksum();
            tar.append(&header, std::io::empty()).unwrap();
        }
        for (path, bytes, executable) in files {
            let mut header = tar::Header::new_gnu();
            header.set_size(bytes.len() as u64);
            header.set_mode(if *executable { 0o755 } else { 0o644 });
            header.set_cksum();
            tar.append_data(&mut header, path, *bytes).unwrap();
        }
        let archive = xz(&tar.into_inner().unwrap());
        let mut sorted: Vec<_> = files.to_vec();
        sorted.sort_by(|a, b| a.0.cmp(b.0));
        let mut digest = Sha256::new();
        for (path, bytes, executable) in &sorted {
            digest.update(format!(
                "{path}\t{}\t{}\n",
                if *executable { "x" } else { "-" },
                hex::encode(Sha256::digest(bytes))
            ));
        }
        let size = files.iter().map(|(_, bytes, _)| bytes.len() as u64).sum();
        (archive, hex::encode(digest.finalize()), size)
    }

    pub const NODE: &[u8] = b"#!/bin/sh\nexit 0\n";
    pub fn runtime_files() -> Vec<(&'static str, &'static [u8], bool)> {
        vec![
            ("bin/node", NODE, true),
            ("bin/npm", b"#!/usr/bin/env node\n", true),
            ("lib/node_modules/npm/bin/npm-cli.js", b"cli", false),
            (
                "lib/node_modules/npm/npmrc",
                b"prefix=${HOME}/.local\n",
                false,
            ),
        ]
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn stage_archive(bytes: &[u8], installed: u64) -> (tempfile::TempDir, Result<(), String>) {
        let directory = tempfile::tempdir().unwrap();
        let archive = directory.path().join("archive");
        fs::write(&archive, bytes).unwrap();
        let staging = directory.path().join("staging");
        fs::create_dir(&staging).unwrap();
        let result = stage(&archive, &staging, installed, |file, bytes| {
            use std::io::Write;
            file.write_all(bytes).map_err(io_error)
        });
        (directory, result)
    }

    #[test]
    fn a_staged_archive_verifies_against_its_pinned_tree() {
        let (archive, tree, size) = fixture::archive(&fixture::runtime_files());
        let (directory, result) = stage_archive(&archive, size);
        result.unwrap();
        let staging = directory.path().join("staging");
        verify(&staging, &tree, size, None).unwrap();
        assert_eq!(
            fs::metadata(staging.join(NODE))
                .unwrap()
                .permissions()
                .mode()
                & 0o777,
            0o755
        );
        // Any change to a file, its mode or the set of files breaks the pin.
        fs::write(staging.join("lib/node_modules/npm/bin/npm-cli.js"), b"CLI").unwrap();
        assert!(verify(&staging, &tree, size, None).is_err());
        fs::write(staging.join("lib/node_modules/npm/bin/npm-cli.js"), b"cli").unwrap();
        verify(&staging, &tree, size, None).unwrap();
        fs::set_permissions(staging.join("bin/npm"), fs::Permissions::from_mode(0o644)).unwrap();
        assert!(verify(&staging, &tree, size, None).is_err());
        fs::set_permissions(staging.join("bin/npm"), fs::Permissions::from_mode(0o755)).unwrap();
        std::os::unix::fs::symlink("/bin/sh", staging.join("bin/sh")).unwrap();
        assert!(verify(&staging, &tree, size, None).is_err());
    }

    /// `nodeRuntime.ts` computes the digest the catalog pins; both must agree exactly
    /// (its test pins the same value for the same tree).
    #[test]
    fn the_tree_digest_matches_the_publishing_script() {
        let (archive, tree, size) = fixture::archive(&fixture::runtime_files());
        let (directory, result) = stage_archive(&archive, size);
        result.unwrap();
        let digest = tree_digest(&directory.path().join("staging")).unwrap();
        assert_eq!(
            digest,
            (
                "c5cb30441cc831357acafd125bafe6517c47fe7708319e2047c6c3e04ce2c58f".to_owned(),
                62
            )
        );
        assert_eq!(digest.0, tree);
    }

    #[test]
    fn refuses_paths_outside_the_runtime_layout() {
        // (`tar::Builder` itself refuses to write `..`; `allowed` accepts only normal components.)
        for path in [
            "include/node.h",
            "bin/corepack",
            "lib/node_modules/corepack/x.js",
            "README.md",
        ] {
            let mut files = fixture::runtime_files();
            files.push((path, b"x", false));
            let (archive, _, size) = fixture::archive(&files);
            let (_directory, result) = stage_archive(&archive, size);
            assert_eq!(result, Err(unsafe_archive()), "{path}");
        }
    }

    #[test]
    fn refuses_links_and_a_size_other_than_the_pinned_one() {
        let (archive, _, size) = fixture::archive(&fixture::runtime_files());
        assert_eq!(stage_archive(&archive, size - 1).1, Err(unsafe_archive()));
        assert_eq!(stage_archive(&archive, size + 1).1, Err(unsafe_archive()));

        let mut tar = tar::Builder::new(Vec::new());
        let mut header = tar::Header::new_gnu();
        header.set_entry_type(tar::EntryType::Symlink);
        header.set_size(0);
        header.set_cksum();
        tar.append_link(
            &mut header,
            "bin/npm",
            "../lib/node_modules/npm/bin/npm-cli.js",
        )
        .unwrap();
        assert_eq!(
            stage_archive(&fixture::xz(&tar.into_inner().unwrap()), 0).1,
            Err(unsafe_archive())
        );
    }
}
