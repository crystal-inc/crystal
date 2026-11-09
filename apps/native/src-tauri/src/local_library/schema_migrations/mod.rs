//! Append-only history of the native library schema, independent of legacy import.
//! Existing databases retain their original user_version meaning: 1 is the
//! journal, 2 adds checkpoint integrity, and 3 adds values and reservations.
use super::{schema, LibraryStore, LocalLibraryError};
use rusqlite::{Connection, TransactionBehavior};
use rusqlite_migration::{Migrations, M};
use std::sync::LazyLock;

#[path = "002_checkpoint_digest.rs"]
mod checkpoint_digest;

// Never edit or reorder an applied step. Append a new step and increase
// SCHEMA_VERSION only when the stored representation actually changes.
static MIGRATIONS: LazyLock<Migrations<'static>> = LazyLock::new(|| {
    Migrations::new(vec![
        M::up(include_str!("001_initial.sql")),
        M::up_with_hook(checkpoint_digest::SQL, checkpoint_digest::backfill),
        M::up(include_str!("003_auxiliary.sql")),
    ])
});

// Only creation in an unpublished staging directory admits version zero.
// LibraryStore::open validates supported versions and identity before entry.
pub(super) fn apply(connection: &mut Connection) -> Result<(), LocalLibraryError> {
    let version: u32 = connection.query_row("PRAGMA user_version", [], |row| row.get(0))?;
    if version > schema::SCHEMA_VERSION {
        return Err(LocalLibraryError::UnsupportedSchema(version));
    }
    if version == schema::SCHEMA_VERSION {
        return Ok(());
    }
    // The helper owns both the transaction and user_version. Keep the existing
    // immediate write admission, then restore the store's normal deferred reads.
    connection.set_transaction_behavior(TransactionBehavior::Immediate);
    let result = MIGRATIONS.to_latest(connection);
    connection.set_transaction_behavior(TransactionBehavior::Deferred);
    result.map_err(|error| match error {
        rusqlite_migration::Error::RusqliteError { query, err } => {
            let cause = LocalLibraryError::from(err);
            // The helper leaves transaction/control statements unlabelled,
            // including COMMIT. Conservatively retain unknown commit outcomes.
            if query.is_empty() {
                LocalLibraryError::CommitUnknown(Box::new(cause))
            } else {
                cause
            }
        }
        _ => LocalLibraryError::Corrupt,
    })
}

impl LibraryStore {
    pub(super) fn upgrade_schema(&mut self, version: u32) -> Result<(), LocalLibraryError> {
        if !(1..schema::SCHEMA_VERSION).contains(&version) {
            return Err(LocalLibraryError::UnsupportedSchema(version));
        }
        self.backup(&self.identity.clone(), super::recovery::now_ms())?;
        apply(&mut self.connection)
    }
}

#[cfg(test)]
mod tests;
