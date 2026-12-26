//! ACP agent installs: validated plans, digests and the agent store.
//!
//! The helper decides what to run (`plan`); this module installs it. Every value of a plan is
//! untrusted and re-validated by `plan::parse`. Agents live in their own store, separate from
//! the provider tools, with one folder per version so that a running conversation keeps its path
//! when a newer version is installed beside it.
pub mod archive;
pub(super) mod executable;
#[cfg(not(target_os = "macos"))]
mod pinned;
#[cfg(not(target_os = "macos"))]
pub(super) use pinned::pinned_registry;
#[cfg(target_os = "macos")]
pub mod npm;
pub mod plan;
#[cfg(target_os = "macos")]
mod store;

use crate::local_ai::LocalAiProcessState;
use crate::managed_downloads::{
    admission::Admission,
    disk::{private_directory, Staging},
    transfer::Stop,
    Progress,
};
use plan::{parse, AgentId, Plan, RegistryLaunch};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
#[cfg(target_os = "macos")]
use std::fs;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use tauri::{ipc::Channel, State};
#[cfg(target_os = "macos")]
use {
    crate::local_ai::{
        downloads::{
            retention::Running,
            transfer::{download_unpinned, UnpinnedSource},
        },
        node_runtime::NodeRuntime,
        provider_tools::releases::{production_source, MetadataSource},
    },
    crate::managed_downloads::locks,
    futures_util::future::BoxFuture,
    plan::{expected_digest, Expected, RelativeCmd, Version},
    std::{
        path::Path,
        time::{Duration, SystemTime},
    },
};

pub(super) const NOT_FOUND: &str = "LOCAL_AI_AGENT_NOT_FOUND";
const UNAVAILABLE: &str = "LOCAL_AI_AGENT_UNAVAILABLE";
const INTEGRITY_FAILED: &str = "LOCAL_AI_AGENT_INTEGRITY_FAILED";
const PLAN_INVALID: &str = "LOCAL_AI_AGENT_PLAN_INVALID";
#[cfg(target_os = "macos")]
const COMMAND_MISSING: &str = "LOCAL_AI_AGENT_COMMAND_MISSING";
const STORAGE_FAILED: &str = "LOCAL_AI_AGENT_STORAGE_FAILED";
#[cfg(target_os = "macos")]
const NPM_FAILED: &str = "LOCAL_AI_AGENT_NPM_FAILED";
#[cfg(target_os = "macos")]
const NPM_TIMED_OUT: &str = "LOCAL_AI_AGENT_NPM_TIMEOUT";
#[cfg(target_os = "macos")]
const AGENT_BUSY: &str = "LOCAL_AI_AGENT_BUSY";
const INTERRUPTED: &str = "PROVIDER_DOWNLOAD_INTERRUPTED";
/// What a registry archive may weigh on the wire.
#[cfg(target_os = "macos")]
const MAX_DOWNLOAD_BYTES: u64 = 1024 * 1024 * 1024;
/// Admission for an install whose size is not known yet: the download, its unpacked tree and
/// the room npm needs. `download_unpinned` narrows it once the archive states its length.
#[cfg(target_os = "macos")]
const INSTALL_RESERVATION: u64 = 512 * 1024 * 1024;
#[cfg(target_os = "macos")]
const NPM_TIMEOUT: Duration = Duration::from_secs(600);
/// The version the helper is told for a user's own program whose version is unknown.
#[cfg(target_os = "macos")]
const USER_VERSION: &str = "user";

/// How the helper starts the prepared program.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Runtime {
    Native,
    Node,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Source {
    Crystal,
    #[cfg(target_os = "macos")]
    User,
}

/// A prepared agent, as the helper's `agent-binaries` frame carries it.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Binding {
    pub path: PathBuf,
    pub runtime: Runtime,
    /// A user's own program without a known version is reported as `user`.
    pub version: String,
    pub source: Source,
    pub verified: bool,
    #[serde(rename = "registryLaunch", skip_serializing_if = "Option::is_none")]
    pub registry_launch: Option<RegistryLaunch>,
}

pub struct AcpAgents {
    data: PathBuf,
    cache: PathBuf,
    /// The shared Node runtime store: the majors installed there decide which npm trees stay.
    #[cfg(target_os = "macos")]
    node_store: PathBuf,
    admission: Arc<Admission>,
    /// One install of an agent at a time in this process; the file lock extends it to other apps.
    gates: Mutex<HashMap<AgentId, Arc<tokio::sync::Mutex<()>>>>,
    next_staging: AtomicU64,
    /// The installs in progress, so that `shutdown` can stop them.
    active: Mutex<HashMap<u64, Arc<Stop>>>,
    #[cfg(target_os = "macos")]
    groups: npm::Groups,
    stopped: AtomicBool,
    /// Which executables run right now; tests replace it.
    #[cfg(target_os = "macos")]
    running: Box<dyn Fn() -> Result<Running, String> + Send + Sync>,
}

/// An install's `Stop`, listed in `AcpAgents::active` while the install runs.
struct Active<'a> {
    owner: &'a AcpAgents,
    id: u64,
}
impl Drop for Active<'_> {
    fn drop(&mut self) {
        self.owner
            .active
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .remove(&self.id);
    }
}

/// A download in the cache, removed whatever becomes of the install.
#[cfg(target_os = "macos")]
struct Download(PathBuf);
#[cfg(target_os = "macos")]
impl Drop for Download {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}

#[cfg(target_os = "macos")]
enum Install<'a> {
    Binary {
        archive: &'a url::Url,
        sha256: Option<&'a str>,
        cmd: &'a RelativeCmd,
        registry_launch: Option<&'a RegistryLaunch>,
    },
    Npm {
        package: &'a plan::PackageName,
        registry_launch: Option<&'a RegistryLaunch>,
    },
}

impl AcpAgents {
    /// `roots` are the platform's data and cache directories, as for the Node runtime.
    pub fn new(roots: (PathBuf, PathBuf), admission: Arc<Admission>) -> Self {
        #[cfg(target_os = "macos")]
        let node_store = crate::local_ai::node_runtime::roots(roots.0.clone(), roots.1.clone()).0;
        let (data, cache) = super::target::store_roots(roots.0, roots.1, "acp-agents");
        Self {
            data,
            cache,
            #[cfg(target_os = "macos")]
            node_store,
            admission,
            gates: Mutex::new(HashMap::new()),
            next_staging: AtomicU64::new(0),
            active: Mutex::new(HashMap::new()),
            #[cfg(target_os = "macos")]
            groups: npm::Groups::default(),
            stopped: AtomicBool::new(false),
            #[cfg(target_os = "macos")]
            running: Box::new(Running::now),
        }
    }

    #[cfg(target_os = "macos")]
    pub(crate) fn installed_bindings(&self) -> Vec<(AgentId, Binding)> {
        store::installed(&self.data)
    }

    /// Stops the installs in progress, at app exit. npm runs in its own process group, which
    /// the async stop may not outlive the exit to terminate, so the groups are killed here.
    pub fn shutdown(&self) {
        self.stopped.store(true, Ordering::Release);
        for stop in self
            .active
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .values()
        {
            stop.stop();
        }
        #[cfg(target_os = "macos")]
        self.groups.kill_all();
    }

    fn register(&self, stop: &Arc<Stop>) -> Result<Active<'_>, String> {
        let id = self.next_staging.fetch_add(1, Ordering::Relaxed);
        self.active
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .insert(id, stop.clone());
        let active = Active { owner: self, id };
        if self.stopped.load(Ordering::Acquire) {
            return Err(INTERRUPTED.into());
        }
        Ok(active)
    }

    fn agent_dir(&self, agent: &AgentId) -> PathBuf {
        self.data.join(agent.registry_id())
    }

    fn gate(&self, agent: &AgentId) -> Arc<tokio::sync::Mutex<()>> {
        self.gates
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .entry(agent.clone())
            .or_default()
            .clone()
    }
}

#[cfg(target_os = "macos")]
impl AcpAgents {
    /// The runnable for `agent`. `plan` is what the helper answered; `None` means it had none
    /// (the registry is unreachable), and the newest installed version is bound instead.
    pub async fn prepare(
        &self,
        plan: Option<Plan>,
        agent: &AgentId,
        node: &NodeRuntime,
        metadata: &mut dyn MetadataSource,
        notify: &(dyn Fn(Progress) + Sync),
    ) -> Result<Binding, String> {
        let planned = match &plan {
            Some(
                Plan::User { agent, .. } | Plan::Binary { agent, .. } | Plan::Npm { agent, .. },
            ) => Some(agent),
            None => None,
        };
        if planned.is_some_and(|planned| planned != agent) {
            return Err(PLAN_INVALID.into());
        }
        let gate = self.gate(agent);
        let _gate = gate.lock().await;
        let agent_dir = self.agent_dir(agent);
        let binding = match plan {
            None => {
                let (version, binding) = store::newest(&agent_dir).ok_or(UNAVAILABLE)?;
                stamp_used(&agent_dir, &version);
                binding
            }
            Some(Plan::User { path, version, .. }) => user_binding(path, version)?,
            Some(Plan::Binary {
                version,
                archive,
                sha256,
                cmd,
                registry_launch,
                ..
            }) => {
                let install = Install::Binary {
                    archive: &archive,
                    sha256: sha256.as_deref(),
                    cmd: &cmd,
                    registry_launch: registry_launch.as_ref(),
                };
                let installed = self
                    .ensure(agent, &version, install, node, metadata, notify)
                    .await;
                self.or_installed(installed, &agent_dir)?
            }
            Some(Plan::Npm {
                version,
                package,
                registry_launch,
                ..
            }) => {
                let install = Install::Npm {
                    package: &package,
                    registry_launch: registry_launch.as_ref(),
                };
                let installed = self
                    .ensure(agent, &version, install, node, metadata, notify)
                    .await;
                self.or_installed(installed, &agent_dir)?
            }
        };
        Ok(binding)
    }

    /// Decision 9: when the download or npm cannot be reached, the newest installed version
    /// is bound instead. A failed integrity check, an unsafe archive or a stop is never covered.
    fn or_installed(
        &self,
        installed: Result<Binding, String>,
        agent_dir: &Path,
    ) -> Result<Binding, String> {
        let error = match installed {
            Ok(binding) => return Ok(binding),
            Err(error) => error,
        };
        let unreachable = ["PROVIDER_DOWNLOAD_FAILED", NPM_FAILED, NPM_TIMED_OUT]
            .iter()
            .any(|code| error.starts_with(code));
        match store::newest(agent_dir) {
            Some((version, binding)) if unreachable => {
                stamp_used(agent_dir, &version);
                Ok(binding)
            }
            _ => Err(error),
        }
    }

    async fn ensure(
        &self,
        agent: &AgentId,
        planned: &Version,
        install: Install<'_>,
        node: &NodeRuntime,
        metadata: &mut dyn MetadataSource,
        notify: &(dyn Fn(Progress) + Sync),
    ) -> Result<Binding, String> {
        let agent_dir = self.agent_dir(agent);
        let version = planned.as_str();
        let registry_launch = match &install {
            Install::Binary {
                registry_launch, ..
            }
            | Install::Npm {
                registry_launch, ..
            } => *registry_launch,
        };
        let target = store::tree(&agent_dir, version, matches!(install, Install::Npm { .. }));
        let installed = || {
            store::bound(&target, version).filter(|_| match &install {
                Install::Npm { package, .. } => npm::dependencies_ready(&target, package, planned),
                Install::Binary { .. } => true,
            })
        };
        if let Some(binding) = installed()
            .filter(|binding| binding.registry_launch.is_some() || registry_launch.is_none())
        {
            stamp_used(&agent_dir, version);
            return Ok(binding);
        }
        // Another app may be installing this agent: wait for it, then look again.
        let (data, name) = (self.data.clone(), store::lock_name(agent.registry_id()));
        let _lock =
            tauri::async_runtime::spawn_blocking(move || locks::lock(&data, &name, libc::LOCK_EX))
                .await
                .map_err(|_| STORAGE_FAILED)??
                .ok_or(STORAGE_FAILED)?;
        if let Some(mut binding) = installed() {
            if let Some(launch) = registry_launch.filter(|_| binding.registry_launch.is_none()) {
                store::record_registry_launch(&target, launch)?;
                binding.registry_launch = Some(launch.clone());
            }
            stamp_used(&agent_dir, version);
            return Ok(binding);
        }

        private_directory(&self.data)?;
        private_directory(&self.cache)?;
        private_directory(&agent_dir)?;
        let stop = Arc::new(Stop::new());
        let _active = self.register(&stop)?;
        let reservation = self
            .admission
            .reserve(
                format!("acp-agent:{}", agent.registry_id()),
                INSTALL_RESERVATION,
                &self.data,
                &self.cache,
                None,
                stop.clone(),
                false,
            )
            .await?;
        let staging = Staging(agent_dir.join(format!(
            ".staging-{}-{}",
            std::process::id(),
            self.next_staging.fetch_add(1, Ordering::Relaxed)
        )));
        private_directory(&staging.0)?;

        let (executable, runtime, verified) = match install {
            Install::Binary {
                archive,
                sha256,
                cmd,
                ..
            } => {
                let expected = expected_digest(archive, sha256, metadata).await;
                let download = Download(self.cache.join(format!(
                    "{}-{version}-{}-{}.download",
                    agent.registry_id(),
                    std::process::id(),
                    self.next_staging.fetch_add(1, Ordering::Relaxed)
                )));
                let digest = download_unpinned(
                    &UnpinnedSource {
                        url: archive.as_str(),
                        max_bytes: MAX_DOWNLOAD_BYTES,
                    },
                    &download.0,
                    None,
                    &reservation,
                    &stop,
                    notify,
                )
                .await?;
                notify(Progress::Verifying);
                if matches!(&expected, Expected::Digest(wanted) if *wanted != digest) {
                    return Err(INTEGRITY_FAILED.into());
                }
                let (file, root, cmd) = (download.0.clone(), staging.0.clone(), cmd.clone());
                let executable = tauri::async_runtime::spawn_blocking(move || {
                    let kind = archive::sniff(&file)?;
                    archive::extract(&file, kind, &root, &cmd, archive::Limits::AGENT)
                })
                .await
                .map_err(|_| STORAGE_FAILED)??;
                (
                    executable,
                    Runtime::Native,
                    matches!(expected, Expected::Digest(_)),
                )
            }
            Install::Npm { package, .. } => {
                let node = node.ready().await?;
                notify(Progress::Installing);
                let home = crate::node_helper::home().ok_or(STORAGE_FAILED)?;
                let npm_cache = self.cache.join("npm-cache");
                private_directory(&npm_cache)?;
                npm::install_registered(
                    &npm::NpmInstall {
                        node: &node,
                        prefix: &staging.0,
                        cache: &npm_cache,
                        home: &home,
                        package,
                        version: planned,
                        timeout: NPM_TIMEOUT,
                    },
                    &stop,
                    &self.groups,
                )
                .await?;
                notify(Progress::Verifying);
                if !npm::dependencies_ready(&staging.0, package, planned) {
                    return Err(COMMAND_MISSING.into());
                }
                let (prefix, package) = (staging.0.clone(), package.clone());
                let executable =
                    tauri::async_runtime::spawn_blocking(move || npm::runnable(&prefix, &package))
                        .await
                        .map_err(|_| STORAGE_FAILED)??;
                (executable, Runtime::Node, false)
            }
        };

        // The tree is complete: describe it, then put it in place in one rename.
        let relative = executable
            .strip_prefix(fs::canonicalize(&staging.0).map_err(|_| STORAGE_FAILED)?)
            .map_err(|_| COMMAND_MISSING)?
            .to_str()
            .ok_or(COMMAND_MISSING)?
            .to_owned();
        store::write_receipt(
            &staging.0,
            &store::Receipt {
                executable: relative,
                runtime,
                verified,
                version: version.to_owned(),
                node_major: (runtime == Runtime::Node).then(crate::local_ai::node_runtime::major),
                registry_launch: registry_launch.cloned(),
            },
        )?;
        let version_dir = agent_dir.join(version);
        private_directory(&version_dir)?;
        if fs::symlink_metadata(&target).is_ok() {
            // An earlier install that never completed, one whose files were damaged, or one
            // for another Node major. Another Crystal app may be running from it: never
            // delete what an executable runs from, and when that cannot be told, do not guess.
            if (self.running)()?.runs_from(&target) {
                return Err(AGENT_BUSY.into());
            }
            fs::remove_dir_all(&target).map_err(crate::local_ai::downloads::disk::io_error)?;
        }
        fs::rename(&staging.0, &target).map_err(crate::local_ai::downloads::disk::io_error)?;
        fs::File::open(&version_dir)
            .and_then(|directory| directory.sync_all())
            .map_err(crate::local_ai::downloads::disk::io_error)?;
        stamp_used(&agent_dir, version);
        store::bound(&target, version).ok_or_else(|| COMMAND_MISSING.to_owned())
    }

    /// Decision 10, once at startup (see `lib.rs`).
    pub fn sweep(&self, running: &Running, now: SystemTime) -> Result<(), String> {
        if !self.data.is_dir() {
            return Ok(());
        }
        let runtimes = crate::local_ai::node_runtime::installed_majors(&self.node_store);
        store::sweep(&self.data, &self.cache, running, &runtimes, now)
    }
}

/// Records the use of an installed version. A failed stamp only makes the sweep less informed:
/// the install itself is good, so it is reported and the version is bound anyway.
#[cfg(target_os = "macos")]
fn stamp_used(agent_dir: &Path, version: &str) {
    if let Err(error) = store::touch_used(agent_dir, version, SystemTime::now()) {
        eprintln!("[crystal-native] ACP agent use not recorded: {error}");
    }
}

/// A program the user already has. It is not downloaded or verified by Crystal.
#[cfg(target_os = "macos")]
fn user_binding(path: PathBuf, version: Option<String>) -> Result<Binding, String> {
    if !path.is_absolute() || !executable::runnable(&path) {
        return Err(COMMAND_MISSING.into());
    }
    Ok(Binding {
        path,
        runtime: Runtime::Native,
        version: version.unwrap_or_else(|| USER_VERSION.into()),
        source: Source::User,
        verified: false,
        registry_launch: None,
    })
}

/// The helper's answer to `agent-install-plan`: its plan (validated here, never trusted), or
/// `None` when the helper has none to give (`UNAVAILABLE`: the registry is unreachable or
/// nothing is installable on this Mac), which falls back to what is already installed.
fn plan_from_reply(reply: &Value) -> Result<Option<Plan>, String> {
    match reply["kind"].as_str() {
        Some("agent-install-plan-result") => parse(&reply["plan"]).map(Some),
        // The helper has no NOT_FOUND code: an unknown or hidden agent is a protocol error.
        Some("error") => match reply["code"].as_str() {
            Some("UNAVAILABLE") => Ok(None),
            Some("INVALID_PROTOCOL") => Err(NOT_FOUND.into()),
            _ => Err("LOCAL_AI_UNAVAILABLE".into()),
        },
        _ => Err("LOCAL_AI_INVALID_RESPONSE".into()),
    }
}

#[tauri::command]
pub async fn local_ai_prepare_agent(
    agent_id: String,
    channel: Channel<Progress>,
    state: State<'_, LocalAiProcessState>,
    agents: State<'_, AcpAgents>,
    app: tauri::AppHandle,
) -> Result<(), String> {
    let agent = AgentId::new(&agent_id).map_err(|_| NOT_FOUND.to_owned())?;
    // Raw: the helper's error code decides between "no plan" and "no such agent".
    let reply = state
        .request_raw(json!({"kind":"agent-install-plan","agentId":agent.as_str()}))
        .await?;
    let plan = plan_from_reply(&reply)?;
    let notify = |progress| {
        let _ = channel.send(progress);
    };
    #[cfg(target_os = "macos")]
    let binding = {
        use tauri::Manager;
        let node = app.state::<NodeRuntime>();
        agents
            .prepare(plan, &agent, &node, &mut Production(None), &notify)
            .await?
    };
    #[cfg(not(target_os = "macos"))]
    let binding = {
        use tauri::Manager;
        if !app.state::<super::LocalAiBundle>().0 {
            return Err(UNAVAILABLE.into());
        }
        agents.prepare_pinned(plan, &agent, &notify).await?
    };
    state.bind_agent(&agent, &binding).await?;
    // Ready means the helper holds the binding.
    let _ = channel.send(Progress::Ready);
    Ok(())
}

/// The production metadata reader, built when a plan first needs release metadata (only a
/// binary archive does).
#[cfg(target_os = "macos")]
struct Production(Option<Box<dyn MetadataSource>>);
#[cfg(target_os = "macos")]
impl MetadataSource for Production {
    fn read(&mut self, url: String, limit: usize) -> BoxFuture<'_, Result<Vec<u8>, String>> {
        if self.0.is_none() {
            match production_source() {
                Ok(source) => self.0 = Some(Box::new(source)),
                Err(error) => return Box::pin(async move { Err(error) }),
            }
        }
        self.0.as_mut().expect("built above").read(url, limit)
    }
}

#[cfg(all(test, target_os = "macos"))]
mod tests;
