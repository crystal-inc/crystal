use super::{
    FileSystemPluginArtifactStore, GrantState, Installation, PluginArtifactStoreError, Provenance,
    Snapshot,
};
use std::fs;
use std::io::{Cursor, Write};
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};
use zip::{write::SimpleFileOptions, ZipWriter};

fn test_root(name: &str) -> PathBuf {
    let nonce = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .expect("clock")
        .as_nanos();
    std::env::temp_dir().join(format!(
        "crystal-plugin-artifact-store-{name}-{}-{nonce}",
        std::process::id()
    ))
}

fn snapshot(version: &str, bytes: &[u8]) -> Installation {
    let mut archive = ZipWriter::new(Cursor::new(Vec::new()));
    archive
        .start_file("manifest.json", SimpleFileOptions::default())
        .expect("manifest entry");
    archive
        .write_all(
            serde_json::json!({
                "manifestVersion": 1,
                "id": "dev.crystal.example",
                "name": "Example",
                "version": version,
                "dialect": "universal",
                "main": { "path": "main.js" },
                "permissions": ["network"],
                "network": { "allowedOrigins": ["https://api.example.com"] }
            })
            .to_string()
            .as_bytes(),
        )
        .expect("manifest bytes");
    archive
        .start_file("main.js", SimpleFileOptions::default())
        .expect("main entry");
    archive.write_all(bytes).expect("main bytes");
    let package_bytes = archive.finish().expect("package").into_inner();
    let artifact = Snapshot::new(
        "dev.crystal.example".to_owned(),
        version.to_owned(),
        package_bytes,
        Provenance::LocalFile {
            file_name: "example.crystal-plugin".to_owned(),
        },
    );
    Installation {
        grants: GrantState {
            plugin_id: artifact.plugin_id.clone(),
            artifact_digest: artifact.digest.clone(),
            permissions: vec!["network".to_owned()],
            network_origins: vec!["https://api.example.com".to_owned()],
        },
        artifact,
    }
}

#[test]
fn persists_and_atomically_replaces_content_addressed_snapshots() {
    let root = test_root("replace");
    let mut store = FileSystemPluginArtifactStore::open_or_create(&root).expect("fresh store");
    let first = snapshot("1.0.0", b"first package");
    store.activate(&first, None).expect("first activation");
    let second = snapshot("2.0.0", b"second package");
    store
        .activate(&second, Some(&first.artifact.digest))
        .expect("atomic update");
    drop(store);

    let store = FileSystemPluginArtifactStore::open_or_create(&root).expect("reopen");
    assert_eq!(store.list_active().expect("list").len(), 1);
    let active = store
        .read_active("dev.crystal.example")
        .expect("read")
        .expect("active");
    assert_eq!(active.artifact.version, "2.0.0");
    assert_eq!(active.artifact.package_bytes, second.artifact.package_bytes);
    assert_eq!(active.grants.network_origins, ["https://api.example.com"]);
    assert!(!root
        .join("artifacts")
        .join(format!("{}.crystal-plugin", first.artifact.digest))
        .exists());
    let mut store = store;
    store
        .remove("dev.crystal.example", &second.artifact.digest)
        .expect("remove");
    assert!(store.list_active().expect("empty list").is_empty());
    fs::remove_dir_all(root).expect("cleanup");
}

#[test]
fn persists_digest_bound_revocations_without_rewriting_the_artifact() {
    let root = test_root("revoke");
    let mut store = FileSystemPluginArtifactStore::open_or_create(&root).expect("fresh store");
    let installation = snapshot("1.0.0", b"package bytes");
    store.activate(&installation, None).expect("activate");
    let revoked = GrantState {
        plugin_id: installation.artifact.plugin_id.clone(),
        artifact_digest: installation.artifact.digest.clone(),
        permissions: Vec::new(),
        network_origins: Vec::new(),
    };
    store
        .update_grants(&revoked, &installation.artifact.digest)
        .expect("revoke");
    let undeclared = GrantState {
        permissions: vec!["ui".to_owned()],
        ..revoked.clone()
    };
    assert!(matches!(
        store.update_grants(&undeclared, &installation.artifact.digest),
        Err(PluginArtifactStoreError::InvalidGrantState)
    ));
    drop(store);

    let active = FileSystemPluginArtifactStore::open_or_create(&root)
        .expect("reopen")
        .read_active("dev.crystal.example")
        .expect("read")
        .expect("active");
    assert_eq!(
        active.artifact.package_bytes,
        installation.artifact.package_bytes
    );
    assert_eq!(active.grants, revoked);
    fs::remove_dir_all(root).expect("cleanup");
}

#[test]
fn rejects_missing_or_different_catalog_versions_without_repair() {
    let missing = test_root("missing");
    fs::create_dir_all(&missing).expect("root");
    assert!(matches!(
        FileSystemPluginArtifactStore::open_or_create(&missing),
        Err(PluginArtifactStoreError::CatalogVersionMissing)
    ));
    assert!(!missing.join("catalog.json").exists());
    fs::remove_dir_all(missing).expect("cleanup");

    let different = test_root("different");
    fs::create_dir_all(&different).expect("root");
    fs::write(
        different.join("catalog.json"),
        br#"{"catalogVersion":2,"active":{}}"#,
    )
    .expect("catalog");
    assert!(matches!(
        FileSystemPluginArtifactStore::open_or_create(&different),
        Err(PluginArtifactStoreError::UnsupportedCatalogVersion(2))
    ));
    assert_eq!(
        fs::read_to_string(different.join("catalog.json")).expect("unchanged"),
        r#"{"catalogVersion":2,"active":{}}"#
    );
    fs::remove_dir_all(different).expect("cleanup");
}

#[test]
fn failed_candidate_and_corrupt_persisted_bytes_never_replace_the_current_snapshot() {
    let root = test_root("corrupt");
    let mut store = FileSystemPluginArtifactStore::open_or_create(&root).expect("fresh");
    let first = snapshot("1.0.0", b"first package");
    store.activate(&first, None).expect("first");
    let mut invalid = snapshot("2.0.0", b"second package");
    invalid.artifact.digest = "0".repeat(64);
    assert!(matches!(
        store.activate(&invalid, Some(&first.artifact.digest)),
        Err(PluginArtifactStoreError::DigestMismatch)
    ));
    assert_eq!(
        store
            .read_active("dev.crystal.example")
            .expect("read")
            .expect("active")
            .artifact
            .version,
        "1.0.0"
    );

    fs::write(
        root.join("artifacts")
            .join(format!("{}.crystal-plugin", first.artifact.digest)),
        b"tampered",
    )
    .expect("corrupt");
    assert!(matches!(
        store.read_active("dev.crystal.example"),
        Err(PluginArtifactStoreError::ArtifactCorrupt { .. })
    ));
    fs::remove_dir_all(root).expect("cleanup");
}

#[test]
fn rejects_oversized_or_invalid_snapshot_metadata_before_writing() {
    let root = test_root("limits");
    let mut store = FileSystemPluginArtifactStore::open_or_create(&root).expect("fresh");
    let mut oversized = snapshot("1.0.0", b"main");
    oversized
        .artifact
        .package_bytes
        .resize(super::MAX_PACKAGE_BYTES + 1, 0);
    oversized.artifact.digest = super::sha256_hex(&oversized.artifact.package_bytes);
    oversized.grants.artifact_digest = oversized.artifact.digest.clone();
    assert!(matches!(
        store.activate(&oversized, None),
        Err(PluginArtifactStoreError::PackageTooLarge)
    ));
    oversized.artifact.package_bytes.clear();
    oversized.artifact.digest = super::sha256_hex(&oversized.artifact.package_bytes);
    oversized.artifact.plugin_id = "../not-an-id".to_owned();
    assert!(matches!(
        store.activate(&oversized, None),
        Err(PluginArtifactStoreError::InvalidSnapshot)
    ));
    assert!(store.list_active().expect("empty").is_empty());
    fs::remove_dir_all(root).expect("cleanup");
}

#[test]
fn arbitrary_update_restart_remove_and_failed_candidate_sequences_match_the_model() {
    for seed in 0_u64..20 {
        let root = test_root(&format!("model-{seed}"));
        let mut store = FileSystemPluginArtifactStore::open_or_create(&root).expect("fresh");
        let mut expected: Option<Installation> = None;
        let mut state = seed + 1;
        let mut version = 0;
        for _ in 0..20 {
            state = state
                .wrapping_mul(6_364_136_223_846_793_005)
                .wrapping_add(1);
            match state % 4 {
                0 => {
                    version += 1;
                    let next = snapshot(
                        &format!("{version}.0.0"),
                        format!("package-{version}").as_bytes(),
                    );
                    store
                        .activate(
                            &next,
                            expected
                                .as_ref()
                                .map(|active| active.artifact.digest.as_str()),
                        )
                        .expect("activate");
                    expected = Some(next);
                }
                1 => {
                    drop(store);
                    store = FileSystemPluginArtifactStore::open_or_create(&root).expect("restart");
                }
                2 => {
                    if let Some(active) = expected.take() {
                        store
                            .remove("dev.crystal.example", &active.artifact.digest)
                            .expect("remove");
                    }
                }
                _ => {
                    let mut invalid = snapshot("999.0.0", b"invalid candidate");
                    invalid.artifact.digest = "0".repeat(64);
                    assert!(matches!(
                        store.activate(
                            &invalid,
                            expected
                                .as_ref()
                                .map(|active| active.artifact.digest.as_str())
                        ),
                        Err(PluginArtifactStoreError::DigestMismatch)
                    ));
                }
            }
            let actual = store
                .read_active("dev.crystal.example")
                .expect("read model");
            assert_eq!(
                actual.as_ref().map(|item| (
                    &item.artifact.version,
                    &item.artifact.digest,
                    &item.grants
                )),
                expected.as_ref().map(|item| (
                    &item.artifact.version,
                    &item.artifact.digest,
                    &item.grants
                ))
            );
        }
        fs::remove_dir_all(root).expect("cleanup");
    }
}

#[cfg(unix)]
#[test]
fn refuses_to_follow_a_symlink_at_an_artifact_path() {
    use std::os::unix::fs::symlink;

    let root = test_root("symlink");
    let outside = test_root("outside");
    let mut store = FileSystemPluginArtifactStore::open_or_create(&root).expect("fresh");
    let active = snapshot("1.0.0", b"package bytes");
    store.activate(&active, None).expect("activate");
    fs::write(&outside, &active.artifact.package_bytes).expect("outside file");
    let artifact_path = root
        .join("artifacts")
        .join(format!("{}.crystal-plugin", active.artifact.digest));
    fs::remove_file(&artifact_path).expect("remove artifact");
    symlink(&outside, &artifact_path).expect("replace with symlink");

    assert!(matches!(
        store.read_active("dev.crystal.example"),
        Err(PluginArtifactStoreError::ArtifactCorrupt { .. })
    ));
    assert_eq!(
        fs::read(&outside).expect("outside unchanged"),
        active.artifact.package_bytes
    );
    fs::remove_dir_all(root).expect("cleanup root");
    fs::remove_file(outside).expect("cleanup outside");
}
