use super::*;
use std::io::{Read, Write};
use std::net::TcpListener;
use std::sync::atomic::{AtomicUsize, Ordering};

/// Serves `bytes` to every request until the test ends; counts the requests.
fn serve(bytes: Vec<u8>) -> (String, Arc<AtomicUsize>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}/runtime", listener.local_addr().unwrap());
    let requests = Arc::new(AtomicUsize::new(0));
    let count = requests.clone();
    std::thread::spawn(move || {
        for socket in listener.incoming() {
            let Ok(mut socket) = socket else { return };
            let mut request = [0; 4096];
            let _ = socket.read(&mut request);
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

fn runtime_for(
    root: &Path,
    url: String,
    archive: &[u8],
    tree: String,
    installed: u64,
) -> NodeRuntime {
    use sha2::{Digest, Sha256};
    let mut runtime = catalog::current();
    runtime.version = "24.0.0-test".into();
    runtime.artifact = catalog::Artifact {
        architecture: catalog::architecture().into(),
        url,
        download_sha256: format!("{:x}", Sha256::digest(archive)),
        download_bytes: archive.len() as u64,
        tree_sha256: tree,
        installed_bytes: installed,
    };
    NodeRuntime(Arc::new(Inner {
        data: root.join("data"),
        cache: root.join("cache"),
        runtime,
        admission: Default::default(),
        gate: tokio::sync::Mutex::new(()),
        follower: std::sync::Mutex::new(None),
        active: Mutex::new(None),
        stopped: Default::default(),
        swept: Default::default(),
        verified: Default::default(),
        team: None,
        official_source: false,
        capacity: Some(u64::MAX / 4),
        installed: None,
    }))
}

fn block_on<T>(future: impl std::future::Future<Output = T>) -> T {
    tauri::async_runtime::block_on(future)
}

#[test]
fn installs_the_pinned_runtime_once_and_reuses_it() {
    let root = tempfile::tempdir().unwrap();
    let (archive, tree, size) = install::fixture::archive(&install::fixture::runtime_files());
    let (url, requests) = serve(archive.clone());
    let runtime = runtime_for(root.path(), url, &archive, tree, size);

    let node = block_on(runtime.ready()).unwrap();
    assert_eq!(fs::read(&node).unwrap(), install::fixture::NODE);
    assert!(node.ends_with(format!("24.0.0-test/{}/bin/node", catalog::architecture())));
    assert_eq!(block_on(runtime.ready()).unwrap(), node);
    assert_eq!(requests.load(Ordering::SeqCst), 1);
    // The partial download is gone once installed; no staging directory remains.
    assert_eq!(fs::read_dir(root.path().join("cache")).unwrap().count(), 0);
    let parent = node.parent().unwrap().parent().unwrap().parent().unwrap();
    assert!(fs::read_dir(parent).unwrap().all(|entry| !entry
        .unwrap()
        .file_name()
        .to_string_lossy()
        .starts_with(".staging")));
}

#[test]
fn every_way_the_runtime_becomes_ready_is_announced() {
    let root = tempfile::tempdir().unwrap();
    let (archive, tree, size) = install::fixture::archive(&install::fixture::runtime_files());
    let (url, _) = serve(archive.clone());
    let runtime = runtime_for(root.path(), url, &archive, tree, size);
    let announced = std::sync::Arc::new(std::sync::Mutex::new(Vec::new()));
    let seen = announced.clone();
    runtime.follow(std::sync::Arc::new(move |progress| {
        seen.lock().unwrap().push(progress);
    }));
    assert_eq!(runtime.download_progress(), (0, archive.len() as u64));
    // A helper launch installs it, outside any startup preparation.
    block_on(runtime.ready()).unwrap();
    let ready = |events: &[Progress]| {
        events
            .iter()
            .filter(|p| matches!(p, Progress::Ready))
            .count()
    };
    {
        let events = announced.lock().unwrap();
        assert_eq!(ready(&events), 1);
        assert!(
            events.iter().any(|p| matches!(
                p,
                Progress::Downloading { received_bytes, total_bytes }
                    if received_bytes == total_bytes && *total_bytes == archive.len() as u64
            )),
            "the download reports its bytes: {events:?}"
        );
    }
    block_on(runtime.prefetch()).unwrap();
    assert_eq!(
        ready(&announced.lock().unwrap()),
        2,
        "an installed runtime is ready too"
    );
}

#[test]
fn a_tampered_installation_is_replaced_before_it_is_launched() {
    let root = tempfile::tempdir().unwrap();
    let (archive, tree, size) = install::fixture::archive(&install::fixture::runtime_files());
    let (url, requests) = serve(archive.clone());
    let runtime = runtime_for(root.path(), url, &archive, tree, size);
    let node = block_on(runtime.ready()).unwrap();

    fs::write(&node, b"#!/bin/sh\nexit 1\n").unwrap();
    assert_eq!(block_on(runtime.ready()).unwrap(), node);
    assert_eq!(fs::read(&node).unwrap(), install::fixture::NODE);
    assert_eq!(requests.load(Ordering::SeqCst), 2);
}

#[test]
fn a_download_that_does_not_match_its_pin_installs_nothing() {
    let root = tempfile::tempdir().unwrap();
    let (archive, tree, size) = install::fixture::archive(&install::fixture::runtime_files());
    let (other, _, _) = install::fixture::archive(&[("bin/node", b"other", true)]);
    let (url, _) = serve(other);
    let runtime = runtime_for(root.path(), url, &archive, tree, size);
    assert!(block_on(runtime.ready()).is_err());
    assert!(!runtime.installation().exists());
}

#[test]
fn an_archive_that_unpacks_to_another_tree_installs_nothing() {
    let root = tempfile::tempdir().unwrap();
    let (archive, _, size) = install::fixture::archive(&install::fixture::runtime_files());
    let (url, _) = serve(archive.clone());
    let runtime = runtime_for(root.path(), url, &archive, "0".repeat(64), size);
    assert_eq!(
        block_on(runtime.ready()),
        Err("NODE_RUNTIME_INTEGRITY_FAILED".to_string())
    );
    assert!(!runtime.installation().exists());
}

#[test]
fn apps_sharing_the_store_install_the_runtime_once() {
    let root = tempfile::tempdir().unwrap();
    let (archive, tree, size) = install::fixture::archive(&install::fixture::runtime_files());
    let (url, requests) = serve(archive.clone());
    // Two owners stand in for two running apps: separate gates, one store and file lock.
    let first = runtime_for(root.path(), url.clone(), &archive, tree.clone(), size);
    let second = runtime_for(root.path(), url, &archive, tree, size);
    let (a, b) =
        block_on(async { futures_util::future::join(first.ready(), second.ready()).await });
    assert_eq!(a.unwrap(), b.unwrap());
    assert_eq!(requests.load(Ordering::SeqCst), 1);
}

#[test]
fn the_store_is_separate_from_the_provider_tool_store() {
    let (data, cache) = roots(PathBuf::from("/data"), PathBuf::from("/cache"));
    let (provider_data, provider_cache) = crate::local_ai::provider_tools::shared_store::roots(
        PathBuf::from("/data"),
        PathBuf::from("/cache"),
    );
    assert!(!data.starts_with(&provider_data) && !provider_data.starts_with(&data));
    assert!(!cache.starts_with(&provider_cache) && !provider_cache.starts_with(&cache));
}

/// The real published runtime, served locally, installs and verifies with Crystal's signature
/// check enabled. Run with `CRYSTAL_NODE_RUNTIME_ARCHIVE=<built archive> cargo test -- --ignored`.
#[test]
#[ignore = "needs a runtime archive built by `pnpm --filter native node-runtime build`"]
fn installs_the_catalog_runtime_with_its_signature_verified() {
    let archive = fs::read(std::env::var("CRYSTAL_NODE_RUNTIME_ARCHIVE").unwrap()).unwrap();
    let root = tempfile::tempdir().unwrap();
    let (url, _) = serve(archive);
    let mut runtime = catalog::current();
    runtime.artifact.url = url;
    let team = Some(runtime.team.clone());
    let owner = NodeRuntime(Arc::new(Inner {
        data: root.path().join("data"),
        cache: root.path().join("cache"),
        runtime,
        admission: Default::default(),
        gate: tokio::sync::Mutex::new(()),
        follower: std::sync::Mutex::new(None),
        active: Mutex::new(None),
        stopped: Default::default(),
        swept: Default::default(),
        verified: Default::default(),
        team,
        official_source: false,
        capacity: None,
        installed: None,
    }));
    let node = block_on(owner.ready()).unwrap();
    let output = std::process::Command::new(&node)
        .args(["-e", "process.stdout.write(process.version + ' ' + typeof require('node:sqlite').DatabaseSync)"])
        .env_clear()
        .output()
        .unwrap();
    assert_eq!(
        String::from_utf8_lossy(&output.stdout),
        format!("v{} function", catalog::current().version)
    );
    let npm = NodeRuntime::bin_directory(&node).join("npm");
    let output = std::process::Command::new(&npm)
        .arg("--version")
        .env_clear()
        .env("PATH", NodeRuntime::bin_directory(&node))
        .env("HOME", root.path())
        .output()
        .unwrap();
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
}

mod sweeping {
    use super::super::cleanup::{mark_used, remove_unused, RETENTION};
    use std::{
        collections::HashSet,
        fs,
        path::{Path, PathBuf},
        time::{Duration, SystemTime},
    };

    const ARCH: &str = "aarch64";

    fn tree(data: &Path, version: &str) -> PathBuf {
        let root = data.join(version).join(ARCH);
        fs::create_dir_all(root.join("bin")).unwrap();
        fs::write(root.join("bin/node"), b"node").unwrap();
        root
    }

    fn later() -> SystemTime {
        SystemTime::now() + RETENTION + Duration::from_secs(60)
    }

    fn sweep(
        data: &Path,
        cache: &Path,
        running: &HashSet<PathBuf>,
        now: SystemTime,
    ) -> Vec<PathBuf> {
        let current = cache.join("current");
        remove_unused(data, cache, ("24.2.0", ARCH), &current, running, now).unwrap()
    }

    #[test]
    fn removes_an_old_version_nobody_used_for_the_window_and_keeps_the_current_one() {
        let root = tempfile::tempdir().unwrap();
        let (data, cache) = (root.path().join("data"), root.path().join("cache"));
        let old = tree(&data, "24.1.0");
        let current = tree(&data, "24.2.0");
        mark_used(&data, "24.1.0", ARCH).unwrap();
        mark_used(&data, "24.2.0", ARCH).unwrap();
        // Within the window: another app may still use it.
        assert!(sweep(&data, &cache, &HashSet::new(), SystemTime::now()).is_empty());
        assert!(old.exists());
        assert_eq!(sweep(&data, &cache, &HashSet::new(), later()), vec![old]);
        assert!(
            !data.join("24.1.0").exists(),
            "emptied version directory removed"
        );
        assert!(!data.join(".used/24.1.0-aarch64").exists());
        assert!(
            current.join("bin/node").is_file(),
            "the current runtime always stays"
        );
        assert!(data.join(".used/24.2.0-aarch64").exists());
    }

    #[test]
    fn a_tree_without_a_stamp_is_unused() {
        let root = tempfile::tempdir().unwrap();
        let (data, cache) = (root.path().join("data"), root.path().join("cache"));
        let old = tree(&data, "24.1.0");
        let removed = sweep(&data, &cache, &HashSet::new(), SystemTime::now());
        assert_eq!(removed, vec![old]);
    }

    #[test]
    fn keeps_a_tree_a_process_runs_from() {
        let root = tempfile::tempdir().unwrap();
        let (data, cache) = (root.path().join("data"), root.path().join("cache"));
        let old = tree(&data, "24.1.0");
        let running = HashSet::from([fs::canonicalize(old.join("bin/node")).unwrap()]);
        assert!(sweep(&data, &cache, &running, later()).is_empty());
        assert!(old.join("bin/node").is_file());
    }

    /// The real process inventory: a live process started from the tree keeps it.
    #[test]
    fn a_live_process_keeps_its_tree_until_it_exits() {
        use crate::local_ai::downloads::processes::running_executables;
        let root = tempfile::tempdir().unwrap();
        let (data, cache) = (root.path().join("data"), root.path().join("cache"));
        let old = tree(&data, "24.1.0");
        fs::copy("/bin/sleep", old.join("bin/node")).unwrap();
        let mut child = std::process::Command::new(old.join("bin/node"))
            .arg("30")
            .spawn()
            .unwrap();
        let removed = sweep(&data, &cache, &running_executables().unwrap(), later());
        child.kill().unwrap();
        child.wait().unwrap();
        assert!(removed.is_empty());
        assert!(old.join("bin/node").is_file());
        let removed = sweep(&data, &cache, &running_executables().unwrap(), later());
        assert_eq!(removed, vec![old]);
    }

    #[test]
    fn keeps_a_tree_another_app_is_installing() {
        let root = tempfile::tempdir().unwrap();
        let (data, cache) = (root.path().join("data"), root.path().join("cache"));
        let old = tree(&data, "24.1.0");
        let _installing =
            crate::local_ai::downloads::locks::lock(&data, "install-24.1.0-aarch64", libc::LOCK_EX)
                .unwrap()
                .unwrap();
        // `flock` locks belong to the open file, so a second open in this process contends too.
        assert!(sweep(&data, &cache, &HashSet::new(), later()).is_empty());
        assert!(old.exists());
    }

    #[test]
    fn never_touches_links_or_store_metadata() {
        let root = tempfile::tempdir().unwrap();
        let (data, cache) = (root.path().join("data"), root.path().join("cache"));
        let outside = root.path().join("outside");
        fs::create_dir_all(outside.join(ARCH)).unwrap();
        fs::create_dir_all(&data).unwrap();
        std::os::unix::fs::symlink(&outside, data.join("24.0.0")).unwrap();
        fs::create_dir_all(data.join("24.1.0/.staging-1")).unwrap();
        assert!(sweep(&data, &cache, &HashSet::new(), later()).is_empty());
        assert!(outside.join(ARCH).exists());
        assert!(data.join("24.1.0/.staging-1").exists());
    }

    #[test]
    fn drops_only_stale_downloads_that_are_not_the_current_one() {
        let root = tempfile::tempdir().unwrap();
        let (data, cache) = (root.path().join("data"), root.path().join("cache"));
        fs::create_dir_all(&cache).unwrap();
        for name in ["current", "current.json", "aarch64-old", "aarch64-old.json"] {
            fs::write(cache.join(name), b"partial").unwrap();
        }
        assert!(sweep(&data, &cache, &HashSet::new(), SystemTime::now()).is_empty());
        let mut removed = sweep(&data, &cache, &HashSet::new(), later());
        removed.sort();
        let expected = vec![cache.join("aarch64-old"), cache.join("aarch64-old.json")];
        assert_eq!(removed, expected);
        assert!(cache.join("current").exists() && cache.join("current.json").exists());
    }
}
