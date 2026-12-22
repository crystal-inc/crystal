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
use tauri_plugin_crystal_credentials::{LocalLibraryIdentity, LocalLibraryIdentityStore};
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
        #[cfg(not(target_os = "macos"))]
        super::filesystem::reject_link(&self.root)?;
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
struct Authority {
    pub active: Option<Binding>,
    pub generation: u64,
}
#[derive(Default)]
struct Pool {
    index: Option<Connection>,
    writers: HashMap<String, Weak<LibraryWriter>>,
}
/// One lock serializes ticket changes with protected identity I/O. Take it
/// before authority, never across HTTP. Ordinary lease checks only need authority.
#[derive(Default)]
pub(super) struct IdentityState {
    pub store: Option<Arc<dyn LocalLibraryIdentityStore>>,
    verification: u64,
    clear_pending: bool,
}
impl IdentityState {
    fn retire(&mut self) -> Result<u64, LocalLibraryError> {
        self.verification = self
            .verification
            .checked_add(1)
            .ok_or(LocalLibraryError::ResourceLimit)?;
        Ok(self.verification)
    }

    pub fn begin(&mut self, epoch: &str) -> Result<u64, LocalLibraryError> {
        validate_id(epoch)?;
        self.retire()
    }

    fn clear(&mut self) -> Result<(), LocalLibraryError> {
        if let Some(store) = &self.store {
            // A failed logout must not let a later read reauthorize the same process.
            self.clear_pending = true;
            store
                .clear()
                .map_err(|_| LocalLibraryError::IdentityUnavailable)?;
            self.clear_pending = false;
        }
        Ok(())
    }
}

pub(super) struct Registry {
    pub profile: LibraryProfile,
    authority: Mutex<Authority>,
    identity: Mutex<IdentityState>,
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
            identity: Mutex::new(IdentityState::default()),
            leases: Mutex::new(HashMap::new()),
            pool: Mutex::new(Pool::default()),
        }
    }
    fn current_binding(&self) -> Result<Option<Binding>, LocalLibraryError> {
        Ok(self
            .authority
            .lock()
            .map_err(|_| LocalLibraryError::Io)?
            .active
            .clone())
    }
    pub fn identity(&self) -> Result<std::sync::MutexGuard<'_, IdentityState>, LocalLibraryError> {
        self.identity.lock().map_err(|_| LocalLibraryError::Io)
    }

    pub fn finish_session(&self, ticket: u64, account: &str) -> Result<(), LocalLibraryError> {
        self.finish(ticket, account, |identity| {
            if identity.clear_pending {
                identity.clear()?;
            } else if let Some(store) = &identity.store {
                store
                    .clear_other_account(account)
                    .map_err(|_| LocalLibraryError::IdentityUnavailable)?;
            }
            Ok(())
        })
    }

    pub fn finish(
        &self,
        ticket: u64,
        account: &str,
        reconcile: impl FnOnce(&mut IdentityState) -> Result<(), LocalLibraryError>,
    ) -> Result<(), LocalLibraryError> {
        LibraryIdentity::new("verification", account)?;
        let mut identity = self.identity()?;
        if identity.verification != ticket {
            return Err(LocalLibraryError::VerificationRetired);
        }
        reconcile(&mut identity)?;
        let mut authority = self.authority.lock().map_err(|_| LocalLibraryError::Io)?;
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
    pub fn read_identity(
        &self,
        epoch: &str,
    ) -> Result<Option<LocalLibraryIdentity>, LocalLibraryError> {
        validate_id(epoch)?;
        let mut storage = self.identity()?;
        if storage.clear_pending {
            return Err(LocalLibraryError::IdentityUnavailable);
        }
        if self.current_binding()?.is_none() {
            storage.retire()?;
        }
        let Some(store) = &storage.store else {
            return Ok(None);
        };
        let identity = store
            .load()
            .map_err(|_| LocalLibraryError::IdentityUnavailable)?;
        if let Some(identity) = &identity {
            identity
                .validate()
                .map_err(|_| LocalLibraryError::InvalidIdentity)?;
            self.resume(identity)?;
        }
        Ok(identity)
    }
    fn resume(&self, identity: &LocalLibraryIdentity) -> Result<(), LocalLibraryError> {
        let mut authority = self.authority.lock().map_err(|_| LocalLibraryError::Io)?;
        if let Some(binding) = &authority.active {
            if binding.account != identity.account_id {
                return Err(LocalLibraryError::UnverifiedAccount);
            }
            if binding
                .local_library
                .as_ref()
                .is_some_and(|id| id != &identity.library_id)
            {
                return Err(LocalLibraryError::VerificationRetired);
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
    pub fn forget_identity(&self) -> Result<(), LocalLibraryError> {
        let mut identity = self.identity()?;
        identity.retire()?;
        let mut authority = self.authority.lock().map_err(|_| LocalLibraryError::Io)?;
        authority.generation = authority
            .generation
            .checked_add(1)
            .ok_or(LocalLibraryError::ResourceLimit)?;
        authority.active = None;
        drop(authority);
        identity.clear()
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
        identity: &mut IdentityState,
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
        identity.retire()?;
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
        if !lease.writer.publication_ready(&lease.identity)? {
            return Err(LocalLibraryError::RestoreIncomplete);
        }
        Ok(())
    }
    pub fn open(
        &self,
        view: &str,
        account: &str,
        requested: Option<&str>,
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
        if !writer.publication_ready(&identity)? {
            return Err(LocalLibraryError::RestoreIncomplete);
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
        super::filesystem::reject_link(root)?;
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
            super::filesystem::reject_link(&directory)?;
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
    super::filesystem::reject_link(&path)?;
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
    #[cfg(unix)]
    fs::File::open(root)?.sync_all()?;
    Ok(connection)
}
fn discover(root: &Path, account: &str) -> Result<Vec<String>, LocalLibraryError> {
    let directory = root.join("local-libraries");
    if !directory.exists() {
        return Ok(Vec::new());
    }
    super::filesystem::reject_link(&directory)?;
    let mut found = Vec::new();
    for item in fs::read_dir(directory)? {
        let item = item?;
        if !item.file_type()?.is_dir() {
            return Err(LocalLibraryError::Corrupt);
        }
        #[cfg(windows)]
        super::filesystem::reject_link(&item.path())?;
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
        super::filesystem::reject_link(&database)?;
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

#[cfg(test)]
mod identity_tests {
    use super::*;
    use std::sync::atomic::{AtomicBool, Ordering};
    use tauri_plugin_crystal_credentials::CredentialError;

    #[derive(Default)]
    struct Protected {
        value: Mutex<Option<LocalLibraryIdentity>>,
        deny_clear: AtomicBool,
    }
    impl LocalLibraryIdentityStore for Protected {
        fn load(&self) -> Result<Option<LocalLibraryIdentity>, CredentialError> {
            Ok(self.value.lock().unwrap().clone())
        }
        fn save(&self, value: &LocalLibraryIdentity) -> Result<(), CredentialError> {
            *self.value.lock().unwrap() = Some(value.clone());
            Ok(())
        }
        fn clear(&self) -> Result<(), CredentialError> {
            if self.deny_clear.load(Ordering::Relaxed) {
                return Err(CredentialError::StoreUnavailable);
            }
            *self.value.lock().unwrap() = None;
            Ok(())
        }
    }

    #[test]
    fn retired_responses_cannot_clear_a_newer_identity_and_failed_logout_retires_access() {
        let root = tempfile::tempdir().unwrap();
        let profile = LibraryProfile::new(
            root.path().join("app"),
            root.path().join("production"),
            None,
        )
        .unwrap();
        let registry = Registry::new(profile);
        let protected = Arc::new(Protected::default());
        registry.identity().unwrap().store = Some(protected.clone());
        let old = registry.identity().unwrap().begin("old").unwrap();
        let current = registry.identity().unwrap().begin("current").unwrap();
        registry.finish_session(current, "account-b").unwrap();
        let saved = LocalLibraryIdentity {
            version: 1,
            account_id: "account-b".into(),
            library_id: "library-b".into(),
            verified_at: 123,
        };
        protected.save(&saved).unwrap();
        assert_eq!(
            registry.finish_session(old, "account-a"),
            Err(LocalLibraryError::VerificationRetired)
        );
        assert_eq!(protected.load().unwrap(), Some(saved));
        let inflight = registry.identity().unwrap().begin("inflight").unwrap();
        protected.deny_clear.store(true, Ordering::Relaxed);
        assert_eq!(
            registry.forget_identity(),
            Err(LocalLibraryError::IdentityUnavailable)
        );
        assert!(registry.require_account("account-b").is_err());
        assert_eq!(
            registry.read_identity("offline"),
            Err(LocalLibraryError::IdentityUnavailable)
        );
        assert_eq!(
            registry.finish_session(inflight, "account-b"),
            Err(LocalLibraryError::VerificationRetired)
        );
        protected.deny_clear.store(false, Ordering::Relaxed);
        registry.forget_identity().unwrap();
        assert_eq!(registry.read_identity("retry"), Ok(None));
    }
}
