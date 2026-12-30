//! Authenticated native storage boundary. Renderer inputs never choose filesystem paths.
use super::{
    registry::{Lease, Registry},
    wire, LocalLibraryError,
};
pub use super::{
    registry::{LibraryProfile, OpenedLibrary},
    wire::{decode_frame, encode_frame},
};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    collections::{BTreeMap, HashMap},
    fs,
    io::{Read, Seek, SeekFrom, Write},
    path::PathBuf,
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc, Mutex,
    },
};
use tauri_plugin_crystal_credentials::{LocalLibraryIdentity, LocalLibraryIdentityStore};
use uuid::Uuid;
const MAX_TRANSFER: usize = 512 * 1024 * 1024;
const MAX_LOAD_BYTES: usize = 1024 * 1024 * 1024;
enum TransferKind {
    Append {
        stream: String,
        operation: String,
    },
    PublishMigration {
        stream: String,
        operation: String,
        expected_sequence: String,
    },
    Checkpoint {
        stream: String,
        through: String,
    },
    Value {
        key: String,
        expected: Option<String>,
    },
}
struct Transfer {
    handle: String,
    kind: TransferKind,
    expected: usize,
    written: usize,
    file: fs::File,
    path: PathBuf,
}
impl Drop for Transfer {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.path);
    }
}
struct Load {
    handle: String,
    records: Vec<Vec<u8>>,
    next_record: usize,
    next_offset: usize,
    bytes: usize,
}
impl Load {
    fn part(
        &mut self,
        handle: &str,
        record: usize,
        offset: usize,
        grouped: bool,
    ) -> Result<Vec<u8>, LocalLibraryError> {
        if self.handle != handle || self.next_record != record || self.next_offset != offset {
            return Err(LocalLibraryError::FrameInvalid);
        }
        // Group only complete records. An oversized record still travels in
        // ordinary parts, even when the request asked for a group.
        if grouped && offset == 0 {
            let remaining = self
                .records
                .get(record..)
                .ok_or(LocalLibraryError::FrameInvalid)?;
            if let Some((count, frame)) = Self::group(remaining)? {
                self.next_record += count;
                return Ok(frame);
            }
        }
        let bytes = self
            .records
            .get(record)
            .ok_or(LocalLibraryError::FrameInvalid)?;
        let end = bytes.len().min(offset + wire::MAX_BODY);
        if offset >= end {
            return Err(LocalLibraryError::FrameInvalid);
        }
        let response = encode_frame(
            &json!({"kind":"part","totalLength":bytes.len().to_string()}),
            &bytes[offset..end],
        )?;
        if end == bytes.len() {
            self.next_record += 1;
            self.next_offset = 0;
        } else {
            self.next_offset = end;
        }
        Ok(response)
    }

    /// Keep a suffix of small edits in order, without merging Yjs updates.
    /// Bound both the length table (16 KiB frame header) and scratch copy.
    fn group(records: &[Vec<u8>]) -> Result<Option<(usize, Vec<u8>)>, LocalLibraryError> {
        const MAX_RECORDS: usize = 512;
        const MAX_BYTES: usize = 256 * 1024;
        let mut size = 0;
        let mut lengths = Vec::new();
        for bytes in records.iter().take(MAX_RECORDS) {
            if bytes.is_empty() || bytes.len() > MAX_BYTES - size {
                break;
            }
            size += bytes.len();
            lengths.push(bytes.len());
        }
        let count = lengths.len();
        if count < 2 {
            return Ok(None);
        }
        let mut body = Vec::with_capacity(size);
        for bytes in &records[..count] {
            body.extend_from_slice(bytes);
        }
        let frame = encode_frame(&json!({"kind":"group","lengths":lengths}), &body)?;
        Ok(Some((count, frame)))
    }
}
#[cfg(feature = "e2e-runtime")]
#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct RunHandle {
    handle_id: String,
    library_id: String,
    account_id: String,
    view: String,
    cleaned: bool,
}
pub struct LibraryCommandState {
    registry: Arc<Registry>,
    main_page: AtomicU64,
    backend: url::Url,
    transfers: Mutex<HashMap<String, Transfer>>,
    loads: Mutex<HashMap<String, Load>>,
    run_id: String,
    #[cfg(feature = "e2e-runtime")]
    run_handles: Mutex<HashMap<String, RunHandle>>,
}
impl LibraryCommandState {
    #[cfg(feature = "e2e-runtime")]
    pub fn test_configure(
        &self,
        view: &str,
        account: &str,
        library: &str,
        stream: &str,
        disk_full: bool,
        crash_point: Option<String>,
    ) -> Result<(), LocalLibraryError> {
        if self.registry.profile.test_run.is_none() {
            return Err(LocalLibraryError::InvalidIdentity);
        }
        if view != "main" {
            return Err(LocalLibraryError::HandleRetired);
        }
        super::types::validate_id(stream)?;
        if crash_point
            .as_deref()
            .is_some_and(|point| !matches!(point, "append-before-commit" | "append-after-commit"))
        {
            return Err(LocalLibraryError::FrameInvalid);
        }
        let opened = self.open(view, account, Some(library))?;
        let lease = self.registry.lease(view, &opened.handle_id)?;
        let configured = lease
            .writer
            .test_configure(Some(super::types::TestAppendFault {
                stream: stream.into(),
                disk_full,
                crash_point,
            }));
        self.close(view, &opened.handle_id)?;
        configured
    }
    #[cfg(feature = "e2e-runtime")]
    pub fn test_clear_faults(&self, view: &str) -> Result<(), LocalLibraryError> {
        if self.registry.profile.test_run.is_none() || view != "main" {
            return Err(LocalLibraryError::InvalidIdentity);
        }
        let writers = self
            .registry
            .leases
            .lock()
            .map_err(|_| LocalLibraryError::Io)?
            .values()
            .map(|lease| lease.writer.clone())
            .collect::<Vec<_>>();
        for writer in writers {
            writer.test_configure(None)?;
        }
        Ok(())
    }
    /// The page has drained its writers, but a card or a late reader may
    /// still hold a lease. Fence each writer without closing the reader or
    /// holding the registry lock across disk work.
    pub fn flush_open_writers(&self) -> Result<(), LocalLibraryError> {
        let writers = self
            .registry
            .leases
            .lock()
            .map_err(|_| LocalLibraryError::Io)?
            .values()
            .map(|lease| {
                (
                    lease.path.clone(),
                    (lease.writer.clone(), lease.identity.clone()),
                )
            })
            .collect::<BTreeMap<_, _>>();
        for (writer, identity) in writers.into_values() {
            writer.flush(&identity)?;
        }
        Ok(())
    }
    pub fn assert_closed(&self) -> Result<(), LocalLibraryError> {
        if !self
            .registry
            .leases
            .lock()
            .map_err(|_| LocalLibraryError::Io)?
            .is_empty()
        {
            return Err(LocalLibraryError::Io);
        }
        Ok(())
    }
    pub fn new(profile: LibraryProfile, backend: String) -> Result<Self, LocalLibraryError> {
        let backend = url::Url::parse(&backend).map_err(|_| LocalLibraryError::InvalidIdentity)?;
        let local = matches!(
            backend.host_str(),
            Some("localhost" | "127.0.0.1" | "[::1]" | "::1")
        );
        if (backend.scheme() != "https" && !(backend.scheme() == "http" && local))
            || !backend.username().is_empty()
            || backend.password().is_some()
            || backend.query().is_some()
            || backend.fragment().is_some()
        {
            return Err(LocalLibraryError::InvalidIdentity);
        }
        Ok(Self {
            registry: Arc::new(Registry::new(profile)),
            main_page: AtomicU64::new(0),
            backend,
            transfers: Mutex::new(HashMap::new()),
            loads: Mutex::new(HashMap::new()),
            run_id: Uuid::new_v4().to_string(),
            #[cfg(feature = "e2e-runtime")]
            run_handles: Mutex::new(HashMap::new()),
        })
    }
    pub fn with_identity_store(self, store: Arc<dyn LocalLibraryIdentityStore>) -> Self {
        self.registry.identity().expect("new identity store").store = Some(store);
        self
    }
    pub fn read_identity(
        &self,
        epoch: &str,
    ) -> Result<Option<LocalLibraryIdentity>, LocalLibraryError> {
        self.registry.read_identity(epoch)
    }
    pub fn remember_identity(
        &self,
        view: &str,
        handle: &str,
    ) -> Result<LocalLibraryIdentity, LocalLibraryError> {
        let storage = self.registry.identity()?;
        let store = storage
            .store
            .as_ref()
            .ok_or(LocalLibraryError::IdentityUnavailable)?;
        let lease = self.registry.lease(view, handle)?;
        self.registry.require_published(&lease)?;
        if self
            .registry
            .require_account(&lease.identity.account_id)?
            .local_library
            .is_some()
        {
            return Err(LocalLibraryError::UnverifiedAccount);
        }
        let identity = LocalLibraryIdentity {
            version: 1,
            account_id: lease.identity.account_id.clone(),
            library_id: lease.identity.library_id.clone(),
            verified_at: std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map_err(|_| LocalLibraryError::Io)?
                .as_millis()
                .try_into()
                .map_err(|_| LocalLibraryError::Io)?,
        };
        store
            .save(&identity)
            .map_err(|_| LocalLibraryError::IdentityUnavailable)?;
        Ok(identity)
    }
    pub fn forget_identity(&self) -> Result<(), LocalLibraryError> {
        self.registry.forget_identity()
    }
    pub async fn verify_account(
        &self,
        account: String,
        authorization: BTreeMap<String, String>,
        epoch: String,
    ) -> Result<(), LocalLibraryError> {
        let registry = self.registry.clone();
        let ticket =
            tauri::async_runtime::spawn_blocking(move || registry.identity()?.begin(&epoch))
                .await
                .map_err(|_| LocalLibraryError::Io)??;
        if authorization.len() != 1 {
            return Err(LocalLibraryError::UnverifiedAccount);
        }
        let (name, value) = authorization
            .iter()
            .next()
            .ok_or(LocalLibraryError::UnverifiedAccount)?;
        if !name.eq_ignore_ascii_case("authorization") || !crate::desktop_auth::valid_bearer(value)
        {
            return Err(LocalLibraryError::UnverifiedAccount);
        }
        #[cfg(feature = "dev-account")]
        if super::dev_account::vouches_for(&account, value) {
            let registry = self.registry.clone();
            return tauri::async_runtime::spawn_blocking(move || {
                registry.finish(ticket, &account, |_| Ok(()))
            })
            .await
            .map_err(|_| LocalLibraryError::Io)?;
        }
        self.verify_session(ticket, account, value).await
    }

    #[cfg(any(target_os = "windows", target_os = "linux"))]
    pub(crate) fn auth_backend(&self) -> &url::Url {
        &self.backend
    }

    async fn verify_session(
        &self,
        ticket: u64,
        account: String,
        value: &str,
    ) -> Result<(), LocalLibraryError> {
        let response = crate::desktop_auth::request(
            &self.backend,
            reqwest::Method::GET,
            "/auth/session",
            Some(value),
        )
        .map_err(|_| LocalLibraryError::UnverifiedAccount)?
        .send()
        .await
        .map_err(|_| LocalLibraryError::VerificationUnavailable)?;
        if response.status().is_server_error() || response.status().as_u16() == 429 {
            return Err(LocalLibraryError::VerificationUnavailable);
        }
        if !response.status().is_success() {
            return Err(LocalLibraryError::UnverifiedAccount);
        }
        let bytes = crate::desktop_auth::read_body(response)
            .await
            .map_err(|_| LocalLibraryError::UnverifiedAccount)?;
        #[derive(Deserialize)]
        #[serde(rename_all = "camelCase")]
        struct Principal {
            user_id: String,
            session_id: String,
        }
        #[derive(Deserialize)]
        #[serde(rename_all = "camelCase")]
        struct Session {
            principal: Principal,
            expires_at: u64,
        }
        let session: Session =
            serde_json::from_slice(&bytes).map_err(|_| LocalLibraryError::UnverifiedAccount)?;
        if session.principal.user_id != account
            || session.principal.session_id.is_empty()
            || session.expires_at == 0
        {
            return Err(LocalLibraryError::UnverifiedAccount);
        }
        let registry = self.registry.clone();
        tauri::async_runtime::spawn_blocking(move || registry.finish_session(ticket, &account))
            .await
            .map_err(|_| LocalLibraryError::Io)?
    }
    pub fn recovery_copies(
        &self,
        account: &str,
        library: &str,
    ) -> Result<Vec<super::RecoveryCopy>, LocalLibraryError> {
        self.registry.recovery_copies(account, library)
    }
    pub fn restore_recovery(
        &self,
        view: &str,
        account: &str,
        library: &str,
        copy: &str,
        attempt: &str,
    ) -> Result<OpenedLibrary, LocalLibraryError> {
        let mut storage = self.registry.identity()?;
        let binding = self.registry.require_account(account)?;
        if let Some(prior) = self
            .registry
            .lookup_restore(account, library, copy, attempt)?
        {
            if binding.local_library.as_deref() == Some(prior.as_str()) {
                return self.open(view, account, Some(&prior));
            }
        }
        let previous = if let Some(store) = &storage.store {
            store
                .load()
                .map_err(|_| LocalLibraryError::IdentityUnavailable)?
        } else {
            None
        };
        if binding.local_library.is_some()
            && !previous
                .as_ref()
                .is_some_and(|record| record.account_id == account && record.library_id == library)
        {
            return Err(LocalLibraryError::UnverifiedAccount);
        }
        let target = self
            .registry
            .restore_copy(account, library, copy, attempt)?;
        if let Some(store) = &storage.store {
            let verified_at = if binding.local_library.is_some() {
                previous
                    .ok_or(LocalLibraryError::UnverifiedAccount)?
                    .verified_at
            } else {
                std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .map_err(|_| LocalLibraryError::Io)?
                    .as_millis()
                    .try_into()
                    .map_err(|_| LocalLibraryError::Io)?
            };
            store
                .save(&LocalLibraryIdentity {
                    version: 1,
                    account_id: account.into(),
                    library_id: target.clone(),
                    verified_at,
                })
                .map_err(|_| LocalLibraryError::IdentityUnavailable)?;
        }
        self.registry.rebind_recovery(
            &mut storage,
            account,
            library,
            &target,
            binding.authority,
        )?;
        self.open(view, account, Some(&target))
    }
    pub fn open(
        &self,
        view: &str,
        account: &str,
        library: Option<&str>,
    ) -> Result<OpenedLibrary, LocalLibraryError> {
        let opened = self.registry.open(view, account, library)?;
        #[cfg(feature = "e2e-runtime")]
        if self.registry.profile.test_run.is_some() {
            self.run_handles
                .lock()
                .map_err(|_| LocalLibraryError::Io)?
                .insert(
                    opened.handle_id.clone(),
                    RunHandle {
                        handle_id: opened.handle_id.clone(),
                        library_id: opened.library_id.clone(),
                        account_id: opened.account_id.clone(),
                        view: view.into(),
                        cleaned: false,
                    },
                );
        }
        Ok(opened)
    }
    #[cfg(feature = "e2e-runtime")]
    pub fn test_environment(&self) -> Result<Value, LocalLibraryError> {
        let run = self
            .registry
            .profile
            .test_run
            .as_ref()
            .ok_or(LocalLibraryError::InvalidIdentity)?;
        Ok(
            json!({"runId":run,"storageKind":"test","handles":self.run_handles.lock().map_err(|_|LocalLibraryError::Io)?.values().cloned().collect::<Vec<_>>() }),
        )
    }
    #[cfg(feature = "e2e-runtime")]
    pub fn cleanup_test_run(&self, view: &str) -> Result<(), LocalLibraryError> {
        if view != "main" {
            return Err(LocalLibraryError::InvalidIdentity);
        }
        self.registry.cleanup_test_run()?;
        self.run_handles
            .lock()
            .map_err(|_| LocalLibraryError::Io)?
            .clear();
        Ok(())
    }
    #[cfg(feature = "e2e-runtime")]
    pub fn cleanup_test_handle(&self, view: &str, handle: &str) -> Result<(), LocalLibraryError> {
        if self.registry.profile.test_run.is_none() {
            return Err(LocalLibraryError::InvalidIdentity);
        }
        let record = self
            .run_handles
            .lock()
            .map_err(|_| LocalLibraryError::Io)?
            .get(handle)
            .cloned()
            .ok_or(LocalLibraryError::NotFound)?;
        if record.view != view {
            return Err(LocalLibraryError::HandleRetired);
        }
        if record.cleaned {
            return Ok(());
        }
        self.close(view, handle)?;
        self.registry
            .cleanup_created(&record.account_id, &record.library_id)?;
        if let Some(record) = self
            .run_handles
            .lock()
            .map_err(|_| LocalLibraryError::Io)?
            .get_mut(handle)
        {
            record.cleaned = true;
        }
        Ok(())
    }
    // A replacement page has the same Tauri label. Detach exactly the old
    // leases before reloading, then flush writers off the UI thread.
    pub fn retire_main_page(self: &Arc<Self>) -> impl FnOnce() + Send + 'static {
        let retired: Vec<_> = {
            let mut leases = self
                .registry
                .leases
                .lock()
                .unwrap_or_else(|e| e.into_inner());
            self.main_page.fetch_add(1, Ordering::AcqRel);
            leases
                .extract_if(|_, lease| lease.view == "main")
                .map(|(_, lease)| lease)
                .collect()
        };
        let state = self.clone();
        move || {
            for lease in retired {
                let _ = state.release_lease(lease);
            }
        }
    }

    fn finish_open(
        &self,
        view: &str,
        page: u64,
        opened: OpenedLibrary,
    ) -> Result<OpenedLibrary, LocalLibraryError> {
        if view == "main" && self.main_page.load(Ordering::Acquire) != page {
            self.close(view, &opened.handle_id)?;
            return Err(LocalLibraryError::HandleRetired);
        }
        Ok(opened)
    }

    pub fn close(&self, view: &str, handle: &str) -> Result<(), LocalLibraryError> {
        if let Some(lease) = self.registry.take_lease(view, handle)? {
            self.release_lease(lease)?;
        }
        Ok(())
    }
    fn release_lease(&self, lease: Lease) -> Result<(), LocalLibraryError> {
        let transfers: Vec<_> = self
            .transfers
            .lock()
            .map_err(|_| LocalLibraryError::Io)?
            .extract_if(|_, value| value.handle == lease.handle)
            .collect();
        drop(transfers);
        self.loads
            .lock()
            .map_err(|_| LocalLibraryError::Io)?
            .retain(|_, value| value.handle != lease.handle);
        lease.writer.flush(&lease.identity)
    }
    // Check under the destination lock. A load or transfer that started
    // before close must not publish a new resource after cleanup.
    fn require_handle(&self, handle: &str) -> Result<(), LocalLibraryError> {
        if self
            .registry
            .leases
            .lock()
            .map_err(|_| LocalLibraryError::Io)?
            .contains_key(handle)
        {
            Ok(())
        } else {
            Err(LocalLibraryError::HandleRetired)
        }
    }
    pub fn path_for_reveal(&self, view: &str, handle: &str) -> Result<PathBuf, LocalLibraryError> {
        Ok(self.registry.lease(view, handle)?.path)
    }
    fn start_transfer(
        &self,
        lease: &Lease,
        header: &Value,
        kind: TransferKind,
    ) -> Result<Vec<u8>, LocalLibraryError> {
        let expected = wire::number(header, "totalLength", MAX_TRANSFER)?;
        if expected == 0 {
            return Err(LocalLibraryError::FrameInvalid);
        }
        let transfers = lease
            .path
            .parent()
            .ok_or(LocalLibraryError::InvalidIdentity)?
            .join("pending-transfers");
        super::filesystem::reject_link(&transfers)?;
        let directory = transfers.join(&self.run_id);
        super::filesystem::reject_link(&directory)?;
        fs::create_dir_all(&directory)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&directory, fs::Permissions::from_mode(0o700))?;
        }
        let id = Uuid::new_v4().to_string();
        let path = directory.join(format!("{id}.pending"));
        let mut options = fs::OpenOptions::new();
        options.read(true).write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let file = options.open(&path)?;
        let transfer = Transfer {
            handle: lease.handle.clone(),
            kind,
            expected,
            written: 0,
            file,
            path,
        };
        let mut transfers = self.transfers.lock().map_err(|_| LocalLibraryError::Io)?;
        self.require_handle(&lease.handle)?;
        if transfers.len() >= 4 {
            return Err(LocalLibraryError::ResourceLimit);
        }
        transfers.insert(id.clone(), transfer);
        encode_frame(&json!({"kind":"transfer","transferId":id}), &[])
    }
    fn hold_load(&self, handle: &str, records: Vec<Vec<u8>>) -> Result<String, LocalLibraryError> {
        let bytes = records
            .iter()
            .try_fold(0usize, |size, bytes| size.checked_add(bytes.len()))
            .ok_or(LocalLibraryError::ResourceLimit)?;
        let id = Uuid::new_v4().to_string();
        let mut loads = self.loads.lock().map_err(|_| LocalLibraryError::Io)?;
        self.require_handle(handle)?;
        let existing: usize = loads.values().map(|value| value.bytes).sum();
        if loads.len() >= 4
            || bytes > MAX_LOAD_BYTES
            || existing.saturating_add(bytes) > MAX_LOAD_BYTES
        {
            return Err(LocalLibraryError::ResourceLimit);
        }
        loads.insert(
            id.clone(),
            Load {
                handle: handle.into(),
                records,
                next_record: 0,
                next_offset: 0,
                bytes,
            },
        );
        Ok(id)
    }
    pub fn execute(
        &self,
        view: &str,
        header: Value,
        body: Vec<u8>,
    ) -> Result<Vec<u8>, LocalLibraryError> {
        let object = header.as_object().ok_or(LocalLibraryError::FrameInvalid)?;
        const KEYS: &[&str] = &[
            "sourceId",
            "revision",
            "handleId",
            "operation",
            "streamId",
            "operationId",
            "throughSequence",
            "expectedSequence",
            "totalLength",
            "transferId",
            "offset",
            "loadId",
            "recordIndex",
            "key",
            "expectedVersion",
            "delete",
            "attemptId",
            "reservation",
            "state",
        ];
        if object.keys().any(|key| !KEYS.contains(&key.as_str())) {
            return Err(LocalLibraryError::FrameInvalid);
        }
        let handle = wire::text(&header, "handleId", 128)?;
        let operation = wire::text(&header, "operation", 32)?;
        let lease = self.registry.lease(view, handle)?;
        if !matches!(
            operation,
            "append" | "publish_migration" | "append_part" | "values_cas" | "values_get_start"
        ) && !body.is_empty()
        {
            return Err(LocalLibraryError::FrameInvalid);
        }
        match operation {
            "values_cas" => {
                let expected = if header.get("expectedVersion").is_some_and(Value::is_null) {
                    None
                } else {
                    Some(wire::text(&header, "expectedVersion", 20)?)
                };
                let delete = header
                    .get("delete")
                    .and_then(Value::as_bool)
                    .ok_or(LocalLibraryError::FrameInvalid)?;
                if delete && !body.is_empty() {
                    return Err(LocalLibraryError::FrameInvalid);
                }
                let result = lease.writer.compare_exchange_value(
                    &lease.identity,
                    wire::text(&header, "key", 1024)?,
                    expected,
                    if delete { None } else { Some(body) },
                )?;
                encode_frame(&json!({"kind":"values","result":result}), &[])
            }
            "values_get_start" => {
                let keys: Vec<String> =
                    serde_json::from_slice(&body).map_err(|_| LocalLibraryError::FrameInvalid)?;
                let values = lease.writer.get_values(&lease.identity, &keys)?;
                let versions: Vec<_> = values.iter().map(|value| value.version.clone()).collect();
                let mut records: Vec<_> =
                    values.into_iter().filter_map(|value| value.value).collect();
                // Small snapshots retain the original one-header fast path. Larger
                // metadata is a record in the same owned, immutable snapshot.
                if keys.len() <= 256 {
                    let id = self.hold_load(handle, records)?;
                    encode_frame(
                        &json!({"kind":"values","loadId":id,"versions":versions}),
                        &[],
                    )
                } else {
                    records.insert(
                        0,
                        serde_json::to_vec(&versions)
                            .map_err(|_| LocalLibraryError::FrameInvalid)?,
                    );
                    let count = records.len();
                    let id = self.hold_load(handle, records)?;
                    encode_frame(
                        &json!({"kind":"values","loadId":id,"recordCount":count.to_string()}),
                        &[],
                    )
                }
            }
            "reserve_workspace" => {
                let reservation = lease.writer.reserve_workspace(
                    &lease.identity,
                    wire::text(&header, "streamId", 128)?,
                    wire::text(&header, "attemptId", 256)?,
                )?;
                encode_frame(
                    &json!({"kind":"reservation","reservation":reservation}),
                    &[],
                )
            }
            "reservation_state"
            | "reservation_mark"
            | "reservation_release"
            | "reservation_restart" => {
                let reservation: super::WorkspaceReservation = serde_json::from_value(
                    header
                        .get("reservation")
                        .cloned()
                        .ok_or(LocalLibraryError::FrameInvalid)?,
                )
                .map_err(|_| LocalLibraryError::FrameInvalid)?;
                match operation {
                    "reservation_state" => {
                        let state = lease
                            .writer
                            .reservation_state(&lease.identity, &reservation)?;
                        encode_frame(&json!({"kind":"reservation","state":state}), &[])
                    }
                    "reservation_restart" => {
                        lease
                            .writer
                            .restart_reservation(&lease.identity, &reservation)?;
                        encode_frame(&json!({"kind":"ok"}), &[])
                    }
                    "reservation_mark" => {
                        lease.writer.set_reservation_state(
                            &lease.identity,
                            &reservation,
                            wire::text(&header, "state", 16)?,
                        )?;
                        encode_frame(&json!({"kind":"ok"}), &[])
                    }
                    _ => {
                        lease
                            .writer
                            .release_reservation(&lease.identity, &reservation)?;
                        encode_frame(&json!({"kind":"ok"}), &[])
                    }
                }
            }
            "append" => {
                let receipt = lease.writer.append(
                    &lease.identity,
                    wire::text(&header, "streamId", 128)?,
                    wire::text(&header, "operationId", 256)?,
                    body,
                )?;
                encode_frame(&json!({"kind":"receipt","receipt":receipt}), &[])
            }
            "publish_migration" => {
                let receipt = lease.writer.publish_migration(
                    &lease.identity,
                    wire::text(&header, "streamId", 128)?,
                    wire::text(&header, "operationId", 256)?,
                    wire::text(&header, "expectedSequence", 20)?,
                    body,
                )?;
                encode_frame(&json!({"kind":"receipt","receipt":receipt}), &[])
            }
            "publish_migration_start" => {
                let stream = wire::text(&header, "streamId", 128)?.to_owned();
                super::types::validate_id(&stream)?;
                let operation = wire::text(&header, "operationId", 256)?.to_owned();
                super::types::validate_operation_id(&operation)?;
                let expected_sequence = wire::text(&header, "expectedSequence", 20)?.to_owned();
                self.start_transfer(
                    &lease,
                    &header,
                    TransferKind::PublishMigration {
                        stream,
                        operation,
                        expected_sequence,
                    },
                )
            }
            "append_start" | "checkpoint_start" => {
                let stream = wire::text(&header, "streamId", 128)?.to_owned();
                super::types::validate_id(&stream)?;
                let kind = if operation == "checkpoint_start" {
                    TransferKind::Checkpoint {
                        stream,
                        through: wire::text(&header, "throughSequence", 20)?.to_owned(),
                    }
                } else {
                    TransferKind::Append {
                        stream,
                        operation: wire::text(&header, "operationId", 256)?.to_owned(),
                    }
                };
                self.start_transfer(&lease, &header, kind)
            }
            "values_cas_start" => {
                let key = wire::text(&header, "key", 1024)?.to_owned();
                super::auxiliary::validate_key(&key)?;
                let expected = if header.get("expectedVersion").is_some_and(Value::is_null) {
                    None
                } else {
                    Some(wire::text(&header, "expectedVersion", 20)?.to_owned())
                };
                self.start_transfer(&lease, &header, TransferKind::Value { key, expected })
            }
            "append_part" | "append_commit" | "append_abort" => {
                let id = wire::text(&header, "transferId", 128)?;
                let mut transfer = {
                    self.transfers
                        .lock()
                        .map_err(|_| LocalLibraryError::Io)?
                        .remove(id)
                };
                if operation == "append_abort" {
                    if transfer
                        .as_ref()
                        .is_some_and(|value| value.handle != handle)
                    {
                        if let Some(value) = transfer.take() {
                            self.transfers
                                .lock()
                                .map_err(|_| LocalLibraryError::Io)?
                                .insert(id.into(), value);
                        }
                        return Err(LocalLibraryError::HandleRetired);
                    }
                    return encode_frame(&json!({"kind":"ok"}), &[]);
                }
                let mut transfer = transfer.ok_or(LocalLibraryError::NotFound)?;
                if transfer.handle != handle {
                    self.transfers
                        .lock()
                        .map_err(|_| LocalLibraryError::Io)?
                        .insert(id.into(), transfer);
                    return Err(LocalLibraryError::HandleRetired);
                }
                if operation == "append_part" {
                    let offset = wire::number(&header, "offset", MAX_TRANSFER)?;
                    if offset != transfer.written
                        || body.is_empty()
                        || offset + body.len() > transfer.expected
                    {
                        return Err(LocalLibraryError::FrameInvalid);
                    }
                    transfer.file.write_all(&body)?;
                    transfer.written += body.len();
                    self.registry.lease(view, handle)?;
                    self.transfers
                        .lock()
                        .map_err(|_| LocalLibraryError::Io)?
                        .insert(id.into(), transfer);
                    encode_frame(&json!({"kind":"ok"}), &[])
                } else {
                    if transfer.written != transfer.expected {
                        return Err(LocalLibraryError::FrameInvalid);
                    }
                    transfer.file.seek(SeekFrom::Start(0))?;
                    let mut bytes = Vec::with_capacity(transfer.expected);
                    transfer.file.read_to_end(&mut bytes)?;
                    if bytes.len() != transfer.expected {
                        return Err(LocalLibraryError::FrameInvalid);
                    }
                    match &transfer.kind {
                        TransferKind::Checkpoint { stream, through } => {
                            lease
                                .writer
                                .checkpoint(&lease.identity, stream, through, bytes)?;
                            encode_frame(&json!({"kind":"ok"}), &[])
                        }
                        TransferKind::Append { stream, operation } => {
                            let receipt =
                                lease
                                    .writer
                                    .append(&lease.identity, stream, operation, bytes)?;
                            encode_frame(&json!({"kind":"receipt","receipt":receipt}), &[])
                        }
                        TransferKind::PublishMigration {
                            stream,
                            operation,
                            expected_sequence,
                        } => {
                            let receipt = lease.writer.publish_migration(
                                &lease.identity,
                                stream,
                                operation,
                                expected_sequence,
                                bytes,
                            )?;
                            encode_frame(&json!({"kind":"receipt","receipt":receipt}), &[])
                        }
                        TransferKind::Value { key, expected } => {
                            let result = lease.writer.compare_exchange_value(
                                &lease.identity,
                                key,
                                expected.as_deref(),
                                Some(bytes),
                            )?;
                            encode_frame(&json!({"kind":"values","result":result}), &[])
                        }
                    }
                }
            }
            "resolve_receipt" => encode_frame(
                &json!({"kind":"receipt","receipt":lease.writer.resolve_receipt(&lease.identity,wire::text(&header,"operationId",256)?)?}),
                &[],
            ),
            "document_admission" => {
                let bytes = lease
                    .writer
                    .admit_document(&lease.identity, wire::text(&header, "streamId", 128)?)?;
                encode_frame(&json!({"kind":"ok","documentBytes":bytes.to_string()}), &[])
            }
            "journal_size" => {
                let size = lease
                    .writer
                    .journal_size(&lease.identity, wire::text(&header, "streamId", 128)?)?;
                encode_frame(
                    &json!({
                        "kind":"ok",
                        "checkpointBytes":size.checkpoint_bytes.to_string(),
                        "updateCount":size.update_count.to_string(),
                        "updateBytes":size.update_bytes.to_string(),
                        "largestUpdateBytes":size.largest_update_bytes.to_string(),
                    }),
                    &[],
                )
            }
            "flush" => {
                lease.writer.flush(&lease.identity)?;
                encode_frame(&json!({"kind":"ok"}), &[])
            }
            "reserve_document" => {
                lease
                    .writer
                    .reserve_document(&lease.identity, wire::text(&header, "streamId", 128)?)?;
                encode_frame(&json!({"kind":"ok"}), &[])
            }
            "load_start" => {
                let loaded = lease
                    .writer
                    .load(&lease.identity, wire::text(&header, "streamId", 128)?)?;
                let count = loaded.updates.len();
                let has_checkpoint = loaded.checkpoint.is_some();
                let mut records = Vec::new();
                if let Some(checkpoint) = loaded.checkpoint {
                    records.push(checkpoint);
                }
                records.extend(loaded.updates);
                let id = self.hold_load(handle, records)?;
                encode_frame(
                    &json!({"kind":"load","loadId":id,"sequence":loaded.sequence,"updateCount":count.to_string(),"hasCheckpoint":has_checkpoint}),
                    &[],
                )
            }
            "load_part" | "load_group" => {
                let id = wire::text(&header, "loadId", 128)?;
                let record = wire::number(&header, "recordIndex", 1_000_000)?;
                let offset = wire::number(&header, "offset", MAX_LOAD_BYTES)?;
                let mut loads = self.loads.lock().map_err(|_| LocalLibraryError::Io)?;
                let load = loads.get_mut(id).ok_or(LocalLibraryError::NotFound)?;
                load.part(handle, record, offset, operation == "load_group")
            }
            "load_end" => {
                let id = wire::text(&header, "loadId", 128)?;
                let mut loads = self.loads.lock().map_err(|_| LocalLibraryError::Io)?;
                if loads.get(id).is_some_and(|value| value.handle != handle) {
                    return Err(LocalLibraryError::HandleRetired);
                }
                loads.remove(id);
                encode_frame(&json!({"kind":"ok"}), &[])
            }
            _ => Err(LocalLibraryError::FrameInvalid),
        }
    }
    #[cfg(debug_assertions)]
    pub fn test_verify(&self, account: &str, epoch: &str) -> Result<(), LocalLibraryError> {
        let ticket = self.registry.identity()?.begin(epoch)?;
        self.registry.finish(ticket, account, |_| Ok(()))
    }
    #[cfg(debug_assertions)]
    pub fn test_begin_verification(&self, epoch: &str) -> Result<u64, LocalLibraryError> {
        self.registry.identity()?.begin(epoch)
    }
    #[cfg(debug_assertions)]
    pub fn test_finish_verification(
        &self,
        ticket: u64,
        account: &str,
    ) -> Result<(), LocalLibraryError> {
        self.registry.finish(ticket, account, |_| Ok(()))
    }
    #[cfg(debug_assertions)]
    pub fn test_reserve(&self, handle: &str, stream: &str) -> Result<(), LocalLibraryError> {
        let lease = self.registry.lease("main", handle)?;
        lease.writer.reserve_document(&lease.identity, stream)
    }
}
fn reveal_item(path: PathBuf) -> Result<(), LocalLibraryError> {
    #[cfg(target_os = "macos")]
    {
        let status = std::process::Command::new("/usr/bin/open")
            .arg("-R")
            .arg(path)
            .status()?;
        if !status.success() {
            return Err(LocalLibraryError::Io);
        }
        Ok(())
    }
    #[cfg(not(target_os = "macos"))]
    tauri_plugin_opener::reveal_item_in_dir(path).map_err(|_| LocalLibraryError::Io)
}

#[tauri::command]
pub async fn local_library_recovery_copies(
    state: tauri::State<'_, Arc<LibraryCommandState>>,
    account_id: String,
    library_id: String,
) -> Result<Vec<super::RecoveryCopy>, LocalLibraryError> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || state.recovery_copies(&account_id, &library_id))
        .await
        .map_err(|_| LocalLibraryError::Io)?
}
#[tauri::command]
pub async fn local_library_restore_copy(
    webview: tauri::Webview,
    state: tauri::State<'_, Arc<LibraryCommandState>>,
    account_id: String,
    library_id: String,
    copy_id: String,
    attempt_id: String,
) -> Result<OpenedLibrary, LocalLibraryError> {
    let state = state.inner().clone();
    let view = webview.label().to_owned();
    let page = state.main_page.load(Ordering::Acquire);
    tauri::async_runtime::spawn_blocking(move || {
        let opened =
            state.restore_recovery(&view, &account_id, &library_id, &copy_id, &attempt_id)?;
        state.finish_open(&view, page, opened)
    })
    .await
    .map_err(|_| LocalLibraryError::Io)?
}
#[tauri::command]
pub async fn local_library_recovery_reveal(
    state: tauri::State<'_, Arc<LibraryCommandState>>,
    account_id: String,
    library_id: String,
) -> Result<(), LocalLibraryError> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let path = state.registry.recovery_path(&account_id, &library_id)?;
        reveal_item(path)
    })
    .await
    .map_err(|_| LocalLibraryError::Io)?
}
#[tauri::command]
pub async fn local_library_read_identity(
    state: tauri::State<'_, Arc<LibraryCommandState>>,
    epoch: String,
) -> Result<Option<LocalLibraryIdentity>, LocalLibraryError> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || state.read_identity(&epoch))
        .await
        .map_err(|_| LocalLibraryError::Io)?
}
#[tauri::command]
pub async fn local_library_remember_identity(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, Arc<LibraryCommandState>>,
    handle_id: String,
) -> Result<LocalLibraryIdentity, LocalLibraryError> {
    let state = state.inner().clone();
    let view = window.label().to_owned();
    tauri::async_runtime::spawn_blocking(move || state.remember_identity(&view, &handle_id))
        .await
        .map_err(|_| LocalLibraryError::Io)?
}
#[tauri::command]
pub async fn local_library_forget_identity(
    state: tauri::State<'_, Arc<LibraryCommandState>>,
) -> Result<(), LocalLibraryError> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || state.forget_identity())
        .await
        .map_err(|_| LocalLibraryError::Io)?
}
#[tauri::command]
pub async fn local_library_verify_account(
    state: tauri::State<'_, Arc<LibraryCommandState>>,
    account_id: String,
    authorization: BTreeMap<String, String>,
    epoch: String,
) -> Result<(), LocalLibraryError> {
    state.verify_account(account_id, authorization, epoch).await
}
#[tauri::command]
pub async fn local_library_open(
    state: tauri::State<'_, Arc<LibraryCommandState>>,
    webview: tauri::Webview,
    account_id: String,
    library_id: Option<String>,
) -> Result<OpenedLibrary, LocalLibraryError> {
    let state = state.inner().clone();
    let view = webview.label().to_owned();
    let page = state.main_page.load(Ordering::Acquire);
    tauri::async_runtime::spawn_blocking(move || {
        let opened = state.open(&view, &account_id, library_id.as_deref())?;
        state.finish_open(&view, page, opened)
    })
    .await
    .map_err(|_| LocalLibraryError::WriterClosed)?
}
#[tauri::command]
pub async fn local_library_close(
    state: tauri::State<'_, Arc<LibraryCommandState>>,
    webview: tauri::Webview,
    handle_id: String,
) -> Result<(), LocalLibraryError> {
    let state = state.inner().clone();
    let view = webview.label().to_owned();
    tauri::async_runtime::spawn_blocking(move || state.close(&view, &handle_id))
        .await
        .map_err(|_| LocalLibraryError::WriterClosed)?
}
#[tauri::command]
pub async fn local_library_io(
    state: tauri::State<'_, Arc<LibraryCommandState>>,
    webview: tauri::Webview,
    request: tauri::ipc::Request<'_>,
) -> Result<tauri::ipc::Response, LocalLibraryError> {
    let raw = match request.body() {
        tauri::ipc::InvokeBody::Raw(bytes) => bytes,
        _ => return Err(LocalLibraryError::FrameInvalid),
    };
    let (header, body) = decode_frame(raw)?;
    let state = state.inner().clone();
    let view = webview.label().to_owned();
    let response = tauri::async_runtime::spawn_blocking(move || state.execute(&view, header, body))
        .await
        .map_err(|_| LocalLibraryError::WriterClosed)??;
    Ok(tauri::ipc::Response::new(response))
}
#[tauri::command]
pub async fn local_library_reveal(
    state: tauri::State<'_, Arc<LibraryCommandState>>,
    webview: tauri::Webview,
    handle_id: String,
) -> Result<(), LocalLibraryError> {
    let state = state.inner().clone();
    let view = webview.label().to_owned();
    tauri::async_runtime::spawn_blocking(move || {
        let path = state.path_for_reveal(&view, &handle_id)?;
        reveal_item(path)
    })
    .await
    .map_err(|_| LocalLibraryError::WriterClosed)?
}

#[cfg(feature = "e2e-runtime")]
#[tauri::command]
pub fn local_library_test_environment(
    state: tauri::State<'_, Arc<LibraryCommandState>>,
) -> Result<Value, LocalLibraryError> {
    state.test_environment()
}
#[cfg(feature = "e2e-runtime")]
#[tauri::command]
pub async fn local_library_test_cleanup(
    state: tauri::State<'_, Arc<LibraryCommandState>>,
    webview: tauri::Webview,
    handle_id: String,
) -> Result<(), LocalLibraryError> {
    let state = state.inner().clone();
    let view = webview.label().to_owned();
    tauri::async_runtime::spawn_blocking(move || state.cleanup_test_handle(&view, &handle_id))
        .await
        .map_err(|_| LocalLibraryError::WriterClosed)?
}

#[cfg(feature = "e2e-runtime")]
#[tauri::command]
pub async fn local_library_test_configure(
    webview: tauri::Webview,
    state: tauri::State<'_, Arc<LibraryCommandState>>,
    account_id: String,
    library_id: String,
    stream_id: String,
    disk_full: bool,
    crash_point: Option<String>,
) -> Result<(), LocalLibraryError> {
    let state = state.inner().clone();
    let view = webview.label().to_owned();
    tauri::async_runtime::spawn_blocking(move || {
        state.test_configure(
            &view,
            &account_id,
            &library_id,
            &stream_id,
            disk_full,
            crash_point,
        )
    })
    .await
    .map_err(|_| LocalLibraryError::WriterClosed)?
}
#[cfg(feature = "e2e-runtime")]
#[tauri::command]
pub async fn local_library_test_clear_faults(
    webview: tauri::Webview,
    state: tauri::State<'_, Arc<LibraryCommandState>>,
) -> Result<(), LocalLibraryError> {
    let state = state.inner().clone();
    let view = webview.label().to_owned();
    tauri::async_runtime::spawn_blocking(move || state.test_clear_faults(&view))
        .await
        .map_err(|_| LocalLibraryError::WriterClosed)?
}
#[cfg(feature = "e2e-runtime")]
#[tauri::command]
pub fn local_library_test_crash_now(
    webview: tauri::Webview,
    state: tauri::State<'_, Arc<LibraryCommandState>>,
) -> Result<(), LocalLibraryError> {
    if webview.label() != "main" || state.registry.profile.test_run.is_none() {
        return Err(LocalLibraryError::InvalidIdentity);
    }
    std::process::abort();
}

#[cfg(feature = "e2e-runtime")]
#[tauri::command]
pub async fn local_library_test_cleanup_run(
    webview: tauri::Webview,
    state: tauri::State<'_, Arc<LibraryCommandState>>,
) -> Result<(), LocalLibraryError> {
    let state = state.inner().clone();
    let view = webview.label().to_owned();
    tauri::async_runtime::spawn_blocking(move || state.cleanup_test_run(&view))
        .await
        .map_err(|_| LocalLibraryError::WriterClosed)?
}

#[cfg(test)]
mod load_tests {
    use super::*;

    fn load(records: Vec<Vec<u8>>) -> Load {
        Load {
            handle: "reader".into(),
            bytes: records.iter().map(Vec::len).sum(),
            records,
            next_record: 0,
            next_offset: 0,
        }
    }

    #[test]
    fn only_the_owner_can_read_groups_and_parts_in_order() {
        let mut stream = load(vec![vec![0], vec![1, 2], vec![3]]);
        assert!(stream.part("other", 0, 0, true).is_err());
        assert!(stream.part("reader", 1, 0, true).is_err());
        assert!(stream.part("reader", 0, 1, true).is_err());
        let ordinary = stream.part("reader", 0, 0, false).unwrap();
        let (header, bytes) = decode_frame(&ordinary).unwrap();
        assert_eq!(header, json!({"kind":"part","totalLength":"1"}));
        assert_eq!(bytes, [0]);
        let group = stream.part("reader", 1, 0, true).unwrap();
        let (header, bytes) = decode_frame(&group).unwrap();
        assert_eq!(header, json!({"kind":"group","lengths":[2,1]}));
        assert_eq!(bytes, [1, 2, 3]);
        assert_eq!(stream.next_record, 3);
        assert!(stream.part("reader", 1, 0, true).is_err());
        assert!(stream.part("reader", 3, 0, true).is_err());
    }

    #[test]
    fn a_partial_checkpoint_is_never_joined_to_its_suffix() {
        let mut records = vec![vec![9; wire::MAX_BODY + 1]];
        records.extend(vec![vec![7; 30]; 257]);
        let mut stream = load(records);
        let first = stream.part("reader", 0, 0, true).unwrap();
        assert_eq!(decode_frame(&first).unwrap().1.len(), wire::MAX_BODY);
        assert!(stream.part("reader", 1, 0, true).is_err());
        let tail = stream.part("reader", 0, wire::MAX_BODY, true).unwrap();
        assert_eq!(decode_frame(&tail).unwrap().1, [9]);
        let suffix = stream.part("reader", 1, 0, true).unwrap();
        let (header, bytes) = decode_frame(&suffix).unwrap();
        assert_eq!(header["lengths"].as_array().unwrap().len(), 257);
        assert_eq!(bytes, vec![7; 257 * 30]);
        assert_eq!(stream.next_record, 258);
    }

    #[test]
    fn groups_stop_at_both_limits() {
        let mut stream = load(vec![vec![3]; 513]);
        stream.part("reader", 0, 0, true).unwrap();
        assert_eq!(stream.next_record, 512);
        let last = stream.part("reader", 512, 0, true).unwrap();
        assert_eq!(decode_frame(&last).unwrap().0["kind"], "part");
        let mut stream = load(vec![vec![0; 128 * 1024]; 3]);
        stream.part("reader", 0, 0, true).unwrap();
        assert_eq!(stream.next_record, 2);
    }
}
