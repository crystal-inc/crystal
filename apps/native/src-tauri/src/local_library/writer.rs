use super::{
    recovery::{list_at, BackupWorker},
    LibraryDiagnostics, LibraryIdentity, LibraryStore, LoadedStream, LocalLibraryError,
    RecoveryCopy, WorkspaceWriteReceipt,
};
use std::{
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicUsize, Ordering},
        mpsc, Arc,
    },
    thread,
};
type Job = Box<dyn FnOnce(&mut LibraryStore) + Send>;
struct WriterOwner {
    sender: Option<mpsc::SyncSender<Job>>,
    worker: Option<thread::JoinHandle<()>>,
    backups: Option<BackupWorker>,
    pending: Arc<AtomicUsize>,
    identity: LibraryIdentity,
    path: PathBuf,
}
impl Drop for WriterOwner {
    fn drop(&mut self) {
        self.backups.take();
        self.sender.take();
        if let Some(worker) = self.worker.take() {
            let _ = worker.join();
        }
    }
}
struct Pending(Arc<AtomicUsize>);
impl Drop for Pending {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::AcqRel);
    }
}
/// Bounded single-writer queue plus an independently cancellable backup owner.
#[derive(Clone)]
pub struct LibraryWriter {
    owner: Arc<WriterOwner>,
}
impl LibraryWriter {
    #[cfg(feature = "e2e-runtime")]
    pub(super) fn test_configure(
        &self,
        config: Option<super::types::TestAppendFault>,
    ) -> Result<(), LocalLibraryError> {
        self.request(move |store| {
            store.test_append = config;
            Ok(())
        })
    }
    pub fn create(root: PathBuf, identity: LibraryIdentity) -> Result<Self, LocalLibraryError> {
        Self::start(root, identity, true, None)
    }
    pub fn open(root: PathBuf, identity: LibraryIdentity) -> Result<Self, LocalLibraryError> {
        Self::start(root, identity, false, None)
    }
    pub fn create_for_migration(
        root: PathBuf,
        identity: LibraryIdentity,
        source: String,
        revision: String,
    ) -> Result<Self, LocalLibraryError> {
        Self::start(root, identity, true, Some((source, revision)))
    }
    #[cfg(target_os = "macos")]
    pub fn migration_ready(&self, identity: &LibraryIdentity) -> Result<bool, LocalLibraryError> {
        let identity = identity.clone();
        self.request(move |store| {
            store.require_binding(&identity)?;
            super::recovery::publication_ready(&store.connection)
        })
    }
    #[cfg(target_os = "macos")]
    pub fn mark_migration_complete(
        &self,
        identity: &LibraryIdentity,
        source: &str,
        revision: &str,
    ) -> Result<(), LocalLibraryError> {
        let identity = identity.clone();
        let source = source.to_owned();
        let revision = revision.to_owned();
        self.request(move|store|{
            store.require_binding(&identity)?;
            let tx=store.connection.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
            let complete:bool=tx.query_row("SELECT complete FROM migration_meta WHERE singleton=1 AND source_id=?1 AND source_revision=?2",rusqlite::params![source,revision],|row|row.get(0))?;
            if !complete {
                tx.execute("UPDATE migration_meta SET complete=1 WHERE singleton=1",[])?;
                if tx.execute("UPDATE library_meta SET head_sequence=head_sequence+1 WHERE singleton=1 AND head_sequence<9223372036854775807",[])?!=1 {return Err(LocalLibraryError::SequenceExhausted);}
            }
            tx.commit().map_err(|error|LocalLibraryError::CommitUnknown(Box::new(error.into())))?;
            Ok(())
        })?;
        self.notify_backup();
        Ok(())
    }
    fn start(
        root: PathBuf,
        identity: LibraryIdentity,
        create: bool,
        migration: Option<(String, String)>,
    ) -> Result<Self, LocalLibraryError> {
        identity.validate()?;
        let (sender, receiver) = mpsc::sync_channel::<Job>(32);
        let (ready, initialized) = mpsc::channel();
        let bound = identity.clone();
        let worker = thread::Builder::new()
            .name(format!("crystal-library-{}", identity.library_id))
            .spawn(move || {
                let opened = (|| {
                    let existing_lock = if create {
                        None
                    } else {
                        Some(super::store::acquire_writer_lock(&root, &bound)?)
                    };
                    let store = if create {
                        if let Some((source, revision)) = &migration {
                            LibraryStore::create_for_migration(
                                &root,
                                bound.clone(),
                                source,
                                revision,
                            )?
                        } else {
                            LibraryStore::create(&root, bound.clone())?
                        }
                    } else {
                        LibraryStore::open(&root, bound.clone())?
                    };
                    let lease = match existing_lock {
                        Some(lock) => lock,
                        None => super::store::acquire_writer_lock(&root, &bound)?,
                    };
                    Ok::<_, LocalLibraryError>((store, lease))
                })();
                match opened {
                    Ok((mut store, _writer_lease)) => {
                        if ready.send(Ok(store.path().to_owned())).is_err() {
                            return;
                        }
                        for job in receiver {
                            job(&mut store);
                        }
                    }
                    Err(error) => {
                        let _ = ready.send(Err(error));
                    }
                }
            })?;
        let path = initialized
            .recv()
            .map_err(|_| LocalLibraryError::WriterClosed)??;
        let pending = Arc::new(AtomicUsize::new(0));
        let backups = BackupWorker::start(path.clone(), identity.clone(), pending.clone())?;
        Ok(Self {
            owner: Arc::new(WriterOwner {
                sender: Some(sender),
                worker: Some(worker),
                backups: Some(backups),
                pending,
                identity,
                path,
            }),
        })
    }
    fn require_binding(&self, identity: &LibraryIdentity) -> Result<(), LocalLibraryError> {
        identity.validate()?;
        if identity != &self.owner.identity {
            return Err(LocalLibraryError::ForeignLibrary);
        }
        Ok(())
    }
    fn request<T: Send + 'static>(
        &self,
        work: impl FnOnce(&mut LibraryStore) -> Result<T, LocalLibraryError> + Send + 'static,
    ) -> Result<T, LocalLibraryError> {
        let sender = self
            .owner
            .sender
            .as_ref()
            .ok_or(LocalLibraryError::WriterClosed)?;
        let (reply, result) = mpsc::channel();
        self.owner.pending.fetch_add(1, Ordering::AcqRel);
        let pending = self.owner.pending.clone();
        if sender
            .send(Box::new(move |store| {
                let count = Pending(pending);
                let result = work(store);
                drop(count);
                let _ = reply.send(result);
            }))
            .is_err()
        {
            self.owner.pending.fetch_sub(1, Ordering::AcqRel);
            return Err(LocalLibraryError::WriterClosed);
        }
        result.recv().map_err(|_| LocalLibraryError::WriterClosed)?
    }
    fn notify_backup(&self) {
        if let Some(backups) = &self.owner.backups {
            backups.notify();
        }
    }
    pub fn get_values(
        &self,
        identity: &LibraryIdentity,
        keys: &[String],
    ) -> Result<Vec<super::StoredValue>, LocalLibraryError> {
        let identity = identity.clone();
        let keys = keys.to_vec();
        self.request(move |store| store.get_values(&identity, &keys))
    }
    pub fn compare_exchange_value(
        &self,
        identity: &LibraryIdentity,
        key: &str,
        expected: Option<&str>,
        value: Option<Vec<u8>>,
    ) -> Result<super::CompareExchangeResult, LocalLibraryError> {
        let identity = identity.clone();
        let key = key.to_owned();
        let expected = expected.map(str::to_owned);
        let result = self.request(move |store| {
            store.compare_exchange_value(&identity, &key, expected.as_deref(), value.as_deref())
        })?;
        if result.applied {
            self.notify_backup();
        }
        Ok(result)
    }
    pub fn reserve_workspace(
        &self,
        identity: &LibraryIdentity,
        workspace: &str,
        attempt: &str,
    ) -> Result<super::WorkspaceReservation, LocalLibraryError> {
        let identity = identity.clone();
        let workspace = workspace.to_owned();
        let attempt = attempt.to_owned();
        let result =
            self.request(move |store| store.reserve_workspace(&identity, &workspace, &attempt))?;
        self.notify_backup();
        Ok(result)
    }
    pub fn reservation_state(
        &self,
        identity: &LibraryIdentity,
        reservation: &super::WorkspaceReservation,
    ) -> Result<String, LocalLibraryError> {
        let identity = identity.clone();
        let reservation = reservation.clone();
        self.request(move |store| store.reservation_state(&identity, &reservation))
    }
    pub fn set_reservation_state(
        &self,
        identity: &LibraryIdentity,
        reservation: &super::WorkspaceReservation,
        next: &str,
    ) -> Result<(), LocalLibraryError> {
        let identity = identity.clone();
        let reservation = reservation.clone();
        let next = next.to_owned();
        self.request(move |store| store.set_reservation_state(&identity, &reservation, &next))?;
        self.notify_backup();
        Ok(())
    }
    pub fn restart_reservation(
        &self,
        identity: &LibraryIdentity,
        reservation: &super::WorkspaceReservation,
    ) -> Result<(), LocalLibraryError> {
        let identity = identity.clone();
        let reservation = reservation.clone();
        self.request(move |store| store.restart_reservation(&identity, &reservation))?;
        self.notify_backup();
        Ok(())
    }
    pub fn release_reservation(
        &self,
        identity: &LibraryIdentity,
        reservation: &super::WorkspaceReservation,
    ) -> Result<(), LocalLibraryError> {
        let identity = identity.clone();
        let reservation = reservation.clone();
        self.request(move |store| store.release_reservation(&identity, &reservation))?;
        self.notify_backup();
        Ok(())
    }
    pub fn assert_document_published(
        &self,
        identity: &LibraryIdentity,
        stream: &str,
    ) -> Result<(), LocalLibraryError> {
        let identity = identity.clone();
        let stream = stream.to_owned();
        self.request(move|store|{
            store.require_binding(&identity)?;
            super::types::validate_id(&stream)?;
            let published:bool=store.connection.query_row("SELECT EXISTS(SELECT 1 FROM workspace_reservations r JOIN streams s ON s.stream_id=r.workspace_id WHERE r.workspace_id=?1 AND r.state='published' AND s.head_sequence>0)",[stream],|row|row.get(0))?;
            if !published {return Err(LocalLibraryError::MissingStream);}
            Ok(())
        })
    }
    pub fn reserve_document(
        &self,
        identity: &LibraryIdentity,
        stream: &str,
    ) -> Result<(), LocalLibraryError> {
        let identity = identity.clone();
        let stream = stream.to_owned();
        self.request(move |store| store.reserve_document(&identity, &stream))
    }
    pub fn publish_migration(
        &self,
        identity: &LibraryIdentity,
        stream: &str,
        operation: &str,
        expected_sequence: &str,
        update: Vec<u8>,
    ) -> Result<WorkspaceWriteReceipt, LocalLibraryError> {
        let identity = identity.clone();
        let stream = stream.to_owned();
        let operation = operation.to_owned();
        let expected_sequence = expected_sequence.to_owned();
        let receipt = self.request(move |store| {
            store.publish_migration(&identity, &stream, &operation, &expected_sequence, &update)
        })?;
        self.notify_backup();
        Ok(receipt)
    }
    pub fn append(
        &self,
        identity: &LibraryIdentity,
        stream: &str,
        operation: &str,
        update: Vec<u8>,
    ) -> Result<WorkspaceWriteReceipt, LocalLibraryError> {
        let identity = identity.clone();
        let stream = stream.to_owned();
        let operation = operation.to_owned();
        let receipt =
            self.request(move |store| store.append(&identity, &stream, &operation, &update))?;
        if let Some(backups) = &self.owner.backups {
            backups.notify();
        }
        Ok(receipt)
    }
    pub fn load(
        &self,
        identity: &LibraryIdentity,
        stream: &str,
    ) -> Result<LoadedStream, LocalLibraryError> {
        let identity = identity.clone();
        let stream = stream.to_owned();
        self.request(move |store| store.load(&identity, &stream))
    }
    pub fn checkpoint(
        &self,
        identity: &LibraryIdentity,
        stream: &str,
        through_sequence: &str,
        snapshot: Vec<u8>,
    ) -> Result<(), LocalLibraryError> {
        let identity = identity.clone();
        let stream = stream.to_owned();
        let through = through_sequence.to_owned();
        self.request(move |store| store.checkpoint(&identity, &stream, &through, &snapshot))
    }
    pub fn resolve_receipt(
        &self,
        identity: &LibraryIdentity,
        operation: &str,
    ) -> Result<Option<WorkspaceWriteReceipt>, LocalLibraryError> {
        let identity = identity.clone();
        let operation = operation.to_owned();
        self.request(move |store| store.resolve_receipt(&identity, &operation))
    }
    pub fn flush(&self, identity: &LibraryIdentity) -> Result<(), LocalLibraryError> {
        let identity = identity.clone();
        self.request(move |store| store.flush(&identity))
    }
    pub fn diagnostics(
        &self,
        identity: &LibraryIdentity,
    ) -> Result<LibraryDiagnostics, LocalLibraryError> {
        let identity = identity.clone();
        self.request(move |store| store.diagnostics(&identity))
    }
    pub fn list_recovery(
        &self,
        identity: &LibraryIdentity,
    ) -> Result<Vec<RecoveryCopy>, LocalLibraryError> {
        self.require_binding(identity)?;
        list_at(&self.owner.path, identity)
    }
    pub fn last_backup_error(
        &self,
        identity: &LibraryIdentity,
    ) -> Result<Option<LocalLibraryError>, LocalLibraryError> {
        self.require_binding(identity)?;
        Ok(self
            .owner
            .backups
            .as_ref()
            .ok_or(LocalLibraryError::WriterClosed)?
            .last_error
            .lock()
            .map_err(|_| LocalLibraryError::Io)?
            .clone())
    }
    #[cfg(debug_assertions)]
    #[doc(hidden)]
    pub fn test_wait_for_backup(
        &self,
        identity: &LibraryIdentity,
    ) -> Result<(), LocalLibraryError> {
        self.require_binding(identity)?;
        self.owner
            .backups
            .as_ref()
            .ok_or(LocalLibraryError::WriterClosed)?
            .wait()
    }
    #[cfg(debug_assertions)]
    #[doc(hidden)]
    pub fn test_install_backup_hook(&self, hook: impl Fn(&str, &Path) + Send + Sync + 'static) {
        self.owner.backups.as_ref().unwrap().install_hook(hook);
    }
}
