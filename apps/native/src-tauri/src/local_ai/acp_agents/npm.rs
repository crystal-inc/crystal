//! Installs an npm-distributed ACP agent with Crystal's own Node, never the user's npm.

use super::plan::{PackageName, Version};
use crate::local_ai::downloads::disk::io_error;
use crate::local_ai::downloads::transfer::Stop;
use crate::local_ai::node_runtime::NodeRuntime;
use crate::node_helper as launch;
use std::io::Read;
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::io::{AsyncRead, AsyncReadExt};
use tokio::process::Command;

const TAIL_BYTES: usize = 16 * 1024;
const REPORTED_BYTES: usize = 2 * 1024;
const MANIFEST_LIMIT: u64 = 1024 * 1024;
const TERM_GRACE: Duration = Duration::from_secs(5);
const DRAIN_GRACE: Duration = Duration::from_secs(2);

pub struct NpmInstall<'a> {
    pub node: &'a Path,
    pub prefix: &'a Path,
    pub cache: &'a Path,
    pub home: &'a Path,
    pub package: &'a PackageName,
    pub version: &'a Version,
    pub timeout: Duration,
}

struct RequiredPackage {
    name: &'static str,
    version: &'static str,
    command: Option<&'static str>,
}

/// Missing prerequisites of specific upstream releases. Keep them inside the
/// agent's own install and let a newer release supply its own dependencies.
fn required_packages(package: &PackageName, version: &Version) -> &'static [RequiredPackage] {
    match (package.as_str(), version.as_str()) {
        ("@compass-ai/nova", "1.1.71") => &[RequiredPackage {
            name: "tiktoken",
            version: "1.0.22",
            command: None,
        }],
        ("pi-acp", "0.0.36") => &[RequiredPackage {
            name: "@earendil-works/pi-coding-agent",
            version: "1.10.0",
            command: Some("pi"),
        }],
        _ => &[],
    }
}

pub(super) fn dependencies_ready(prefix: &Path, package: &PackageName, version: &Version) -> bool {
    let required = required_packages(package, version);
    if required.is_empty() {
        return true;
    }
    let Ok(prefix) = prefix.canonicalize() else {
        return false;
    };
    let modules = prefix.join("node_modules");
    required.iter().all(|dependency| {
        let Ok(root) = modules.join(dependency.name).canonicalize() else {
            return false;
        };
        if !root.starts_with(&prefix)
            || read_manifest(&root)
                .ok()
                .as_ref()
                .and_then(|manifest| manifest["version"].as_str())
                != Some(dependency.version)
        {
            return false;
        }
        dependency.command.is_none_or(|command| {
            modules
                .join(".bin")
                .join(command)
                .canonicalize()
                .is_ok_and(|bin| {
                    bin.starts_with(&root)
                        && bin.metadata().is_ok_and(|metadata| {
                            metadata.is_file() && metadata.permissions().mode() & 0o111 != 0
                        })
                })
        })
    })
}

/// The last bytes npm printed on either stream.
type Tail = Arc<Mutex<Vec<u8>>>;

async fn drain(mut stream: impl AsyncRead + Unpin, tail: Tail) {
    let mut chunk = [0u8; 8192];
    while let Ok(read) = stream.read(&mut chunk).await {
        if read == 0 {
            break;
        }
        let mut tail = tail.lock().unwrap();
        tail.extend_from_slice(&chunk[..read]);
        if tail.len() > TAIL_BYTES {
            let excess = tail.len() - TAIL_BYTES;
            tail.drain(..excess);
        }
    }
}

fn signal_group(pid: Option<u32>, signal: libc::c_int) {
    if let Some(pid) = pid.and_then(|pid| libc::pid_t::try_from(pid).ok()) {
        // SAFETY: killpg only sends a signal; a vanished group answers ESRCH.
        unsafe { libc::killpg(pid, signal) };
    }
}

/// The process groups of the installs running now. An async stop may not get to run before
/// the app exits, so `kill_all` ends them synchronously.
#[derive(Default)]
pub struct Groups(Mutex<std::collections::HashSet<libc::pid_t>>);

impl Groups {
    fn lock(&self) -> std::sync::MutexGuard<'_, std::collections::HashSet<libc::pid_t>> {
        self.0.lock().unwrap_or_else(|error| error.into_inner())
    }

    /// SIGKILLs every registered group. A group leaves the registry before its id can be reused.
    pub fn kill_all(&self) {
        for group in self.lock().iter() {
            signal_group(u32::try_from(*group).ok(), libc::SIGKILL);
        }
    }
}

/// Owns the install's process group and drain tasks. If the `install` future is dropped
/// mid-run, the whole group is SIGKILLed (not only the leader) and the drains are aborted.
struct Reaper<'a> {
    group: Option<u32>,
    kill_group: bool,
    readers: Vec<tokio::task::JoinHandle<()>>,
    groups: &'a Groups,
}

impl Reaper<'_> {
    /// Called once npm is reaped, so `kill_all` never signals a group id that may be reused.
    fn unregister(&self) {
        if let Some(group) = self.group.and_then(|pid| libc::pid_t::try_from(pid).ok()) {
            self.groups.lock().remove(&group);
        }
    }
}

impl Drop for Reaper<'_> {
    fn drop(&mut self) {
        if self.kill_group {
            signal_group(self.group, libc::SIGKILL);
        }
        self.unregister();
        for reader in &self.readers {
            reader.abort();
        }
    }
}

/// Stops npm and everything it spawned: SIGTERM, a grace period, then SIGKILL.
async fn terminate(child: &mut tokio::process::Child) {
    let group = child.id();
    signal_group(group, libc::SIGTERM);
    let _ = tokio::time::timeout(TERM_GRACE, child.wait()).await;
    signal_group(group, libc::SIGKILL);
    let _ = child.wait().await;
}

#[cfg(test)]
pub async fn install(request: &NpmInstall<'_>, stop: &Stop) -> Result<(), String> {
    install_registered(request, stop, &Groups::default()).await
}

/// `install`, with the install's process group registered in `groups` while it runs.
pub async fn install_registered(
    request: &NpmInstall<'_>,
    stop: &Stop,
    groups: &Groups,
) -> Result<(), String> {
    let bin = NodeRuntime::bin_directory(request.node);
    let npm_cli = if cfg!(windows) {
        bin.join("node_modules/npm/bin/npm-cli.js")
    } else {
        bin.join("../lib/node_modules/npm/bin/npm-cli.js")
    };
    if !request.prefix.is_absolute() {
        return Err("LOCAL_AI_AGENT_NPM_FAILED: prefix must be an absolute path".to_string());
    }
    std::fs::create_dir_all(request.prefix).map_err(io_error)?;
    let mut command = Command::from(launch::command(request.node, request.home));
    command
        .arg(npm_cli)
        .args(["install", "--prefix"])
        .arg(request.prefix)
        .args([
            "--save-exact",
            "--no-audit",
            "--no-fund",
            "--no-update-notifier",
            "--",
        ])
        .arg(format!(
            "{}@{}",
            request.package.as_str(),
            request.version.as_str()
        ))
        .args(
            required_packages(request.package, request.version)
                .iter()
                .map(|dependency| format!("{}@{}", dependency.name, dependency.version)),
        )
        .current_dir(request.prefix)
        .env("PATH", launch::search_path(&[&bin], None)?)
        .env("npm_config_cache", request.cache)
        .env(
            "npm_config_userconfig",
            if cfg!(windows) { "NUL" } else { "/dev/null" },
        )
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    let mut child = command
        .spawn()
        .map_err(|error| format!("LOCAL_AI_AGENT_NPM_FAILED: {error}"))?;

    let tail: Tail = Arc::default();
    let readers: Vec<_> = [
        child
            .stdout
            .take()
            .map(|s| tokio::spawn(drain(s, tail.clone()))),
        child
            .stderr
            .take()
            .map(|s| tokio::spawn(drain(s, tail.clone()))),
    ]
    .into_iter()
    .flatten()
    .collect();
    if let Some(group) = child.id().and_then(|pid| libc::pid_t::try_from(pid).ok()) {
        groups.lock().insert(group);
    }
    let mut reaper = Reaper {
        group: child.id(),
        kill_group: true,
        readers,
        groups,
    };

    let outcome = stop
        .run(tokio::time::timeout(request.timeout, child.wait()))
        .await;
    let result = match outcome {
        Err(interrupted) => {
            terminate(&mut child).await;
            Err(interrupted)
        }
        Ok(Err(_elapsed)) => {
            terminate(&mut child).await;
            Err("LOCAL_AI_AGENT_NPM_TIMEOUT".to_string())
        }
        Ok(Ok(Err(error))) => {
            signal_group(reaper.group, libc::SIGKILL);
            Err(io_error(error))
        }
        Ok(Ok(Ok(status))) => {
            if !status.success() {
                signal_group(reaper.group, libc::SIGKILL);
            }
            // On success a survivor is the install script's own doing, same as npx. The
            // group is not killed: once it is empty its id could be reused.
            Ok(status)
        }
    };
    reaper.kill_group = false;
    reaper.unregister();
    // A survivor can keep a pipe open; wait a bounded time, then abort the drains.
    let deadline = tokio::time::Instant::now() + DRAIN_GRACE;
    for reader in &mut reaper.readers {
        if tokio::time::timeout_at(deadline, &mut *reader)
            .await
            .is_err()
        {
            reader.abort();
        }
    }
    let status = result?;
    if status.success() {
        return Ok(());
    }
    let tail = tail.lock().unwrap();
    let shown = &tail[tail.len().saturating_sub(REPORTED_BYTES)..];
    let shown = String::from_utf8_lossy(shown);
    let shown = shown.trim();
    if shown.is_empty() {
        Err(format!("LOCAL_AI_AGENT_NPM_FAILED: {status}"))
    } else {
        Err(format!("LOCAL_AI_AGENT_NPM_FAILED: {shown}"))
    }
}

const COMMAND_MISSING: &str = "LOCAL_AI_AGENT_COMMAND_MISSING";

fn read_manifest(root: &Path) -> Result<serde_json::Value, String> {
    let missing = || COMMAND_MISSING.to_owned();
    let path = root
        .join("package.json")
        .canonicalize()
        .map_err(|_| missing())?;
    if !path.starts_with(root) || !path.is_file() {
        return Err(missing());
    }
    let mut manifest = String::new();
    std::fs::File::open(&path)
        .and_then(|file| file.take(MANIFEST_LIMIT).read_to_string(&mut manifest))
        .map_err(|_| missing())?;
    serde_json::from_str(&manifest).map_err(|_| missing())
}

/// The file npx would run: the package's only `bin`, else the one named like the unscoped
/// package name. Returned by its real path, which must be a regular file inside `prefix`.
pub fn runnable(prefix: &Path, package: &PackageName) -> Result<PathBuf, String> {
    let missing = || COMMAND_MISSING.to_string();
    let prefix = prefix.canonicalize().map_err(|_| missing())?;
    let root = prefix
        .join("node_modules")
        .join(package.as_str())
        .canonicalize()
        .map_err(|_| missing())?;
    if !root.starts_with(&prefix) {
        return Err(missing());
    }
    let manifest = read_manifest(&root)?;
    let unscoped = package.as_str().rsplit('/').next().unwrap_or_default();
    let relative = match manifest.get("bin").ok_or_else(missing)? {
        serde_json::Value::String(path) => path,
        serde_json::Value::Object(bins) => {
            let entry = match bins.len() {
                0 => return Err(missing()),
                1 => bins.values().next(),
                _ => bins.get(unscoped),
            };
            entry
                .ok_or("LOCAL_AI_AGENT_BIN_AMBIGUOUS")?
                .as_str()
                .ok_or_else(missing)?
        }
        _ => return Err(missing()),
    };
    let real = root.join(relative).canonicalize().map_err(|_| missing())?;
    if real.starts_with(&prefix) && real.is_file() {
        Ok(real)
    } else {
        Err(missing())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::os::unix::fs::{symlink, PermissionsExt};

    fn fake_node(dir: &Path, body: &str) -> PathBuf {
        let bin = dir.join("node/bin");
        fs::create_dir_all(&bin).unwrap();
        let node = bin.join("node");
        fs::write(&node, format!("#!/bin/sh\n{body}\n")).unwrap();
        fs::set_permissions(&node, fs::Permissions::from_mode(0o755)).unwrap();
        node
    }

    fn pid_alive(pid: i32) -> bool {
        unsafe { libc::kill(pid, 0) == 0 }
    }

    #[tokio::test]
    async fn installs_with_a_cleared_environment_and_our_cache() {
        let dir = tempfile::tempdir().unwrap();
        let record = dir.path().join("record");
        let prefix = dir.path().join("prefix");
        let node = fake_node(
            dir.path(),
            &format!(
                "{{ for a in \"$@\"; do echo \"arg:$a\"; done; env | sed 's/^/env:/'; }} > '{}'\n\
                 mkdir -p '{p}/node_modules/pkg'\n\
                 echo '{{\"bin\":\"cli.js\"}}' > '{p}/node_modules/pkg/package.json'\n\
                 echo hi > '{p}/node_modules/pkg/cli.js'",
                record.display(),
                p = prefix.display()
            ),
        );
        let package = PackageName::new("pkg").unwrap();
        let version = Version::new("1.2.3").unwrap();
        let request = NpmInstall {
            node: &node,
            prefix: &prefix,
            cache: &dir.path().join("cache"),
            home: &dir.path().join("home"),
            package: &package,
            version: &version,
            timeout: Duration::from_secs(30),
        };
        install(&request, &Stop::new()).await.unwrap();

        let recorded = fs::read_to_string(&record).unwrap();
        let args: Vec<&str> = recorded
            .lines()
            .filter_map(|l| l.strip_prefix("arg:"))
            .collect();
        let npm_cli = dir
            .path()
            .join("node/bin/../lib/node_modules/npm/bin/npm-cli.js");
        assert_eq!(
            args,
            [
                npm_cli.to_str().unwrap(),
                "install",
                "--prefix",
                prefix.to_str().unwrap(),
                "--save-exact",
                "--no-audit",
                "--no-fund",
                "--no-update-notifier",
                "--",
                "pkg@1.2.3"
            ]
        );
        let mut env: Vec<&str> = recorded
            .lines()
            .filter_map(|l| l.strip_prefix("env:"))
            .collect();
        env.retain(|l| !l.starts_with("PWD=") && !l.starts_with("SHLVL=") && !l.starts_with("_="));
        env.sort();
        let bin = dir.path().join("node/bin");
        let expected = [
            format!("HOME={}", dir.path().join("home").display()),
            "LANG=en_US.UTF-8".to_string(),
            format!("PATH={}:/usr/bin:/bin", bin.display()),
            format!("npm_config_cache={}", dir.path().join("cache").display()),
            "npm_config_userconfig=/dev/null".to_string(),
        ];
        let mut expected: Vec<String> = expected.into();
        expected.sort();
        assert_eq!(env, expected);
        runnable(&prefix, &package).unwrap();
    }

    #[tokio::test]
    async fn reports_the_output_tail_when_npm_fails() {
        let dir = tempfile::tempdir().unwrap();
        let node = fake_node(dir.path(), "echo 'E404 not found' >&2; exit 1");
        let package = PackageName::new("pkg").unwrap();
        let version = Version::new("1.2.3").unwrap();
        let request = NpmInstall {
            node: &node,
            prefix: &dir.path().join("p"),
            cache: &dir.path().join("c"),
            home: dir.path(),
            package: &package,
            version: &version,
            timeout: Duration::from_secs(30),
        };
        let error = install(&request, &Stop::new()).await.unwrap_err();
        assert!(error.starts_with("LOCAL_AI_AGENT_NPM_FAILED: "), "{error}");
        assert!(error.contains("E404 not found"), "{error}");
    }

    #[tokio::test]
    async fn drains_output_and_kills_a_hung_installs_process_group() {
        let dir = tempfile::tempdir().unwrap();
        let pid_file = dir.path().join("pid");
        let node = fake_node(
            dir.path(),
            &format!(
                "sleep 300 &\necho $! > '{}'\n\
                 head -c 8388608 /dev/zero | tr '\\0' x &\n\
                 head -c 8388608 /dev/zero | tr '\\0' y >&2\n\
                 wait",
                pid_file.display()
            ),
        );
        let package = PackageName::new("pkg").unwrap();
        let version = Version::new("1.2.3").unwrap();
        let request = NpmInstall {
            node: &node,
            prefix: &dir.path().join("p"),
            cache: &dir.path().join("c"),
            home: dir.path(),
            package: &package,
            version: &version,
            timeout: Duration::from_secs(1),
        };
        let started = std::time::Instant::now();
        let result = install(&request, &Stop::new()).await;
        assert_eq!(result, Err("LOCAL_AI_AGENT_NPM_TIMEOUT".to_string()));
        assert!(
            started.elapsed() < Duration::from_secs(8),
            "{:?}",
            started.elapsed()
        );
        assert_gone(read_pid(&pid_file).await).await;
    }

    /// The pid file is written by the fake node; poll briefly instead of racing it.
    async fn read_pid(pid_file: &Path) -> i32 {
        for _ in 0..50 {
            if let Ok(text) = fs::read_to_string(pid_file) {
                if let Ok(pid) = text.trim().parse() {
                    return pid;
                }
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        panic!("no pid written to {}", pid_file.display());
    }

    /// The grandchild is reaped by init once killed; give that a moment.
    async fn assert_gone(pid: i32) {
        for _ in 0..50 {
            if !pid_alive(pid) {
                return;
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        panic!("grandchild {pid} survived");
    }

    fn request<'a>(
        dir: &'a Path,
        node: &'a Path,
        prefix: &'a Path,
        package: &'a PackageName,
        version: &'a Version,
        timeout: Duration,
    ) -> NpmInstall<'a> {
        NpmInstall {
            node,
            prefix,
            cache: dir,
            home: dir,
            package,
            version,
            timeout,
        }
    }

    #[tokio::test]
    async fn drains_heavy_output_from_a_successful_install() {
        let dir = tempfile::tempdir().unwrap();
        let node = fake_node(
            dir.path(),
            "head -c 8388608 /dev/zero | tr '\\0' x &\n\
             head -c 8388608 /dev/zero | tr '\\0' y >&2\n\
             wait\nexit 0",
        );
        let package = PackageName::new("pkg").unwrap();
        let version = Version::new("1.2.3").unwrap();
        let prefix = dir.path().join("p");
        let req = request(
            dir.path(),
            &node,
            &prefix,
            &package,
            &version,
            Duration::from_secs(20),
        );
        let started = std::time::Instant::now();
        assert_eq!(install(&req, &Stop::new()).await, Ok(()));
        assert!(
            started.elapsed() < Duration::from_secs(5),
            "{:?}",
            started.elapsed()
        );
    }

    #[tokio::test]
    async fn does_not_wait_for_a_survivor_holding_the_pipe() {
        let dir = tempfile::tempdir().unwrap();
        let pid_file = dir.path().join("pid");
        let node = fake_node(
            dir.path(),
            &format!("(sleep 30) &\necho $! > '{}'\nexit 0", pid_file.display()),
        );
        let package = PackageName::new("pkg").unwrap();
        let version = Version::new("1.2.3").unwrap();
        let prefix = dir.path().join("p");
        let req = request(
            dir.path(),
            &node,
            &prefix,
            &package,
            &version,
            Duration::from_secs(20),
        );
        let started = std::time::Instant::now();
        assert_eq!(install(&req, &Stop::new()).await, Ok(()));
        assert!(
            started.elapsed() < Duration::from_secs(4),
            "{:?}",
            started.elapsed()
        );
        // The survivor is the script's own doing; the test cleans it up.
        let pid = read_pid(&pid_file).await;
        unsafe { libc::kill(pid, libc::SIGKILL) };
    }

    #[tokio::test]
    async fn dropping_the_install_kills_the_whole_group() {
        let dir = tempfile::tempdir().unwrap();
        let pid_file = dir.path().join("pid");
        let node = fake_node(
            dir.path(),
            &format!("sleep 300 &\necho $! > '{}'\nwait", pid_file.display()),
        );
        let package = PackageName::new("pkg").unwrap();
        let version = Version::new("1.2.3").unwrap();
        let prefix = dir.path().join("p");
        let req = request(
            dir.path(),
            &node,
            &prefix,
            &package,
            &version,
            Duration::from_secs(60),
        );
        let stop = Stop::new();
        let pid = {
            let run = install(&req, &stop);
            tokio::pin!(run);
            tokio::select! {
                _ = &mut run => panic!("install finished"),
                pid = read_pid(&pid_file) => pid,
            }
        };
        assert_gone(pid).await;
    }

    #[tokio::test]
    async fn a_missing_node_is_an_npm_failure() {
        let dir = tempfile::tempdir().unwrap();
        let package = PackageName::new("pkg").unwrap();
        let version = Version::new("1.2.3").unwrap();
        let node = dir.path().join("nope/bin/node");
        let prefix = dir.path().join("p");
        let req = request(
            dir.path(),
            &node,
            &prefix,
            &package,
            &version,
            Duration::from_secs(5),
        );
        let error = install(&req, &Stop::new()).await.unwrap_err();
        assert!(error.starts_with("LOCAL_AI_AGENT_NPM_FAILED: "), "{error}");
    }

    #[tokio::test]
    async fn a_relative_prefix_is_refused_and_silent_failures_have_no_dangling_colon() {
        let dir = tempfile::tempdir().unwrap();
        let node = fake_node(dir.path(), "exit 3");
        let package = PackageName::new("pkg").unwrap();
        let version = Version::new("1.2.3").unwrap();
        let relative = Path::new("relative-prefix");
        let req = request(
            dir.path(),
            &node,
            relative,
            &package,
            &version,
            Duration::from_secs(5),
        );
        let error = install(&req, &Stop::new()).await.unwrap_err();
        assert!(error.starts_with("LOCAL_AI_AGENT_NPM_FAILED"), "{error}");
        assert!(!relative.exists());
        let prefix = dir.path().join("p");
        let req = request(
            dir.path(),
            &node,
            &prefix,
            &package,
            &version,
            Duration::from_secs(5),
        );
        let error = install(&req, &Stop::new()).await.unwrap_err();
        assert!(error.contains('3') && !error.ends_with(": "), "{error}");
    }

    #[tokio::test]
    async fn a_stop_interrupts_the_install() {
        let dir = tempfile::tempdir().unwrap();
        let pid_file = dir.path().join("pid");
        let node = fake_node(
            dir.path(),
            &format!("sleep 300 &\necho $! > '{}'\nwait", pid_file.display()),
        );
        let package = PackageName::new("pkg").unwrap();
        let version = Version::new("1.2.3").unwrap();
        let request = NpmInstall {
            node: &node,
            prefix: &dir.path().join("p"),
            cache: &dir.path().join("c"),
            home: dir.path(),
            package: &package,
            version: &version,
            timeout: Duration::from_secs(60),
        };
        let stop = Stop::new();
        let (result, _) = tokio::join!(install(&request, &stop), async {
            tokio::time::sleep(Duration::from_millis(300)).await;
            stop.stop();
        });
        assert_eq!(result, Err("PROVIDER_DOWNLOAD_INTERRUPTED".to_string()));
        assert_gone(read_pid(&pid_file).await).await;
    }

    fn package_with(prefix: &Path, name: &str, manifest: &str) -> PathBuf {
        let root = prefix.join("node_modules").join(name);
        fs::create_dir_all(root.join("dist")).unwrap();
        fs::write(root.join("package.json"), manifest).unwrap();
        for file in ["cli.js", "dist/gemini.js", "dist/other.js"] {
            fs::write(root.join(file), "x").unwrap();
        }
        root
    }

    #[test]
    fn picks_the_runnable_like_npx() {
        let pick = |name: &str, manifest: &str| {
            let dir = tempfile::tempdir().unwrap();
            let prefix = dir.path().canonicalize().unwrap();
            let root = package_with(&prefix, name, manifest);
            let package = PackageName::new(name).unwrap();
            runnable(&prefix, &package).map(|p| {
                p.strip_prefix(root.canonicalize().unwrap())
                    .unwrap()
                    .to_path_buf()
            })
        };
        let ambiguous = Err("LOCAL_AI_AGENT_BIN_AMBIGUOUS".to_string());
        let missing = Err("LOCAL_AI_AGENT_COMMAND_MISSING".to_string());
        assert_eq!(pick("pkg", r#"{"bin":"./cli.js"}"#), Ok("cli.js".into()));
        assert_eq!(
            pick("@g/pkg", r#"{"bin":{"anything":"cli.js"}}"#),
            Ok("cli.js".into())
        );
        assert_eq!(
            pick(
                "@g/gemini",
                r#"{"bin":{"gemini":"dist/gemini.js","other":"dist/other.js"}}"#
            ),
            Ok("dist/gemini.js".into())
        );
        assert_eq!(
            pick("pkg", r#"{"bin":{"a":"cli.js","b":"dist/other.js"}}"#),
            ambiguous
        );
        assert_eq!(pick("pkg", r#"{"bin":"nope.js"}"#), missing);
        assert_eq!(pick("pkg", r#"{"bin":"dist"}"#), missing);
        assert_eq!(pick("pkg", r#"{"name":"pkg"}"#), missing);
        assert_eq!(pick("pkg", "not json"), missing);
        assert_eq!(pick("pkg", r#"{"bin":"../../../../etc/hosts"}"#), missing);
    }

    #[test]
    fn refuses_a_bin_that_leaves_the_prefix_through_a_symlink() {
        let dir = tempfile::tempdir().unwrap();
        let prefix = dir.path().join("prefix").canonicalize_or_create();
        let outside = dir.path().join("outside.js");
        fs::write(&outside, "x").unwrap();
        let root = package_with(&prefix, "pkg", r#"{"bin":"link.js"}"#);
        symlink(&outside, root.join("link.js")).unwrap();
        let package = PackageName::new("pkg").unwrap();
        assert_eq!(
            runnable(&prefix, &package),
            Err("LOCAL_AI_AGENT_COMMAND_MISSING".to_string())
        );
    }

    trait CanonicalizeOrCreate {
        fn canonicalize_or_create(self) -> PathBuf;
    }
    impl CanonicalizeOrCreate for PathBuf {
        fn canonicalize_or_create(self) -> PathBuf {
            fs::create_dir_all(&self).unwrap();
            self.canonicalize().unwrap()
        }
    }
}
