use super::{
    schema, store::verify_stream, types::TestHooks, LibraryIdentity, LibraryStore,
    LocalLibraryError, RecoveryCopy,
};
use rusqlite::{
    backup::{Backup, StepResult},
    Connection, OpenFlags,
};
#[cfg(unix)]
use std::os::unix::fs::{OpenOptionsExt, PermissionsExt};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, AtomicUsize, Ordering},
        Arc,
    },
    thread,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use uuid::Uuid;
const DAY_MS: i64 = 86_400_000;
pub(super) fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|value| value.as_millis().min(i64::MAX as u128) as i64)
        .unwrap_or(0)
}
fn recovery_directory(database: &Path) -> Result<PathBuf, LocalLibraryError> {
    Ok(database
        .parent()
        .ok_or(LocalLibraryError::InvalidIdentity)?
        .join("recovery"))
}
fn ensure_directory(path: &Path) -> Result<(), LocalLibraryError> {
    super::filesystem::reject_link(path)?;
    fs::create_dir_all(path)?;
    #[cfg(unix)]
    fs::set_permissions(path, fs::Permissions::from_mode(0o700))?;
    #[cfg(unix)]
    fs::File::open(path.parent().ok_or(LocalLibraryError::InvalidIdentity)?)?.sync_all()?;
    Ok(())
}
fn parse_id(id: &str) -> Option<i64> {
    let (timestamp, unique) = id.split_once('-')?;
    let stamp = timestamp.parse::<i64>().ok()?;
    if stamp < 0
        || stamp.to_string() != timestamp
        || Uuid::parse_str(unique).ok()?.simple().to_string() != unique
    {
        return None;
    }
    Some(stamp)
}
fn copy_path(directory: &Path, id: &str) -> Result<PathBuf, LocalLibraryError> {
    if parse_id(id).is_none() {
        return Err(LocalLibraryError::InvalidIdentity);
    }
    Ok(directory.join(format!("copy-{id}.sqlite3")))
}
fn open_readonly(path: &Path) -> Result<Connection, LocalLibraryError> {
    super::filesystem::reject_link(path)?;
    Ok(Connection::open_with_flags(
        path,
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )?)
}
/// Schema version and sequence a library states, once it is known to be this one.
fn read_statement(
    connection: &Connection,
    identity: &LibraryIdentity,
) -> Result<(u32, i64), LocalLibraryError> {
    let version: u32 = connection.query_row("PRAGMA user_version", [], |row| row.get(0))?;
    if !(1..=schema::SCHEMA_VERSION).contains(&version) {
        return Err(LocalLibraryError::UnsupportedSchema(version));
    }
    let (library, account, sequence): (String, String, i64) = connection.query_row(
        "SELECT library_id,account_id,head_sequence FROM library_meta WHERE singleton=1",
        [],
        |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
    )?;
    if (library, account) != (identity.library_id.clone(), identity.account_id.clone()) {
        return Err(LocalLibraryError::ForeignLibrary);
    }
    Ok((version, sequence))
}
pub(super) fn verify_library(
    connection: &Connection,
    identity: &LibraryIdentity,
) -> Result<(u32, i64), LocalLibraryError> {
    let (version, sequence) = read_statement(connection, identity)?;
    let integrity: String = connection.query_row("PRAGMA integrity_check", [], |row| row.get(0))?;
    if integrity != "ok" {
        return Err(LocalLibraryError::Corrupt);
    }
    let streams = {
        let mut query = connection.prepare("SELECT stream_id FROM streams")?;
        let rows = query.query_map([], |row| row.get::<_, String>(0))?;
        rows.collect::<Result<Vec<_>, _>>()?
    };
    for stream in streams {
        verify_stream(connection, &stream, version)?;
    }
    if version >= 3 {
        super::auxiliary::verify_auxiliary(connection)?;
    }
    Ok((version, sequence))
}
/// A restore copies into a library marked incomplete until every page is in place.
/// Tables left by the removed pre-release legacy-library import are ignored.
pub(super) fn publication_ready(connection: &Connection) -> Result<bool, LocalLibraryError> {
    let exists: bool = connection.query_row(
        "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='restore_meta')",
        [],
        |row| row.get(0),
    )?;
    if !exists {
        return Ok(true);
    }
    Ok(connection.query_row(
        "SELECT complete FROM restore_meta WHERE singleton=1",
        [],
        |row| row.get(0),
    )?)
}
/// What the copies in the recovery folder state, the newest data first. Their
/// contents are not checked yet.
fn stated_at(
    database: &Path,
    identity: &LibraryIdentity,
) -> Result<Vec<RecoveryCopy>, LocalLibraryError> {
    let directory = recovery_directory(database)?;
    if !directory.exists() {
        return Ok(Vec::new());
    }
    super::filesystem::reject_link(&directory)?;
    let mut copies = Vec::new();
    for entry in fs::read_dir(&directory)? {
        let entry = entry?;
        if !entry.file_type()?.is_file() {
            continue;
        }
        let Some(name) = entry.file_name().to_str().map(str::to_owned) else {
            continue;
        };
        let Some(id) = name
            .strip_prefix("copy-")
            .and_then(|name| name.strip_suffix(".sqlite3"))
        else {
            continue;
        };
        let Some(created_at_ms) = parse_id(id) else {
            continue;
        };
        if let Ok(connection) = open_readonly(&entry.path()) {
            if let Ok((schema_version, sequence)) = read_statement(&connection, identity) {
                if !publication_ready(&connection).unwrap_or(false) {
                    continue;
                }
                copies.push(RecoveryCopy {
                    copy_id: id.into(),
                    created_at_ms,
                    sequence: sequence.to_string(),
                    schema_version,
                });
            }
        }
    }
    copies.sort_by(|a, b| {
        b.sequence
            .parse::<i64>()
            .unwrap_or(0)
            .cmp(&a.sequence.parse::<i64>().unwrap_or(0))
            .then_with(|| b.created_at_ms.cmp(&a.created_at_ms))
            .then_with(|| b.copy_id.cmp(&a.copy_id))
    });
    Ok(copies)
}
/// The verified copies, the newest data first. Each is read from disk as the
/// caller asks for it, so one that needs the latest alone reads no more.
pub(super) fn verified_at(
    database: &Path,
    identity: &LibraryIdentity,
) -> Result<impl Iterator<Item = RecoveryCopy>, LocalLibraryError> {
    let directory = recovery_directory(database)?;
    let owner = identity.clone();
    Ok(stated_at(database, identity)?
        .into_iter()
        .filter(move |copy| {
            copy_path(&directory, &copy.copy_id)
                .and_then(|path| {
                    let connection = open_readonly(&path)?;
                    let (version, sequence) = verify_library(&connection, &owner)?;
                    // Still what it stated when the copies were put in order.
                    Ok(version == copy.schema_version
                        && sequence.to_string() == copy.sequence
                        && publication_ready(&connection)?)
                })
                .unwrap_or(false)
        }))
}
fn copy_pages(
    source: &Connection,
    destination: &mut Connection,
    hooks: &TestHooks,
    candidate: &Path,
    priority: Option<&BackupPriority>,
) -> Result<(), LocalLibraryError> {
    let backup = Backup::new(source, destination)?;
    let mut busy = 0;
    loop {
        if priority.is_some_and(|value| value.cancelled.load(Ordering::Acquire)) {
            return Err(LocalLibraryError::WriterClosed);
        }
        while priority.is_some_and(|value| value.pending.load(Ordering::Acquire) > 0) {
            if priority.is_some_and(|value| value.cancelled.load(Ordering::Acquire)) {
                return Err(LocalLibraryError::WriterClosed);
            }
            thread::park_timeout(Duration::from_millis(2));
        }
        let result = backup.step(32)?;
        hooks.hit("backup-stepped", candidate);
        match result {
            StepResult::Done => return Ok(()),
            StepResult::More => {
                busy = 0;
                thread::yield_now();
            }
            StepResult::Busy | StepResult::Locked => {
                busy += 1;
                if busy > 100 {
                    return Err(LocalLibraryError::Busy);
                }
                thread::park_timeout(Duration::from_millis(5));
            }
            _ => return Err(LocalLibraryError::Io),
        }
    }
}
struct Candidate(PathBuf);
impl Drop for Candidate {
    fn drop(&mut self) {
        for suffix in ["", "-journal", "-wal", "-shm"] {
            let mut path = self.0.as_os_str().to_os_string();
            path.push(suffix);
            let _ = fs::remove_file(PathBuf::from(path));
        }
    }
}
pub(super) fn backup_at(
    database: &Path,
    identity: &LibraryIdentity,
    timestamp: i64,
    hooks: &TestHooks,
    priority: Option<&BackupPriority>,
) -> Result<RecoveryCopy, LocalLibraryError> {
    if timestamp < 0 {
        return Err(LocalLibraryError::InvalidIdentity);
    }
    let source = open_readonly(database)?;
    if !publication_ready(&source)? {
        return Err(LocalLibraryError::RestoreIncomplete);
    }
    let directory = recovery_directory(database)?;
    ensure_directory(&directory)?;
    let lock_path = directory.join("backup.lock");
    super::filesystem::reject_link(&lock_path)?;
    let mut options = fs::OpenOptions::new();
    options.read(true).write(true).create(true).truncate(false);
    #[cfg(unix)]
    options.mode(0o600);
    let lock = options.open(lock_path)?;
    lock.lock()?;
    // Only native-owned abandoned candidates are cleaned, under the process-wide file lock.
    for entry in fs::read_dir(&directory)? {
        let entry = entry?;
        let name = entry.file_name();
        let Some(name) = name.to_str() else {
            continue;
        };
        if let Some(id) = name
            .strip_prefix("candidate-")
            .and_then(|name| name.strip_suffix(".sqlite3"))
        {
            if Uuid::parse_str(id).is_ok() && entry.file_type()?.is_file() {
                drop(Candidate(entry.path()));
            }
        }
    }
    let id = format!("{timestamp}-{}", Uuid::new_v4().simple());
    let candidate =
        Candidate(directory.join(format!("candidate-{}.sqlite3", Uuid::new_v4().simple())));
    let mut create = fs::OpenOptions::new();
    create.write(true).create_new(true);
    #[cfg(unix)]
    create.mode(0o600);
    create.open(&candidate.0)?;
    source.execute_batch("BEGIN DEFERRED")?;
    source.query_row(
        "SELECT head_sequence FROM library_meta WHERE singleton=1",
        [],
        |row| row.get::<_, i64>(0),
    )?;
    let mut destination = Connection::open(&candidate.0)?;
    destination.execute_batch(
        "PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL; PRAGMA fullfsync=ON;",
    )?;
    copy_pages(&source, &mut destination, hooks, &candidate.0, priority)?;
    source.execute_batch("COMMIT")?;
    destination.execute_batch("PRAGMA journal_mode=DELETE;")?;
    hooks.hit("backup-before-verify", &candidate.0);
    let (schema_version, sequence) = verify_library(&destination, identity)?;
    drop(destination);
    super::filesystem::sync_file(&candidate.0)?;
    hooks.hit("backup-before-promote", &candidate.0);
    let promoted = copy_path(&directory, &id)?;
    super::filesystem::publish(&candidate.0, &promoted)?;
    hooks.hit("backup-after-promote", &directory);
    for older in verified_at(database, identity)?.skip(3) {
        fs::remove_file(copy_path(&directory, &older.copy_id)?)?;
    }
    #[cfg(unix)]
    fs::File::open(&directory)?.sync_all()?;
    Ok(RecoveryCopy {
        copy_id: id,
        created_at_ms: timestamp,
        sequence: sequence.to_string(),
        schema_version,
    })
}
impl LibraryStore {
    pub fn backup(
        &self,
        identity: &LibraryIdentity,
        timestamp: i64,
    ) -> Result<RecoveryCopy, LocalLibraryError> {
        self.require_binding(identity)?;
        backup_at(&self.path, identity, timestamp, &self.hooks, None)
    }
    pub fn list_recovery(
        &self,
        identity: &LibraryIdentity,
    ) -> Result<Vec<RecoveryCopy>, LocalLibraryError> {
        self.require_binding(identity)?;
        Ok(verified_at(&self.path, identity)?.collect())
    }
    pub fn backup_if_due(
        &self,
        identity: &LibraryIdentity,
        timestamp: i64,
    ) -> Result<Option<RecoveryCopy>, LocalLibraryError> {
        self.require_binding(identity)?;
        let head: i64 = self.connection.query_row(
            "SELECT head_sequence FROM library_meta WHERE singleton=1",
            [],
            |row| row.get(0),
        )?;
        if head == 0 {
            return Ok(None);
        }
        if let Some(latest) = verified_at(&self.path, identity)?.next() {
            if latest.created_at_ms / DAY_MS == timestamp / DAY_MS
                || latest.sequence == head.to_string()
            {
                return Ok(None);
            }
        }
        self.backup(identity, timestamp).map(Some)
    }
    pub fn restore_to_new_library(
        &self,
        identity: &LibraryIdentity,
        copy_id: &str,
    ) -> Result<String, LocalLibraryError> {
        self.require_binding(identity)?;
        let root = self
            .path
            .parent()
            .and_then(Path::parent)
            .and_then(Path::parent)
            .ok_or(LocalLibraryError::InvalidIdentity)?;
        Self::restore_copy(root, identity, copy_id)
    }
    pub fn restore_copy(
        root: &Path,
        identity: &LibraryIdentity,
        copy_id: &str,
    ) -> Result<String, LocalLibraryError> {
        let database = super::store::database_path(root, identity)?;
        let directory = recovery_directory(&database)?;
        let source = open_readonly(&copy_path(&directory, copy_id)?)?;
        source.execute_batch("BEGIN DEFERRED")?;
        verify_library(&source, identity)?;
        if !publication_ready(&source)? {
            return Err(LocalLibraryError::RestoreIncomplete);
        }
        let library_id = Uuid::new_v4().to_string();
        let next_identity = LibraryIdentity::new(&library_id, &identity.account_id)?;
        let mut restored = Self::create_for_restore(root, next_identity.clone())?;
        copy_pages(
            &source,
            &mut restored.connection,
            &TestHooks::default(),
            &restored.path,
            None,
        )?;
        source.execute_batch("COMMIT")?;
        verify_library(&restored.connection, identity)?;
        let transaction = restored.connection.transaction()?;
        transaction.execute(
            "UPDATE library_meta SET library_id=?1 WHERE singleton=1",
            [&library_id],
        )?;
        transaction.execute_batch("CREATE TABLE IF NOT EXISTS restore_meta(singleton INTEGER PRIMARY KEY CHECK(singleton=1),complete INTEGER NOT NULL CHECK(complete IN (0,1))) STRICT;INSERT OR REPLACE INTO restore_meta VALUES(1,1);")?;
        transaction
            .commit()
            .map_err(|error| LocalLibraryError::CommitUnknown(Box::new(error.into())))?;
        let version: u32 = restored
            .connection
            .query_row("PRAGMA user_version", [], |row| row.get(0))?;
        if version < schema::SCHEMA_VERSION {
            restored.upgrade_schema(version)?;
        }
        #[cfg(unix)]
        fs::File::open(
            restored
                .path
                .parent()
                .ok_or(LocalLibraryError::InvalidIdentity)?,
        )?
        .sync_all()?;
        Ok(library_id)
    }
}

#[derive(Clone)]
pub(super) struct BackupPriority {
    pub pending: Arc<AtomicUsize>,
    pub cancelled: Arc<AtomicBool>,
}
enum BackupCommand {
    Poll,
    #[cfg(debug_assertions)]
    Barrier(std::sync::mpsc::Sender<()>),
}
pub(super) struct BackupWorker {
    sender: Option<std::sync::mpsc::SyncSender<BackupCommand>>,
    worker: Option<thread::JoinHandle<()>>,
    priority: BackupPriority,
    #[cfg(debug_assertions)]
    hooks: Arc<std::sync::Mutex<TestHooks>>,
    pub last_error: Arc<std::sync::Mutex<Option<LocalLibraryError>>>,
}
impl BackupWorker {
    pub fn start(
        path: PathBuf,
        identity: LibraryIdentity,
        pending: Arc<AtomicUsize>,
    ) -> Result<Self, LocalLibraryError> {
        let (sender, receiver) = std::sync::mpsc::sync_channel(1);
        let priority = BackupPriority {
            pending,
            cancelled: Arc::new(AtomicBool::new(false)),
        };
        let hooks = Arc::new(std::sync::Mutex::new(TestHooks::default()));
        let last_error = Arc::new(std::sync::Mutex::new(None));
        let active = priority.clone();
        let test_hooks = hooks.clone();
        let errors = last_error.clone();
        let worker = thread::Builder::new()
            .name(format!("crystal-recovery-{}", identity.library_id))
            .spawn(move || {
                let mut initialized = false;
                let mut latest: Option<RecoveryCopy> = None;
                for command in receiver {
                    if active.cancelled.load(Ordering::Acquire) {
                        break;
                    }
                    match command {
                        #[cfg(debug_assertions)]
                        BackupCommand::Barrier(reply) => {
                            let _ = reply.send(());
                        }
                        BackupCommand::Poll => {
                            let result = (|| -> Result<(), LocalLibraryError> {
                                if !initialized {
                                    latest = verified_at(&path, &identity)?.next();
                                    initialized = true;
                                }
                                let now = now_ms();
                                if latest
                                    .as_ref()
                                    .is_some_and(|copy| copy.created_at_ms / DAY_MS == now / DAY_MS)
                                {
                                    return Ok(());
                                }
                                let source = open_readonly(&path)?;
                                let head: i64 = source.query_row(
                                    "SELECT head_sequence FROM library_meta WHERE singleton=1",
                                    [],
                                    |row| row.get(0),
                                )?;
                                drop(source);
                                if head == 0
                                    || latest
                                        .as_ref()
                                        .is_some_and(|copy| copy.sequence == head.to_string())
                                {
                                    return Ok(());
                                }
                                let hook = test_hooks
                                    .lock()
                                    .map_err(|_| LocalLibraryError::Io)?
                                    .clone();
                                latest =
                                    Some(backup_at(&path, &identity, now, &hook, Some(&active))?);
                                Ok(())
                            })();
                            if let Ok(mut error) = errors.lock() {
                                *error = result.err();
                            }
                        }
                    }
                }
            })?;
        Ok(Self {
            sender: Some(sender),
            worker: Some(worker),
            priority,
            #[cfg(debug_assertions)]
            hooks,
            last_error,
        })
    }
    pub fn notify(&self) {
        if let Some(sender) = &self.sender {
            let _ = sender.try_send(BackupCommand::Poll);
        }
    }
    #[cfg(debug_assertions)]
    pub fn wait(&self) -> Result<(), LocalLibraryError> {
        let (sender, receiver) = std::sync::mpsc::channel();
        self.sender
            .as_ref()
            .ok_or(LocalLibraryError::WriterClosed)?
            .send(BackupCommand::Barrier(sender))
            .map_err(|_| LocalLibraryError::WriterClosed)?;
        receiver
            .recv()
            .map_err(|_| LocalLibraryError::WriterClosed)?;
        if let Some(error) = self
            .last_error
            .lock()
            .map_err(|_| LocalLibraryError::Io)?
            .clone()
        {
            return Err(error);
        }
        Ok(())
    }
    #[cfg(debug_assertions)]
    pub fn install_hook(&self, callback: impl Fn(&str, &Path) + Send + Sync + 'static) {
        self.hooks.lock().unwrap().callback = Some(Arc::new(callback));
    }
}
impl Drop for BackupWorker {
    fn drop(&mut self) {
        self.priority.cancelled.store(true, Ordering::Release);
        self.sender.take();
        if let Some(worker) = self.worker.take() {
            let _ = worker.join();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn library_with_two_copies() -> (tempfile::TempDir, LibraryIdentity, LibraryStore) {
        let root = tempfile::TempDir::new().unwrap();
        let identity = LibraryIdentity::new("library-one", "account-one").unwrap();
        let mut store = LibraryStore::create(root.path(), identity.clone()).unwrap();
        store.reserve_document(&identity, "document-one").unwrap();
        for day in 1..=2 {
            store
                .append(
                    &identity,
                    "document-one",
                    &format!("operation-{day}"),
                    &[day as u8],
                )
                .unwrap();
            store.backup(&identity, day * DAY_MS).unwrap();
        }
        (root, identity, store)
    }
    fn file_of(store: &LibraryStore, copy: &RecoveryCopy) -> PathBuf {
        copy_path(&recovery_directory(&store.path).unwrap(), &copy.copy_id).unwrap()
    }

    #[test]
    fn a_copy_is_checked_only_once_it_is_asked_for() {
        let (_root, identity, store) = library_with_two_copies();
        let stated = stated_at(&store.path, &identity).unwrap();
        let mut verified = verified_at(&store.path, &identity).unwrap();
        assert_eq!(verified.next().as_ref(), stated.first());
        Connection::open(file_of(&store, &stated[1]))
            .unwrap()
            .execute("UPDATE journal_updates SET update_bytes=x'00'", [])
            .unwrap();
        assert_eq!(verified.next(), None);
    }
    #[test]
    fn a_copy_that_changed_since_it_was_put_in_order_is_left_out() {
        for incomplete in [false, true] {
            let (_root, identity, store) = library_with_two_copies();
            let stated = stated_at(&store.path, &identity).unwrap();
            let mut verified = verified_at(&store.path, &identity).unwrap();
            let newest = file_of(&store, &stated[0]);
            if incomplete {
                Connection::open(newest)
                    .unwrap()
                    .execute_batch("CREATE TABLE restore_meta(singleton INTEGER PRIMARY KEY,complete INTEGER NOT NULL); INSERT INTO restore_meta VALUES(1,0);")
                    .unwrap();
            } else {
                fs::copy(file_of(&store, &stated[1]), newest).unwrap();
            }
            assert_eq!(verified.next().as_ref(), Some(&stated[1]));
            assert_eq!(verified.next(), None);
        }
    }
}
