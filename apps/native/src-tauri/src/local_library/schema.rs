use super::LocalLibraryError;
use rusqlite::Connection;
use std::time::Duration;

pub(super) const SCHEMA_VERSION: u32 = 3;
pub(super) const CREATE_SCHEMA: &str = "
CREATE TABLE library_meta (
 singleton INTEGER PRIMARY KEY CHECK(singleton=1),
 library_id TEXT NOT NULL,
 account_id TEXT NOT NULL,
 head_sequence INTEGER NOT NULL DEFAULT 0 CHECK(head_sequence>=0)
) STRICT;
CREATE TABLE streams (
 stream_id TEXT PRIMARY KEY,
 kind TEXT NOT NULL CHECK(kind IN ('document','catalog')),
 checkpoint BLOB,
 checkpoint_digest BLOB,
 checkpoint_sequence INTEGER NOT NULL DEFAULT 0 CHECK(checkpoint_sequence>=0),
 head_sequence INTEGER NOT NULL DEFAULT 0 CHECK(head_sequence>=checkpoint_sequence)
) STRICT;
CREATE TABLE append_receipts (
 operation_id TEXT PRIMARY KEY,
 stream_id TEXT NOT NULL REFERENCES streams(stream_id),
 sequence INTEGER NOT NULL UNIQUE CHECK(sequence>0),
 previous_sequence INTEGER NOT NULL CHECK(previous_sequence>=0 AND previous_sequence<sequence),
 digest BLOB NOT NULL
) STRICT;
CREATE TABLE journal_updates (
 sequence INTEGER PRIMARY KEY REFERENCES append_receipts(sequence),
 stream_id TEXT NOT NULL REFERENCES streams(stream_id),
 update_bytes BLOB NOT NULL
) STRICT;
CREATE INDEX journal_stream_sequence ON journal_updates(stream_id,sequence);

";

pub(super) const CREATE_AUX_SCHEMA: &str = "
CREATE TABLE IF NOT EXISTS keyed_values (
 key TEXT PRIMARY KEY, version INTEGER NOT NULL CHECK(version>0),
 value_bytes BLOB NOT NULL, digest BLOB NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS workspace_reservations (
 workspace_id TEXT PRIMARY KEY REFERENCES streams(stream_id),
 attempt_id TEXT NOT NULL, token TEXT NOT NULL UNIQUE,
 state TEXT NOT NULL CHECK(state IN ('reserved','populated','published'))
) STRICT;
";

pub(super) fn configure(connection: &Connection) -> Result<(), LocalLibraryError> {
    if rusqlite::version_number() < 3_051_003 {
        return Err(LocalLibraryError::UnsupportedSqlite);
    }
    connection.busy_timeout(Duration::from_millis(500))?;
    connection.execute_batch("PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA fullfsync=ON; PRAGMA checkpoint_fullfsync=ON; PRAGMA foreign_keys=ON;")?;
    Ok(())
}

/// Only an empty, version-zero schema is a recognizable interrupted initialization.
/// Unknown schemas are never deleted, adopted or rewritten.
pub(super) fn uninitialized(connection: &Connection) -> Result<bool, LocalLibraryError> {
    let version: u32 = connection.query_row("PRAGMA user_version", [], |row| row.get(0))?;
    let objects: i64 = connection.query_row(
        "SELECT count(*) FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%'",
        [],
        |row| row.get(0),
    )?;
    Ok(version == 0 && objects == 0)
}
