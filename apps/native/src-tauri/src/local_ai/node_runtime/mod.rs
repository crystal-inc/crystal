//! The Node runtime the on-device helpers (the local AI executor and the local MCP server) run on.
//!
//! The app no longer ships Node. On startup it installs the pinned runtime from Crystal's releases
//! into a per-user store shared by every Crystal app on the Mac, and each helper launch waits for
//! it. The store lives beside, never inside, the provider-tool store: released apps read that
//! one's metadata strictly, and must never meet an entry they do not know.
//!
//! Layout: `<data>/<version>/<architecture>/` holds the unpacked runtime (see `install`), and
//! `<cache>/` the resumable partial download. Installation is atomic (staged beside the
//! destination, then renamed) and serialized across apps by a file lock. An installed tree is
//! verified in full — its pinned tree digest and Crystal's signature on `bin/node` — before its
//! first launch and again whenever any of its files changes.
//!
//! Trees of other versions are removed whenever this app hands out its verified runtime, by the
//! rules of its kind: the production app at once, development apps after a window of disuse
//! (see `cleanup`).
mod catalog;
pub use catalog::{architecture, major};
mod cleanup;
pub use cleanup::installed_majors;
mod install;

use crate::local_ai::downloads::{
    admission::Admission,
    disk::{io_error, private_directory, require_space, Staging},
    locks,
    retention::{AppKind, Running},
    transfer,
    verified::VerifiedInstallations,
    Progress,
};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
};

/// Data and cache roots, shared by every Crystal app of this macOS user.
pub fn roots(data: PathBuf, cache: PathBuf) -> (PathBuf, PathBuf) {
    // Keep the production namespace even for dev/E2E bundle identifiers.
    (
        data.join("com.crystal.design/runtimes/node"),
        cache.join("com.crystal.design/runtimes/node"),
    )
}

/// Receives install progress while a caller follows it.
type ProgressFollower = Arc<dyn Fn(Progress) + Send + Sync>;

struct Inner {
    data: PathBuf,
    cache: PathBuf,
    runtime: catalog::Runtime,
    admission: Arc<Admission>,
    /// Serializes installation in this process; the file lock extends it across apps.
    gate: tokio::sync::Mutex<()>,
    /// Told of the download's progress and whenever a verified runtime is in place, whoever
    /// asked for it (startup, a helper launch, a retry), so the setup state never keeps
    /// reporting a step that is done.
    follower: Mutex<Option<ProgressFollower>>,
    active: Mutex<Option<Arc<transfer::Stop>>>,
    stopped: std::sync::atomic::AtomicBool,
    /// The production app and development apps keep other versions differently (`cleanup`).
    kind: AppKind,
    verified: VerifiedInstallations,
    /// The Developer ID team `bin/node` must be signed by; `None` only in tests.
    team: Option<String>,
    /// Only Crystal's release downloads are fetched; tests serve the archive locally.
    official_source: bool,
    capacity: Option<u64>,
    /// Tests of the helpers launch a fixture executable as if it were the installed runtime.
    #[cfg(test)]
    installed: Option<PathBuf>,
}

#[derive(Clone)]
pub struct NodeRuntime(Arc<Inner>);

impl NodeRuntime {
    pub fn new(data: PathBuf, cache: PathBuf, admission: Arc<Admission>, kind: AppKind) -> Self {
        #[allow(unused_mut)]
        let mut runtime = catalog::current();
        #[allow(unused_mut)]
        let mut official_source = true;
        // Development builds only: fetch the same pinned archive from another server (a local
        // one serving the built assets before they are published). Digests and the signature
        // are verified exactly as for a release download.
        #[cfg(debug_assertions)]
        if let Ok(base) = std::env::var("CRYSTAL_DEV_NODE_RUNTIME_URL") {
            let file = runtime
                .artifact
                .url
                .rsplit('/')
                .next()
                .unwrap_or_default()
                .to_owned();
            runtime.artifact.url = format!("{}/{file}", base.trim_end_matches('/'));
            official_source = false;
        }
        let team = Some(runtime.team.clone());
        Self(Arc::new(Inner {
            data,
            cache,
            runtime,
            admission,
            gate: tokio::sync::Mutex::new(()),
            follower: Mutex::new(None),
            active: Mutex::new(None),
            stopped: Default::default(),
            kind,
            verified: Default::default(),
            team,
            official_source,
            capacity: None,
            #[cfg(test)]
            installed: None,
        }))
    }

    #[cfg(test)]
    pub fn installed_at(node: PathBuf) -> Self {
        let runtime = Self::new(
            PathBuf::new(),
            PathBuf::new(),
            Default::default(),
            AppKind::Development,
        );
        let mut inner = Arc::try_unwrap(runtime.0).ok().expect("unshared");
        inner.installed = Some(node);
        Self(Arc::new(inner))
    }

    fn installation(&self) -> PathBuf {
        let runtime = &self.0.runtime;
        self.0
            .data
            .join(&runtime.version)
            .join(&runtime.artifact.architecture)
    }

    /// The resumable download. Its metadata sits beside it with a `.json` extension, so the
    /// name itself carries no dot; the digest identifies the version.
    fn archive(&self) -> PathBuf {
        let artifact = &self.0.runtime.artifact;
        self.0.cache.join(format!(
            "{}-{}",
            artifact.architecture, artifact.download_sha256
        ))
    }

    /// The verified `node` executable, installing the runtime first when it is missing.
    /// A helper launch awaits this; the startup prefetch has usually finished long before.
    pub async fn ready(&self) -> Result<PathBuf, String> {
        #[cfg(test)]
        if let Some(node) = &self.0.installed {
            return Ok(node.clone());
        }
        self.prepare(false).await
    }

    async fn prepare(&self, background: bool) -> Result<PathBuf, String> {
        let node = self.prepare_locked(background).await?;
        self.publish(Progress::Ready);
        self.sweep();
        Ok(node)
    }

    /// Stamp the runtime as used and remove the trees this app's kind no longer keeps, whenever
    /// the runtime is handed out: a tree a helper still ran from last time goes on a later launch.
    /// Off the caller's path: a helper launch never waits for it, and a failure only keeps trees.
    fn sweep(&self) {
        let runtime = self.clone();
        tauri::async_runtime::spawn_blocking(move || {
            let inner = &runtime.0;
            let (version, architecture) =
                (&inner.runtime.version, &inner.runtime.artifact.architecture);
            if let Err(error) = cleanup::mark_used(&inner.data, inner.kind, version, architecture) {
                eprintln!("[crystal-native] node runtime could not record use: {error}");
            }
            let result = Running::now().and_then(|running| {
                cleanup::remove_unused(
                    &inner.data,
                    &inner.cache,
                    inner.kind,
                    (version, architecture),
                    &runtime.archive(),
                    &running,
                    std::time::SystemTime::now(),
                )
            });
            match result {
                Ok(removed) if !removed.is_empty() => {
                    eprintln!("[crystal-native] node runtime removed unused {removed:?}")
                }
                Ok(_) => {}
                Err(error) => eprintln!("[crystal-native] node runtime cleanup skipped: {error}"),
            }
        });
    }

    async fn prepare_locked(&self, background: bool) -> Result<PathBuf, String> {
        let _gate = self.0.gate.lock().await;
        if let Ok(node) = self.verified_installation().await {
            return Ok(node);
        }
        // The tree was verified in staging, before the atomic rename put it in place.
        self.install(background).await?;
        Ok(self.installation().join(install::NODE))
    }

    /// Register the one listener told of the download's progress and whenever a verified runtime
    /// is in place, whoever asked for it (startup, a helper launch, a retry).
    pub fn follow(&self, listener: Arc<dyn Fn(Progress) + Send + Sync>) {
        *self.0.follower.lock().unwrap() = Some(listener);
    }

    fn publish(&self, progress: Progress) {
        let follower = self.0.follower.lock().unwrap().clone();
        if let Some(follower) = follower {
            follower(progress);
        }
    }

    /// Bytes of the archive already on disk, and its full size.
    pub fn download_progress(&self) -> (u64, u64) {
        let source = self.0.runtime.source();
        let remaining = transfer::remaining_bytes(&source, &self.archive());
        (source.bytes.saturating_sub(remaining), source.bytes)
    }

    /// Hashing the tree and checking its signature block; keep both off the async executor.
    async fn verified_installation(&self) -> Result<PathBuf, String> {
        let runtime = self.clone();
        tauri::async_runtime::spawn_blocking(move || runtime.verify_installed())
            .await
            .map_err(|_| "PROVIDER_VERIFICATION_FAILED")?
    }

    /// Check an installed tree, in full only when it changed since its last verification.
    fn verify_installed(&self) -> Result<PathBuf, String> {
        let root = self.installation();
        let node = root.join(install::NODE);
        if !node.is_file() {
            return Err("NODE_RUNTIME_MISSING".into());
        }
        let artifact = &self.0.runtime.artifact;
        self.0
            .verified
            .check(&node, &root, &self.0.runtime.identity(), || {
                install::verify(
                    &root,
                    &artifact.tree_sha256,
                    artifact.installed_bytes,
                    self.0.team.as_deref(),
                )
            })?;
        Ok(node)
    }

    async fn install(&self, background: bool) -> Result<(), String> {
        use std::sync::atomic::Ordering;
        let stop = Arc::new(transfer::Stop::new());
        *self.0.active.lock().unwrap() = Some(stop.clone());
        if self.0.stopped.load(Ordering::Acquire) {
            return Err("PROVIDER_DOWNLOAD_INTERRUPTED".into());
        }
        let runtime = self.0.runtime.clone();
        if self.0.official_source {
            runtime.validate()?;
        }
        let destination = self.installation();
        let parent = destination
            .parent()
            .ok_or("PROVIDER_UNSAFE_STORAGE")?
            .to_path_buf();
        private_directory(&self.0.data)?;
        private_directory(&parent)?;
        private_directory(&self.0.cache)?;
        // Another app may be installing the same runtime: wait for it, then reuse its tree.
        let lock_name = format!(
            "install-{}-{}",
            runtime.version, runtime.artifact.architecture
        );
        let data = self.0.data.clone();
        let _lock = tauri::async_runtime::spawn_blocking(move || {
            locks::lock(&data, &lock_name, libc::LOCK_EX)?
                .ok_or("PROVIDER_STORAGE_FAILED".to_owned())
        })
        .await
        .map_err(|_| "PROVIDER_STORAGE_FAILED")??;
        if self.verified_installation().await.is_ok() {
            return Ok(());
        }
        // A tree that fails verification is never repaired in place: replace it whole.
        if fs::symlink_metadata(&destination).is_ok() {
            fs::remove_dir_all(&destination).map_err(io_error)?;
        }
        let archive = self.archive();
        let source = runtime.source();
        let reservation = self
            .0
            .admission
            .reserve(
                runtime.identity(),
                transfer::remaining_bytes(&source, &archive)
                    .saturating_add(source.installation_budget),
                &parent,
                &self.0.cache,
                self.0.capacity,
                stop.clone(),
                background,
            )
            .await?;
        transfer::download(
            &source,
            &archive,
            self.0.capacity,
            &reservation,
            &stop,
            |progress: Progress| self.publish(progress),
        )
        .await?;
        require_space(&parent, source.installation_budget, self.0.capacity)?;
        let staging = Staging(parent.join(format!(".staging-{}", std::process::id())));
        let _ = fs::remove_dir_all(&staging.0);
        private_directory(&staging.0)?;
        let team = self.0.team.clone();
        let stopped = stop.clone();
        tauri::async_runtime::spawn_blocking(move || -> Result<(), String> {
            install::stage(
                &archive,
                &staging.0,
                runtime.artifact.installed_bytes,
                |output, bytes| {
                    use std::io::Write;
                    reservation.consume(bytes.len() as u64, || {
                        output.write_all(bytes).map_err(io_error)
                    })
                },
            )?;
            install::verify(
                &staging.0,
                &runtime.artifact.tree_sha256,
                runtime.artifact.installed_bytes,
                team.as_deref(),
            )?;
            if stopped.stopped() {
                return Err("PROVIDER_DOWNLOAD_INTERRUPTED".into());
            }
            // Stage beside the destination: rename is atomic on the same volume.
            fs::rename(&staging.0, &destination).map_err(io_error)?;
            fs::File::open(&parent)
                .and_then(|file| file.sync_all())
                .map_err(io_error)?;
            let _ = fs::remove_file(&archive);
            let _ = fs::remove_file(archive.with_extension("json"));
            Ok(())
        })
        .await
        .map_err(|_| "PROVIDER_VERIFICATION_FAILED")?
    }

    /// Whether a verified runtime is in place (no download).
    pub async fn installed(&self) -> bool {
        self.verified_installation().await.is_ok()
    }

    /// Install at startup, before any helper asks. Every agent needs the runtime, so it is
    /// admitted as an important use of the disk, not an opportunistic one.
    pub async fn prefetch(&self) -> Result<(), String> {
        self.prepare(false).await.map(|_| ())
    }

    /// Bytes to free before the remaining download and the unpacked tree fit.
    pub fn space_shortfall(&self) -> u64 {
        crate::local_ai::downloads::disk::shortfall(
            &[&self.0.data, &self.0.cache],
            self.space_needed(),
        )
    }

    /// Bytes the remaining download and the unpacked tree still take (the reserve aside).
    pub fn space_needed(&self) -> u64 {
        let source = self.0.runtime.source();
        transfer::remaining_bytes(&source, &self.archive())
            .saturating_add(source.installation_budget)
    }

    /// The directories installation writes to, for measuring free space.
    pub fn storage(&self) -> [PathBuf; 2] {
        [self.0.data.clone(), self.0.cache.clone()]
    }

    /// Stops a running download; a later `ready` resumes it.
    pub fn shutdown(&self) {
        use std::sync::atomic::Ordering;
        self.0.stopped.store(true, Ordering::Release);
        if let Some(stop) = self.0.active.lock().unwrap().as_ref() {
            stop.stop();
        }
    }

    /// The directory holding `node`, `npm` and `npx`, first on a helper's `PATH`.
    pub fn bin_directory(node: &Path) -> PathBuf {
        node.parent().unwrap_or(Path::new("/")).to_path_buf()
    }
}

#[cfg(test)]
mod tests;
