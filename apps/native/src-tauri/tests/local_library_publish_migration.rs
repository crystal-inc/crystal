use crystal_native_lib::local_library::{
    LibraryIdentity, LibraryStore, LibraryWriter, LocalLibraryError,
};
use tempfile::TempDir;

fn owner() -> LibraryIdentity {
    LibraryIdentity::new("migration-library", "migration-account").unwrap()
}
#[test]
fn publication_compares_the_exact_stream_sequence_before_any_write() {
    let root = TempDir::new().unwrap();
    let owner = owner();
    let mut store = LibraryStore::create(root.path(), owner.clone()).unwrap();
    store.reserve_document(&owner, "document-one").unwrap();
    store
        .append(&owner, "document-one", "edit-one", &[1])
        .unwrap();
    let before = store.load(&owner, "document-one").unwrap();
    let error = store
        .publish_migration(&owner, "document-one", "migration-one", "0", &[2])
        .unwrap_err();
    assert_eq!(error.code(), "MIGRATION_CONFLICT");
    assert_eq!(error.outcome(), "not-committed");
    let after = store.load(&owner, "document-one").unwrap();
    assert_eq!(after.sequence, before.sequence);
    assert_eq!(after.updates, before.updates);
    assert!(store
        .resolve_receipt(&owner, "migration-one")
        .unwrap()
        .is_none());
    let next = store
        .append(&owner, "document-one", "edit-two", &[3])
        .unwrap();
    assert_eq!(next.sequence, "2");
}
#[test]
fn publication_replays_its_matching_receipt_after_a_lost_reply_and_later_edits() {
    let root = TempDir::new().unwrap();
    let owner = owner();
    let mut store = LibraryStore::create(root.path(), owner.clone()).unwrap();
    store.reserve_document(&owner, "document-one").unwrap();
    let first = store
        .publish_migration(&owner, "document-one", "migration-one", "0", &[2])
        .unwrap();
    store
        .append(&owner, "document-one", "later-edit", &[3])
        .unwrap();
    drop(store);
    let mut reopened = LibraryStore::open(root.path(), owner.clone()).unwrap();
    assert_eq!(
        reopened
            .publish_migration(&owner, "document-one", "migration-one", "0", &[2])
            .unwrap(),
        first
    );
    assert!(matches!(
        reopened.publish_migration(&owner, "document-one", "migration-one", "0", &[9]),
        Err(LocalLibraryError::OperationConflict)
    ));
    assert_eq!(
        reopened.load(&owner, "document-one").unwrap().updates,
        vec![vec![2], vec![3]]
    );
}
#[test]
fn publication_uses_the_stream_head_instead_of_the_global_library_sequence() {
    let root = TempDir::new().unwrap();
    let owner = owner();
    let mut store = LibraryStore::create(root.path(), owner.clone()).unwrap();
    store.reserve_document(&owner, "document-one").unwrap();
    store
        .append(&owner, "catalog", "catalog-edit", &[1])
        .unwrap();
    let receipt = store
        .publish_migration(&owner, "document-one", "migration-one", "0", &[2])
        .unwrap();
    assert_eq!(receipt.sequence, "2");
    assert_eq!(
        store.load(&owner, "document-one").unwrap().updates,
        vec![vec![2]]
    );
}
#[test]
fn publication_enforces_identity_and_canonical_sequence_before_writing() {
    let root = TempDir::new().unwrap();
    let owner = owner();
    let mut store = LibraryStore::create(root.path(), owner.clone()).unwrap();
    let foreign = LibraryIdentity::new("migration-library", "other-account").unwrap();
    assert!(matches!(
        store.publish_migration(&foreign, "catalog", "migration-one", "0", &[2]),
        Err(LocalLibraryError::ForeignLibrary)
    ));
    for sequence in ["", "00", "-1", "+0", "1.0", "9223372036854775808"] {
        assert!(store
            .publish_migration(&owner, "catalog", "migration-one", sequence, &[2])
            .is_err());
    }
    assert_eq!(store.load(&owner, "catalog").unwrap().sequence, "0");
    assert!(store
        .resolve_receipt(&owner, "migration-one")
        .unwrap()
        .is_none());
}
#[test]
fn writer_serializes_publication_with_appends_and_preserves_conflict() {
    let root = TempDir::new().unwrap();
    let owner = owner();
    let writer = LibraryWriter::create(root.path().to_owned(), owner.clone()).unwrap();
    let first = writer
        .publish_migration(&owner, "catalog", "migration-one", "0", vec![2])
        .unwrap();
    assert_eq!(first.sequence, "1");
    assert_eq!(
        writer
            .publish_migration(&owner, "catalog", "migration-two", "0", vec![3])
            .unwrap_err()
            .code(),
        "MIGRATION_CONFLICT"
    );
    assert_eq!(
        writer.load(&owner, "catalog").unwrap().updates,
        vec![vec![2]]
    );
}
