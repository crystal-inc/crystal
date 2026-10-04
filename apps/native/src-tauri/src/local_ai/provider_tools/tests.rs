use super::*;
use flate2::{write::GzEncoder, Compression};
use sha2::{Digest, Sha256};
use std::io::{Read, Write};
use std::net::TcpListener;
use std::sync::atomic::{AtomicUsize, Ordering};

fn fixture() -> (tempfile::TempDir, Artifact, Vec<u8>) {
    let root = tempfile::tempdir().unwrap();
    let executable = b"#!/bin/sh\nprintf 'codex-cli fixture\\n'\n";
    let mut archive = tar::Builder::new(GzEncoder::new(Vec::new(), Compression::default()));
    let mut header = tar::Header::new_gnu();
    header.set_size(executable.len() as u64);
    header.set_mode(0o755);
    header.set_cksum();
    archive
        .append_data(&mut header, "codex-fixture", &executable[..])
        .unwrap();
    let bytes = archive.into_inner().unwrap().finish().unwrap();
    let artifact = Artifact {
        provider: Provider::Codex,
        format: catalog::Format::TarGz,
        version: "fixture".into(),
        architecture: "test".into(),
        url: String::new(),
        download_sha256: format!("{:x}", Sha256::digest(&bytes)),
        download_bytes: bytes.len() as u64,
        executable_name: "codex-fixture".into(),
        executable_sha256: Some(format!("{:x}", Sha256::digest(executable))),
        installed_bytes: Some(executable.len() as u64),
    };
    (root, artifact, bytes)
}
fn codex_version_fixture(mut artifact: Artifact, version: &str) -> (Artifact, Vec<u8>) {
    artifact.version = version.into();
    let script = format!("#!/bin/sh\nprintf 'codex-cli {version}\\n'\n").into_bytes();
    let mut tar = tar::Builder::new(GzEncoder::new(Vec::new(), Compression::default()));
    let mut header = tar::Header::new_gnu();
    header.set_mode(0o755);
    header.set_size(script.len() as u64);
    header.set_cksum();
    tar.append_data(&mut header, &artifact.executable_name, &script[..])
        .unwrap();
    let bytes = tar.into_inner().unwrap().finish().unwrap();
    artifact.download_sha256 = format!("{:x}", Sha256::digest(&bytes));
    artifact.executable_sha256 = Some(format!("{:x}", Sha256::digest(&script)));
    artifact.download_bytes = bytes.len() as u64;
    artifact.installed_bytes = Some(script.len() as u64);
    (artifact, bytes)
}
fn raw_claude_fixture(bytes: &[u8]) -> Artifact {
    let mut artifact = catalog::claude();
    artifact.version = "fixture".into();
    artifact.architecture = "test".into();
    artifact.download_bytes = bytes.len() as u64;
    artifact.installed_bytes = Some(bytes.len() as u64);
    artifact.download_sha256 = format!("{:x}", Sha256::digest(bytes));
    artifact.executable_sha256 = Some(artifact.download_sha256.clone());
    artifact
}

fn serve(
    bytes: Vec<u8>,
    interrupted: bool,
    release: Option<std::sync::mpsc::Receiver<()>>,
) -> (String, Arc<AtomicUsize>, std::thread::JoinHandle<()>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}/artifact", listener.local_addr().unwrap());
    let requests = Arc::new(AtomicUsize::new(0));
    let count = requests.clone();
    let server = std::thread::spawn(move || {
        let (mut socket, _) = listener.accept().unwrap();
        let mut request = [0; 4096];
        socket.read(&mut request).unwrap();
        count.fetch_add(1, Ordering::SeqCst);
        if let Some(release) = release {
            release.recv().unwrap();
        }
        write!(
            socket,
            "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
            bytes.len()
        )
        .unwrap();
        socket
            .write_all(if interrupted {
                &bytes[..bytes.len() / 2]
            } else {
                &bytes
            })
            .unwrap();
    });
    (url, requests, server)
}
#[test]
fn concurrent_requests_activate_one_verified_installation() {
    let (root, mut artifact, bytes) = fixture();
    let (url, requests, server) = serve(bytes, false, None);
    artifact.url = url;
    let manager = Installation::for_test(root.path(), artifact.clone(), u64::MAX);
    tauri::async_runtime::block_on(async {
        let progress = Arc::new(Mutex::new(Vec::new()));
        let changes = progress.clone();
        let first = manager.prepare(Arc::new(move |event| changes.lock().unwrap().push(event)));
        let joined = Arc::new(Mutex::new(Vec::new()));
        let joined_events = joined.clone();
        let second = manager.prepare(Arc::new(move |event| {
            joined_events.lock().unwrap().push(event)
        }));
        let (one, two) = futures_util::future::join(first, second).await;
        assert_eq!(one.unwrap(), two.unwrap());
        let events = progress.lock().unwrap();
        assert!(events.iter().any(|event| matches!(event, Progress::Downloading { received_bytes, total_bytes } if received_bytes == total_bytes)));
        assert!(matches!(events.last(), Some(Progress::Ready)));
        let joined = joined.lock().unwrap();
        assert_eq!(
            joined
                .iter()
                .filter(|event| matches!(event, Progress::Verifying))
                .count(),
            1,
            "joined requests must share verification without regressing ready"
        );
    });
    server.join().unwrap();
    assert_eq!(requests.load(Ordering::SeqCst), 1);
    assert!(manager.executable().is_absolute());
    assert!(manager.executable().is_file());
}

#[test]
fn failed_downloads_and_admission_never_activate_an_executable() {
    for failure in ["digest", "unsafe-archive", "interrupted", "space"] {
        let (root, mut artifact, bytes) = fixture();
        if failure == "digest" {
            artifact.download_sha256 = "0".repeat(64);
        }
        let bytes = if failure == "unsafe-archive" {
            let mut archive = tar::Builder::new(GzEncoder::new(Vec::new(), Compression::default()));
            let mut header = tar::Header::new_gnu();
            header.set_entry_type(tar::EntryType::Symlink);
            header.set_size(0);
            header.set_mode(0o755);
            header.set_cksum();
            archive
                .append_link(&mut header, "codex-fixture", "/tmp/foreign-tool")
                .unwrap();
            let bytes = archive.into_inner().unwrap().finish().unwrap();
            artifact.download_bytes = bytes.len() as u64;
            artifact.download_sha256 = format!("{:x}", Sha256::digest(&bytes));
            bytes
        } else {
            bytes
        };
        let server = if failure == "space" {
            None
        } else {
            let (url, _, server) = serve(bytes, failure == "interrupted", None);
            artifact.url = url;
            Some(server)
        };
        let manager = Installation::for_test(
            root.path(),
            artifact,
            if failure == "space" { 0 } else { u64::MAX },
        );
        let result = tauri::async_runtime::block_on(manager.prepare(Arc::new(|_| {})));
        let expected = match failure {
            "digest" => "PROVIDER_INTEGRITY_FAILED",
            "unsafe-archive" => "PROVIDER_UNSAFE_ARCHIVE",
            "interrupted" => "PROVIDER_DOWNLOAD_FAILED",
            _ => "PROVIDER_INSUFFICIENT_SPACE",
        };
        assert_eq!(result.unwrap_err(), expected, "{failure}");
        assert!(
            !manager.executable().exists(),
            "{failure} must not activate"
        );
        if let Some(server) = server {
            server.join().unwrap();
        }
    }
}

#[test]
fn a_tampered_active_executable_is_rejected_without_replacement() {
    let (root, mut artifact, bytes) = fixture();
    let (url, _, server) = serve(bytes, false, None);
    artifact.url = url;
    let manager = Installation::for_test(root.path(), artifact, u64::MAX);
    tauri::async_runtime::block_on(manager.prepare(Arc::new(|_| {}))).unwrap();
    server.join().unwrap();
    fs::write(manager.executable(), b"tampered").unwrap();
    let result = tauri::async_runtime::block_on(manager.prepare(Arc::new(|_| {})));
    assert_eq!(result.unwrap_err(), "PROVIDER_INTEGRITY_FAILED");
}

/// Explicit qualification only: the archive is downloaded separately, never
/// fetched by the routine suite, and no provider login is performed.
#[test]
#[ignore = "requires CRYSTAL_CODEX_QUALIFICATION_ARCHIVE containing the official pinned artifact"]
fn official_installation_reaches_the_helper_through_its_absolute_executable() {
    qualify_official(
        Provider::Codex,
        std::env::var("CRYSTAL_CODEX_QUALIFICATION_ARCHIVE").unwrap(),
    );
}

#[test]
#[ignore = "requires CRYSTAL_CLAUDE_QUALIFICATION_BINARY containing the official pinned artifact"]
fn official_claude_installation_reaches_the_helper_without_self_updates() {
    qualify_official(
        Provider::Claude,
        std::env::var("CRYSTAL_CLAUDE_QUALIFICATION_BINARY").unwrap(),
    );
}

fn qualify_official(provider: Provider, artifact_path: String) {
    use serde_json::json;
    use std::os::unix::fs::PermissionsExt;
    let bytes = fs::read(artifact_path).unwrap();
    let root = tempfile::tempdir().unwrap();
    let mut artifact = match provider {
        Provider::Codex => catalog::codex(),
        Provider::Claude => catalog::claude(),
    };
    if provider == Provider::Codex {
        // The live release API provides the archive digest, not unpacked metadata.
        artifact.executable_sha256 = None;
        artifact.installed_bytes = None;
    }
    let (url, _, server) = serve(bytes, false, None);
    artifact.url = url;
    let mut manager = Installation::for_test(root.path(), artifact, u64::MAX);
    manager.verify_signer = true;
    manager.capacity = None;
    tauri::async_runtime::block_on(async {
        manager.prepare(Arc::new(|_| {})).await.unwrap();
        // An identical signed binary outside the owned hierarchy must never
        // pass helper startup or receive a qualification-home write there.
        let owned_directories: Vec<_> = manager
            .executable()
            .parent()
            .unwrap()
            .ancestors()
            .take(4)
            .map(std::path::Path::to_owned)
            .collect();
        for directory in owned_directories {
            let external = root.path().join("external-installation");
            fs::rename(&directory, &external).unwrap();
            std::os::unix::fs::symlink(&external, &directory).unwrap();
            assert_eq!(
                executable_for_helper(&manager.artifact, &manager.executable()),
                manager.installation(),
                "helper must reject symlinked owned ancestor {}",
                directory.display()
            );
            fs::remove_file(&directory).unwrap();
            fs::rename(external, directory).unwrap();
        }
        let rejected_provider = match provider {
            Provider::Codex => Provider::Claude,
            Provider::Claude => Provider::Codex,
        };
        let rejected_artifact = match rejected_provider {
            Provider::Codex => catalog::codex(),
            Provider::Claude => catalog::claude(),
        };
        let rejected = Installation::for_test(root.path(), rejected_artifact, u64::MAX);
        fs::create_dir_all(rejected.installation()).unwrap();
        fs::write(
            rejected.executable(),
            b"#!/bin/sh\nprintf 'unverified provider must never execute\\n'\n",
        )
        .unwrap();
        fs::set_permissions(rejected.executable(), fs::Permissions::from_mode(0o755)).unwrap();
        assert_eq!(
            rejected.prepare(Arc::new(|_| {})).await.unwrap_err(),
            "PROVIDER_INTEGRITY_FAILED"
        );
        let helper_root = root.path().join("helper");
        fs::create_dir_all(helper_root.join("bin")).unwrap();
        let node = br#"#!/bin/sh
while IFS= read -r frame; do
  id=$(printf '%s' "$frame" | /usr/bin/sed -E 's/.*"requestId":"([^"]+)".*/\1/')
  [ "$DISABLE_UPDATES" = 1 ] && [ "$DISABLE_AUTOUPDATER" = 1 ] || exit 3
  binary="$CODEX_BINARY"
  if [ -f "$CLAUDE_BINARY" ]; then
    [ -d "$CODEX_BINARY" ] || exit 4
    binary="$CLAUDE_BINARY"
  else
    [ -d "$CLAUDE_BINARY" ] || exit 4
  fi
  version=$(HOME="$3" CODEX_HOME="$3" CLAUDE_CONFIG_DIR="$3" CLAUDE_SECURESTORAGE_CONFIG_DIR="$3" "$binary" --version)
  printf '{"version":1,"requestId":"%s","sequence":0,"payload":{"kind":"identity","publicKey":"%s"}}\n' "$id" "$version"
done
"#;
        fs::write(helper_root.join("bin/node"), node).unwrap();
        fs::set_permissions(
            helper_root.join("bin/node"),
            fs::Permissions::from_mode(0o755),
        )
        .unwrap();
        fs::write(helper_root.join("executor.mjs"), b"fixture").unwrap();
        fs::write(helper_root.join("manifest.json"), serde_json::to_vec(&json!({
            "protocolVersion": 1, "runtimeVersion": "v22.0.0", "targetArch": if cfg!(target_arch = "aarch64") { "arm64" } else { "x64" },
            "assets": { "bin/node": format!("sha256:{:x}", Sha256::digest(node)), "executor.mjs": format!("sha256:{:x}", Sha256::digest(b"fixture")) }
        })).unwrap()).unwrap();
        let providers = ProviderTools::for_test_artifacts(
            root.path(),
            [manager.artifact.clone(), rejected.artifact.clone()],
        );
        if provider == Provider::Codex {
            let mut enriched = catalog::codex();
            enriched.url = manager.artifact.url.clone();
            providers
                .prefetch_artifacts(vec![enriched.clone()], Arc::new(|_| {}))
                .await
                .unwrap();
            enriched.executable_sha256 = Some("0".repeat(64));
            assert_eq!(
                providers
                    .prefetch_artifacts(vec![enriched], Arc::new(|_| {}))
                    .await
                    .unwrap_err(),
                "PROVIDER_INTEGRITY_FAILED"
            );
        }
        let helper = super::super::process::LocalAiProcessState::new(
            helper_root,
            root.path().join("helper-data"),
            providers,
        );
        let result = helper
            .request(json!({"kind":"device-identity"}))
            .await
            .unwrap();
        assert_eq!(
            result["publicKey"],
            match provider {
                Provider::Codex => "codex-cli 0.160.0",
                Provider::Claude => "2.1.289 (Claude Code)",
            }
        );
        helper.shutdown();
    });
    server.join().unwrap();
}

#[test]
fn claude_raw_installation_progress_is_independent_of_codex_preparation() {
    let (root, mut codex, codex_bytes) = fixture();
    let claude_bytes = b"#!/bin/sh\n[ \"$DISABLE_UPDATES\" = 1 ] && [ \"$DISABLE_AUTOUPDATER\" = 1 ] && [ \"$CLAUDE_CONFIG_DIR\" = \"$HOME\" ] || exit 1\nprintf 'fixture (Claude Code)\\n'\n".to_vec();
    let mut claude = raw_claude_fixture(&claude_bytes);
    let claude_length = claude_bytes.len() as u64;
    let (release_codex, wait_for_release) = std::sync::mpsc::channel();
    let (codex_url, _, codex_server) = serve(codex_bytes, false, Some(wait_for_release));
    let (claude_url, requests, claude_server) = serve(claude_bytes, false, None);
    codex.url = codex_url;
    claude.url = claude_url;
    let manager = ProviderTools::for_test_artifacts(root.path(), [codex, claude]);
    tauri::async_runtime::block_on(async {
        let events = Arc::new(Mutex::new(Vec::new()));
        let changes = events.clone();
        let (codex, claude) =
            futures_util::future::join(manager.prepare(Provider::Codex, Arc::new(|_| {})), async {
                let result = tokio::time::timeout(
                    std::time::Duration::from_secs(5),
                    manager.prepare(
                        Provider::Claude,
                        Arc::new(move |event| changes.lock().unwrap().push(event)),
                    ),
                )
                .await;
                release_codex.send(()).unwrap();
                result
                    .expect("Claude preparation must finish while Codex's HTTP response is blocked")
            })
            .await;
        let codex = codex.unwrap();
        let claude = claude.unwrap();
        assert_ne!(codex, claude);
        assert!(claude.ends_with("claude/fixture/test/claude"));
        assert!(events.lock().unwrap().iter().any(|event| matches!(event, Progress::Downloading { total_bytes, .. } if *total_bytes == claude_length)));
        assert!(matches!(
            events.lock().unwrap().last(),
            Some(Progress::Ready)
        ));
        manager
            .prepare(Provider::Claude, Arc::new(|_| {}))
            .await
            .unwrap();
    });
    codex_server.join().unwrap();
    claude_server.join().unwrap();
    assert_eq!(requests.load(Ordering::SeqCst), 1);
}

#[test]
fn shutdown_preserves_partial_and_next_launch_resumes_exact_range() {
    let (root, mut artifact, bytes) = fixture();
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    artifact.url = format!("http://{}/artifact", listener.local_addr().unwrap());
    let prefix = bytes.len() / 2;
    let body = bytes.clone();
    let server = std::thread::spawn(move || {
        for resumed in [false, true] {
            let (mut socket, _) = listener.accept().unwrap();
            let mut request = [0; 4096];
            let count = socket.read(&mut request).unwrap();
            let request = String::from_utf8_lossy(&request[..count]);
            if resumed {
                assert!(request.contains(&format!("range: bytes={prefix}-")));
                assert!(request.contains("if-range: \"fixture\""));
                write!(socket, "HTTP/1.1 206 Partial Content\r\nContent-Length: {}\r\nContent-Range: bytes {}-{}/{}\r\nETag: \"fixture\"\r\nConnection: close\r\n\r\n", body.len()-prefix, prefix, body.len()-1, body.len()).unwrap();
                socket.write_all(&body[prefix..]).unwrap();
            } else {
                write!(socket, "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nETag: \"fixture\"\r\nConnection: close\r\n\r\n", body.len()).unwrap();
                socket.write_all(&body[..prefix]).unwrap();
                let mut sink = [0];
                let _ = socket.read(&mut sink);
            }
        }
    });
    tauri::async_runtime::block_on(async {
        let first = Installation::for_test(root.path(), artifact.clone(), u64::MAX);
        let result = first.prepare(Arc::new(|_| {}));
        let until_partial = async {
            loop {
                if first
                    .partial_path()
                    .metadata()
                    .is_ok_and(|m| m.len() == prefix as u64)
                {
                    first.shutdown();
                    break;
                }
                tokio::time::sleep(std::time::Duration::from_millis(10)).await;
            }
        };
        let (result, ()) = tokio::time::timeout(
            std::time::Duration::from_secs(3),
            futures_util::future::join(result, until_partial),
        )
        .await
        .expect("shutdown must interrupt a waiting response body");
        assert_eq!(result.unwrap_err(), "PROVIDER_DOWNLOAD_INTERRUPTED");
        assert!(!first.executable().exists());
        // A crash can leave bytes beyond the last durable checkpoint. Ignore
        // that tail and resume only the prefix whose metadata was committed.
        std::fs::OpenOptions::new()
            .append(true)
            .open(first.partial_path())
            .unwrap()
            .write_all(b"crash-tail")
            .unwrap();
        let next = Installation::for_test(root.path(), artifact, u64::MAX);
        let events = Arc::new(Mutex::new(Vec::new()));
        let changed = events.clone();
        next.prepare(Arc::new(move |p| changed.lock().unwrap().push(p)))
            .await
            .unwrap();
        assert!(
            matches!(events.lock().unwrap().first(), Some(Progress::Downloading { received_bytes, .. }) if *received_bytes == prefix as u64)
        );
        assert!(next.executable().is_file());
    });
    server.join().unwrap();
}

#[test]
fn limited_startup_defers_both_until_a_connector_is_selected() {
    let (root, mut codex, _) = fixture();
    let bytes = b"#!/bin/sh\nprintf 'fixture (Claude Code)\\n'\n".to_vec();
    let mut claude = raw_claude_fixture(&bytes);
    // An attempted Codex request fails immediately, making accidental startup
    // work observable alongside the live Claude HTTP endpoint.
    codex.url = "http://127.0.0.1:1/not-requested".into();
    let (url, requests, server) = serve(bytes, false, None);
    claude.url = url;
    let available = storage::RESERVE_BYTES + codex.download_bytes + codex.installation_budget() + 1;
    let mut manager = ProviderTools::for_test_artifacts(root.path(), [codex, claude]);
    for tool in manager.tools.values_mut() {
        Arc::get_mut(tool).unwrap().capacity = Some(Arc::new(AtomicU64::new(available)));
    }
    tauri::async_runtime::block_on(async {
        manager.prefetch(Arc::new(|_| {})).await;
        assert_eq!(requests.load(Ordering::SeqCst), 0);
        assert!(
            !manager.tools[&Provider::Codex].partial_directory().exists(),
            "low disk must not arbitrarily prepare Codex"
        );
        manager
            .prepare(Provider::Claude, Arc::new(|_| {}))
            .await
            .unwrap();
        assert!(manager.executable(Provider::Claude).is_file());
        assert!(!manager.executable(Provider::Codex).exists());
    });
    server.join().unwrap();
    assert_eq!(requests.load(Ordering::SeqCst), 1);
}

#[test]
fn selected_connector_interrupts_unselected_prefetch_when_capacity_drops() {
    let (root, mut codex, _) = fixture();
    let bytes = b"#!/bin/sh\nprintf 'fixture (Claude Code)\\n'\n".to_vec();
    let mut claude = raw_claude_fixture(&bytes);
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    codex.url = format!("http://{}/artifact", listener.local_addr().unwrap());
    let (started, observed) = tokio::sync::oneshot::channel();
    let codex_server = std::thread::spawn(move || {
        let (mut socket, _) = listener.accept().unwrap();
        let mut request = [0; 4096];
        socket.read(&mut request).unwrap();
        started.send(()).unwrap();
        let _ = socket.read(&mut request);
    });
    let (release, receive) = std::sync::mpsc::channel();
    let (url, _, claude_server) = serve(bytes, false, Some(receive));
    claude.url = url;
    let limited = storage::RESERVE_BYTES + codex.download_bytes + codex.installation_budget() + 1;
    let capacity = Arc::new(AtomicU64::new(u64::MAX));
    let mut manager = ProviderTools::for_test_artifacts(root.path(), [codex, claude]);
    for tool in manager.tools.values_mut() {
        Arc::get_mut(tool).unwrap().capacity = Some(capacity.clone());
    }
    tauri::async_runtime::block_on(async {
        let background = manager.prefetch(Arc::new(|_| {}));
        let selected = async {
            observed.await.unwrap();
            capacity.store(limited, Ordering::Release);
            release.send(()).unwrap();
            manager
                .prepare(Provider::Claude, Arc::new(|_| {}))
                .await
                .unwrap()
        };
        let (_, executable) = tokio::time::timeout(
            std::time::Duration::from_secs(3),
            futures_util::future::join(background, selected),
        )
        .await
        .expect("selection must interrupt unselected background headers");
        assert!(executable.is_file());
        assert!(!manager.executable(Provider::Codex).exists());
    });
    codex_server.join().unwrap();
    claude_server.join().unwrap();
}

#[test]
fn full_or_changed_range_cache_identity_and_eviction_restart_without_appending() {
    for behavior in ["full", "etag", "range", "identity", "evicted"] {
        let (root, mut artifact, bytes) = fixture();
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        artifact.url = format!("http://{}/artifact", listener.local_addr().unwrap());
        let manager = Installation::for_test(root.path(), artifact.clone(), u64::MAX);
        private_directory(&manager.partial_directory()).unwrap();
        let prefix = bytes.len() / 2;
        fs::write(manager.partial_path(), &bytes[..prefix]).unwrap();
        fs::write(manager.partial_path().with_extension("json"), serde_json::to_vec(&serde_json::json!({
            "url": if behavior == "identity" { "http://old-artifact" } else { &artifact.url }, "version": artifact.version, "architecture": artifact.architecture, "sha256": artifact.download_sha256, "total_bytes": artifact.download_bytes, "received_bytes": prefix, "etag": "\"fixture\""
        })).unwrap()).unwrap();
        if behavior == "evicted" {
            fs::remove_file(manager.partial_path()).unwrap();
        }
        let server = std::thread::spawn(move || {
            let mismatch = behavior == "etag" || behavior == "range";
            for attempt in 0..(if mismatch { 2 } else { 1 }) {
                let (mut socket, _) = listener.accept().unwrap();
                let mut request = [0; 4096];
                let count = socket.read(&mut request).unwrap();
                let request = String::from_utf8_lossy(&request[..count]);
                let resuming = attempt == 0 && behavior != "identity" && behavior != "evicted";
                assert_eq!(request.contains("range:"), resuming, "{behavior}");
                if mismatch && attempt == 0 {
                    write!(socket, "HTTP/1.1 206 Partial Content\r\nContent-Length: {}\r\nContent-Range: bytes {}-{}/{}\r\nETag: \"{}\"\r\nConnection: close\r\n\r\n", bytes.len()-prefix, if behavior == "range" { prefix+1 } else { prefix }, bytes.len()-1, bytes.len(), if behavior == "etag" { "changed" } else { "fixture" }).unwrap();
                } else {
                    write!(socket, "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nETag: \"new\"\r\nConnection: close\r\n\r\n", bytes.len()).unwrap();
                    socket.write_all(&bytes).unwrap();
                }
            }
        });
        let events = Arc::new(Mutex::new(Vec::new()));
        let changed = events.clone();
        tauri::async_runtime::block_on(
            manager.prepare(Arc::new(move |p| changed.lock().unwrap().push(p))),
        )
        .unwrap();
        assert!(manager.executable().is_file(), "{behavior}");
        assert!(
            matches!(
                events.lock().unwrap().first(),
                Some(Progress::Downloading {
                    received_bytes: 0,
                    ..
                })
            ),
            "a restart reports real zero bytes: {behavior}"
        );
        server.join().unwrap();
    }
}

#[test]
fn transient_server_failure_retries_but_stops_after_three_attempts() {
    for recover in [true, false] {
        let (root, mut artifact, bytes) = fixture();
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        artifact.url = format!("http://{}/artifact", listener.local_addr().unwrap());
        let server = std::thread::spawn(move || {
            for attempt in 0..(if recover { 2 } else { 3 }) {
                let (mut socket, _) = listener.accept().unwrap();
                let mut request = [0; 4096];
                socket.read(&mut request).unwrap();
                if recover && attempt == 1 {
                    write!(
                        socket,
                        "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                        bytes.len()
                    )
                    .unwrap();
                    socket.write_all(&bytes).unwrap();
                } else {
                    socket.write_all(b"HTTP/1.1 503 Unavailable\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").unwrap();
                }
            }
        });
        let manager = Installation::for_test(root.path(), artifact, u64::MAX);
        let result = tauri::async_runtime::block_on(manager.prepare(Arc::new(|_| {})));
        if recover {
            assert!(result.unwrap().is_file());
        } else {
            assert_eq!(result.unwrap_err(), "PROVIDER_DOWNLOAD_FAILED");
            assert!(!manager.executable().exists());
        }
        server.join().unwrap();
    }
}

#[test]
fn concurrent_explicit_requests_cannot_reserve_the_same_free_bytes_twice() {
    let (root, mut codex, codex_bytes) = fixture();
    let mut claude = codex.clone();
    claude.provider = Provider::Claude;
    let (release, receive) = std::sync::mpsc::channel();
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    codex.url = format!("http://{}/artifact", listener.local_addr().unwrap());
    let (started, observed) = tokio::sync::oneshot::channel();
    let server = std::thread::spawn(move || {
        let (mut socket, _) = listener.accept().unwrap();
        let mut request = [0; 4096];
        socket.read(&mut request).unwrap();
        started.send(()).unwrap();
        receive.recv().unwrap();
        write!(
            socket,
            "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
            codex_bytes.len()
        )
        .unwrap();
        socket.write_all(&codex_bytes).unwrap();
    });
    claude.url = "http://127.0.0.1:1/not-requested".into();
    let capacity = storage::RESERVE_BYTES + codex.download_bytes + codex.installation_budget() + 1;
    let mut manager = ProviderTools::for_test_artifacts(root.path(), [codex, claude]);
    for tool in manager.tools.values_mut() {
        Arc::get_mut(tool).unwrap().capacity = Some(Arc::new(AtomicU64::new(capacity)));
    }
    tauri::async_runtime::block_on(async {
        let first = manager.prepare(Provider::Codex, Arc::new(|_| {}));
        let second = async {
            observed.await.unwrap();
            let result = manager.prepare(Provider::Claude, Arc::new(|_| {})).await;
            release.send(()).unwrap();
            assert_eq!(result.unwrap_err(), "PROVIDER_INSUFFICIENT_SPACE");
        };
        let (first, ()) = futures_util::future::join(first, second).await;
        assert!(first.unwrap().is_file());
        assert!(!manager.tools[&Provider::Claude]
            .partial_directory()
            .exists());
    });
    server.join().unwrap();
}

#[test]
#[ignore = "requires both official qualification files and explicit upstream network access"]
fn official_upstreams_resume_seeded_verified_prefixes_and_activate() {
    let _ = rustls::crypto::ring::default_provider().install_default();
    for (artifact, source) in [
        (
            catalog::codex(),
            std::env::var("CRYSTAL_CODEX_QUALIFICATION_ARCHIVE").unwrap(),
        ),
        (
            catalog::claude(),
            std::env::var("CRYSTAL_CLAUDE_QUALIFICATION_BINARY").unwrap(),
        ),
    ] {
        let root = tempfile::tempdir().unwrap();
        let client = reqwest::Client::builder()
            .connect_timeout(std::time::Duration::from_secs(15))
            .timeout(std::time::Duration::from_secs(60))
            .build()
            .unwrap();
        let probe = tauri::async_runtime::block_on(async {
            client
                .get(&artifact.url)
                .header("Range", "bytes=0-0")
                .header("Accept-Encoding", "identity")
                .send()
                .await
        })
        .unwrap();
        assert_eq!(probe.status(), reqwest::StatusCode::PARTIAL_CONTENT);
        assert_eq!(
            probe.headers()["Content-Range"],
            format!("bytes 0-0/{}", artifact.download_bytes)
        );
        let etag = probe.headers()["ETag"].to_str().unwrap().to_owned();
        assert!(etag.starts_with('"'));
        drop(probe);
        let bytes = fs::read(source).unwrap();
        assert_eq!(
            format!("{:x}", Sha256::digest(&bytes)),
            artifact.download_sha256
        );
        let mut manager = Installation::for_test(root.path(), artifact.clone(), u64::MAX);
        manager.verify_signer = true;
        manager.capacity = None;
        private_directory(&manager.partial_directory()).unwrap();
        let prefix = bytes.len() - 4096;
        fs::write(manager.partial_path(), &bytes[..prefix]).unwrap();
        fs::write(manager.partial_path().with_extension("json"), serde_json::to_vec(&serde_json::json!({"url": artifact.url, "version": artifact.version, "architecture": artifact.architecture, "sha256": artifact.download_sha256, "total_bytes": artifact.download_bytes, "received_bytes": prefix, "etag": etag})).unwrap()).unwrap();
        let events = Arc::new(Mutex::new(Vec::new()));
        let changed = events.clone();
        tauri::async_runtime::block_on(
            manager.prepare(Arc::new(move |p| changed.lock().unwrap().push(p))),
        )
        .unwrap();
        assert!(
            matches!(events.lock().unwrap().first(), Some(Progress::Downloading { received_bytes, .. }) if *received_bytes == prefix as u64),
            "{} upstream must resume, not redownload",
            artifact.provider.id()
        );
        assert!(manager.executable().is_file());
        eprintln!("{}: resumed {}-byte verified prefix with exact range and strong ETag; fetched 4096 bytes; signature/version/activation passed", artifact.provider.id(), prefix);
    }
}

#[test]
fn checkpoint_replacement_never_writes_through_cache_symlinks() {
    let (root, mut artifact, bytes) = fixture();
    let (url, _, server) = serve(bytes, false, None);
    artifact.url = url;
    let manager = Installation::for_test(root.path(), artifact, u64::MAX);
    private_directory(&manager.partial_directory()).unwrap();
    let external = root.path().join("external-record");
    fs::write(&external, b"must remain unchanged").unwrap();
    for extension in ["json", "next"] {
        std::os::unix::fs::symlink(&external, manager.partial_path().with_extension(extension))
            .unwrap();
    }
    tauri::async_runtime::block_on(manager.prepare(Arc::new(|_| {}))).unwrap();
    assert_eq!(fs::read(external).unwrap(), b"must remain unchanged");
    server.join().unwrap();
}

#[test]
fn joined_requests_keep_both_tools_preparing_and_promote_their_reservations() {
    for capacity_drops in [false, true] {
        let (root, mut codex, codex_bytes) = fixture();
        let bytes = b"#!/bin/sh\nprintf 'fixture (Claude Code)\\n'\n".to_vec();
        let mut claude = raw_claude_fixture(&bytes);
        let mut started = Vec::new();
        let mut releases = Vec::new();
        let mut servers = Vec::new();
        for (artifact, body) in [(&mut codex, codex_bytes), (&mut claude, bytes)] {
            let listener = TcpListener::bind("127.0.0.1:0").unwrap();
            artifact.url = format!("http://{}/artifact", listener.local_addr().unwrap());
            let (signal, observed) = tokio::sync::oneshot::channel();
            started.push(observed);
            let (release, wait) = std::sync::mpsc::channel();
            releases.push(release);
            servers.push(std::thread::spawn(move || {
                let (mut socket, _) = listener.accept().unwrap();
                let mut request = [0; 4096];
                socket.read(&mut request).unwrap();
                signal.send(()).unwrap();
                wait.recv().unwrap();
                write!(
                    socket,
                    "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    body.len()
                )
                .unwrap();
                socket.write_all(&body).unwrap();
            }));
        }
        let limited =
            storage::RESERVE_BYTES + codex.download_bytes + codex.installation_budget() + 1;
        let capacity = Arc::new(AtomicU64::new(u64::MAX));
        let mut manager = ProviderTools::for_test_artifacts(root.path(), [codex, claude]);
        for tool in manager.tools.values_mut() {
            Arc::get_mut(tool).unwrap().capacity = Some(capacity.clone());
        }
        tauri::async_runtime::block_on(async {
            let selected = async {
                for observed in started {
                    observed.await.unwrap();
                }
                let codex = manager.prepare(Provider::Codex, Arc::new(|_| {}));
                let claude = async {
                    if capacity_drops {
                        capacity.store(limited, Ordering::Release);
                    }
                    let result = manager.prepare(Provider::Claude, Arc::new(|_| {}));
                    // The Codex future is polled first, promoting its existing
                    // reservation before the second connector enters.
                    for release in releases {
                        release.send(()).unwrap();
                    }
                    result.await
                };
                let (codex, claude) = futures_util::future::join(codex, claude).await;
                assert!(codex.unwrap().is_file());
                assert!(claude.unwrap().is_file());
            };
            tokio::time::timeout(std::time::Duration::from_secs(3), futures_util::future::join(manager.prefetch(Arc::new(|_| {})), selected)).await.expect("joining a prefetch promotes the user request, and spare capacity keeps both downloads running");
        });
        for server in servers {
            server.join().unwrap();
        }
    }
}

#[test]
fn a_valid_partial_resumes_with_space_for_only_the_remaining_bytes_and_staging() {
    let (root, mut artifact, bytes) = fixture();
    let prefix = bytes.len() / 2;
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    artifact.url = format!("http://{}/artifact", listener.local_addr().unwrap());
    let capacity =
        storage::RESERVE_BYTES + artifact.installation_budget() + (bytes.len() - prefix) as u64 + 1;
    let manager = Installation::for_test(root.path(), artifact.clone(), capacity);
    private_directory(&manager.partial_directory()).unwrap();
    fs::write(manager.partial_path(), &bytes[..prefix]).unwrap();
    fs::write(manager.partial_path().with_extension("json"), serde_json::to_vec(&serde_json::json!({"url": artifact.url, "version": artifact.version, "architecture": artifact.architecture, "sha256": artifact.download_sha256, "total_bytes": artifact.download_bytes, "received_bytes": prefix, "etag": "\"fixture\""})).unwrap()).unwrap();
    let server = std::thread::spawn(move || {
        let (mut socket, _) = listener.accept().unwrap();
        let mut request = [0; 4096];
        socket.read(&mut request).unwrap();
        write!(socket, "HTTP/1.1 206 Partial Content\r\nContent-Length: {}\r\nContent-Range: bytes {}-{}/{}\r\nETag: \"fixture\"\r\nConnection: close\r\n\r\n", bytes.len()-prefix, prefix, bytes.len()-1, bytes.len()).unwrap();
        socket.write_all(&bytes[prefix..]).unwrap();
    });
    assert!(
        tauri::async_runtime::block_on(manager.prepare(Arc::new(|_| {})))
            .unwrap()
            .is_file()
    );
    server.join().unwrap();
}

#[test]
fn selecting_a_connector_during_staged_verification_counts_only_future_writes() {
    let (root, mut codex, codex_bytes) = fixture();
    let entered = root.path().join("version-entered");
    let release_version = root.path().join("release-version");
    let bytes = format!("#!/bin/sh\n/usr/bin/touch '{}'\nwhile [ ! -f '{}' ]; do /bin/sleep 0.01; done\nprintf 'fixture (Claude Code)\\n'\n", entered.display(), release_version.display()).into_bytes();
    let mut claude = raw_claude_fixture(&bytes);
    let initial_capacity = storage::RESERVE_BYTES
        + codex.download_bytes
        + codex.installation_budget()
        + claude.download_bytes
        + claude.installation_budget()
        + 1;
    let after_staging = initial_capacity - claude.download_bytes - claude.installation_budget();
    let (release_codex, wait_codex) = std::sync::mpsc::channel();
    let (url, _, codex_server) = serve(codex_bytes, false, Some(wait_codex));
    codex.url = url;
    let (url, _, claude_server) = serve(bytes, false, None);
    claude.url = url;
    let capacity = Arc::new(AtomicU64::new(initial_capacity));
    let mut manager = ProviderTools::for_test_artifacts(root.path(), [codex, claude]);
    for tool in manager.tools.values_mut() {
        Arc::get_mut(tool).unwrap().capacity = Some(capacity.clone());
    }
    tauri::async_runtime::block_on(async {
        let selected = async {
            while !entered.exists() {
                tokio::time::sleep(std::time::Duration::from_millis(5)).await;
            }
            capacity.store(after_staging, Ordering::Release);
            let request = manager.prepare(Provider::Codex, Arc::new(|_| {}));
            let release = async {
                fs::write(release_version, b"go").unwrap();
                release_codex.send(()).unwrap();
            };
            let (result, ()) = futures_util::future::join(request, release).await;
            assert!(result.unwrap().is_file());
        };
        tokio::time::timeout(
            std::time::Duration::from_secs(3),
            futures_util::future::join(manager.prefetch(Arc::new(|_| {})), selected),
        )
        .await
        .expect(
            "selection must preserve the other staged tool when all remaining writes still fit",
        );
        assert!(
            manager.executable(Provider::Claude).is_file(),
            "bytes already staged must not count twice and cancel the unselected tool"
        );
    });
    codex_server.join().unwrap();
    claude_server.join().unwrap();
}

#[test]
fn update_prefetch_keeps_current_selection_until_matching_app_restart_and_rejects_collisions() {
    let (root, mut current, bytes) = fixture();
    let mut claude = raw_claude_fixture(b"#!/bin/sh\nprintf 'fixture (Claude Code)\\n'\n");
    claude.url = "http://127.0.0.1:1/not-needed".into();
    let (url, _, server) = serve(bytes.clone(), false, None);
    current.url = url;
    let manager = ProviderTools::for_test_artifacts(root.path(), [current.clone(), claude.clone()]);
    tauri::async_runtime::block_on(manager.prepare(Provider::Codex, Arc::new(|_| {}))).unwrap();
    server.join().unwrap();
    let current_path = manager.executable(Provider::Codex);
    let (mut future, bytes) = codex_version_fixture(current.clone(), "upcoming");
    let (url, _, server) = serve(bytes, false, None);
    future.url = url;
    let notified = Arc::new(AtomicUsize::new(0));
    let received = notified.clone();
    tauri::async_runtime::block_on(manager.prefetch_artifacts(
        vec![future.clone()],
        Arc::new(move |p| {
            if matches!(p, Progress::Ready) {
                received.fetch_add(1, Ordering::Release);
            }
        }),
    ))
    .unwrap();
    assert_eq!(
        notified.load(Ordering::Acquire),
        0,
        "future readiness cannot refresh current helper bindings"
    );
    server.join().unwrap();
    assert_eq!(manager.executable(Provider::Codex), current_path);
    assert_eq!(
        fs::read(&current_path).unwrap(),
        b"#!/bin/sh\nprintf 'codex-cli fixture\\n'\n"
    );
    let mut collision = current.clone();
    collision.download_sha256 = "0".repeat(64);
    assert_eq!(
        tauri::async_runtime::block_on(
            manager.prefetch_artifacts(vec![collision], Arc::new(|_| {}))
        )
        .unwrap_err(),
        "PROVIDER_CATALOG_COLLISION"
    );
    let restarted = ProviderTools::for_test_artifacts(root.path(), [future, claude]);
    assert_ne!(restarted.executable(Provider::Codex), current_path);
    assert!(restarted.executable(Provider::Codex).is_file());
    // A failed optional future download leaves the current installation intact.
    let mut failed = current;
    failed.version = "failed".into();
    failed.url = "http://127.0.0.1:1/unavailable".into();
    assert!(tauri::async_runtime::block_on(
        manager.prefetch_artifacts(vec![failed], Arc::new(|_| {}))
    )
    .is_err());
    assert!(current_path.is_file());
    manager.shutdown();
    assert!(tauri::async_runtime::block_on(
        manager.prefetch_artifacts(vec![catalog::codex()], Arc::new(|_| {}))
    )
    .is_err());
}

#[test]
fn startup_update_activates_only_after_verification_and_survives_restart_and_failure() {
    let (root, base, _) = fixture();
    let (mut current, bytes) = codex_version_fixture(base, "0.160.0");
    let claude = raw_claude_fixture(b"unused");
    let (url, _, server) = serve(bytes, false, None);
    current.url = url;
    let manager = ProviderTools::for_test_artifacts(root.path(), [current.clone(), claude.clone()]);
    tauri::async_runtime::block_on(manager.prepare(Provider::Codex, Arc::new(|_| {}))).unwrap();
    server.join().unwrap();
    let original = manager.executable(Provider::Codex);
    let (mut newer, bytes) = codex_version_fixture(current.clone(), "0.161.0");
    let (release, wait) = std::sync::mpsc::channel();
    let (url, _, server) = serve(bytes, false, Some(wait));
    newer.url = url;
    manager.select_startup_update(newer.clone()).unwrap();
    assert_eq!(manager.executable(Provider::Codex), original);
    assert_eq!(
        tauri::async_runtime::block_on(manager.prepare(Provider::Codex, Arc::new(|_| {}))).unwrap(),
        original,
        "a connector can use the installed copy while its update is pending"
    );
    let ready_manager = manager.clone();
    let expected = storage::installation_directory(&manager.tools[&Provider::Codex].data, &newer)
        .join(&newer.executable_name);
    tauri::async_runtime::block_on(async {
        futures_util::future::join(
            manager.prefetch(Arc::new(move |event| {
                if matches!(event, Progress::Ready) {
                    assert_eq!(ready_manager.executable(Provider::Codex), expected);
                }
            })),
            async {
                assert_eq!(manager.executable(Provider::Codex), original);
                release.send(()).unwrap();
            },
        )
        .await;
    });
    server.join().unwrap();
    let updated = manager.executable(Provider::Codex);
    assert_ne!(updated, original);
    assert!(original.is_file(), "keep the working rollback copy");
    let restarted = ProviderTools::for_test_artifacts(root.path(), [current, claude]);
    assert_eq!(restarted.executable(Provider::Codex), updated);
    let (mut failed, _) = codex_version_fixture(newer, "0.162.0");
    failed.url = "http://127.0.0.1:1/unavailable".into();
    restarted.select_startup_update(failed).unwrap();
    tauri::async_runtime::block_on(restarted.prefetch(Arc::new(|_| {})));
    assert_eq!(
        tauri::async_runtime::block_on(restarted.prepare(Provider::Codex, Arc::new(|_| {})))
            .unwrap(),
        updated
    );
    assert_eq!(restarted.executable(Provider::Codex), updated);
}

#[test]
fn restored_session_copies_survive_both_startup_updates_and_future_catalog_cleanup() {
    let (root, base, _) = fixture();
    let (codex_baseline, _) = codex_version_fixture(base.clone(), "0.160.0");
    let claude = |version: &str| {
        let bytes = format!("#!/bin/sh\nprintf '{version} (Claude Code)\\n'\n").into_bytes();
        let mut artifact = raw_claude_fixture(&bytes);
        artifact.version = version.into();
        (artifact, bytes)
    };
    let (claude_baseline, _) = claude("2.1.0");
    let install = |mut artifact: Artifact, bytes: Vec<u8>| {
        let (url, _, server) = serve(bytes, false, None);
        artifact.url = url;
        let tool = Installation::for_test(root.path(), artifact.clone(), u64::MAX);
        tauri::async_runtime::block_on(tool.prepare(Arc::new(|_| {}))).unwrap();
        server.join().unwrap();
        (artifact, tool.executable())
    };
    let (codex_selected, bytes) = codex_version_fixture(base.clone(), "0.161.0");
    let (codex_selected, codex_session) = install(codex_selected, bytes);
    let (claude_selected, bytes) = claude("2.2.0");
    let (claude_selected, claude_session) = install(claude_selected, bytes);
    retention::record_current(
        &root.path().join("data"),
        &[codex_selected.clone(), claude_selected],
    )
    .unwrap();
    let manager = ProviderTools::for_test_artifacts(root.path(), [codex_baseline, claude_baseline]);
    assert_eq!(manager.executable(Provider::Codex), codex_session);
    assert_eq!(manager.executable(Provider::Claude), claude_session);
    // Claude has no process between turns. Both activations overwrite the
    // bounded rollback snapshot before future-app preparation cleans up.
    for (artifact, bytes) in [claude("2.3.0"), codex_version_fixture(base, "0.162.0")] {
        let (artifact, _) = install(artifact, bytes);
        manager.select_startup_update(artifact).unwrap();
        tauri::async_runtime::block_on(manager.prefetch(Arc::new(|_| {})));
    }
    tauri::async_runtime::block_on(
        manager.prefetch_artifacts(vec![codex_selected], Arc::new(|_| {})),
    )
    .unwrap();
    assert!(
        codex_session.is_file(),
        "retained Codex recovery can still spawn its original binary"
    );
    assert!(
        claude_session.is_file(),
        "retained Claude session can still spawn its next turn"
    );
}

#[test]
fn cleanup_preserves_current_future_rollback_and_actual_older_process_without_touching_other_trees()
{
    let (root, base, _) = fixture();
    let data = root.path().join("data");
    let cache = root.path().join("cache");
    let source = root.path().join("process.c");
    let binary = root.path().join("process");
    fs::write(
        &source,
        b"#include <unistd.h>\nint main(void) { sleep(30); return 0; }\n",
    )
    .unwrap();
    assert!(std::process::Command::new("/usr/bin/clang")
        .arg(&source)
        .arg("-o")
        .arg(&binary)
        .status()
        .unwrap()
        .success());
    let make = |version: &str| {
        let mut artifact = base.clone();
        artifact.version = version.into();
        let tool = Installation::for_test(root.path(), artifact.clone(), u64::MAX);
        private_directory(&tool.installation()).unwrap();
        fs::copy(&binary, tool.executable()).unwrap();
        retention::mark(&tool.installation(), &artifact).unwrap();
        private_directory(&tool.partial_directory()).unwrap();
        fs::write(tool.partial_path(), b"partial").unwrap();
        retention::mark(&tool.partial_directory(), &artifact).unwrap();
        (artifact, tool)
    };
    let (old, old_tool) = make("old");
    let (previous, previous_tool) = make("previous");
    let (current, current_tool) = make("current");
    let (future, future_tool) = make("future");
    let (_, unused_tool) = make("unused");
    let credentials = data.join("credentials");
    private_directory(&credentials).unwrap();
    fs::write(credentials.join("auth.json"), b"untouched").unwrap();
    let unknown = data.join("codex/unknown/test");
    private_directory(&unknown).unwrap();
    fs::write(unknown.join("history"), b"untouched").unwrap();
    retention::record_current(&data, &[previous]).unwrap();
    retention::record_current(&data, &[current]).unwrap();
    retention::record_future(&data, &[future]).unwrap();
    let mut active = std::process::Command::new(old_tool.executable())
        .arg("30")
        .spawn()
        .unwrap();
    let result = retention::cleanup(&data, &cache, &[]);
    active.kill().unwrap();
    active.wait().unwrap();
    result.unwrap();
    for tool in [&old_tool, &previous_tool, &current_tool, &future_tool] {
        assert!(tool.executable().is_file());
        assert!(tool.partial_path().is_file());
    }
    assert!(!unused_tool.installation().exists());
    assert!(!unused_tool.partial_directory().exists());
    assert_eq!(
        fs::read(credentials.join("auth.json")).unwrap(),
        b"untouched"
    );
    assert_eq!(fs::read(unknown.join("history")).unwrap(), b"untouched");
    retention::cleanup(&data, &cache, &[]).unwrap();
    assert!(!old_tool.installation().exists());
    assert!(!old_tool.partial_directory().exists());
    assert_eq!(old.version, "old");
}

#[test]
fn upcoming_catalog_also_prepares_unchanged_missing_current_tools() {
    let (root, mut artifact, bytes) = fixture();
    let (url, _, server) = serve(bytes, false, None);
    artifact.url = url;
    let claude = raw_claude_fixture(b"#!/bin/sh\nprintf 'fixture (Claude Code)\\n'\n");
    let mut manager = ProviderTools::for_test_artifacts(root.path(), [artifact.clone(), claude]);
    let capacity = Arc::new(AtomicU64::new(storage::RESERVE_BYTES));
    for tool in manager.tools.values_mut() {
        Arc::get_mut(tool).unwrap().capacity = Some(capacity.clone());
    }
    tauri::async_runtime::block_on(manager.prefetch(Arc::new(|_| {})));
    assert!(!manager.executable(Provider::Codex).exists());
    capacity.store(u64::MAX, Ordering::Release);
    let ready = Arc::new(AtomicUsize::new(0));
    let received = ready.clone();
    tauri::async_runtime::block_on(manager.prefetch_artifacts(
        vec![artifact],
        Arc::new(move |p| {
            if matches!(p, Progress::Ready) {
                received.fetch_add(1, Ordering::Release);
            }
        }),
    ))
    .unwrap();
    assert_eq!(ready.load(Ordering::Acquire), 1);
    assert!(manager.executable(Provider::Codex).is_file());
    server.join().unwrap();
}

#[test]
fn selected_current_tool_interrupts_same_provider_future_reservation_without_resetting_it() {
    let (root, mut current, bytes) = fixture();
    let mut future = current.clone();
    future.version = "upcoming".into();
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    future.url = format!("http://{}/artifact", listener.local_addr().unwrap());
    let (started, observed) = tokio::sync::oneshot::channel();
    let future_server = std::thread::spawn(move || {
        let (mut socket, _) = listener.accept().unwrap();
        let mut request = [0; 4096];
        socket.read(&mut request).unwrap();
        started.send(()).unwrap();
        let _ = socket.read(&mut request);
    });
    let (url, _, current_server) = serve(bytes, false, None);
    current.url = url;
    let limited =
        storage::RESERVE_BYTES + current.download_bytes + current.installation_budget() + 1;
    let capacity = Arc::new(AtomicU64::new(u64::MAX));
    let mut manager =
        ProviderTools::for_test_artifacts(root.path(), [current, raw_claude_fixture(b"unused")]);
    for tool in manager.tools.values_mut() {
        Arc::get_mut(tool).unwrap().capacity = Some(capacity.clone());
    }
    tauri::async_runtime::block_on(async {
        let background = manager.prefetch_artifacts(vec![future], Arc::new(|_| {}));
        let selected = async {
            observed.await.unwrap();
            capacity.store(limited, Ordering::Release);
            manager.prepare(Provider::Codex, Arc::new(|_| {})).await
        };
        let (future, current) = tokio::time::timeout(
            std::time::Duration::from_secs(3),
            futures_util::future::join(background, selected),
        )
        .await
        .expect("a future copy cannot consume the selected current copy's reservation");
        assert_eq!(future.unwrap_err(), "PROVIDER_DOWNLOAD_INTERRUPTED");
        assert!(current.unwrap().is_file());
    });
    future_server.join().unwrap();
    current_server.join().unwrap();
}

#[test]
fn successive_future_catalogs_remove_completed_superseded_copies_before_restart() {
    let (root, current, _) = fixture();
    let manager = ProviderTools::for_test_artifacts(
        root.path(),
        [current.clone(), raw_claude_fixture(b"unused")],
    );
    let mut installed = Vec::new();
    for version in ["next-a", "next-b"] {
        let (mut artifact, bytes) = codex_version_fixture(current.clone(), version);
        let (url, _, server) = serve(bytes, false, None);
        artifact.url = url;
        let path = Installation::for_test(root.path(), artifact.clone(), u64::MAX).executable();
        tauri::async_runtime::block_on(
            manager.prefetch_artifacts(vec![artifact], Arc::new(|_| {})),
        )
        .unwrap();
        server.join().unwrap();
        installed.push(path);
    }
    assert!(
        !installed[0].exists(),
        "a completed superseded future version is not in use"
    );
    assert!(installed[1].is_file());
    assert_eq!(
        manager.executable(Provider::Codex),
        root.path().join("data/codex/fixture/test/codex-fixture")
    );
}

#[test]
fn a_superseded_future_preparation_keeps_its_cache_until_its_last_waiter_finishes() {
    let (root, current, _) = fixture();
    let (mut old, bytes) = codex_version_fixture(current.clone(), "next-a");
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    old.url = format!("http://{}/artifact", listener.local_addr().unwrap());
    let (started, observed) = tokio::sync::oneshot::channel();
    let (release, wait) = std::sync::mpsc::channel();
    let server = std::thread::spawn(move || {
        let (mut socket, _) = listener.accept().unwrap();
        let mut request = [0; 4096];
        socket.read(&mut request).unwrap();
        started.send(()).unwrap();
        wait.recv().unwrap();
        write!(
            socket,
            "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
            bytes.len()
        )
        .unwrap();
        socket.write_all(&bytes).unwrap();
    });
    let (mut latest, bytes) = codex_version_fixture(current.clone(), "next-b");
    let (url, _, latest_server) = serve(bytes, false, None);
    latest.url = url;
    let old_tool = Installation::for_test(root.path(), old.clone(), u64::MAX);
    let latest_tool = Installation::for_test(root.path(), latest.clone(), u64::MAX);
    let manager =
        ProviderTools::for_test_artifacts(root.path(), [current, raw_claude_fixture(b"unused")]);
    tauri::async_runtime::block_on(async {
        let pending = manager.prefetch_artifacts(vec![old], Arc::new(|_| {}));
        let newer = async {
            observed.await.unwrap();
            manager
                .prefetch_artifacts(vec![latest], Arc::new(|_| {}))
                .await
                .unwrap();
            assert!(
                old_tool.partial_directory().is_dir(),
                "a registered async preparation still owns its cache"
            );
            assert!(!old_tool.executable().exists());
            release.send(()).unwrap();
        };
        let (finished, ()) = futures_util::future::join(pending, newer).await;
        finished.unwrap();
    });
    assert!(!old_tool.executable().exists());
    assert!(!old_tool.partial_directory().exists());
    assert!(latest_tool.executable().is_file());
    server.join().unwrap();
    latest_server.join().unwrap();
}

#[test]
fn bulk_download_progress_is_bounded_by_checkpoints_not_network_chunks() {
    let root = tempfile::tempdir().unwrap();
    let mut bytes = b"#!/bin/sh\nprintf 'fixture (Claude Code)\\n'\n#".to_vec();
    bytes.resize(4 * 1024 * 1024, b'x');
    bytes.push(b'\n');
    let mut artifact = raw_claude_fixture(&bytes);
    let byte_checkpoints = artifact.download_bytes.div_ceil(1024 * 1024);
    let (url, _, server) = serve(bytes, false, None);
    artifact.url = url;
    let manager = Installation::for_test(root.path(), artifact, u64::MAX);
    let updates = Arc::new(AtomicUsize::new(0));
    let seen = updates.clone();
    let started = std::time::Instant::now();
    tauri::async_runtime::block_on(manager.prepare(Arc::new(move |event| {
        if matches!(event, Progress::Downloading { .. }) {
            seen.fetch_add(1, Ordering::SeqCst);
        }
    })))
    .unwrap();
    server.join().unwrap();
    let max_updates = byte_checkpoints + started.elapsed().as_secs() + 2;
    assert!(
        updates.load(Ordering::SeqCst) as u64 <= max_updates,
        "bulk download must not publish every network fragment"
    );
}
