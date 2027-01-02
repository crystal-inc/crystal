//! Exercise the real macOS Tauri archive verifier and bundle replacement. All
//! paths, keys, payloads and executables belong to a fresh temporary directory.
use super::*;
use crate::app_updates::decision::Asset;
use crate::local_library::{LibraryIdentity, LibraryStore};
use semver::Version;
use std::collections::BTreeMap;
use std::path::Path;
use std::process::Command;
use tauri::test::{mock_builder, mock_context, noop_assets};

fn run(command: &mut Command) {
    let output = command.output().unwrap();
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
}

fn package(root: &Path, build_number: u64, version: &str) -> (Target, Vec<u8>) {
    let dir = root.join(format!("pack-{build_number}"));
    let macos = dir.join("Fixture.app/Contents/MacOS");
    fs::create_dir_all(&macos).unwrap();
    fs::write(macos.join("Fixture"), format!("build {build_number}")).unwrap();
    let archive = dir.join("Fixture.app.tar.gz");
    run(Command::new("/usr/bin/tar")
        .env("COPYFILE_DISABLE", "1")
        .current_dir(&dir)
        .args(["-czf", "Fixture.app.tar.gz", "Fixture.app"]));
    let bytes = fs::read(&archive).unwrap();
    let signature = dir.join("archive.sig");
    run(Command::new("minisign")
        .arg("-S")
        .arg("-s")
        .arg(root.join("test.key"))
        .arg("-m")
        .arg(&archive)
        .arg("-x")
        .arg(&signature)
        .arg("-t")
        .arg(format!(
            "timestamp:1700000000\tfile:Fixture.app.tar.gz\tversion:{version}"
        )));
    let arch = std::env::consts::ARCH;
    let asset = Asset {
        url: format!("https://github.com/crystal-inc/crystal-releases/releases/download/stable-{build_number}/Crystal_{version}_darwin-{arch}.app.tar.gz"),
        signature: STANDARD.encode(fs::read(signature).unwrap()),
        size: bytes.len() as u64,
        sha256: hex::encode(Sha256::digest(&bytes)),
    };
    (
        Target {
            build: Build {
                build_id: build_number.to_string(),
                build_number,
                nightly_number: 1,
                build_date: "20270103".into(),
                version: Version::parse(version).unwrap(),
            },
            platforms: BTreeMap::from([(format!("darwin-{arch}"), asset)]),
        },
        bytes,
    )
}

#[test]
#[ignore = "requires the macOS packaging tool minisign"]
fn signed_bundle_upgrade_replacement_and_return_do_not_touch_the_profile() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path();
    run(Command::new("minisign")
        .current_dir(root)
        .args(["-G", "-W", "-s", "test.key", "-p", "test.pub"]));
    let key = STANDARD.encode(fs::read(root.join("test.pub")).unwrap());
    let bundle = root.join("Installed.app");
    let executable = bundle.join("Contents/MacOS/Fixture");
    fs::create_dir_all(executable.parent().unwrap()).unwrap();
    fs::write(&executable, "build 1").unwrap();
    assert_eq!(
        tauri_plugin_updater::extract_path_from_executable(&executable).unwrap(),
        bundle
    );
    let profile = tempfile::tempdir().unwrap();
    let owner = LibraryIdentity::new("update-library", "account-one").unwrap();
    let mut store = LibraryStore::create(profile.path(), owner.clone()).unwrap();
    store.reserve_document(&owner, "document").unwrap();
    store
        .append(&owner, "document", "initial-edit", &[1, 2])
        .unwrap();
    drop(store);
    let (a, bytes_a) = package(root, 1, "1.0.20");
    let (mut b, bytes_b) = package(root, 2, "1.0.21");
    b.platforms.insert(
        format!("{}-app", Target::platform()),
        Asset {
            url: "https://example.invalid/unvalidated".into(),
            signature: "invalid".into(),
            size: 1,
            sha256: "aa".repeat(32),
        },
    );
    let (c, bytes_c) = package(root, 3, "1.0.21");
    let mut context = mock_context(noop_assets());
    context.package_info_mut().version = b.build.version.clone();
    context.config_mut().plugins.0.insert(
        "updater".into(),
        json!({"pubkey":key, "endpoints":["https://example.invalid/manifest"]}),
    );
    let app = mock_builder()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .build(context)
        .unwrap();
    let installer = |target: &Target| {
        let builder = app.updater_builder().executable_path(&executable);
        restore_installer(builder, target).unwrap()
    };
    assert_eq!(installer(&b).target, Target::platform());
    assert_eq!(installer(&b).download_url.as_str(), b.asset().unwrap().url);
    assert!(matches_asset(&bytes_a, &b).is_err());
    let mut corrupt = bytes_b.clone();
    corrupt[0] ^= 1;
    assert!(matches_asset(&corrupt, &b).is_err());
    assert!(installer(&b).install(&corrupt).is_err());
    assert_eq!(fs::read_to_string(&executable).unwrap(), "build 1");
    assert!(installer(&b).install(&bytes_c).is_err());
    installer(&b).install(&bytes_b).unwrap();
    assert_eq!(fs::read_to_string(&executable).unwrap(), "build 2");
    let mut store = LibraryStore::open(profile.path(), owner.clone()).unwrap();
    let receipt = store
        .append(&owner, "document", "offline-edit", &[3, 4])
        .unwrap();
    drop(store);
    installer(&a).install(&bytes_a).unwrap();
    assert_eq!(fs::read_to_string(&executable).unwrap(), "build 1");
    let mut store = LibraryStore::open(profile.path(), owner.clone()).unwrap();
    assert_eq!(
        store
            .append(&owner, "document", "offline-edit", &[3, 4])
            .unwrap(),
        receipt
    );
    assert_eq!(
        store.load(&owner, "document").unwrap().updates,
        vec![vec![1, 2], vec![3, 4]]
    );
    drop(store);
    installer(&b).install(&bytes_b).unwrap();
    installer(&c).install(&bytes_c).unwrap();
    assert_eq!(fs::read_to_string(&executable).unwrap(), "build 3");
    let mut wrong_version = a;
    wrong_version.build.version = b.build.version;
    assert!(installer(&wrong_version).install(&bytes_a).is_err());
    assert_eq!(fs::read_to_string(executable).unwrap(), "build 3");
    let mut store = LibraryStore::open(profile.path(), owner.clone()).unwrap();
    assert_eq!(store.load(&owner, "document").unwrap().sequence, "2");
}

fn serve_once(response: Vec<u8>) -> (String, std::thread::JoinHandle<()>) {
    use std::io::Read;
    use std::net::TcpListener;
    crate::tls_provider::install();
    let socket = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}/fixture", socket.local_addr().unwrap());
    let server = std::thread::spawn(move || {
        let (mut stream, _) = socket.accept().unwrap();
        let mut request = [0; 2048];
        assert!(stream.read(&mut request).unwrap() > 0);
        stream.write_all(&response).unwrap();
    });
    (url, server)
}

#[tokio::test]
async fn explicit_no_offer_is_not_an_outage_that_allows_a_stale_github_fallback() {
    let (url, server) =
        serve_once(b"HTTP/1.1 204 No Content\r\nConnection: close\r\n\r\n".to_vec());
    let client = reqwest::Client::builder().no_proxy().build().unwrap();
    let response = fetch(&client, url).await;
    server.join().unwrap();
    assert!(
        response.unwrap().is_none(),
        "an intentional withdrawal must suppress the offer"
    );
}
