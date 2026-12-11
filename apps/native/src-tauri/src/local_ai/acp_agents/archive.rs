//! Sniff and safely unpack a registry archive.
//!
//! The archive is untrusted. Only regular files, directories and relative links that stay
//! inside the root are created, every file with `create_new`, and nothing is ever written
//! below a path component that is a link. The size and entry count are bounded.
use super::plan::RelativeCmd;
use crate::local_ai::downloads::disk::io_error;
use std::fs;
use std::io::Read;
use std::os::unix::fs::{symlink, OpenOptionsExt, PermissionsExt};
use std::path::{Component, Path, PathBuf};

const UNSAFE: &str = "LOCAL_AI_AGENT_ARCHIVE_UNSAFE";
const TOO_LARGE: &str = "LOCAL_AI_AGENT_ARCHIVE_TOO_LARGE";
const UNSUPPORTED: &str = "LOCAL_AI_AGENT_ARCHIVE_UNSUPPORTED";
const MISSING: &str = "LOCAL_AI_AGENT_COMMAND_MISSING";
const MAX_ENTRY_PATH: usize = 1024;
const S_IFMT: u32 = 0o170000;
const S_IFREG: u32 = 0o100000;
const S_IFDIR: u32 = 0o040000;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    TarGz,
    Zip,
    /// A single native executable (or script) saved as the command's file name.
    Executable,
}

#[derive(Debug, Clone, Copy)]
pub struct Limits {
    pub max_bytes: u64,
    pub max_entries: usize,
}
impl Limits {
    /// Installed size and entry count of a registry agent.
    pub const AGENT: Self = Self {
        max_bytes: 2 * 1024 * 1024 * 1024,
        max_entries: 20_000,
    };
}

/// The kind of a downloaded file from its first bytes: registry URLs carry queries and often
/// no extension.
pub fn sniff(path: &Path) -> Result<Kind, String> {
    let mut head = Vec::new();
    fs::File::open(path)
        .and_then(|file| file.take(4).read_to_end(&mut head))
        .map_err(io_error)?;
    match head.as_slice() {
        [0x1f, 0x8b, ..] => Ok(Kind::TarGz),
        [b'P', b'K', 3, 4] => Ok(Kind::Zip),
        [0xcf, 0xfa, 0xed, 0xfe] | [0xca, 0xfe, 0xba, 0xbe] | [b'#', b'!', ..] => {
            Ok(Kind::Executable)
        }
        _ => Err(UNSUPPORTED.into()),
    }
}

/// Unpacks `archive` into `root` and returns the absolute, resolved path of `cmd`.
pub fn extract(
    archive: &Path,
    kind: Kind,
    root: &Path,
    cmd: &RelativeCmd,
    limits: Limits,
) -> Result<PathBuf, String> {
    fs::create_dir_all(root).map_err(io_error)?;
    let root = fs::canonicalize(root).map_err(io_error)?;
    let mut tree = Tree {
        root,
        limits,
        entries: 0,
        bytes: 0,
    };
    match kind {
        Kind::TarGz => unpack_tar(archive, &mut tree)?,
        Kind::Zip => unpack_zip(archive, &mut tree)?,
        Kind::Executable => {
            let mut parts = cmd.as_path().components();
            let (Some(Component::Normal(name)), None) = (parts.next(), parts.next()) else {
                return Err(UNSAFE.into());
            };
            let mut source = fs::File::open(archive).map_err(io_error)?;
            tree.count()?;
            tree.file(Path::new(name), true, &mut source)?;
        }
    }
    resolve_command(&tree.root, cmd)
}

struct Tree {
    root: PathBuf,
    limits: Limits,
    entries: usize,
    bytes: u64,
}
impl Tree {
    fn count(&mut self) -> Result<(), String> {
        self.entries += 1;
        if self.entries > self.limits.max_entries {
            return Err(TOO_LARGE.into());
        }
        Ok(())
    }

    /// An entry name as a relative path of normal components. `.` parts are dropped.
    fn clean(name: &Path) -> Result<PathBuf, String> {
        if name.as_os_str().len() > MAX_ENTRY_PATH {
            return Err(UNSAFE.into());
        }
        let mut clean = PathBuf::new();
        for component in name.components() {
            match component {
                Component::Normal(part) => clean.push(part),
                Component::CurDir => {}
                _ => return Err(UNSAFE.into()),
            }
        }
        Ok(clean)
    }

    /// Makes `relative` (and each directory above it) exist as a real directory. A link, a
    /// file or anything else on the way is refused, so nothing is written through a link.
    fn directories(&self, relative: &Path) -> Result<PathBuf, String> {
        let mut path = self.root.clone();
        for component in relative.components() {
            path.push(component);
            match fs::symlink_metadata(&path) {
                Ok(metadata) if metadata.file_type().is_dir() => {}
                Ok(_) => return Err(UNSAFE.into()),
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                    fs::create_dir(&path).map_err(io_error)?;
                }
                Err(error) => return Err(io_error(error)),
            }
        }
        Ok(path)
    }

    fn directory(&self, relative: &Path) -> Result<(), String> {
        self.directories(relative).map(|_| ())
    }

    fn file(
        &mut self,
        relative: &Path,
        executable: bool,
        data: &mut impl Read,
    ) -> Result<(), String> {
        let name = relative.file_name().ok_or(UNSAFE)?;
        let parent = self.directories(relative.parent().unwrap_or(Path::new("")))?;
        let mode = if executable { 0o755 } else { 0o644 };
        let mut file = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .custom_flags(libc::O_NOFOLLOW)
            .mode(mode)
            .open(parent.join(name))
            .map_err(|error| match error.kind() {
                std::io::ErrorKind::AlreadyExists => UNSAFE.to_owned(),
                _ => io_error(error),
            })?;
        // The process umask may have stripped bits from the creation mode.
        file.set_permissions(fs::Permissions::from_mode(mode))
            .map_err(io_error)?;
        let remaining = self.limits.max_bytes - self.bytes;
        let copied = std::io::copy(&mut data.take(remaining + 1), &mut file).map_err(io_error)?;
        if copied > remaining {
            return Err(TOO_LARGE.into());
        }
        self.bytes += copied;
        Ok(())
    }

    /// A link is kept only when it is relative and can never lead out of the tree. Its target
    /// may climb with leading `..` parts but never after a name, so no chain of links can add
    /// up to an escape (`s -> .` then `t -> s/..`).
    fn link(&self, relative: &Path, target: &Path) -> Result<(), String> {
        let mut depth = relative.components().count().saturating_sub(1);
        let mut climbing = true;
        let mut has_part = false;
        for component in target.components() {
            has_part = true;
            match component {
                Component::ParentDir if climbing => {
                    depth = depth.checked_sub(1).ok_or(UNSAFE)?;
                }
                Component::Normal(_) => climbing = false,
                Component::CurDir => {}
                _ => return Err(UNSAFE.into()),
            }
        }
        if !has_part || target.as_os_str().len() > MAX_ENTRY_PATH {
            return Err(UNSAFE.into());
        }
        let name = relative.file_name().ok_or(UNSAFE)?;
        let parent = self.directories(relative.parent().unwrap_or(Path::new("")))?;
        symlink(target, parent.join(name)).map_err(|error| match error.kind() {
            std::io::ErrorKind::AlreadyExists => UNSAFE.to_owned(),
            _ => io_error(error),
        })
    }
}

fn unpack_tar(archive: &Path, tree: &mut Tree) -> Result<(), String> {
    let file = fs::File::open(archive).map_err(io_error)?;
    let mut tar = tar::Archive::new(flate2::read::GzDecoder::new(file));
    for entry in tar.entries().map_err(|_| UNSUPPORTED)? {
        let mut entry = entry.map_err(|_| UNSUPPORTED)?;
        let kind = entry.header().entry_type();
        if kind.is_pax_global_extensions() {
            continue;
        }
        tree.count()?;
        let relative = Tree::clean(&entry.path().map_err(|_| UNSAFE)?)?;
        if kind.is_dir() {
            tree.directory(&relative)?;
        } else if kind.is_file() {
            let executable = entry.header().mode().map_err(|_| UNSAFE)? & 0o111 != 0;
            tree.file(&relative, executable, &mut entry)?;
        } else if kind.is_symlink() {
            let target = entry
                .link_name()
                .map_err(|_| UNSAFE)?
                .ok_or(UNSAFE)?
                .into_owned();
            tree.link(&relative, &target)?;
        } else {
            return Err(UNSAFE.into());
        }
    }
    Ok(())
}

fn unpack_zip(archive: &Path, tree: &mut Tree) -> Result<(), String> {
    let file = fs::File::open(archive).map_err(io_error)?;
    let mut zip = zip::ZipArchive::new(file).map_err(|_| UNSUPPORTED)?;
    if zip.len() > tree.limits.max_entries {
        return Err(TOO_LARGE.into());
    }
    for index in 0..zip.len() {
        let mut entry = zip.by_index(index).map_err(|_| UNSUPPORTED)?;
        tree.count()?;
        let name = entry.name().map_err(|_| UNSAFE)?.into_owned();
        let relative = Tree::clean(Path::new(&name))?;
        let mode = entry.unix_mode();
        // Links and special files carry their type in the unix mode.
        match mode.map(|m| m & S_IFMT) {
            None | Some(0) | Some(S_IFREG) | Some(S_IFDIR) => {}
            Some(_) => return Err(UNSAFE.into()),
        }
        if entry.is_dir() {
            tree.directory(&relative)?;
        } else {
            let executable = mode.is_some_and(|m| m & 0o111 != 0);
            tree.file(&relative, executable, &mut entry)?;
        }
    }
    Ok(())
}

/// `cmd` inside `root`, following the tree's own links. It must be a regular file; one that
/// lost its execute bit in the archive is made executable.
fn resolve_command(root: &Path, cmd: &RelativeCmd) -> Result<PathBuf, String> {
    let resolved = fs::canonicalize(root.join(cmd.as_path())).map_err(|_| MISSING)?;
    if !resolved.starts_with(root) {
        return Err(MISSING.into());
    }
    let metadata = fs::metadata(&resolved).map_err(|_| MISSING)?;
    if !metadata.is_file() {
        return Err(MISSING.into());
    }
    if metadata.permissions().mode() & 0o111 == 0 {
        fs::set_permissions(&resolved, fs::Permissions::from_mode(0o755)).map_err(io_error)?;
    }
    Ok(resolved)
}

#[cfg(test)]
mod tests {
    use super::*;
    use flate2::{write::GzEncoder, Compression};
    use std::fs;
    use std::io::Write;
    use std::os::unix::fs::PermissionsExt;

    const UNSAFE: &str = "LOCAL_AI_AGENT_ARCHIVE_UNSAFE";
    const TOO_LARGE: &str = "LOCAL_AI_AGENT_ARCHIVE_TOO_LARGE";
    const MISSING: &str = "LOCAL_AI_AGENT_COMMAND_MISSING";
    const LIMITS: Limits = Limits {
        max_bytes: 1 << 20,
        max_entries: 100,
    };

    fn cmd(value: &str) -> RelativeCmd {
        RelativeCmd::new(value).unwrap()
    }

    /// Authors tar entries `tar::Builder` would refuse: the name and link are raw bytes.
    fn tar_gz(entries: &[(&str, tar::EntryType, &str, &[u8], u32)]) -> Vec<u8> {
        let mut builder = tar::Builder::new(GzEncoder::new(Vec::new(), Compression::default()));
        for (path, kind, link, data, mode) in entries {
            let mut header = tar::Header::new_gnu();
            header.set_entry_type(*kind);
            header.set_mode(*mode);
            header.set_size(data.len() as u64);
            header.as_mut_bytes()[..100].fill(0);
            header.as_mut_bytes()[..path.len()].copy_from_slice(path.as_bytes());
            header.as_mut_bytes()[157..157 + link.len()].copy_from_slice(link.as_bytes());
            header.set_cksum();
            builder.append(&header, *data).unwrap();
        }
        builder.into_inner().unwrap().finish().unwrap()
    }
    fn file(
        path: &'static str,
    ) -> (
        &'static str,
        tar::EntryType,
        &'static str,
        &'static [u8],
        u32,
    ) {
        (path, tar::EntryType::Regular, "", b"#!/bin/sh\n", 0o755)
    }
    fn link(
        path: &'static str,
        target: &'static str,
    ) -> (
        &'static str,
        tar::EntryType,
        &'static str,
        &'static [u8],
        u32,
    ) {
        (path, tar::EntryType::Symlink, target, b"", 0o777)
    }
    fn zip_of(build: impl FnOnce(&mut zip::ZipWriter<std::io::Cursor<Vec<u8>>>)) -> Vec<u8> {
        let mut writer = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
        build(&mut writer);
        writer.finish().unwrap().into_inner()
    }
    fn zip_options(mode: u32) -> zip::write::SimpleFileOptions {
        zip::write::SimpleFileOptions::default().unix_permissions(mode)
    }
    /// `<base>/archive` and an extraction root `<base>/root` beside it.
    fn setup(bytes: &[u8]) -> (tempfile::TempDir, PathBuf, PathBuf) {
        let base = tempfile::tempdir().unwrap();
        let archive = base.path().join("archive");
        fs::write(&archive, bytes).unwrap();
        let root = base.path().join("root");
        (base, archive, root)
    }
    fn outside_is_untouched(base: &Path) {
        let names: Vec<_> = fs::read_dir(base)
            .unwrap()
            .map(|e| e.unwrap().file_name())
            .collect();
        assert_eq!(names.len(), 2, "only the archive and the root: {names:?}");
    }

    #[test]
    fn refuses_every_entry_that_could_escape_the_extraction_root() {
        let tar_cases: Vec<(&str, Vec<u8>)> = vec![
            ("parent path", tar_gz(&[file("../evil")])),
            ("nested parent path", tar_gz(&[file("a/../../evil")])),
            (
                "absolute path",
                tar_gz(&[file("/tmp/crystal-acp-archive-test-abs")]),
            ),
            ("absolute link", tar_gz(&[link("l", "/etc")])),
            ("escaping link", tar_gz(&[link("l", "../../x")])),
            (
                "link dotdot after a name",
                tar_gz(&[link("l", "a/../../x")]),
            ),
            (
                "link through a self link",
                tar_gz(&[link("s", "."), link("t", "s/..")]),
            ),
            ("deep link escaping", tar_gz(&[link("d/l", "../..")])),
            (
                "hardlink",
                tar_gz(&[("h", tar::EntryType::Link, "target", b"", 0o644)]),
            ),
            (
                "character device",
                tar_gz(&[("dev", tar::EntryType::Char, "", b"", 0o644)]),
            ),
            (
                "fifo",
                tar_gz(&[("fifo", tar::EntryType::Fifo, "", b"", 0o644)]),
            ),
            (
                "file under an extracted link",
                tar_gz(&[
                    ("sub", tar::EntryType::Directory, "", b"", 0o755),
                    link("l", "sub"),
                    file("l/payload"),
                ]),
            ),
            (
                "file under a link to the root",
                tar_gz(&[link("up", "."), file("up/payload")]),
            ),
            ("duplicate file", tar_gz(&[file("x"), file("x")])),
        ];
        for (name, bytes) in tar_cases {
            let (base, archive, root) = setup(&bytes);
            let result = extract(&archive, Kind::TarGz, &root, &cmd("x"), LIMITS);
            assert_eq!(result, Err(UNSAFE.into()), "{name}");
            assert!(!base.path().join("evil").exists(), "{name}");
            assert!(!Path::new("/tmp/crystal-acp-archive-test-abs").exists());
            outside_is_untouched(base.path());
        }

        let zip_cases: Vec<(&str, Vec<u8>)> = vec![
            (
                "zip parent path",
                zip_of(|z| {
                    z.start_file("../x", zip_options(0o755)).unwrap();
                    z.write_all(b"x").unwrap();
                }),
            ),
            (
                "zip absolute path",
                zip_of(|z| {
                    z.start_file("/tmp/crystal-acp-archive-test-abs", zip_options(0o755))
                        .unwrap();
                    z.write_all(b"x").unwrap();
                }),
            ),
            (
                "zip symlink",
                zip_of(|z| z.add_symlink("l", "target", zip_options(0o777)).unwrap()),
            ),
        ];
        for (name, bytes) in zip_cases {
            let (base, archive, root) = setup(&bytes);
            let result = extract(&archive, Kind::Zip, &root, &cmd("x"), LIMITS);
            assert_eq!(result, Err(UNSAFE.into()), "{name}");
            assert!(!Path::new("/tmp/crystal-acp-archive-test-abs").exists());
            outside_is_untouched(base.path());
        }
    }

    #[test]
    fn extracts_tar_gz_zip_and_raw_executables_and_resolves_the_command() {
        let bytes = tar_gz(&[
            ("dist-package/", tar::EntryType::Directory, "", b"", 0o755),
            file("dist-package/cursor-agent"),
            (
                "dist-package/data.txt",
                tar::EntryType::Regular,
                "",
                b"data",
                0o644,
            ),
            ("bin/", tar::EntryType::Directory, "", b"", 0o755),
            link("bin/agent", "../dist-package/cursor-agent"),
        ]);
        let (base, archive, root) = setup(&bytes);
        let found = extract(&archive, Kind::TarGz, &root, &cmd("bin/agent"), LIMITS).unwrap();
        let canonical = fs::canonicalize(&root).unwrap();
        assert_eq!(found, canonical.join("dist-package/cursor-agent"));
        assert_eq!(
            fs::metadata(&found).unwrap().permissions().mode() & 0o777,
            0o755
        );
        assert_eq!(
            fs::metadata(root.join("dist-package/data.txt"))
                .unwrap()
                .permissions()
                .mode()
                & 0o777,
            0o644
        );
        assert!(fs::symlink_metadata(root.join("bin/agent"))
            .unwrap()
            .file_type()
            .is_symlink());
        drop(base);

        let bytes = zip_of(|z| {
            z.start_file("./opencode", zip_options(0o755)).unwrap();
            z.write_all(b"\xcf\xfa\xed\xfe binary").unwrap();
        });
        let (_base, archive, root) = setup(&bytes);
        assert_eq!(sniff(&archive), Ok(Kind::Zip));
        let found = extract(&archive, Kind::Zip, &root, &cmd("./opencode"), LIMITS).unwrap();
        assert_eq!(found, fs::canonicalize(&root).unwrap().join("opencode"));
        assert_eq!(
            fs::metadata(&found).unwrap().permissions().mode() & 0o777,
            0o755
        );

        let (_base, archive, root) = setup(b"\xcf\xfa\xed\xfe raw macho");
        assert_eq!(sniff(&archive), Ok(Kind::Executable));
        let found = extract(&archive, Kind::Executable, &root, &cmd("muse"), LIMITS).unwrap();
        assert_eq!(found, fs::canonicalize(&root).unwrap().join("muse"));
        assert_eq!(
            fs::metadata(&found).unwrap().permissions().mode() & 0o777,
            0o755
        );
        assert_eq!(fs::read(&found).unwrap(), b"\xcf\xfa\xed\xfe raw macho");
        let (_base, archive, root) = setup(b"#!/bin/sh\n");
        assert_eq!(
            extract(&archive, Kind::Executable, &root, &cmd("a/muse"), LIMITS),
            Err(UNSAFE.into())
        );
    }

    #[test]
    fn sniffs_by_content_not_name() {
        for (bytes, expected) in [
            (&b"\x1f\x8b\x08\x00"[..], Ok(Kind::TarGz)),
            (b"PK\x03\x04rest", Ok(Kind::Zip)),
            (b"\xcf\xfa\xed\xfe", Ok(Kind::Executable)),
            (b"\xca\xfe\xba\xbe", Ok(Kind::Executable)),
            (b"#!/usr/bin/env node\n", Ok(Kind::Executable)),
            (
                b"BZh91AY&SY",
                Err("LOCAL_AI_AGENT_ARCHIVE_UNSUPPORTED".to_owned()),
            ),
            (
                b"random bytes",
                Err("LOCAL_AI_AGENT_ARCHIVE_UNSUPPORTED".to_owned()),
            ),
            (b"", Err("LOCAL_AI_AGENT_ARCHIVE_UNSUPPORTED".to_owned())),
        ] {
            let (_base, archive, _root) = setup(bytes);
            // A misleading name does not matter: only the bytes do.
            let named = archive.with_file_name("agent.tar.gz");
            fs::rename(&archive, &named).unwrap();
            assert_eq!(sniff(&named), expected, "{bytes:?}");
        }
    }

    #[test]
    fn bounds_entries_and_bytes() {
        let bytes = tar_gz(&[file("a"), file("b"), file("c"), file("d")]);
        let (_base, archive, root) = setup(&bytes);
        let limits = Limits {
            max_entries: 3,
            ..LIMITS
        };
        assert_eq!(
            extract(&archive, Kind::TarGz, &root, &cmd("a"), limits),
            Err(TOO_LARGE.into())
        );

        let big = vec![7u8; 4096];
        let bytes = tar_gz(&[("big", tar::EntryType::Regular, "", &big, 0o755)]);
        let (_base, archive, root) = setup(&bytes);
        let limits = Limits {
            max_bytes: 1000,
            ..LIMITS
        };
        assert_eq!(
            extract(&archive, Kind::TarGz, &root, &cmd("big"), limits),
            Err(TOO_LARGE.into())
        );
        let bytes = zip_of(|z| {
            z.start_file("big", zip_options(0o755)).unwrap();
            z.write_all(&big).unwrap();
        });
        let (_base, archive, root) = setup(&bytes);
        assert_eq!(
            extract(&archive, Kind::Zip, &root, &cmd("big"), limits),
            Err(TOO_LARGE.into())
        );
        let (_base, archive, root) = setup(&big);
        assert_eq!(
            extract(&archive, Kind::Executable, &root, &cmd("big"), limits),
            Err(TOO_LARGE.into())
        );
    }

    #[test]
    fn reports_a_missing_or_non_executable_command() {
        let bytes = tar_gz(&[
            file("present"),
            ("plain", tar::EntryType::Regular, "", b"data", 0o644),
            ("dir/", tar::EntryType::Directory, "", b"", 0o755),
            link("dangling", "nowhere"),
        ]);
        let (_base, archive, root) = setup(&bytes);
        for missing in ["absent", "dir", "dangling", "present/inside"] {
            assert_eq!(
                extract(
                    &archive,
                    Kind::TarGz,
                    &root.join(missing.replace('/', "-")),
                    &cmd(missing),
                    LIMITS
                ),
                Err(MISSING.into()),
                "{missing}"
            );
        }
        // A file that lost its execute bit in the archive is repaired.
        let found = extract(
            &archive,
            Kind::TarGz,
            &root.join("fresh"),
            &cmd("plain"),
            LIMITS,
        )
        .unwrap();
        assert_eq!(
            fs::metadata(found).unwrap().permissions().mode() & 0o777,
            0o755
        );
    }
}
