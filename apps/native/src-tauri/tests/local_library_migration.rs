#![cfg(target_os = "macos")]
use crystal_native_lib::local_library::commands::{LibraryCommandState, LibraryProfile};
use tempfile::TempDir;
#[test]
fn migration_destination_is_native_owned_separate_and_resumable_after_restart() {
    let root = TempDir::new().unwrap();
    let profile = || {
        LibraryProfile::new(
            root.path().join("app"),
            root.path().join("production"),
            Some("migration-run".into()),
        )
        .unwrap()
    };
    let state = LibraryCommandState::new(profile(), "https://api.example.test".into()).unwrap();
    state.test_verify("account-a", "a").unwrap();
    let primary = state.open("main", "account-a", None).unwrap();
    let source = "a".repeat(64);
    let revision = "b".repeat(64);
    let migrated = state
        .create_migration("main", "account-a", &source, &revision)
        .unwrap();
    assert_ne!(primary.library_id, migrated.library_id);
    assert!(
        state
            .open("main", "account-a", Some(&migrated.library_id))
            .is_err(),
        "unfinished migration must remain private"
    );
    state.close("main", &primary.handle_id).unwrap();
    state.close("main", &migrated.handle_id).unwrap();
    drop(state);
    let state = LibraryCommandState::new(profile(), "https://api.example.test".into()).unwrap();
    state.test_verify("account-a", "restart").unwrap();
    let again = state
        .create_migration("main", "account-a", &source, &revision)
        .unwrap();
    assert_eq!(again.library_id, migrated.library_id);
    assert!(state
        .create_migration("main", "account-b", &source, &revision)
        .is_err());
    assert!(state
        .create_migration("main", "account-a", "../other", &revision)
        .is_err());
    state.close("main", &again.handle_id).unwrap();
}
#[test]
fn publication_requires_real_receipts_and_then_allows_normal_reopen() {
    use crystal_native_lib::local_library::commands::decode_frame;
    use serde_json::json;
    use sha2::{Digest, Sha256};
    let root = TempDir::new().unwrap();
    let profile = LibraryProfile::new(
        root.path().join("app"),
        root.path().join("production"),
        Some("publication-run".into()),
    )
    .unwrap();
    let state = LibraryCommandState::new(profile, "https://api.example.test".into()).unwrap();
    state.test_verify("account-a", "a").unwrap();
    let source = "a".repeat(64);
    let revision = "b".repeat(64);
    let doc_revision = "c".repeat(64);
    let target = state
        .create_migration("main", "account-a", &source, &revision)
        .unwrap();
    let complete = || json!({"handleId":target.handle_id,"operation":"migration_complete","sourceId":source,"revision":revision});
    assert!(state.execute("main", complete(), vec![]).is_err());
    let operation = format!(
        "migration-{}",
        hex::encode(Sha256::digest(
            serde_json::to_vec(&[&source, "catalog", &doc_revision]).unwrap()
        ))
    );
    let reply=state.execute("main",json!({"handleId":target.handle_id,"operation":"append","streamId":"catalog","operationId":operation}),vec![0,0]).unwrap();
    let sequence = decode_frame(&reply).unwrap().0["receipt"]["sequence"]
        .as_str()
        .unwrap()
        .to_owned();
    let mut body = vec![0];
    body.extend(serde_json::to_vec(&json!({"version":1,"sourceId":source,"revision":revision,"libraryId":target.library_id,"documents":[{"streamId":"catalog","revision":doc_revision,"sequence":sequence}]})).unwrap());
    state.execute("main",json!({"handleId":target.handle_id,"operation":"values_cas","key":format!("migration:{source}:complete"),"expectedVersion":null,"delete":false}),body).unwrap();
    state.execute("main", complete(), vec![]).unwrap();
    state.close("main", &target.handle_id).unwrap();
    let reopened = state
        .open("main", "account-a", Some(&target.library_id))
        .unwrap();
    state.close("main", &reopened.handle_id).unwrap();
}
#[test]
fn rebuilding_an_index_cannot_expose_an_unfinished_copy() {
    let root = TempDir::new().unwrap();
    let profile = || {
        LibraryProfile::new(
            root.path().join("app"),
            root.path().join("production"),
            Some("index-run".into()),
        )
        .unwrap()
    };
    let index = profile().storage_root().join("library-index.sqlite3");
    let state = LibraryCommandState::new(profile(), "https://api.example.test".into()).unwrap();
    state.test_verify("account-a", "a").unwrap();
    let copy = state
        .create_migration("main", "account-a", &"a".repeat(64), &"b".repeat(64))
        .unwrap();
    state.close("main", &copy.handle_id).unwrap();
    drop(state);
    std::fs::remove_file(index).unwrap();
    let state = LibraryCommandState::new(profile(), "https://api.example.test".into()).unwrap();
    state.test_verify("account-a", "rebuild").unwrap();
    assert!(
        state.open("main", "account-a", None).is_err(),
        "a rebuild must retain the private migration marker"
    );
}
