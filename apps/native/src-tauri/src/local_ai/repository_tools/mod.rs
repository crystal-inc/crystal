//! Device-owned Git tools. The catalog pins official release archives AND each
//! installed file, so a later launch verifies the complete portable Git runtime.
//! No provider identity, credential lookup, or global installation belongs here.
use super::provider_tools::{
    download::Stop,
    storage::{file_digest, private_directory, require_space},
};
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::{HashMap, HashSet},
    fs,
    io::{Read, Write},
    os::unix::{
        fs::{symlink, PermissionsExt},
        process::CommandExt,
    },
    path::{Component, Path, PathBuf},
    process::{Command, Stdio},
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use tauri::{ipc::Channel, State};

const FAILED: &str = "REPOSITORY_TOOL_FAILED";
const CANCELLED: &str = "REPOSITORY_CANCELLED";
const MAX_EXPANDED: u64 = 384 * 1024 * 1024;
const MAX_ENTRIES: usize = 4096;

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Tool {
    Git,
    Github,
}
impl Tool {
    fn name(self) -> &'static str {
        match self {
            Self::Git => "git",
            Self::Github => "github",
        }
    }
    fn command(self) -> &'static str {
        match self {
            Self::Git => "git",
            Self::Github => "gh",
        }
    }
}

#[derive(Clone, Deserialize)]
#[serde(deny_unknown_fields)]
struct Artifact {
    tool: Tool,
    architecture: String,
    version: String,
    url: String,
    sha256: String,
    bytes: u64,
    executable: String,
    prefix: String,
    entries: Vec<Entry>,
}
#[derive(Clone, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase", deny_unknown_fields)]
enum Entry {
    Directory {
        path: String,
    },
    File {
        path: String,
        sha256: String,
        bytes: u64,
        executable: bool,
    },
    Symlink {
        path: String,
        target: String,
    },
}
impl Entry {
    fn path(&self) -> &str {
        match self {
            Self::Directory { path } | Self::File { path, .. } | Self::Symlink { path, .. } => path,
        }
    }
}
fn artifact(tool: Tool) -> Result<Artifact, String> {
    let architecture = if cfg!(target_arch = "aarch64") {
        "arm64"
    } else {
        "x64"
    };
    let catalog: Vec<Artifact> =
        serde_json::from_str(include_str!("catalog.json")).map_err(|_| FAILED)?;
    catalog
        .into_iter()
        .find(|a| a.tool == tool && a.architecture == architecture)
        .ok_or(FAILED.into())
}
fn safe_relative(path: &Path) -> bool {
    !path.as_os_str().is_empty() && path.components().all(|c| matches!(c, Component::Normal(_)))
}

/// No shell and bounded wait/output: a broken PATH executable cannot hold the
/// app or make the operating system's Git installer prompt appear.
fn output(binary: &Path, args: &[&str]) -> Option<String> {
    let mut child = Command::new(binary)
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .process_group(0)
        .spawn()
        .ok()?;
    let stdout = child.stdout.take()?;
    let (sender, receiver) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let mut bytes = Vec::new();
        let _ = stdout.take(8193).read_to_end(&mut bytes);
        let _ = sender.send(bytes);
    });
    let deadline = Instant::now() + Duration::from_secs(3);
    let success = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status.success(),
            Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(10)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                break false;
            }
        }
    };
    // Version probes never own persistent child processes.
    unsafe {
        libc::kill(-(child.id() as i32), libc::SIGKILL);
    }
    // Even when an invalid executable forks a child retaining stdout, do not
    // join that reader: its bounded pipe read must not hold tool discovery.
    if !success {
        return None;
    }
    let bytes = receiver.recv_timeout(Duration::from_millis(100)).ok()?;
    if bytes.len() > 8192 {
        return None;
    }
    String::from_utf8(bytes).ok()
}
fn usable(binary: &Path, tool: Tool) -> bool {
    if !binary.is_absolute() || !binary.is_file() {
        return false;
    }
    let Some(version) = output(binary, &["--version"]) else {
        return false;
    };
    match tool {
        Tool::Github => version.starts_with("gh version "),
        Tool::Git => {
            if !version.starts_with("git version ") {
                return false;
            }
            let portable = binary
                .parent()
                .and_then(Path::parent)
                .map(|root| root.join("libexec/git-core"));
            let exec =
                if let Some(portable) = portable.filter(|p| p.join("git-remote-https").is_file()) {
                    portable
                } else {
                    let Some(exec) = output(binary, &["--exec-path"]) else {
                        return false;
                    };
                    PathBuf::from(exec.trim())
                };
            exec.is_absolute() && exec.join("git-remote-https").is_file()
        }
    }
}
fn installed_system(tool: Tool) -> Option<PathBuf> {
    let mut directories = std::env::var_os("PATH")
        .map(|p| std::env::split_paths(&p).collect::<Vec<_>>())
        .unwrap_or_default();
    directories.extend([
        PathBuf::from("/opt/homebrew/bin"),
        PathBuf::from("/usr/local/bin"),
    ]);
    if tool == Tool::Git {
        // /usr/bin/git is an installer-launching shim on clean Macs. Resolve
        // the selected developer tool without executing that shim.
        if let Some(developer) = output(Path::new("/usr/bin/xcode-select"), &["-p"]) {
            let developer = PathBuf::from(developer.trim());
            directories.push(developer.join("usr/bin"));
        }
    }
    let mut visited = HashSet::new();
    for directory in directories {
        if !directory.is_absolute() {
            continue;
        }
        let candidate = directory.join(tool.command());
        if tool == Tool::Git && candidate == Path::new("/usr/bin/git") {
            continue;
        }
        let Ok(candidate) = fs::canonicalize(candidate) else {
            continue;
        };
        if tool == Tool::Git && candidate == Path::new("/usr/bin/git") {
            continue;
        }
        if visited.insert(candidate.clone()) && usable(&candidate, tool) {
            return Some(candidate);
        }
    }
    None
}

fn verify(root: &Path, artifact: &Artifact, stop: Option<&Stop>) -> Result<PathBuf, String> {
    if !root.is_absolute()
        || fs::symlink_metadata(root)
            .map_err(|_| FAILED)?
            .file_type()
            .is_symlink()
    {
        return Err(FAILED.into());
    }
    let canonical_root = fs::canonicalize(root).map_err(|_| FAILED)?;
    let mut expected = HashSet::new();
    for entry in &artifact.entries {
        if stop.is_some_and(Stop::stopped) {
            return Err(CANCELLED.into());
        }
        if !safe_relative(Path::new(entry.path())) || !expected.insert(entry.path()) {
            return Err(FAILED.into());
        }
        let path = root.join(entry.path());
        let metadata = fs::symlink_metadata(&path).map_err(|_| FAILED)?;
        match entry {
            Entry::Directory { .. } if metadata.is_dir() && !metadata.file_type().is_symlink() => {}
            Entry::File {
                sha256,
                bytes,
                executable,
                ..
            } if metadata.is_file()
                && metadata.len() == *bytes
                && !metadata.file_type().is_symlink() =>
            {
                if file_digest(&path).map_err(|_| FAILED)? != *sha256
                    || (metadata.permissions().mode() & 0o111 != 0) != *executable
                {
                    return Err(FAILED.into());
                }
            }
            Entry::Symlink { target, .. }
                if metadata.file_type().is_symlink()
                    && safe_relative(Path::new(target))
                    && Path::new(target).components().count() == 1 =>
            {
                if fs::read_link(&path).map_err(|_| FAILED)? != Path::new(target) {
                    return Err(FAILED.into());
                }
                let target = fs::canonicalize(&path).map_err(|_| FAILED)?;
                if !target.starts_with(&canonical_root) {
                    return Err(FAILED.into());
                }
            }
            _ => return Err(FAILED.into()),
        }
    }
    let mut directories = vec![root.to_path_buf()];
    let mut count = 0;
    while let Some(directory) = directories.pop() {
        for entry in fs::read_dir(directory).map_err(|_| FAILED)? {
            let entry = entry.map_err(|_| FAILED)?;
            count += 1;
            if count > MAX_ENTRIES {
                return Err(FAILED.into());
            }
            let path = entry.path();
            if !expected.contains(
                path.strip_prefix(root)
                    .map_err(|_| FAILED)?
                    .to_str()
                    .ok_or(FAILED)?,
            ) {
                return Err(FAILED.into());
            }
            if entry.file_type().map_err(|_| FAILED)?.is_dir() {
                directories.push(path);
            }
        }
    }
    if count != expected.len() {
        return Err(FAILED.into());
    }
    let executable = root.join(&artifact.executable);
    if !usable(&executable, artifact.tool) {
        return Err(FAILED.into());
    }
    Ok(executable)
}

/// Paths are compiled into the release manifest. Archive paths, sizes, links,
/// duplicates and expanded bytes are checked before any entry is written.
fn unpack(archive: &Path, root: &Path, artifact: &Artifact, stop: &Stop) -> Result<(), String> {
    let expected: HashMap<_, _> = artifact.entries.iter().map(|e| (e.path(), e)).collect();
    let mut seen = HashSet::new();
    let mut expanded = 0u64;
    if artifact.tool == Tool::Github {
        let mut archive = zip::ZipArchive::new(fs::File::open(archive).map_err(|_| FAILED)?)
            .map_err(|_| FAILED)?;
        if archive.len() > MAX_ENTRIES {
            return Err(FAILED.into());
        }
        let name = format!("{}bin/gh", artifact.prefix);
        let mut found = false;
        for index in 0..archive.len() {
            let mut entry = archive.by_index(index).map_err(|_| FAILED)?;
            let path = entry.enclosed_name().ok_or(FAILED)?;
            if !safe_relative(&path) {
                return Err(FAILED.into());
            }
            if entry.name() != name {
                continue;
            }
            if found || entry.is_symlink() {
                return Err(FAILED.into());
            }
            found = true;
            let Entry::File { bytes, .. } = expected["bin/gh"] else {
                return Err(FAILED.into());
            };
            if entry.size() != *bytes {
                return Err(FAILED.into());
            }
            fs::create_dir(root.join("bin")).map_err(|_| FAILED)?;
            copy(&mut entry, &root.join("bin/gh"), *bytes, true, stop)?;
        }
        return if found { Ok(()) } else { Err(FAILED.into()) };
    }
    let mut archive = tar::Archive::new(flate2::read::GzDecoder::new(
        fs::File::open(archive).map_err(|_| FAILED)?,
    ));
    for entry in archive.entries().map_err(|_| FAILED)? {
        if stop.stopped() {
            return Err(CANCELLED.into());
        }
        let mut entry = entry.map_err(|_| FAILED)?;
        let path = entry.path().map_err(|_| FAILED)?.into_owned();
        if path == Path::new(".") && entry.header().entry_type().is_dir() {
            continue;
        }
        let path: PathBuf = path
            .components()
            .filter(|c| *c != Component::CurDir)
            .collect();
        if !safe_relative(&path) {
            return Err(FAILED.into());
        }
        let name = path.to_str().ok_or(FAILED)?;
        if !seen.insert(name.to_owned()) || seen.len() > MAX_ENTRIES {
            return Err(FAILED.into());
        }
        let expected = expected.get(name).ok_or(FAILED)?;
        let destination = root.join(&path);
        match expected {
            Entry::Directory { .. } if entry.header().entry_type().is_dir() => {
                fs::create_dir(&destination).map_err(|_| FAILED)?
            }
            Entry::File {
                bytes, executable, ..
            } if entry.header().entry_type().is_file() && entry.size() == *bytes => {
                expanded = expanded
                    .checked_add(*bytes)
                    .filter(|n| *n <= MAX_EXPANDED)
                    .ok_or(FAILED)?;
                copy(&mut entry, &destination, *bytes, *executable, stop)?;
            }
            Entry::Symlink { target, .. }
                if entry.header().entry_type().is_symlink()
                    && safe_relative(Path::new(target))
                    && Path::new(target).components().count() == 1 =>
            {
                if entry.link_name().map_err(|_| FAILED)?.as_deref() != Some(Path::new(target)) {
                    return Err(FAILED.into());
                }
                symlink(target, &destination).map_err(|_| FAILED)?;
            }
            _ => return Err(FAILED.into()),
        }
    }
    if seen.len() != expected.len() {
        return Err(FAILED.into());
    }
    Ok(())
}
fn copy(
    source: &mut impl Read,
    destination: &Path,
    expected: u64,
    executable: bool,
    stop: &Stop,
) -> Result<(), String> {
    let mut output = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(destination)
        .map_err(|_| FAILED)?;
    let mut count = 0u64;
    let mut buffer = [0u8; 64 * 1024];
    loop {
        if stop.stopped() {
            return Err(CANCELLED.into());
        }
        let size = source.read(&mut buffer).map_err(|_| FAILED)?;
        if size == 0 {
            break;
        }
        count = count
            .checked_add(size as u64)
            .filter(|n| *n <= expected)
            .ok_or(FAILED)?;
        output.write_all(&buffer[..size]).map_err(|_| FAILED)?;
    }
    if count != expected {
        return Err(FAILED.into());
    }
    output.sync_all().map_err(|_| FAILED)?;
    fs::set_permissions(
        destination,
        fs::Permissions::from_mode(if executable { 0o755 } else { 0o644 }),
    )
    .map_err(|_| FAILED.to_owned())
}

/// Only replace this pinned version's real directory. Quarantine on the same
/// volume keeps a failed publish recoverable; the request's staging owner
/// removes the rejected tree without following any links inside it.
fn publish(root: &Path, destination: &Path, rejected: &Path, parent: &Path) -> Result<(), String> {
    if destination.parent() != Some(parent)
        || fs::symlink_metadata(parent)
            .map_err(|_| FAILED)?
            .file_type()
            .is_symlink()
    {
        return Err(FAILED.into());
    }
    let previous = match fs::symlink_metadata(destination) {
        Ok(metadata) if metadata.is_dir() && !metadata.file_type().is_symlink() => {
            fs::rename(destination, rejected).map_err(|_| FAILED)?;
            true
        }
        Ok(_) => return Err(FAILED.into()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => false,
        Err(_) => return Err(FAILED.into()),
    };
    if fs::rename(root, destination).is_err() {
        if previous {
            let _ = fs::rename(rejected, destination);
        }
        return Err(FAILED.into());
    }
    fs::File::open(parent)
        .and_then(|f| f.sync_all())
        .map_err(|_| FAILED.to_owned())
}

#[derive(Clone)]
pub struct RepositoryTools(Arc<Inner>);
struct Inner {
    root: PathBuf,
    principal: Mutex<Option<String>>,
    gate: tokio::sync::Mutex<()>,
    active: Mutex<HashMap<String, Arc<Stop>>>,
    cancelled: Mutex<HashSet<String>>,
}
struct Operation {
    owner: RepositoryTools,
    id: String,
}
pub(super) struct ControlOperation {
    _operation: Operation,
    stop: Arc<Stop>,
}
impl ControlOperation {
    pub fn check(&self) -> Result<(), String> {
        if self.stop.stopped() {
            Err(CANCELLED.into())
        } else {
            Ok(())
        }
    }
}
impl Drop for Operation {
    fn drop(&mut self) {
        self.owner.0.active.lock().unwrap().remove(&self.id);
    }
}
impl RepositoryTools {
    pub fn new(root: PathBuf) -> Self {
        Self(Arc::new(Inner {
            root,
            principal: Mutex::new(None),
            gate: tokio::sync::Mutex::new(()),
            active: Mutex::new(HashMap::new()),
            cancelled: Mutex::new(HashSet::new()),
        }))
    }
    fn destination(&self, artifact: &Artifact) -> PathBuf {
        self.0.root.join(format!(
            "{}-{}-{}",
            artifact.tool.name(),
            artifact.version,
            artifact.architecture
        ))
    }
    fn selected(&self, tool: Tool) -> Result<Option<(PathBuf, &'static str)>, String> {
        if let Some(binary) = installed_system(tool) {
            return Ok(Some((binary, "system")));
        }
        let artifact = artifact(tool)?;
        if fs::symlink_metadata(&self.0.root)
            .is_ok_and(|metadata| !metadata.is_dir() || metadata.file_type().is_symlink())
        {
            return Err(FAILED.into());
        }
        let destination = self.destination(&artifact);
        if !destination.exists() {
            return Ok(None);
        }
        Ok(verify(&destination, &artifact, None)
            .ok()
            .map(|binary| (binary, "managed")))
    }
    pub async fn runtime(&self) -> Result<Value, String> {
        let owner = self.clone();
        tauri::async_runtime::spawn_blocking(move || {
            let git = owner.selected(Tool::Git)?;
            let mut value = json!({ "git": git.as_ref().map(|s| &s.0), "github": owner.selected(Tool::Github)?.map(|s| s.0) });
            if let Some((binary, "managed")) = git {
                let root = binary.parent().and_then(Path::parent).ok_or(FAILED)?;
                value["gitExecPath"] = json!(root.join("libexec/git-core"));
                value["gitTemplateDir"] = json!(root.join("share/git-core/templates"));
            }
            if let Some(socket) = std::env::var_os("SSH_AUTH_SOCK").map(PathBuf::from).filter(|p| p.is_absolute()) { value["sshAuthSock"] = json!(socket); }
            Ok(value)
        }).await.map_err(|_| FAILED.to_owned())?
    }
    pub async fn connection_runtime(&self) -> Result<Value, String> {
        let owner = self.clone();
        tauri::async_runtime::spawn_blocking(move || {
            Ok(json!({ "git": null, "github": owner.selected(Tool::Github)?.map(|s| s.0) }))
        })
        .await
        .map_err(|_| FAILED.to_owned())?
    }
    async fn status(&self) -> Result<Value, String> {
        let owner = self.clone();
        tauri::async_runtime::spawn_blocking(move || {
            let status = |tool| -> Result<Value, String> {
                let selected = owner.selected(tool)?;
                Ok(json!({ "available": selected.is_some(), "source": selected.map(|s| s.1) }))
            };
            Ok(json!({ "git": status(Tool::Git)?, "github": status(Tool::Github)? }))
        })
        .await
        .map_err(|_| FAILED.to_owned())?
    }
    pub fn cancel(&self, id: &str) {
        let mut cancelled = self.0.cancelled.lock().unwrap();
        // Retain bounded tombstones for cancellation that raced IPC admission.
        if cancelled.len() < 4096 {
            cancelled.insert(id.to_owned());
        }
        if let Some(stop) = self.0.active.lock().unwrap().get(id) {
            stop.stop();
        }
    }
    pub(super) fn control(&self, id: String) -> Result<ControlOperation, String> {
        let stop = Arc::new(Stop::new());
        {
            let mut active = self.0.active.lock().unwrap();
            if active.len() >= 32 || active.contains_key(&id) {
                return Err(FAILED.into());
            }
            active.insert(id.clone(), stop.clone());
        }
        if self.0.cancelled.lock().unwrap().remove(&id) {
            stop.stop();
        }
        let operation = ControlOperation {
            _operation: Operation {
                owner: self.clone(),
                id,
            },
            stop,
        };
        operation.check()?;
        Ok(operation)
    }
    pub fn shutdown(&self) {
        for stop in self.0.active.lock().unwrap().values() {
            stop.stop();
        }
    }
    pub fn bind(&self, principal: Option<&str>) {
        let mut bound = self.0.principal.lock().unwrap();
        if bound.as_deref() != principal {
            self.shutdown();
            *bound = principal.map(str::to_owned);
        }
    }
    async fn prepare(&self, tool: Tool, id: String, channel: Channel<Value>) -> Result<(), String> {
        if id.is_empty() || id.len() > 512 {
            return Err(FAILED.into());
        }
        let stop = Arc::new(Stop::new());
        {
            let mut active = self.0.active.lock().unwrap();
            if active.contains_key(&id) || active.len() >= 16 {
                return Err(FAILED.into());
            }
            active.insert(id.clone(), stop.clone());
        }
        let _operation = Operation {
            owner: self.clone(),
            id: id.clone(),
        };
        if self.0.cancelled.lock().unwrap().remove(&id) {
            stop.stop();
        }
        let _gate = stop.run(self.0.gate.lock()).await.map_err(|_| CANCELLED)?;
        let owner = self.clone();
        let selected = tauri::async_runtime::spawn_blocking(move || owner.selected(tool))
            .await
            .map_err(|_| FAILED)??;
        if stop.stopped() {
            return Err(CANCELLED.into());
        }
        if selected.is_some() {
            let _ = channel.send(json!({ "tool": tool, "phase": "ready" }));
            return Ok(());
        }
        let artifact = artifact(tool)?;
        private_directory(&self.0.root).map_err(|_| FAILED)?;
        require_space(&self.0.root, artifact.bytes + MAX_EXPANDED, None).map_err(|_| FAILED)?;
        let staging = tempfile::Builder::new()
            .prefix(".prepare-")
            .tempdir_in(&self.0.root)
            .map_err(|_| FAILED)?;
        let archive = staging.path().join("archive");
        let result = self
            .install(&artifact, &archive, staging.path(), &stop, &channel)
            .await;
        result.map_err(|error| {
            if stop.stopped() {
                CANCELLED.into()
            } else {
                error
            }
        })
    }
    async fn install(
        &self,
        artifact: &Artifact,
        archive: &Path,
        staging: &Path,
        stop: &Arc<Stop>,
        channel: &Channel<Value>,
    ) -> Result<(), String> {
        let _ = rustls::crypto::ring::default_provider().install_default();
        let client = reqwest::Client::builder()
            .https_only(true)
            .connect_timeout(Duration::from_secs(15))
            .timeout(Duration::from_secs(600))
            .build()
            .map_err(|_| FAILED)?;
        let response = stop
            .run(
                client
                    .get(&artifact.url)
                    .header(reqwest::header::ACCEPT_ENCODING, "identity")
                    .send(),
            )
            .await
            .map_err(|_| CANCELLED)?
            .map_err(|_| FAILED)?;
        if response.status() != reqwest::StatusCode::OK
            || response
                .content_length()
                .is_some_and(|n| n != artifact.bytes)
            || response
                .headers()
                .get(reqwest::header::CONTENT_ENCODING)
                .is_some_and(|v| v != "identity")
        {
            return Err(FAILED.into());
        }
        let mut output = fs::OpenOptions::new()
            .create_new(true)
            .write(true)
            .open(archive)
            .map_err(|_| FAILED)?;
        let mut stream = response.bytes_stream();
        let mut received = 0u64;
        let mut notified = 0u64;
        let mut notified_at = Instant::now();
        let notify = |received| {
            let _ = channel.send(json!({ "tool": artifact.tool, "phase": "downloading", "receivedBytes": received, "totalBytes": artifact.bytes }));
        };
        notify(0);
        while let Some(bytes) = stop.run(stream.next()).await.map_err(|_| CANCELLED)? {
            let bytes = bytes.map_err(|_| FAILED)?;
            received = received
                .checked_add(bytes.len() as u64)
                .filter(|n| *n <= artifact.bytes)
                .ok_or(FAILED)?;
            require_space(staging, bytes.len() as u64, None).map_err(|_| FAILED)?;
            output.write_all(&bytes).map_err(|_| FAILED)?;
            if received - notified >= 1024 * 1024 || notified_at.elapsed() >= Duration::from_secs(1)
            {
                notify(received);
                notified = received;
                notified_at = Instant::now();
            }
        }
        if received != artifact.bytes {
            return Err(FAILED.into());
        }
        notify(received);
        output.sync_all().map_err(|_| FAILED)?;
        drop(output);
        let _ = channel.send(json!({ "tool": artifact.tool, "phase": "verifying" }));
        let artifact = artifact.clone();
        let tool = artifact.tool;
        let archive = archive.to_owned();
        let root = staging.join("runtime");
        let rejected = staging.join("rejected");
        let destination = self.destination(&artifact);
        let parent = self.0.root.clone();
        let stop = stop.clone();
        tauri::async_runtime::spawn_blocking(move || {
            if file_digest(&archive).map_err(|_| FAILED)? != artifact.sha256 {
                return Err(FAILED.to_owned());
            }
            fs::create_dir(&root).map_err(|_| FAILED)?;
            unpack(&archive, &root, &artifact, &stop)?;
            verify(&root, &artifact, Some(&stop))?;
            if stop.stopped() {
                return Err(CANCELLED.into());
            }
            publish(&root, &destination, &rejected, &parent)?;
            Ok::<_, String>(())
        })
        .await
        .map_err(|_| FAILED)??;
        let _ = channel.send(json!({ "tool": tool, "phase": "ready" }));
        Ok(())
    }
}

#[tauri::command]
pub async fn repository_tools_status(state: State<'_, RepositoryTools>) -> Result<Value, String> {
    state.status().await
}
#[tauri::command]
pub async fn repository_tools_prepare(
    tool: Tool,
    operation_id: String,
    channel: Channel<Value>,
    state: State<'_, RepositoryTools>,
) -> Result<(), String> {
    state.prepare(tool, operation_id, channel).await
}
#[tauri::command]
pub fn repository_tools_cancel(operation_id: String, state: State<'_, RepositoryTools>) {
    if !operation_id.is_empty() && operation_id.len() <= 512 {
        state.cancel(&operation_id);
    }
}

#[cfg(test)]
mod tests;
