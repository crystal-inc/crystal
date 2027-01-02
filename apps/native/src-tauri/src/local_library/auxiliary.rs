use super::{
    stored_bytes::{expect_blob, StoredBytes},
    types::{validate_id, validate_operation_id},
    CompareExchangeResult, LibraryIdentity, LibraryStore, LocalLibraryError, StoredValue,
    WorkspaceReservation,
};
use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use sha2::{Digest, Sha256};
pub(super) fn validate_key(key: &str) -> Result<(), LocalLibraryError> {
    if key.is_empty() || key.len() > 1024 || key.chars().any(char::is_control) {
        return Err(LocalLibraryError::InvalidIdentity);
    }
    Ok(())
}
fn advance(connection: &Connection) -> Result<i64, LocalLibraryError> {
    connection.query_row("UPDATE library_meta SET head_sequence=head_sequence+1 WHERE singleton=1 AND head_sequence<9223372036854775807 RETURNING head_sequence",[],|row|row.get(0)).optional()?.ok_or(LocalLibraryError::SequenceExhausted)
}
impl LibraryStore {
    pub fn get_values(
        &mut self,
        identity: &LibraryIdentity,
        keys: &[String],
    ) -> Result<Vec<StoredValue>, LocalLibraryError> {
        self.require_binding(identity)?;
        if keys.len() > 1_000_000 {
            return Err(LocalLibraryError::ResourceLimit);
        }
        for key in keys {
            validate_key(key)?;
        }
        let transaction = self.connection.transaction()?;
        let mut result = Vec::with_capacity(keys.len());
        for key in keys {
            let entry: Option<(i64, Vec<u8>, Vec<u8>)> = transaction
                .query_row(
                    "SELECT version,value_bytes,digest FROM keyed_values WHERE key=?1",
                    [key],
                    |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
                )
                .optional()?;
            result.push(match entry {
                Some((version, value, digest)) => {
                    if Sha256::digest(&value).to_vec() != digest {
                        return Err(LocalLibraryError::Corrupt);
                    }
                    StoredValue {
                        version: Some(version.to_string()),
                        value: Some(value),
                    }
                }
                None => StoredValue {
                    version: None,
                    value: None,
                },
            });
        }
        transaction.commit()?;
        Ok(result)
    }
    pub fn compare_exchange_value(
        &mut self,
        identity: &LibraryIdentity,
        key: &str,
        expected: Option<&str>,
        value: Option<&[u8]>,
    ) -> Result<CompareExchangeResult, LocalLibraryError> {
        self.require_binding(identity)?;
        validate_key(key)?;
        if value.is_some_and(|bytes| bytes.len() > 512 * 1024 * 1024 || bytes.is_empty()) {
            return Err(LocalLibraryError::ResourceLimit);
        }
        if let Some(version) = expected {
            let parsed = version
                .parse::<i64>()
                .map_err(|_| LocalLibraryError::InvalidIdentity)?;
            if parsed <= 0 || parsed.to_string() != version {
                return Err(LocalLibraryError::InvalidIdentity);
            }
        }
        let transaction = self
            .connection
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        let current: Option<i64> = transaction
            .query_row(
                "SELECT version FROM keyed_values WHERE key=?1",
                [key],
                |row| row.get(0),
            )
            .optional()?;
        if current.map(|v| v.to_string()).as_deref() != expected {
            return Ok(CompareExchangeResult {
                applied: false,
                version: current.map(|v| v.to_string()),
            });
        }
        let version = advance(&transaction)?;
        if let Some(bytes) = value {
            transaction.execute("INSERT INTO keyed_values(key,version,value_bytes,digest) VALUES(?1,?2,?3,?4) ON CONFLICT(key) DO UPDATE SET version=excluded.version,value_bytes=excluded.value_bytes,digest=excluded.digest",params![key,version,bytes,Sha256::digest(bytes).to_vec()])?;
        } else {
            transaction.execute("DELETE FROM keyed_values WHERE key=?1", [key])?;
        }
        transaction
            .commit()
            .map_err(|error| LocalLibraryError::CommitUnknown(Box::new(error.into())))?;
        Ok(CompareExchangeResult {
            applied: true,
            version: value.map(|_| version.to_string()),
        })
    }
    pub fn reserve_workspace(
        &mut self,
        identity: &LibraryIdentity,
        workspace: &str,
        attempt: &str,
    ) -> Result<WorkspaceReservation, LocalLibraryError> {
        self.require_binding(identity)?;
        validate_id(workspace)?;
        validate_operation_id(attempt)?;
        if workspace == "catalog" {
            return Err(LocalLibraryError::InvalidIdentity);
        }
        let transaction = self
            .connection
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        let existing: Option<(String, String)> = transaction
            .query_row(
                "SELECT attempt_id,token FROM workspace_reservations WHERE workspace_id=?1",
                [workspace],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .optional()?;
        if let Some((old, token)) = existing {
            if old != attempt {
                return Err(LocalLibraryError::AlreadyExists);
            }
            return Ok(WorkspaceReservation {
                library_id: identity.library_id.clone(),
                workspace_id: workspace.into(),
                attempt_id: attempt.into(),
                token,
            });
        }
        transaction
            .execute(
                "INSERT INTO streams(stream_id,kind) VALUES(?1,'document')",
                [workspace],
            )
            .map_err(|error| {
                if error.sqlite_error_code() == Some(rusqlite::ErrorCode::ConstraintViolation) {
                    LocalLibraryError::AlreadyExists
                } else {
                    error.into()
                }
            })?;
        let token = uuid::Uuid::new_v4().to_string();
        transaction.execute("INSERT INTO workspace_reservations(workspace_id,attempt_id,token,state) VALUES(?1,?2,?3,'reserved')",params![workspace,attempt,token])?;
        advance(&transaction)?;
        transaction
            .commit()
            .map_err(|error| LocalLibraryError::CommitUnknown(Box::new(error.into())))?;
        Ok(WorkspaceReservation {
            library_id: identity.library_id.clone(),
            workspace_id: workspace.into(),
            attempt_id: attempt.into(),
            token,
        })
    }
    pub fn reservation_state(
        &self,
        identity: &LibraryIdentity,
        reservation: &WorkspaceReservation,
    ) -> Result<String, LocalLibraryError> {
        self.require_binding(identity)?;
        if reservation.library_id != identity.library_id {
            return Err(LocalLibraryError::ForeignLibrary);
        }
        self.connection.query_row("SELECT state FROM workspace_reservations WHERE workspace_id=?1 AND attempt_id=?2 AND token=?3",params![reservation.workspace_id,reservation.attempt_id,reservation.token],|row|row.get(0)).optional()?.ok_or(LocalLibraryError::OperationConflict)
    }
    pub fn set_reservation_state(
        &mut self,
        identity: &LibraryIdentity,
        reservation: &WorkspaceReservation,
        next: &str,
    ) -> Result<(), LocalLibraryError> {
        let current = self.reservation_state(identity, reservation)?;
        if current == next {
            return Ok(());
        }
        if !matches!(
            (current.as_str(), next),
            ("reserved", "populated") | ("populated", "published")
        ) {
            return Err(LocalLibraryError::OperationConflict);
        }
        let transaction = self
            .connection
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        if next == "populated" {
            let head: i64 = transaction.query_row(
                "SELECT head_sequence FROM streams WHERE stream_id=?1",
                [&reservation.workspace_id],
                |row| row.get(0),
            )?;
            if head == 0 {
                return Err(LocalLibraryError::InvalidUpdate);
            }
        }
        let changed=transaction.execute("UPDATE workspace_reservations SET state=?2 WHERE workspace_id=?1 AND state=?3 AND token=?4",params![reservation.workspace_id,next,current,reservation.token])?;
        if changed != 1 {
            return Err(LocalLibraryError::OperationConflict);
        }
        advance(&transaction)?;
        transaction
            .commit()
            .map_err(|error| LocalLibraryError::CommitUnknown(Box::new(error.into())))?;
        Ok(())
    }
    pub fn restart_reservation(
        &mut self,
        identity: &LibraryIdentity,
        reservation: &WorkspaceReservation,
    ) -> Result<(), LocalLibraryError> {
        if self.reservation_state(identity, reservation)? != "reserved" {
            return Err(LocalLibraryError::OperationConflict);
        }
        let transaction = self
            .connection
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        let valid:bool=transaction.query_row("SELECT EXISTS(SELECT 1 FROM workspace_reservations WHERE workspace_id=?1 AND token=?2 AND state='reserved')",params![reservation.workspace_id,reservation.token],|row|row.get(0))?;
        if !valid {
            return Err(LocalLibraryError::OperationConflict);
        }
        transaction.execute(
            "DELETE FROM journal_updates WHERE stream_id=?1",
            [&reservation.workspace_id],
        )?;
        transaction.execute(
            "DELETE FROM append_receipts WHERE stream_id=?1",
            [&reservation.workspace_id],
        )?;
        transaction.execute("UPDATE streams SET checkpoint=NULL,checkpoint_digest=NULL,checkpoint_sequence=0,head_sequence=0 WHERE stream_id=?1",[&reservation.workspace_id])?;
        advance(&transaction)?;
        transaction
            .commit()
            .map_err(|error| LocalLibraryError::CommitUnknown(Box::new(error.into())))?;
        Ok(())
    }
    pub fn release_reservation(
        &mut self,
        identity: &LibraryIdentity,
        reservation: &WorkspaceReservation,
    ) -> Result<(), LocalLibraryError> {
        let state = self.reservation_state(identity, reservation)?;
        if state != "reserved" {
            return Ok(());
        }
        let transaction = self
            .connection
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        // The exact token must still own an unfinished stream in this transaction.
        let removed=transaction.execute("DELETE FROM workspace_reservations WHERE workspace_id=?1 AND token=?2 AND state='reserved'",params![reservation.workspace_id,reservation.token])?;
        if removed != 1 {
            return Err(LocalLibraryError::OperationConflict);
        }
        transaction.execute(
            "DELETE FROM journal_updates WHERE stream_id=?1",
            [&reservation.workspace_id],
        )?;
        transaction.execute(
            "DELETE FROM append_receipts WHERE stream_id=?1",
            [&reservation.workspace_id],
        )?;
        transaction.execute(
            "DELETE FROM streams WHERE stream_id=?1",
            [&reservation.workspace_id],
        )?;
        advance(&transaction)?;
        transaction
            .commit()
            .map_err(|error| LocalLibraryError::CommitUnknown(Box::new(error.into())))?;
        Ok(())
    }
}
pub(super) fn verify_auxiliary(connection: &Connection) -> Result<(), LocalLibraryError> {
    let mut statement =
        connection.prepare("SELECT rowid,typeof(value_bytes),digest FROM keyed_values")?;
    let rows = statement.query_map([], |row| {
        Ok((
            row.get::<_, i64>(0)?,
            row.get::<_, String>(1)?,
            row.get::<_, Vec<u8>>(2)?,
        ))
    })?;
    let mut stored = StoredBytes::new(connection, c"keyed_values", c"value_bytes");
    for row in rows {
        let (row, stored_type, digest) = row?;
        expect_blob(&stored_type)?;
        if stored.digest(row)?.as_slice() != digest {
            return Err(LocalLibraryError::Corrupt);
        }
    }
    let broken:bool=connection.query_row("SELECT EXISTS(SELECT 1 FROM workspace_reservations r LEFT JOIN streams s ON s.stream_id=r.workspace_id WHERE s.stream_id IS NULL OR (r.state!='reserved' AND s.head_sequence=0))",[],|row|row.get(0))?;
    if broken {
        return Err(LocalLibraryError::Corrupt);
    }
    Ok(())
}
