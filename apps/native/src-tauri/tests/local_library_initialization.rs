#![cfg(target_os = "macos")]
use crystal_native_lib::local_library::commands::{LibraryCommandState, LibraryProfile};
use crystal_native_lib::local_library::{LibraryIdentity, LibraryStore};
use tempfile::TempDir;
fn profile(root: &TempDir) -> LibraryProfile {
    LibraryProfile::new(
        root.path().join("test"),
        root.path().join("production"),
        Some("initialization".into()),
    )
    .unwrap()
}
fn state(root: &TempDir) -> LibraryCommandState {
    let state = LibraryCommandState::new(profile(root), "https://api.example.test".into()).unwrap();
    state.test_verify("account-a", "epoch").unwrap();
    state
}
#[test]
fn retries_an_index_interrupted_before_schema_commit_and_discovers_complete_libraries() {
    let root = TempDir::new().unwrap();
    let storage = profile(&root).storage_root().to_owned();
    std::fs::create_dir_all(&storage).unwrap();
    drop(
        LibraryStore::create(
            &storage,
            LibraryIdentity::new("complete-library", "account-a").unwrap(),
        )
        .unwrap(),
    );
    let index = rusqlite::Connection::open(storage.join("library-index.sqlite3")).unwrap();
    index
        .execute_batch("BEGIN IMMEDIATE; CREATE TABLE libraries(library_id TEXT); ROLLBACK;")
        .unwrap();
    drop(index); // The exact on-disk state after a failed first initialization.
    let state = state(&root);
    let opened = state.open("main", "account-a", None).unwrap();
    assert_eq!(opened.library_id, "complete-library");
    state.close("main", &opened.handle_id).unwrap();
}
#[test]
fn retries_discovery_after_a_library_was_interrupted_before_metadata_publication() {
    for empty_file in [false, true] {
        let root = TempDir::new().unwrap();
        let storage = profile(&root).storage_root().to_owned();
        let abandoned = storage.join("local-libraries/interrupted-library");
        std::fs::create_dir_all(&abandoned).unwrap();
        if empty_file {
            let connection = rusqlite::Connection::open(abandoned.join("library.sqlite3")).unwrap();
            connection
                .execute_batch(
                    "BEGIN IMMEDIATE; CREATE TABLE library_meta(singleton INTEGER); ROLLBACK;",
                )
                .unwrap();
        }
        let first = state(&root);
        let opened = first.open("main", "account-a", None).unwrap();
        assert_ne!(opened.library_id, "interrupted-library");
        first.close("main", &opened.handle_id).unwrap();
        drop(first);
        assert!(abandoned.is_dir()); // Never delete or repurpose an unknown version-zero directory.
        let second = state(&root);
        let reopened = second.open("main", "account-a", None).unwrap();
        assert_eq!(reopened.library_id, opened.library_id);
        second.close("main", &reopened.handle_id).unwrap();
    }
}
#[test]
fn unknown_version_zero_schema_is_preserved_and_refused() {
    let root = TempDir::new().unwrap();
    let storage = profile(&root).storage_root().to_owned();
    std::fs::create_dir_all(&storage).unwrap();
    let index = rusqlite::Connection::open(storage.join("library-index.sqlite3")).unwrap();
    index
        .execute_batch(
            "CREATE TABLE unknown_data(value TEXT); INSERT INTO unknown_data VALUES('keep');",
        )
        .unwrap();
    let state = state(&root);
    assert!(state.open("main", "account-a", None).is_err());
    assert_eq!(
        index
            .query_row("SELECT value FROM unknown_data", [], |row| row
                .get::<_, String>(0))
            .unwrap(),
        "keep"
    );
}
