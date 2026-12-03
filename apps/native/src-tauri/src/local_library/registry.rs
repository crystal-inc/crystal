use super::{schema, types::validate_id, LibraryIdentity, LibraryWriter, LocalLibraryError};
use rusqlite::{params, Connection, OpenFlags, OptionalExtension, TransactionBehavior};
use serde::Serialize;
#[cfg(unix)]
use std::os::unix::fs::{OpenOptionsExt, PermissionsExt};
use std::{
    collections::HashMap,
    fs,
    path::{Path, PathBuf},
    sync::{Arc, Mutex, Weak},
};
use uuid::Uuid;
#[derive(Clone)]
pub struct LibraryProfile {
    app_root: PathBuf,
    production_root: PathBuf,
    root: PathBuf,
    pub(super) test_run: Option<String>,
}
fn resolved(path: &Path) -> Result<PathBuf, LocalLibraryError> {
    if path.exists() {
        return Ok(path.canonicalize()?);
    }
    let parent = path.parent().ok_or(LocalLibraryError::InvalidIdentity)?;
    Ok(resolved(parent)?.join(path.file_name().ok_or(LocalLibraryError::InvalidIdentity)?))
}
impl LibraryProfile {
    pub fn new(
        app_root: PathBuf,
        production_root: PathBuf,
        test_run: Option<String>,
    ) -> Result<Self, LocalLibraryError> {
        if !app_root.is_absolute() || !production_root.is_absolute() {
            return Err(LocalLibraryError::InvalidIdentity);
        }
        if test_run.is_some() && app_root == production_root {
            return Err(LocalLibraryError::InvalidIdentity);
        }
        if test_run.is_some() && resolved(&app_root)? == resolved(&production_root)? {
            return Err(LocalLibraryError::InvalidIdentity);
        }
        let root = if let Some(run) = &test_run {
            validate_id(run)?;
            app_root.join("test-local-libraries").join(run)
        } else {
            app_root.clone()
        };
        Ok(Self {
            app_root,
            production_root,
            root,
            test_run,
        })
    }
    pub fn storage_root(&self) -> &Path {
        &self.root
    }
    pub(super) fn ensure(&self) -> Result<(), LocalLibraryError> {
        if self.test_run.is_some()
            && (resolved(&self.app_root)? == resolved(&self.production_root)?
                || resolved(&self.root)?.starts_with(resolved(&self.production_root)?))
        {
            return Err(LocalLibraryError::InvalidIdentity);
        }
        fs::create_dir_all(&self.root)?;
        #[cfg(unix)]
        fs::set_permissions(&self.root, fs::Permissions::from_mode(0o700))?;
        Ok(())
    }
}
#[derive(Clone)]
pub(super) struct Binding {
    pub account: String,
    pub authority: u64,
    pub local_library: Option<String>,
}
#[derive(Clone)]
pub(super) struct Lease {
    pub handle: String,
    pub view: String,
    pub identity: LibraryIdentity,
    pub authority: u64,
    pub writer: Arc<LibraryWriter>,
    pub path: PathBuf,
}
#[derive(Default)]
pub(super) struct Authority {
    pub verification: u64,
    pub epoch: String,
    pub active: Option<Binding>,
    pub generation: u64,
}
#[derive(Default)]
struct Pool {
    index: Option<Connection>,
    writers: HashMap<String, Weak<LibraryWriter>>,
}
pub(super) struct Registry {
    pub profile: LibraryProfile,
    pub authority: Mutex<Authority>,
    pub leases: Mutex<HashMap<String, Lease>>,
    pool: Mutex<Pool>,
}
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenedLibrary {
    pub handle_id: String,
    pub library_id: String,
    pub account_id: String,
}
impl Registry {
    pub fn new(profile: LibraryProfile) -> Self {
        Self {
            profile,
            authority: Mutex::new(Authority::default()),
            leases: Mutex::new(HashMap::new()),
            pool: Mutex::new(Pool::default()),
        }
    }
    pub fn current_binding(&self) -> Result<Option<Binding>, LocalLibraryError> {
        Ok(self
            .authority
            .lock()
            .map_err(|_| LocalLibraryError::Io)?
            .active
            .clone())
    }
    pub fn begin(&self, epoch: &str) -> Result<u64, LocalLibraryError> {
        validate_id(epoch)?;
        let mut authority = self.authority.lock().map_err(|_| LocalLibraryError::Io)?;
        authority.verification = authority
            .verification
            .checked_add(1)
            .ok_or(LocalLibraryError::ResourceLimit)?;
        authority.epoch = epoch.into();
        Ok(authority.verification)
    }
    pub fn finish(&self, ticket: u64, account: &str) -> Result<(), LocalLibraryError> {
        LibraryIdentity::new("verification", account)?;
        let mut authority = self.authority.lock().map_err(|_| LocalLibraryError::Io)?;
        if authority.verification != ticket {
            return Err(LocalLibraryError::VerificationRetired);
        }
        if authority
            .active
            .as_ref()
            .is_some_and(|binding| binding.account == account)
        {
            if let Some(binding) = authority.active.as_mut() {
                binding.local_library = None;
            }
            return Ok(());
        }
        authority.generation = authority
            .generation
            .checked_add(1)
            .ok_or(LocalLibraryError::ResourceLimit)?;
        authority.active = Some(Binding {
            account: account.into(),
            authority: authority.generation,
            local_library: None,
        });
        Ok(())
    }
    pub fn resume(
        &self,
        ticket: u64,
        identity: &tauri_plugin_crystal_credentials::LocalLibraryIdentity,
    ) -> Result<(), LocalLibraryError> {
        let mut authority = self.authority.lock().map_err(|_| LocalLibraryError::Io)?;
        if authority.verification != ticket {
            return Err(LocalLibraryError::VerificationRetired);
        }
        if let Some(binding) = &authority.active {
            if binding.account != identity.account_id {
                return Err(LocalLibraryError::UnverifiedAccount);
            }
            if binding
                .local_library
                .as_ref()
                .is_some_and(|id| id != &identity.library_id)
            {
                return Err(LocalLibraryError::ForeignLibrary);
            }
            return Ok(());
        }
        authority.generation = authority
            .generation
            .checked_add(1)
            .ok_or(LocalLibraryError::ResourceLimit)?;
        authority.active = Some(Binding {
            account: identity.account_id.clone(),
            authority: authority.generation,
            local_library: Some(identity.library_id.clone()),
        });
        Ok(())
    }
    pub fn revoke(&self) -> Result<(), LocalLibraryError> {
        let mut authority = self.authority.lock().map_err(|_| LocalLibraryError::Io)?;
        authority.verification = authority
            .verification
            .checked_add(1)
            .ok_or(LocalLibraryError::ResourceLimit)?;
        authority.generation = authority
            .generation
            .checked_add(1)
            .ok_or(LocalLibraryError::ResourceLimit)?;
        authority.active = None;
        Ok(())
    }
    pub fn require_account(&self, account: &str) -> Result<Binding, LocalLibraryError> {
        let authority = self.authority.lock().map_err(|_| LocalLibraryError::Io)?;
        authority
            .active
            .as_ref()
            .filter(|binding| binding.account == account)
            .cloned()
            .ok_or(LocalLibraryError::UnverifiedAccount)
    }
    pub fn lease(&self, view: &str, id: &str) -> Result<Lease, LocalLibraryError> {
        validate_id(id)?;
        let lease = self
            .leases
            .lock()
            .map_err(|_| LocalLibraryError::Io)?
            .get(id)
            .cloned()
            .ok_or(LocalLibraryError::HandleRetired)?;
        let binding = self
            .require_account(&lease.identity.account_id)
            .map_err(|_| LocalLibraryError::HandleRetired)?;
        if lease.view != view || lease.authority != binding.authority {
            return Err(LocalLibraryError::HandleRetired);
        }
        Ok(lease)
    }
    pub fn create_migration(
        &self,
        view: &str,
        account: &str,
        source: &str,
        revision: &str,
    ) -> Result<OpenedLibrary, LocalLibraryError> {
        let binding = self.require_account(account)?;
        if binding.local_library.is_some() {
            return Err(LocalLibraryError::UnverifiedAccount);
        }
        self.profile.ensure()?;
        let mut pool = self.pool.lock().map_err(|_| LocalLibraryError::Io)?;
        if pool.index.is_none() {
            pool.index = Some(open_index(self.profile.storage_root())?);
        }
        let library = super::migration::destination(
            pool.index.as_mut().ok_or(LocalLibraryError::Io)?,
            account,
            source,
            revision,
        )?;
        let writer = if let Some(writer) = pool.writers.get(&library).and_then(Weak::upgrade) {
            writer
        } else {
            let identity = LibraryIdentity::new(&library, account)?;
            let opened =
                LibraryWriter::open(self.profile.storage_root().to_owned(), identity.clone());
            let writer = match opened {
                Ok(writer) => writer,
                Err(LocalLibraryError::NotFound) => LibraryWriter::create_for_migration(
                    self.profile.storage_root().to_owned(),
                    identity,
                    source.into(),
                    revision.into(),
                )?,
                Err(error) => return Err(error),
            };
            let writer = Arc::new(writer);
            pool.writers
                .insert(library.clone(), Arc::downgrade(&writer));
            writer
        };
        drop(pool);
        let opened = self.open_inner(view, account, Some(&library), true);
        drop(writer);
        opened
    }
    pub fn recovery_path(
        &self,
        account: &str,
        library: &str,
    ) -> Result<PathBuf, LocalLibraryError> {
        let binding = self.require_account(account)?;
        if binding
            .local_library
            .as_ref()
            .is_some_and(|allowed| allowed != library)
        {
            return Err(LocalLibraryError::ForeignLibrary);
        }
        self.profile.ensure()?;
        super::store::database_path(
            self.profile.storage_root(),
            &LibraryIdentity::new(library, account)?,
        )
    }
    pub fn recovery_copies(
        &self,
        account: &str,
        library: &str,
    ) -> Result<Vec<super::RecoveryCopy>, LocalLibraryError> {
        let path = self.recovery_path(account, library)?;
        super::recovery::list_at(&path, &LibraryIdentity::new(library, account)?)
    }
    pub fn lookup_restore(
        &self,
        account: &str,
        library: &str,
        copy: &str,
        attempt: &str,
    ) -> Result<Option<String>, LocalLibraryError> {
        self.require_account(account)?;
        validate_id(attempt)?;
        validate_id(library)?;
        let mut pool = self.pool.lock().map_err(|_| LocalLibraryError::Io)?;
        if pool.index.is_none() {
            pool.index = Some(open_index(self.profile.storage_root())?);
        }
        let index = pool.index.as_ref().ok_or(LocalLibraryError::Io)?;
        index.execute_batch("CREATE TABLE IF NOT EXISTS recovery_restores(account_id TEXT NOT NULL,attempt_id TEXT NOT NULL,source_library TEXT NOT NULL,copy_id TEXT NOT NULL,target_library TEXT NOT NULL REFERENCES libraries(library_id),PRIMARY KEY(account_id,attempt_id)) STRICT;")?;
        let prior:Option<(String,String,String)>=index.query_row("SELECT source_library,copy_id,target_library FROM recovery_restores WHERE account_id=?1 AND attempt_id=?2",params![account,attempt],|row|Ok((row.get(0)?,row.get(1)?,row.get(2)?))).optional()?;
        if let Some((source, stored_copy, target)) = prior {
            if source != library || stored_copy != copy {
                return Err(LocalLibraryError::OperationConflict);
            }
            return Ok(Some(target));
        }
        Ok(None)
    }
    pub fn restore_copy(
        &self,
        account: &str,
        library: &str,
        copy: &str,
        attempt: &str,
    ) -> Result<String, LocalLibraryError> {
        self.recovery_path(account, library)?;
        if let Some(prior) = self.lookup_restore(account, library, copy, attempt)? {
            return Ok(prior);
        }
        let mut pool = self.pool.lock().map_err(|_| LocalLibraryError::Io)?;
        let identity = LibraryIdentity::new(library, account)?;
        let target =
            super::LibraryStore::restore_copy(self.profile.storage_root(), &identity, copy)?;
        let tx = pool
            .index
            .as_mut()
            .ok_or(LocalLibraryError::Io)?
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        tx.execute(
            "INSERT INTO libraries(library_id,account_id) VALUES(?1,?2)",
            params![target, account],
        )?;
        tx.execute("INSERT INTO primary_libraries(account_id,library_id) VALUES(?1,?2) ON CONFLICT(account_id) DO UPDATE SET library_id=excluded.library_id",params![account,target])?;
        tx.execute("INSERT INTO recovery_restores(account_id,attempt_id,source_library,copy_id,target_library) VALUES(?1,?2,?3,?4,?5)",params![account,attempt,library,copy,target])?;
        tx.commit()
            .map_err(|error| LocalLibraryError::CommitUnknown(Box::new(error.into())))?;
        Ok(target)
    }
    pub fn rebind_recovery(
        &self,
        account: &str,
        source: &str,
        target: &str,
        previous: u64,
    ) -> Result<(), LocalLibraryError> {
        let mut authority = self.authority.lock().map_err(|_| LocalLibraryError::Io)?;
        let active = authority
            .active
            .as_ref()
            .ok_or(LocalLibraryError::UnverifiedAccount)?;
        if active.account != account || active.authority != previous {
            return Err(LocalLibraryError::VerificationRetired);
        }
        let offline = active.local_library.is_some();
        if active
            .local_library
            .as_ref()
            .is_some_and(|allowed| allowed != source)
        {
            return Err(LocalLibraryError::ForeignLibrary);
        }
        authority.verification = authority
            .verification
            .checked_add(1)
            .ok_or(LocalLibraryError::ResourceLimit)?;
        authority.generation = authority
            .generation
            .checked_add(1)
            .ok_or(LocalLibraryError::ResourceLimit)?;
        authority.active = Some(Binding {
            account: account.into(),
            authority: authority.generation,
            local_library: if offline { Some(target.into()) } else { None },
        });
        Ok(())
    }
    pub fn require_published(&self, lease: &Lease) -> Result<(), LocalLibraryError> {
        if !lease.writer.migration_ready(&lease.identity)? {
            return Err(LocalLibraryError::MigrationIncomplete);
        }
        Ok(())
    }
    pub fn complete_migration(
        &self,
        view: &str,
        handle: &str,
        source: &str,
        revision: &str,
    ) -> Result<(), LocalLibraryError> {
        let lease = self.lease(view, handle)?;
        let pool = self.pool.lock().map_err(|_| LocalLibraryError::Io)?;
        super::migration::complete(
            pool.index.as_ref().ok_or(LocalLibraryError::Io)?,
            &lease,
            source,
            revision,
        )
    }
    pub fn open(
        &self,
        view: &str,
        account: &str,
        requested: Option<&str>,
    ) -> Result<OpenedLibrary, LocalLibraryError> {
        self.open_inner(view, account, requested, false)
    }
    fn open_inner(
        &self,
        view: &str,
        account: &str,
        requested: Option<&str>,
        allow_pending: bool,
    ) -> Result<OpenedLibrary, LocalLibraryError> {
        let binding = self.require_account(account)?;
        if let Some(allowed) = &binding.local_library {
            if requested.is_some_and(|id| id != allowed) {
                return Err(LocalLibraryError::ForeignLibrary);
            }
        }
        let requested = binding.local_library.as_deref().or(requested);
        self.profile.ensure()?;
        let mut pool = self.pool.lock().map_err(|_| LocalLibraryError::Io)?;
        if pool.index.is_none() {
            pool.index = Some(open_index(self.profile.storage_root())?);
        }
        let index = pool.index.as_mut().ok_or(LocalLibraryError::Io)?;
        let transaction = index.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let mapped: Option<String> = if let Some(library) = requested {
            validate_id(library)?;
            transaction
                .query_row(
                    "SELECT library_id FROM libraries WHERE library_id=?1 AND account_id=?2",
                    params![library, account],
                    |row| row.get(0),
                )
                .optional()?
        } else {
            transaction
                .query_row(
                    "SELECT library_id FROM primary_libraries WHERE account_id=?1",
                    [account],
                    |row| row.get(0),
                )
                .optional()?
        };
        if requested.is_some() && mapped.is_none() {
            return Err(LocalLibraryError::ForeignLibrary);
        }
        let (library, created) = match mapped {
            Some(library) => (library, false),
            None => {
                let candidates = discover(self.profile.storage_root(), account)?;
                if candidates.len() > 1 {
                    return Err(LocalLibraryError::Corrupt);
                }
                let library = candidates
                    .first()
                    .cloned()
                    .unwrap_or_else(|| Uuid::new_v4().to_string());
                let created = candidates.is_empty();
                transaction.execute(
                    "INSERT INTO libraries(library_id,account_id) VALUES(?1,?2)",
                    params![library, account],
                )?;
                transaction.execute(
                    "INSERT INTO primary_libraries(account_id,library_id) VALUES(?1,?2)",
                    params![account, library],
                )?;
                (library, created)
            }
        };
        let identity = LibraryIdentity::new(&library, account)?;
        let writer = if created {
            Some(Arc::new(LibraryWriter::create(
                self.profile.storage_root().to_owned(),
                identity.clone(),
            )?))
        } else {
            None
        };
        transaction
            .commit()
            .map_err(|error| LocalLibraryError::CommitUnknown(Box::new(error.into())))?;
        let writer = if let Some(writer) = writer {
            writer
        } else if let Some(writer) = pool.writers.get(&library).and_then(Weak::upgrade) {
            writer
        } else {
            Arc::new(LibraryWriter::open(
                self.profile.storage_root().to_owned(),
                identity.clone(),
            )?)
        };
        if !allow_pending && !writer.migration_ready(&identity)? {
            return Err(LocalLibraryError::MigrationIncomplete);
        }
        pool.writers.retain(|_, writer| writer.strong_count() > 0);
        pool.writers
            .insert(library.clone(), Arc::downgrade(&writer));
        drop(pool);
        if self.require_account(account)?.authority != binding.authority {
            return Err(LocalLibraryError::HandleRetired);
        }
        let handle = Uuid::new_v4().to_string();
        let mut leases = self.leases.lock().map_err(|_| LocalLibraryError::Io)?;
        if leases.len() >= 64 {
            return Err(LocalLibraryError::ResourceLimit);
        }
        leases.insert(
            handle.clone(),
            Lease {
                handle: handle.clone(),
                view: view.into(),
                identity,
                authority: binding.authority,
                writer,
                path: self
                    .profile
                    .storage_root()
                    .join("local-libraries")
                    .join(&library)
                    .join("library.sqlite3"),
            },
        );
        Ok(OpenedLibrary {
            handle_id: handle,
            library_id: library,
            account_id: account.into(),
        })
    }
    #[cfg(feature = "e2e-runtime")]
    #[cfg(feature = "e2e-runtime")]
    pub fn cleanup_test_run(&self) -> Result<(), LocalLibraryError> {
        if self.profile.test_run.is_none() {
            return Err(LocalLibraryError::InvalidIdentity);
        }
        self.profile.ensure()?;
        let leases = self.leases.lock().map_err(|_| LocalLibraryError::Io)?;
        if !leases.is_empty() {
            return Err(LocalLibraryError::Busy);
        }
        let mut pool = self.pool.lock().map_err(|_| LocalLibraryError::Io)?;
        if pool
            .writers
            .values()
            .any(|writer| writer.strong_count() > 0)
        {
            return Err(LocalLibraryError::Busy);
        }
        pool.index.take();
        pool.writers.clear();
        let root = self.profile.storage_root();
        if fs::symlink_metadata(root)?.file_type().is_symlink() {
            return Err(LocalLibraryError::InvalidIdentity);
        }
        fs::remove_dir_all(root)?;
        Ok(())
    }
    #[cfg(feature = "e2e-runtime")]
    pub fn cleanup_created(&self, account: &str, library: &str) -> Result<(), LocalLibraryError> {
        if self.profile.test_run.is_none() {
            return Err(LocalLibraryError::InvalidIdentity);
        }
        self.profile.ensure()?;
        validate_id(library)?;
        if self
            .leases
            .lock()
            .map_err(|_| LocalLibraryError::Io)?
            .values()
            .any(|lease| lease.identity.library_id == library)
        {
            return Err(LocalLibraryError::Busy);
        }
        let mut pool = self.pool.lock().map_err(|_| LocalLibraryError::Io)?;
        if pool
            .writers
            .get(library)
            .is_some_and(|writer| writer.strong_count() > 0)
        {
            return Err(LocalLibraryError::Busy);
        }
        let index = pool.index.as_mut().ok_or(LocalLibraryError::NotFound)?;
        let transaction = index.transaction_with_behavior(TransactionBehavior::Immediate)?;
        transaction.execute(
            "DELETE FROM primary_libraries WHERE account_id=?1 AND library_id=?2",
            params![account, library],
        )?;
        transaction.execute(
            "DELETE FROM libraries WHERE account_id=?1 AND library_id=?2",
            params![account, library],
        )?;
        transaction.commit()?;
        let directory = self
            .profile
            .storage_root()
            .join("local-libraries")
            .join(library);
        if directory.exists() {
            if fs::symlink_metadata(&directory)?.file_type().is_symlink() {
                return Err(LocalLibraryError::InvalidIdentity);
            }
            fs::remove_dir_all(directory)?;
        }
        pool.writers.remove(library);
        Ok(())
    }
    pub fn close(&self, view: &str, handle: &str) -> Result<(), LocalLibraryError> {
        validate_id(handle)?;
        let removed = {
            let mut leases = self.leases.lock().map_err(|_| LocalLibraryError::Io)?;
            if leases.get(handle).is_some_and(|lease| lease.view != view) {
                return Err(LocalLibraryError::HandleRetired);
            }
            leases.remove(handle)
        };
        if let Some(lease) = removed {
            lease.writer.flush(&lease.identity)?;
        }
        Ok(())
    }
}
fn open_index(root: &Path) -> Result<Connection, LocalLibraryError> {
    let path = root.join("library-index.sqlite3");
    let existed = path.exists();
    if fs::symlink_metadata(&path).is_ok_and(|meta| meta.file_type().is_symlink()) {
        return Err(LocalLibraryError::InvalidIdentity);
    }
    if !existed {
        let mut options = fs::OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        options.mode(0o600);
        options.open(&path)?.sync_all()?;
    }
    let mut connection = Connection::open_with_flags(
        path,
        OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )?;
    schema::configure(&connection)?;
    let tx = connection.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let version: u32 = tx.query_row("PRAGMA user_version", [], |row| row.get(0))?;
    if schema::uninitialized(&tx)? {
        tx.execute_batch("CREATE TABLE libraries(library_id TEXT PRIMARY KEY,account_id TEXT NOT NULL) STRICT; CREATE TABLE primary_libraries(account_id TEXT PRIMARY KEY,library_id TEXT NOT NULL REFERENCES libraries(library_id)) STRICT; PRAGMA user_version=1;")?;
    } else if version != 1 {
        return Err(LocalLibraryError::UnsupportedSchema(version));
    }
    tx.commit()?;
    fs::File::open(root)?.sync_all()?;
    Ok(connection)
}
fn discover(root: &Path, account: &str) -> Result<Vec<String>, LocalLibraryError> {
    let directory = root.join("local-libraries");
    if !directory.exists() {
        return Ok(Vec::new());
    }
    if fs::symlink_metadata(&directory)?.file_type().is_symlink() {
        return Err(LocalLibraryError::InvalidIdentity);
    }
    let mut found = Vec::new();
    for item in fs::read_dir(directory)? {
        let item = item?;
        if !item.file_type()?.is_dir() {
            return Err(LocalLibraryError::Corrupt);
        }
        let name = item
            .file_name()
            .into_string()
            .map_err(|_| LocalLibraryError::Corrupt)?;
        validate_id(&name)?;
        let database = item.path().join("library.sqlite3");
        if !database.exists() {
            // Old builds could publish an empty directory before creating the DB.
            // Preserve it, and refuse directories containing unrecognized files.
            if fs::read_dir(item.path())?.next().is_none() {
                continue;
            }
            return Err(LocalLibraryError::Corrupt);
        }
        if fs::symlink_metadata(&database)?.file_type().is_symlink() {
            return Err(LocalLibraryError::InvalidIdentity);
        }
        let connection = Connection::open_with_flags(
            database,
            OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
        )?;
        if schema::uninitialized(&connection)? {
            continue;
        }
        let (library, owner): (String, String) = connection.query_row(
            "SELECT library_id,account_id FROM library_meta WHERE singleton=1",
            [],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )?;
        if library != name {
            return Err(LocalLibraryError::Corrupt);
        }
        if owner == account {
            found.push(library);
        }
    }
    Ok(found)
}
