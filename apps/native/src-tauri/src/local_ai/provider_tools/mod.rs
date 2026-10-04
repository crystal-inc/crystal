mod admission;
mod catalog;
mod download;
mod retention;
mod storage;
pub(crate) mod update;

use catalog::Artifact;
pub use catalog::Provider;
use serde::Serialize;
use std::{
    collections::{HashMap, HashSet},
    fs,
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Arc, Mutex,
    },
};
use storage::{private_directory, require_space, Staging};
use tauri::{ipc::Channel, State};

#[derive(Clone, Debug, Serialize)]
#[serde(tag = "phase", rename_all = "camelCase")]
pub enum Progress {
    Downloading {
        #[serde(rename = "receivedBytes")]
        received_bytes: u64,
        #[serde(rename = "totalBytes")]
        total_bytes: u64,
    },
    Verifying,
    Ready,
}
type Listener = Arc<dyn Fn(Progress) + Send + Sync>;

/// One application-profile owner. The async gate deduplicates installation;
/// listeners belong to pending requests, and are removed even on cancellation.
struct Installation {
    data: PathBuf,
    cache: PathBuf,
    artifact: Artifact,
    gate: tokio::sync::Mutex<Option<Result<PathBuf, String>>>,
    completed: AtomicU64,
    pending_updates: AtomicU64,
    progress: Mutex<Option<Progress>>,
    listeners: Mutex<HashMap<u64, Listener>>,
    next_listener: AtomicU64,
    stopped: Arc<AtomicBool>,
    admission: Arc<admission::Admission>,
    active: Mutex<Option<Arc<download::Stop>>>,
    capacity: Option<Arc<AtomicU64>>,
    verify_signer: bool,
}
struct Subscription<'a> {
    owner: &'a Installation,
    id: u64,
}
impl Drop for Subscription<'_> {
    fn drop(&mut self) {
        self.owner.listeners.lock().unwrap().remove(&self.id);
    }
}

impl Installation {
    fn new(data: PathBuf, cache: PathBuf, artifact: Artifact) -> Self {
        Self {
            data,
            cache,
            artifact,
            gate: tokio::sync::Mutex::new(None),
            completed: AtomicU64::new(0),
            pending_updates: AtomicU64::new(0),
            progress: Mutex::new(None),
            listeners: Mutex::new(HashMap::new()),
            next_listener: AtomicU64::new(1),
            stopped: Arc::new(AtomicBool::new(false)),
            admission: Arc::new(admission::Admission::default()),
            active: Mutex::new(None),
            capacity: None,
            verify_signer: true,
        }
    }
    fn capacity(&self) -> Option<u64> {
        self.capacity
            .as_ref()
            .map(|bytes| bytes.load(Ordering::Acquire))
    }
    fn installation(&self) -> PathBuf {
        storage::installation_directory(&self.data, &self.artifact)
    }
    /// Stable absolute path is injected even before installation, preventing
    /// provider discovery from falling back to a user's global executable.
    pub fn executable(&self) -> PathBuf {
        self.installation().join(&self.artifact.executable_name)
    }
    pub fn shutdown(&self) {
        self.stopped.store(true, Ordering::Release);
        if let Some(stop) = self.active.lock().unwrap().as_ref() {
            stop.stop();
        }
    }
    fn publish(&self, progress: Progress) {
        *self.progress.lock().unwrap() = Some(progress.clone());
        let listeners: Vec<_> = self.listeners.lock().unwrap().values().cloned().collect();
        for listener in listeners {
            listener(progress.clone());
        }
    }
    pub async fn prepare(&self, listener: Listener) -> Result<PathBuf, String> {
        self.prepare_request(listener, false).await
    }
    async fn prepare_request(
        &self,
        listener: Listener,
        background: bool,
    ) -> Result<PathBuf, String> {
        let generation = self.completed.load(Ordering::Acquire);
        let id = self.next_listener.fetch_add(1, Ordering::Relaxed);
        self.listeners.lock().unwrap().insert(id, listener.clone());
        let _subscription = Subscription { owner: self, id };
        if let Some(progress) = self.progress.lock().unwrap().clone() {
            if !matches!(progress, Progress::Ready) {
                listener(progress);
            }
        }
        let mut installation = self.gate.lock().await;
        if self.completed.load(Ordering::Acquire) != generation {
            let result = installation.clone().ok_or("PROVIDER_INSTALLATION_FAILED")?;
            if result.is_ok() {
                listener(Progress::Ready);
            }
            if result
                .as_ref()
                .err()
                .is_none_or(|error| error != "PROVIDER_DOWNLOAD_INTERRUPTED")
                || background
                || self.stopped.load(Ordering::Acquire)
            {
                return result;
            }
            // A selected request joining an interrupted speculative attempt
            // owns the retry; merely navigating away never interrupts a tool.
        }
        let result = self.install(id, background).await;
        *installation = Some(result.clone());
        self.completed.fetch_add(1, Ordering::Release);
        result
    }
    fn partial_directory(&self) -> PathBuf {
        storage::partial_directory(&self.cache, &self.artifact)
    }
    fn partial_path(&self) -> PathBuf {
        self.partial_directory().join("artifact")
    }
    async fn install(&self, id: u64, background: bool) -> Result<PathBuf, String> {
        let stop = Arc::new(download::Stop::new());
        *self.active.lock().unwrap() = Some(stop.clone());
        if self.stopped.load(Ordering::Acquire) {
            return Err("PROVIDER_DOWNLOAD_INTERRUPTED".into());
        }
        if self.executable().exists() {
            storage::validate_owned_ancestors(&self.executable())?;
            self.publish(Progress::Verifying);
            let executable = self.executable();
            let artifact = self.artifact.clone();
            let verify_signer = self.verify_signer;
            tauri::async_runtime::spawn_blocking(move || {
                storage::validate(&executable, &artifact, verify_signer)
            })
            .await
            .map_err(|_| "PROVIDER_VERIFICATION_FAILED")??;
            self.publish(Progress::Ready);
            return Ok(self.executable());
        }
        let parent = self
            .installation()
            .parent()
            .ok_or("PROVIDER_UNSAFE_STORAGE")?
            .to_path_buf();
        private_directory(&self.data)?;
        private_directory(&self.data.join(self.artifact.provider.id()))?;
        private_directory(&parent)?;
        private_directory(&self.cache)?;
        let reservation = self
            .admission
            .reserve(
                self.artifact.identity(),
                download::remaining_bytes(&self.artifact, &self.partial_path())
                    .saturating_add(self.artifact.installed_bytes),
                &parent,
                &self.cache,
                self.capacity(),
                stop.clone(),
                background,
            )
            .await?;
        let staging = Staging(parent.join(format!(".staging-{}-{id}", std::process::id())));
        let cache = self.partial_directory();
        private_directory(&staging.0)?;
        private_directory(&cache)?;
        retention::mark(&cache, &self.artifact)?;
        let archive = self.partial_path();
        download::download(
            &self.artifact,
            &archive,
            self.capacity(),
            &reservation,
            &stop,
            |progress| self.publish(progress),
        )
        .await?;
        require_space(&parent, self.artifact.installed_bytes, self.capacity())?;
        let artifact = self.artifact.clone();
        let verify_signer = self.verify_signer;
        let stopped = self.stopped.clone();
        let destination = self.installation();
        let capacity = self.capacity();
        let staging_reservation = reservation.clone();
        tauri::async_runtime::spawn_blocking(move || -> Result<(), String> {
            let executable = storage::stage(&archive, &staging.0, &artifact, |output, bytes| {
                use std::io::Write;
                staging_reservation.consume(bytes.len() as u64, || {
                    output.write_all(bytes).map_err(storage::io_error)
                })
            })?;
            storage::validate(&executable, &artifact, verify_signer)?;
            require_space(&parent, 0, capacity)?;
            if stopped.load(Ordering::Acquire) || stop.stopped() {
                return Err("PROVIDER_DOWNLOAD_INTERRUPTED".into());
            }
            retention::mark(&staging.0, &artifact)?;
            // Stage beside the destination: rename is atomic on the same volume.
            fs::rename(&staging.0, destination).map_err(storage::io_error)?;
            fs::File::open(&parent)
                .and_then(|file| file.sync_all())
                .map_err(storage::io_error)?;
            let _ = fs::remove_dir_all(cache);
            Ok(())
        })
        .await
        .map_err(|_| "PROVIDER_VERIFICATION_FAILED")??;
        self.publish(Progress::Ready);
        Ok(self.executable())
    }
    #[cfg(test)]
    fn for_test(root: &std::path::Path, artifact: Artifact, capacity: u64) -> Self {
        let mut owner = Self::new(root.join("data"), root.join("cache"), artifact);
        owner.capacity = Some(Arc::new(AtomicU64::new(capacity)));
        owner.verify_signer = false;
        owner
    }
}

#[derive(Default)]
struct Upcoming {
    installations: HashMap<String, Arc<Installation>>,
    needed: HashSet<String>,
}
/// Register a running preparation before yielding. Superseded completed copies
/// can be pruned, while every pending async waiter keeps its installation alive.
struct PendingUpdate {
    tool: Arc<Installation>,
}
impl Drop for PendingUpdate {
    fn drop(&mut self) {
        self.tool.pending_updates.fetch_sub(1, Ordering::AcqRel);
    }
}
/// Profile owner with independent gates, results and progress per pinned artifact.
pub struct ProviderTools {
    tools: HashMap<Provider, Installation>,
    upcoming: Mutex<Upcoming>,
}
impl ProviderTools {
    pub fn new(data: PathBuf, cache: PathBuf) -> Self {
        let admission = Arc::new(admission::Admission::default());
        let owner = Self {
            upcoming: Mutex::new(Upcoming::default()),
            tools: [catalog::codex(), catalog::claude()]
                .into_iter()
                .map(|artifact| {
                    (artifact.provider, {
                        let mut tool = Installation::new(data.clone(), cache.clone(), artifact);
                        tool.admission = admission.clone();
                        tool
                    })
                })
                .collect(),
        };
        owner.cleanup_current();
        owner
    }
    fn cleanup_current(&self) {
        let current = self
            .tools
            .values()
            .map(|t| t.artifact.clone())
            .collect::<Vec<_>>();
        let tool = &self.tools[&Provider::Codex];
        // Cleanup is optional. Corrupt metadata or an incomplete process
        // inventory conservatively retains files instead of blocking startup.
        if retention::record_current(&tool.data, &current).is_ok() {
            let _ = retention::cleanup(&tool.data, &tool.cache, &[]);
        }
    }
    pub fn executable(&self, provider: Provider) -> PathBuf {
        self.tools[&provider].executable()
    }
    pub async fn prepare(&self, provider: Provider, listener: Listener) -> Result<PathBuf, String> {
        self.tools[&provider].admission.select(
            self.tools[&provider].artifact.identity(),
            &self.tools[&provider].data,
            &self.tools[&provider].cache,
            self.tools[&provider].capacity(),
        )?;
        self.tools[&provider].prepare(listener).await
    }
    pub async fn prefetch(&self, listener: Listener) {
        // With no connector choice, prepare both or defer both. Do not spend
        // the user's limited capacity on an arbitrary first provider.
        let tools: Vec<_> = self
            .tools
            .values()
            .filter(|tool| !tool.executable().exists())
            .collect();
        let needed = tools.iter().fold(0u64, |sum, tool| {
            sum.saturating_add(download::remaining_bytes(
                &tool.artifact,
                &tool.partial_path(),
            ))
            .saturating_add(tool.artifact.installed_bytes)
        });
        for tool in &tools {
            if private_directory(&tool.data).is_err()
                || private_directory(&tool.cache).is_err()
                || !tool
                    .capacity()
                    .map_or_else(|| storage::admission_bytes(&tool.data, true), Ok)
                    .is_ok_and(|free| free >= needed.saturating_add(storage::RESERVE_BYTES))
                || !tool
                    .capacity()
                    .map_or_else(|| storage::admission_bytes(&tool.cache, true), Ok)
                    .is_ok_and(|free| free >= needed.saturating_add(storage::RESERVE_BYTES))
            {
                return;
            }
        }
        let _ = futures_util::future::join(
            self.tools[&Provider::Codex].prepare_request(listener.clone(), true),
            self.tools[&Provider::Claude].prepare_request(listener, true),
        )
        .await;
    }
    /// Preparation shares the current installer's disk, retry and verification owner.
    /// The current tool map remains immutable for this application process.
    async fn prefetch_artifacts(
        &self,
        artifacts: Vec<Artifact>,
        current_ready: Listener,
    ) -> Result<(), String> {
        let mut selected = Vec::new();
        let mut unchanged = Vec::new();
        {
            let mut upcoming = self.upcoming.lock().unwrap();
            if self
                .tools
                .values()
                .any(|t| t.stopped.load(Ordering::Acquire))
            {
                return Err("PROVIDER_DOWNLOAD_INTERRUPTED".into());
            }
            // Reject the entire catalog before registering any of its tools.
            for artifact in &artifacts {
                for existing in self
                    .tools
                    .values()
                    .map(|t| &t.artifact)
                    .chain(upcoming.installations.values().map(|t| &t.artifact))
                {
                    if artifact.same_slot(existing) && artifact != existing {
                        return Err("PROVIDER_CATALOG_COLLISION".into());
                    }
                }
            }
            let current = &self.tools[&Provider::Codex];
            retention::record_future(&current.data, &artifacts)?;
            upcoming.needed = artifacts.iter().map(Artifact::identity).collect();
            for artifact in artifacts {
                if self.tools.values().any(|t| t.artifact == artifact) {
                    unchanged.push(artifact.provider);
                    continue;
                }
                let id = artifact.identity();
                let current = &self.tools[&artifact.provider];
                let tool = upcoming.installations.entry(id).or_insert_with(|| {
                    let mut tool =
                        Installation::new(current.data.clone(), current.cache.clone(), artifact);
                    tool.admission = current.admission.clone();
                    tool.capacity = current.capacity.clone();
                    tool.verify_signer = current.verify_signer;
                    Arc::new(tool)
                });
                tool.pending_updates.fetch_add(1, Ordering::AcqRel);
                selected.push(PendingUpdate { tool: tool.clone() });
            }
        }
        let (future, current) =
            futures_util::future::join(
                futures_util::future::join_all(
                    selected
                        .iter()
                        .map(|pending| pending.tool.prepare_request(Arc::new(|_| {}), true)),
                ),
                futures_util::future::join_all(unchanged.iter().map(|provider| {
                    self.tools[provider].prepare_request(current_ready.clone(), true)
                })),
            )
            .await;
        let result = future
            .into_iter()
            .chain(current)
            .collect::<Result<Vec<_>, _>>();
        drop(selected);
        let mut upcoming = self.upcoming.lock().unwrap();
        let needed = upcoming.needed.clone();
        upcoming.installations.retain(|id, tool| {
            needed.contains(id) || tool.pending_updates.load(Ordering::Acquire) > 0
        });
        let in_flight = self
            .tools
            .values()
            .chain(upcoming.installations.values().map(Arc::as_ref))
            .map(|t| t.artifact.clone())
            .collect::<Vec<_>>();
        let current = &self.tools[&Provider::Codex];
        let _ = retention::cleanup(&current.data, &current.cache, &in_flight);
        result?;
        Ok(())
    }
    pub fn prefetch_verified_update(app: &tauri::AppHandle, catalog: update::UpdateCatalog) {
        use tauri::Manager;
        let app = app.clone();
        tauri::async_runtime::spawn(async move {
            let ready_app = app.clone();
            // Only unchanged compiled-current pins receive this listener.
            // Future Ready events never refresh the running helper's bindings.
            if let Err(error) = app
                .state::<ProviderTools>()
                .prefetch_artifacts(
                    catalog.artifacts,
                    Arc::new(move |progress| {
                        if matches!(progress, Progress::Ready) {
                            notify_auth_ready(&ready_app);
                        }
                    }),
                )
                .await
            {
                eprintln!(
                    "[crystal-native] optional provider update preparation deferred: {error}"
                );
            }
        });
    }
    pub fn shutdown(&self) {
        // Registration checks the same lock, so app shutdown also covers a
        // future catalog accepted concurrently with the update installer.
        let upcoming = self.upcoming.lock().unwrap();
        for tool in upcoming.installations.values() {
            tool.shutdown();
        }
        for tool in self.tools.values() {
            tool.shutdown();
        }
    }
    #[cfg(test)]
    fn for_test_artifacts(root: &std::path::Path, artifacts: [Artifact; 2]) -> Self {
        let admission = Arc::new(admission::Admission::default());
        let owner = Self {
            upcoming: Mutex::new(Upcoming::default()),
            tools: artifacts
                .into_iter()
                .map(|artifact| {
                    (artifact.provider, {
                        let mut tool = Installation::for_test(root, artifact, u64::MAX);
                        tool.admission = admission.clone();
                        tool
                    })
                })
                .collect(),
        };
        owner.cleanup_current();
        owner
    }
}

/// Startup only delegates to this owner; download waiting and errors stay here.
pub fn start_prefetch(app: &tauri::AppHandle) {
    use tauri::Manager;
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let ready_app = app.clone();
        app.state::<ProviderTools>()
            .prefetch(Arc::new(move |progress| {
                if matches!(progress, Progress::Ready) {
                    notify_auth_ready(&ready_app);
                }
            }))
            .await;
    });
}

/// Helper startup checks an already-installed tool without downloading. A
/// missing pinned path remains missing; the adapter never gets a global name.
fn validate_installed(provider: Provider, executable: &std::path::Path) -> Result<(), String> {
    if executable.exists() {
        storage::validate_owned_ancestors(executable)?;
        let artifact = match provider {
            Provider::Codex => catalog::codex(),
            Provider::Claude => catalog::claude(),
        };
        storage::validate(executable, &artifact, true)?;
    }
    Ok(())
}

/// Isolate a rejected provider without handing its executable to the helper.
/// Its installation directory cannot execute, stays absolute, and prevents PATH
/// fallback. The connector's preparation request retains the verification error.
pub fn executable_for_helper(provider: Provider, executable: &std::path::Path) -> PathBuf {
    if validate_installed(provider, executable).is_ok() {
        executable.to_path_buf()
    } else {
        executable
            .parent()
            .unwrap_or(std::path::Path::new("/"))
            .to_path_buf()
    }
}

#[tauri::command]
pub async fn local_ai_prepare_provider(
    provider: Provider,
    channel: Channel<Progress>,
    state: State<'_, ProviderTools>,
    app: tauri::AppHandle,
) -> Result<(), String> {
    state
        .prepare(
            provider,
            Arc::new(move |progress| {
                let _ = channel.send(progress);
            }),
        )
        .await?;
    notify_auth_ready(&app);
    Ok(())
}

fn notify_auth_ready(app: &tauri::AppHandle) {
    use tauri::Manager;
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        // Only current-catalog verified paths; future prefetch cannot bind them.
        let _ = app
            .state::<super::LocalAiProcessState>()
            .refresh_provider_binaries()
            .await;
    });
}

#[cfg(test)]
mod tests;
