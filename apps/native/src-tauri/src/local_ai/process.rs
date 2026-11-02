use std::collections::HashMap;
use std::fs;
use std::io::{Read, Write};
use std::os::unix::fs::PermissionsExt;
use std::os::unix::process::CommandExt;
use std::path::{Component, Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::{mpsc, Arc, Mutex};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant};

use serde::Deserialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use tauri::ipc::Channel;

use super::protocol::{validate_frame, FrameDecoder, MAX_FRAME_BYTES};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Manifest {
    protocol_version: u8,
    runtime_version: String,
    target_arch: String,
    assets: HashMap<String, String>,
}

enum Pending {
    Single(mpsc::Sender<Result<Value, String>>),
    Stream(Channel<Value>),
}

struct Inner {
    generation: u64,
    child: Option<Child>,
    stdin: Option<ChildStdin>,
    pending: HashMap<String, Pending>,
}

struct ProcessLaunch {
    root: PathBuf,
    data: PathBuf,
    providers: super::provider_tools::ProviderTools,
}

pub struct LocalAiProcessState {
    launch: Arc<ProcessLaunch>,
    inner: Arc<Mutex<Inner>>,
    // Always acquire lifecycle before inner. It spans spawn/teardown, while
    // inner remains available to readers and request routing during process I/O.
    lifecycle: Arc<Mutex<()>>,
    next_request: AtomicU64,
    binary_refresh: tokio::sync::Mutex<()>,
}

fn lock(inner: &Arc<Mutex<Inner>>) -> std::sync::MutexGuard<'_, Inner> {
    inner.lock().unwrap_or_else(|error| error.into_inner())
}

pub(crate) fn verify_manifest(root: &Path) -> Result<(), String> {
    let manifest: Manifest = serde_json::from_slice(&fs::read(root.join("manifest.json")).map_err(|_| "LOCAL_AI_ARTIFACT_MISSING")?)
        .map_err(|_| "LOCAL_AI_ARTIFACT_INVALID")?;
    let arch = if cfg!(target_arch = "aarch64") { "arm64" } else { "x64" };
    if manifest.protocol_version != 1 || manifest.target_arch != arch ||
       manifest.runtime_version.strip_prefix('v').and_then(|version| version.split('.').next()).and_then(|major| major.parse::<u32>().ok()).is_none_or(|major| major < 22) ||
       !manifest.assets.contains_key("bin/node") || !manifest.assets.contains_key("executor.mjs") {
        return Err("LOCAL_AI_ARTIFACT_INCOMPATIBLE".into());
    }
    for (name, expected) in &manifest.assets {
        let relative = Path::new(name);
        if relative.components().any(|part| !matches!(part, Component::Normal(_))) {
            return Err("LOCAL_AI_ARTIFACT_INVALID".into());
        }
        let file = root.join(relative);
        let mut component_path = root.to_path_buf();
        for component in relative.components() {
            component_path.push(component);
            if fs::symlink_metadata(&component_path).map_err(|_| "LOCAL_AI_ARTIFACT_MISSING")?.file_type().is_symlink() {
                return Err("LOCAL_AI_ARTIFACT_INVALID".into());
            }
        }
        if !fs::symlink_metadata(&file).map_err(|_| "LOCAL_AI_ARTIFACT_MISSING")?.file_type().is_file() {
            return Err("LOCAL_AI_ARTIFACT_INVALID".into());
        }
        let actual = format!("sha256:{:x}", Sha256::digest(fs::read(file).map_err(|_| "LOCAL_AI_ARTIFACT_MISSING")?));
        if actual != *expected { return Err("LOCAL_AI_ARTIFACT_TAMPERED".into()); }
    }
    let mut stack = vec![root.to_path_buf()];
    while let Some(directory) = stack.pop() {
        for entry in fs::read_dir(&directory).map_err(|_| "LOCAL_AI_ARTIFACT_INVALID")? {
            let entry = entry.map_err(|_| "LOCAL_AI_ARTIFACT_INVALID")?;
            let path = entry.path();
            let kind = entry.file_type().map_err(|_| "LOCAL_AI_ARTIFACT_INVALID")?;
            if kind.is_dir() { stack.push(path); continue; }
            if !kind.is_file() { return Err("LOCAL_AI_ARTIFACT_INVALID".into()); }
            let name = path.strip_prefix(root).map_err(|_| "LOCAL_AI_ARTIFACT_INVALID")?.to_str().ok_or("LOCAL_AI_ARTIFACT_INVALID")?;
            if name != "manifest.json" && !manifest.assets.contains_key(name) { return Err("LOCAL_AI_ARTIFACT_INVALID".into()); }
        }
    }
    Ok(())
}

#[derive(Clone, Copy)]
enum Retirement {
    Graceful,
    Failed,
}

fn wait_for_child(child: &mut Child, grace: Duration) -> bool {
    let deadline = Instant::now() + grace;
    while Instant::now() < deadline {
        if child.try_wait().ok().flatten().is_some() { return true; }
        std::thread::sleep(Duration::from_millis(20));
    }
    false
}

fn retire_child(mut child: Child, retirement: Retirement) {
    let group = -(child.id() as i32);
    // The caller has dropped stdin. On normal quit, let protocol finally close
    // its provider sessions and persist their proofs before signalling providers.
    // The five-second owner window is bounded; process exit itself is no proof.
    if matches!(retirement, Retirement::Graceful) && wait_for_child(&mut child, Duration::from_secs(5)) {
        unsafe { libc::kill(group, libc::SIGKILL); }
        return;
    }
    unsafe { libc::kill(group, libc::SIGTERM); }
    wait_for_child(&mut child, Duration::from_secs(2));
    unsafe { libc::kill(group, libc::SIGKILL); }
    let _ = child.wait();
}

// Corrupt/failed helpers and the MCP owner retain immediate group termination.
pub(crate) fn stop_child(child: Child) {
    retire_child(child, Retirement::Failed);
}

fn fail_pending(inner: &Arc<Mutex<Inner>>, lifecycle: &Arc<Mutex<()>>, code: &str, generation: Option<u64>, retirement: Retirement) {
    let _lifecycle = lifecycle.lock().unwrap_or_else(|error| error.into_inner());
    let mut state = lock(inner);
    if generation.is_some_and(|generation| generation != state.generation) { return; }
    // Retire the reader immediately, but keep the lifecycle barrier until the
    // old helper has been stopped and reaped. A replacement cannot overlap it.
    state.generation = state.generation.wrapping_add(1);
    for (request_id, pending) in state.pending.drain() {
        match pending {
            Pending::Single(sender) => { let _ = sender.send(Err(code.to_owned())); }
            Pending::Stream(channel) => {
                let _ = channel.send(json!({"version":1,"requestId":request_id,"sequence":0,"payload":{"kind":"error","code":"UNAVAILABLE"}}));
            }
        }
    }
    if let Some(child) = state.child.take() {
        state.stdin.take();
        drop(state);
        retire_child(child, retirement);
    }
}

fn route_frame(inner: &Arc<Mutex<Inner>>, generation: u64, frame: Value) -> Result<(), String> {
    let id = frame["requestId"].as_str().ok_or("LOCAL_AI_INVALID_FRAME")?.to_owned();
    let kind = frame["payload"]["kind"].as_str().ok_or("LOCAL_AI_INVALID_FRAME")?;
    let mut state = lock(inner);
    if generation != state.generation { return Ok(()); }
    let terminal = kind == "error" || (kind == "publication" && frame["payload"]["publication"]["event"]["kind"] == "completed");
    let pending = state.pending.get(&id).ok_or("LOCAL_AI_UNCORRELATED_FRAME")?;
    match pending {
        Pending::Single(_) if frame["sequence"] != 0 => return Err("LOCAL_AI_FRAME_ORDER".into()),
        Pending::Single(_) => {
            let Pending::Single(sender) = state.pending.remove(&id).unwrap() else { unreachable!() };
            let result = if kind == "error" {
                match frame["payload"]["code"].as_str() {
                    Some("AUTH_STORE_UNAVAILABLE") => Err("LOCAL_AI_AUTH_STORE_UNAVAILABLE".into()),
                    Some("AUTH_FAILED") => Err("LOCAL_AI_AUTH_FAILED".into()),
                    _ => Err("LOCAL_AI_UNAVAILABLE".into()),
                }
            } else { Ok(frame["payload"].clone()) };
            let _ = sender.send(result);
        }
        Pending::Stream(channel) => {
            channel.send(frame).map_err(|_| "LOCAL_AI_CHANNEL_CLOSED")?;
            if terminal { state.pending.remove(&id); }
        }
    }
    Ok(())
}

fn read_stdout(inner: Arc<Mutex<Inner>>, lifecycle: Arc<Mutex<()>>, generation: u64, mut output: impl Read) {
    let mut decoder = FrameDecoder::new();
    let mut chunk = [0u8; 16 * 1024];
    loop {
        match output.read(&mut chunk) {
            Ok(0) => break,
            Ok(n) => match decoder.push(&chunk[..n]) {
                Ok(frames) => {
                    for frame in frames {
                        if route_frame(&inner, generation, frame).is_err() {
                            fail_pending(&inner, &lifecycle, "LOCAL_AI_INVALID_FRAME", Some(generation), Retirement::Failed);
                            return;
                        }
                    }
                }
                Err(_) => { fail_pending(&inner, &lifecycle, "LOCAL_AI_INVALID_FRAME", Some(generation), Retirement::Failed); return; }
            },
            Err(_) => break,
        }
    }
    let _ = decoder.finish();
    fail_pending(&inner, &lifecycle, "LOCAL_AI_PREMATURE_EOF", Some(generation), Retirement::Failed);
}

impl LocalAiProcessState {
    pub fn new(root: PathBuf, data: PathBuf, providers: super::provider_tools::ProviderTools) -> Self {
        Self {
            launch: Arc::new(ProcessLaunch { root, data, providers }),
            inner: Arc::new(Mutex::new(Inner { generation: 0, child: None, stdin: None, pending: HashMap::new() })),
            lifecycle: Arc::new(Mutex::new(())),
            next_request: AtomicU64::new(1),
            binary_refresh: tokio::sync::Mutex::new(()),
        }
    }

    async fn ensure(&self) -> Result<(), String> {
        let launch = self.launch.clone();
        let inner = self.inner.clone();
        let lifecycle = self.lifecycle.clone();
        tauri::async_runtime::spawn_blocking(move || launch.ensure(&inner, &lifecycle))
            .await.map_err(|_| "LOCAL_AI_EXECUTOR_UNAVAILABLE".to_owned())?
    }

    pub fn shutdown(&self) {
        fail_pending(&self.inner, &self.lifecycle, "LOCAL_AI_UNAVAILABLE", None, Retirement::Graceful);
    }

    pub async fn shutdown_async(&self) -> Result<(), String> {
        let inner = self.inner.clone();
        let lifecycle = self.lifecycle.clone();
        tauri::async_runtime::spawn_blocking(move || {
            fail_pending(&inner, &lifecycle, "LOCAL_AI_UNAVAILABLE", None, Retirement::Graceful);
        }).await.map_err(|_| "LOCAL_AI_EXECUTOR_UNAVAILABLE".to_owned())
    }

    fn request_id(&self) -> String {
        format!("native-{}-{}", std::process::id(), self.next_request.fetch_add(1, Ordering::Relaxed))
    }

    fn write(&self, frame: &Value) -> Result<(), String> {
        validate_frame(frame)?;
        let encoded = serde_json::to_vec(frame).map_err(|_| "LOCAL_AI_INVALID_FRAME")?;
        if encoded.len() > MAX_FRAME_BYTES { return Err("LOCAL_AI_FRAME_TOO_LARGE".into()); }
        let mut state = lock(&self.inner);
        let stdin = state.stdin.as_mut().ok_or("LOCAL_AI_UNAVAILABLE")?;
        stdin.write_all(&encoded).and_then(|_| stdin.write_all(b"\n"))
            .map_err(|_| "LOCAL_AI_IO_FAILED".to_owned())
    }

    pub(super) async fn refresh_provider_binaries(&self) -> Result<(), String> {
        self.refresh_selected_provider(None).await
    }

    async fn refresh_selected_provider(&self, provider: Option<super::provider_tools::Provider>) -> Result<(), String> {
        // Verify and deliver in order: a slow older snapshot must never
        // overwrite bindings acknowledged for a newer selection.
        let _refresh = self.binary_refresh.lock().await;
        let launch = self.launch.clone();
        let payload = tauri::async_runtime::spawn_blocking(move || {
            let mut bindings: serde_json::Map<String, Value> = launch.providers.helper_bindings(provider)
                .map(|(id, _, binary)| (id.to_owned(), json!(binary))).collect();
            bindings.insert("kind".into(), json!("provider-binaries"));
            Value::Object(bindings)
        }).await.map_err(|_| "LOCAL_AI_EXECUTOR_UNAVAILABLE".to_owned())?;
        let result = self.request_frame(payload).await?;
        if result["kind"] != "ok" { return Err("LOCAL_AI_INVALID_RESPONSE".into()); }
        Ok(())
    }

    pub async fn request(&self, payload: Value) -> Result<Value, String> {
        if payload["kind"] == "discover" || (payload["kind"] == "provider-connect" && payload["request"]["action"] == "start") {
            let provider = payload.get("provider").map(|value| serde_json::from_value(value.clone()).map_err(|_| "LOCAL_AI_UNKNOWN_PROVIDER".to_owned())).transpose()?;
            self.refresh_selected_provider(provider).await?;
        }
        self.request_frame(payload).await
    }

    async fn request_frame(&self, payload: Value) -> Result<Value, String> {
        self.ensure().await?;
        let project_creation = payload["kind"] == "local-project-create";
        let request_id = self.request_id();
        let (sender, receiver) = mpsc::channel();
        lock(&self.inner).pending.insert(request_id.clone(), Pending::Single(sender));
        if let Err(error) = self.write(&json!({"version":1,"requestId":request_id,"sequence":0,"payload":payload})) {
            lock(&self.inner).pending.remove(&request_id);
            return Err(error);
        }
        // Project preparation owns its bounded subprocess deadlines. A second
        // timeout here could report failure while queued creation later succeeds.
        tauri::async_runtime::spawn_blocking(move || {
            if project_creation { receiver.recv().map_err(|_| "LOCAL_AI_UNAVAILABLE".to_owned()) }
            else { receiver.recv_timeout(Duration::from_secs(120)).map_err(|_| "LOCAL_AI_TIMEOUT".to_owned()) }
        }).await.map_err(|_| "LOCAL_AI_UNAVAILABLE".to_owned())??
    }

    pub async fn execute(&self, request_id: String, assignment: Value, channel: Channel<Value>) -> Result<(), String> {
        // Only inference can launch a provider. Host operations, session teardown
        // and receipt settlement must not queue behind CLI verification/delivery.
        if assignment["settlementOnly"] != true && matches!(
            assignment["command"]["kind"].as_str(),
            Some("session.open" | "session.run-turn")
        ) {
            self.refresh_provider_binaries().await?;
        }
        self.ensure().await?;
        if request_id.is_empty() || request_id.len() > 512 { return Err("LOCAL_AI_INVALID_REQUEST_ID".into()); }
        {
            let mut state = lock(&self.inner);
            if state.pending.contains_key(&request_id) { return Err("LOCAL_AI_REQUEST_COLLISION".into()); }
            state.pending.insert(request_id.clone(), Pending::Stream(channel));
        }
        if let Err(error) = self.write(&json!({"version":1,"requestId":request_id,"sequence":0,"payload":{"kind":"execute","assignment":assignment}})) {
            lock(&self.inner).pending.remove(&request_id);
            return Err(error);
        }
        Ok(())
    }

}

impl ProcessLaunch {
    fn ensure(&self, inner: &Arc<Mutex<Inner>>, lifecycle: &Arc<Mutex<()>>) -> Result<(), String> {
        let _lifecycle = lifecycle.lock().unwrap_or_else(|error| error.into_inner());
        if lock(inner).child.is_some() { return Ok(()); }
        verify_manifest(&self.root)?;
        fs::create_dir_all(&self.data).map_err(|_| "LOCAL_AI_DATA_UNAVAILABLE")?;
        fs::set_permissions(&self.data, fs::Permissions::from_mode(0o700)).map_err(|_| "LOCAL_AI_DATA_UNAVAILABLE")?;
        let home = std::env::var("HOME").map_err(|_| "LOCAL_AI_HOME_UNAVAILABLE")?;
        let bin = self.root.join("bin");
        let path = format!("{}:{home}/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin", bin.display());
        let mut command = Command::new(bin.join("node"));
        command.arg(self.root.join("executor.mjs"))
            .arg("--app-data").arg(&self.data)
            .env_clear().env("HOME", &home).env("PATH", path)
            .env("LANG", "en_US.UTF-8")
            .env("DISABLE_UPDATES", "1")
            .env("DISABLE_AUTOUPDATER", "1")
            .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::inherit())
            .process_group(0);
        // Preserve only the explicit debug opt-in, never the parent environment.
        #[cfg(debug_assertions)]
        if std::env::var("CRYSTAL_AGENT_TRACE").as_deref() == Ok("1") {
            command.env("CRYSTAL_AGENT_TRACE", "1");
        }
        for (_, variable, binary) in self.providers.helper_bindings(None) {
            command.env(variable, binary);
        }
        let mut child = command.spawn().map_err(|_| "LOCAL_AI_EXECUTOR_UNAVAILABLE")?;
        let stdout = child.stdout.take().ok_or("LOCAL_AI_EXECUTOR_UNAVAILABLE")?;
        let stdin = child.stdin.take().ok_or("LOCAL_AI_EXECUTOR_UNAVAILABLE")?;
        let mut state = lock(inner);
        state.stdin = Some(stdin);
        state.child = Some(child);
        state.generation = state.generation.wrapping_add(1);
        let generation = state.generation;
        let inner = Arc::clone(inner);
        let lifecycle = Arc::clone(lifecycle);
        std::thread::spawn(move || read_stdout(inner, lifecycle, generation, stdout));
        Ok(())
    }

}

impl Drop for LocalAiProcessState {
    fn drop(&mut self) { self.shutdown(); }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn graceful_shutdown_allows_close_after_eof_beyond_the_old_force_deadline() {
        let directory = tempfile::tempdir().unwrap();
        let ready = directory.path().join("ready");
        let closed = directory.path().join("closed");
        let forced = directory.path().join("forced");
        let helper = LocalAiProcessState::new(directory.path().into(), directory.path().join("data"),
            super::super::provider_tools::ProviderTools::new(directory.path().join("tools"), directory.path().join("cache")));
        let mut child = Command::new("/bin/sh")
            .arg("-c").arg("trap 'printf forced > \"$3\"; exit 0' TERM; printf ready > \"$1\"; while IFS= read -r line; do :; done; exec 1>&-; /bin/sleep 2.2; printf closed > \"$2\"")
            .arg("fixture").arg(&ready).arg(&closed).arg(&forced)
            .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null())
            .process_group(0).spawn().unwrap();
        let output = child.stdout.take().unwrap();
        {
            let mut state = lock(&helper.inner);
            state.stdin = child.stdin.take();
            state.child = Some(child);
        }
        let inner = helper.inner.clone();
        let lifecycle = helper.lifecycle.clone();
        let reader = std::thread::spawn(move || read_stdout(inner, lifecycle, 0, output));
        let deadline = Instant::now() + Duration::from_secs(5);
        while !ready.exists() && Instant::now() < deadline { std::thread::sleep(Duration::from_millis(5)); }
        assert!(ready.exists());
        helper.shutdown();
        reader.join().unwrap();
        assert!(closed.exists(), "normal retirement killed the helper before its owned close completed");
        assert!(!forced.exists(), "normal retirement signalled the provider group before close completed");
        assert!(lock(&helper.inner).child.is_none());
    }

    #[test]
    fn live_shutdown_leaves_the_async_caller_schedulable() {
        let directory = tempfile::tempdir().unwrap();
        let ready = directory.path().join("ready");
        let retiring = directory.path().join("retiring");
        let release = directory.path().join("release");
        let helper = LocalAiProcessState::new(directory.path().into(), directory.path().join("data"),
            super::super::provider_tools::ProviderTools::new(directory.path().join("tools"), directory.path().join("cache")));
        let mut child = Command::new("/bin/sh")
            .arg("-c").arg("trap 'exit 1' TERM; printf ready > \"$1\"; while IFS= read -r line; do :; done; printf retiring > \"$2\"; while [ ! -f \"$3\" ]; do /bin/sleep 0.01; done")
            .arg("fixture").arg(&ready).arg(&retiring).arg(&release)
            .stdin(Stdio::piped()).stdout(Stdio::null()).stderr(Stdio::null())
            .process_group(0).spawn().unwrap();
        let pid = child.id();
        { let mut state = lock(&helper.inner); state.stdin = child.stdin.take(); state.child = Some(child); }
        let deadline = Instant::now() + Duration::from_secs(5);
        while !ready.exists() && Instant::now() < deadline { std::thread::sleep(Duration::from_millis(5)); }
        assert!(ready.exists());
        let runtime = tokio::runtime::Builder::new_current_thread().enable_time().build().unwrap();
        let (result, caller_ran_during_close) = runtime.block_on(async {
            futures_util::future::join(helper.shutdown_async(), async {
                while !retiring.exists() { tokio::time::sleep(Duration::from_millis(5)).await; }
                let still_closing = unsafe { libc::kill(pid as i32, 0) } == 0;
                fs::write(&release, "release").unwrap();
                still_closing
            }).await
        });
        result.unwrap();
        assert!(caller_ran_during_close, "live shutdown blocked its async caller until process termination");
    }

    #[test]
    fn unresponsive_graceful_helper_uses_bounded_group_fallback() {
        let directory = tempfile::tempdir().unwrap();
        let ready = directory.path().join("ready");
        let forced = directory.path().join("forced");
        let helper = Arc::new(LocalAiProcessState::new(directory.path().into(), directory.path().join("data"),
            super::super::provider_tools::ProviderTools::new(directory.path().join("tools"), directory.path().join("cache"))));
        let mut child = Command::new("/bin/sh")
            .arg("-c").arg("trap 'printf forced > \"$2\"' TERM; printf ready > \"$1\"; while :; do /bin/sleep 0.02; done")
            .arg("fixture").arg(&ready).arg(&forced)
            .stdin(Stdio::piped()).stdout(Stdio::null()).stderr(Stdio::null())
            .process_group(0).spawn().unwrap();
        let pid = child.id();
        { let mut state = lock(&helper.inner); state.stdin = child.stdin.take(); state.child = Some(child); }
        let deadline = Instant::now() + Duration::from_secs(5);
        while !ready.exists() && Instant::now() < deadline { std::thread::sleep(Duration::from_millis(5)); }
        assert!(ready.exists());
        let (sender, receiver) = mpsc::channel();
        let stopping = helper.clone();
        let shutdown = std::thread::spawn(move || { stopping.shutdown(); let _ = sender.send(()); });
        let finished = receiver.recv_timeout(Duration::from_secs(10)).is_ok();
        if !finished { unsafe { libc::kill(-(pid as i32), libc::SIGKILL); } }
        shutdown.join().unwrap();
        assert!(finished, "graceful retirement exceeded its bounded failure fallback");
        assert!(forced.exists(), "unresponsive helper did not receive group termination");
        assert_ne!(unsafe { libc::kill(pid as i32, 0) }, 0, "forced helper was not reaped");
    }

    #[test]
    fn replacement_helper_waits_for_previous_teardown() {
        let directory = tempfile::tempdir().unwrap();
        let root = directory.path().join("runtime");
        fs::create_dir_all(root.join("bin")).unwrap();
        fs::write(root.join("executor.mjs"), "").unwrap();
        fs::write(root.join("bin/node"), "#!/bin/sh\nexec /bin/cat\n").unwrap();
        fs::set_permissions(root.join("bin/node"), fs::Permissions::from_mode(0o700)).unwrap();
        let assets: HashMap<_, _> = ["bin/node", "executor.mjs"].into_iter().map(|name| {
            (name, format!("sha256:{:x}", Sha256::digest(fs::read(root.join(name)).unwrap())))
        }).collect();
        fs::write(root.join("manifest.json"), serde_json::to_vec(&json!({
            "protocolVersion": 1, "runtimeVersion": "v24.21.0",
            "targetArch": if cfg!(target_arch = "aarch64") { "arm64" } else { "x64" },
            "assets": assets,
        })).unwrap()).unwrap();
        let helper = Arc::new(LocalAiProcessState::new(root, directory.path().join("data"),
            super::super::provider_tools::ProviderTools::new(directory.path().join("tools"), directory.path().join("cache"))));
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
            state.stdin = child.stdin.take();
            state.child = Some(child);
        }
        let wait_for = |path: &Path| {
            let deadline = Instant::now() + Duration::from_secs(10);
            while !path.exists() && Instant::now() < deadline { std::thread::sleep(Duration::from_millis(5)); }
            assert!(path.exists(), "fixture failed to reach {}", path.display());
        };
        wait_for(&ready);
        let stopping = helper.clone();
        let teardown = std::thread::spawn(move || stopping.shutdown());
        wait_for(&retiring);
        // Teardown must leave the transport lock available for stale reader routing.
        assert!(helper.inner.try_lock().is_ok());
        let response = tauri::async_runtime::block_on(helper.request(json!({"kind":"fixture"}))).unwrap();
        assert_eq!(response, json!({"kind":"fixture"}));
        let previous_still_running = unsafe { libc::kill(previous_pid as i32, 0) } == 0;
        teardown.join().unwrap();
        helper.shutdown();
        assert!(!previous_still_running, "replacement started before previous helper teardown completed");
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
            assert!(output.status.success(), "helper probe failed: {} {}", String::from_utf8_lossy(&output.stdout), String::from_utf8_lossy(&output.stderr));
            assert!(String::from_utf8_lossy(&output.stderr).contains(DIAGNOSTIC), "helper diagnostic was discarded");
            return;
        }
        let directory = tempfile::tempdir().unwrap();
        let root = directory.path().join("runtime");
        fs::create_dir_all(root.join("bin")).unwrap();
        fs::write(root.join("executor.mjs"), "").unwrap();
        fs::write(root.join("bin/node"), format!(
            "#!/bin/sh\nprintf '%s\\n' '{DIAGNOSTIC}' >&2\nprintf '%s\\n' '{{\"version\":1,\"requestId\":\"probe\",\"sequence\":0,\"payload\":{{\"kind\":\"ok\"}}}}'\nread -r input\n"
        )).unwrap();
        fs::set_permissions(root.join("bin/node"), fs::Permissions::from_mode(0o700)).unwrap();
        let assets: HashMap<_, _> = ["bin/node", "executor.mjs"].into_iter().map(|name| {
            (name, format!("sha256:{:x}", Sha256::digest(fs::read(root.join(name)).unwrap())))
        }).collect();
        fs::write(root.join("manifest.json"), serde_json::to_vec(&json!({
            "protocolVersion": 1, "runtimeVersion": "v24.21.0",
            "targetArch": if cfg!(target_arch = "aarch64") { "arm64" } else { "x64" },
            "assets": assets,
        })).unwrap()).unwrap();
        let helper = LocalAiProcessState::new(root, directory.path().join("data"),
            super::super::provider_tools::ProviderTools::new(directory.path().join("tools"), directory.path().join("cache")));
        let (sender, receiver) = mpsc::channel();
        lock(&helper.inner).pending.insert("probe".into(), Pending::Single(sender));
        helper.launch.ensure(&helper.inner, &helper.lifecycle).unwrap();
        let response = receiver.recv_timeout(Duration::from_secs(5)).expect("helper protocol response").unwrap();
        helper.shutdown();
        assert_eq!(response, json!({"kind":"ok"}));
    }

    #[test]
    fn canvas_request_from_an_old_helper_is_uncorrelated() {
        let inner = Arc::new(Mutex::new(Inner { generation: 1, child: None, stdin: None, pending: HashMap::new() }));
        let frame = json!({"version":1,"requestId":"helper-canvas-1","sequence":0,"payload":{"kind":"canvas-request","request":{}}});
        assert_eq!(route_frame(&inner, 1, frame), Err("LOCAL_AI_UNCORRELATED_FRAME".into()));
    }

    #[test]
    fn wrong_request_id_fails_closed() {
        let inner = Arc::new(Mutex::new(Inner { generation: 1, child: None, stdin: None, pending: HashMap::new() }));
        let frame = json!({"version":1,"requestId":"foreign","sequence":0,"payload":{"kind":"ok"}});
        assert_eq!(route_frame(&inner, 1, frame), Err("LOCAL_AI_UNCORRELATED_FRAME".into()));
    }

    #[test]
    fn retired_reader_cannot_fail_or_route_replacement_requests() {
        let (sender, receiver) = mpsc::channel();
        let mut pending = HashMap::new();
        pending.insert("new-request".into(), Pending::Single(sender));
        let inner = Arc::new(Mutex::new(Inner { generation: 2, child: None, stdin: None, pending }));
        let stale_frame = json!({"version":1,"requestId":"new-request","sequence":0,"payload":{"kind":"ok"}});
        assert!(route_frame(&inner, 1, stale_frame).is_ok());
        fail_pending(&inner, &Arc::new(Mutex::new(())), "LOCAL_AI_PREMATURE_EOF", Some(1), Retirement::Failed);
        assert_eq!(lock(&inner).pending.len(), 1);
        assert!(receiver.try_recv().is_err());
    }

    #[test]
    fn stopping_one_helper_tree_leaves_another_profile_running() {
        let spawn_tree = || Command::new("/bin/sh")
            .arg("-c").arg("/bin/sleep 30 & wait")
            .stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null())
            .process_group(0).spawn().expect("spawn isolated process group");
        let first = spawn_tree();
        let mut second = spawn_tree();
        stop_child(first);
        let second_survived = second.try_wait().expect("inspect second helper").is_none();
        stop_child(second);
        assert!(second_survived, "closing one app must not stop another profile");
    }

    #[test]
    fn host_execution_and_settlement_do_not_wait_for_provider_verification() {
        let root = tempfile::tempdir().unwrap();
        let helper = LocalAiProcessState::new(
            root.path().into(), root.path().join("data"),
            super::super::provider_tools::ProviderTools::new(root.path().join("tools"), root.path().join("cache")),
        );
        let mut child = Command::new("/bin/cat")
            .stdin(Stdio::piped()).stdout(Stdio::null()).stderr(Stdio::null())
            .process_group(0).spawn().unwrap();
        {
            let mut inner = lock(&helper.inner);
            inner.stdin = child.stdin.take();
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
            ] {
                let mut inference = assignment.clone();
                inference["command"] = command;
                assert!(tokio::time::timeout(Duration::from_millis(100),
                    helper.execute("inference".into(), inference.clone(), Channel::new(|_| Ok(())))
                ).await.is_err(), "inference must still wait for verified bindings");
                inference["settlementOnly"] = json!(true);
                tokio::time::timeout(Duration::from_millis(100),
                    helper.execute(format!("settlement-{}", inference["command"]["kind"]), inference, Channel::new(|_| Ok(())))
                ).await.expect("receipt settlement must not verify providers").unwrap();
            }
            drop(refresh);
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
        let helper = Arc::new(LocalAiProcessState::new(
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
            inner.stdin = child.stdin.take();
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
            let second = tokio::spawn(async move { second_helper.refresh_provider_binaries().await });
            let overlapping = tokio::time::timeout(Duration::from_millis(100), pending(2)).await;
            let acknowledge = || {
                let request_id = lock(&helper.inner).pending.keys().next().unwrap().clone();
                route_frame(&helper.inner, 0, json!({
                    "version":1,"requestId":request_id,"sequence":0,"payload":{"kind":"ok"}
                })).unwrap();
            };
            // Release the deliberately slow old delivery before awaiting both.
            acknowledge();
            tokio::time::timeout(Duration::from_secs(5), pending(1))
                .await
                .unwrap();
            acknowledge();
            first.await.unwrap().unwrap();
            second.await.unwrap().unwrap();
            assert!(
                overlapping.is_err(),
                "a later refresh must not overtake an unacknowledged snapshot"
            );
        });
        helper.shutdown();
    }
}
