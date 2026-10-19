//! Input/output contracts for provider preparation under a minimum-version policy.
use super::*;
use std::io::{Read, Write};
use std::net::TcpListener;
use std::thread;
use std::time::Duration;

struct ArtifactServer {
    url: String,
    requests: Arc<AtomicU64>,
    stopped: Arc<AtomicBool>,
    released: Arc<AtomicBool>,
    worker: Option<thread::JoinHandle<()>>,
}

impl ArtifactServer {
    fn new(bytes: Vec<u8>, blocked: bool, status: u16) -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        listener.set_nonblocking(true).unwrap();
        let url = format!("http://{}/artifact", listener.local_addr().unwrap());
        let requests = Arc::new(AtomicU64::new(0));
        let stopped = Arc::new(AtomicBool::new(false));
        let released = Arc::new(AtomicBool::new(!blocked));
        let count = requests.clone();
        let stop = stopped.clone();
        let release = released.clone();
        let worker = thread::spawn(move || {
            while !stop.load(Ordering::Acquire) {
                match listener.accept() {
                    Ok((mut socket, _)) => {
                        // macOS inherits the listener's nonblocking mode on accepted sockets.
                        socket.set_nonblocking(false).unwrap();
                        socket
                            .set_read_timeout(Some(Duration::from_secs(1)))
                            .unwrap();
                        socket
                            .set_write_timeout(Some(Duration::from_secs(1)))
                            .unwrap();
                        let mut request = Vec::new();
                        let mut byte = [0];
                        while request.len() < 4096 && !request.ends_with(b"\r\n\r\n") {
                            if socket.read_exact(&mut byte).is_err() {
                                break;
                            }
                            request.push(byte[0]);
                        }
                        if !request.ends_with(b"\r\n\r\n") {
                            continue;
                        }
                        count.fetch_add(1, Ordering::AcqRel);
                        while !release.load(Ordering::Acquire) && !stop.load(Ordering::Acquire) {
                            thread::sleep(Duration::from_millis(2));
                        }
                        if stop.load(Ordering::Acquire) {
                            break;
                        }
                        let reason = if status == 200 { "OK" } else { "Not Found" };
                        let _ = write!(socket,
                            "HTTP/1.1 {status} {reason}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                            bytes.len());
                        let _ = socket.write_all(&bytes);
                    }
                    Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                        thread::sleep(Duration::from_millis(2));
                    }
                    Err(error) => panic!("artifact fixture failed: {error}"),
                }
            }
        });
        Self {
            url,
            requests,
            stopped,
            released,
            worker: Some(worker),
        }
    }
}

impl Drop for ArtifactServer {
    fn drop(&mut self) {
        self.stopped.store(true, Ordering::Release);
        self.released.store(true, Ordering::Release);
        self.worker.take().unwrap().join().unwrap();
    }
}

fn artifact(provider: Provider, version: &str) -> (Artifact, Vec<u8>) {
    match provider {
        Provider::Codex => package_tests::package_version(version, None),
        Provider::Claude => {
            let bytes = format!("#!/bin/sh\nprintf '{version} (Claude Code)\\n'\n").into_bytes();
            let mut artifact = tests::raw_claude_fixture(&bytes);
            artifact.version = version.into();
            (artifact, bytes)
        }
    }
}

fn installed(provider: Provider, version: &str) -> (tempfile::TempDir, Artifact, PathBuf) {
    let root = tempfile::tempdir().unwrap();
    let (mut artifact, bytes) = artifact(provider, version);
    let server = ArtifactServer::new(bytes, false, 200);
    artifact.url = server.url.clone();
    let installation = Installation::for_test(root.path(), artifact.clone(), u64::MAX);
    let path = tauri::async_runtime::block_on(installation.prepare(Arc::new(|_| {}))).unwrap();
    assert_eq!(server.requests.load(Ordering::Acquire), 1);
    (root, artifact, path)
}

fn manager(root: &std::path::Path, current: Artifact, minimum: &str) -> ProviderTools {
    let provider = current.provider;
    let other = if provider == Provider::Codex {
        Provider::Claude
    } else {
        Provider::Codex
    };
    let (unused, _) = artifact(other, "1.0.0");
    ProviderTools::for_test_artifacts(root, [current, unused])
        .with_test_minimum_version(provider, minimum)
}

fn upgrades_below_minimum(provider: Provider, current: &str, minimum: &str, latest: &str) {
    let (root, current, old) = installed(provider, current);
    let manager = manager(root.path(), current, minimum);
    let (mut newest, bytes) = artifact(provider, latest);
    let server = ArtifactServer::new(bytes, false, 200);
    newest.url = server.url.clone();
    let expected = storage::installation_directory(&root.path().join("data"), &newest)
        .join(newest.executable_relative_path());
    manager.select_startup_update(newest).unwrap();
    let prepared =
        tauri::async_runtime::block_on(manager.prepare(provider, Arc::new(|_| {}))).unwrap();
    assert_eq!(
        prepared, expected,
        "below minimum must use the latest available verified package"
    );
    assert!(
        old.is_file(),
        "an upgrade must preserve the previous installation"
    );
    assert!(prepared.is_file());
    assert_eq!(server.requests.load(Ordering::Acquire), 1);
}

fn keeps_supported_installation(provider: Provider, current: &str, minimum: &str) {
    let (root, current, existing) = installed(provider, current);
    let manager = manager(root.path(), current, minimum);
    let prepared =
        tauri::async_runtime::block_on(manager.prepare(provider, Arc::new(|_| {}))).unwrap();
    assert_eq!(prepared, existing);
}

fn rejects_without_sufficient_candidate(provider: Provider, available: Option<&str>) {
    let (root, current, _) = installed(provider, "1.2.8");
    let manager = manager(root.path(), current, "1.2.10");
    let mut candidate_server = None;
    if let Some(version) = available {
        let (mut candidate, bytes) = artifact(provider, version);
        let server = ArtifactServer::new(bytes, false, 200);
        candidate.url = server.url.clone();
        manager.select_startup_update(candidate).unwrap();
        candidate_server = Some(server);
    }
    let result = tauri::async_runtime::block_on(manager.prepare(provider, Arc::new(|_| {})));
    assert!(
        result.is_err(),
        "preparation must not return a CLI below the required minimum: {result:?}"
    );
    drop(candidate_server);
}

fn preparation_failure_blocks_unsupported_cli(provider: Provider, corrupt: bool) {
    let (root, current, _) = installed(provider, "1.2.9");
    let manager = manager(root.path(), current, "1.2.10");
    let (mut candidate, mut bytes) = artifact(provider, "1.2.12");
    if corrupt {
        let last = bytes.last_mut().unwrap();
        *last ^= 0xff;
    }
    let server = ArtifactServer::new(bytes, false, if corrupt { 200 } else { 404 });
    candidate.url = server.url.clone();
    manager.select_startup_update(candidate).unwrap();
    let progress = Arc::new(Mutex::new(Vec::new()));
    let observed = progress.clone();
    let result = tauri::async_runtime::block_on(manager.prepare(
        provider,
        Arc::new(move |event| {
            observed.lock().unwrap().push(event);
        }),
    ));
    assert!(
        result.is_err(),
        "failed required preparation must not fall back below minimum: {result:?}"
    );
    assert!(
        !progress
            .lock()
            .unwrap()
            .iter()
            .any(|p| matches!(p, Progress::Ready)),
        "an unsupported installation must not be reported ready"
    );
}

fn waits_for_required_upgrade(provider: Provider) {
    let (root, current, _) = installed(provider, "1.2.9");
    let manager = manager(root.path(), current, "1.2.10");
    let (mut candidate, bytes) = artifact(provider, "1.2.12");
    let server = ArtifactServer::new(bytes, true, 200);
    candidate.url = server.url.clone();
    let expected = storage::installation_directory(&root.path().join("data"), &candidate)
        .join(candidate.executable_relative_path());
    manager.select_startup_update(candidate).unwrap();
    tauri::async_runtime::block_on(async {
        let preparation = manager.prepare(provider, Arc::new(|_| {}));
        tokio::pin!(preparation);
        let requested = async {
            while server.requests.load(Ordering::Acquire) == 0 {
                tokio::time::sleep(Duration::from_millis(2)).await;
            }
        };
        match futures_util::future::select(
            preparation.as_mut(),
            Box::pin(tokio::time::timeout(Duration::from_secs(5), requested)),
        )
        .await
        {
            futures_util::future::Either::Left((result, _)) => {
                panic!("prepare settled before requesting the required upgrade: {result:?}")
            }
            futures_util::future::Either::Right((started, _)) => {
                started.expect("required preparation did not request the upgrade");
            }
        }
        assert!(
            futures_util::poll!(preparation.as_mut()).is_pending(),
            "prepare must wait while the required package response is blocked"
        );
        assert_eq!(server.requests.load(Ordering::Acquire), 1);
        server.released.store(true, Ordering::Release);
        let prepared = tokio::time::timeout(Duration::from_secs(5), preparation)
            .await
            .unwrap()
            .unwrap();
        assert_eq!(prepared, expected);
    });
}

fn concurrent_preparation_shares_required_upgrade(provider: Provider) {
    let (root, current, _) = installed(provider, "1.2.9");
    let manager = manager(root.path(), current, "1.2.10");
    let (mut candidate, bytes) = artifact(provider, "1.2.12");
    let server = ArtifactServer::new(bytes, false, 200);
    candidate.url = server.url.clone();
    let expected = storage::installation_directory(&root.path().join("data"), &candidate)
        .join(candidate.executable_relative_path());
    manager.select_startup_update(candidate).unwrap();
    let (first, second) = tauri::async_runtime::block_on(futures_util::future::join(
        manager.prepare(provider, Arc::new(|_| {})),
        manager.prepare(provider, Arc::new(|_| {})),
    ));
    assert_eq!(
        (first.unwrap(), second.unwrap()),
        (expected.clone(), expected)
    );
    assert_eq!(
        server.requests.load(Ordering::Acquire),
        1,
        "concurrent requests must download one qualified package"
    );
}

fn invalid_minimum_cannot_report_ready(provider: Provider, minimum: &str) {
    let (root, current, _) = installed(provider, "1.2.10");
    let manager = manager(root.path(), current, minimum);
    let result = tauri::async_runtime::block_on(manager.prepare(provider, Arc::new(|_| {})));
    assert!(
        result.is_err(),
        "invalid minimum {minimum:?} must not qualify an installation: {result:?}"
    );
}

fn minimum_change_is_observed_without_restarting_owner(provider: Provider) {
    let (root, current, existing) = installed(provider, "1.2.9");
    let manager = manager(root.path(), current, "1.2.9");
    assert_eq!(
        tauri::async_runtime::block_on(manager.prepare(provider, Arc::new(|_| {}))).unwrap(),
        existing
    );
    let manager = manager.with_test_minimum_version(provider, "1.2.10");
    let (mut candidate, bytes) = artifact(provider, "1.2.12");
    let server = ArtifactServer::new(bytes, false, 200);
    candidate.url = server.url.clone();
    let expected = storage::installation_directory(&root.path().join("data"), &candidate)
        .join(candidate.executable_relative_path());
    manager.select_startup_update(candidate).unwrap();
    assert_eq!(
        tauri::async_runtime::block_on(manager.prepare(provider, Arc::new(|_| {}))).unwrap(),
        expected
    );
}

fn supported_cli_does_not_wait_for_optional_upgrade(provider: Provider) {
    let (root, current, existing) = installed(provider, "1.2.10");
    let manager = manager(root.path(), current, "1.2.10");
    let (mut candidate, bytes) = artifact(provider, "1.2.12");
    let server = ArtifactServer::new(bytes, true, 200);
    candidate.url = server.url.clone();
    manager.select_startup_update(candidate).unwrap();
    let prepared = tauri::async_runtime::block_on(async {
        tokio::time::timeout(
            Duration::from_secs(5),
            manager.prepare(provider, Arc::new(|_| {})),
        )
        .await
        .unwrap()
        .unwrap()
    });
    assert_eq!(prepared, existing);
}

fn insufficient_space_blocks_required_upgrade(provider: Provider) {
    let (root, current, _) = installed(provider, "1.2.9");
    let mut manager = manager(root.path(), current, "1.2.10");
    Arc::get_mut(manager.tools.get_mut(&provider).unwrap())
        .unwrap()
        .capacity = Some(Arc::new(AtomicU64::new(0)));
    let (mut candidate, bytes) = artifact(provider, "1.2.12");
    let server = ArtifactServer::new(bytes, false, 200);
    candidate.url = server.url.clone();
    manager.select_startup_update(candidate).unwrap();
    let result = tauri::async_runtime::block_on(manager.prepare(provider, Arc::new(|_| {})));
    assert!(
        result.is_err(),
        "insufficient space cannot authorize a CLI below minimum: {result:?}"
    );
    assert_eq!(
        server.requests.load(Ordering::Acquire),
        0,
        "failed disk admission must precede downloading"
    );
}

fn another_providers_minimum_does_not_block_selected_provider(provider: Provider) {
    let (root, current, existing) = installed(provider, "1.2.10");
    let other = if provider == Provider::Codex {
        Provider::Claude
    } else {
        Provider::Codex
    };
    let manager = manager(root.path(), current, "1.2.10").with_test_minimum_version(other, "9.0.0");
    let prepared =
        tauri::async_runtime::block_on(manager.prepare(provider, Arc::new(|_| {}))).unwrap();
    assert_eq!(prepared, existing);
}

macro_rules! provider_contract {
    ($module:ident, $provider:expr) => {
        mod $module {
            use super::*;
            const PROVIDER: Provider = $provider;
            #[test]
            fn below_patch_minimum_upgrades_to_latest_available_package() {
                upgrades_below_minimum(PROVIDER, "1.2.9", "1.2.10", "1.2.12");
            }
            #[test]
            fn below_minor_minimum_upgrades_by_numeric_version_order() {
                upgrades_below_minimum(PROVIDER, "1.9.9", "1.10.0", "1.12.0");
            }
            #[test]
            fn prerelease_does_not_satisfy_stable_minimum() {
                upgrades_below_minimum(PROVIDER, "1.2.10-beta.1", "1.2.10", "1.2.12");
            }
            #[test]
            fn exact_minimum_is_ready_offline() {
                keeps_supported_installation(PROVIDER, "1.2.10", "1.2.10");
            }
            #[test]
            fn newer_version_is_ready_without_downgrade() {
                keeps_supported_installation(PROVIDER, "1.3.0", "1.2.10");
            }
            #[test]
            fn newer_major_satisfies_an_older_minimum() {
                keeps_supported_installation(PROVIDER, "2.0.0", "1.99.99");
            }
            #[test]
            fn build_metadata_does_not_raise_minimum_precedence() {
                keeps_supported_installation(PROVIDER, "1.2.10", "1.2.10+policy.2");
            }
            #[test]
            fn no_available_upgrade_cannot_return_unsupported_cli() {
                rejects_without_sufficient_candidate(PROVIDER, None);
            }
            #[test]
            fn available_candidate_below_minimum_cannot_report_ready() {
                rejects_without_sufficient_candidate(PROVIDER, Some("1.2.9"));
            }
            #[test]
            fn failed_download_does_not_fall_back_below_minimum() {
                preparation_failure_blocks_unsupported_cli(PROVIDER, false);
            }
            #[test]
            fn corrupt_upgrade_does_not_fall_back_below_minimum() {
                preparation_failure_blocks_unsupported_cli(PROVIDER, true);
            }
            #[test]
            fn preparation_waits_for_required_upgrade() {
                waits_for_required_upgrade(PROVIDER);
            }
            #[test]
            fn concurrent_requests_share_one_required_upgrade() {
                concurrent_preparation_shares_required_upgrade(PROVIDER);
            }
            #[test]
            fn changed_minimum_is_applied_before_next_preparation() {
                minimum_change_is_observed_without_restarting_owner(PROVIDER);
            }
            #[test]
            fn optional_upgrade_does_not_block_supported_cli() {
                supported_cli_does_not_wait_for_optional_upgrade(PROVIDER);
            }
            #[test]
            fn insufficient_space_cannot_allow_unsupported_cli() {
                insufficient_space_blocks_required_upgrade(PROVIDER);
            }
            #[test]
            fn minimums_are_scoped_to_the_selected_provider() {
                another_providers_minimum_does_not_block_selected_provider(PROVIDER);
            }
            #[test]
            fn empty_minimum_is_rejected() {
                invalid_minimum_cannot_report_ready(PROVIDER, "");
            }
            #[test]
            fn malformed_minimum_is_rejected() {
                invalid_minimum_cannot_report_ready(PROVIDER, "not-a-version");
            }
            #[test]
            fn incomplete_minimum_is_rejected() {
                invalid_minimum_cannot_report_ready(PROVIDER, "1.2");
            }
            #[test]
            fn leading_zero_minimum_is_rejected() {
                invalid_minimum_cannot_report_ready(PROVIDER, "1.02.3");
            }
        }
    };
}

provider_contract!(codex, Provider::Codex);
provider_contract!(claude, Provider::Claude);
