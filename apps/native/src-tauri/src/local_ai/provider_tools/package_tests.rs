use super::*;
use flate2::{write::GzEncoder, Compression};
use sha2::{Digest, Sha256};
use std::os::unix::fs::PermissionsExt;

fn package(omit: Option<&str>) -> (Artifact, Vec<u8>) {
    package_version("0.161.0", omit)
}

pub(super) fn package_version(version: &str, omit: Option<&str>) -> (Artifact, Vec<u8>) {
    let mut artifact = catalog::current(Provider::Codex);
    artifact.format = serde_json::from_str("\"codexPackage\"").unwrap();
    artifact.version = version.into();
    artifact.architecture = "aarch64".into();
    artifact.executable_name = "codex".into();
    let cli = format!("#!/bin/sh\nprintf 'codex-cli {version}\\n'\n").into_bytes();
    let metadata = serde_json::to_vec(&serde_json::json!({
        "layoutVersion":1,"version":artifact.version,"target":"aarch64-apple-darwin",
        "variant":"codex","entrypoint":"bin/codex","resourcesDir":"codex-resources","pathDir":"codex-path"
    })).unwrap();
    let mut archive = tar::Builder::new(GzEncoder::new(Vec::new(), Compression::default()));
    for (name, bytes, mode) in [
        ("bin/codex", &cli[..], 0o755),
        (
            "bin/codex-code-mode-host",
            &b"#!/bin/sh\nexit 0\n"[..],
            0o755,
        ),
        ("codex-path/rg", &b"#!/bin/sh\nexit 0\n"[..], 0o755),
        (
            "codex-resources/zsh/bin/zsh",
            &b"#!/bin/sh\nexit 0\n"[..],
            0o755,
        ),
        (
            "codex-resources/voice/lib/example.dylib",
            &b"resource"[..],
            0o644,
        ),
        ("codex-package.json", metadata.as_slice(), 0o644),
    ] {
        if omit == Some(name) {
            continue;
        }
        let mut header = tar::Header::new_gnu();
        header.set_size(bytes.len() as u64);
        header.set_mode(mode);
        header.set_cksum();
        archive.append_data(&mut header, name, bytes).unwrap();
    }
    let bytes = archive.into_inner().unwrap().finish().unwrap();
    artifact.download_bytes = bytes.len() as u64;
    artifact.download_sha256 = format!("{:x}", Sha256::digest(&bytes));
    artifact.executable_sha256 = Some(format!("{:x}", Sha256::digest(&cli)));
    artifact.installed_bytes = Some(cli.len() as u64);
    (artifact, bytes)
}

#[test]
fn complete_package_preserves_runtime_resources_and_rechecks_every_file() {
    let root = tempfile::tempdir().unwrap();
    let (artifact, bytes) = package(None);
    let archive = root.path().join("archive");
    fs::write(&archive, bytes).unwrap();
    let staging = root.path().join("staging");
    fs::create_dir(&staging).unwrap();
    let executable = storage::stage(&archive, &staging, &artifact, |f, b| {
        use std::io::Write;
        f.write_all(b).map_err(storage::io_error)
    })
    .unwrap();
    assert_eq!(executable, staging.join("bin/codex"));
    storage::validate(&executable, &artifact, false).unwrap();
    assert_eq!(
        fs::read(staging.join("codex-resources/voice/lib/example.dylib")).unwrap(),
        b"resource"
    );
    assert_ne!(
        fs::metadata(staging.join("codex-path/rg"))
            .unwrap()
            .permissions()
            .mode()
            & 0o111,
        0
    );
    for name in [
        "bin/codex-code-mode-host",
        "codex-path/rg",
        "codex-resources/voice/lib/example.dylib",
    ] {
        let path = staging.join(name);
        let original = fs::read(&path).unwrap();
        fs::write(&path, b"damaged").unwrap();
        assert!(
            storage::validate(&executable, &artifact, false).is_err(),
            "{name}"
        );
        fs::write(&path, original).unwrap();
    }
    fs::remove_file(staging.join("bin/codex-code-mode-host")).unwrap();
    assert!(storage::validate(&executable, &artifact, false).is_err());
}

#[test]
fn package_rejects_missing_required_programs_before_ready() {
    for omitted in [
        "bin/codex",
        "bin/codex-code-mode-host",
        "codex-path/rg",
        "codex-package.json",
    ] {
        let root = tempfile::tempdir().unwrap();
        let (artifact, bytes) = package(Some(omitted));
        let archive = root.path().join("archive");
        let staging = root.path().join("staging");
        fs::write(&archive, bytes).unwrap();
        fs::create_dir(&staging).unwrap();
        let result = storage::stage(&archive, &staging, &artifact, |f, b| {
            use std::io::Write;
            f.write_all(b).map_err(storage::io_error)
        })
        .and_then(|exe| storage::validate(&exe, &artifact, false));
        assert!(result.is_err(), "missing {omitted} must not qualify");
    }
}

#[test]
fn current_codex_package_without_bundled_zsh_is_accepted() {
    // Official 0.163.0 retains code-mode and rg, but no longer ships zsh.
    let root = tempfile::tempdir().unwrap();
    let (artifact, bytes) = package_version("0.163.0", Some("codex-resources/zsh/bin/zsh"));
    let archive = root.path().join("archive");
    let staging = root.path().join("staging");
    fs::write(&archive, bytes).unwrap();
    fs::create_dir(&staging).unwrap();
    let executable = storage::stage(&archive, &staging, &artifact, |f, b| {
        use std::io::Write;
        f.write_all(b).map_err(storage::io_error)
    })
    .unwrap();
    storage::validate(&executable, &artifact, false).unwrap();
    assert!(staging.join("bin/codex-code-mode-host").is_file());
    assert!(staging.join("codex-path/rg").is_file());
}

#[test]
fn package_reuses_download_integrity_when_a_signed_catalog_adds_executable_metadata() {
    let root = tempfile::tempdir().unwrap();
    let (qualified, bytes) = package(None);
    let mut resolved = qualified.clone();
    resolved.executable_sha256 = None;
    resolved.installed_bytes = None;
    let archive = root.path().join("archive");
    let staging = root.path().join("staging");
    fs::write(&archive, bytes).unwrap();
    fs::create_dir(&staging).unwrap();
    let executable = storage::stage(&archive, &staging, &resolved, |f, b| {
        use std::io::Write;
        f.write_all(b).map_err(storage::io_error)
    })
    .unwrap();
    assert!(resolved.compatible_payload(&qualified));
    storage::validate(&executable, &qualified, false).unwrap();
    let mut bad = qualified;
    bad.executable_sha256 = Some("0".repeat(64));
    assert_eq!(
        storage::validate(&executable, &bad, false).unwrap_err(),
        "PROVIDER_INTEGRITY_FAILED"
    );
}

#[test]
fn package_archives_reject_links_duplicates_and_expansion_beyond_admission() {
    for failure in [
        "symlink",
        "hardlink",
        "duplicate",
        "absolute",
        "parent",
        "size",
    ] {
        let root = tempfile::tempdir().unwrap();
        let (mut artifact, bytes) = package(None);
        let mut source = tar::Archive::new(flate2::read::GzDecoder::new(bytes.as_slice()));
        let mut archive = tar::Builder::new(GzEncoder::new(Vec::new(), Compression::default()));
        for entry in source.entries().unwrap() {
            let mut entry = entry.unwrap();
            archive.append(&entry.header().clone(), &mut entry).unwrap();
        }
        let mut header = tar::Header::new_gnu();
        header.set_mode(0o755);
        let extra = if failure == "size" {
            vec![0; 1024 * 1024 + 5]
        } else {
            vec![]
        };
        header.set_size(extra.len() as u64);
        if failure == "symlink" || failure == "hardlink" {
            header.set_entry_type(if failure == "symlink" {
                tar::EntryType::Symlink
            } else {
                tar::EntryType::Link
            });
            header.set_link_name("/tmp/foreign").unwrap();
        }
        let path = match failure {
            "duplicate" => "bin/codex",
            "absolute" => "/bin/foreign",
            "parent" => "bin/../foreign",
            _ => "bin/foreign",
        };
        // Raw bytes exercise malicious tar paths that tar::Builder refuses to author.
        header.as_mut_bytes()[..100].fill(0);
        header.as_mut_bytes()[..path.len()].copy_from_slice(path.as_bytes());
        header.set_cksum();
        archive.append(&header, extra.as_slice()).unwrap();
        let bytes = archive.into_inner().unwrap().finish().unwrap();
        if failure == "size" {
            artifact.download_bytes = 1;
        }
        let archive = root.path().join("archive");
        let staging = root.path().join("staging");
        fs::write(&archive, bytes).unwrap();
        fs::create_dir(&staging).unwrap();
        let result = storage::stage(&archive, &staging, &artifact, |f, b| {
            use std::io::Write;
            f.write_all(b).map_err(storage::io_error)
        });
        assert!(result.is_err(), "{failure}");
    }
}

#[test]
fn package_cleanup_retains_unknown_resources_and_removes_only_intact_managed_trees() {
    let root = tempfile::tempdir().unwrap();
    let (mut artifact, bytes) = package(None);
    let (url, _, server) = super::tests::serve(bytes, false, None);
    artifact.url = url;
    let owner = Installation::for_test(root.path(), artifact.clone(), u64::MAX);
    tauri::async_runtime::block_on(owner.prepare(Arc::new(|_| {}))).unwrap();
    server.join().unwrap();
    let unknown = owner.installation().join("codex-resources/personal-file");
    fs::write(&unknown, b"preserve").unwrap();
    retention::cleanup(&root.path().join("data"), &root.path().join("cache"), &[]).unwrap();
    assert!(unknown.is_file());
    fs::remove_file(unknown).unwrap();
    let installed = owner.installation();
    retention::cleanup(&root.path().join("data"), &root.path().join("cache"), &[]).unwrap();
    assert!(
        installed.exists(),
        "an idle app still owns its selected CLI"
    );
    drop(owner);
    retention::cleanup(&root.path().join("data"), &root.path().join("cache"), &[]).unwrap();
    assert!(!installed.exists());
}

#[test]
fn package_helper_checks_the_bin_directory_and_every_owned_ancestor() {
    let root = tempfile::tempdir().unwrap();
    let (artifact, _) = package(None);
    let owner = Installation::for_test(root.path(), artifact.clone(), u64::MAX);
    storage::private_directory(owner.executable().parent().unwrap()).unwrap();
    for directory in owner.executable().parent().unwrap().ancestors().take(5) {
        let original = directory.with_extension("original");
        fs::rename(directory, &original).unwrap();
        std::os::unix::fs::symlink(&original, directory).unwrap();
        assert_eq!(
            storage::validate_installation_ancestors(&owner.executable(), &artifact).unwrap_err(),
            "PROVIDER_UNSAFE_STORAGE"
        );
        fs::remove_file(directory).unwrap();
        fs::rename(original, directory).unwrap();
    }
}

#[test]
fn package_migrates_a_legacy_selection_without_reusing_or_deleting_its_cli() {
    let root = tempfile::tempdir().unwrap();
    let (mut complete, bytes) = package(None);
    let (url, _, server) = super::tests::serve(bytes, false, None);
    complete.url = url;
    let mut legacy = complete.clone();
    legacy.format = catalog::Format::TarGz;
    legacy.version = "0.162.0".into();
    legacy.executable_name = "codex-aarch64-apple-darwin".into();
    let old = Installation::for_test(root.path(), legacy.clone(), u64::MAX);
    storage::private_directory(&old.installation()).unwrap();
    fs::write(old.executable(), b"old CLI must survive").unwrap();
    retention::mark(&old.installation(), &legacy).unwrap();
    retention::record_current(&root.path().join("data"), &[legacy]).unwrap();
    let manager = ProviderTools::for_test_artifacts(
        root.path(),
        [
            complete.clone(),
            super::tests::raw_claude_fixture(b"unused"),
        ],
    );
    let installed =
        tauri::async_runtime::block_on(manager.prepare(Provider::Codex, Arc::new(|_| {}))).unwrap();
    server.join().unwrap();
    assert_ne!(installed, old.executable());
    assert!(installed
        .parent()
        .unwrap()
        .join("codex-code-mode-host")
        .is_file());
    assert_eq!(fs::read(old.executable()).unwrap(), b"old CLI must survive");
    let restarted = ProviderTools::for_test_artifacts(
        root.path(),
        [complete, super::tests::raw_claude_fixture(b"unused")],
    );
    assert_eq!(restarted.executable(Provider::Codex), installed);
}

fn qualify_official_package(mut artifact: Artifact, archive: &std::path::Path) {
    artifact.validate_descriptor().unwrap();
    assert_eq!(
        storage::file_digest(archive).unwrap(),
        artifact.download_sha256
    );
    let root = tempfile::tempdir().unwrap();
    let (url, _, server) = super::tests::serve(fs::read(archive).unwrap(), false, None);
    artifact.url = url;
    let mut owner = Installation::for_test(root.path(), artifact.clone(), u64::MAX);
    owner.verify_signer = true;
    let executable = tauri::async_runtime::block_on(owner.prepare(Arc::new(|_| {}))).unwrap();
    server.join().unwrap();
    assert_eq!(
        super::executable_for_helper(&artifact, &executable),
        executable
    );
    let smoke = std::process::Command::new("python3")
        .arg("-c")
        .arg(include_str!("fixtures/codex_package_smoke.py"))
        .arg(&executable)
        .output()
        .unwrap();
    assert!(
        smoke.status.success(),
        "{}: {}",
        artifact.architecture,
        String::from_utf8_lossy(&smoke.stderr)
    );
    println!(
        "{}: {}",
        artifact.architecture,
        String::from_utf8_lossy(&smoke.stdout)
    );
}

#[test]
#[ignore = "official ARM/Intel archives and Rosetta; set CRYSTAL_CODEX_PACKAGE_FIXTURES"]
fn official_complete_packages_execute_a_nested_tool() {
    let fixtures = std::path::PathBuf::from(
        std::env::var_os("CRYSTAL_CODEX_PACKAGE_FIXTURES").expect("fixture directory"),
    );
    let catalog: serde_json::Value = serde_json::from_str(include_str!("catalog.json")).unwrap();
    for value in catalog["artifacts"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|a| a["provider"] == "codex")
    {
        let artifact: Artifact = serde_json::from_value(value.clone()).unwrap();
        let archive = fixtures.join(format!(
            "codex-package-{}-apple-darwin.tar.gz",
            artifact.architecture
        ));
        qualify_official_package(artifact, &archive);
    }
}

#[test]
#[ignore = "real signed cached artifact; set CRYSTAL_CODEX_PACKAGE_ARCHIVE"]
fn official_current_package_installs_and_executes_without_credentials() {
    let archive = std::path::PathBuf::from(
        std::env::var_os("CRYSTAL_CODEX_PACKAGE_ARCHIVE").expect("archive"),
    );
    let artifact: Artifact = serde_json::from_slice(
        &fs::read(archive.parent().unwrap().join(".managed-artifact.json")).unwrap(),
    )
    .unwrap();
    qualify_official_package(artifact, &archive);
}
