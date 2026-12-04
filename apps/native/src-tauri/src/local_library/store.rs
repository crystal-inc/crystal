use super::{
    schema, schema_migrations,
    types::{validate_id, validate_operation_id},
    LibraryDiagnostics, LibraryIdentity, LoadedStream, LocalLibraryError, WorkspaceWriteReceipt,
};
use rusqlite::{params, Connection, OpenFlags, OptionalExtension, TransactionBehavior};
use sha2::{Digest, Sha256};
#[cfg(unix)]
use std::os::unix::fs::{OpenOptionsExt, PermissionsExt};
use std::{
    fs,
    path::{Path, PathBuf},
};

pub struct LibraryStore {
    pub(super) connection: Connection,
    pub(super) identity: LibraryIdentity,
    pub(super) path: PathBuf,
    pub(super) hooks: super::types::TestHooks,
    #[cfg(feature = "e2e-runtime")]
    pub(super) test_append: Option<super::types::TestAppendFault>,
}
struct InitializingDirectory(PathBuf);
impl Drop for InitializingDirectory {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}
fn reject_symlink(path: &Path) -> Result<(), LocalLibraryError> {
    match fs::symlink_metadata(path) {
        Ok(meta) if meta.file_type().is_symlink() => Err(LocalLibraryError::InvalidIdentity),
        Ok(_) => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(error.into()),
    }
}
pub(super) fn database_path(
    root: &Path,
    identity: &LibraryIdentity,
) -> Result<PathBuf, LocalLibraryError> {
    identity.validate()?;
    let libraries = root.join("local-libraries");
    let directory = libraries.join(&identity.library_id);
    let path = directory.join("library.sqlite3");
    for item in [&libraries, &directory, &path] {
        reject_symlink(item)?;
    }
    Ok(path)
}
pub(super) fn acquire_writer_lock(
    root: &Path,
    identity: &LibraryIdentity,
) -> Result<fs::File, LocalLibraryError> {
    let database = database_path(root, identity)?;
    let path = database
        .parent()
        .ok_or(LocalLibraryError::InvalidIdentity)?
        .join("writer.lock");
    reject_symlink(&path)?;
    let mut options = fs::OpenOptions::new();
    options.read(true).write(true).create(true);
    #[cfg(unix)]
    options.mode(0o600);
    let file = options.open(path)?;
    file.try_lock().map_err(|_| LocalLibraryError::Busy)?;
    Ok(file)
}
fn receipt(
    identity: &LibraryIdentity,
    stream: &str,
    operation: &str,
    sequence: i64,
) -> WorkspaceWriteReceipt {
    WorkspaceWriteReceipt {
        library_id: identity.library_id.clone(),
        workspace_id: (stream != "catalog").then(|| stream.into()),
        operation_id: operation.into(),
        sequence: sequence.to_string(),
    }
}

impl LibraryStore {
    pub fn create(root: &Path, identity: LibraryIdentity) -> Result<Self, LocalLibraryError> {
        Self::create_initial(root, identity, None, false)
    }
    pub fn create_for_migration(
        root: &Path,
        identity: LibraryIdentity,
        source: &str,
        revision: &str,
    ) -> Result<Self, LocalLibraryError> {
        Self::create_initial(root, identity, Some((source, revision)), false)
    }
    pub(super) fn create_for_restore(
        root: &Path,
        identity: LibraryIdentity,
    ) -> Result<Self, LocalLibraryError> {
        Self::create_initial(root, identity, None, true)
    }
    fn create_initial(
        root: &Path,
        identity: LibraryIdentity,
        migration: Option<(&str, &str)>,
        restoring: bool,
    ) -> Result<Self, LocalLibraryError> {
        let path = database_path(root, &identity)?;
        let directory = path.parent().ok_or(LocalLibraryError::InvalidIdentity)?;
        let libraries = directory
            .parent()
            .ok_or(LocalLibraryError::InvalidIdentity)?;
        fs::create_dir_all(libraries)?;
        fs::File::open(root)?.sync_all()?;
        if directory.exists() {
            return Err(LocalLibraryError::AlreadyExists);
        }
        // A crash during schema creation must not publish a discoverable library.
        let initializing = root.join("initializing-libraries");
        reject_symlink(&initializing)?;
        fs::create_dir_all(&initializing)?;
        let staging_path = initializing.join(uuid::Uuid::new_v4().to_string());
        fs::create_dir(&staging_path)?;
        let staging = InitializingDirectory(staging_path);
        #[cfg(unix)]
        {
            fs::set_permissions(&initializing, fs::Permissions::from_mode(0o700))?;
            fs::set_permissions(&staging.0, fs::Permissions::from_mode(0o700))?;
        }
        let staged_path = staging.0.join("library.sqlite3");
        let mut file_options = fs::OpenOptions::new();
        file_options.write(true).create_new(true);
        #[cfg(unix)]
        file_options.mode(0o600);
        file_options.open(&staged_path)?.sync_all()?;
        let mut connection = Connection::open_with_flags(
            &staged_path,
            OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_NO_MUTEX,
        )?;
        schema::configure(&connection)?;
        // The database stays private in staging until both schema and identity
        // are durable. The same ordered history serves creation and upgrades.
        schema_migrations::apply(&mut connection)?;
        let transaction = connection.transaction_with_behavior(TransactionBehavior::Immediate)?;
        transaction.execute(
            "INSERT INTO library_meta(singleton,library_id,account_id) VALUES(1,?1,?2)",
            params![identity.library_id, identity.account_id],
        )?;
        transaction.execute(
            "INSERT INTO streams(stream_id,kind) VALUES('catalog','catalog')",
            [],
        )?;
        if restoring {
            transaction.execute_batch("CREATE TABLE restore_meta(singleton INTEGER PRIMARY KEY CHECK(singleton=1),complete INTEGER NOT NULL CHECK(complete IN (0,1))) STRICT;INSERT INTO restore_meta VALUES(1,0);")?;
        }
        if let Some((source, revision)) = migration {
            transaction.execute_batch("CREATE TABLE migration_meta(singleton INTEGER PRIMARY KEY CHECK(singleton=1),source_id TEXT NOT NULL,source_revision TEXT NOT NULL,complete INTEGER NOT NULL DEFAULT 0 CHECK(complete IN (0,1))) STRICT;")?;
            transaction.execute(
                "INSERT INTO migration_meta(singleton,source_id,source_revision) VALUES(1,?1,?2)",
                params![source, revision],
            )?;
        }
        transaction
            .commit()
            .map_err(|error| LocalLibraryError::CommitUnknown(Box::new(error.into())))?;
        connection.execute_batch("PRAGMA wal_checkpoint(TRUNCATE);")?;
        connection
            .close()
            .map_err(|(_, error)| LocalLibraryError::from(error))?;
        fs::File::open(&staged_path)?.sync_all()?;
        fs::File::open(&staging.0)?.sync_all()?;
        fs::rename(&staging.0, directory)?;
        fs::File::open(libraries)?.sync_all()?;
        fs::File::open(initializing)?.sync_all()?;
        Self::open(root, identity)
    }
    pub fn open(root: &Path, identity: LibraryIdentity) -> Result<Self, LocalLibraryError> {
        let path = database_path(root, &identity)?;
        if !path.is_file() {
            return Err(LocalLibraryError::NotFound);
        }
        fs::OpenOptions::new().read(true).write(true).open(&path)?;
        let connection = Connection::open_with_flags(
            &path,
            OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_NO_MUTEX,
        )?;
        let version: u32 = connection.query_row("PRAGMA user_version", [], |row| row.get(0))?;
        if !(1..=schema::SCHEMA_VERSION).contains(&version) {
            return Err(LocalLibraryError::UnsupportedSchema(version));
        }
        let bound: (String, String) = connection.query_row(
            "SELECT library_id,account_id FROM library_meta WHERE singleton=1",
            [],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )?;
        if bound != (identity.library_id.clone(), identity.account_id.clone()) {
            return Err(LocalLibraryError::ForeignLibrary);
        }
        schema::configure(&connection)?;
        let mut store = Self {
            connection,
            identity,
            path,
            hooks: Default::default(),
            #[cfg(feature = "e2e-runtime")]
            test_append: None,
        };
        if version < schema::SCHEMA_VERSION {
            store.upgrade_schema(version)?;
        }
        Ok(store)
    }
    pub(super) fn require_binding(
        &self,
        identity: &LibraryIdentity,
    ) -> Result<(), LocalLibraryError> {
        identity.validate()?;
        if identity != &self.identity {
            return Err(LocalLibraryError::ForeignLibrary);
        }
        Ok(())
    }
    pub fn path(&self) -> &Path {
        &self.path
    }
    pub fn reserve_document(
        &mut self,
        identity: &LibraryIdentity,
        stream: &str,
    ) -> Result<(), LocalLibraryError> {
        self.require_binding(identity)?;
        validate_id(stream)?;
        let inserted = self.connection.execute(
            "INSERT OR IGNORE INTO streams(stream_id,kind) VALUES(?1,'document')",
            [stream],
        )?;
        if inserted == 0 {
            return Err(LocalLibraryError::AlreadyExists);
        }
        Ok(())
    }
    pub fn publish_migration(
        &mut self,
        identity: &LibraryIdentity,
        stream: &str,
        operation: &str,
        expected_sequence: &str,
        update: &[u8],
    ) -> Result<WorkspaceWriteReceipt, LocalLibraryError> {
        self.require_binding(identity)?;
        let expected: i64 = expected_sequence
            .parse()
            .map_err(|_| LocalLibraryError::MigrationConflict)?;
        if expected < 0 || expected.to_string() != expected_sequence {
            return Err(LocalLibraryError::MigrationConflict);
        }
        self.append_checked(identity, stream, operation, update, Some(expected))
    }
    pub fn append(
        &mut self,
        identity: &LibraryIdentity,
        stream: &str,
        operation: &str,
        update: &[u8],
    ) -> Result<WorkspaceWriteReceipt, LocalLibraryError> {
        self.append_checked(identity, stream, operation, update, None)
    }
    fn append_checked(
        &mut self,
        identity: &LibraryIdentity,
        stream: &str,
        operation: &str,
        update: &[u8],
        expected_sequence: Option<i64>,
    ) -> Result<WorkspaceWriteReceipt, LocalLibraryError> {
        self.require_binding(identity)?;
        validate_id(stream)?;
        validate_operation_id(operation)?;
        if update.is_empty() {
            return Err(LocalLibraryError::InvalidUpdate);
        }
        #[cfg(feature = "e2e-runtime")]
        let test_fault = self
            .test_append
            .as_ref()
            .filter(|fault| fault.stream == stream)
            .cloned();
        #[cfg(feature = "e2e-runtime")]
        if test_fault.as_ref().is_some_and(|fault| fault.disk_full) {
            return Err(LocalLibraryError::DiskFull);
        }
        let digest = Sha256::digest(update).to_vec();
        let transaction = self
            .connection
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        let previous: Option<(String, i64, Vec<u8>)> = transaction
            .query_row(
                "SELECT stream_id,sequence,digest FROM append_receipts WHERE operation_id=?1",
                [operation],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .optional()?;
        if let Some((old_stream, sequence, old_digest)) = previous {
            if old_stream != stream || old_digest != digest {
                return Err(LocalLibraryError::OperationConflict);
            }
            return Ok(receipt(identity, stream, operation, sequence));
        }
        let previous_sequence: i64 = transaction
            .query_row(
                "SELECT head_sequence FROM streams WHERE stream_id=?1",
                [stream],
                |row| row.get(0),
            )
            .optional()?
            .ok_or(LocalLibraryError::MissingStream)?;
        if expected_sequence.is_some_and(|expected| previous_sequence != expected) {
            return Err(LocalLibraryError::MigrationConflict);
        }
        let sequence: i64 = transaction.query_row("UPDATE library_meta SET head_sequence=head_sequence+1 WHERE singleton=1 AND head_sequence<9223372036854775807 RETURNING head_sequence", [], |row| row.get(0)).optional()?.ok_or(LocalLibraryError::SequenceExhausted)?;
        transaction.execute("INSERT INTO append_receipts(operation_id,stream_id,sequence,digest,previous_sequence) VALUES(?1,?2,?3,?4,?5)", params![operation, stream, sequence, digest, previous_sequence])?;
        transaction.execute(
            "INSERT INTO journal_updates(sequence,stream_id,update_bytes) VALUES(?1,?2,?3)",
            params![sequence, stream, update],
        )?;
        transaction.execute(
            "UPDATE streams SET head_sequence=?2 WHERE stream_id=?1",
            params![stream, sequence],
        )?;
        self.hooks.hit("append-before-commit", &self.path);
        #[cfg(feature = "e2e-runtime")]
        if test_fault
            .as_ref()
            .is_some_and(|fault| fault.crash_point.as_deref() == Some("append-before-commit"))
        {
            std::process::abort();
        }
        transaction
            .commit()
            .map_err(|error| LocalLibraryError::CommitUnknown(Box::new(error.into())))?;
        self.hooks.hit("append-after-commit", &self.path);
        #[cfg(feature = "e2e-runtime")]
        if test_fault
            .as_ref()
            .is_some_and(|fault| fault.crash_point.as_deref() == Some("append-after-commit"))
        {
            std::process::abort();
        }
        Ok(receipt(identity, stream, operation, sequence))
    }
    pub fn resolve_receipt(
        &self,
        identity: &LibraryIdentity,
        operation: &str,
    ) -> Result<Option<WorkspaceWriteReceipt>, LocalLibraryError> {
        self.require_binding(identity)?;
        validate_operation_id(operation)?;
        let result: Option<(String, i64)> = self
            .connection
            .query_row(
                "SELECT stream_id,sequence FROM append_receipts WHERE operation_id=?1",
                [operation],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .optional()?;
        Ok(result.map(|(stream, sequence)| receipt(identity, &stream, operation, sequence)))
    }
    pub fn load(
        &mut self,
        identity: &LibraryIdentity,
        stream: &str,
    ) -> Result<LoadedStream, LocalLibraryError> {
        self.require_binding(identity)?;
        validate_id(stream)?;
        let transaction = self.connection.transaction()?;
        let loaded = read_stream(&transaction, stream, schema::SCHEMA_VERSION)?;
        transaction.commit()?;
        Ok(loaded)
    }
    pub fn flush(&self, identity: &LibraryIdentity) -> Result<(), LocalLibraryError> {
        self.require_binding(identity)?;
        // All writes committed with FULL synchronization; the writer queue is the barrier.
        self.connection.query_row(
            "SELECT head_sequence FROM library_meta WHERE singleton=1",
            [],
            |row| row.get::<_, i64>(0),
        )?;
        Ok(())
    }
    pub fn diagnostics(
        &self,
        identity: &LibraryIdentity,
    ) -> Result<LibraryDiagnostics, LocalLibraryError> {
        self.require_binding(identity)?;
        Ok(LibraryDiagnostics {
            sqlite_version_number: rusqlite::version_number(),
            journal_mode: self
                .connection
                .query_row("PRAGMA journal_mode", [], |row| row.get(0))?,
            synchronous: self
                .connection
                .query_row("PRAGMA synchronous", [], |row| row.get(0))?,
            fullfsync: self
                .connection
                .query_row("PRAGMA fullfsync", [], |row| row.get(0))?,
        })
    }
    #[cfg(debug_assertions)]
    #[doc(hidden)]
    pub fn test_install_hook(&mut self, hook: impl Fn(&str, &Path) + Send + Sync + 'static) {
        self.hooks.callback = Some(std::sync::Arc::new(hook));
    }
    #[cfg(debug_assertions)]
    #[doc(hidden)]
    pub fn test_limit_pages(&mut self, pages: u32) -> Result<(), LocalLibraryError> {
        self.connection
            .pragma_update(None, "max_page_count", pages)?;
        Ok(())
    }
}

pub(super) fn read_stream(
    connection: &Connection,
    stream: &str,
    version: u32,
) -> Result<LoadedStream, LocalLibraryError> {
    let sql = if version >= 2 {
        "SELECT checkpoint,checkpoint_digest,checkpoint_sequence,head_sequence FROM streams WHERE stream_id=?1"
    } else {
        "SELECT checkpoint,NULL,checkpoint_sequence,head_sequence FROM streams WHERE stream_id=?1"
    };
    // (checkpoint, checkpoint_digest, checkpoint_sequence, head_sequence)
    type StreamRow = (Option<Vec<u8>>, Option<Vec<u8>>, i64, i64);
    let meta: Option<StreamRow> = connection
        .query_row(sql, [stream], |row| {
            Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?))
        })
        .optional()?;
    let (checkpoint, checkpoint_digest, through, head) =
        meta.ok_or(LocalLibraryError::MissingStream)?;
    if through > 0 && checkpoint.is_none() {
        return Err(LocalLibraryError::Corrupt);
    }
    if let Some(bytes) = &checkpoint {
        if version >= 2 && checkpoint_digest.as_deref() != Some(Sha256::digest(bytes).as_slice()) {
            return Err(LocalLibraryError::Corrupt);
        }
    }
    let mut query = connection.prepare("SELECT u.sequence,r.previous_sequence,u.update_bytes,r.digest FROM journal_updates u LEFT JOIN append_receipts r ON r.sequence=u.sequence AND r.stream_id=u.stream_id WHERE u.stream_id=?1 AND u.sequence>?2 AND u.sequence<=?3 ORDER BY u.sequence")?;
    let rows = query.query_map(params![stream, through, head], |row| {
        Ok((
            row.get::<_, i64>(0)?,
            row.get::<_, Option<i64>>(1)?,
            row.get::<_, Vec<u8>>(2)?,
            row.get::<_, Option<Vec<u8>>>(3)?,
        ))
    })?;
    let mut previous = through;
    let mut updates = Vec::new();
    for row in rows {
        let (sequence, predecessor, bytes, digest) = row?;
        if predecessor != Some(previous)
            || digest.as_deref() != Some(Sha256::digest(&bytes).as_slice())
        {
            return Err(LocalLibraryError::Corrupt);
        }
        previous = sequence;
        updates.push(bytes);
    }
    if previous != head {
        return Err(LocalLibraryError::Corrupt);
    }
    Ok(LoadedStream {
        checkpoint,
        updates,
        sequence: head.to_string(),
    })
}
