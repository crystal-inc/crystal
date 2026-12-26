use super::{types::validate_id, JournalSize, LibraryIdentity, LibraryStore, LocalLibraryError};
use rusqlite::{params, OptionalExtension, TransactionBehavior};
use sha2::{Digest, Sha256};

impl LibraryStore {
    /// SQLite reads length(BLOB) from the record header, so no payload is loaded.
    pub fn journal_size(
        &self,
        identity: &LibraryIdentity,
        stream: &str,
    ) -> Result<JournalSize, LocalLibraryError> {
        self.require_binding(identity)?;
        validate_id(stream)?;
        let checkpoint_bytes = self
            .connection
            .query_row(
                "SELECT COALESCE(length(checkpoint),0) FROM streams WHERE stream_id=?1",
                [stream],
                |row| row.get(0),
            )
            .optional()?
            .ok_or(LocalLibraryError::MissingStream)?;
        Ok(self.connection.query_row(
            "SELECT COUNT(*),COALESCE(SUM(length(update_bytes)),0),COALESCE(MAX(length(update_bytes)),0) FROM journal_updates WHERE stream_id=?1",
            [stream],
            |row| {
                Ok(JournalSize {
                    checkpoint_bytes,
                    update_count: row.get(0)?,
                    update_bytes: row.get(1)?,
                    largest_update_bytes: row.get(2)?,
                })
            },
        )?)
    }
    pub fn checkpoint(
        &mut self,
        identity: &LibraryIdentity,
        stream: &str,
        through_sequence: &str,
        snapshot: &[u8],
    ) -> Result<(), LocalLibraryError> {
        self.require_binding(identity)?;
        validate_id(stream)?;
        let through: i64 = through_sequence
            .parse()
            .map_err(|_| LocalLibraryError::CheckpointConflict)?;
        if through < 0 || through.to_string() != through_sequence || snapshot.is_empty() {
            return Err(LocalLibraryError::CheckpointConflict);
        }
        let transaction = self
            .connection
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        let (old, head, digest): (i64,i64,Option<Vec<u8>>) = transaction.query_row("SELECT checkpoint_sequence,head_sequence,checkpoint_digest FROM streams WHERE stream_id=?1", [stream], |row| Ok((row.get(0)?,row.get(1)?,row.get(2)?))).optional()?.ok_or(LocalLibraryError::MissingStream)?;
        let snapshot_digest = Sha256::digest(snapshot).to_vec();
        if through < old || through > head {
            return Err(LocalLibraryError::CheckpointConflict);
        }
        if through == old && digest.is_some() {
            return if digest == Some(snapshot_digest) {
                Ok(())
            } else {
                Err(LocalLibraryError::CheckpointConflict)
            };
        }
        if through > 0 {
            let exists: bool = transaction.query_row(
                "SELECT EXISTS(SELECT 1 FROM append_receipts WHERE stream_id=?1 AND sequence=?2)",
                params![stream, through],
                |row| row.get(0),
            )?;
            if !exists {
                return Err(LocalLibraryError::CheckpointConflict);
            }
        }
        transaction.execute("UPDATE streams SET checkpoint=?2,checkpoint_digest=?3,checkpoint_sequence=?4 WHERE stream_id=?1", params![stream,snapshot,snapshot_digest,through])?;
        transaction.execute(
            "DELETE FROM journal_updates WHERE stream_id=?1 AND sequence<=?2",
            params![stream, through],
        )?;
        self.hooks.hit("checkpoint-before-commit", &self.path);
        transaction
            .commit()
            .map_err(|error| LocalLibraryError::CommitUnknown(Box::new(error.into())))?;
        self.hooks.hit("checkpoint-after-commit", &self.path);
        Ok(())
    }
}
