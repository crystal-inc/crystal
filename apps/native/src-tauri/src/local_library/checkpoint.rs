use super::{schema, types::validate_id, LibraryIdentity, LibraryStore, LocalLibraryError};
use rusqlite::{params, OptionalExtension, TransactionBehavior};
use sha2::{Digest, Sha256};

impl LibraryStore {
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
    pub(super) fn upgrade_schema(&mut self, version: u32) -> Result<(), LocalLibraryError> {
        if !(1..schema::SCHEMA_VERSION).contains(&version) {
            return Err(LocalLibraryError::UnsupportedSchema(version));
        }
        let now = super::recovery::now_ms();
        self.backup(&self.identity.clone(), now)?;
        let transaction = self
            .connection
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        if version == 1 {
            transaction.execute_batch("ALTER TABLE streams ADD COLUMN checkpoint_digest BLOB;")?;
            let snapshots = {
                let mut query = transaction.prepare(
                    "SELECT stream_id,checkpoint FROM streams WHERE checkpoint IS NOT NULL",
                )?;
                let rows = query.query_map([], |row| {
                    Ok((row.get::<_, String>(0)?, row.get::<_, Vec<u8>>(1)?))
                })?;
                rows.collect::<Result<Vec<_>, _>>()?
            };
            for (stream, bytes) in snapshots {
                transaction.execute(
                    "UPDATE streams SET checkpoint_digest=?2 WHERE stream_id=?1",
                    params![stream, Sha256::digest(bytes).to_vec()],
                )?;
            }
        }
        transaction.execute_batch(schema::CREATE_AUX_SCHEMA)?;
        transaction.pragma_update(None, "user_version", schema::SCHEMA_VERSION)?;
        transaction
            .commit()
            .map_err(|error| LocalLibraryError::CommitUnknown(Box::new(error.into())))?;
        Ok(())
    }
}
