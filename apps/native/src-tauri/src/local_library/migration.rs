//! A migration gets a separate native-assigned destination. Reserving its mapping precedes file creation.
use super::LocalLibraryError;
use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use uuid::Uuid;
pub(super) fn destination(
    index: &mut Connection,
    account: &str,
    source: &str,
    revision: &str,
) -> Result<String, LocalLibraryError> {
    let digest =
        |value: &str| value.len() == 64 && value.bytes().all(|byte| byte.is_ascii_hexdigit());
    if !digest(source) || !digest(revision) {
        return Err(LocalLibraryError::InvalidIdentity);
    }
    let tx = index.transaction_with_behavior(TransactionBehavior::Immediate)?;
    tx.execute_batch("CREATE TABLE IF NOT EXISTS migration_libraries(account_id TEXT NOT NULL,source_id TEXT NOT NULL,source_revision TEXT NOT NULL,library_id TEXT NOT NULL REFERENCES libraries(library_id),complete INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(account_id,source_id,source_revision)) STRICT;")?;
    let prior:Option<String>=tx.query_row("SELECT library_id FROM migration_libraries WHERE account_id=?1 AND source_id=?2 AND source_revision=?3",params![account,source,revision],|row|row.get(0)).optional()?;
    let library = if let Some(prior) = prior {
        prior
    } else {
        let library = Uuid::new_v4().to_string();
        tx.execute(
            "INSERT INTO libraries(library_id,account_id) VALUES(?1,?2)",
            params![library, account],
        )?;
        tx.execute("INSERT INTO migration_libraries(account_id,source_id,source_revision,library_id) VALUES(?1,?2,?3,?4)",params![account,source,revision,library])?;
        library
    };
    tx.commit()?;
    Ok(library)
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Receipt {
    version: u8,
    source_id: String,
    revision: String,
    library_id: String,
    documents: Vec<DocumentReceipt>,
}
#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct DocumentReceipt {
    stream_id: String,
    revision: String,
    sequence: String,
}
pub(super) fn complete(
    index: &Connection,
    lease: &super::registry::Lease,
    source: &str,
    revision: &str,
) -> Result<(), LocalLibraryError> {
    use sha2::{Digest, Sha256};
    let mapped:bool=index.query_row("SELECT EXISTS(SELECT 1 FROM migration_libraries WHERE account_id=?1 AND source_id=?2 AND source_revision=?3 AND library_id=?4)",params![lease.identity.account_id,source,revision,lease.identity.library_id],|row|row.get(0))?;
    if !mapped {
        return Err(LocalLibraryError::OperationConflict);
    }
    let mut values = lease
        .writer
        .get_values(&lease.identity, &[format!("migration:{source}:complete")])?;
    let bytes = values
        .pop()
        .and_then(|entry| entry.value)
        .ok_or(LocalLibraryError::InvalidUpdate)?;
    if bytes.first() != Some(&0) {
        return Err(LocalLibraryError::InvalidUpdate);
    }
    let receipt: Receipt =
        serde_json::from_slice(&bytes[1..]).map_err(|_| LocalLibraryError::InvalidUpdate)?;
    if receipt.version != 1
        || receipt.source_id != source
        || receipt.revision != revision
        || receipt.library_id != lease.identity.library_id
        || receipt.documents.is_empty()
        || !receipt
            .documents
            .iter()
            .any(|doc| doc.stream_id == "catalog")
    {
        return Err(LocalLibraryError::InvalidUpdate);
    }
    for document in receipt.documents {
        let payload = serde_json::to_vec(&[source, &document.stream_id, &document.revision])
            .map_err(|_| LocalLibraryError::InvalidUpdate)?;
        let operation = format!("migration-{}", hex::encode(Sha256::digest(payload)));
        let proof = lease
            .writer
            .resolve_receipt(&lease.identity, &operation)?
            .ok_or(LocalLibraryError::InvalidUpdate)?;
        if proof.sequence != document.sequence
            || proof.workspace_id.as_deref()
                != if document.stream_id == "catalog" {
                    None
                } else {
                    Some(document.stream_id.as_str())
                }
        {
            return Err(LocalLibraryError::InvalidUpdate);
        }
    }
    lease.writer.flush(&lease.identity)?;
    lease
        .writer
        .mark_migration_complete(&lease.identity, source, revision)?;
    index.execute("INSERT INTO primary_libraries(account_id,library_id) VALUES(?1,?2) ON CONFLICT(account_id) DO UPDATE SET library_id=excluded.library_id",params![lease.identity.account_id,lease.identity.library_id])?;
    index.execute(
        "UPDATE migration_libraries SET complete=1 WHERE library_id=?1",
        [&lease.identity.library_id],
    )?;
    Ok(())
}
