mod catalog;
mod download;
mod storage;

use catalog::Artifact;
pub use catalog::Provider;
use serde::Serialize;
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
    listeners: Mutex<HashMap<u64, Listener>>,
    next_listener: AtomicU64,
    stopped: Arc<AtomicBool>,
    capacity: Option<u64>,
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
            listeners: Mutex::new(HashMap::new()),
            next_listener: AtomicU64::new(1),
            stopped: Arc::new(AtomicBool::new(false)),
            capacity: None,
            verify_signer: true,
        }
    }
    fn installation(&self) -> PathBuf {
        self.data
            .join(self.artifact.provider.id())
            .join(&self.artifact.version)
            .join(&self.artifact.architecture)
    }
    /// Stable absolute path is injected even before installation, preventing
    /// provider discovery from falling back to a user's global executable.
    pub fn executable(&self) -> PathBuf {
        self.installation().join(&self.artifact.executable_name)
    }
    pub fn shutdown(&self) {
        self.stopped.store(true, Ordering::Release);
    }
    fn publish(&self, progress: Progress) {
        let listeners: Vec<_> = self.listeners.lock().unwrap().values().cloned().collect();
        for listener in listeners {
            listener(progress.clone());
        }
    }
    pub async fn prepare(&self, listener: Listener) -> Result<PathBuf, String> {
        let generation = self.completed.load(Ordering::Acquire);
        let id = self.next_listener.fetch_add(1, Ordering::Relaxed);
        self.listeners.lock().unwrap().insert(id, listener.clone());
        let _subscription = Subscription { owner: self, id };
        let mut installation = self.gate.lock().await;
        if self.completed.load(Ordering::Acquire) != generation {
            let result = installation.clone().ok_or("PROVIDER_INSTALLATION_FAILED")?;
            if result.is_ok() {
                listener(Progress::Ready);
            }
            return result;
        }
        let result = self.install(id).await;
        *installation = Some(result.clone());
        self.completed.fetch_add(1, Ordering::Release);
        result
    }
    async fn install(&self, id: u64) -> Result<PathBuf, String> {
        if self.stopped.load(Ordering::Acquire) {
            return Err("PROVIDER_DOWNLOAD_INTERRUPTED".into());
        }
        if self.executable().exists() {
            for directory in [
                &self.data,
                &self.data.join(self.artifact.provider.id()),
                &self
                    .installation()
                    .parent()
                    .ok_or("PROVIDER_UNSAFE_STORAGE")?
                    .to_path_buf(),
                &self.installation(),
            ] {
                if fs::symlink_metadata(directory)
                    .map_err(storage::io_error)?
                    .file_type()
                    .is_symlink()
                {
                    return Err("PROVIDER_UNSAFE_STORAGE".into());
                }
            }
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
        require_space(&parent, self.artifact.installed_bytes, self.capacity)?;
        require_space(
            &self.cache,
            self.artifact
                .download_bytes
                .saturating_add(self.artifact.installed_bytes),
            self.capacity,
        )?;
        let staging = Staging(parent.join(format!(".staging-{}-{id}", std::process::id())));
        let cache = Staging(self.cache.join(format!(
            "{}-{}-{id}",
            self.artifact.provider.id(),
            std::process::id()
        )));
        private_directory(&staging.0)?;
        private_directory(&cache.0)?;
        let archive = cache.0.join("artifact");
        download::download(
            &self.artifact,
            &archive,
            self.capacity,
            &self.stopped,
            |progress| self.publish(progress),
        )
        .await?;
        self.publish(Progress::Verifying);
        require_space(&parent, self.artifact.installed_bytes, self.capacity)?;
        let artifact = self.artifact.clone();
        let verify_signer = self.verify_signer;
        let stopped = self.stopped.clone();
        let destination = self.installation();
        let capacity = self.capacity;
        tauri::async_runtime::spawn_blocking(move || -> Result<(), String> {
            let executable = storage::stage(&archive, &staging.0, &artifact)?;
            storage::validate(&executable, &artifact, verify_signer)?;
            require_space(&parent, 0, capacity)?;
            if stopped.load(Ordering::Acquire) {
                return Err("PROVIDER_DOWNLOAD_INTERRUPTED".into());
            }
            // Stage beside the destination: rename is atomic on the same volume.
            fs::rename(&staging.0, destination).map_err(storage::io_error)?;
            fs::File::open(&parent)
                .and_then(|file| file.sync_all())
                .map_err(storage::io_error)?;
            drop(cache);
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
        owner.capacity = Some(capacity);
        owner.verify_signer = false;
        owner
    }
}

/// Profile owner with independent gates, results and progress per pinned artifact.
pub struct ProviderTools {
    tools: HashMap<Provider, Installation>,
}
impl ProviderTools {
    pub fn new(data: PathBuf, cache: PathBuf) -> Self {
        Self {
            tools: [catalog::codex(), catalog::claude()]
                .into_iter()
                .map(|artifact| {
                    (
                        artifact.provider,
                        Installation::new(data.clone(), cache.clone(), artifact),
                    )
                })
                .collect(),
        }
    }
    pub fn executable(&self, provider: Provider) -> PathBuf {
        self.tools[&provider].executable()
    }
    pub async fn prepare(&self, provider: Provider, listener: Listener) -> Result<PathBuf, String> {
        self.tools[&provider].prepare(listener).await
    }
    pub fn shutdown(&self) {
        for tool in self.tools.values() {
            tool.shutdown();
        }
    }
    #[cfg(test)]
    fn for_test_artifacts(root: &std::path::Path, artifacts: [Artifact; 2]) -> Self {
        Self {
            tools: artifacts
                .into_iter()
                .map(|artifact| {
                    (
                        artifact.provider,
                        Installation::for_test(root, artifact, u64::MAX),
                    )
                })
                .collect(),
        }
    }
}

/// Helper startup checks an already-installed tool without downloading. A
/// missing pinned path remains missing; the adapter never gets a global name.
fn validate_installed(provider: Provider, executable: &std::path::Path) -> Result<(), String> {
    if executable.exists() {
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
) -> Result<(), String> {
    state
        .prepare(
            provider,
            Arc::new(move |progress| {
                let _ = channel.send(progress);
            }),
        )
        .await?;
    Ok(())
}

#[cfg(test)]
mod tests;
