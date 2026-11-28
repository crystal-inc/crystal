mod catalog;
mod manager;
mod providers;
mod registry;
mod releases;
mod retention;
pub(crate) mod shared_store;
mod storage;
pub(crate) mod update;
mod usage;

// Shared download machinery, under the names this owner has always used.
pub use crate::local_ai::downloads::Progress;
use crate::local_ai::downloads::{admission, transfer as download, verified};

use catalog::Artifact;
pub use catalog::Provider;
pub use manager::{ProviderTools, Shortage};
use std::{
    collections::HashMap,
    fs,
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Arc, Mutex,
    },
};
use storage::{private_directory, require_space, Staging};
use tauri::{ipc::Channel, State};

type Listener = Arc<dyn Fn(Progress) + Send + Sync>;
/// Progress of several providers prepared together, each event naming its provider.
pub type ProviderListener = Arc<dyn Fn(Provider, Progress) + Send + Sync>;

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
    pin: Mutex<Option<shared_store::Lock>>,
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
            pin: Mutex::new(None),
        }
    }
    fn pin(&self) -> Result<(), String> {
        let mut pin = self.pin.lock().unwrap();
        if pin.is_none() {
            *pin = Some(shared_store::pin(&self.data, &self.artifact)?);
        }
        Ok(())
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
        self.installation()
            .join(self.artifact.executable_relative_path())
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
    #[cfg(test)]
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
        self.pin()?;
        // Existing immutable copies remain usable during an optional upgrade.
        let _installation = if self.executable().exists() {
            None
        } else {
            Some(shared_store::installation(self.data.clone(), self.artifact.clone()).await?)
        };
        if self.stopped.load(Ordering::Acquire) {
            return Err("PROVIDER_DOWNLOAD_INTERRUPTED".into());
        }
        // Another application may have finished this download while we waited.
        if self.executable().exists() {
            storage::validate_installation_ancestors(&self.executable(), &self.artifact)?;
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
                download::remaining_bytes(&self.artifact.source(), &self.partial_path())
                    .saturating_add(self.artifact.installation_budget()),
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
            &self.artifact.source(),
            &archive,
            self.capacity(),
            &reservation,
            &stop,
            |progress| self.publish(progress),
        )
        .await?;
        require_space(
            &parent,
            self.artifact.installation_budget(),
            self.capacity(),
        )?;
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

/// Tells the editor a provider became ready, then passes every event on to `progress`.
fn ready_listener(app: &tauri::AppHandle, progress: ProviderListener) -> ProviderListener {
    let app = app.clone();
    Arc::new(move |provider, event| {
        if matches!(event, Progress::Ready) {
            notify_auth_ready(&app);
        }
        progress(provider, event);
    })
}

/// Startup preparation (see `setup`): optional updates, then the providers worth preparing.
/// Returns the providers the user works with that could not be prepared, and why.
pub async fn startup(
    app: &tauri::AppHandle,
    progress: ProviderListener,
) -> Vec<(Provider, Shortage)> {
    use tauri::Manager;
    app.state::<ProviderTools>()
        .startup(ready_listener(app, progress))
        .await
}

/// Prepare whatever is still missing, after startup (see `setup`).
pub async fn prefetch(
    app: &tauri::AppHandle,
    progress: ProviderListener,
) -> Vec<(Provider, Shortage)> {
    use tauri::Manager;
    app.state::<ProviderTools>()
        .prefetch(ready_listener(app, progress))
        .await
}

/// Helper startup checks an already-installed tool without downloading. A
/// missing pinned path remains missing; the adapter never gets a global name.
/// A full verification is repeated only once the installation changed (see `verified`).
fn validate_installed(artifact: &Artifact, executable: &std::path::Path) -> Result<(), String> {
    static VERIFIED: std::sync::LazyLock<verified::VerifiedInstallations> =
        std::sync::LazyLock::new(Default::default);
    if executable.exists() {
        storage::validate_installation_ancestors(executable, artifact)?;
        // A package is verified as a whole tree; any other format is its one executable.
        let root = if artifact.format == catalog::Format::CodexPackage {
            executable
                .parent()
                .and_then(std::path::Path::parent)
                .ok_or("PROVIDER_UNSAFE_STORAGE")?
        } else {
            executable
        };
        VERIFIED.check(executable, root, &artifact.identity(), || {
            storage::validate(executable, artifact, true)
        })?;
    }
    Ok(())
}

/// Isolate a rejected provider without handing its executable to the helper.
/// Its installation directory cannot execute, stays absolute, and prevents PATH
/// fallback. The connector's preparation request retains the verification error.
fn executable_for_helper(artifact: &Artifact, executable: &std::path::Path) -> PathBuf {
    if validate_installed(artifact, executable).is_ok() {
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
    crate::local_ai::setup::provider_ready(&app, provider);
    notify_auth_ready(&app);
    Ok(())
}

fn notify_auth_ready(app: &tauri::AppHandle) {
    use tauri::{Emitter, Manager};
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        if !crate::startup::is_active(&app) {
            return;
        }
        // Only selected verified paths; future app prefetch cannot bind them.
        if app
            .state::<super::LocalAiProcessState>()
            .refresh_provider_binaries()
            .await
            .is_ok()
        {
            if crate::startup::is_active(&app) {
                let _ = app.emit("crystal://provider-tools-ready", ());
            } else {
                let _ = app.state::<super::LocalAiProcessState>().shutdown_async().await;
            }
        }
    });
}

#[cfg(test)]
mod minimum_version_tests;
#[cfg(test)]
mod package_tests;
#[cfg(test)]
mod tests;
