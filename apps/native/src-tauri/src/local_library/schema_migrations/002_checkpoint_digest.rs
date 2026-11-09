use rusqlite::{params, Transaction};
use rusqlite_migration::HookResult;
use sha2::{Digest, Sha256};

pub(super) const SQL: &str = "ALTER TABLE streams ADD COLUMN checkpoint_digest BLOB;";

pub(super) fn backfill(transaction: &Transaction<'_>) -> HookResult {
    let snapshots = {
        let mut query = transaction
            .prepare("SELECT stream_id,checkpoint FROM streams WHERE checkpoint IS NOT NULL")?;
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
    Ok(())
}
