//! Installs an npm-distributed ACP agent with Crystal's own Node, never the user's npm.

use super::plan::{PackageName, Version};
use crate::local_ai::downloads::disk::io_error;
use crate::local_ai::downloads::transfer::Stop;
use crate::local_ai::node_runtime::NodeRuntime;
use std::io::Read;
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

/// Stops npm and everything it spawned: SIGTERM, a grace period, then SIGKILL.
async fn terminate(child: &mut tokio::process::Child) {
    let group = child.id();
    signal_group(group, libc::SIGTERM);
    let _ = tokio::time::timeout(TERM_GRACE, child.wait()).await;
    signal_group(group, libc::SIGKILL);
    let _ = child.wait().await;
}

pub async fn install(request: &NpmInstall<'_>, stop: &Stop) -> Result<(), String> {
    let bin = NodeRuntime::bin_directory(request.node);
    let npm_cli = bin.join("../lib/node_modules/npm/bin/npm-cli.js");
    std::fs::create_dir_all(request.prefix).map_err(io_error)?;
    let mut command = Command::new(request.node);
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
        .current_dir(request.prefix)
        .env_clear()
        .env("HOME", request.home)
        .env("PATH", format!("{}:/usr/bin:/bin", bin.display()))
        .env("LANG", "en_US.UTF-8")
        .env("npm_config_cache", request.cache)
        .env("npm_config_userconfig", "/dev/null")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .process_group(0)
        .kill_on_drop(true);
    let mut child = command.spawn().map_err(io_error)?;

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
        Ok(Ok(Err(error))) => Err(io_error(error)),
        Ok(Ok(Ok(status))) => Ok(status),
    };
    for reader in readers {
        // A daemonised grandchild can keep a pipe open; do not wait for it forever.
        let _ = tokio::time::timeout(DRAIN_GRACE, reader).await;
    }
    let status = result?;
    if status.success() {
        return Ok(());
    }
    let tail = tail.lock().unwrap();
    let shown = &tail[tail.len().saturating_sub(REPORTED_BYTES)..];
    Err(format!(
        "LOCAL_AI_AGENT_NPM_FAILED: {}",
        String::from_utf8_lossy(shown).trim()
    ))
}

const COMMAND_MISSING: &str = "LOCAL_AI_AGENT_COMMAND_MISSING";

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
    let mut manifest = String::new();
    std::fs::File::open(root.join("package.json"))
        .and_then(|file| file.take(MANIFEST_LIMIT).read_to_string(&mut manifest))
        .map_err(|_| missing())?;
    let manifest: serde_json::Value = serde_json::from_str(&manifest).map_err(|_| missing())?;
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
        let pid: i32 = fs::read_to_string(&pid_file)
            .unwrap()
            .trim()
            .parse()
            .unwrap();
        // The grandchild is reaped by init once killed; give that a moment.
        for _ in 0..50 {
            if !pid_alive(pid) {
                return;
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        panic!("grandchild {pid} survived the timeout");
    }

    #[tokio::test]
    async fn a_stop_interrupts_the_install() {
        let dir = tempfile::tempdir().unwrap();
        let node = fake_node(dir.path(), "sleep 300");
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
