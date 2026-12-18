use super::plan::{PackageName, RelativeCmd, Version};
use super::*;
use flate2::{write::GzEncoder, Compression};
use futures_util::future::BoxFuture;
use sha2::{Digest, Sha256};
use std::io::Write;
use std::net::TcpListener;
use std::os::unix::fs::PermissionsExt;
use std::sync::atomic::AtomicUsize;

/// No release metadata is ever readable: the tests' archives are not GitHub releases.
struct NoMetadata;
impl MetadataSource for NoMetadata {
    fn read(&mut self, _: String, _: usize) -> BoxFuture<'_, Result<Vec<u8>, String>> {
        Box::pin(async { Err("offline".into()) })
    }
}

struct Fixture {
    root: tempfile::TempDir,
    agents: AcpAgents,
    node: NodeRuntime,
}
impl Fixture {
    fn new() -> Self {
        let root = tempfile::tempdir().unwrap();
        let agents = AcpAgents::new(
            (root.path().join("data"), root.path().join("cache")),
            Arc::new(Admission::default()),
        );
        let node = NodeRuntime::installed_at(root.path().join("node/bin/node"));
        Self { root, agents, node }
    }
    fn store(&self) -> PathBuf {
        self.root.path().join("data/com.crystal.design/acp-agents")
    }
    fn cache(&self) -> PathBuf {
        self.root.path().join("cache/com.crystal.design/acp-agents")
    }
    async fn prepare(&self, plan: Option<Plan>, agent: &AgentId) -> Result<Binding, String> {
        self.agents
            .prepare(plan, agent, &self.node, &mut NoMetadata, &|_| {})
            .await
    }
}

fn agent(name: &str) -> AgentId {
    AgentId::new(&format!("acp:{name}")).unwrap()
}

#[test]
fn restores_the_newest_complete_install_after_restarting() {
    let fixture = Fixture::new();
    let cline = agent("cline");
    let dir = fixture.store().join(cline.registry_id());
    let tree = store::tree(&dir, "3.0.76", true);
    fs::create_dir_all(&tree).unwrap();
    fs::write(tree.join("cline"), "fixture").unwrap();
    store::write_receipt(
        &tree,
        &store::Receipt {
            executable: "cline".into(),
            runtime: Runtime::Node,
            verified: false,
            version: "3.0.76".into(),
            node_major: Some(crate::local_ai::node_runtime::major()),
            registry_launch: None,
        },
    )
    .unwrap();
    fs::create_dir_all(store::tree(&dir, "3.0.77", true)).unwrap();

    let restarted = AcpAgents::new(
        (
            fixture.root.path().join("data"),
            fixture.root.path().join("cache"),
        ),
        Arc::default(),
    );
    assert_eq!(
        restarted.installed_bindings(),
        vec![(
            cline,
            Binding {
                path: tree.join("cline"),
                runtime: Runtime::Node,
                version: "3.0.76".into(),
                source: Source::Crystal,
                verified: false,
                registry_launch: None,
            },
        )]
    );
}

/// A tar.gz holding `bin/agent`, a shell script that prints `tag`.
fn archive(tag: &str) -> Vec<u8> {
    let script = format!("#!/bin/sh\necho {tag}\n").into_bytes();
    let mut tar = tar::Builder::new(GzEncoder::new(Vec::new(), Compression::default()));
    let mut header = tar::Header::new_gnu();
    header.set_size(script.len() as u64);
    header.set_mode(0o755);
    header.set_cksum();
    tar.append_data(&mut header, "bin/agent", &script[..])
        .unwrap();
    tar.into_inner().unwrap().finish().unwrap()
}
fn sha(bytes: &[u8]) -> String {
    hex::encode(Sha256::digest(bytes))
}

/// Serves `bytes` for every request and counts them.
fn serve(bytes: Vec<u8>) -> (url::Url, Arc<AtomicUsize>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = url::Url::parse(&format!(
        "http://{}/agent.bin?channel=stable",
        listener.local_addr().unwrap()
    ))
    .unwrap();
    let requests = Arc::new(AtomicUsize::new(0));
    let count = requests.clone();
    std::thread::spawn(move || {
        while let Ok((mut socket, _)) = listener.accept() {
            if crate::test_support::http::read_request_head(&mut socket).is_none() {
                continue;
            }
            count.fetch_add(1, Ordering::SeqCst);
            let _ = write!(
                socket,
                "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                bytes.len()
            );
            let _ = socket.write_all(&bytes);
        }
    });
    (url, requests)
}

fn binary(agent_id: &AgentId, version: &str, archive: &url::Url, sha256: Option<String>) -> Plan {
    Plan::Binary {
        agent: agent_id.clone(),
        version: Version::new(version).unwrap(),
        archive: archive.clone(),
        sha256,
        cmd: RelativeCmd::new("./bin/agent").unwrap(),
        registry_launch: None,
    }
}

fn with_registry_launch(mut plan: Plan, flag: &str) -> Plan {
    let Plan::Binary {
        registry_launch, ..
    } = &mut plan
    else {
        unreachable!()
    };
    *registry_launch = Some(
        serde_json::from_value(json!({
            "args": [flag], "env": { "REGISTRY_FLAG": flag },
        }))
        .unwrap(),
    );
    plan
}

fn entries(dir: &Path) -> Vec<String> {
    let mut names: Vec<String> = fs::read_dir(dir)
        .map(|entries| {
            entries
                .flatten()
                .map(|entry| entry.file_name().into_string().unwrap())
                .collect()
        })
        .unwrap_or_default();
    names.sort();
    names
}

#[tokio::test]
async fn installs_a_binary_archive_into_a_per_version_folder_and_reuses_it() {
    let fixture = Fixture::new();
    let bytes = archive("one");
    let (url, requests) = serve(bytes.clone());
    let gemini = agent("gemini");
    let plan = || binary(&gemini, "1.0.0", &url, Some(sha(&bytes)));

    let first = fixture.prepare(Some(plan()), &gemini).await.unwrap();
    let expected = fixture
        .store()
        .join("gemini/1.0.0")
        .join(crate::local_ai::node_runtime::architecture())
        .join("bin/agent");
    assert_eq!(first.path, expected);
    assert_eq!(
        (first.runtime, first.source, first.verified),
        (Runtime::Native, Source::Crystal, true)
    );
    assert_eq!(first.version, "1.0.0");
    assert!(fs::metadata(&first.path).unwrap().permissions().mode() & 0o111 != 0);
    assert!(fixture.store().join("gemini/1.0.0/.used").is_file());

    let second = fixture.prepare(Some(plan()), &gemini).await.unwrap();
    assert_eq!(second, first);
    assert_eq!(
        requests.load(Ordering::SeqCst),
        1,
        "a reused install makes no request"
    );
    assert!(
        entries(&fixture.cache()).is_empty(),
        "the download is not kept"
    );
}

#[tokio::test]
async fn binds_an_unverified_install_and_refuses_a_digest_mismatch() {
    let fixture = Fixture::new();
    let bytes = archive("one");
    let (url, requests) = serve(bytes.clone());

    let unchecked = agent("unchecked");
    let binding = fixture
        .prepare(Some(binary(&unchecked, "1.0.0", &url, None)), &unchecked)
        .await
        .unwrap();
    assert!(!binding.verified);

    let tampered = agent("tampered");
    let error = fixture
        .prepare(
            Some(binary(
                &tampered,
                "1.0.0",
                &url,
                Some(sha(b"something else")),
            )),
            &tampered,
        )
        .await
        .unwrap_err();
    assert_eq!(error, "LOCAL_AI_AGENT_INTEGRITY_FAILED");
    assert_eq!(requests.load(Ordering::SeqCst), 2);
    assert_eq!(
        entries(&fixture.store().join("tampered")),
        Vec::<String>::new()
    );
    assert!(
        entries(&fixture.cache()).is_empty(),
        "the download is deleted"
    );
}

#[tokio::test]
async fn installs_a_new_version_beside_the_old_one() {
    let fixture = Fixture::new();
    let (old_url, _) = serve(archive("old"));
    let (new_url, _) = serve(archive("new"));
    let gemini = agent("gemini");

    let old = fixture
        .prepare(Some(binary(&gemini, "1.0.0", &old_url, None)), &gemini)
        .await
        .unwrap();
    let new = fixture
        .prepare(Some(binary(&gemini, "1.1.0", &new_url, None)), &gemini)
        .await
        .unwrap();
    assert_ne!(old.path, new.path);
    assert!(old.path.is_file(), "a running conversation keeps its path");
    assert_eq!(entries(&fixture.store().join("gemini")), ["1.0.0", "1.1.0"]);
}

#[tokio::test]
async fn binds_the_newest_installed_version_when_the_helper_has_no_plan() {
    let fixture = Fixture::new();
    let (url, requests) = serve(archive("one"));
    let gemini = agent("gemini");
    assert_eq!(
        fixture.prepare(None, &gemini).await.unwrap_err(),
        "LOCAL_AI_AGENT_UNAVAILABLE"
    );
    // Numeric, not lexical: 1.10.0 is newer than 1.9.0.
    for version in ["1.9.0", "1.10.0"] {
        fixture
            .prepare(Some(binary(&gemini, version, &url, None)), &gemini)
            .await
            .unwrap();
    }
    let offline = fixture.prepare(None, &gemini).await.unwrap();
    assert_eq!(offline.version, "1.10.0");
    assert!(offline.path.is_file());
    assert_eq!(requests.load(Ordering::SeqCst), 2);
}

#[tokio::test]
async fn installs_once_for_concurrent_prepares() {
    let fixture = Fixture::new();
    let (url, requests) = serve(archive("one"));
    let gemini = agent("gemini");
    let plan = || Some(binary(&gemini, "1.0.0", &url, None));
    let (first, second) = tokio::join!(
        fixture.prepare(plan(), &gemini),
        fixture.prepare(plan(), &gemini)
    );
    assert_eq!(first.unwrap(), second.unwrap());
    assert_eq!(requests.load(Ordering::SeqCst), 1);
}

#[tokio::test]
async fn removes_staging_after_a_failed_install() {
    let fixture = Fixture::new();
    // Not an archive of a supported kind: the failure comes after the download.
    let (url, _) = serve(b"BZh not supported".to_vec());
    let gemini = agent("gemini");
    let error = fixture
        .prepare(Some(binary(&gemini, "1.0.0", &url, None)), &gemini)
        .await
        .unwrap_err();
    assert_eq!(error, "LOCAL_AI_AGENT_ARCHIVE_UNSUPPORTED");
    assert_eq!(
        entries(&fixture.store().join("gemini")),
        Vec::<String>::new()
    );
    assert!(entries(&fixture.cache()).is_empty());
}

#[tokio::test]
async fn installs_an_npm_package_with_the_bundled_node() {
    let fixture = Fixture::new();
    let node = fixture.root.path().join("node/bin/node");
    fs::create_dir_all(node.parent().unwrap()).unwrap();
    // `node <npm-cli> install --prefix <prefix> ...`: lay out what npm would.
    fs::write(
        &node,
        "#!/bin/sh\nd=\"$4/node_modules/pkg\"\nmkdir -p \"$d/bin\"\n\
         echo '{\"name\":\"pkg\",\"bin\":\"bin/cli.js\"}' > \"$d/package.json\"\necho x > \"$d/bin/cli.js\"\n",
    )
    .unwrap();
    fs::set_permissions(&node, fs::Permissions::from_mode(0o755)).unwrap();
    let tool = agent("tool");
    let plan = || Plan::Npm {
        agent: tool.clone(),
        version: Version::new("2.0.0").unwrap(),
        package: PackageName::new("pkg").unwrap(),
        registry_launch: None,
    };
    let events = Mutex::new(Vec::new());
    let binding = fixture
        .agents
        .prepare(
            Some(plan()),
            &tool,
            &fixture.node,
            &mut NoMetadata,
            &|event| events.lock().unwrap().push(event),
        )
        .await
        .unwrap();
    assert!(matches!(
        events.lock().unwrap().as_slice(),
        [Progress::Installing, Progress::Verifying]
    ));
    assert_eq!(
        binding.path,
        fixture.store().join(format!(
            "tool/2.0.0/{}/node_modules/pkg/bin/cli.js",
            npm_folder()
        ))
    );
    assert_eq!(
        (binding.runtime, binding.source, binding.verified),
        (Runtime::Node, Source::Crystal, false)
    );
    // Reused from its receipt, even when Node is no longer there.
    fs::remove_file(&node).unwrap();
    assert_eq!(fixture.prepare(Some(plan()), &tool).await.unwrap(), binding);
}

#[tokio::test]
async fn binds_a_user_program_and_refuses_a_plan_for_another_agent() {
    let fixture = Fixture::new();
    let program = fixture.root.path().join("gemini");
    fs::write(&program, "#!/bin/sh\n").unwrap();
    let gemini = agent("gemini");
    let user = |path: &Path, version: Option<&str>| Plan::User {
        agent: gemini.clone(),
        path: path.to_owned(),
        version: version.map(str::to_owned),
    };
    // Not executable yet.
    assert_eq!(
        fixture
            .prepare(Some(user(&program, None)), &gemini)
            .await
            .unwrap_err(),
        "LOCAL_AI_AGENT_COMMAND_MISSING"
    );
    fs::set_permissions(&program, fs::Permissions::from_mode(0o755)).unwrap();
    let binding = fixture
        .prepare(Some(user(&program, None)), &gemini)
        .await
        .unwrap();
    assert_eq!(
        (
            binding.runtime,
            binding.source,
            binding.verified,
            binding.version.as_str()
        ),
        (Runtime::Native, Source::User, false, "user")
    );
    let versioned = fixture
        .prepare(Some(user(&program, Some("0.4.0"))), &gemini)
        .await
        .unwrap();
    assert_eq!(versioned.version, "0.4.0");
    assert_eq!(
        fixture
            .prepare(Some(user(&program, None)), &agent("other"))
            .await
            .unwrap_err(),
        "LOCAL_AI_AGENT_PLAN_INVALID"
    );
    assert!(!fixture.store().exists(), "a user program installs nothing");
}

#[test]
fn reads_the_helpers_answer_to_a_plan_request() {
    let plan = json!({"kind":"agent-install-plan-result","plan":
        {"source":"npm","agentId":"acp:tool","version":"1.0.0","package":"pkg"}});
    assert!(matches!(plan_from_reply(&plan), Ok(Some(Plan::Npm { .. }))));
    let invalid = json!({"kind":"agent-install-plan-result","plan":{"source":"npm"}});
    assert_eq!(
        plan_from_reply(&invalid).unwrap_err(),
        "LOCAL_AI_AGENT_PLAN_INVALID"
    );
    let error = |code: &str| json!({"kind":"error","code":code});
    assert_eq!(plan_from_reply(&error("UNAVAILABLE")), Ok(None));
    assert_eq!(
        plan_from_reply(&error("INVALID_PROTOCOL")).unwrap_err(),
        "LOCAL_AI_AGENT_NOT_FOUND"
    );
    assert_eq!(
        plan_from_reply(&error("BUSY")).unwrap_err(),
        "LOCAL_AI_UNAVAILABLE"
    );
    assert_eq!(
        plan_from_reply(&json!({"kind":"ok"})).unwrap_err(),
        "LOCAL_AI_INVALID_RESPONSE"
    );
}

fn age(path: &Path, now: SystemTime, by: Duration) {
    fs::File::open(path)
        .unwrap()
        .set_modified(now - by)
        .unwrap();
}

#[test]
fn sweep_keeps_newest_recent_running_and_locked_versions_and_removes_the_rest() {
    let root = tempfile::tempdir().unwrap();
    let store = root.path().join("store");
    let cache = root.path().join("cache");
    fs::create_dir_all(&cache).unwrap();
    let now = SystemTime::now();
    let day = Duration::from_secs(24 * 60 * 60);
    let hour = Duration::from_secs(60 * 60);
    let version = |agent: &str, version: &str, used: Duration| {
        let dir = store.join(agent).join(version);
        let tree = dir.join(npm_folder());
        fs::create_dir_all(&tree).unwrap();
        fs::write(tree.join("file"), "x").unwrap();
        store::write_receipt(
            &tree,
            &store::Receipt {
                executable: "file".into(),
                runtime: Runtime::Node,
                verified: false,
                version: version.into(),
                node_major: Some(crate::local_ai::node_runtime::major()),
                registry_launch: None,
            },
        )
        .unwrap();
        fs::write(dir.join(".used"), "").unwrap();
        age(&dir.join(".used"), now, used);
        dir
    };
    version("gemini", "1.0.0", 8 * day);
    version("gemini", "2.0.0", 2 * day);
    version("gemini", "3.0.0", 20 * day);
    let running_tree = version("gemini", "0.5.0", 30 * day);
    let staging = |name: &str, age_by: Duration| {
        let dir = store.join("gemini").join(name);
        fs::create_dir_all(dir.join("partial")).unwrap();
        age(&dir, now, age_by);
        dir
    };
    let stale = staging(".staging-1-0", 2 * hour);
    let fresh = staging(".staging-1-1", Duration::from_secs(60));
    // Another app is installing this agent: nothing of it is removed.
    version("locked", "1.0.0", 30 * day);
    version("locked", "2.0.0", 30 * day);
    let _held = locks::lock(&store, "install-locked", libc::LOCK_EX)
        .unwrap()
        .unwrap();
    let download = cache.join("old.download");
    fs::write(&download, "x").unwrap();
    age(&download, now, 2 * hour);

    let running = Running::of([fs::canonicalize(&running_tree)
        .unwrap()
        .join(npm_folder())
        .join("agent")]);
    let agents = AcpAgents::new((root.path().into(), root.path().into()), Arc::default());
    assert_eq!(
        agents.data,
        root.path().join("com.crystal.design/acp-agents")
    );
    store::sweep(&store, &cache, &running, &[], now).unwrap();

    assert_eq!(
        entries(&store.join("gemini")),
        [".staging-1-1", "0.5.0", "2.0.0", "3.0.0"],
        "only the old, unused, not-newest version and the stale staging go"
    );
    assert!(fresh.is_dir() && !stale.exists());
    assert_eq!(entries(&store.join("locked")), ["1.0.0", "2.0.0"]);
    assert!(!download.exists());
}

/// Answers every request with a 500.
fn serve_failure() -> url::Url {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = url::Url::parse(&format!(
        "http://{}/agent.bin?channel=stable",
        listener.local_addr().unwrap()
    ))
    .unwrap();
    std::thread::spawn(move || {
        while let Ok((mut socket, _)) = listener.accept() {
            if crate::test_support::http::read_request_head(&mut socket).is_some() {
                let _ = write!(
                    socket,
                    "HTTP/1.1 500 Internal Server Error\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
                );
            }
        }
    });
    url
}

#[tokio::test]
async fn binds_the_newest_installed_version_when_the_download_fails() {
    let fixture = Fixture::new();
    let (url, _) = serve(archive("one"));
    let gemini = agent("gemini");
    let v1 = fixture
        .prepare(
            Some(with_registry_launch(
                binary(&gemini, "1.0.0", &url, None),
                "--old",
            )),
            &gemini,
        )
        .await
        .unwrap();

    let broken = serve_failure();
    let fallback = fixture
        .prepare(
            Some(with_registry_launch(
                binary(&gemini, "2.0.0", &broken, None),
                "--new",
            )),
            &gemini,
        )
        .await
        .unwrap();
    assert_eq!(fallback, v1);
    assert_eq!(
        json!(fallback)["registryLaunch"],
        json!({
            "args": ["--old"], "env": { "REGISTRY_FLAG": "--old" },
        })
    );
    assert_eq!(
        fixture.agents.installed_bindings(),
        vec![(gemini.clone(), v1)]
    );

    // Nothing installed: the failure is the answer.
    let tool = agent("tool");
    let error = fixture
        .prepare(Some(binary(&tool, "1.0.0", &broken, None)), &tool)
        .await
        .unwrap_err();
    assert_eq!(error, "PROVIDER_DOWNLOAD_FAILED");
    assert_eq!(entries(&fixture.store().join("gemini")), ["1.0.0"]);
}

#[tokio::test]
async fn an_integrity_failure_is_not_covered_by_an_installed_version() {
    let fixture = Fixture::new();
    let bytes = archive("one");
    let (url, _) = serve(bytes.clone());
    let gemini = agent("gemini");
    fixture
        .prepare(Some(binary(&gemini, "1.0.0", &url, None)), &gemini)
        .await
        .unwrap();
    let error = fixture
        .prepare(
            Some(binary(&gemini, "2.0.0", &url, Some(sha(b"another")))),
            &gemini,
        )
        .await
        .unwrap_err();
    assert_eq!(error, "LOCAL_AI_AGENT_INTEGRITY_FAILED");
}

#[tokio::test]
async fn waits_for_an_install_lock_held_by_another_app_then_installs_once() {
    let fixture = Fixture::new();
    let (url, requests) = serve(archive("one"));
    let gemini = agent("gemini");
    fs::create_dir_all(fixture.store()).unwrap();
    let held = locks::lock(&fixture.store(), "install-gemini", libc::LOCK_EX)
        .unwrap()
        .unwrap();

    let prepare = fixture.prepare(Some(binary(&gemini, "1.0.0", &url, None)), &gemini);
    tokio::pin!(prepare);
    assert!(
        tokio::time::timeout(Duration::from_millis(300), &mut prepare)
            .await
            .is_err(),
        "the install waits while the lock is held"
    );
    assert_eq!(requests.load(Ordering::SeqCst), 0);
    drop(held);
    let binding = tokio::time::timeout(Duration::from_secs(5), &mut prepare)
        .await
        .expect("the install proceeds once the lock is released")
        .unwrap();
    assert_eq!(binding.version, "1.0.0");
    assert_eq!(requests.load(Ordering::SeqCst), 1);
}

#[tokio::test]
async fn shutdown_stops_an_npm_install_and_kills_its_process_group_at_once() {
    let fixture = Fixture::new();
    let pid_file = fixture.root.path().join("pid");
    let node = fixture.root.path().join("node/bin/node");
    fs::create_dir_all(node.parent().unwrap()).unwrap();
    fs::write(
        &node,
        format!(
            "#!/bin/sh\nsleep 300 &\necho $! > '{}'\nwait\n",
            pid_file.display()
        ),
    )
    .unwrap();
    fs::set_permissions(&node, fs::Permissions::from_mode(0o755)).unwrap();
    let tool = agent("tool");
    let plan = Plan::Npm {
        agent: tool.clone(),
        version: Version::new("2.0.0").unwrap(),
        package: PackageName::new("pkg").unwrap(),
        registry_launch: None,
    };
    let prepare = fixture.prepare(Some(plan), &tool);
    let stop = async {
        let pid = loop {
            if let Some(pid) = fs::read_to_string(&pid_file)
                .ok()
                .and_then(|text| text.trim().parse::<i32>().ok())
            {
                break pid;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        };
        fixture.agents.shutdown();
        // Nothing asynchronous has run since: the group was killed by `shutdown` itself.
        let deadline = std::time::Instant::now() + Duration::from_secs(2);
        while unsafe { libc::kill(pid, 0) } == 0 && std::time::Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(10));
        }
        assert!(
            unsafe { libc::kill(pid, 0) } != 0,
            "grandchild {pid} survived shutdown"
        );
    };
    let (result, ()) = tokio::time::timeout(Duration::from_secs(20), async {
        tokio::join!(prepare, stop)
    })
    .await
    .expect("the install ends");
    assert_eq!(result.unwrap_err(), "PROVIDER_DOWNLOAD_INTERRUPTED");
    // An install started after shutdown does not run.
    let (url, requests) = serve(archive("one"));
    let gemini = agent("gemini");
    assert_eq!(
        fixture
            .prepare(Some(binary(&gemini, "1.0.0", &url, None)), &gemini)
            .await
            .unwrap_err(),
        "PROVIDER_DOWNLOAD_INTERRUPTED"
    );
    assert_eq!(requests.load(Ordering::SeqCst), 0);
}

#[test]
fn sweep_keeps_the_newest_installed_version_not_the_newest_folder() {
    let root = tempfile::tempdir().unwrap();
    let store = root.path().join("store");
    let cache = root.path().join("cache");
    fs::create_dir_all(&cache).unwrap();
    let now = SystemTime::now();
    let day = Duration::from_secs(24 * 60 * 60);
    let complete = store.join("gemini/1.0.0").join(npm_folder());
    fs::create_dir_all(&complete).unwrap();
    store::write_receipt(
        &complete,
        &store::Receipt {
            executable: "agent".into(),
            runtime: Runtime::Node,
            verified: false,
            version: "1.0.0".into(),
            node_major: Some(crate::local_ai::node_runtime::major()),
            registry_launch: None,
        },
    )
    .unwrap();
    fs::write(complete.join("agent"), "x").unwrap();
    let used = store.join("gemini/1.0.0/.used");
    fs::write(&used, "").unwrap();
    age(&used, now, 8 * day);
    let empty = store.join("gemini/2.0.0");
    fs::create_dir_all(&empty).unwrap();
    age(&empty, now, 8 * day);

    store::sweep(&store, &cache, &Running::of([]), &[], now).unwrap();

    assert_eq!(entries(&store.join("gemini")), ["1.0.0"]);
    assert!(store::newest(&store.join("gemini")).is_some());
}

#[tokio::test]
async fn a_failed_use_stamp_does_not_hide_a_good_install() {
    let fixture = Fixture::new();
    let (url, requests) = serve(archive("one"));
    let gemini = agent("gemini");
    let first = fixture
        .prepare(Some(binary(&gemini, "1.0.0", &url, None)), &gemini)
        .await
        .unwrap();
    // `.used` is a directory: stamping it fails.
    let used = fixture.store().join("gemini/1.0.0/.used");
    fs::remove_file(&used).unwrap();
    fs::create_dir(&used).unwrap();
    let again = fixture
        .prepare(Some(binary(&gemini, "1.0.0", &url, None)), &gemini)
        .await
        .unwrap();
    assert_eq!(again, first);
    assert_eq!(fixture.prepare(None, &gemini).await.unwrap(), first);
    assert_eq!(requests.load(Ordering::SeqCst), 1, "not installed again");
}

/// A fake `node` that lays out an npm package whose `cli.js` holds `tag`.
fn fake_node(fixture: &Fixture, tag: &str) {
    let node = fixture.root.path().join("node/bin/node");
    fs::create_dir_all(node.parent().unwrap()).unwrap();
    fs::write(
        &node,
        format!(
            "#!/bin/sh\nd=\"$4/node_modules/pkg\"\nmkdir -p \"$d/bin\"\n\
             echo '{{\"name\":\"pkg\",\"bin\":\"bin/cli.js\"}}' > \"$d/package.json\"\necho {tag} > \"$d/bin/cli.js\"\n"
        ),
    )
    .unwrap();
    fs::set_permissions(&node, fs::Permissions::from_mode(0o755)).unwrap();
}

fn npm_plan(agent_id: &AgentId) -> Plan {
    Plan::Npm {
        agent: agent_id.clone(),
        version: Version::new("2.0.0").unwrap(),
        package: PackageName::new("pkg").unwrap(),
        registry_launch: None,
    }
}

#[tokio::test]
async fn prepares_nova_again_if_its_installed_version_lacks_the_tokenizer() {
    let mut fixture = Fixture::new();
    fixture.agents.running = Box::new(|| Ok(Running::of([])));
    let nova = agent("nova");
    let version = "1.1.71";
    let target = store::tree(&fixture.store().join(nova.registry_id()), version, true);
    fs::create_dir_all(&target).unwrap();
    fs::write(target.join("nova"), "old").unwrap();
    store::write_receipt(
        &target,
        &store::Receipt {
            executable: "nova".into(),
            runtime: Runtime::Node,
            verified: false,
            version: version.into(),
            node_major: Some(crate::local_ai::node_runtime::major()),
            registry_launch: None,
        },
    )
    .unwrap();

    let node = fixture.root.path().join("node/bin/node");
    fs::create_dir_all(node.parent().unwrap()).unwrap();
    fs::write(
        &node,
        r#"#!/bin/sh
d="$4/node_modules"
mkdir -p "$d/@compass-ai/nova" "$d/tiktoken"
echo '{"bin":"cli.js"}' > "$d/@compass-ai/nova/package.json"
printf '%s\n' "$@" > "$d/@compass-ai/nova/cli.js"
echo '{"version":"1.0.22"}' > "$d/tiktoken/package.json"
"#,
    )
    .unwrap();
    fs::set_permissions(&node, fs::Permissions::from_mode(0o755)).unwrap();
    let plan = || Plan::Npm {
        agent: nova.clone(),
        version: Version::new(version).unwrap(),
        package: PackageName::new("@compass-ai/nova").unwrap(),
        registry_launch: None,
    };

    let binding = fixture.prepare(Some(plan()), &nova).await.unwrap();

    let args = fs::read_to_string(&binding.path).unwrap();
    assert!(
        args.ends_with("@compass-ai/nova@1.1.71\ntiktoken@1.0.22\n"),
        "{args}"
    );
    fs::remove_file(node).unwrap();
    assert_eq!(fixture.prepare(Some(plan()), &nova).await.unwrap(), binding);
}

#[tokio::test]
async fn a_receipt_written_by_another_app_version_with_extra_fields_is_still_bound() {
    let fixture = Fixture::new();
    let (url, requests) = serve(archive("one"));
    let gemini = agent("gemini");
    let first = fixture
        .prepare(Some(binary(&gemini, "1.0.0", &url, None)), &gemini)
        .await
        .unwrap();
    let receipt = first
        .path
        .parent()
        .unwrap()
        .parent()
        .unwrap()
        .join(".agent.json");
    let mut json: serde_json::Value =
        serde_json::from_str(&fs::read_to_string(&receipt).unwrap()).unwrap();
    json["addedByANewerApp"] = serde_json::json!({"nested": true});
    fs::write(&receipt, json.to_string()).unwrap();

    let again = fixture
        .prepare(
            Some(with_registry_launch(
                binary(&gemini, "1.0.0", &url, None),
                "--acp",
            )),
            &gemini,
        )
        .await
        .unwrap();

    assert_eq!(again.path, first.path);
    assert_eq!(json!(&again)["registryLaunch"]["args"], json!(["--acp"]));
    let saved: serde_json::Value = serde_json::from_slice(&fs::read(&receipt).unwrap()).unwrap();
    assert_eq!(saved["addedByANewerApp"], json!({"nested": true}));
    let repeat = fixture
        .prepare(
            Some(with_registry_launch(
                binary(&gemini, "1.0.0", &url, None),
                "--changed",
            )),
            &gemini,
        )
        .await
        .unwrap();
    assert_eq!(
        repeat, again,
        "a version retains its recorded launch settings"
    );
    assert_eq!(requests.load(Ordering::SeqCst), 1, "not installed again");
}

#[tokio::test]
async fn never_deletes_an_unbound_tree_that_a_process_runs_from() {
    let mut fixture = Fixture::new();
    let tool = agent("tool");
    let target = fixture.store().join("tool/2.0.0").join(npm_folder());
    // A native program shipped inside an npm package (what a process really runs from).
    let program_dir = target.join("node_modules/@scope/pkg-native/bin");
    fs::create_dir_all(&program_dir).unwrap();
    // No receipt: not bound, so an install would normally replace it.
    let running = fs::canonicalize(&program_dir).unwrap().join("agent");
    fs::write(&running, "in use").unwrap();
    fake_node(&fixture, "new");
    let executables = vec![running.clone()];
    fixture.agents.running = Box::new(move || Ok(Running::of(executables.clone())));

    let error = fixture
        .prepare(Some(npm_plan(&tool)), &tool)
        .await
        .unwrap_err();

    assert_eq!(error, "LOCAL_AI_AGENT_BUSY");
    assert_eq!(fs::read_to_string(&running).unwrap(), "in use");
}

fn npm_folder() -> String {
    format!("npm-node{}", crate::local_ai::node_runtime::major())
}

/// A complete npm tree as another app, pinned to `major`, would have installed it.
fn other_major_tree(fixture: &Fixture, version: &str, major: u32) -> PathBuf {
    let tree = fixture
        .store()
        .join("tool")
        .join(version)
        .join(format!("npm-node{major}"));
    fs::create_dir_all(&tree).unwrap();
    fs::write(tree.join("agent"), "other").unwrap();
    store::write_receipt(
        &tree,
        &store::Receipt {
            executable: "agent".into(),
            runtime: Runtime::Node,
            verified: false,
            version: version.into(),
            node_major: Some(major),
            registry_launch: None,
        },
    )
    .unwrap();
    tree
}

#[tokio::test]
async fn npm_trees_for_different_node_majors_coexist() {
    let fixture = Fixture::new();
    let tool = agent("tool");
    let mine = crate::local_ai::node_runtime::major();
    let other = other_major_tree(&fixture, "2.0.0", mine + 1);
    // The other app is on a newer version, which only it can run.
    let newer_other = other_major_tree(&fixture, "3.0.0", mine + 1);
    fake_node(&fixture, "mine");

    let binding = fixture.prepare(Some(npm_plan(&tool)), &tool).await.unwrap();

    assert!(binding
        .path
        .starts_with(fixture.store().join("tool/2.0.0").join(npm_folder())));
    assert_eq!(fs::read_to_string(other.join("agent")).unwrap(), "other");
    assert!(fixture
        .store()
        .join("tool/2.0.0")
        .join(npm_folder())
        .is_dir());
    let agent_dir = fixture.store().join("tool");
    // Each major picks its own newest installed version.
    assert_eq!(store::newest(&agent_dir).unwrap().0, "2.0.0");
    assert_eq!(store::newest_for(&agent_dir, mine + 1).unwrap().0, "3.0.0");
    assert!(store::bound(&newer_other, "3.0.0").is_some());
    // A week on, only the per-major rule keeps 2.0.0 (this app's major) and 3.0.0 (the other's,
    // whose runtime is still installed).
    let now = SystemTime::now();
    for version in ["2.0.0", "3.0.0"] {
        age(&agent_dir.join(version), now, store::KEEP_USED_FOR * 2);
    }
    let sweep = |runtimes: &[u32]| {
        store::sweep(
            &fixture.store(),
            &fixture.cache(),
            &Running::of([]),
            runtimes,
            now,
        )
        .unwrap()
    };
    sweep(&[mine, mine + 1]);
    assert_eq!(entries(&agent_dir), ["2.0.0", "3.0.0"]);
    // Once no runtime of that major is installed no app can run its tree: it is swept.
    sweep(&[mine]);
    assert_eq!(entries(&agent_dir), ["2.0.0"]);
}

#[test]
fn legacy_unversioned_and_bare_npm_folders_are_not_bound_to_a_major() {
    let root = tempfile::tempdir().unwrap();
    let (store_dir, cache) = (root.path().join("store"), root.path().join("cache"));
    fs::create_dir_all(&cache).unwrap();
    let agent_dir = store_dir.join("tool");
    let mine = crate::local_ai::node_runtime::major();
    let now = SystemTime::now();
    let complete = |folder: &str, version: &str| {
        let tree = agent_dir.join(version).join(folder);
        fs::create_dir_all(&tree).unwrap();
        fs::write(tree.join("agent"), "x").unwrap();
        store::write_receipt(
            &tree,
            &store::Receipt {
                executable: "agent".into(),
                runtime: Runtime::Node,
                verified: true,
                version: version.into(),
                node_major: Some(mine),
                registry_launch: None,
            },
        )
        .unwrap();
        age(&agent_dir.join(version), now, store::KEEP_USED_FOR * 2);
    };
    // A complete tree under the earlier build's unversioned name, and under a bare prefix, and
    // non-canonical spellings of this app's own major.
    complete("npm", "1.0.0");
    complete("npm-node", "1.1.0");
    complete(&format!("npm-node0{mine}"), "1.2.0");
    complete(&format!("npm-node+{mine}"), "1.3.0");
    assert!(store::newest_for(&agent_dir, mine).is_none());
    assert!(store::bound(&agent_dir.join("1.0.0/npm"), "1.0.0").is_none());
    assert!(store::bound(&agent_dir.join("1.1.0/npm-node"), "1.1.0").is_none());

    // The ordinary rules apply: all old and unused, none newest, so all go.
    store::sweep(&store_dir, &cache, &Running::of([]), &[mine], now).unwrap();
    assert!(entries(&agent_dir).is_empty());
}

#[tokio::test]
async fn reinstalls_an_npm_tree_whose_receipt_names_another_node_major() {
    let mut fixture = Fixture::new();
    let tool = agent("tool");
    fake_node(&fixture, "old");
    let first = fixture.prepare(Some(npm_plan(&tool)), &tool).await.unwrap();
    let receipt = fixture
        .store()
        .join("tool/2.0.0")
        .join(npm_folder())
        .join(".agent.json");
    let mut json: serde_json::Value =
        serde_json::from_str(&fs::read_to_string(&receipt).unwrap()).unwrap();
    assert_eq!(json["nodeMajor"], crate::local_ai::node_runtime::major());
    json["nodeMajor"] = (crate::local_ai::node_runtime::major() + 1).into();
    fs::write(&receipt, json.to_string()).unwrap();
    fake_node(&fixture, "new");
    fixture.agents.running = Box::new(|| Ok(Running::of([])));

    let again = fixture.prepare(Some(npm_plan(&tool)), &tool).await.unwrap();

    assert_eq!(again.path, first.path);
    assert_eq!(fs::read_to_string(&again.path).unwrap().trim(), "new");
}
