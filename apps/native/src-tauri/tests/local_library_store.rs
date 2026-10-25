use crystal_native_lib::local_library::{
    LibraryIdentity, LibraryStore, LibraryWriter, LocalLibraryError,
};
use tempfile::TempDir;

fn owner() -> LibraryIdentity {
    LibraryIdentity::new("library-one", "account-one").unwrap()
}
fn library() -> (TempDir, LibraryIdentity, LibraryStore) {
    let root = TempDir::new().unwrap();
    let identity = owner();
    let mut store = LibraryStore::create(root.path(), identity.clone()).unwrap();
    store.reserve_document(&identity, "document-one").unwrap();
    (root, identity, store)
}

#[test]
fn uses_fixed_bundled_sqlite_and_full_wal_durability() {
    let (_root, identity, store) = library();
    let config = store.diagnostics(&identity).unwrap();
    assert!(config.sqlite_version_number >= 3_051_003);
    assert_eq!(config.journal_mode, "wal");
    assert_eq!(config.synchronous, 2);
    assert!(config.fullfsync);
}
#[test]
fn append_is_idempotent_after_lost_reply() {
    let (root, identity, mut store) = library();
    let first = store
        .append(&identity, "document-one", "operation-one", &[0, 1, 255])
        .unwrap();
    drop(store); // The process may lose the response after the SQLite commit.
    let mut reopened = LibraryStore::open(root.path(), identity.clone()).unwrap();
    let retried = reopened
        .append(&identity, "document-one", "operation-one", &[0, 1, 255])
        .unwrap();
    assert_eq!(first, retried);
    assert_eq!(first.sequence, "1");
    assert_eq!(
        reopened
            .resolve_receipt(&identity, "operation-one")
            .unwrap(),
        Some(first)
    );
    let loaded = reopened.load(&identity, "document-one").unwrap();
    assert_eq!(loaded.updates, vec![vec![0, 1, 255]]);
    assert_eq!(loaded.sequence, "1");
}
#[test]
fn conflicting_bytes_and_cross_stream_replays_are_rejected() {
    let (_root, identity, mut store) = library();
    store.reserve_document(&identity, "document-two").unwrap();
    store
        .append(&identity, "document-one", "operation-one", &[1])
        .unwrap();
    let conflict = store.append(&identity, "document-one", "operation-one", &[2]);
    assert!(matches!(
        conflict,
        Err(LocalLibraryError::OperationConflict)
    ));
    assert!(matches!(
        store.append(&identity, "document-two", "operation-one", &[1]),
        Err(LocalLibraryError::OperationConflict)
    ));
    assert_eq!(store.load(&identity, "document-two").unwrap().sequence, "0");
}
#[test]
fn scopes_every_operation_to_the_native_library_and_account() {
    let (_root, identity, mut store) = library();
    let foreign = LibraryIdentity::new("library-one", "other-account").unwrap();
    assert!(matches!(
        store.load(&foreign, "document-one"),
        Err(LocalLibraryError::ForeignLibrary)
    ));
    assert!(matches!(
        store.append(&foreign, "document-one", "operation-one", &[1]),
        Err(LocalLibraryError::ForeignLibrary)
    ));
    for id in ["../outside", "", "/absolute", "a/b", "a\\b", "a\0b"] {
        assert!(store.reserve_document(&identity, id).is_err());
    }
    assert!(LibraryIdentity::new("../outside", "account").is_err());
}
#[test]
fn never_recreates_a_missing_corrupt_or_future_database() {
    let (root, identity, store) = library();
    let path = store.path().to_owned();
    drop(store);
    let db = rusqlite::Connection::open(&path).unwrap();
    db.pragma_update(None, "user_version", 99).unwrap();
    drop(db);
    assert!(matches!(
        LibraryStore::open(root.path(), identity.clone()),
        Err(LocalLibraryError::UnsupportedSchema(99))
    ));
    assert_eq!(
        rusqlite::Connection::open(&path)
            .unwrap()
            .query_row("PRAGMA user_version", [], |row| row.get::<_, u32>(0))
            .unwrap(),
        99
    );
    std::fs::write(&path, b"corrupt original bytes").unwrap();
    assert!(matches!(
        LibraryStore::open(root.path(), identity.clone()),
        Err(LocalLibraryError::Corrupt)
    ));
    assert_eq!(std::fs::read(&path).unwrap(), b"corrupt original bytes");
    std::fs::remove_file(&path).unwrap();
    assert!(matches!(
        LibraryStore::open(root.path(), identity),
        Err(LocalLibraryError::NotFound)
    ));
    assert!(!path.exists());
}
#[test]
fn keeps_sequences_exact_above_the_javascript_integer_limit() {
    let (_root, identity, mut store) = library();
    let db = rusqlite::Connection::open(store.path()).unwrap();
    db.execute(
        "UPDATE library_meta SET head_sequence=9007199254740993 WHERE singleton=1",
        [],
    )
    .unwrap();
    let receipt = store
        .append(&identity, "document-one", "operation-large", &[7])
        .unwrap();
    assert_eq!(receipt.sequence, "9007199254740994");
    assert_eq!(
        serde_json::to_value(&receipt).unwrap()["sequence"],
        "9007199254740994"
    );
}
#[test]
fn disk_full_is_typed_and_cannot_issue_a_receipt() {
    let (_root, identity, mut store) = library();
    store.test_limit_pages(32).unwrap();
    let result = store.append(
        &identity,
        "document-one",
        "too-large",
        &vec![8; 1024 * 1024],
    );
    assert!(matches!(result, Err(LocalLibraryError::DiskFull)));
    assert_eq!(store.resolve_receipt(&identity, "too-large").unwrap(), None);
    assert!(store
        .load(&identity, "document-one")
        .unwrap()
        .updates
        .is_empty());
}
#[test]
fn writer_orders_receipt_resolution_behind_prior_commits() {
    let root = TempDir::new().unwrap();
    let identity = owner();
    let writer = LibraryWriter::create(root.path().to_owned(), identity.clone()).unwrap();
    writer.reserve_document(&identity, "document-one").unwrap();
    let first = writer
        .append(&identity, "document-one", "operation-one", vec![1])
        .unwrap();
    let second = writer
        .append(&identity, "document-one", "operation-two", vec![2])
        .unwrap();
    assert_eq!(
        writer.resolve_receipt(&identity, "operation-two").unwrap(),
        Some(second.clone())
    );
    assert_eq!((&first.sequence[..], &second.sequence[..]), ("1", "2"));
    assert_eq!(
        writer.load(&identity, "document-one").unwrap().updates,
        vec![vec![1], vec![2]]
    );
    writer.flush(&identity).unwrap();
}
#[test]
fn load_detects_changed_journal_bytes_instead_of_returning_corrupt_content() {
    let (_root, identity, mut store) = library();
    store
        .append(&identity, "document-one", "operation-one", &[1, 2])
        .unwrap();
    let db = rusqlite::Connection::open(store.path()).unwrap();
    db.execute("UPDATE journal_updates SET update_bytes=?1", [vec![9, 9]])
        .unwrap();
    assert!(matches!(
        store.load(&identity, "document-one"),
        Err(LocalLibraryError::Corrupt)
    ));
}
#[cfg(unix)]
#[test]
fn reports_permission_denial_without_creating_another_database() {
    use std::os::unix::fs::PermissionsExt;
    let (root, identity, store) = library();
    let path = store.path().to_owned();
    drop(store);
    std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o400)).unwrap();
    assert_eq!(
        LibraryStore::open(root.path(), identity).err(),
        Some(LocalLibraryError::PermissionDenied)
    );
}
#[test]
fn busy_write_has_no_receipt_and_can_be_retried_after_the_lock_is_released() {
    let (_root, identity, mut store) = library();
    let db = rusqlite::Connection::open(store.path()).unwrap();
    db.execute_batch("BEGIN IMMEDIATE").unwrap();
    assert!(matches!(
        store.append(&identity, "document-one", "operation-one", &[1]),
        Err(LocalLibraryError::Busy)
    ));
    db.execute_batch("ROLLBACK").unwrap();
    assert!(store
        .resolve_receipt(&identity, "operation-one")
        .unwrap()
        .is_none());
    assert_eq!(
        store
            .append(&identity, "document-one", "operation-one", &[1])
            .unwrap()
            .sequence,
        "1"
    );
}
#[cfg(unix)]
#[test]
fn refuses_symlinked_library_directories() {
    use std::os::unix::fs::symlink;
    let root = TempDir::new().unwrap();
    let outside = TempDir::new().unwrap();
    symlink(outside.path(), root.path().join("local-libraries")).unwrap();
    assert!(matches!(
        LibraryStore::create(root.path(), owner()),
        Err(LocalLibraryError::InvalidIdentity)
    ));
    assert_eq!(std::fs::read_dir(outside.path()).unwrap().count(), 0);
}

#[test]
fn missing_update_prefix_is_not_mistaken_for_an_empty_document() {
    let (_root, identity, mut store) = library();
    store
        .append(&identity, "document-one", "operation-one", &[1])
        .unwrap();
    store
        .append(&identity, "document-one", "operation-two", &[2])
        .unwrap();
    let db = rusqlite::Connection::open(store.path()).unwrap();
    db.execute("DELETE FROM journal_updates WHERE sequence=1", [])
        .unwrap();
    assert!(matches!(
        store.load(&identity, "document-one"),
        Err(LocalLibraryError::Corrupt)
    ));
}

#[test]
fn keyed_values_use_exact_bytes_and_durable_compare_exchange_versions() {
    let (root, identity, mut store) = library();
    let first = store
        .compare_exchange_value(&identity, "asset", None, Some(&[0, 127, 255]))
        .unwrap();
    assert!(first.applied);
    let conflict = store
        .compare_exchange_value(&identity, "asset", None, Some(&[3]))
        .unwrap();
    assert!(!conflict.applied);
    drop(store);
    let mut reopened = LibraryStore::open(root.path(), identity.clone()).unwrap();
    let snapshot = reopened
        .get_values(&identity, &["asset".into(), "missing".into()])
        .unwrap();
    assert_eq!(snapshot[0].value, Some(vec![0, 127, 255]));
    assert_eq!(snapshot[0].version, first.version);
    assert_eq!(snapshot[1].value, None);
    assert!(
        reopened
            .compare_exchange_value(&identity, "asset", first.version.as_deref(), None)
            .unwrap()
            .applied
    );
    assert!(reopened
        .get_values(
            &LibraryIdentity::new("library-one", "another").unwrap(),
            &["asset".into()]
        )
        .is_err());
}
#[test]
fn durable_reservations_resume_the_same_attempt_and_never_release_published_streams() {
    let (root, identity, mut store) = library();
    let reservation = store
        .reserve_workspace(&identity, "imported", "attempt")
        .unwrap();
    assert!(store
        .reserve_workspace(&identity, "imported", "other")
        .is_err());
    store
        .append(&identity, "imported", "populate", &[1, 2, 3])
        .unwrap();
    store
        .set_reservation_state(&identity, &reservation, "populated")
        .unwrap();
    drop(store);
    let mut reopened = LibraryStore::open(root.path(), identity.clone()).unwrap();
    assert_eq!(
        reopened
            .reserve_workspace(&identity, "imported", "attempt")
            .unwrap(),
        reservation
    );
    assert_eq!(
        reopened.reservation_state(&identity, &reservation).unwrap(),
        "populated"
    );
    reopened
        .set_reservation_state(&identity, &reservation, "published")
        .unwrap();
    reopened
        .release_reservation(&identity, &reservation)
        .unwrap();
    assert_eq!(
        reopened.load(&identity, "imported").unwrap().updates,
        vec![vec![1, 2, 3]]
    );
}
#[test]
fn release_requires_the_exact_reservation_and_only_removes_private_unfinished_content() {
    let (_root, identity, mut store) = library();
    let reservation = store
        .reserve_workspace(&identity, "unfinished", "attempt")
        .unwrap();
    store
        .append(&identity, "unfinished", "partial", &[3])
        .unwrap();
    let mut forged = reservation.clone();
    forged.token = "wrong".into();
    assert!(store.release_reservation(&identity, &forged).is_err());
    assert!(store.load(&identity, "unfinished").is_ok());
    store.release_reservation(&identity, &reservation).unwrap();
    assert!(matches!(
        store.load(&identity, "unfinished"),
        Err(LocalLibraryError::MissingStream)
    ));
    assert!(store
        .reserve_workspace(&identity, "catalog", "attempt")
        .is_err());
}
#[test]
fn a_library_writer_excludes_another_process_owner_until_its_last_clone_closes() {
    let root = TempDir::new().unwrap();
    let identity = owner();
    let first = LibraryWriter::create(root.path().to_owned(), identity.clone()).unwrap();
    let borrower = first.clone();
    drop(first);
    assert!(matches!(
        LibraryWriter::open(root.path().to_owned(), identity.clone()),
        Err(LocalLibraryError::Busy)
    ));
    drop(borrower);
    assert!(LibraryWriter::open(root.path().to_owned(), identity).is_ok());
}
#[test]
fn only_an_unpublished_reservation_can_restart_its_partial_stream() {
    let (_root, identity, mut store) = library();
    let reservation = store
        .reserve_workspace(&identity, "private", "attempt")
        .unwrap();
    store.append(&identity, "private", "partial", &[1]).unwrap();
    store.restart_reservation(&identity, &reservation).unwrap();
    assert!(store.load(&identity, "private").unwrap().updates.is_empty());
    store
        .append(&identity, "private", "complete", &[2])
        .unwrap();
    store
        .set_reservation_state(&identity, &reservation, "populated")
        .unwrap();
    assert!(store.restart_reservation(&identity, &reservation).is_err());
    assert_eq!(
        store.load(&identity, "private").unwrap().updates,
        vec![vec![2]]
    );
}
