use super::LocalLibraryError;
use rusqlite::{blob::Blob, Connection, MAIN_DB};
use sha2::{Digest, Sha256};
use std::ffi::CStr;

/// The most of a value that is in memory while its digest is worked out.
const PIECE: usize = 256 * 1024;

/// Refuse a value whose `typeof` is not BLOB: reading in pieces takes text too.
pub(super) fn expect_blob(stored_type: &str) -> Result<(), LocalLibraryError> {
    if stored_type == "blob" {
        Ok(())
    } else {
        Err(LocalLibraryError::Corrupt)
    }
}

/// The values of one BLOB column, by row id. The query that finds the rows names
/// the column too (`typeof`), so a table without it is refused even when empty. A document can be hundreds of
/// megabytes, and a query holds all of it once more beside the copy it hands out.
pub(super) struct StoredBytes<'a> {
    connection: &'a Connection,
    table: &'static CStr,
    column: &'static CStr,
    open: Option<Blob<'a>>,
    piece: Vec<u8>,
}
impl<'a> StoredBytes<'a> {
    pub fn new(connection: &'a Connection, table: &'static CStr, column: &'static CStr) -> Self {
        Self {
            connection,
            table,
            column,
            open: None,
            piece: Vec::new(),
        }
    }
    fn open(&mut self, row: i64) -> Result<(&Blob<'a>, &mut Vec<u8>), LocalLibraryError> {
        let blob = match self.open.take() {
            Some(mut blob) => {
                blob.reopen(row)?;
                blob
            }
            None => self
                .connection
                .blob_open(MAIN_DB, self.table, self.column, row, true)?,
        };
        Ok((self.open.insert(blob), &mut self.piece))
    }
    /// The whole value and its digest.
    pub fn read(&mut self, row: i64) -> Result<(Vec<u8>, [u8; 32]), LocalLibraryError> {
        let (blob, _) = self.open(row)?;
        let mut bytes = vec![0; blob.len()];
        blob.read_at_exact(&mut bytes, 0)?;
        let digest = Sha256::digest(&bytes).into();
        Ok((bytes, digest))
    }
    /// The digest alone, read piece by piece.
    pub fn digest(&mut self, row: i64) -> Result<[u8; 32], LocalLibraryError> {
        let (blob, piece) = self.open(row)?;
        piece.resize(PIECE.min(blob.len()).max(piece.len()), 0);
        let mut digest = Sha256::new();
        let mut at = 0;
        while at < blob.len() {
            let length = piece.len().min(blob.len() - at);
            blob.read_at_exact(&mut piece[..length], at)?;
            digest.update(&piece[..length]);
            at += length;
        }
        Ok(digest.finalize().into())
    }
}
