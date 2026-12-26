use crate::store::{
    CredentialError, LocalLibraryIdentity, LocalLibraryIdentityStore, RefreshToken,
    RefreshTokenStore,
};
#[cfg(unix)]
use std::os::unix::fs::OpenOptionsExt;
use std::{
    fs::{File, OpenOptions},
    path::{Path, PathBuf},
    sync::Arc,
};

pub(crate) const PROFILE_LOCK: &str = "credentials.lock";

fn lock(path: &Path) -> Result<File, CredentialError> {
    let mut options = OpenOptions::new();
    options.read(true).write(true).create(true).truncate(false);
    #[cfg(unix)]
    options.mode(0o600);
    let file = options
        .open(path)
        .map_err(|_| CredentialError::StoreFailure)?;
    file.lock().map_err(|_| CredentialError::StoreFailure)?;
    Ok(file)
}

/// One app identity's credential transaction seam, shared by every process.
/// Closing the file releases the OS lock even after an error or process exit.
/// The lock file contains no credential bytes and must keep its stable inode.
pub(crate) struct LockedRefreshTokenStore {
    store: Arc<dyn RefreshTokenStore>,
    lock_path: PathBuf,
}

impl LockedRefreshTokenStore {
    pub(crate) fn new(store: Arc<dyn RefreshTokenStore>, lock_path: PathBuf) -> Self {
        Self { store, lock_path }
    }
    pub(crate) fn compare_exchange(
        &self,
        expected: Option<&RefreshToken>,
        replacement: Option<&RefreshToken>,
    ) -> Result<bool, CredentialError> {
        let _lock = lock(&self.lock_path)?;
        if self.store.load()?.as_ref() != expected {
            return Ok(false);
        }
        match replacement {
            Some(token) => self.store.save(token)?,
            None => self.store.clear()?,
        }
        Ok(true)
    }
}

impl RefreshTokenStore for LockedRefreshTokenStore {
    fn load(&self) -> Result<Option<RefreshToken>, CredentialError> {
        let _lock = lock(&self.lock_path)?;
        self.store.load()
    }
    fn save(&self, token: &RefreshToken) -> Result<(), CredentialError> {
        let _lock = lock(&self.lock_path)?;
        self.store.save(token)
    }
    fn clear(&self) -> Result<(), CredentialError> {
        let _lock = lock(&self.lock_path)?;
        self.store.clear()
    }
}

/// A pending deletion only denies access. The marker contains no identity
/// or secret. Never remove it until the system store confirms the clear.
pub(crate) struct LockedIdentityStore {
    store: Arc<dyn LocalLibraryIdentityStore>,
    lock_path: PathBuf,
    pending: PathBuf,
}

impl LockedIdentityStore {
    pub(crate) fn new(store: Arc<dyn LocalLibraryIdentityStore>, directory: PathBuf) -> Self {
        Self {
            store,
            lock_path: directory.join(PROFILE_LOCK),
            pending: directory.join("local-library-identity-clear.pending"),
        }
    }

    fn finish_clear(&self) -> Result<(), CredentialError> {
        self.store.clear()?;
        std::fs::remove_file(&self.pending).map_err(|_| CredentialError::StoreFailure)
    }

    /// The callback operates on the raw backend, never on this locking wrapper.
    fn with_store<T>(
        &self,
        operation: impl FnOnce(&dyn LocalLibraryIdentityStore) -> Result<T, CredentialError>,
    ) -> Result<T, CredentialError> {
        let _lock = lock(&self.lock_path)?;
        if self
            .pending
            .try_exists()
            .map_err(|_| CredentialError::StoreFailure)?
        {
            self.finish_clear()?;
        }
        operation(self.store.as_ref())
    }
}

impl LocalLibraryIdentityStore for LockedIdentityStore {
    fn load(&self) -> Result<Option<LocalLibraryIdentity>, CredentialError> {
        self.with_store(|store| store.load())
    }

    fn save(&self, identity: &LocalLibraryIdentity) -> Result<(), CredentialError> {
        self.with_store(|store| store.save(identity))
    }

    fn clear(&self) -> Result<(), CredentialError> {
        let _lock = lock(&self.lock_path)?;
        match File::create_new(&self.pending) {
            Ok(marker) => marker
                .sync_all()
                .map_err(|_| CredentialError::StoreFailure)?,
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {}
            Err(_) => return Err(CredentialError::StoreFailure),
        }
        self.finish_clear()
    }

    fn clear_other_account(&self, account: &str) -> Result<(), CredentialError> {
        self.with_store(|store| store.clear_other_account(account))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::testing::MemoryStore;
    use std::sync::{
        atomic::{AtomicU64, Ordering},
        Barrier,
    };
    static NEXT: AtomicU64 = AtomicU64::new(0);
    #[test]
    fn another_process_cannot_resume_an_identity_while_deletion_is_pending() {
        use crate::store::testing::MemoryIdentityStore;
        struct Denied;
        impl LocalLibraryIdentityStore for Denied {
            fn load(&self) -> Result<Option<LocalLibraryIdentity>, CredentialError> {
                panic!("a failed deletion must prevent reads");
            }
            fn save(&self, _: &LocalLibraryIdentity) -> Result<(), CredentialError> {
                panic!("a failed deletion must prevent writes");
            }
            fn clear(&self) -> Result<(), CredentialError> {
                Err(CredentialError::StoreUnavailable)
            }
        }
        let directory = std::env::temp_dir().join(format!(
            "crystal-identity-clear-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        std::fs::create_dir(&directory).unwrap();
        let first = LockedIdentityStore::new(Arc::new(Denied), directory.clone());
        assert_eq!(first.clear(), Err(CredentialError::StoreUnavailable));
        assert_eq!(std::fs::metadata(&first.pending).unwrap().len(), 0);
        let other = LockedIdentityStore::new(Arc::new(Denied), directory.clone());
        assert_eq!(other.load(), Err(CredentialError::StoreUnavailable));
        let raw = Arc::new(MemoryIdentityStore::default());
        let value = LocalLibraryIdentity {
            version: 1,
            account_id: "account".into(),
            library_id: "library".into(),
            verified_at: 123,
        };
        raw.save(&value).unwrap();
        assert_eq!(other.save(&value), Err(CredentialError::StoreUnavailable));
        let restarted = LockedIdentityStore::new(raw.clone(), directory.clone());
        assert_eq!(restarted.load(), Ok(None));
        assert_eq!(raw.load(), Ok(None));
        assert!(!first.pending.exists());
        restarted.save(&value).unwrap();
        restarted.clear_other_account("account").unwrap();
        assert_eq!(raw.load(), Ok(Some(value)));
        restarted.clear_other_account("other").unwrap();
        assert_eq!(raw.load(), Ok(None));
        std::fs::remove_file(directory.join(PROFILE_LOCK)).unwrap();
        std::fs::remove_dir(directory).unwrap();
    }

    #[test]
    fn independent_owners_share_one_atomic_replacement_and_release_the_lock() {
        let path = std::env::temp_dir().join(format!(
            "crystal-credential-cas-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        let raw = Arc::new(MemoryStore::default());
        raw.save(&RefreshToken::new("original".into())).unwrap();
        let gate = Arc::new(Barrier::new(2));
        let workers: Vec<_> = (0..2)
            .map(|i| {
                let store = LockedRefreshTokenStore::new(raw.clone(), path.clone());
                let gate = gate.clone();
                std::thread::spawn(move || {
                    gate.wait();
                    store
                        .compare_exchange(
                            Some(&RefreshToken::new("original".into())),
                            Some(&RefreshToken::new(format!("winner-{i}"))),
                        )
                        .unwrap()
                })
            })
            .collect();
        assert_eq!(
            workers
                .into_iter()
                .map(|w| w.join().unwrap())
                .filter(|won| *won)
                .count(),
            1
        );
        let store = LockedRefreshTokenStore::new(raw, path.clone());
        let kept = store.load().unwrap().unwrap();
        assert!(store.compare_exchange(Some(&kept), None).unwrap());
        assert!(store.load().unwrap().is_none());
        assert!(!store.compare_exchange(Some(&kept), None).unwrap());
        std::fs::remove_file(path).unwrap();
    }
}
