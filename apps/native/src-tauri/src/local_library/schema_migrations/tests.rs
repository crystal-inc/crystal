use super::*;

#[test]
fn empty_database_runs_the_complete_historical_chain() {
    let directory = tempfile::TempDir::new().unwrap();
    let mut connection = Connection::open(directory.path().join("library.sqlite3")).unwrap();
    apply(&mut connection).unwrap();
    assert_eq!(
        connection
            .query_row("PRAGMA user_version", [], |row| row.get::<_, u32>(0))
            .unwrap(),
        3
    );
    connection.execute("INSERT INTO library_meta(singleton, library_id, account_id) VALUES(1, 'library-one', 'account-one')", []).unwrap();
    connection.execute("INSERT INTO streams(stream_id, kind, checkpoint_digest) VALUES('catalog', 'catalog', NULL)", []).unwrap();
    connection.execute("INSERT INTO keyed_values(key, version, value_bytes, digest) VALUES('key', 1, X'01', X'02')", []).unwrap();
    connection.execute("INSERT INTO workspace_reservations(workspace_id, attempt_id, token, state) VALUES('catalog', 'attempt', 'token', 'reserved')", []).unwrap();
}

#[test]
fn registered_history_is_valid() {
    MIGRATIONS.validate().unwrap();
}

#[test]
fn migration_entry_refuses_a_future_database_without_changing_it() {
    let directory = tempfile::TempDir::new().unwrap();
    let mut connection = Connection::open(directory.path().join("future.sqlite3")).unwrap();
    connection.execute_batch("CREATE TABLE future_data(value TEXT); INSERT INTO future_data VALUES('keep'); PRAGMA user_version=99;").unwrap();
    assert_eq!(
        apply(&mut connection),
        Err(LocalLibraryError::UnsupportedSchema(99))
    );
    assert_eq!(
        connection
            .query_row("SELECT value FROM future_data", [], |row| row
                .get::<_, String>(0))
            .unwrap(),
        "keep"
    );
    assert_eq!(
        connection
            .query_row("PRAGMA user_version", [], |row| row.get::<_, u32>(0))
            .unwrap(),
        99
    );
}
