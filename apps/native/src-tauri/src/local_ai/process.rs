use std::collections::HashMap;
#[cfg(all(test, target_os = "macos"))]
use std::fs;
use std::io::{Read, Write};
#[cfg(all(test, target_os = "macos"))]
use std::os::unix::process::CommandExt;
use std::path::{Path, PathBuf};
#[cfg(all(test, target_os = "macos"))]
use std::process::Command;
use std::process::{Child, ChildStdin, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::time::Duration;
#[cfg(all(test, target_os = "macos"))]
use std::time::Instant;

use serde_json::{json, Value};
#[cfg(all(test, target_os = "macos"))]
use sha2::{Digest, Sha256};
use tauri::ipc::Channel;

use super::protocol::{validate_frame, FrameDecoder, MAX_FRAME_BYTES};
#[cfg(all(test, target_os = "macos"))]
use crate::node_helper::stop_child;
use crate::node_helper::{self as launch, retire_child, Retirement};

fn verify_manifest(root: &Path) -> Result<(), String> {
    launch::Bundle::Agent.verify(root)
}

enum Pending {
    /// One reply; a helper `error` becomes a native error code.
    Single(mpsc::Sender<Result<Value, String>>),
    /// One reply passed through as the helper's payload, its error code included.
    Raw(mpsc::Sender<Result<Value, String>>),
    /// Every frame of the request, until a terminal one (see `is_terminal`).
    Stream(Channel<Value>),
    /// A request native made on its own (the principal replayed into a respawned helper),
    /// whose one reply nobody waits for.
    Discard,
}

#[derive(Default)]
struct Inner {
    generation: u64,
    editor_diagnostics: Arc<Mutex<super::editor_diagnostics::Tracker>>,
    child: Option<Child>,
    #[cfg(windows)]
    job: Option<std::os::windows::io::OwnedHandle>,
    /// Its own lock, so a large frame being written never holds up routing.
    stdin: Option<Arc<Mutex<ChildStdin>>>,
    pending: HashMap<String, Pending>,
    /// The principal the helper was last bound to. A helper that exits loses its binding, so a
    /// respawn is bound to it again before any other frame reaches the new process.
    principal: Option<String>,
}

struct ProcessLaunch {
    root: PathBuf,
    data: PathBuf,
    providers: super::provider_tools::ProviderTools,
    node: super::node_runtime::NodeRuntime,
}

pub struct LocalAiProcessState {
    launch: Arc<ProcessLaunch>,
    inner: Arc<Mutex<Inner>>,
    // Always acquire lifecycle before inner. It spans spawn/teardown, while
    // inner remains available to readers and request routing during process I/O.
    lifecycle: Arc<Mutex<()>>,
    next_request: AtomicU64,
    principal_binding: tokio::sync::Mutex<()>,
    binary_refresh: tokio::sync::Mutex<()>,
    /// Installed agents and agents prepared during this app run, replayed to a restarted helper.
    agents: Mutex<AgentBindings>,
}

#[derive(Default)]
struct AgentBindings {
    bindings: serde_json::Map<String, Value>,
    /// The agent ids in the order they were last bound, oldest first.
    order: std::collections::VecDeque<String>,
    /// Bumped by every change, so a delivery can tell whether it is current.
    revision: u64,
    /// The helper generation and revision the helper last acknowledged.
    delivered: Option<(u64, u64)>,
}

/// The most agents remembered for a restarted helper; the helper's own `AgentBinaries` holds
/// the same number, evicting the least recently bound.
const MAX_AGENT_BINDINGS: usize = 256;

impl AgentBindings {
    fn bind(&mut self, agent: &str, binding: Value) {
        self.order.retain(|known| known != agent);
        self.order.push_back(agent.to_owned());
        self.bindings.insert(agent.to_owned(), binding);
        while self.order.len() > MAX_AGENT_BINDINGS {
            if let Some(oldest) = self.order.pop_front() {
                self.bindings.remove(&oldest);
            }
        }
        self.revision += 1;
    }
}

fn lock(inner: &Arc<Mutex<Inner>>) -> std::sync::MutexGuard<'_, Inner> {
    inner.lock().unwrap_or_else(|error| error.into_inner())
}

fn observe_editor<R>(
    inner: &Arc<Mutex<Inner>>,
    observe: impl FnOnce(&mut super::editor_diagnostics::Tracker) -> R,
) -> R {
    let diagnostics = { lock(inner).editor_diagnostics.clone() };
    let (result, logs) = {
        let mut diagnostics = diagnostics
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        let result = observe(&mut diagnostics);
        let mut logs = diagnostics.take_logs();
        if !logs.is_empty() {
            let snapshot = diagnostics.reader_snapshot();
            for log in &mut logs {
                if log["source"] == "crystal.editor-request-transport" {
                    log["reader"] = snapshot.clone();
                }
            }
        }
        (result, logs)
    };
    // Stderr is never written with the process, diagnostic, or helper stdin lock held.
    for log in logs {
        eprintln!("{log}");
    }
    result
}

fn fail_pending(
    inner: &Arc<Mutex<Inner>>,
    lifecycle: &Arc<Mutex<()>>,
    code: &str,
    generation: Option<u64>,
    retirement: Retirement,
) {
    let _lifecycle = lifecycle.lock().unwrap_or_else(|error| error.into_inner());
    let mut state = lock(inner);
    if generation.is_some_and(|generation| generation != state.generation) {
        return;
    }
    // Retire the reader immediately, but keep the lifecycle barrier until the
    // old helper has been stopped and reaped. A replacement cannot overlap it.
    state.generation = state.generation.wrapping_add(1);
    for (request_id, pending) in state.pending.drain() {
        match pending {
            Pending::Single(sender) | Pending::Raw(sender) => {
                let _ = sender.send(Err(code.to_owned()));
            }
            Pending::Discard => {}
            Pending::Stream(channel) => {
                let _ = channel.send(json!({"version":1,"requestId":request_id,"sequence":0,"payload":{"kind":"error","code":"UNAVAILABLE"}}));
            }
        }
    }
    // Keep ownership through graceful shutdown, then reap any surviving CLI.
    #[cfg(windows)]
    let _job = state.job.take();
    let child = state.child.take();
    if child.is_some() {
        state.stdin.take();
    }
    drop(state);
    observe_editor(inner, |diagnostics| diagnostics.retire_all());
    if let Some(child) = child {
        retire_child(child, retirement);
    }
}

/// Frames after which the helper sends nothing more for a request.
fn is_terminal(payload: &Value) -> bool {
    matches!(
        payload["kind"].as_str(),
        Some("error" | "agent-rpc-end" | "document-subscription-end")
    ) || (payload["kind"] == "publication"
        && payload["publication"]["event"]["kind"] == "completed")
}

fn route_frame(inner: &Arc<Mutex<Inner>>, generation: u64, frame: Value) -> Result<(), String> {
    let id = frame["requestId"]
        .as_str()
        .ok_or("LOCAL_AI_INVALID_FRAME")?
        .to_owned();
    let kind = frame["payload"]["kind"]
        .as_str()
        .ok_or("LOCAL_AI_INVALID_FRAME")?
        .to_owned();
    let mut state = lock(inner);
    if generation != state.generation {
        return Ok(());
    }
    if let Pending::Stream(channel) = state
        .pending
        .get(&id)
        .ok_or("LOCAL_AI_UNCORRELATED_FRAME")?
    {
        let channel = channel.clone();
        let token = frame["payload"]["requestToken"].as_str().map(str::to_owned);
        let terminal = is_terminal(&frame["payload"]);
        if terminal {
            state.pending.remove(&id);
        }
        // Only this reader routes, so a request's frames stay in order without the lock,
        // and a large frame's delivery holds up no writer.
        drop(state);
        observe_editor(inner, |diagnostics| {
            if kind == "editor-request" {
                diagnostics.received(generation, &id, &frame["payload"]);
            }
            if kind == "editor-request-cancel" {
                diagnostics.cancel(&frame["payload"]);
            }
            if terminal {
                diagnostics.retire_subscription(&id, "subscription-ended");
            }
        });
        let delivered = channel
            .send(frame)
            .map_err(|_| "LOCAL_AI_CHANNEL_CLOSED".to_owned());
        if kind == "editor-request" {
            if let Some(token) = token {
                if lock(inner).generation == generation {
                    observe_editor(inner, |diagnostics| {
                        if delivered.is_ok() {
                            diagnostics.stage(&token, "channel-dispatched");
                        } else {
                            diagnostics.finish(&token, "channel-failed");
                        }
                    });
                }
            }
        }
        return delivered;
    }
    if frame["sequence"] != 0 {
        return Err("LOCAL_AI_FRAME_ORDER".into());
    }
    match state.pending.remove(&id) {
        Some(Pending::Single(sender)) => {
            let result = if kind == "error" {
                match frame["payload"]["code"].as_str() {
                    Some("AUTH_STORE_UNAVAILABLE") => Err("LOCAL_AI_AUTH_STORE_UNAVAILABLE".into()),
                    Some("AUTH_FAILED") => Err("LOCAL_AI_AUTH_FAILED".into()),
                    _ => Err("LOCAL_AI_UNAVAILABLE".into()),
                }
            } else {
                Ok(frame["payload"].clone())
            };
            let _ = sender.send(result);
        }
        Some(Pending::Raw(sender)) => {
            let _ = sender.send(Ok(frame["payload"].clone()));
        }
        Some(Pending::Discard) => {}
        _ => unreachable!("only single replies remain"),
    }
    Ok(())
}

fn read_stdout(
    inner: Arc<Mutex<Inner>>,
    lifecycle: Arc<Mutex<()>>,
    generation: u64,
    mut output: impl Read,
) {
    let mut decoder = FrameDecoder::new();
    let mut chunk = vec![0u8; 256 * 1024];
    loop {
        observe_editor(&inner, |diagnostics| {
            diagnostics.reader_progress(generation, "read", 0, decoder.buffered_bytes(), 0, false)
        });
        match output.read(&mut chunk) {
            Ok(0) => break,
            Ok(n) => {
                observe_editor(&inner, |diagnostics| {
                    diagnostics.reader_progress(
                        generation,
                        "decode",
                        n,
                        decoder.buffered_bytes().saturating_add(n),
                        0,
                        false,
                    )
                });
                match decoder.push(&chunk[..n]) {
                    Ok(frames) => {
                        observe_editor(&inner, |diagnostics| {
                            diagnostics.reader_progress(
                                generation,
                                "route",
                                0,
                                decoder.buffered_bytes(),
                                frames.len(),
                                false,
                            )
                        });
                        for frame in frames {
                            if route_frame(&inner, generation, frame).is_err() {
                                fail_pending(
                                    &inner,
                                    &lifecycle,
                                    "LOCAL_AI_INVALID_FRAME",
                                    Some(generation),
                                    Retirement::Failed,
                                );
                                return;
                            }
                            observe_editor(&inner, |diagnostics| {
                                diagnostics.reader_progress(
                                    generation,
                                    "route",
                                    0,
                                    decoder.buffered_bytes(),
                                    0,
                                    true,
                                )
                            });
                        }
                    }
                    Err(_) => {
                        fail_pending(
                            &inner,
                            &lifecycle,
                            "LOCAL_AI_INVALID_FRAME",
                            Some(generation),
                            Retirement::Failed,
                        );
                        return;
                    }
                }
            }
            Err(_) => break,
        }
    }
    let _ = decoder.finish();
    fail_pending(
        &inner,
        &lifecycle,
        "LOCAL_AI_PREMATURE_EOF",
        Some(generation),
        Retirement::Failed,
    );
}

impl LocalAiProcessState {
    pub fn new(
        root: PathBuf,
        data: PathBuf,
        providers: super::provider_tools::ProviderTools,
        node: super::node_runtime::NodeRuntime,
    ) -> Self {
        Self {
            launch: Arc::new(ProcessLaunch {
                root,
                data,
                providers,
                node,
            }),
            inner: Default::default(),
            lifecycle: Arc::new(Mutex::new(())),
            next_request: AtomicU64::new(1),
            principal_binding: tokio::sync::Mutex::new(()),
            binary_refresh: tokio::sync::Mutex::new(()),
            agents: Mutex::new(AgentBindings::default()),
        }
    }

    async fn ensure(&self) -> Result<(), String> {
        if lock(&self.inner).child.is_some() {
            return Ok(());
        }
        // A first launch waits for the Node runtime the startup prefetch is installing.
        let node = self.launch.node.ready().await?;
        let launch = self.launch.clone();
        let inner = self.inner.clone();
        let lifecycle = self.lifecycle.clone();
        tauri::async_runtime::spawn_blocking(move || launch.ensure(&inner, &lifecycle, &node))
            .await
            .map_err(|_| "LOCAL_AI_EXECUTOR_UNAVAILABLE".to_owned())?
    }

    pub fn shutdown(&self) {
        fail_pending(
            &self.inner,
            &self.lifecycle,
            "LOCAL_AI_UNAVAILABLE",
            None,
            Retirement::Graceful,
        );
    }

    pub async fn shutdown_async(&self) -> Result<(), String> {
        let inner = self.inner.clone();
        let lifecycle = self.lifecycle.clone();
        tauri::async_runtime::spawn_blocking(move || {
            fail_pending(
                &inner,
                &lifecycle,
                "LOCAL_AI_UNAVAILABLE",
                None,
                Retirement::Graceful,
            );
        })
        .await
        .map_err(|_| "LOCAL_AI_EXECUTOR_UNAVAILABLE".to_owned())
    }

    /// Both native agent hosts bind the same helper. Keep retirement, acknowledgement
    /// and publication in order, even when both hosts detach simultaneously.
    pub(super) async fn begin_binding(
        &self,
        principal: Option<&str>,
    ) -> (tokio::sync::MutexGuard<'_, ()>, bool) {
        let binding = self.principal_binding.lock().await;
        let mut inner = lock(&self.inner);
        let changing = inner.principal.as_deref() != principal;
        if changing {
            // A restart while switching accounts must never replay the prior account.
            inner.principal = None;
        }
        (binding, changing)
    }

    /// Records the principal a `bind-principal` request bound, for replay into a respawned helper.
    pub(super) fn note_principal(&self, principal: Option<String>) {
        lock(&self.inner).principal = principal;
    }

    pub(super) fn request_id(&self) -> String {
        format!(
            "native-{}-{}",
            std::process::id(),
            self.next_request.fetch_add(1, Ordering::Relaxed)
        )
    }

    pub(super) fn editor_observation(&self, value: &Value) {
        observe_editor(&self.inner, |diagnostics| diagnostics.observation(value));
    }
    pub(super) fn editor_response_entered(&self, token: &str) {
        observe_editor(&self.inner, |diagnostics| {
            diagnostics.stage(token, "response-command")
        });
    }

    fn write(&self, frame: &Value) -> Result<(), String> {
        validate_frame(frame)?;
        let encoded = serde_json::to_vec(frame).map_err(|_| "LOCAL_AI_INVALID_FRAME")?;
        let editor_token = if frame["payload"]["kind"] == "editor-response" {
            frame["payload"]["requestToken"].as_str()
        } else {
            None
        };
        self.write_encoded(encoded, editor_token)
    }

    /// One encoded frame (without its newline) onto the helper's stdin.
    fn write_encoded(
        &self,
        mut encoded: Vec<u8>,
        editor_token: Option<&str>,
    ) -> Result<(), String> {
        if encoded.len() > MAX_FRAME_BYTES {
            return Err("LOCAL_AI_FRAME_TOO_LARGE".into());
        }
        encoded.push(b'\n');
        let stdin = lock(&self.inner)
            .stdin
            .clone()
            .ok_or("LOCAL_AI_UNAVAILABLE")?;
        let write_progress = editor_token.and_then(|token| {
            observe_editor(&self.inner, |diagnostics| diagnostics.write_wait(token))
        });
        let mut stdin = stdin.lock().unwrap_or_else(|error| error.into_inner());
        // Atomic only while holding stdin: no lock inversion with principal replay.
        if let Some(progress) = &write_progress {
            progress.acquired();
        }
        let result = stdin
            .write_all(&encoded)
            .map_err(|_| "LOCAL_AI_IO_FAILED".to_owned());
        drop(stdin);
        if let Some(token) = editor_token {
            observe_editor(&self.inner, |diagnostics| {
                diagnostics.stage(token, "helper-written")
            });
        }
        result
    }

    pub(super) async fn refresh_provider_binaries(&self) -> Result<(), String> {
        self.refresh_selected_provider(None).await
    }

    async fn refresh_selected_provider(
        &self,
        provider: Option<super::provider_tools::Provider>,
    ) -> Result<(), String> {
        // Verify and deliver in order: a slow older snapshot must never
        // overwrite bindings acknowledged for a newer selection.
        let _refresh = self.binary_refresh.lock().await;
        let launch = self.launch.clone();
        let payload = tauri::async_runtime::spawn_blocking(move || {
            let mut bindings: serde_json::Map<String, Value> = launch
                .providers
                .helper_bindings(provider)
                .map(|(id, _, binary)| (id.to_owned(), json!(binary)))
                .collect();
            bindings.insert("kind".into(), json!("provider-binaries"));
            Value::Object(bindings)
        })
        .await
        .map_err(|_| "LOCAL_AI_EXECUTOR_UNAVAILABLE".to_owned())?;
        let result = self.request_frame(payload).await?;
        if result["kind"] != "ok" {
            return Err("LOCAL_AI_INVALID_RESPONSE".into());
        }
        // Agents ride along but never decide whether Claude and Codex are usable.
        if let Err(error) = self.deliver_agent_bindings().await {
            eprintln!("[crystal-native] agent bindings not delivered: {error}");
        }
        Ok(())
    }

    /// Remembers a prepared agent for this app run and tells the helper.
    pub(super) async fn bind_agent(
        &self,
        agent: &super::acp_agents::plan::AgentId,
        binding: &super::acp_agents::Binding,
    ) -> Result<(), String> {
        // Ordered with the provider refreshes: a later delivery never overtakes an earlier one.
        let _refresh = self.binary_refresh.lock().await;
        {
            let mut agents = self
                .agents
                .lock()
                .unwrap_or_else(|error| error.into_inner());
            agents.bind(agent.as_str(), json!(binding));
        }
        self.deliver_agent_bindings().await
    }

    /// Seeds the helper bindings at app startup, before any request can prepare an agent.
    #[cfg(target_os = "macos")]
    pub(crate) fn restore_installed_agents(
        &self,
        bindings: Vec<(super::acp_agents::plan::AgentId, super::acp_agents::Binding)>,
    ) {
        let mut agents = self
            .agents
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        for (agent, binding) in bindings {
            agents.bind(agent.as_str(), json!(binding));
        }
    }

    /// Sends the agent bindings unless this helper already holds the current ones: a helper
    /// that restarted has lost them. The caller holds `binary_refresh`.
    async fn deliver_agent_bindings(&self) -> Result<(), String> {
        self.ensure().await?;
        let generation = lock(&self.inner).generation;
        let (payload, revision) = {
            let agents = self
                .agents
                .lock()
                .unwrap_or_else(|error| error.into_inner());
            if agents.bindings.is_empty() || agents.delivered == Some((generation, agents.revision))
            {
                return Ok(());
            }
            (
                json!({"kind":"agent-binaries","agents":agents.bindings}),
                agents.revision,
            )
        };
        let result = self.request_frame(payload).await?;
        if result["kind"] != "ok" {
            return Err("LOCAL_AI_INVALID_RESPONSE".into());
        }
        self.agents
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .delivered = Some((generation, revision));
        Ok(())
    }

    pub async fn request(&self, payload: Value) -> Result<Value, String> {
        if payload["kind"] == "agent-catalog" {
            let _refresh = self.binary_refresh.lock().await;
            if let Err(error) = self.deliver_agent_bindings().await {
                eprintln!("[crystal-native] agent bindings not delivered: {error}");
            }
        } else if payload["kind"] == "discover"
            || (payload["kind"] == "provider-connect" && payload["request"]["action"] == "start")
        {
            let provider = payload
                .get("provider")
                .map(|value| {
                    serde_json::from_value(value.clone())
                        .map_err(|_| "LOCAL_AI_UNKNOWN_PROVIDER".to_owned())
                })
                .transpose()?;
            self.refresh_selected_provider(provider).await?;
        }
        self.request_frame(payload).await
    }

    async fn request_frame(&self, payload: Value) -> Result<Value, String> {
        self.request_with(payload, false).await
    }

    /// One request whose reply is the helper's payload as sent, an `error` and its code included.
    pub async fn request_raw(&self, payload: Value) -> Result<Value, String> {
        self.request_with(payload, true).await
    }

    /// The editor's document for the helper, from the raw body the window sent. The reply is
    /// the helper's payload as sent, an `error` and its code included.
    pub async fn open_document(&self, body: &[u8]) -> Result<Value, String> {
        self.ensure().await?;
        let request_id = self.request_id();
        let frame = document_open_frame(&request_id, body)?;
        let (sender, receiver) = mpsc::channel();
        lock(&self.inner)
            .pending
            .insert(request_id.clone(), Pending::Raw(sender));
        if let Err(error) = self.write_encoded(frame, None) {
            lock(&self.inner).pending.remove(&request_id);
            return Err(error);
        }
        tauri::async_runtime::spawn_blocking(move || {
            receiver
                .recv_timeout(Duration::from_secs(120))
                .map_err(|_| "LOCAL_AI_TIMEOUT".to_owned())
        })
        .await
        .map_err(|_| "LOCAL_AI_UNAVAILABLE".to_owned())??
    }

    /// The editor's answer to `token`, forwarded as the JSON text it sent: a
    /// whole-document snapshot is never rebuilt as a value tree here.
    pub async fn editor_response(
        &self,
        token: String,
        library_id: Option<String>,
        answer: EditorAnswer,
        json: Vec<u8>,
    ) -> Result<Value, String> {
        self.ensure().await?;
        let frame = editor_response_frame(
            &self.request_id(),
            &token,
            library_id.as_deref(),
            answer,
            &json,
        )?;
        let request_id = frame.0;
        let (sender, receiver) = mpsc::channel();
        lock(&self.inner)
            .pending
            .insert(request_id.clone(), Pending::Single(sender));
        if let Err(error) = self.write_encoded(frame.1, Some(&token)) {
            lock(&self.inner).pending.remove(&request_id);
            observe_editor(&self.inner, |diagnostics| {
                diagnostics.finish(&token, "write-failed")
            });
            return Err(error);
        }
        let result = tauri::async_runtime::spawn_blocking(move || {
            receiver
                .recv_timeout(Duration::from_secs(120))
                .map_err(|_| "LOCAL_AI_TIMEOUT".to_owned())
        })
        .await
        .map_err(|_| "LOCAL_AI_UNAVAILABLE".to_owned());
        observe_editor(&self.inner, |diagnostics| {
            diagnostics.finish(
                &token,
                if matches!(&result, Ok(Ok(Ok(_)))) {
                    "replied"
                } else {
                    "reply-failed"
                },
            )
        });
        result??
    }

    async fn request_with(&self, payload: Value, raw: bool) -> Result<Value, String> {
        // Device shutdown can retire the helper before the last document and
        // principal leases are released. A fresh process owns neither. Still
        // ask a live owner, which may owe an accepted document delivery.
        let close = payload["kind"] == "document-close";
        let unbind =
            payload["kind"] == "bind-principal" && payload.get("principalId") == Some(&Value::Null);
        if close || unbind {
            if lock(&self.inner).child.is_none() {
                // begin_binding already cleared replay under the binding lock.
                return if unbind {
                    Ok(json!({"kind":"ok"}))
                } else {
                    Err("LOCAL_AI_UNAVAILABLE".into())
                };
            }
        } else {
            self.ensure().await?;
        }
        if close {
            observe_editor(&self.inner, |diagnostics| {
                diagnostics.document_closed(&payload)
            });
        }
        let project_creation = payload["kind"] == "local-project-create";
        let editor_token = (payload["kind"] == "editor-response")
            .then(|| payload["requestToken"].as_str().map(str::to_owned))
            .flatten();
        let request_id = self.request_id();
        let (sender, receiver) = mpsc::channel();
        let pending = if raw {
            Pending::Raw(sender)
        } else {
            Pending::Single(sender)
        };
        lock(&self.inner)
            .pending
            .insert(request_id.clone(), pending);
        if let Err(error) =
            self.write(&json!({"version":1,"requestId":request_id,"sequence":0,"payload":payload}))
        {
            let mut state = lock(&self.inner);
            state.pending.remove(&request_id);
            drop(state);
            if let Some(token) = editor_token {
                observe_editor(&self.inner, |diagnostics| {
                    diagnostics.finish(&token, "write-failed")
                });
            }
            return Err(error);
        }
        // Project preparation owns its bounded subprocess deadlines. A second
        // timeout here could report failure while queued creation later succeeds.
        let result = tauri::async_runtime::spawn_blocking(move || {
            if project_creation {
                receiver
                    .recv()
                    .map_err(|_| "LOCAL_AI_UNAVAILABLE".to_owned())
            } else {
                receiver
                    .recv_timeout(Duration::from_secs(120))
                    .map_err(|_| "LOCAL_AI_TIMEOUT".to_owned())
            }
        })
        .await
        .map_err(|_| "LOCAL_AI_UNAVAILABLE".to_owned());
        if let Some(token) = editor_token {
            observe_editor(&self.inner, |diagnostics| {
                diagnostics.finish(
                    &token,
                    if matches!(&result, Ok(Ok(Ok(_)))) {
                        "replied"
                    } else {
                        "reply-failed"
                    },
                )
            });
        }
        result??
    }

    /// Sends a request whose every frame goes to `channel` until a terminal one.
    pub async fn stream(
        &self,
        request_id: String,
        payload: Value,
        channel: Channel<Value>,
    ) -> Result<(), String> {
        self.ensure().await?;
        if request_id.is_empty() || request_id.len() > 512 {
            return Err("LOCAL_AI_INVALID_REQUEST_ID".into());
        }
        {
            let mut state = lock(&self.inner);
            if state.pending.contains_key(&request_id) {
                return Err("LOCAL_AI_REQUEST_COLLISION".into());
            }
            state
                .pending
                .insert(request_id.clone(), Pending::Stream(channel));
        }
        if payload["kind"] == "document-subscribe" {
            observe_editor(&self.inner, |diagnostics| diagnostics.retire_all());
        }
        if let Err(error) =
            self.write(&json!({"version":1,"requestId":request_id,"sequence":0,"payload":payload}))
        {
            lock(&self.inner).pending.remove(&request_id);
            return Err(error);
        }
        Ok(())
    }

    /// One on-device agent request, streamed until a terminal frame. The helper's
    /// in-process agent lists models and opens provider sessions while serving it,
    /// so the current verified bindings are delivered first, as for `discover`.
    pub async fn agent_rpc(
        &self,
        request_id: String,
        payload: Value,
        channel: Channel<Value>,
    ) -> Result<(), String> {
        // History, subscriptions and cancellation cannot start a provider. In
        // particular a stop request must not queue behind hashing the CLI.
        // Require fresh bindings for every other route, including new ones.
        let route = payload["path"]
            .as_str()
            .and_then(|path| path.split('?').next());
        if !matches!(
            route,
            Some(
                "/agent/events" | "/agent/eventsMany" | "/agent/listSessions" | "/agent/cancelTurn"
            )
        ) {
            self.refresh_provider_binaries().await?;
        }
        self.stream(request_id, payload, channel).await
    }

    pub async fn execute(
        &self,
        request_id: String,
        assignment: Value,
        channel: Channel<Value>,
    ) -> Result<(), String> {
        // Only inference can launch a provider. Host operations, session teardown
        // and receipt settlement must not queue behind CLI verification/delivery.
        if assignment["settlementOnly"] != true
            && matches!(
                assignment["command"]["kind"].as_str(),
                Some("session.open" | "session.run-turn" | "agent-turn")
            )
        {
            self.refresh_provider_binaries().await?;
        }
        self.stream(
            request_id,
            json!({"kind":"execute","assignment":assignment}),
            channel,
        )
        .await
    }
}

#[cfg(all(test, target_os = "macos"))]
impl LocalAiProcessState {
    /// A helper whose fixture `bin/node` stands in for the installed Node runtime.
    fn for_test(
        root: PathBuf,
        data: PathBuf,
        providers: super::provider_tools::ProviderTools,
    ) -> Self {
        let node = super::node_runtime::NodeRuntime::installed_at(root.join("bin/node"));
        Self::new(root, data, providers, node)
    }
}

impl ProcessLaunch {
    fn ensure(
        &self,
        inner: &Arc<Mutex<Inner>>,
        lifecycle: &Arc<Mutex<()>>,
        node: &Path,
    ) -> Result<(), String> {
        let _lifecycle = lifecycle.lock().unwrap_or_else(|error| error.into_inner());
        if lock(inner).child.is_some() {
            return Ok(());
        }
        verify_manifest(&self.root)?;
        crate::managed_downloads::disk::private_directory(&self.data)
            .map_err(|_| "LOCAL_AI_DATA_UNAVAILABLE")?;
        let home = launch::home().ok_or("LOCAL_AI_HOME_UNAVAILABLE")?;
        let bin = super::node_runtime::NodeRuntime::bin_directory(node);
        // The Mac runtime installs npm beside Node. Other desktops ship npm
        // separately so that the public relay never carries package management.
        #[cfg(target_os = "macos")]
        let bins = [&*bin];
        #[cfg(not(target_os = "macos"))]
        let npm = self.root.join("npm/bin");
        #[cfg(not(target_os = "macos"))]
        let bins = [&*bin, &*npm];
        let path = launch::search_path(&bins, Some(&home))?;
        let mut command = launch::command(node, &home);
        command
            .arg(self.root.join("executor.mjs"))
            .arg("--app-data")
            .arg(&self.data)
            .env("PATH", path)
            .env("DISABLE_UPDATES", "1")
            .env("DISABLE_AUTOUPDATER", "1")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::inherit());
        // Preserve only the explicit debug opt-in, never the parent environment.
        #[cfg(debug_assertions)]
        if std::env::var("CRYSTAL_AGENT_TRACE").as_deref() == Ok("1") {
            command.env("CRYSTAL_AGENT_TRACE", "1");
        }
        #[cfg(not(target_os = "macos"))]
        if let Some(registry) = super::acp_agents::pinned_registry() {
            command.env("CRYSTAL_ACP_REGISTRY", registry);
        }
        for (_, variable, binary) in self.providers.helper_bindings(None) {
            command.env(variable, binary);
        }
        #[cfg(not(windows))]
        let mut child = command
            .spawn()
            .map_err(|_| "LOCAL_AI_EXECUTOR_UNAVAILABLE")?;
        #[cfg(windows)]
        let (mut child, job) = launch::windows_job::spawn_executor(&mut command)
            .map_err(|_| "LOCAL_AI_EXECUTOR_UNAVAILABLE")?;
        let stdout = child.stdout.take().ok_or("LOCAL_AI_EXECUTOR_UNAVAILABLE")?;
        let stdin = child.stdin.take().ok_or("LOCAL_AI_EXECUTOR_UNAVAILABLE")?;
        let mut state = lock(inner);
        state.stdin = Some(Arc::new(Mutex::new(stdin)));
        #[cfg(windows)]
        {
            state.job = Some(job);
        }
        state.child = Some(child);
        state.generation = state.generation.wrapping_add(1);
        let generation = state.generation;
        replay_principal(&mut state, generation);
        drop(state);
        let watchdog = Arc::downgrade(inner);
        std::thread::spawn(move || loop {
            std::thread::sleep(Duration::from_millis(500));
            let Some(inner) = watchdog.upgrade() else {
                break;
            };
            let (live, subscribed) = {
                let state = lock(&inner);
                (
                    state.generation == generation && state.child.is_some(),
                    state
                        .pending
                        .values()
                        .any(|pending| matches!(pending, Pending::Stream(_))),
                )
            };
            if !live {
                break;
            }
            observe_editor(&inner, |diagnostics| {
                diagnostics.tick(generation);
                diagnostics.reader_watchdog(subscribed);
            });
        });
        let inner = Arc::clone(inner);
        let lifecycle = Arc::clone(lifecycle);
        std::thread::spawn(move || read_stdout(inner, lifecycle, generation, stdout));
        Ok(())
    }
}

/// Binds a freshly spawned helper to the principal its predecessor served. The helper handles
/// frames in order, so this is in effect before any request written after it. A failed write
/// leaves the helper unbound; its requests then answer `UNAUTHORIZED` / `UNAVAILABLE` and the
/// product binds again.
fn replay_principal(state: &mut Inner, generation: u64) {
    let Some(principal) = state.principal.clone() else {
        return;
    };
    let Some(stdin) = state.stdin.clone() else {
        return;
    };
    let request_id = format!("native-rebind-{}-{generation}", std::process::id());
    let mut line = match serde_json::to_vec(
        &json!({"version":1,"requestId":request_id,"sequence":0,"payload":{"kind":"bind-principal","principalId":principal}}),
    ) {
        Ok(line) => line,
        Err(_) => return,
    };
    line.push(b'\n');
    state.pending.insert(request_id.clone(), Pending::Discard);
    let written = stdin
        .lock()
        .unwrap_or_else(|error| error.into_inner())
        .write_all(&line);
    if written.is_err() {
        state.pending.remove(&request_id);
    }
}

impl Drop for LocalAiProcessState {
    fn drop(&mut self) {
        self.shutdown();
    }
}

/// Which of the editor's two answers the JSON body is.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum EditorAnswer {
    Result,
    Error,
}

/// The frame carrying an editor answer, spliced from its JSON text. The text
/// is checked to be one JSON value (not `null`) without building it.
pub(crate) fn editor_response_frame(
    request_id: &str,
    token: &str,
    library_id: Option<&str>,
    answer: EditorAnswer,
    json: &[u8],
) -> Result<(String, Vec<u8>), String> {
    let invalid = |why: &str| format!("LOCAL_AGENT_INVALID_EDITOR_RESPONSE_{why}");
    if token.is_empty()
        || token.len() > 512
        || library_id.is_some_and(|id| id.is_empty() || id.len() > 512)
    {
        return Err(invalid("ROUTING"));
    }
    // Frames are newline-delimited; JSON escapes these inside strings, so a raw one would split the frame.
    if json.iter().any(|byte| matches!(byte, b'\n' | b'\r')) {
        return Err(invalid("NEWLINE"));
    }
    let text = std::str::from_utf8(json)
        .map_err(|_| invalid("UTF8"))?
        .trim();
    if text.is_empty() || text == "null" {
        return Err(invalid("EMPTY"));
    }
    serde_json::from_str::<serde::de::IgnoredAny>(text).map_err(|_| invalid("JSON"))?;
    let quote = |value: &str| serde_json::to_string(value).unwrap_or_default();
    let (result, error) = match answer {
        EditorAnswer::Result => (text, "null"),
        EditorAnswer::Error => ("null", text),
    };
    let library = library_id.map_or(String::new(), |id| format!(",\"libraryId\":{}", quote(id)));
    let mut frame = Vec::with_capacity(text.len() + 256);
    frame.extend_from_slice(format!(
        "{{\"version\":1,\"requestId\":{},\"sequence\":0,\"payload\":{{\"kind\":\"editor-response\",\"requestToken\":{}{library},\"result\":",
        quote(request_id), quote(token),
    ).as_bytes());
    frame.extend_from_slice(result.as_bytes());
    frame.extend_from_slice(b",\"error\":");
    frame.extend_from_slice(error.as_bytes());
    frame.extend_from_slice(b"}}");
    Ok((request_id.to_owned(), frame))
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct DocumentOpenHead {
    document_id: String,
    library_id: Option<String>,
    #[serde(default)]
    unused: bool,
    /// Bytes of each record: the snapshot, then every update after it.
    records: Vec<usize>,
}

/// The `document-open` frame for a raw body `[u32 LE head length][head JSON][records]`.
/// The records become base64 straight into the frame, never a value tree.
pub(crate) fn document_open_frame(request_id: &str, body: &[u8]) -> Result<Vec<u8>, String> {
    use base64::{engine::general_purpose::STANDARD, Engine};
    const INVALID: &str = "LOCAL_AGENT_INVALID_DOCUMENT_RECORDS";
    let (length, rest) = body.split_first_chunk::<4>().ok_or(INVALID)?;
    let (head, mut bytes) = rest
        .split_at_checked(u32::from_le_bytes(*length) as usize)
        .ok_or(INVALID)?;
    let head: DocumentOpenHead = serde_json::from_slice(head).map_err(|_| INVALID)?;
    if head.document_id.is_empty() || head.records.is_empty() {
        return Err(INVALID.into());
    }
    let quote = |value: &str| serde_json::to_string(value).unwrap_or_default();
    let mut frame = String::with_capacity(bytes.len() / 3 * 4 + head.records.len() * 8 + 1024);
    frame.push_str(&format!(
        "{{\"version\":1,\"requestId\":{},\"sequence\":0,\"payload\":{{\"kind\":\"document-open\",\"documentId\":{}",
        quote(request_id),
        quote(&head.document_id),
    ));
    if let Some(library_id) = &head.library_id {
        frame.push_str(&format!(",\"libraryId\":{}", quote(library_id)));
    }
    if head.unused {
        frame.push_str(",\"unused\":true");
    }
    for (index, length) in head.records.iter().enumerate() {
        let (record, rest) = bytes.split_at_checked(*length).ok_or(INVALID)?;
        bytes = rest;
        frame.push_str(match index {
            0 => ",\"snapshot\":\"",
            1 => ",\"updates\":[\"",
            _ => ",\"",
        });
        STANDARD.encode_string(record, &mut frame);
        frame.push('"');
    }
    if !bytes.is_empty() {
        return Err(INVALID.into());
    }
    if head.records.len() > 1 {
        frame.push(']');
    }
    frame.push_str("}}");
    Ok(frame.into_bytes())
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use super::routing_tests::{frame, recording_channel};
    use super::*;
    use std::os::unix::fs::PermissionsExt;

    #[test]
    fn graceful_shutdown_allows_close_after_eof_beyond_the_old_force_deadline() {
        let directory = tempfile::tempdir().unwrap();
        let ready = directory.path().join("ready");
        let closed = directory.path().join("closed");
        let forced = directory.path().join("forced");
        let helper = LocalAiProcessState::for_test(
            directory.path().into(),
            directory.path().join("data"),
            super::super::provider_tools::ProviderTools::new(
                directory.path().join("tools"),
                directory.path().join("cache"),
            ),
        );
        let mut child = Command::new("/bin/sh")
            .arg("-c").arg("trap 'printf forced > \"$3\"; exit 0' TERM; printf ready > \"$1\"; while IFS= read -r line; do :; done; exec 1>&-; /bin/sleep 2.2; printf closed > \"$2\"")
            .arg("fixture").arg(&ready).arg(&closed).arg(&forced)
            .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null())
            .process_group(0).spawn().unwrap();
        let output = child.stdout.take().unwrap();
        {
            let mut state = lock(&helper.inner);
            state.stdin = child.stdin.take().map(|stdin| Arc::new(Mutex::new(stdin)));
            state.child = Some(child);
        }
        let inner = helper.inner.clone();
        let lifecycle = helper.lifecycle.clone();
        let reader = std::thread::spawn(move || read_stdout(inner, lifecycle, 0, output));
        let deadline = Instant::now() + Duration::from_secs(5);
        while !ready.exists() && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(5));
        }
        assert!(ready.exists());
        helper.shutdown();
        reader.join().unwrap();
        assert!(
            closed.exists(),
            "normal retirement killed the helper before its owned close completed"
        );
        assert!(
            !forced.exists(),
            "normal retirement signalled the provider group before close completed"
        );
        assert!(lock(&helper.inner).child.is_none());
    }

    #[test]
    fn live_shutdown_leaves_the_async_caller_schedulable() {
        let directory = tempfile::tempdir().unwrap();
        let ready = directory.path().join("ready");
        let retiring = directory.path().join("retiring");
        let release = directory.path().join("release");
        let helper = LocalAiProcessState::for_test(
            directory.path().into(),
            directory.path().join("data"),
            super::super::provider_tools::ProviderTools::new(
                directory.path().join("tools"),
                directory.path().join("cache"),
            ),
        );
        let mut child = Command::new("/bin/sh")
            .arg("-c").arg("trap 'exit 1' TERM; printf ready > \"$1\"; while IFS= read -r line; do :; done; printf retiring > \"$2\"; while [ ! -f \"$3\" ]; do /bin/sleep 0.01; done")
            .arg("fixture").arg(&ready).arg(&retiring).arg(&release)
            .stdin(Stdio::piped()).stdout(Stdio::null()).stderr(Stdio::null())
            .process_group(0).spawn().unwrap();
        let pid = child.id();
        {
            let mut state = lock(&helper.inner);
            state.stdin = child.stdin.take().map(|stdin| Arc::new(Mutex::new(stdin)));
            state.child = Some(child);
        }
        let deadline = Instant::now() + Duration::from_secs(5);
        while !ready.exists() && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(5));
        }
        assert!(ready.exists());
        let runtime = tokio::runtime::Builder::new_current_thread()
            .enable_time()
            .build()
            .unwrap();
        let (result, caller_ran_during_close) = runtime.block_on(async {
            futures_util::future::join(helper.shutdown_async(), async {
                while !retiring.exists() {
                    tokio::time::sleep(Duration::from_millis(5)).await;
                }
                let still_closing = unsafe { libc::kill(pid as i32, 0) } == 0;
                fs::write(&release, "release").unwrap();
                still_closing
            })
            .await
        });
        result.unwrap();
        assert!(
            caller_ran_during_close,
            "live shutdown blocked its async caller until process termination"
        );
    }

    #[test]
    fn unresponsive_graceful_helper_uses_bounded_group_fallback() {
        let directory = tempfile::tempdir().unwrap();
        let ready = directory.path().join("ready");
        let forced = directory.path().join("forced");
        let helper = Arc::new(LocalAiProcessState::for_test(
            directory.path().into(),
            directory.path().join("data"),
            super::super::provider_tools::ProviderTools::new(
                directory.path().join("tools"),
                directory.path().join("cache"),
            ),
        ));
        let mut child = Command::new("/bin/sh")
            .arg("-c").arg("trap 'printf forced > \"$2\"' TERM; printf ready > \"$1\"; while :; do /bin/sleep 0.02; done")
            .arg("fixture").arg(&ready).arg(&forced)
            .stdin(Stdio::piped()).stdout(Stdio::null()).stderr(Stdio::null())
            .process_group(0).spawn().unwrap();
        let pid = child.id();
        {
            let mut state = lock(&helper.inner);
            state.stdin = child.stdin.take().map(|stdin| Arc::new(Mutex::new(stdin)));
            state.child = Some(child);
        }
        let deadline = Instant::now() + Duration::from_secs(5);
        while !ready.exists() && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(5));
        }
        assert!(ready.exists());
        let (sender, receiver) = mpsc::channel();
        let stopping = helper.clone();
        let shutdown = std::thread::spawn(move || {
            stopping.shutdown();
            let _ = sender.send(());
        });
        let finished = receiver.recv_timeout(Duration::from_secs(10)).is_ok();
        if !finished {
            unsafe {
                libc::kill(-(pid as i32), libc::SIGKILL);
            }
        }
        shutdown.join().unwrap();
        assert!(
            finished,
            "graceful retirement exceeded its bounded failure fallback"
        );
        assert!(
            forced.exists(),
            "unresponsive helper did not receive group termination"
        );
        assert_ne!(
            unsafe { libc::kill(pid as i32, 0) },
            0,
            "forced helper was not reaped"
        );
    }

    #[test]
    fn manifest_ignores_finder_metadata_but_no_other_stray_file() {
        let directory = tempfile::tempdir().unwrap();
        let root = directory.path().join("runtime");
        fs::create_dir_all(root.join("assets")).unwrap();
        fs::write(root.join("executor.mjs"), "").unwrap();
        fs::write(root.join("mcp-shim.mjs"), "").unwrap();
        fs::write(root.join("assets/phosphor-glyphs.json"), "{}").unwrap();
        let assets: HashMap<_, _> = [
            "executor.mjs",
            "mcp-shim.mjs",
            "assets/phosphor-glyphs.json",
        ]
        .into_iter()
        .map(|name| {
            (
                name,
                format!(
                    "sha256:{}",
                    hex::encode(Sha256::digest(fs::read(root.join(name)).unwrap()))
                ),
            )
        })
        .collect();
        fs::write(
            root.join("manifest.json"),
            serde_json::to_vec(&json!({
                "protocolVersion": 1,
                "targetArch": if cfg!(target_arch = "aarch64") { "arm64" } else { "x64" },
                "assets": assets,
            }))
            .unwrap(),
        )
        .unwrap();
        fs::write(root.join(".DS_Store"), "finder").unwrap();
        fs::write(root.join("assets/.DS_Store"), "finder").unwrap();
        assert_eq!(verify_manifest(&root), Ok(()));
        fs::write(root.join("assets/extra.js"), "planted").unwrap();
        assert_eq!(
            verify_manifest(&root),
            Err("LOCAL_AI_ARTIFACT_INVALID".to_string())
        );
    }

    #[test]
    fn the_artifact_no_longer_carries_a_node_runtime() {
        let directory = tempfile::tempdir().unwrap();
        let root = directory.path().join("runtime");
        fs::create_dir_all(&root).unwrap();
        fs::write(root.join("executor.mjs"), "").unwrap();
        fs::write(root.join("mcp-shim.mjs"), "").unwrap();
        let assets: HashMap<_, _> = ["executor.mjs", "mcp-shim.mjs"]
            .into_iter()
            .map(|name| {
                (
                    name,
                    format!(
                        "sha256:{}",
                        hex::encode(Sha256::digest(fs::read(root.join(name)).unwrap()))
                    ),
                )
            })
            .collect();
        let manifest = |assets: &HashMap<&str, String>| {
            serde_json::to_vec(&json!({
                "protocolVersion": 1,
                "targetArch": if cfg!(target_arch = "aarch64") { "arm64" } else { "x64" },
                "assets": assets,
            }))
            .unwrap()
        };
        fs::write(root.join("manifest.json"), manifest(&assets)).unwrap();
        assert_eq!(verify_manifest(&root), Ok(()));
        // A node left beside the helper (an unlisted file) is refused, never launched.
        fs::create_dir_all(root.join("bin")).unwrap();
        fs::write(root.join("bin/node"), "node").unwrap();
        assert_eq!(
            verify_manifest(&root),
            Err("LOCAL_AI_ARTIFACT_INVALID".to_string())
        );
    }

    #[test]
    fn replacement_helper_waits_for_previous_teardown() {
        let directory = tempfile::tempdir().unwrap();
        let root = directory.path().join("runtime");
        fs::create_dir_all(root.join("bin")).unwrap();
        fs::write(root.join("executor.mjs"), "").unwrap();
        fs::write(root.join("mcp-shim.mjs"), "").unwrap();
        fs::write(root.join("bin/node"), "#!/bin/sh\nexec /bin/cat\n").unwrap();
        fs::set_permissions(root.join("bin/node"), fs::Permissions::from_mode(0o700)).unwrap();
        let assets: HashMap<_, _> = ["bin/node", "executor.mjs", "mcp-shim.mjs"]
            .into_iter()
            .map(|name| {
                (
                    name,
                    format!(
                        "sha256:{}",
                        hex::encode(Sha256::digest(fs::read(root.join(name)).unwrap()))
                    ),
                )
            })
            .collect();
        fs::write(
            root.join("manifest.json"),
            serde_json::to_vec(&json!({
                "protocolVersion": 1,
                "targetArch": if cfg!(target_arch = "aarch64") { "arm64" } else { "x64" },
                "assets": assets,
            }))
            .unwrap(),
        )
        .unwrap();
        let helper = Arc::new(LocalAiProcessState::for_test(
            root,
            directory.path().join("data"),
            super::super::provider_tools::ProviderTools::new(
                directory.path().join("tools"),
                directory.path().join("cache"),
            ),
        ));
        let ready = directory.path().join("ready");
        let retiring = directory.path().join("retiring");
        let mut child = Command::new("/bin/sh")
            .arg("-c").arg("printf ready > \"$1\"; while IFS= read -r line; do :; done; printf retiring > \"$2\"; /bin/sleep 2.2")
            .arg("fixture").arg(&ready).arg(&retiring)
            .stdin(Stdio::piped()).stdout(Stdio::null()).stderr(Stdio::null())
            .process_group(0).spawn().unwrap();
        let previous_pid = child.id();
        {
            let mut state = lock(&helper.inner);
            state.stdin = child.stdin.take().map(|stdin| Arc::new(Mutex::new(stdin)));
            state.child = Some(child);
        }
        let wait_for = |path: &Path| {
            let deadline = Instant::now() + Duration::from_secs(10);
            while !path.exists() && Instant::now() < deadline {
                std::thread::sleep(Duration::from_millis(5));
            }
            assert!(path.exists(), "fixture failed to reach {}", path.display());
        };
        wait_for(&ready);
        let stopping = helper.clone();
        let teardown = std::thread::spawn(move || stopping.shutdown());
        wait_for(&retiring);
        // Teardown must leave the transport lock available for stale reader routing.
        assert!(helper.inner.try_lock().is_ok());
        let response =
            tauri::async_runtime::block_on(helper.request(json!({"kind":"fixture"}))).unwrap();
        assert_eq!(response, json!({"kind":"fixture"}));
        let previous_still_running = unsafe { libc::kill(previous_pid as i32, 0) } == 0;
        teardown.join().unwrap();
        helper.shutdown();
        assert!(
            !previous_still_running,
            "replacement started before previous helper teardown completed"
        );
    }

    #[test]
    fn helper_stderr_is_visible_without_corrupting_protocol() {
        const PROBE: &str = "CRYSTAL_TEST_HELPER_STDERR";
        const DIAGNOSTIC: &str = "{\"source\":\"crystal.native-tools\",\"provider\":\"codex\",\"kind\":\"native-tool-completed\",\"tool\":\"exec_command\"}";
        if std::env::var_os(PROBE).is_none() {
            let output = Command::new(std::env::current_exe().unwrap())
                .args(["--exact", "local_ai::process::tests::helper_stderr_is_visible_without_corrupting_protocol"])
                .env(PROBE, "1")
                .output().unwrap();
            assert!(
                output.status.success(),
                "helper probe failed: {} {}",
                String::from_utf8_lossy(&output.stdout),
                String::from_utf8_lossy(&output.stderr)
            );
            assert!(
                String::from_utf8_lossy(&output.stderr).contains(DIAGNOSTIC),
                "helper diagnostic was discarded"
            );
            return;
        }
        let directory = tempfile::tempdir().unwrap();
        let root = directory.path().join("runtime");
        fs::create_dir_all(root.join("bin")).unwrap();
        fs::write(root.join("executor.mjs"), "").unwrap();
        fs::write(root.join("mcp-shim.mjs"), "").unwrap();
        fs::write(root.join("bin/node"), format!(
            "#!/bin/sh\nprintf '%s\\n' '{DIAGNOSTIC}' >&2\nprintf '%s\\n' '{{\"version\":1,\"requestId\":\"probe\",\"sequence\":0,\"payload\":{{\"kind\":\"ok\"}}}}'\nread -r input\n"
        )).unwrap();
        fs::set_permissions(root.join("bin/node"), fs::Permissions::from_mode(0o700)).unwrap();
        let assets: HashMap<_, _> = ["bin/node", "executor.mjs", "mcp-shim.mjs"]
            .into_iter()
            .map(|name| {
                (
                    name,
                    format!(
                        "sha256:{}",
                        hex::encode(Sha256::digest(fs::read(root.join(name)).unwrap()))
                    ),
                )
            })
            .collect();
        fs::write(
            root.join("manifest.json"),
            serde_json::to_vec(&json!({
                "protocolVersion": 1,
                "targetArch": if cfg!(target_arch = "aarch64") { "arm64" } else { "x64" },
                "assets": assets,
            }))
            .unwrap(),
        )
        .unwrap();
        let helper = LocalAiProcessState::for_test(
            root,
            directory.path().join("data"),
            super::super::provider_tools::ProviderTools::new(
                directory.path().join("tools"),
                directory.path().join("cache"),
            ),
        );
        let (sender, receiver) = mpsc::channel();
        lock(&helper.inner)
            .pending
            .insert("probe".into(), Pending::Single(sender));
        helper
            .launch
            .ensure(
                &helper.inner,
                &helper.lifecycle,
                &helper.launch.root.join("bin/node"),
            )
            .unwrap();
        let response = receiver
            .recv_timeout(Duration::from_secs(5))
            .expect("helper protocol response")
            .unwrap();
        helper.shutdown();
        assert_eq!(response, json!({"kind":"ok"}));
    }

    /// A verified helper runtime whose `node` is `script` (a shell script).
    fn fake_runtime(directory: &Path, script: &str) -> PathBuf {
        let root = directory.join("runtime");
        fs::create_dir_all(root.join("bin")).unwrap();
        fs::write(root.join("executor.mjs"), "").unwrap();
        fs::write(root.join("mcp-shim.mjs"), "").unwrap();
        fs::write(root.join("bin/node"), script).unwrap();
        fs::set_permissions(root.join("bin/node"), fs::Permissions::from_mode(0o700)).unwrap();
        let assets: HashMap<_, _> = ["bin/node", "executor.mjs", "mcp-shim.mjs"]
            .into_iter()
            .map(|name| {
                (
                    name,
                    format!(
                        "sha256:{}",
                        hex::encode(Sha256::digest(fs::read(root.join(name)).unwrap()))
                    ),
                )
            })
            .collect();
        fs::write(
            root.join("manifest.json"),
            serde_json::to_vec(&json!({
                "protocolVersion": 1,
                "targetArch": if cfg!(target_arch = "aarch64") { "arm64" } else { "x64" },
                "assets": assets,
            }))
            .unwrap(),
        )
        .unwrap();
        root
    }

    fn catalog_helper(directory: &Path, script: &str) -> LocalAiProcessState {
        LocalAiProcessState::for_test(
            fake_runtime(directory, script),
            directory.join("data"),
            super::super::provider_tools::ProviderTools::new(
                directory.join("tools"),
                directory.join("cache"),
            ),
        )
    }

    #[test]
    fn closing_a_replica_and_unbinding_cannot_resurrect_a_stopped_helper() {
        let directory = tempfile::tempdir().unwrap();
        let log = directory.path().join("calls");
        let script = r#"#!/bin/sh
echo started >> 'LOG'
while IFS= read -r line; do
  echo "$line" >> 'LOG'
  id=$(printf '%s' "$line" | sed -e 's/.*"requestId":"\([^"]*\)".*/\1/')
  printf '{"version":1,"requestId":"%s","sequence":0,"payload":{"kind":"ok"}}\n' "$id"
done
"#;
        let helper = catalog_helper(
            directory.path(),
            &script.replace("LOG", log.to_str().unwrap()),
        );
        tauri::async_runtime::block_on(async {
            let close = json!({"kind":"document-close","documentId":"d"});
            let unbind = json!({"kind":"bind-principal","principalId":null});
            let bind = json!({"kind":"bind-principal","principalId":"old-account"});
            let ok = json!({"kind":"ok"});
            assert_eq!(helper.request(bind).await.unwrap(), ok);
            helper.note_principal(Some("old-account".into()));
            assert_eq!(helper.request_raw(close.clone()).await.unwrap(), ok);
            let live = fs::read_to_string(&log).unwrap();
            assert!(live.contains("document-close"));

            helper.shutdown_async().await.unwrap();
            let closed = helper.request_raw(close).await;
            let (_binding, changing) = helper.begin_binding(None).await;
            assert!(changing);
            let unbound = helper.request(unbind).await;
            assert_eq!(fs::read_to_string(&log).unwrap(), live);
            // No new process can acknowledge a delivery owed by the old one.
            assert_eq!(closed.unwrap_err(), "LOCAL_AI_UNAVAILABLE");
            assert_eq!(unbound.unwrap(), ok);
            assert!(lock(&helper.inner).principal.is_none());
        });
    }

    #[test]
    fn agent_catalog_command_unwraps_the_catalog_field() {
        let directory = tempfile::tempdir().unwrap();
        let helper = catalog_helper(
            directory.path(),
            "#!/bin/sh\nread line\nid=$(printf '%s' \"$line\" | sed -e 's/.*\"requestId\":\"\\([^\"]*\\)\".*/\\1/')\nprintf '{\"version\":1,\"requestId\":\"%s\",\"sequence\":0,\"payload\":{\"kind\":\"agent-catalog-result\",\"catalog\":{\"registry\":\"disabled\",\"agents\":[]}}}\\n' \"$id\"\nexec /bin/cat >/dev/null\n",
        );
        let catalog = tauri::async_runtime::block_on(super::super::agent_catalog(&helper));
        helper.shutdown();
        assert_eq!(catalog, Ok(json!({"registry":"disabled","agents":[]})));
    }

    #[test]
    fn agent_catalog_delivers_restored_bindings_before_reading_the_catalog() {
        use super::super::acp_agents::{plan::AgentId, Binding, Runtime, Source};
        let directory = tempfile::tempdir().unwrap();
        let helper = catalog_helper(
            directory.path(),
            r#"#!/bin/sh
read -r line
case "$line" in
  *'"kind":"agent-binaries"'*'"acp:cline"'*|*'"acp:cline"'*'"kind":"agent-binaries"'*) ;;
  *) exit 1 ;;
esac
id=$(printf '%s' "$line" | sed -e 's/.*"requestId":"\([^"]*\)".*/\1/')
printf '{"version":1,"requestId":"%s","sequence":0,"payload":{"kind":"ok"}}\n' "$id"
read -r line
id=$(printf '%s' "$line" | sed -e 's/.*"requestId":"\([^"]*\)".*/\1/')
printf '{"version":1,"requestId":"%s","sequence":0,"payload":{"kind":"agent-catalog-result","catalog":{"registry":"current","agents":[{"id":"acp:cline","installed":"crystal"}]}}}\n' "$id"
exec /bin/cat >/dev/null
"#,
        );
        helper.restore_installed_agents(vec![(
            AgentId::new("acp:cline").unwrap(),
            Binding {
                path: "/bin/cline".into(),
                runtime: Runtime::Node,
                version: "3.0.76".into(),
                source: Source::Crystal,
                verified: false,
                registry_launch: None,
            },
        )]);
        let catalog = tauri::async_runtime::block_on(super::super::agent_catalog(&helper));
        helper.shutdown();
        assert_eq!(catalog.unwrap()["agents"][0]["installed"], "crystal");
    }

    #[test]
    fn agent_catalog_command_rejects_a_reply_of_the_wrong_kind() {
        let directory = tempfile::tempdir().unwrap();
        // `cat` echoes the request, whose kind is `agent-catalog`, not its result.
        let helper = catalog_helper(directory.path(), "#!/bin/sh\nexec /bin/cat\n");
        let catalog = tauri::async_runtime::block_on(super::super::agent_catalog(&helper));
        helper.shutdown();
        assert_eq!(catalog, Err("LOCAL_AI_INVALID_RESPONSE".to_owned()));
    }

    #[test]
    fn connect_agent_command_unwraps_the_result_field() {
        let directory = tempfile::tempdir().unwrap();
        let helper = catalog_helper(
            directory.path(),
            "#!/bin/sh\nread line\nid=$(printf '%s' \"$line\" | sed -e 's/.*\"requestId\":\"\\([^\"]*\\)\".*/\\1/')\nprintf '{\"version\":1,\"requestId\":\"%s\",\"sequence\":0,\"payload\":{\"kind\":\"agent-connection\",\"result\":{\"phase\":\"connected\"}}}\\n' \"$id\"\nexec /bin/cat >/dev/null\n",
        );
        let result = tauri::async_runtime::block_on(super::super::connect_agent(
            &helper,
            "acp:gemini",
            json!({"action":"start"}),
        ));
        helper.shutdown();
        assert_eq!(result, Ok(json!({"phase":"connected"})));
    }

    #[test]
    fn connect_agent_command_rejects_an_id_without_the_acp_prefix() {
        let directory = tempfile::tempdir().unwrap();
        // `cat` would echo the request back; the id is refused before anything is sent.
        let helper = catalog_helper(directory.path(), "#!/bin/sh\nexec /bin/cat\n");
        let result = tauri::async_runtime::block_on(super::super::connect_agent(
            &helper,
            "gemini",
            json!({"action":"start"}),
        ));
        helper.shutdown();
        assert_eq!(result, Err("LOCAL_AI_AGENT_NOT_FOUND".to_owned()));
    }

    #[test]
    fn manifest_requires_the_internal_mcp_shim() {
        let directory = tempfile::tempdir().unwrap();
        let root = fake_runtime(directory.path(), "#!/bin/sh\n");
        assert_eq!(verify_manifest(&root), Ok(()));
        let manifest_path = root.join("manifest.json");
        let mut manifest: Value =
            serde_json::from_slice(&fs::read(&manifest_path).unwrap()).unwrap();
        manifest["assets"]
            .as_object_mut()
            .unwrap()
            .remove("mcp-shim.mjs");
        fs::write(&manifest_path, serde_json::to_vec(&manifest).unwrap()).unwrap();
        fs::remove_file(root.join("mcp-shim.mjs")).unwrap();
        assert_eq!(
            verify_manifest(&root),
            Err("LOCAL_AI_ARTIFACT_INCOMPATIBLE".into())
        );
    }

    #[test]
    fn manifest_rejects_missing_or_changed_internal_mcp_shim() {
        let directory = tempfile::tempdir().unwrap();
        let root = fake_runtime(directory.path(), "#!/bin/sh\n");
        assert_eq!(verify_manifest(&root), Ok(()));
        fs::remove_file(root.join("mcp-shim.mjs")).unwrap();
        assert_eq!(
            verify_manifest(&root),
            Err("LOCAL_AI_ARTIFACT_MISSING".into())
        );
        fs::write(root.join("mcp-shim.mjs"), "changed").unwrap();
        assert_eq!(
            verify_manifest(&root),
            Err("LOCAL_AI_ARTIFACT_TAMPERED".into())
        );
    }

    #[test]
    fn a_respawned_helper_is_bound_to_the_last_principal_before_anything_else() {
        let directory = tempfile::tempdir().unwrap();
        let capture = directory.path().join("first-line");
        // Records the first frame it is sent, then answers it so the reply is consumed.
        let root = fake_runtime(
            directory.path(),
            &format!(
                "#!/bin/sh\nread -r input\nprintf '%s' \"$input\" > '{}'\nread -r more\n",
                capture.display()
            ),
        );
        let helper = LocalAiProcessState::for_test(
            root,
            directory.path().join("data"),
            super::super::provider_tools::ProviderTools::new(
                directory.path().join("tools"),
                directory.path().join("cache"),
            ),
        );
        helper.note_principal(Some("alice".into()));
        helper
            .launch
            .ensure(
                &helper.inner,
                &helper.lifecycle,
                &helper.launch.root.join("bin/node"),
            )
            .unwrap();
        let deadline = Instant::now() + Duration::from_secs(5);
        while !capture.exists() && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(20));
        }
        let first: Value =
            serde_json::from_slice(&fs::read(&capture).expect("helper received a frame")).unwrap();
        helper.shutdown();
        assert_eq!(
            first["payload"],
            json!({"kind":"bind-principal","principalId":"alice"})
        );
        assert!(first["requestId"]
            .as_str()
            .unwrap()
            .starts_with("native-rebind-"));
    }

    #[test]
    fn a_helper_spawned_without_a_principal_is_sent_nothing() {
        let mut state = Inner {
            generation: 1,
            ..Default::default()
        };
        replay_principal(&mut state, 1);
        assert!(state.pending.is_empty());
    }

    #[test]
    fn a_large_write_does_not_hold_up_routing() {
        let root = tempfile::tempdir().unwrap();
        let helper = Arc::new(LocalAiProcessState::for_test(
            root.path().into(),
            root.path().join("data"),
            super::super::provider_tools::ProviderTools::new(
                root.path().join("tools"),
                root.path().join("cache"),
            ),
        ));
        // A child that never reads: a frame larger than the pipe buffer blocks its writer.
        let mut child = Command::new("/bin/sleep")
            .arg("30")
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .process_group(0)
            .spawn()
            .unwrap();
        let (channel, frames) = recording_channel();
        {
            let mut inner = lock(&helper.inner);
            inner.stdin = Some(Arc::new(Mutex::new(child.stdin.take().unwrap())));
            inner.child = Some(child);
            inner.pending.insert("sub".into(), Pending::Stream(channel));
        }
        let writer = helper.clone();
        let blocked = std::thread::spawn(move || {
            let update = "A".repeat(4 * 1024 * 1024);
            let _ = writer.write(&frame(
                "native-big",
                0,
                json!({"kind":"document-update","documentId":"d","update":update}),
            ));
        });
        std::thread::sleep(Duration::from_millis(100));
        let (done, finished) = mpsc::channel();
        let inner = helper.inner.clone();
        std::thread::spawn(move || {
            let _ = done.send(route_frame(
                &inner,
                0,
                frame(
                    "sub",
                    0,
                    json!({"kind":"document-resync-required","documentId":"d"}),
                ),
            ));
        });
        let routed = finished.recv_timeout(Duration::from_secs(5));
        helper.shutdown();
        blocked.join().unwrap();
        assert_eq!(
            routed.expect("routing waited for a blocked stdin write"),
            Ok(())
        );
        assert_eq!(
            frames.lock().unwrap()[0]["payload"]["kind"],
            "document-resync-required"
        );
    }

    #[test]
    fn stopping_one_helper_tree_leaves_another_profile_running() {
        let spawn_tree = || {
            Command::new("/bin/sh")
                .arg("-c")
                .arg("/bin/sleep 30 & wait")
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .process_group(0)
                .spawn()
                .expect("spawn isolated process group")
        };
        let first = spawn_tree();
        let mut second = spawn_tree();
        stop_child(first);
        let second_survived = second.try_wait().expect("inspect second helper").is_none();
        stop_child(second);
        assert!(
            second_survived,
            "closing one app must not stop another profile"
        );
    }

    #[test]
    fn host_execution_and_settlement_do_not_wait_for_provider_verification() {
        let root = tempfile::tempdir().unwrap();
        let helper = LocalAiProcessState::for_test(
            root.path().into(),
            root.path().join("data"),
            super::super::provider_tools::ProviderTools::new(
                root.path().join("tools"),
                root.path().join("cache"),
            ),
        );
        let mut child = Command::new("/bin/cat")
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .process_group(0)
            .spawn()
            .unwrap();
        {
            let mut inner = lock(&helper.inner);
            inner.stdin = child.stdin.take().map(|stdin| Arc::new(Mutex::new(stdin)));
            inner.child = Some(child);
        }
        tauri::async_runtime::block_on(async {
            // Model an in-flight verified binding delivery, not elapsed CPU time.
            let refresh = helper.binary_refresh.lock().await;
            let assignment = json!({
                "fence":{"assignmentId":"host","connectionId":"connection","generation":1},
                "principalId":"alice","deviceId":"device","offeringId":"device:codex:model"
            });
            for (index, command) in [
                json!({"kind":"browser.execute","workspaceId":"workspace","operationId":"browser","input":{"action":"list"}}),
                json!({"kind":"project.execute","workspaceId":"workspace","operationId":"project","input":{"action":"list"}}),
                json!({"kind":"session.close","sessionHandle":"session"}),
                json!({"kind":"agent-turn.steer","inputId":"input","messageId":"message","userContent":[]}),
                json!({"kind":"agent-turn.cancel","inputId":"input"}),
            ].into_iter().enumerate() {
                let mut next = assignment.clone();
                next["command"] = command;
                let id = format!("host-{index}");
                tokio::time::timeout(Duration::from_millis(100),
                    helper.execute(id.clone(), next, Channel::new(|_| Ok(())))
                ).await.expect("host execution was blocked by unrelated provider verification").unwrap();
                assert!(matches!(lock(&helper.inner).pending.get(&id), Some(Pending::Stream(_))));
            }
            for command in [
                json!({"kind":"session.open","workspaceId":"workspace","continuity":{"kind":"ephemeral"},"interaction":"bounded-turn"}),
                json!({"kind":"session.run-turn","sessionHandle":"session"}),
                json!({"kind":"agent-turn","sessionId":"session","inputId":"input"}),
            ] {
                let mut inference = assignment.clone();
                inference["command"] = command;
                assert!(
                    tokio::time::timeout(
                        Duration::from_millis(100),
                        helper.execute(
                            "inference".into(),
                            inference.clone(),
                            Channel::new(|_| Ok(()))
                        )
                    )
                    .await
                    .is_err(),
                    "inference must still wait for verified bindings"
                );
                inference["settlementOnly"] = json!(true);
                tokio::time::timeout(
                    Duration::from_millis(100),
                    helper.execute(
                        format!("settlement-{}", inference["command"]["kind"]),
                        inference,
                        Channel::new(|_| Ok(())),
                    ),
                )
                .await
                .expect("receipt settlement must not verify providers")
                .unwrap();
            }
            drop(refresh);
        });
        helper.shutdown();
    }

    #[test]
    fn agent_rpc_delivers_provider_binaries_before_the_request() {
        // The on-device agent lists models and opens provider sessions from an
        // agent-rpc request, so the helper must hold the current bindings first.
        let root = tempfile::tempdir().unwrap();
        let written = root.path().join("written");
        let helper = Arc::new(LocalAiProcessState::for_test(
            root.path().into(),
            root.path().join("data"),
            super::super::provider_tools::ProviderTools::new(
                root.path().join("tools"),
                root.path().join("cache"),
            ),
        ));
        let mut child = Command::new("/usr/bin/tee")
            .arg(&written)
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .process_group(0)
            .spawn()
            .unwrap();
        {
            let mut inner = lock(&helper.inner);
            inner.stdin = child.stdin.take().map(|stdin| Arc::new(Mutex::new(stdin)));
            inner.child = Some(child);
        }
        let read_kinds = || -> Vec<String> {
            fs::read_to_string(&written)
                .unwrap_or_default()
                .lines()
                .map(|line| {
                    serde_json::from_str::<Value>(line).unwrap()["payload"]["kind"]
                        .as_str()
                        .unwrap()
                        .to_owned()
                })
                .collect()
        };
        tauri::async_runtime::block_on(async {
            let rpc_helper = helper.clone();
            let rpc = tokio::spawn(async move {
                rpc_helper.agent_rpc("rpc-1".into(),
                    json!({"kind":"agent-rpc","method":"POST","path":"/rpc/agent/listModels","headers":{},"body":""}),
                    Channel::new(|_| Ok(()))).await
            });
            let deadline = Instant::now() + Duration::from_secs(5);
            while lock(&helper.inner).pending.is_empty() && Instant::now() < deadline {
                tokio::time::sleep(Duration::from_millis(1)).await;
            }
            let refresh_id = lock(&helper.inner)
                .pending
                .keys()
                .next()
                .cloned()
                .expect("a binding refresh was sent");
            assert_ne!(
                refresh_id, "rpc-1",
                "the agent request must wait for the bindings"
            );
            route_frame(
                &helper.inner,
                0,
                json!({
                    "version":1,"requestId":refresh_id,"sequence":0,"payload":{"kind":"ok"}
                }),
            )
            .unwrap();
            tokio::time::timeout(Duration::from_secs(5), rpc)
                .await
                .unwrap()
                .unwrap()
                .unwrap();
            assert!(matches!(
                lock(&helper.inner).pending.get("rpc-1"),
                Some(Pending::Stream(_))
            ));
            let deadline = Instant::now() + Duration::from_secs(5);
            while read_kinds().len() < 2 && Instant::now() < deadline {
                tokio::time::sleep(Duration::from_millis(5)).await;
            }
            assert_eq!(read_kinds(), ["provider-binaries", "agent-rpc"]);
        });
        helper.shutdown();
    }

    #[test]
    fn re_sends_agent_bindings_after_the_helper_restarts() {
        use super::super::acp_agents::{plan, Binding, Runtime, Source};
        let root = tempfile::tempdir().unwrap();
        let written = root.path().join("written");
        let helper = Arc::new(LocalAiProcessState::for_test(
            root.path().into(),
            root.path().join("data"),
            super::super::provider_tools::ProviderTools::new(
                root.path().join("tools"),
                root.path().join("cache"),
            ),
        ));
        let mut child = Command::new("/usr/bin/tee")
            .arg(&written)
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .process_group(0)
            .spawn()
            .unwrap();
        {
            let mut inner = lock(&helper.inner);
            inner.stdin = child.stdin.take().map(|stdin| Arc::new(Mutex::new(stdin)));
            inner.child = Some(child);
        }
        let frames = || -> Vec<Value> {
            fs::read_to_string(&written)
                .unwrap_or_default()
                .lines()
                .map(|line| serde_json::from_str::<Value>(line).unwrap()["payload"].clone())
                .collect()
        };
        tauri::async_runtime::block_on(async {
            let acknowledge = |expected: usize| {
                let helper = helper.clone();
                async move {
                    let deadline = Instant::now() + Duration::from_secs(5);
                    while lock(&helper.inner).pending.len() != expected && Instant::now() < deadline
                    {
                        tokio::time::sleep(Duration::from_millis(1)).await;
                    }
                    let id = lock(&helper.inner)
                        .pending
                        .keys()
                        .next()
                        .cloned()
                        .expect("a frame awaits its acknowledgement");
                    let generation = lock(&helper.inner).generation;
                    route_frame(
                        &helper.inner,
                        generation,
                        json!({"version":1,"requestId":id,"sequence":0,"payload":{"kind":"ok"}}),
                    )
                    .unwrap();
                }
            };
            let refresh = |helper: Arc<LocalAiProcessState>| {
                tokio::spawn(async move { helper.refresh_provider_binaries().await })
            };
            // A regression fails the test instead of hanging it.
            let done = |task: tokio::task::JoinHandle<Result<(), String>>| async move {
                tokio::time::timeout(Duration::from_secs(5), task)
                    .await
                    .expect("the call ends")
                    .unwrap()
                    .unwrap()
            };
            // Without agents, a refresh sends only the provider bindings.
            let first = refresh(helper.clone());
            acknowledge(1).await;
            done(first).await;

            let plan::Plan::Npm { agent, .. } = plan::parse(&json!({
                "source":"npm","agentId":"acp:gemini","version":"1.0.0","package":"gemini"
            }))
            .unwrap() else {
                unreachable!()
            };
            let binding = Binding {
                path: "/store/gemini/1.0.0/arm64/bin/agent".into(),
                runtime: Runtime::Native,
                version: "1.0.0".into(),
                source: Source::Crystal,
                verified: true,
                registry_launch: None,
            };
            let bind_helper = helper.clone();
            let bind = tokio::spawn(async move { bind_helper.bind_agent(&agent, &binding).await });
            acknowledge(1).await;
            done(bind).await;

            // The same helper already holds them: a refresh does not repeat the frame.
            let again = refresh(helper.clone());
            acknowledge(1).await;
            done(again).await;

            // A restarted helper (a new generation) has lost them and gets them after the
            // provider bindings.
            lock(&helper.inner).generation += 1;
            let restarted = refresh(helper.clone());
            acknowledge(1).await;
            acknowledge(1).await;
            done(restarted).await;
        });
        let sent = frames();
        let kinds: Vec<&str> = sent.iter().map(|f| f["kind"].as_str().unwrap()).collect();
        assert_eq!(
            kinds,
            [
                "provider-binaries",
                "agent-binaries",
                "provider-binaries",
                "provider-binaries",
                "agent-binaries"
            ]
        );
        assert_eq!(
            sent[1],
            json!({"kind":"agent-binaries","agents":{"acp:gemini":{
                "path":"/store/gemini/1.0.0/arm64/bin/agent","runtime":"native",
                "version":"1.0.0","source":"crystal","verified":true}}})
        );
        assert_eq!(sent[4], sent[1]);
        helper.shutdown();
    }

    #[test]
    fn remembers_at_most_the_most_recently_bound_agents() {
        let mut agents = AgentBindings::default();
        for index in 0..MAX_AGENT_BINDINGS + 1 {
            agents.bind(&format!("acp:agent-{index}"), json!(index));
        }
        assert_eq!(agents.bindings.len(), MAX_AGENT_BINDINGS);
        assert!(!agents.bindings.contains_key("acp:agent-0"));
        // Binding again refreshes an agent: the next one in line goes instead.
        agents.bind("acp:agent-1", json!("again"));
        agents.bind("acp:new", json!("new"));
        assert_eq!(agents.bindings.len(), MAX_AGENT_BINDINGS);
        assert!(agents.bindings.contains_key("acp:agent-1"));
        assert!(!agents.bindings.contains_key("acp:agent-2"));
        assert_eq!(agents.order.len(), MAX_AGENT_BINDINGS);
    }

    #[test]
    fn a_failed_agent_delivery_does_not_fail_the_provider_refresh() {
        let root = tempfile::tempdir().unwrap();
        let helper = Arc::new(LocalAiProcessState::for_test(
            root.path().into(),
            root.path().join("data"),
            super::super::provider_tools::ProviderTools::new(
                root.path().join("tools"),
                root.path().join("cache"),
            ),
        ));
        let mut child = Command::new("/bin/cat")
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .process_group(0)
            .spawn()
            .unwrap();
        {
            let mut inner = lock(&helper.inner);
            inner.stdin = child.stdin.take().map(|stdin| Arc::new(Mutex::new(stdin)));
            inner.child = Some(child);
        }
        helper.agents.lock().unwrap().bind("acp:gemini", json!({}));
        tauri::async_runtime::block_on(async {
            let refresh_helper = helper.clone();
            let refresh =
                tokio::spawn(async move { refresh_helper.refresh_provider_binaries().await });
            for answer in ["ok", "error"] {
                let deadline = Instant::now() + Duration::from_secs(5);
                while lock(&helper.inner).pending.is_empty() && Instant::now() < deadline {
                    tokio::time::sleep(Duration::from_millis(1)).await;
                }
                let id = lock(&helper.inner).pending.keys().next().cloned().unwrap();
                let generation = lock(&helper.inner).generation;
                route_frame(
                    &helper.inner,
                    generation,
                    json!({"version":1,"requestId":id,"sequence":0,"payload":{"kind":answer}}),
                )
                .unwrap();
            }
            tokio::time::timeout(Duration::from_secs(5), refresh)
                .await
                .expect("the refresh ends")
                .unwrap()
                .expect("Claude and Codex bindings are not held back by an agent");
        });
        helper.shutdown();
    }

    #[test]
    fn provider_refresh_waits_for_previous_binding_acknowledgement() {
        let root = tempfile::tempdir().unwrap();
        let providers = super::super::provider_tools::ProviderTools::new(
            root.path().join("tools"),
            root.path().join("cache"),
        );
        let helper = Arc::new(LocalAiProcessState::for_test(
            root.path().into(),
            root.path().join("data"),
            providers,
        ));
        // The transport accepts requests while this test deliberately controls
        // acknowledgements. No provider, credentials, or helper bundle is used.
        let mut child = Command::new("/bin/cat")
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .process_group(0)
            .spawn()
            .unwrap();
        {
            let mut inner = lock(&helper.inner);
            inner.stdin = child.stdin.take().map(|stdin| Arc::new(Mutex::new(stdin)));
            inner.child = Some(child);
        }
        tauri::async_runtime::block_on(async {
            let inner = &helper.inner;
            let pending = |count| async move {
                while lock(inner).pending.len() != count {
                    tokio::time::sleep(Duration::from_millis(1)).await;
                }
            };
            let first_helper = helper.clone();
            let first = tokio::spawn(async move { first_helper.refresh_provider_binaries().await });
            tokio::time::timeout(Duration::from_secs(5), pending(1))
                .await
                .unwrap();
            let second_helper = helper.clone();
            let second =
                tokio::spawn(async move { second_helper.refresh_provider_binaries().await });
            let overlapping = tokio::time::timeout(Duration::from_millis(100), pending(2)).await;
            let acknowledge = || {
                let request_id = lock(&helper.inner).pending.keys().next().unwrap().clone();
                route_frame(
                    &helper.inner,
                    0,
                    json!({
                        "version":1,"requestId":request_id,"sequence":0,"payload":{"kind":"ok"}
                    }),
                )
                .unwrap();
            };
            // Release the deliberately slow old delivery before awaiting both.
            acknowledge();
            tokio::time::timeout(Duration::from_secs(5), pending(1))
                .await
                .unwrap();
            acknowledge();
            let within = Duration::from_secs(5);
            tokio::time::timeout(within, first)
                .await
                .expect("the first refresh ends")
                .unwrap()
                .unwrap();
            tokio::time::timeout(within, second)
                .await
                .expect("the second refresh ends")
                .unwrap()
                .unwrap();
            assert!(
                overlapping.is_err(),
                "a later refresh must not overtake an unacknowledged snapshot"
            );
        });
        helper.shutdown();
    }
}

#[cfg(test)]
mod routing_tests {
    use super::*;

    #[test]
    fn the_replayed_bind_reply_is_consumed_without_a_waiter() {
        let mut pending = HashMap::new();
        pending.insert("native-rebind-1-2".to_owned(), Pending::Discard);
        let inner = Arc::new(Mutex::new(Inner {
            generation: 2,
            pending,
            principal: Some("alice".into()),
            ..Default::default()
        }));
        route_frame(
            &inner,
            2,
            frame("native-rebind-1-2", 0, json!({"kind":"ok"})),
        )
        .unwrap();
        assert!(lock(&inner).pending.is_empty());
    }

    pub(super) fn recording_channel() -> (Channel<Value>, Arc<Mutex<Vec<Value>>>) {
        let frames = Arc::new(Mutex::new(Vec::new()));
        let sink = frames.clone();
        let channel = Channel::new(move |body| {
            if let tauri::ipc::InvokeResponseBody::Json(json) = body {
                sink.lock()
                    .unwrap()
                    .push(serde_json::from_str(&json).unwrap());
            }
            Ok(())
        });
        (channel, frames)
    }

    pub(super) fn frame(request_id: &str, sequence: u64, payload: Value) -> Value {
        json!({"version":1,"requestId":request_id,"sequence":sequence,"payload":payload})
    }

    #[test]
    fn editor_diagnostic_callbacks_do_not_hold_the_process_lock() {
        let inner = Arc::new(Mutex::new(Inner {
            generation: 1,
            ..Default::default()
        }));
        observe_editor(&inner, |_| {
            assert!(
                inner.try_lock().is_ok(),
                "diagnostics held the routing lock"
            );
        });
    }

    #[test]
    fn editor_transport_observes_routing_and_fences_stale_generation_and_library_cancel() {
        let (channel, _) = recording_channel();
        let mut pending = HashMap::new();
        pending.insert("sub".to_owned(), Pending::Stream(channel));
        let inner = Arc::new(Mutex::new(Inner {
            generation: 2,
            pending,
            ..Default::default()
        }));
        let request = json!({"kind":"editor-request","requestToken":"token","libraryId":"library","ownerId":"child","request":{"op":"geometry","documentId":"doc","crystal":"private text"}});
        route_frame(&inner, 1, frame("sub", 0, request.clone())).unwrap();
        assert!(observe_editor(&inner, |diagnostics| diagnostics.snapshot("token")).is_none());
        route_frame(&inner, 2, frame("sub", 0, request)).unwrap();
        let snapshot = observe_editor(&inner, |diagnostics| diagnostics.snapshot("token")).unwrap();
        assert_eq!(snapshot["lastStage"], "channel-dispatched");
        assert_eq!(snapshot["routing"]["ownerId"], "child");
        assert!(!snapshot.to_string().contains("private text"));
        route_frame(&inner, 2, frame("sub", 1, json!({"kind":"editor-request-cancel","requestToken":"token","libraryId":"another"}))).unwrap();
        assert!(observe_editor(&inner, |diagnostics| diagnostics.snapshot("token")).is_some());
        route_frame(&inner, 2, frame("sub", 2, json!({"kind":"editor-request-cancel","requestToken":"token","libraryId":"library"}))).unwrap();
        assert!(observe_editor(&inner, |diagnostics| diagnostics.snapshot("token")).is_none());
        observe_editor(&inner, |diagnostics| {
            diagnostics.stage("token", "late-response")
        });
        assert!(observe_editor(&inner, |diagnostics| diagnostics.snapshot("token")).is_none());
    }

    #[test]
    fn agent_rpc_stream_is_routed_by_request_until_its_end() {
        let (channel, frames) = recording_channel();
        let mut pending = HashMap::new();
        pending.insert("rpc".to_owned(), Pending::Stream(channel));
        let inner = Arc::new(Mutex::new(Inner {
            generation: 1,
            pending,
            ..Default::default()
        }));
        route_frame(
            &inner,
            1,
            frame(
                "rpc",
                0,
                json!({"kind":"agent-rpc-head","status":200,"headers":{}}),
            ),
        )
        .unwrap();
        route_frame(
            &inner,
            1,
            frame("rpc", 1, json!({"kind":"agent-rpc-chunk","data":"AA=="})),
        )
        .unwrap();
        assert!(
            lock(&inner).pending.contains_key("rpc"),
            "a chunk does not end the stream"
        );
        route_frame(&inner, 1, frame("rpc", 2, json!({"kind":"agent-rpc-end"}))).unwrap();
        assert!(
            !lock(&inner).pending.contains_key("rpc"),
            "agent-rpc-end is terminal"
        );
        let kinds: Vec<_> = frames
            .lock()
            .unwrap()
            .iter()
            .map(|f| f["payload"]["kind"].as_str().unwrap().to_owned())
            .collect();
        assert_eq!(
            kinds,
            ["agent-rpc-head", "agent-rpc-chunk", "agent-rpc-end"]
        );
        assert_eq!(
            route_frame(&inner, 1, frame("rpc", 3, json!({"kind":"agent-rpc-end"}))),
            Err("LOCAL_AI_UNCORRELATED_FRAME".into())
        );
    }

    #[test]
    fn agent_rpc_error_and_subscription_end_are_terminal() {
        let (rpc, _) = recording_channel();
        let (subscription, frames) = recording_channel();
        let mut pending = HashMap::new();
        pending.insert("rpc".to_owned(), Pending::Stream(rpc));
        pending.insert("sub".to_owned(), Pending::Stream(subscription));
        let inner = Arc::new(Mutex::new(Inner {
            generation: 1,
            pending,
            ..Default::default()
        }));
        route_frame(
            &inner,
            1,
            frame("rpc", 0, json!({"kind":"error","code":"UNAVAILABLE"})),
        )
        .unwrap();
        assert!(!lock(&inner).pending.contains_key("rpc"));
        route_frame(
            &inner,
            1,
            frame(
                "sub",
                0,
                json!({"kind":"document-agent-update","documentId":"d","update":"AA=="}),
            ),
        )
        .unwrap();
        route_frame(
            &inner,
            1,
            frame(
                "sub",
                1,
                json!({"kind":"document-resync-required","documentId":"d"}),
            ),
        )
        .unwrap();
        route_frame(
            &inner,
            1,
            frame(
                "sub",
                2,
                json!({"kind":"editor-request","requestToken":"t","request":{"op":"geometry"}}),
            ),
        )
        .unwrap();
        assert!(
            lock(&inner).pending.contains_key("sub"),
            "an editor request does not end the subscription"
        );
        route_frame(
            &inner,
            1,
            frame("sub", 3, json!({"kind":"document-subscription-end"})),
        )
        .unwrap();
        assert!(!lock(&inner).pending.contains_key("sub"));
        assert_eq!(frames.lock().unwrap().len(), 4);
    }

    #[test]
    fn raw_reply_keeps_the_helpers_error_code() {
        let (sender, receiver) = mpsc::channel();
        let mut pending = HashMap::new();
        pending.insert("doc".to_owned(), Pending::Raw(sender));
        let inner = Arc::new(Mutex::new(Inner {
            generation: 1,
            pending,
            ..Default::default()
        }));
        route_frame(
            &inner,
            1,
            frame("doc", 0, json!({"kind":"error","code":"TOO_LARGE"})),
        )
        .unwrap();
        assert_eq!(
            receiver.try_recv().unwrap(),
            Ok(json!({"kind":"error","code":"TOO_LARGE"}))
        );
        assert!(lock(&inner).pending.is_empty());
    }

    #[test]
    fn canvas_request_from_an_old_helper_is_uncorrelated() {
        let inner = Arc::new(Mutex::new(Inner {
            generation: 1,
            ..Default::default()
        }));
        let frame = json!({"version":1,"requestId":"helper-canvas-1","sequence":0,"payload":{"kind":"canvas-request","request":{}}});
        assert_eq!(
            route_frame(&inner, 1, frame),
            Err("LOCAL_AI_UNCORRELATED_FRAME".into())
        );
    }

    #[test]
    fn wrong_request_id_fails_closed() {
        let inner = Arc::new(Mutex::new(Inner {
            generation: 1,
            ..Default::default()
        }));
        let frame = json!({"version":1,"requestId":"foreign","sequence":0,"payload":{"kind":"ok"}});
        assert_eq!(
            route_frame(&inner, 1, frame),
            Err("LOCAL_AI_UNCORRELATED_FRAME".into())
        );
    }

    #[test]
    fn retired_reader_cannot_fail_or_route_replacement_requests() {
        let (sender, receiver) = mpsc::channel();
        let mut pending = HashMap::new();
        pending.insert("new-request".into(), Pending::Single(sender));
        let inner = Arc::new(Mutex::new(Inner {
            generation: 2,
            pending,
            ..Default::default()
        }));
        let stale_frame =
            json!({"version":1,"requestId":"new-request","sequence":0,"payload":{"kind":"ok"}});
        assert!(route_frame(&inner, 1, stale_frame).is_ok());
        fail_pending(
            &inner,
            &Arc::new(Mutex::new(())),
            "LOCAL_AI_PREMATURE_EOF",
            Some(1),
            Retirement::Failed,
        );
        assert_eq!(lock(&inner).pending.len(), 1);
        assert!(receiver.try_recv().is_err());
    }
}
