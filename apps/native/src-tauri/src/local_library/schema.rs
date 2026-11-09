use super::LocalLibraryError;
use rusqlite::Connection;
use std::time::Duration;

pub(super) const SCHEMA_VERSION: u32 = 3;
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
