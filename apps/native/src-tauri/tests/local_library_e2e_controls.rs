#![cfg(all(target_os = "macos", feature = "e2e-runtime"))]
use crystal_native_lib::local_library::{
    commands::{decode_frame, LibraryCommandState, LibraryProfile},
    LocalLibraryError,
};
use serde_json::json;
use tempfile::TempDir;
#[test]
fn test_faults_require_an_owned_namespace_and_only_block_the_selected_stream() {
    let root = TempDir::new().unwrap();
    let state = LibraryCommandState::new(
        LibraryProfile::new(
            root.path().join("app"),
            root.path().join("production"),
            Some("test-run".into()),
        )
        .unwrap(),
        "https://api.example.test".into(),
    )
    .unwrap();
    state.test_verify("account", "epoch").unwrap();
    let handle = state.open("main", "account", None).unwrap();
    state.test_reserve(&handle.handle_id, "document").unwrap();
    assert!(state
        .test_configure(
            "foreign",
            "account",
            &handle.library_id,
            "document",
            true,
            None
        )
        .is_err());
    state
        .test_configure(
            "main",
            "account",
            &handle.library_id,
            "document",
            true,
            None,
        )
        .unwrap();
    let append = || {
        state.execute("main",json!({"operation":"append","handleId":handle.handle_id,"streamId":"document","operationId":"pending"}),vec![1])
    };
    assert_eq!(append().unwrap_err(), LocalLibraryError::DiskFull);
    state
        .test_configure(
            "main",
            "account",
            &handle.library_id,
            "document",
            false,
            None,
        )
        .unwrap();
    let accepted = append().unwrap();
    assert_eq!(
        decode_frame(&accepted).unwrap().0["receipt"]["sequence"],
        "1"
    );

    let production = LibraryCommandState::new(
        LibraryProfile::new(
            root.path().join("ordinary"),
            root.path().join("production"),
            None,
        )
        .unwrap(),
        "https://api.example.test".into(),
    )
    .unwrap();
    assert_eq!(
        production.test_configure(
            "main",
            "account",
            &handle.library_id,
            "document",
            true,
            None
        ),
        Err(LocalLibraryError::InvalidIdentity)
    );
}
#[test]
fn cleanup_retains_all_live_aliases_and_removes_only_the_owned_run_after_restart() {
    let root = TempDir::new().unwrap();
    let profile = || {
        LibraryProfile::new(
            root.path().join("app"),
            root.path().join("production"),
            Some("owned-run".into()),
        )
        .unwrap()
    };
    let state = LibraryCommandState::new(profile(), "https://api.example.test".into()).unwrap();
    state.test_verify("account", "epoch").unwrap();
    let first = state.open("main", "account", None).unwrap();
    let second = state
        .open("main", "account", Some(&first.library_id))
        .unwrap();
    assert_eq!(state.cleanup_test_run("main"), Err(LocalLibraryError::Busy));
    state.close("main", &first.handle_id).unwrap();
    assert_eq!(state.cleanup_test_run("main"), Err(LocalLibraryError::Busy));
    state.close("main", &second.handle_id).unwrap();
    drop(state);
    let state = LibraryCommandState::new(profile(), "https://api.example.test".into()).unwrap();
    assert!(state.cleanup_test_run("foreign").is_err());
    state.cleanup_test_run("main").unwrap();
    assert!(!root
        .path()
        .join("app/test-local-libraries/owned-run")
        .exists());
    assert!(!root.path().join("production").exists());
}
