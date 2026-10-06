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
    canvas: Option<Channel<Value>>,
}

struct ProcessLaunch {
    root: PathBuf,
    data: PathBuf,
    providers: super::provider_tools::ProviderTools,
}

pub struct LocalAiProcessState {
    launch: Arc<ProcessLaunch>,
    inner: Arc<Mutex<Inner>>,
    next_request: AtomicU64,
    binary_refresh: tokio::sync::Mutex<()>,
}

fn lock(inner: &Arc<Mutex<Inner>>) -> std::sync::MutexGuard<'_, Inner> {
    inner.lock().unwrap_or_else(|error| error.into_inner())
}

fn verify_manifest(root: &Path) -> Result<(), String> {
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

fn stop_child(mut child: Child) {
    let group = -(child.id() as i32);
    unsafe { libc::kill(group, libc::SIGTERM); }
    let deadline = Instant::now() + Duration::from_secs(2);
    while Instant::now() < deadline {
        if child.try_wait().ok().flatten().is_some() { break; }
        std::thread::sleep(Duration::from_millis(20));
    }
    unsafe { libc::kill(group, libc::SIGKILL); }
    let _ = child.wait();
}

fn fail_pending(inner: &Arc<Mutex<Inner>>, code: &str, generation: Option<u64>) {
    let mut state = lock(inner);
    if generation.is_some_and(|generation| generation != state.generation) { return; }
    // Retire this reader before releasing the lock to stop its process group.
    // A replacement may start while the old reader is still winding down.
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
        stop_child(child);
    }
}

fn route_frame(inner: &Arc<Mutex<Inner>>, generation: u64, frame: Value) -> Result<(), String> {
    let id = frame["requestId"].as_str().ok_or("LOCAL_AI_INVALID_FRAME")?.to_owned();
    let kind = frame["payload"]["kind"].as_str().ok_or("LOCAL_AI_INVALID_FRAME")?;
    let mut state = lock(inner);
    if generation != state.generation { return Ok(()); }
    if kind == "canvas-request" && !state.pending.contains_key(&id) {
        if let Some(channel) = &state.canvas {
            channel.send(json!({"requestId":id,"request":frame["payload"]["request"]}))
                .map_err(|_| "LOCAL_AI_CANVAS_DELIVERY_FAILED".to_owned())?;
        } else if let Some(stdin) = &mut state.stdin {
            let refusal = json!({"version":1,"requestId":id,"sequence":0,"payload":{"kind":"canvas-response","error":"UNAVAILABLE"}});
            stdin.write_all(format!("{refusal}\n").as_bytes()).map_err(|_| "LOCAL_AI_IO_FAILED")?;
        }
        return Ok(());
    }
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

fn read_stdout(inner: Arc<Mutex<Inner>>, generation: u64, mut output: impl Read) {
    let mut decoder = FrameDecoder::new();
    let mut chunk = [0u8; 16 * 1024];
    loop {
        match output.read(&mut chunk) {
            Ok(0) => break,
            Ok(n) => match decoder.push(&chunk[..n]) {
                Ok(frames) => {
                    for frame in frames {
                        if route_frame(&inner, generation, frame).is_err() {
                            fail_pending(&inner, "LOCAL_AI_INVALID_FRAME", Some(generation));
                            return;
                        }
                    }
                }
                Err(_) => { fail_pending(&inner, "LOCAL_AI_INVALID_FRAME", Some(generation)); return; }
            },
            Err(_) => break,
        }
    }
    let _ = decoder.finish();
    fail_pending(&inner, "LOCAL_AI_PREMATURE_EOF", Some(generation));
}

impl LocalAiProcessState {
    pub fn new(root: PathBuf, data: PathBuf, providers: super::provider_tools::ProviderTools) -> Self {
        Self {
            launch: Arc::new(ProcessLaunch { root, data, providers }),
            inner: Arc::new(Mutex::new(Inner { generation: 0, child: None, stdin: None, pending: HashMap::new(), canvas: None })),
            next_request: AtomicU64::new(1),
            binary_refresh: tokio::sync::Mutex::new(()),
        }
    }

    async fn ensure(&self) -> Result<(), String> {
        let launch = self.launch.clone();
        let inner = self.inner.clone();
        tauri::async_runtime::spawn_blocking(move || launch.ensure(&inner))
            .await.map_err(|_| "LOCAL_AI_EXECUTOR_UNAVAILABLE".to_owned())?
    }

    pub fn shutdown(&self) {
        fail_pending(&self.inner, "LOCAL_AI_UNAVAILABLE", None);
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
        let request_id = self.request_id();
        let (sender, receiver) = mpsc::channel();
        lock(&self.inner).pending.insert(request_id.clone(), Pending::Single(sender));
        if let Err(error) = self.write(&json!({"version":1,"requestId":request_id,"sequence":0,"payload":payload})) {
            lock(&self.inner).pending.remove(&request_id);
            return Err(error);
        }
        tauri::async_runtime::spawn_blocking(move || receiver.recv_timeout(Duration::from_secs(120)))
            .await.map_err(|_| "LOCAL_AI_UNAVAILABLE".to_owned())?
            .map_err(|_| "LOCAL_AI_TIMEOUT".to_owned())?
    }

    pub async fn execute(&self, request_id: String, assignment: Value, channel: Channel<Value>) -> Result<(), String> {
        self.refresh_provider_binaries().await?;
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

    pub fn subscribe_canvas(&self, channel: Channel<Value>) { lock(&self.inner).canvas = Some(channel); }

    pub fn canvas_response(&self, request_id: String, result: Option<Value>, error: Option<String>) -> Result<(), String> {
        if request_id.is_empty() || request_id.len() > 512 { return Err("LOCAL_AI_INVALID_REQUEST_ID".into()); }
        let payload = match (result, error) {
            (Some(value), None) => json!({"kind":"canvas-response","result":value}),
            (None, Some(value)) if value == "UNAVAILABLE" => json!({"kind":"canvas-response","error":value}),
            _ => return Err("LOCAL_AI_INVALID_CANVAS_RESPONSE".into()),
        };
        self.write(&json!({"version":1,"requestId":request_id,"sequence":0,"payload":payload}))
    }
}

impl ProcessLaunch {
    fn ensure(&self, inner: &Arc<Mutex<Inner>>) -> Result<(), String> {
        let mut state = lock(inner);
        if state.child.is_some() { return Ok(()); }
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
            .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped())
            .process_group(0);
        for (_, variable, binary) in self.providers.helper_bindings(None) {
            command.env(variable, binary);
        }
        let mut child = command.spawn().map_err(|_| "LOCAL_AI_EXECUTOR_UNAVAILABLE")?;
        let stdout = child.stdout.take().ok_or("LOCAL_AI_EXECUTOR_UNAVAILABLE")?;
        let mut stderr = child.stderr.take().ok_or("LOCAL_AI_EXECUTOR_UNAVAILABLE")?;
        let stdin = child.stdin.take().ok_or("LOCAL_AI_EXECUTOR_UNAVAILABLE")?;
        state.stdin = Some(stdin);
        state.child = Some(child);
        state.generation = state.generation.wrapping_add(1);
        let generation = state.generation;
        let inner = Arc::clone(inner);
        std::thread::spawn(move || read_stdout(inner, generation, stdout));
        std::thread::spawn(move || { let mut sink = std::io::sink(); let _ = std::io::copy(&mut stderr, &mut sink); });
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
    fn wrong_request_id_fails_closed() {
        let inner = Arc::new(Mutex::new(Inner { generation: 1, child: None, stdin: None, pending: HashMap::new(), canvas: None }));
        let frame = json!({"version":1,"requestId":"foreign","sequence":0,"payload":{"kind":"ok"}});
        assert_eq!(route_frame(&inner, 1, frame), Err("LOCAL_AI_UNCORRELATED_FRAME".into()));
    }

    #[test]
    fn retired_reader_cannot_fail_or_route_replacement_requests() {
        let (sender, receiver) = mpsc::channel();
        let mut pending = HashMap::new();
        pending.insert("new-request".into(), Pending::Single(sender));
        let inner = Arc::new(Mutex::new(Inner { generation: 2, child: None, stdin: None, pending, canvas: None }));
        let stale_frame = json!({"version":1,"requestId":"new-request","sequence":0,"payload":{"kind":"ok"}});
        assert!(route_frame(&inner, 1, stale_frame).is_ok());
        fail_pending(&inner, "LOCAL_AI_PREMATURE_EOF", Some(1));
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
