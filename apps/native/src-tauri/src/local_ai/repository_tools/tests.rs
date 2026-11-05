use super::*;
use sha2::{Digest, Sha256};

fn fixture(root: &Path) -> (Artifact, PathBuf) {
    let bytes = b"#!/bin/sh\nprintf 'gh version 2.83.2\\n'\n";
    let artifact = Artifact {
        tool: Tool::Github,
        architecture: "arm64".into(),
        version: "fixture".into(),
        url: "https://github.com/fixture.zip".into(),
        sha256: "unused".into(),
        bytes: 0,
        executable: "bin/gh".into(),
        prefix: "gh_fixture/".into(),
        entries: vec![
            Entry::Directory { path: "bin".into() },
            Entry::File {
                path: "bin/gh".into(),
                sha256: format!("{:x}", Sha256::digest(bytes)),
                bytes: bytes.len() as u64,
                executable: true,
            },
        ],
    };
    let archive = root.join("archive.zip");
    let mut zip = zip::ZipWriter::new(fs::File::create(&archive).unwrap());
    zip.start_file(
        "gh_fixture/bin/gh",
        zip::write::SimpleFileOptions::default().unix_permissions(0o755),
    )
    .unwrap();
    zip.write_all(bytes).unwrap();
    zip.finish().unwrap();
    (artifact, archive)
}

#[test]
fn official_catalog_pins_full_git_and_gh_for_both_macos_architectures() {
    let artifacts: Vec<Artifact> = serde_json::from_str(include_str!("catalog.json")).unwrap();
    assert_eq!(artifacts.len(), 4);
    let mut combinations = HashSet::new();
    for artifact in artifacts {
        assert!(combinations.insert((artifact.tool.name(), artifact.architecture.clone())));
        assert_eq!(artifact.sha256.len(), 64);
        assert!(artifact.bytes > 1024 * 1024 && artifact.bytes < MAX_EXPANDED);
        let parsed = url::Url::parse(&artifact.url).unwrap();
        assert_eq!(parsed.scheme(), "https");
        assert_eq!(parsed.host_str(), Some("github.com"));
        assert!(!artifact.url.contains("latest"));
        assert!(artifact.entries.len() < MAX_ENTRIES);
        let mut expanded = 0;
        for entry in &artifact.entries {
            assert!(safe_relative(Path::new(entry.path())));
            if let Entry::File { sha256, bytes, .. } = entry {
                assert_eq!(sha256.len(), 64);
                expanded += bytes;
            }
            if let Entry::Symlink { target, .. } = entry {
                assert!(safe_relative(Path::new(target)));
                assert_eq!(Path::new(target).components().count(), 1);
            }
        }
        assert!(expanded < MAX_EXPANDED);
        if artifact.tool == Tool::Git {
            for path in [
                "bin/git",
                "libexec/git-core/git-remote-http",
                "libexec/git-core/git-remote-https",
                "share/git-core/templates",
            ] {
                assert!(artifact.entries.iter().any(|entry| entry.path() == path));
            }
            assert!(artifact
                .url
                .starts_with("https://github.com/desktop/dugite-native/releases/download/"));
        } else {
            assert!(artifact
                .url
                .starts_with("https://github.com/cli/cli/releases/download/v2.83.2/"));
        }
    }
}

#[test]
fn zip_extraction_and_pinned_installed_checksum_reject_tampering_and_added_files() {
    let temporary = tempfile::tempdir().unwrap();
    let (artifact, archive) = fixture(temporary.path());
    let root = temporary.path().join("runtime");
    fs::create_dir(&root).unwrap();
    unpack(&archive, &root, &artifact, &Stop::new()).unwrap();
    assert!(verify(&root, &artifact, None).is_ok());
    fs::write(root.join("injected"), b"extra").unwrap();
    assert!(verify(&root, &artifact, None).is_err());
    fs::remove_file(root.join("injected")).unwrap();
    let path = root.join("bin/gh");
    let mut contents = fs::read(&path).unwrap();
    contents[0] = b'x';
    fs::write(&path, contents).unwrap();
    assert!(verify(&root, &artifact, None).is_err());
}

#[test]
fn extraction_refuses_wrong_expanded_size_and_cancellation() {
    let temporary = tempfile::tempdir().unwrap();
    let (mut artifact, archive) = fixture(temporary.path());
    if let Entry::File { bytes, .. } = &mut artifact.entries[1] {
        *bytes -= 1;
    }
    let root = temporary.path().join("runtime");
    fs::create_dir(&root).unwrap();
    assert!(unpack(&archive, &root, &artifact, &Stop::new()).is_err());
    let stop = Stop::new();
    stop.stop();
    let mut input = &b"bytes"[..];
    assert_eq!(
        copy(&mut input, &root.join("cancelled"), 5, false, &stop),
        Err(CANCELLED.into())
    );
}

#[test]
fn archive_paths_and_links_cannot_escape_the_owned_runtime() {
    for path in ["/etc/config", "../config", "bin/../../config", "", "/"] {
        assert!(!safe_relative(Path::new(path)));
    }
    let temporary = tempfile::tempdir().unwrap();
    let (artifact, archive) = fixture(temporary.path());
    let root = temporary.path().join("runtime");
    fs::create_dir(&root).unwrap();
    unpack(&archive, &root, &artifact, &Stop::new()).unwrap();
    fs::remove_file(root.join("bin/gh")).unwrap();
    symlink("/bin/sh", root.join("bin/gh")).unwrap();
    assert!(verify(&root, &artifact, None).is_err());
}

#[test]
fn cancellation_races_interrupt_waiting_transport_futures() {
    tokio::runtime::Builder::new_current_thread()
        .build()
        .unwrap()
        .block_on(async {
            let stop = Arc::new(Stop::new());
            let other = stop.clone();
            let job = tokio::spawn(async move { other.run(std::future::pending::<()>()).await });
            stop.stop();
            assert!(job.await.unwrap().is_err());
        });
}

#[test]
fn cancellation_before_native_control_admission_cannot_launch_delayed_helper_work() {
    let directory = tempfile::tempdir().unwrap();
    let tools = RepositoryTools::new(directory.path().join("tools"));
    tools.cancel("clone:workspace:operation");
    assert!(tools.control("clone:workspace:operation".into()).is_err());
    let pending = tools.control("connection:operation".into()).unwrap();
    tools.shutdown();
    assert_eq!(pending.check(), Err(CANCELLED.into()));
}

#[test]
fn reconnecting_the_same_principal_keeps_owned_work_while_account_change_cancels_it() {
    let directory = tempfile::tempdir().unwrap();
    let tools = RepositoryTools::new(directory.path().join("tools"));
    tools.bind(Some("first"));
    let pending = tools.control("connection:operation".into()).unwrap();
    tools.bind(Some("first"));
    pending.check().unwrap();
    tools.bind(Some("second"));
    assert_eq!(pending.check(), Err(CANCELLED.into()));
}

#[test]
fn retry_quarantines_only_the_exact_owned_version_and_refuses_symlink_destinations() {
    let directory = tempfile::tempdir().unwrap();
    let parent = directory.path();
    let destination = parent.join("git-pinned-arm64");
    let staging = tempfile::tempdir_in(parent).unwrap();
    let runtime = staging.path().join("runtime");
    let rejected = staging.path().join("rejected");
    fs::create_dir(&destination).unwrap();
    fs::write(destination.join("corrupt"), b"old").unwrap();
    fs::write(parent.join("unrelated"), b"keep").unwrap();
    fs::create_dir(&runtime).unwrap();
    fs::write(runtime.join("verified"), b"new").unwrap();
    publish(&runtime, &destination, &rejected, parent).unwrap();
    assert_eq!(fs::read(destination.join("verified")).unwrap(), b"new");
    assert_eq!(fs::read(rejected.join("corrupt")).unwrap(), b"old");
    assert_eq!(fs::read(parent.join("unrelated")).unwrap(), b"keep");
    drop(staging);
    assert!(!rejected.exists());
    let runtime = parent.join("runtime");
    fs::create_dir(&runtime).unwrap();
    let link = parent.join("symlink-destination");
    symlink(&destination, &link).unwrap();
    assert!(publish(&runtime, &link, &parent.join("rejected"), parent).is_err());
    assert!(destination.join("verified").is_file());
}

/// Uses archives downloaded and checked against GitHub's release digests, never
/// credentials or a live account. Explicitly enabled by the release verifier.
#[test]
#[ignore = "requires pinned official archives in CRYSTAL_REPOSITORY_ARCHIVE_ROOT"]
fn official_archive_extraction_smoke() {
    let archive_root = PathBuf::from(std::env::var_os("CRYSTAL_REPOSITORY_ARCHIVE_ROOT").unwrap());
    let artifacts: Vec<Artifact> = serde_json::from_str(include_str!("catalog.json")).unwrap();
    for artifact in artifacts {
        let archive = archive_root.join(artifact.url.rsplit('/').next().unwrap());
        assert_eq!(fs::metadata(&archive).unwrap().len(), artifact.bytes);
        assert_eq!(file_digest(&archive).unwrap(), artifact.sha256);
        let directory = tempfile::tempdir().unwrap();
        unpack(&archive, directory.path(), &artifact, &Stop::new()).unwrap();
        for entry in &artifact.entries {
            if let Entry::File { path, sha256, .. } = entry {
                assert_eq!(file_digest(&directory.path().join(path)).unwrap(), *sha256);
            }
        }
        if artifact.architecture
            == if cfg!(target_arch = "aarch64") {
                "arm64"
            } else {
                "x64"
            }
        {
            verify(directory.path(), &artifact, None).unwrap();
        }
    }
}
