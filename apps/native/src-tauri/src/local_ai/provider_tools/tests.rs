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
        executable_sha256: format!("{:x}", Sha256::digest(executable)),
        installed_bytes: executable.len() as u64,
    };
    (root, artifact, bytes)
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
            "interrupted" => "PROVIDER_DOWNLOAD_INTERRUPTED",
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
    let (url, _, server) = serve(bytes, false, None);
    artifact.url = url;
    let mut manager = Installation::for_test(root.path(), artifact, u64::MAX);
    manager.verify_signer = true;
    manager.capacity = None;
    tauri::async_runtime::block_on(async {
        manager.prepare(Arc::new(|_| {})).await.unwrap();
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
        let helper = super::super::process::LocalAiProcessState::new(
            helper_root,
            root.path().join("helper-data"),
            if provider == Provider::Codex {
                manager.executable()
            } else {
                rejected.executable()
            },
            if provider == Provider::Claude {
                manager.executable()
            } else {
                rejected.executable()
            },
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
    let mut claude = catalog::claude();
    claude.version = "fixture".into();
    claude.architecture = "test".into();
    claude.download_bytes = claude_bytes.len() as u64;
    claude.installed_bytes = claude_bytes.len() as u64;
    claude.download_sha256 = format!("{:x}", Sha256::digest(&claude_bytes));
    claude.executable_sha256 = claude.download_sha256.clone();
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
