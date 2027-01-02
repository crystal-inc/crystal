use super::{
    catalog, registry, releases, retention, storage, Artifact, Installation, Listener, Provider,
    ProviderListener,
};
use crate::local_ai::downloads::{admission, disk, disk::private_directory, transfer, Progress};
use semver::Version;
use std::{
    collections::{HashMap, HashSet},
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
};

#[derive(Default)]
struct Upcoming {
    // A restored revision may belong to a conversation before its startup
    // update completes. Keep it for this process, even between CLI turns.
    process_pins: HashMap<String, Arc<Installation>>,
    active: HashMap<Provider, Arc<Installation>>,
    targets: HashMap<Provider, Arc<Installation>>,
    installations: HashMap<String, Arc<Installation>>,
    needed: HashSet<String>,
}
/// Register a running preparation before yielding. Superseded completed copies
/// can be pruned, while every pending async waiter keeps its installation alive.
struct PendingUpdate {
    tool: Arc<Installation>,
    artifact: Artifact,
}
impl Drop for PendingUpdate {
    fn drop(&mut self) {
        self.tool.pending_updates.fetch_sub(1, Ordering::AcqRel);
    }
}
/// Why a provider the user works with could not be prepared.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Shortage {
    /// Bytes to free (`0` when the volume could not be measured).
    Space(u64),
    /// The download failed after its own short retries.
    Network,
}
/// Profile owner; baseline copies and selected revisions share one installer.
#[derive(Clone)]
pub struct ProviderTools {
    data: PathBuf,
    cache: PathBuf,
    admission: Arc<admission::Admission>,
    pub(super) tools: HashMap<Provider, Arc<Installation>>,
    minimum_versions: HashMap<Provider, String>,
    upcoming: Arc<Mutex<Upcoming>>,
    startup_checked: Arc<AtomicBool>,
    /// Providers the user already works with (see `usage`); tests state it.
    pub(super) usage: fn() -> Vec<Provider>,
}
impl ProviderTools {
    pub fn new(data: PathBuf, cache: PathBuf) -> Self {
        let admission = Arc::new(admission::Admission::default());
        let owner = Self {
            upcoming: Arc::new(Mutex::new(Upcoming::default())),
            startup_checked: Arc::new(AtomicBool::new(false)),
            usage: super::usage::detect,
            minimum_versions: registry::PROVIDERS
                .iter()
                .map(|policy| (policy.provider, policy.minimum_version.to_owned()))
                .collect(),
            tools: registry::PROVIDERS
                .iter()
                .map(|policy| catalog::current(policy.provider))
                .map(|artifact| {
                    (artifact.provider, {
                        let mut tool = Installation::new(data.clone(), cache.clone(), artifact);
                        tool.admission = admission.clone();
                        Arc::new(tool)
                    })
                })
                .collect(),
            data,
            cache,
            admission,
        };
        owner.restore_current();
        owner.cleanup_current();
        owner
    }
    fn cleanup_current(&self) {
        let state = self.upcoming.lock().unwrap();
        let current = self.current_artifacts(&state);
        // Cleanup is optional. Corrupt metadata or an incomplete process
        // inventory conservatively retains files instead of blocking startup.
        if retention::record_current(&self.data, &current).is_ok() {
            let _ = retention::cleanup(&self.data, &self.cache, &[]);
        }
    }
    fn current_artifacts(&self, state: &Upcoming) -> Vec<Artifact> {
        self.tools
            .iter()
            .map(|(provider, baseline)| {
                state
                    .active
                    .get(provider)
                    .unwrap_or(baseline)
                    .artifact
                    .clone()
            })
            .collect()
    }
    fn installation(&self, artifact: Artifact) -> Arc<Installation> {
        let baseline = &self.tools[&artifact.provider];
        let mut tool = Installation::new(self.data.clone(), self.cache.clone(), artifact);
        tool.admission = self.admission.clone();
        tool.capacity = baseline.capacity.clone();
        tool.verify_signer = baseline.verify_signer;
        Arc::new(tool)
    }
    fn restore_current(&self) {
        let Ok(saved) = retention::current(&self.data) else {
            return;
        };
        let mut state = self.upcoming.lock().unwrap();
        for artifact in saved {
            let baseline = &self.tools[&artifact.provider];
            if artifact.architecture != baseline.artifact.architecture
                || (baseline.artifact.format == catalog::Format::CodexPackage
                    && artifact.format != catalog::Format::CodexPackage)
                || !releases::eligible(&baseline.artifact, &artifact.version).unwrap_or(false)
                || (baseline.verify_signer && artifact.validate_descriptor().is_err())
            {
                continue;
            }
            let selected = state.active.get(&artifact.provider).unwrap_or(baseline);
            if !releases::eligible(&selected.artifact, &artifact.version).unwrap_or(false) {
                continue;
            }
            let tool = self.installation(artifact);
            // Full integrity and signature checks still precede helper execution.
            if tool.pin().is_ok() && tool.executable().is_file() {
                state
                    .process_pins
                    .insert(tool.artifact.identity(), tool.clone());
                let target = state
                    .targets
                    .get(&tool.artifact.provider)
                    .unwrap_or(baseline);
                if !releases::eligible(&tool.artifact, &target.artifact.version).unwrap_or(false) {
                    state.targets.insert(tool.artifact.provider, tool.clone());
                }
                state.active.insert(tool.artifact.provider, tool);
            }
        }
    }
    pub(super) fn select_startup_update(&self, artifact: Artifact) -> Result<(), String> {
        let mut state = self.upcoming.lock().unwrap();
        let baseline = &self.tools[&artifact.provider];
        if baseline.stopped.load(Ordering::Acquire) {
            return Err("PROVIDER_DOWNLOAD_INTERRUPTED".into());
        }
        let target = state.targets.get(&artifact.provider).unwrap_or(baseline);
        if artifact.architecture != baseline.artifact.architecture
            || !releases::eligible(&target.artifact, &artifact.version)?
        {
            return Err("PROVIDER_INVALID_RELEASE".into());
        }
        for existing in self
            .tools
            .values()
            .chain(state.installations.values())
            .chain(state.active.values())
        {
            if artifact.same_slot(&existing.artifact)
                && !artifact.compatible_payload(&existing.artifact)
            {
                return Err("PROVIDER_CATALOG_COLLISION".into());
            }
        }
        let shared = self.shared_installation(&state, &artifact);
        let tool = state
            .installations
            .entry(artifact.identity())
            .or_insert_with(|| shared.unwrap_or_else(|| self.installation(artifact)))
            .clone();
        state.targets.insert(tool.artifact.provider, tool);
        Ok(())
    }
    fn shared_installation(
        &self,
        state: &Upcoming,
        artifact: &Artifact,
    ) -> Option<Arc<Installation>> {
        self.tools
            .values()
            .chain(state.installations.values())
            .chain(state.active.values())
            .chain(state.targets.values())
            .find(|tool| artifact.compatible_payload(&tool.artifact))
            .cloned()
    }
    #[cfg(test)]
    pub(super) fn executable(&self, provider: Provider) -> PathBuf {
        self.active(provider).executable()
    }
    /// The helper transport receives only the registered, verified executable bindings.
    pub(in crate::local_ai) fn helper_bindings(
        &self,
        selected: Option<Provider>,
    ) -> impl Iterator<Item = (&'static str, &'static str, PathBuf)> + '_ {
        registry::PROVIDERS
            .iter()
            .filter(move |policy| selected.is_none_or(|provider| provider == policy.provider))
            .map(|policy| {
                (
                    policy.id,
                    policy.binary_environment,
                    self.executable_for_helper(policy.provider),
                )
            })
    }
    pub fn executable_for_helper(&self, provider: Provider) -> PathBuf {
        self.restore_current();
        let tool = self.active(provider);
        if tool.pin().is_err() || !self.meets_minimum(&tool.artifact).unwrap_or(false) {
            return tool.installation();
        }
        super::executable_for_helper(&tool.artifact, &tool.executable())
    }
    fn meets_minimum(&self, artifact: &Artifact) -> Result<bool, String> {
        let Some(minimum) = self.minimum_versions.get(&artifact.provider) else {
            return Ok(true);
        };
        let minimum = Version::parse(minimum).map_err(|_| "PROVIDER_INVALID_MINIMUM_VERSION")?;
        let version = Version::parse(&artifact.version).map_err(|_| "PROVIDER_INVALID_RELEASE")?;
        Ok(!version.cmp_precedence(&minimum).is_lt())
    }
    fn active(&self, provider: Provider) -> Arc<Installation> {
        self.upcoming
            .lock()
            .unwrap()
            .active
            .get(&provider)
            .unwrap_or(&self.tools[&provider])
            .clone()
    }
    fn target(&self, provider: Provider) -> Arc<Installation> {
        self.upcoming
            .lock()
            .unwrap()
            .targets
            .get(&provider)
            .unwrap_or(&self.tools[&provider])
            .clone()
    }
    pub async fn prepare(&self, provider: Provider, listener: Listener) -> Result<PathBuf, String> {
        self.restore_current();
        let active = self.active(provider);
        // A working copy never waits for its optional background replacement.
        let tool = if self.meets_minimum(&active.artifact)? && active.executable().is_file() {
            active
        } else {
            self.target(provider)
        };
        if !self.meets_minimum(&tool.artifact)? {
            return Err("PROVIDER_VERSION_BELOW_MINIMUM".into());
        }
        self.admission.select(
            tool.artifact.identity(),
            &self.data,
            &self.cache,
            tool.capacity(),
        )?;
        self.prepare_selected(tool, listener, false).await
    }
    async fn prepare_selected(
        &self,
        tool: Arc<Installation>,
        listener: Listener,
        background: bool,
    ) -> Result<PathBuf, String> {
        if !self.meets_minimum(&tool.artifact)? {
            return Err("PROVIDER_VERSION_BELOW_MINIMUM".into());
        }
        let progress = listener.clone();
        let executable = tool
            .prepare_request(
                Arc::new(move |event| {
                    if !matches!(event, Progress::Ready) {
                        progress(event);
                    }
                }),
                background,
            )
            .await?;
        {
            let mut state = self.upcoming.lock().unwrap();
            if tool.stopped.load(Ordering::Acquire) {
                return Err("PROVIDER_DOWNLOAD_INTERRUPTED".into());
            }
            let target = state
                .targets
                .get(&tool.artifact.provider)
                .unwrap_or(&self.tools[&tool.artifact.provider]);
            if Arc::ptr_eq(target, &tool) {
                let mut current = self.current_artifacts(&state);
                for artifact in &mut current {
                    if artifact.provider == tool.artifact.provider {
                        *artifact = tool.artifact.clone();
                    }
                }
                retention::record_current(&self.data, &current)?;
                state
                    .process_pins
                    .insert(tool.artifact.identity(), tool.clone());
                state.active.insert(tool.artifact.provider, tool);
            }
        }
        // Ready is observable only after the verified selection is persisted.
        listener(Progress::Ready);
        Ok(executable)
    }
    /// What installing `tool` still costs: the rest of its download and its unpacked tree.
    fn missing_bytes(tool: &Installation) -> u64 {
        if tool.executable().exists() {
            return 0;
        }
        transfer::remaining_bytes(&tool.artifact.source(), &tool.partial_path())
            .saturating_add(tool.artifact.installation_budget())
    }
    fn room_for(tool: &Installation, bytes: u64, background: bool) -> bool {
        [&tool.data, &tool.cache].into_iter().all(|path| {
            private_directory(path).is_ok()
                && tool
                    .capacity()
                    .map_or_else(|| disk::admission_bytes(path, background), Ok)
                    .is_ok_and(|free| free >= bytes.saturating_add(disk::RESERVE_BYTES))
        })
    }
    fn shortfall(tool: &Installation, bytes: u64) -> u64 {
        match tool.capacity() {
            Some(capacity) => bytes
                .saturating_add(disk::RESERVE_BYTES)
                .saturating_sub(capacity),
            None => disk::shortfall(&[&tool.data, &tool.cache], bytes),
        }
    }
    /// Whether every provider the user is signed in to is installed; nothing to resume otherwise.
    pub fn used_installed(&self) -> bool {
        (self.usage)()
            .into_iter()
            .all(|provider| self.active(provider).executable().exists())
    }
    /// Bytes `provider`'s installation still takes (the reserve aside), and where it writes.
    pub fn space_needed(&self, provider: Provider) -> (u64, [PathBuf; 2]) {
        let tool = self.target(provider);
        (
            Self::missing_bytes(&tool),
            [tool.data.clone(), tool.cache.clone()],
        )
    }
    /// Bytes of `provider`'s archive already on disk, and its full size; all of it once installed.
    pub fn download_progress(&self, provider: Provider) -> (u64, u64) {
        let tool = self.target(provider);
        let source = tool.artifact.source();
        if tool.executable().exists() {
            return (source.bytes, source.bytes);
        }
        let remaining = transfer::remaining_bytes(&source, &tool.partial_path());
        (source.bytes.saturating_sub(remaining), source.bytes)
    }
    /// Bytes to free before `provider`'s installation fits, judged as a user request.
    pub fn space_shortfall(&self, provider: Provider) -> u64 {
        let tool = self.target(provider);
        Self::shortfall(&tool, Self::missing_bytes(&tool))
    }
    /// Prepare the providers the user is signed in to (see `usage`), as an important use of the
    /// disk, in registry order while they fit; one that does not, or whose download fails, is
    /// returned with the reason. Any other provider waits until the user picks it. A provider
    /// that already has a working copy is only being UPDATED: that is attempted when it fits and
    /// is never an issue, since nothing the user can do is blocked by it.
    pub async fn prefetch(&self, listener: ProviderListener) -> Vec<(Provider, Shortage)> {
        let signed_in = (self.usage)();
        let mut short = Vec::new();
        let mut selected = Vec::new();
        let mut needed = 0u64;
        for policy in registry::PROVIDERS {
            if !signed_in.contains(&policy.provider) {
                continue;
            }
            let tool = self.target(policy.provider);
            let working = self.active(policy.provider).executable().exists();
            let cost = Self::missing_bytes(&tool);
            if Self::room_for(&tool, needed.saturating_add(cost), false) {
                needed = needed.saturating_add(cost);
                selected.push((tool, working));
            } else if !working {
                short.push((
                    tool.artifact.provider,
                    Shortage::Space(Self::shortfall(&tool, needed.saturating_add(cost))),
                ));
            }
        }
        let results =
            futures_util::future::join_all(selected.into_iter().map(|(tool, working)| {
                let provider = tool.artifact.provider;
                let each = listener.clone();
                let listener: Listener = Arc::new(move |progress| each(provider, progress));
                async move {
                    (
                        provider,
                        working,
                        self.prepare_selected(tool, listener, false).await,
                    )
                }
            }))
            .await;
        for (provider, working, result) in results {
            if let Err(error) = result {
                eprintln!("[crystal-native] provider startup preparation deferred: {error}");
                if working {
                    continue;
                }
                if error.contains("PROVIDER_INSUFFICIENT_SPACE") {
                    short.push((provider, Shortage::Space(self.space_shortfall(provider))));
                } else if error.contains("PROVIDER_DOWNLOAD_FAILED") {
                    short.push((provider, Shortage::Network));
                }
            }
        }
        short
    }
    /// Tests of the background installer (the path update prefetch takes): every provider, as
    /// an interruptible background preparation, all of them only when they fit.
    #[cfg(test)]
    pub(super) async fn prefetch_all_in_background(&self, listener: Listener) {
        let tools: Vec<_> = registry::PROVIDERS
            .iter()
            .map(|policy| self.target(policy.provider))
            .collect();
        let needed = tools.iter().fold(0u64, |sum, tool| {
            sum.saturating_add(Self::missing_bytes(tool))
        });
        if !tools.iter().all(|tool| Self::room_for(tool, needed, true)) {
            return;
        }
        for result in futures_util::future::join_all(
            tools
                .into_iter()
                .map(|tool| self.prepare_selected(tool, listener.clone(), true)),
        )
        .await
        {
            if let Err(error) = result {
                eprintln!("[crystal-native] provider background preparation deferred: {error}");
            }
        }
    }
    pub(super) async fn startup(&self, listener: ProviderListener) -> Vec<(Provider, Shortage)> {
        if self.startup_checked.swap(true, Ordering::AcqRel) {
            return Vec::new();
        }
        let current: Vec<_> = registry::PROVIDERS
            .iter()
            .map(|policy| self.active(policy.provider))
            .collect();
        let updates = futures_util::future::join_all(
            current.iter().map(|tool| releases::latest(&tool.artifact)),
        )
        .await;
        for result in updates {
            let result = result.and_then(|candidate| {
                candidate.map_or(Ok(()), |artifact| self.select_startup_update(artifact))
            });
            if let Err(error) = result {
                eprintln!("[crystal-native] optional provider startup update deferred: {error}");
            }
        }
        self.prefetch(listener).await
    }
    /// Preparation shares the current installer's disk, retry and verification owner.
    /// Future application catalogs do not change the running application's selection.
    pub(super) async fn prefetch_artifacts(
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
                    .chain(upcoming.active.values().map(|t| &t.artifact))
                    .chain(upcoming.targets.values().map(|t| &t.artifact))
                {
                    if artifact.same_slot(existing) && !artifact.compatible_payload(existing) {
                        return Err("PROVIDER_CATALOG_COLLISION".into());
                    }
                }
            }
            retention::record_future(&self.data, &artifacts)?;
            upcoming.needed = artifacts.iter().map(Artifact::identity).collect();
            for artifact in artifacts {
                if self.tools.values().any(|t| t.artifact == artifact) {
                    unchanged.push(artifact.provider);
                    continue;
                }
                let id = artifact.identity();
                let shared = self.shared_installation(&upcoming, &artifact);
                let tool = upcoming.installations.entry(id).or_insert_with(|| {
                    shared.unwrap_or_else(|| self.installation(artifact.clone()))
                });
                tool.pending_updates.fetch_add(1, Ordering::AcqRel);
                selected.push(PendingUpdate {
                    tool: tool.clone(),
                    artifact,
                });
            }
        }
        let (future, current) =
            futures_util::future::join(
                futures_util::future::join_all(selected.iter().map(|pending| async {
                    let executable = pending.tool.prepare_request(Arc::new(|_| {}), true).await?;
                    if pending.artifact != pending.tool.artifact {
                        // Reuse the install gate, but enforce any richer catalog metadata.
                        let artifact = pending.artifact.clone();
                        let verify_signer = pending.tool.verify_signer;
                        tauri::async_runtime::spawn_blocking(move || {
                            storage::validate_installation_ancestors(&executable, &artifact)?;
                            storage::validate(&executable, &artifact, verify_signer)
                        })
                        .await
                        .map_err(|_| "PROVIDER_VERIFICATION_FAILED")??;
                    }
                    Ok::<(), String>(())
                })),
                futures_util::future::join_all(unchanged.iter().map(|provider| {
                    self.tools[provider].prepare_request(current_ready.clone(), true)
                })),
            )
            .await;
        let result = future
            .into_iter()
            .chain(current.into_iter().map(|result| result.map(|_| ())))
            .collect::<Result<Vec<_>, _>>();
        drop(selected);
        let mut upcoming = self.upcoming.lock().unwrap();
        let needed: HashSet<_> = upcoming
            .needed
            .iter()
            .cloned()
            .chain(
                upcoming
                    .active
                    .values()
                    .chain(upcoming.targets.values())
                    .map(|tool| tool.artifact.identity()),
            )
            .collect();
        upcoming.installations.retain(|id, tool| {
            needed.contains(id) || tool.pending_updates.load(Ordering::Acquire) > 0
        });
        let in_flight = self
            .tools
            .values()
            .chain(upcoming.installations.values())
            .chain(upcoming.active.values())
            .chain(upcoming.targets.values())
            .map(|t| t.artifact.clone())
            .chain(
                upcoming
                    .process_pins
                    .values()
                    .map(|tool| tool.artifact.clone()),
            )
            .collect::<Vec<_>>();
        let _ = retention::cleanup(&self.data, &self.cache, &in_flight);
        result?;
        Ok(())
    }
    #[cfg(not(feature = "release-preview"))]
    pub fn prefetch_verified_update(app: &tauri::AppHandle, catalog: super::update::UpdateCatalog) {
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
                            super::notify_auth_ready(&ready_app);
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
    /// Disk admission shared with every other managed download of this app.
    pub fn admission(&self) -> Arc<admission::Admission> {
        self.admission.clone()
    }
    pub fn shutdown(&self) {
        // Registration checks the same lock, so app shutdown also covers a
        // future catalog accepted concurrently with the update installer.
        let upcoming = self.upcoming.lock().unwrap();
        for tool in upcoming.installations.values() {
            tool.shutdown();
        }
        for tool in upcoming.active.values().chain(upcoming.targets.values()) {
            tool.shutdown();
        }
        for tool in self.tools.values() {
            tool.shutdown();
        }
    }
    #[cfg(test)]
    pub(super) fn for_test_artifacts(
        root: &std::path::Path,
        artifacts: impl IntoIterator<Item = Artifact>,
    ) -> Self {
        let admission = Arc::new(admission::Admission::default());
        let owner = Self {
            upcoming: Arc::new(Mutex::new(Upcoming::default())),
            startup_checked: Arc::new(AtomicBool::new(false)),
            usage: Vec::new,
            minimum_versions: HashMap::new(),
            data: root.join("data"),
            cache: root.join("cache"),
            admission: admission.clone(),
            tools: artifacts
                .into_iter()
                .map(|artifact| {
                    (artifact.provider, {
                        let mut tool = Installation::for_test(root, artifact, u64::MAX);
                        tool.admission = admission.clone();
                        Arc::new(tool)
                    })
                })
                .collect(),
        };
        owner.restore_current();
        owner.cleanup_current();
        owner
    }

    #[cfg(test)]
    pub(super) fn with_test_minimum_version(mut self, provider: Provider, version: &str) -> Self {
        self.minimum_versions.insert(provider, version.to_owned());
        self
    }
}
