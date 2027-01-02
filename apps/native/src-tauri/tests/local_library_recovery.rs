use crystal_native_lib::local_library::{
    JournalSize, LibraryIdentity, LibraryStore, LocalLibraryError,
};
use tempfile::TempDir;
const DAY: i64 = 86_400_000;
fn library() -> (TempDir, LibraryIdentity, LibraryStore) {
    let root = TempDir::new().unwrap();
    let identity = LibraryIdentity::new("library-one", "account-one").unwrap();
    let mut store = LibraryStore::create(root.path(), identity.clone()).unwrap();
    store.reserve_document(&identity, "document-one").unwrap();
    (root, identity, store)
}
#[test]
fn checkpoint_preserves_newer_sequence() {
    let (root, identity, mut store) = library();
    let prefix = store
        .append(&identity, "document-one", "operation-one", &[1])
        .unwrap();
    let newest = store
        .append(&identity, "document-one", "operation-two", &[2])
        .unwrap();
    store
        .checkpoint(&identity, "document-one", &prefix.sequence, &[10])
        .unwrap();
    drop(store);
    let mut reopened = LibraryStore::open(root.path(), identity.clone()).unwrap();
    let loaded = reopened.load(&identity, "document-one").unwrap();
    assert_eq!(loaded.sequence, newest.sequence);
    assert_eq!(loaded.checkpoint, Some(vec![10]));
    assert_eq!(loaded.updates, vec![vec![2]]);
    assert!(reopened
        .resolve_receipt(&identity, "operation-one")
        .unwrap()
        .is_some());
}
#[test]
fn journal_size_reports_each_stream_before_and_after_a_checkpoint() {
    let (_root, identity, mut store) = library();
    let size = |checkpoint_bytes, update_count, update_bytes, largest_update_bytes| JournalSize {
        checkpoint_bytes,
        update_count,
        update_bytes,
        largest_update_bytes,
    };
    store.reserve_document(&identity, "document-two").unwrap();
    assert_eq!(
        store.journal_size(&identity, "document-one").unwrap(),
        size(0, 0, 0, 0)
    );
    store
        .append(&identity, "document-one", "import", &[1; 100_000])
        .unwrap();
    let prefix = store
        .append(&identity, "document-one", "edit", &[2; 7])
        .unwrap();
    store
        .append(&identity, "document-two", "other", &[3; 9])
        .unwrap();
    assert_eq!(
        store.journal_size(&identity, "document-one").unwrap(),
        size(0, 2, 100_007, 100_000)
    );
    store
        .checkpoint(&identity, "document-one", &prefix.sequence, &[4; 50_000])
        .unwrap();
    store
        .append(&identity, "document-one", "later", &[5; 3])
        .unwrap();
    assert_eq!(
        store.journal_size(&identity, "document-one").unwrap(),
        size(50_000, 1, 3, 3)
    );
    assert_eq!(
        store.journal_size(&identity, "unknown"),
        Err(LocalLibraryError::MissingStream)
    );
}
#[test]
fn recovery_keeps_three_verified_copies() {
    let (_root, identity, mut store) = library();
    for day in 1..=4 {
        store
            .append(
                &identity,
                "document-one",
                &format!("operation-{day}"),
                &[day as u8],
            )
            .unwrap();
        store.backup(&identity, day * DAY).unwrap();
    }
    let copies = store.list_recovery(&identity).unwrap();
    assert_eq!(copies.len(), 3);
    assert_eq!(
        copies
            .iter()
            .map(|copy| copy.created_at_ms)
            .collect::<Vec<_>>(),
        vec![4 * DAY, 3 * DAY, 2 * DAY]
    );
}
#[test]
fn daily_copy_runs_only_after_changes_and_is_not_repeated_the_same_day() {
    let (_root, identity, mut store) = library();
    assert!(store.backup_if_due(&identity, DAY).unwrap().is_none());
    store
        .append(&identity, "document-one", "operation-one", &[1])
        .unwrap();
    assert!(store.backup_if_due(&identity, DAY).unwrap().is_some());
    store
        .append(&identity, "document-one", "operation-two", &[2])
        .unwrap();
    assert!(store.backup_if_due(&identity, DAY + 1).unwrap().is_none());
    assert!(store.backup_if_due(&identity, 2 * DAY).unwrap().is_some());
    assert!(store.backup_if_due(&identity, 3 * DAY).unwrap().is_none());
}
#[test]
fn restore_creates_an_independent_library_and_preserves_the_original() {
    let (root, identity, mut store) = library();
    store
        .append(&identity, "document-one", "operation-one", &[1])
        .unwrap();
    let copy = store.backup(&identity, DAY).unwrap();
    store
        .append(&identity, "document-one", "operation-two", &[2])
        .unwrap();
    let restored_id = store
        .restore_to_new_library(&identity, &copy.copy_id)
        .unwrap();
    assert_ne!(restored_id, identity.library_id);
    let restored_identity = LibraryIdentity::new(&restored_id, &identity.account_id).unwrap();
    let mut restored = LibraryStore::open(root.path(), restored_identity.clone()).unwrap();
    assert_eq!(
        restored
            .load(&restored_identity, "document-one")
            .unwrap()
            .updates,
        vec![vec![1]]
    );
    assert_eq!(
        store.load(&identity, "document-one").unwrap().updates,
        vec![vec![1], vec![2]]
    );
}
#[test]
fn leftover_unfinished_legacy_import_marker_does_not_block_copies_or_restore() {
    let (root, identity, mut store) = library();
    store
        .append(&identity, "document-one", "operation-one", &[1])
        .unwrap();
    let path = store.path().to_owned();
    drop(store);
    // Dev libraries from the removed pre-release legacy-library import keep this table.
    let db = rusqlite::Connection::open(&path).unwrap();
    db.execute_batch("CREATE TABLE migration_meta(singleton INTEGER PRIMARY KEY CHECK(singleton=1),source_id TEXT NOT NULL,source_revision TEXT NOT NULL,complete INTEGER NOT NULL DEFAULT 0 CHECK(complete IN (0,1))) STRICT; INSERT INTO migration_meta(singleton,source_id,source_revision) VALUES(1,'source','revision');")
        .unwrap();
    drop(db);
    let reopened = LibraryStore::open(root.path(), identity.clone()).unwrap();
    let copy = reopened.backup(&identity, DAY).unwrap();
    assert!(reopened
        .list_recovery(&identity)
        .unwrap()
        .iter()
        .any(|listed| listed.copy_id == copy.copy_id));
    reopened
        .restore_to_new_library(&identity, &copy.copy_id)
        .unwrap();
}
#[test]
fn stale_or_invalid_checkpoints_cannot_truncate_the_journal() {
    let (_root, identity, mut store) = library();
    let first = store
        .append(&identity, "document-one", "operation-one", &[1])
        .unwrap();
    store
        .append(&identity, "document-one", "operation-two", &[2])
        .unwrap();
    store
        .checkpoint(&identity, "document-one", "2", &[20])
        .unwrap();
    assert!(matches!(
        store.checkpoint(&identity, "document-one", &first.sequence, &[10]),
        Err(LocalLibraryError::CheckpointConflict)
    ));
    assert!(store
        .checkpoint(&identity, "document-one", "900", &[90])
        .is_err());
    assert!(store
        .checkpoint(&identity, "document-one", "02", &[20])
        .is_err());
    assert_eq!(
        store.load(&identity, "document-one").unwrap().checkpoint,
        Some(vec![20])
    );
}
#[path = "support/local_library_child.rs"]
mod child;
#[test]
fn local_library_child() {
    child::child_entry();
}
#[test]
fn process_crashes_before_and_after_commit_preserve_the_correct_receipt() {
    for (point, committed) in [
        ("append-before-commit", false),
        ("append-after-commit", true),
    ] {
        let (root, identity, mut store) = library();
        store
            .append(&identity, "document-one", "operation-one", &[1])
            .unwrap();
        drop(store);
        child::terminate_at(root.path(), "append", point);
        let mut reopened = LibraryStore::open(root.path(), identity.clone()).unwrap();
        assert_eq!(
            reopened
                .resolve_receipt(&identity, "child-operation")
                .unwrap()
                .is_some(),
            committed
        );
        assert_eq!(
            reopened.load(&identity, "document-one").unwrap().sequence,
            if committed { "2" } else { "1" }
        );
    }
}
#[test]
fn process_crashes_cannot_split_checkpoint_publication_from_prefix_deletion() {
    for (point, committed) in [
        ("checkpoint-before-commit", false),
        ("checkpoint-after-commit", true),
    ] {
        let (root, identity, mut store) = library();
        store
            .append(&identity, "document-one", "operation-one", &[1])
            .unwrap();
        store
            .append(&identity, "document-one", "operation-two", &[2])
            .unwrap();
        drop(store);
        child::terminate_at(root.path(), "checkpoint", point);
        let mut reopened = LibraryStore::open(root.path(), identity.clone()).unwrap();
        let loaded = reopened.load(&identity, "document-one").unwrap();
        assert_eq!(loaded.sequence, "2");
        assert_eq!(
            loaded.checkpoint,
            if committed { Some(vec![10]) } else { None }
        );
        assert_eq!(
            loaded.updates,
            if committed {
                vec![vec![2]]
            } else {
                vec![vec![1], vec![2]]
            }
        );
    }
}
#[test]
fn interrupted_backup_never_removes_the_older_verified_copy() {
    for point in [
        "backup-stepped",
        "backup-before-promote",
        "backup-after-promote",
    ] {
        let (root, identity, mut store) = library();
        store
            .append(&identity, "document-one", "operation-one", &[1])
            .unwrap();
        let older = store.backup(&identity, DAY).unwrap();
        drop(store);
        child::terminate_at(root.path(), "backup", point);
        let mut reopened = LibraryStore::open(root.path(), identity.clone()).unwrap();
        let copies = reopened.list_recovery(&identity).unwrap();
        assert!(copies.iter().any(|copy| copy.copy_id == older.copy_id));
        assert_eq!(
            copies.len(),
            if point == "backup-after-promote" {
                2
            } else {
                1
            }
        );
        assert_eq!(
            reopened.load(&identity, "document-one").unwrap().sequence,
            "2"
        );
    }
}
#[test]
fn failed_candidate_integrity_is_never_promoted() {
    let (_root, identity, mut store) = library();
    store
        .append(&identity, "document-one", "operation-one", &[1])
        .unwrap();
    let older = store.backup(&identity, DAY).unwrap();
    store.test_install_hook(|point, path| {
        if point == "backup-before-verify" {
            rusqlite::Connection::open(path)
                .unwrap()
                .execute("UPDATE journal_updates SET update_bytes=?1", [vec![0]])
                .unwrap();
        }
    });
    assert!(matches!(
        store.backup(&identity, 2 * DAY),
        Err(LocalLibraryError::Corrupt)
    ));
    assert_eq!(
        store
            .list_recovery(&identity)
            .unwrap()
            .iter()
            .map(|copy| &copy.copy_id)
            .collect::<Vec<_>>(),
        vec![&older.copy_id]
    );
}
#[test]
fn a_changed_byte_anywhere_in_a_large_value_is_found() {
    // Larger than the pieces a value is checked in, and no multiple of them.
    let bytes: Vec<u8> = (0..700_001_u32).map(|at| (at % 251) as u8).collect();
    for (table, column) in [
        ("streams", "checkpoint"),
        ("journal_updates", "update_bytes"),
        ("keyed_values", "value_bytes"),
    ] {
        for place in [0, 262_144, bytes.len() - 1] {
            let (_root, identity, mut store) = library();
            let prefix = store
                .append(&identity, "document-one", "operation-one", &[1])
                .unwrap();
            store
                .checkpoint(&identity, "document-one", &prefix.sequence, &bytes)
                .unwrap();
            store
                .append(&identity, "document-one", "operation-two", &bytes)
                .unwrap();
            store
                .compare_exchange_value(&identity, "key", None, Some(&bytes))
                .unwrap();
            let loaded = store.load(&identity, "document-one").unwrap();
            assert_eq!(loaded.checkpoint.as_ref(), Some(&bytes));
            assert_eq!(loaded.updates, vec![bytes.clone()]);
            store.backup(&identity, DAY).unwrap();
            let mut changed = bytes.clone();
            changed[place] ^= 1;
            store.test_install_hook(move |point, path| {
                if point == "backup-before-verify" {
                    rusqlite::Connection::open(path)
                        .unwrap()
                        .execute(&format!("UPDATE {table} SET {column}=?1"), [&changed])
                        .unwrap();
                }
            });
            assert!(
                matches!(
                    store.backup(&identity, 2 * DAY),
                    Err(LocalLibraryError::Corrupt)
                ),
                "{table} at {place}"
            );
        }
    }
}
#[test]
fn a_copy_without_a_column_the_library_needs_is_refused_even_when_it_holds_no_rows() {
    for (table, column) in [
        ("journal_updates", "update_bytes"),
        ("keyed_values", "value_bytes"),
    ] {
        let (_root, identity, mut store) = library();
        let prefix = store
            .append(&identity, "document-one", "operation-one", &[1])
            .unwrap();
        store
            .checkpoint(&identity, "document-one", &prefix.sequence, &[10])
            .unwrap();
        store.test_install_hook(move |point, path| {
            if point == "backup-before-verify" {
                rusqlite::Connection::open(path)
                    .unwrap()
                    .execute_batch(&format!("ALTER TABLE {table} RENAME COLUMN {column} TO x"))
                    .unwrap();
            }
        });
        assert!(
            matches!(
                store.backup(&identity, DAY),
                Err(LocalLibraryError::Corrupt)
            ),
            "{table}"
        );
    }
}
#[test]
fn a_document_stored_as_text_is_refused() {
    for (table, column) in [
        ("streams", "checkpoint"),
        ("journal_updates", "update_bytes"),
    ] {
        let (root, identity, mut store) = library();
        let prefix = store
            .append(&identity, "document-one", "operation-one", b"one")
            .unwrap();
        store
            .checkpoint(&identity, "document-one", &prefix.sequence, b"both")
            .unwrap();
        store
            .append(&identity, "document-one", "operation-two", b"two")
            .unwrap();
        let path = store.path().to_owned();
        drop(store);
        // A strict table refuses text, so the rule is lifted while it is written.
        let edit = |sql: &str| {
            let db = rusqlite::Connection::open(&path).unwrap();
            db.execute_batch(sql).unwrap();
        };
        edit(&format!("PRAGMA writable_schema=ON; UPDATE sqlite_schema SET sql=replace(sql,'STRICT','') WHERE name='{table}';"));
        edit(&format!(
            "UPDATE {table} SET {column}=CAST({column} AS TEXT);"
        ));
        edit(&format!("PRAGMA writable_schema=ON; UPDATE sqlite_schema SET sql=sql||' STRICT' WHERE name='{table}';"));
        let mut reopened = LibraryStore::open(root.path(), identity.clone()).unwrap();
        assert!(
            matches!(
                reopened.load(&identity, "document-one"),
                Err(LocalLibraryError::Corrupt)
            ),
            "{table}"
        );
    }
}
#[test]
fn a_damaged_newest_copy_leaves_the_older_one_as_the_latest() {
    let (_root, identity, mut store) = library();
    for day in 1..=2 {
        store
            .append(
                &identity,
                "document-one",
                &format!("operation-{day}"),
                &[day as u8],
            )
            .unwrap();
        store.backup(&identity, day * DAY).unwrap();
    }
    assert!(store.backup_if_due(&identity, 2 * DAY).unwrap().is_none());
    let newest = store.list_recovery(&identity).unwrap()[0].copy_id.clone();
    let recovery = store.path().parent().unwrap().join("recovery");
    rusqlite::Connection::open(recovery.join(format!("copy-{newest}.sqlite3")))
        .unwrap()
        .execute("UPDATE journal_updates SET update_bytes=x'00'", [])
        .unwrap();
    assert!(store.backup_if_due(&identity, 2 * DAY).unwrap().is_some());
}
#[test]
fn schema_upgrade_creates_a_verified_copy_before_changing_the_database() {
    let (root, identity, mut store) = library();
    store
        .append(&identity, "document-one", "operation-one", &[1])
        .unwrap();
    let path = store.path().to_owned();
    drop(store);
    // Emulate the previous schema exactly; its journal already has digest/lineage fences.
    let db = rusqlite::Connection::open(&path).unwrap();
    db.execute_batch("ALTER TABLE streams DROP COLUMN checkpoint_digest; PRAGMA user_version=1;")
        .unwrap();
    drop(db);
    let mut reopened = LibraryStore::open(root.path(), identity.clone()).unwrap();
    assert!(reopened
        .list_recovery(&identity)
        .unwrap()
        .iter()
        .any(|copy| copy.schema_version == 1));
    assert_eq!(
        reopened.load(&identity, "document-one").unwrap().updates,
        vec![vec![1]]
    );
}
#[test]
fn retention_prefers_newer_data_even_if_the_system_clock_moves_backwards() {
    let (_root, identity, mut store) = library();
    for edit in 1..=4 {
        store
            .append(
                &identity,
                "document-one",
                &format!("operation-{edit}"),
                &[edit as u8],
            )
            .unwrap();
        store.backup(&identity, (5 - edit) * DAY).unwrap();
    }
    let copies = store.list_recovery(&identity).unwrap();
    assert_eq!(
        copies.iter().map(|copy| &copy.sequence).collect::<Vec<_>>(),
        vec!["4", "3", "2"]
    );
}
#[test]
fn writer_schedules_one_changed_daily_copy_without_a_manual_save() {
    use crystal_native_lib::local_library::LibraryWriter;
    let root = TempDir::new().unwrap();
    let identity = LibraryIdentity::new("library-one", "account-one").unwrap();
    let writer = LibraryWriter::create(root.path().to_owned(), identity.clone()).unwrap();
    writer.reserve_document(&identity, "document-one").unwrap();
    writer
        .append(&identity, "document-one", "operation-one", vec![1])
        .unwrap();
    writer.test_wait_for_backup(&identity).unwrap();
    let copies = writer.list_recovery(&identity).unwrap();
    assert_eq!(copies.len(), 1);
    assert_eq!(copies[0].sequence, "1");
    writer
        .append(&identity, "document-one", "operation-two", vec![2])
        .unwrap();
    writer.test_wait_for_backup(&identity).unwrap();
    assert_eq!(writer.list_recovery(&identity).unwrap()[0].sequence, "1");
}
#[test]
fn writer_commits_while_a_backup_is_paused_between_pages() {
    use crystal_native_lib::local_library::LibraryWriter;
    use std::sync::{
        atomic::{AtomicBool, Ordering},
        mpsc, Arc, Barrier,
    };
    let root = TempDir::new().unwrap();
    let identity = LibraryIdentity::new("library-one", "account-one").unwrap();
    let writer = LibraryWriter::create(root.path().to_owned(), identity.clone()).unwrap();
    writer.reserve_document(&identity, "document-one").unwrap();
    let started = Arc::new(Barrier::new(2));
    let release = Arc::new(Barrier::new(2));
    let once = AtomicBool::new(false);
    let started_hook = started.clone();
    let release_hook = release.clone();
    writer.test_install_backup_hook(move |point, _| {
        if point == "backup-stepped" && !once.swap(true, Ordering::AcqRel) {
            started_hook.wait();
            release_hook.wait();
        }
    });
    writer
        .append(
            &identity,
            "document-one",
            "operation-one",
            vec![1; 2 * 1024 * 1024],
        )
        .unwrap();
    started.wait();
    let writing = writer.clone();
    let actor = identity.clone();
    let (sender, receipt) = mpsc::channel();
    std::thread::spawn(move || {
        let _ = sender.send(writing.append(&actor, "document-one", "operation-two", vec![2]));
    });
    let committed = receipt.recv_timeout(std::time::Duration::from_secs(3));
    release.wait();
    assert_eq!(committed.unwrap().unwrap().sequence, "2");
    writer.test_wait_for_backup(&identity).unwrap();
    assert_eq!(
        writer.load(&identity, "document-one").unwrap().sequence,
        "2"
    );
}
#[test]
fn corrupt_original_can_restore_a_verified_copy_without_opening_or_rewriting_the_original() {
    let (root, identity, mut store) = library();
    store
        .append(&identity, "document-one", "before-corruption", &[0, 255, 7])
        .unwrap();
    let copy = store.backup(&identity, DAY).unwrap();
    let original = store.path().to_owned();
    drop(store);
    let corrupt = b"intentionally damaged original";
    std::fs::write(&original, corrupt).unwrap();
    let restored = LibraryStore::restore_copy(root.path(), &identity, &copy.copy_id).unwrap();
    assert_ne!(restored, identity.library_id);
    assert_eq!(std::fs::read(&original).unwrap(), corrupt);
    let next = LibraryIdentity::new(&restored, &identity.account_id).unwrap();
    let mut reopened = LibraryStore::open(root.path(), next.clone()).unwrap();
    assert_eq!(
        reopened.load(&next, "document-one").unwrap().updates,
        vec![vec![0, 255, 7]]
    );
}
