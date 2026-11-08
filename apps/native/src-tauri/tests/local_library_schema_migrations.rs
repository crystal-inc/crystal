use crystal_native_lib::local_library::{LibraryIdentity, LibraryStore, LocalLibraryError};
use rusqlite::{params, Connection};
use sha2::{Digest, Sha256};
use tempfile::TempDir;

// Historical v1 fixture: independent of the current creation path and migration SQL.
const VERSION_ONE: &str = "
CREATE TABLE library_meta(singleton INTEGER PRIMARY KEY CHECK(singleton=1), library_id TEXT NOT NULL, account_id TEXT NOT NULL, head_sequence INTEGER NOT NULL DEFAULT 0 CHECK(head_sequence>=0)) STRICT;
CREATE TABLE streams(stream_id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN ('document','catalog')), checkpoint BLOB, checkpoint_sequence INTEGER NOT NULL DEFAULT 0 CHECK(checkpoint_sequence>=0), head_sequence INTEGER NOT NULL DEFAULT 0 CHECK(head_sequence>=checkpoint_sequence)) STRICT;
CREATE TABLE append_receipts(operation_id TEXT PRIMARY KEY, stream_id TEXT NOT NULL REFERENCES streams(stream_id), sequence INTEGER NOT NULL UNIQUE CHECK(sequence>0), previous_sequence INTEGER NOT NULL CHECK(previous_sequence>=0 AND previous_sequence<sequence), digest BLOB NOT NULL) STRICT;
CREATE TABLE journal_updates(sequence INTEGER PRIMARY KEY REFERENCES append_receipts(sequence), stream_id TEXT NOT NULL REFERENCES streams(stream_id), update_bytes BLOB NOT NULL) STRICT;
CREATE INDEX journal_stream_sequence ON journal_updates(stream_id,sequence);
INSERT INTO library_meta VALUES(1,'library-one','account-one',2);
INSERT INTO streams VALUES('catalog','catalog',NULL,0,0),('document-one','document',X'0102FF',1,2);
PRAGMA user_version=1;
";
fn identity() -> LibraryIdentity {
    LibraryIdentity::new("library-one", "account-one").unwrap()
}
fn historical(version: u32) -> (TempDir, std::path::PathBuf) {
    let root = TempDir::new().unwrap();
    let directory = root.path().join("local-libraries/library-one");
    std::fs::create_dir_all(&directory).unwrap();
    let path = directory.join("library.sqlite3");
    let db = Connection::open(&path).unwrap();
    db.execute_batch(VERSION_ONE).unwrap();
    for (operation, sequence, previous, bytes) in [
        ("checkpoint-op", 1, 0, vec![1, 2, 255]),
        ("pending-op", 2, 1, vec![3, 4]),
    ] {
        db.execute(
            "INSERT INTO append_receipts VALUES(?1,'document-one',?2,?3,?4)",
            params![
                operation,
                sequence,
                previous,
                Sha256::digest(&bytes).to_vec()
            ],
        )
        .unwrap();
    }
    db.execute(
        "INSERT INTO journal_updates VALUES(2,'document-one',X'0304')",
        [],
    )
    .unwrap();
    if version == 2 {
        db.execute_batch(
            "ALTER TABLE streams ADD COLUMN checkpoint_digest BLOB; PRAGMA user_version=2;",
        )
        .unwrap();
        db.execute(
            "UPDATE streams SET checkpoint_digest=?1 WHERE stream_id='document-one'",
            [Sha256::digest([1, 2, 255]).to_vec()],
        )
        .unwrap();
    }
    (root, path)
}
fn version(db: &Connection) -> u32 {
    db.query_row("PRAGMA user_version", [], |row| row.get(0))
        .unwrap()
}

#[test]
fn skipped_upgrade_backfills_checkpoints_and_retains_pending_updates_and_receipts() {
    let (root, path) = historical(1);
    let owner = identity();
    let mut store = LibraryStore::open(root.path(), owner.clone()).unwrap();
    let loaded = store.load(&owner, "document-one").unwrap();
    assert_eq!(loaded.checkpoint, Some(vec![1, 2, 255]));
    assert_eq!(loaded.updates, vec![vec![3, 4]]);
    assert_eq!(loaded.sequence, "2");
    assert_eq!(
        store
            .resolve_receipt(&owner, "pending-op")
            .unwrap()
            .unwrap()
            .sequence,
        "2"
    );
    let copies = store.list_recovery(&owner).unwrap();
    assert_eq!(copies.len(), 1);
    assert_eq!(copies[0].schema_version, 1);
    let db = Connection::open(path).unwrap();
    assert_eq!(version(&db), 3);
    let digest: Vec<u8> = db
        .query_row(
            "SELECT checkpoint_digest FROM streams WHERE stream_id='document-one'",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(
        digest,
        vec![
            0x05, 0x26, 0xd0, 0xe1, 0x8e, 0xa1, 0x9d, 0xfa, 0xad, 0x9d, 0x79, 0x16, 0x6b, 0xec,
            0x1e, 0x18, 0xd6, 0x22, 0x1e, 0xf6, 0xb1, 0x83, 0x03, 0x85, 0xfe, 0x9b, 0xf6, 0x70,
            0x22, 0xed, 0x5f, 0x96
        ]
    );
    assert!(db
        .query_row(
            "SELECT checkpoint_digest IS NULL FROM streams WHERE stream_id='catalog'",
            [],
            |row| row.get::<_, bool>(0)
        )
        .unwrap());
    assert_eq!(db.query_row("SELECT count(*) FROM sqlite_schema WHERE name IN ('keyed_values','workspace_reservations')", [], |row| row.get::<_, u32>(0)).unwrap(), 2);
}

#[test]
fn version_two_skips_the_already_applied_digest_step() {
    let (root, path) = historical(2);
    let owner = identity();
    let mut store = LibraryStore::open(root.path(), owner.clone()).unwrap();
    assert_eq!(
        store.load(&owner, "document-one").unwrap().checkpoint,
        Some(vec![1, 2, 255])
    );
    assert_eq!(version(&Connection::open(path).unwrap()), 3);
    assert_eq!(store.list_recovery(&owner).unwrap()[0].schema_version, 2);
}

#[test]
fn failing_backfill_rolls_back_schema_data_and_version_and_can_retry() {
    let (root, path) = historical(1);
    let db = Connection::open(&path).unwrap();
    db.execute_batch("CREATE TRIGGER fail_backfill BEFORE UPDATE ON streams BEGIN SELECT RAISE(ABORT, 'injected migration failure'); END;").unwrap();
    assert!(LibraryStore::open(root.path(), identity()).is_err());
    assert_eq!(version(&db), 1);
    assert_eq!(
        db.query_row(
            "SELECT count(*) FROM pragma_table_info('streams') WHERE name='checkpoint_digest'",
            [],
            |row| row.get::<_, u32>(0)
        )
        .unwrap(),
        0
    );
    assert_eq!(
        db.query_row(
            "SELECT hex(checkpoint) FROM streams WHERE stream_id='document-one'",
            [],
            |row| row.get::<_, String>(0)
        )
        .unwrap(),
        "0102FF"
    );
    assert_eq!(
        db.query_row("SELECT count(*) FROM journal_updates", [], |row| row
            .get::<_, u32>(0))
            .unwrap(),
        1
    );
    db.execute_batch("DROP TRIGGER fail_backfill;").unwrap();
    drop(db);
    let mut store = LibraryStore::open(root.path(), identity()).unwrap();
    assert_eq!(
        store.load(&identity(), "document-one").unwrap().updates,
        vec![vec![3, 4]]
    );
}

#[test]
fn reopening_current_schema_is_a_noop_and_creates_no_additional_backup() {
    let (root, path) = historical(1);
    let owner = identity();
    let first = LibraryStore::open(root.path(), owner.clone()).unwrap();
    let copies = first.list_recovery(&owner).unwrap();
    drop(first);
    for _ in 0..2 {
        let mut store = LibraryStore::open(root.path(), owner.clone()).unwrap();
        assert_eq!(store.list_recovery(&owner).unwrap(), copies);
        assert_eq!(
            store.load(&owner, "document-one").unwrap().updates,
            vec![vec![3, 4]]
        );
    }
    assert_eq!(version(&Connection::open(path).unwrap()), 3);
}

#[test]
fn new_libraries_keep_the_current_version_three_baseline() {
    let root = TempDir::new().unwrap();
    let mut store = LibraryStore::create(root.path(), identity()).unwrap();
    assert_eq!(version(&Connection::open(store.path()).unwrap()), 3);
    assert!(store.list_recovery(&identity()).unwrap().is_empty());
    assert_eq!(store.load(&identity(), "catalog").unwrap().sequence, "0");
}

#[test]
fn future_schema_and_foreign_identity_are_refused_before_backup_or_migration() {
    let (root, path) = historical(1);
    let foreign = LibraryIdentity::new("library-one", "other-account").unwrap();
    assert!(matches!(
        LibraryStore::open(root.path(), foreign),
        Err(LocalLibraryError::ForeignLibrary)
    ));
    let db = Connection::open(&path).unwrap();
    assert_eq!(version(&db), 1);
    db.pragma_update(None, "user_version", 99).unwrap();
    assert!(matches!(
        LibraryStore::open(root.path(), identity()),
        Err(LocalLibraryError::UnsupportedSchema(99))
    ));
    assert_eq!(version(&db), 99);
    assert!(!path.parent().unwrap().join("recovery").exists());
}

#[test]
fn later_sql_failure_rolls_back_earlier_steps_and_keeps_the_verified_source_copy() {
    let (root, path) = historical(1);
    let db = Connection::open(&path).unwrap();
    db.execute_batch("CREATE INDEX workspace_reservations ON streams(stream_id);")
        .unwrap();
    assert!(LibraryStore::open(root.path(), identity()).is_err());
    assert_eq!(version(&db), 1);
    assert_eq!(
        db.query_row(
            "SELECT count(*) FROM pragma_table_info('streams') WHERE name='checkpoint_digest'",
            [],
            |row| row.get::<_, u32>(0)
        )
        .unwrap(),
        0
    );
    assert_eq!(
        db.query_row(
            "SELECT count(*) FROM sqlite_schema WHERE name='keyed_values'",
            [],
            |row| row.get::<_, u32>(0)
        )
        .unwrap(),
        0
    );
    assert_eq!(
        db.query_row("SELECT hex(update_bytes) FROM journal_updates", [], |row| {
            row.get::<_, String>(0)
        })
        .unwrap(),
        "0304"
    );
    let recovery = path.parent().unwrap().join("recovery");
    let copies: Vec<_> = std::fs::read_dir(recovery)
        .unwrap()
        .map(|item| item.unwrap().path())
        .filter(|path| {
            path.extension()
                .is_some_and(|extension| extension == "sqlite3")
        })
        .collect();
    assert_eq!(copies.len(), 1);
    assert_eq!(version(&Connection::open(&copies[0]).unwrap()), 1);
    db.execute_batch("DROP INDEX workspace_reservations;")
        .unwrap();
    drop(db);
    let mut store = LibraryStore::open(root.path(), identity()).unwrap();
    assert_eq!(
        store.load(&identity(), "document-one").unwrap().checkpoint,
        Some(vec![1, 2, 255])
    );
}
