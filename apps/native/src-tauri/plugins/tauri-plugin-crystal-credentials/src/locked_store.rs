use crate::store::{CredentialError, RefreshToken, RefreshTokenStore};
#[cfg(unix)]
use std::os::unix::fs::OpenOptionsExt;
use std::{
    fs::{File, OpenOptions},
    path::PathBuf,
    sync::Arc,
};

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
    fn lock(&self) -> Result<File, CredentialError> {
        let mut options = OpenOptions::new();
        options.read(true).write(true).create(true).truncate(false);
        #[cfg(unix)]
        options.mode(0o600);
        let file = options
            .open(&self.lock_path)
            .map_err(|_| CredentialError::StoreFailure)?;
        file.lock().map_err(|_| CredentialError::StoreFailure)?;
        Ok(file)
    }
    pub(crate) fn compare_exchange(
        &self,
        expected: Option<&RefreshToken>,
        replacement: Option<&RefreshToken>,
    ) -> Result<bool, CredentialError> {
        let _lock = self.lock()?;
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
        let _lock = self.lock()?;
        self.store.load()
    }
    fn save(&self, token: &RefreshToken) -> Result<(), CredentialError> {
        let _lock = self.lock()?;
        self.store.save(token)
    }
    fn clear(&self) -> Result<(), CredentialError> {
        let _lock = self.lock()?;
        self.store.clear()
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
