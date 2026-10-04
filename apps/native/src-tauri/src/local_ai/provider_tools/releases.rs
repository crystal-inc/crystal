//! Official release metadata selects an optional same-major startup update.
use super::catalog::{Artifact, Format, Provider};
use futures_util::StreamExt;
use semver::Version;
use serde::Deserialize;
use std::{collections::HashMap, future::Future, time::Duration};

const CODEX_LATEST: &str = "https://api.github.com/repos/openai/codex/releases/latest";
const CLAUDE_RELEASES: &str = "https://storage.googleapis.com/claude-code-dist-86c565f3-f756-42ad-8dfa-d59b1c096819/claude-code-releases";
const MAX_RELEASE_BYTES: u64 = 2 * 1024 * 1024 * 1024;
const GITHUB_METADATA_LIMIT: usize = 2 * 1024 * 1024;
const MANIFEST_LIMIT: usize = 64 * 1024;
const VERSION_LIMIT: usize = 128;

fn invalid() -> String {
    "PROVIDER_INVALID_RELEASE".into()
}
fn unavailable() -> String {
    "PROVIDER_RELEASE_LOOKUP_FAILED".into()
}

pub(super) async fn latest(current: &Artifact) -> Result<Option<Artifact>, String> {
    let _ = rustls::crypto::ring::default_provider().install_default();
    let client = reqwest::Client::builder()
        .user_agent("Crystal-provider-release-resolver")
        .https_only(true)
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(20))
        .redirect(reqwest::redirect::Policy::custom(|attempt| {
            if attempt.previous().len() >= 5 || attempt.url().scheme() != "https" {
                attempt.error("provider metadata redirect rejected")
            } else {
                attempt.follow()
            }
        }))
        .build()
        .map_err(|_| unavailable())?;
    latest_from(current, |url, limit| {
        let client = client.clone();
        async move { metadata(&client, &url, limit).await }
    })
    .await
}

async fn metadata(client: &reqwest::Client, url: &str, limit: usize) -> Result<Vec<u8>, String> {
    let response = client
        .get(url)
        .header(reqwest::header::ACCEPT_ENCODING, "identity")
        .send()
        .await
        .map_err(|_| unavailable())?;
    if response.status() != reqwest::StatusCode::OK
        || response.content_length().is_some_and(|n| n > limit as u64)
        || response
            .headers()
            .get(reqwest::header::CONTENT_ENCODING)
            .is_some_and(|value| value != "identity")
    {
        return Err(invalid());
    }
    let mut bytes = Vec::new();
    let mut stream = response.bytes_stream();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|_| unavailable())?;
        if chunk.len() > limit.saturating_sub(bytes.len()) {
            return Err(invalid());
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(bytes)
}

#[derive(Deserialize)]
struct CodexRelease {
    tag_name: String,
    draft: bool,
    prerelease: bool,
    #[serde(default)]
    assets: Vec<CodexAsset>,
}
#[derive(Deserialize)]
struct CodexAsset {
    name: String,
    size: u64,
    digest: Option<String>,
}
#[derive(Deserialize)]
struct ClaudeManifest {
    version: String,
    platforms: HashMap<String, ClaudeBinary>,
}
#[derive(Deserialize)]
struct ClaudeBinary {
    binary: String,
    checksum: String,
    size: u64,
}

pub(super) fn eligible(current: &Artifact, version: &str) -> Result<bool, String> {
    let previous = Version::parse(&current.version).map_err(|_| invalid())?;
    let candidate = Version::parse(version).map_err(|_| invalid())?;
    Ok(candidate.major == previous.major
        && candidate.pre.is_empty()
        && candidate.build.is_empty()
        && candidate > previous)
}
fn valid_hash(hash: &str) -> bool {
    hash.len() == 64 && hash.bytes().all(|byte| byte.is_ascii_hexdigit())
}
fn valid_size(size: u64) -> bool {
    size > 0 && size <= MAX_RELEASE_BYTES
}

// Inject only the external metadata boundary; fixtures exercise the same
// version, platform, integrity and descriptor decisions as startup lookup.
async fn latest_from<F, Fut>(current: &Artifact, mut read: F) -> Result<Option<Artifact>, String>
where
    F: FnMut(String, usize) -> Fut,
    Fut: Future<Output = Result<Vec<u8>, String>>,
{
    if !["aarch64", "x86_64"].contains(&current.architecture.as_str()) {
        return Err(invalid());
    }
    let artifact = match current.provider {
        Provider::Codex => {
            let bytes = read(CODEX_LATEST.into(), GITHUB_METADATA_LIMIT).await?;
            let release: CodexRelease = serde_json::from_slice(&bytes).map_err(|_| invalid())?;
            if release.draft || release.prerelease {
                return Ok(None);
            }
            let version = release
                .tag_name
                .strip_prefix("rust-v")
                .ok_or_else(invalid)?;
            if !eligible(current, version)? {
                return Ok(None);
            }
            let executable = format!("codex-{}-apple-darwin", current.architecture);
            let filename = format!("{executable}.tar.gz");
            let mut assets = release.assets.iter().filter(|asset| asset.name == filename);
            let asset = assets.next().ok_or_else(invalid)?;
            if assets.next().is_some() || !valid_size(asset.size) {
                return Err(invalid());
            }
            let hash = asset
                .digest
                .as_deref()
                .and_then(|digest| digest.strip_prefix("sha256:"))
                .filter(|hash| valid_hash(hash))
                .ok_or_else(invalid)?;
            Artifact {
                provider: Provider::Codex,
                format: Format::TarGz,
                version: version.to_owned(),
                architecture: current.architecture.clone(),
                url: format!(
                    "https://github.com/openai/codex/releases/download/{}/{filename}",
                    release.tag_name
                ),
                download_sha256: hash.to_ascii_lowercase(),
                download_bytes: asset.size,
                executable_name: executable,
                executable_sha256: None,
                installed_bytes: None,
            }
        }
        Provider::Claude => {
            let bytes = read(format!("{CLAUDE_RELEASES}/latest"), VERSION_LIMIT).await?;
            let version = std::str::from_utf8(&bytes).map_err(|_| invalid())?.trim();
            if !eligible(current, version)? {
                return Ok(None);
            }
            let bytes = read(
                format!("{CLAUDE_RELEASES}/{version}/manifest.json"),
                MANIFEST_LIMIT,
            )
            .await?;
            let manifest: ClaudeManifest = serde_json::from_slice(&bytes).map_err(|_| invalid())?;
            if manifest.version != version {
                return Err(invalid());
            }
            let platform = if current.architecture == "aarch64" {
                "darwin-arm64"
            } else {
                "darwin-x64"
            };
            let binary = manifest.platforms.get(platform).ok_or_else(invalid)?;
            if binary.binary != "claude"
                || !valid_hash(&binary.checksum)
                || !valid_size(binary.size)
            {
                return Err(invalid());
            }
            let hash = binary.checksum.to_ascii_lowercase();
            Artifact {
                provider: Provider::Claude,
                format: Format::Executable,
                version: version.to_owned(),
                architecture: current.architecture.clone(),
                url: format!("{CLAUDE_RELEASES}/{version}/{platform}/claude"),
                download_sha256: hash.clone(),
                download_bytes: binary.size,
                executable_name: "claude".into(),
                executable_sha256: Some(hash),
                installed_bytes: Some(binary.size),
            }
        }
    };
    artifact.validate_descriptor()?;
    Ok(Some(artifact))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{json, Value};
    use std::{cell::RefCell, collections::VecDeque};

    const HASH: &str = "03d66745e3bb69ec727d66023696f3820bc0a00a8a5ba725eb6706d0c67cbe69";

    fn resolve(
        current: &Artifact,
        responses: Vec<(&str, Vec<u8>)>,
    ) -> Result<Option<Artifact>, String> {
        let responses = RefCell::new(VecDeque::from(responses));
        let result = tauri::async_runtime::block_on(latest_from(current, |url, limit| {
            let (expected_url, bytes) = responses
                .borrow_mut()
                .pop_front()
                .expect("unexpected request");
            assert_eq!(url, expected_url);
            assert!(bytes.len() <= limit);
            std::future::ready(Ok(bytes))
        }));
        assert!(
            responses.borrow().is_empty(),
            "expected metadata was not read"
        );
        result
    }
    fn codex(version: &str) -> Value {
        json!({"tag_name":format!("rust-v{version}"),"draft":false,"prerelease":false,"unused":"accepted", "assets":[
            {"name":"codex-aarch64-apple-darwin.tar.gz","size":95893648,"digest":format!("sha256:{HASH}"),"browser_download_url":"https://untrusted.invalid/ignore-me"},
            {"name":"codex-x86_64-apple-darwin.tar.gz","size":104691669,"digest":format!("sha256:{HASH}")}
        ]})
    }
    fn codex_response(current: &Artifact, value: Value) -> Result<Option<Artifact>, String> {
        resolve(
            current,
            vec![(CODEX_LATEST, serde_json::to_vec(&value).unwrap())],
        )
    }
    fn claude_manifest(version: &str) -> Value {
        json!({"version":version,"extra":"accepted","platforms":{
            "darwin-arm64":{"binary":"claude","checksum":HASH,"size":229616464,"unused":true},
            "darwin-x64":{"binary":"claude","checksum":HASH,"size":238082176}
        }})
    }
    fn claude_response(current: &Artifact, manifest: Value) -> Result<Option<Artifact>, String> {
        resolve(
            current,
            vec![
                (&format!("{CLAUDE_RELEASES}/latest"), b"2.1.290\n".to_vec()),
                (
                    &format!("{CLAUDE_RELEASES}/2.1.290/manifest.json"),
                    serde_json::to_vec(&manifest).unwrap(),
                ),
            ],
        )
    }

    #[test]
    fn codex_same_major_minor_and_patch_updates_use_exact_official_native_archive() {
        let mut current = super::super::catalog::codex();
        current.version = "0.160.0".into();
        current.architecture = "aarch64".into();
        let next = codex_response(&current, codex("0.161.0")).unwrap().unwrap();
        assert_eq!(next.version, "0.161.0");
        assert_eq!(next.architecture, "aarch64");
        assert_eq!(next.url, "https://github.com/openai/codex/releases/download/rust-v0.161.0/codex-aarch64-apple-darwin.tar.gz");
        assert_eq!(next.executable_name, "codex-aarch64-apple-darwin");
        assert_eq!(next.download_sha256, HASH);
        assert_eq!(next.download_bytes, 95893648);
        assert_eq!(next.executable_sha256, None);
        assert_eq!(next.installed_bytes, None);
        current.architecture = "x86_64".into();
        let next = codex_response(&current, codex("0.160.1")).unwrap().unwrap();
        assert_eq!(next.url, "https://github.com/openai/codex/releases/download/rust-v0.160.1/codex-x86_64-apple-darwin.tar.gz");
        assert_eq!(next.download_bytes, 104691669);
    }

    #[test]
    fn codex_skips_replayed_lower_major_and_prerelease_versions() {
        let mut current = super::super::catalog::codex();
        current.version = "0.160.0".into();
        for version in [
            "0.160.0",
            "0.159.9",
            "1.0.0",
            "0.161.0-rc.1",
            "0.160.0+build",
        ] {
            assert_eq!(codex_response(&current, codex(version)).unwrap(), None);
        }
        for flag in ["draft", "prerelease"] {
            let mut release = codex("0.161.0");
            release[flag] = json!(true);
            assert_eq!(codex_response(&current, release).unwrap(), None);
        }
    }

    #[test]
    fn codex_requires_unique_exact_asset_and_bounded_sha256_metadata() {
        let mut current = super::super::catalog::codex();
        current.version = "0.160.0".into();
        current.architecture = "aarch64".into();
        for invalid_digest in [Value::Null, json!("sha512:abc"), json!("sha256:abc")] {
            let mut release = codex("0.161.0");
            release["assets"][0]["digest"] = invalid_digest;
            assert!(codex_response(&current, release).is_err());
        }
        for size in [0, MAX_RELEASE_BYTES + 1] {
            let mut release = codex("0.161.0");
            release["assets"][0]["size"] = json!(size);
            assert!(codex_response(&current, release).is_err());
        }
        let mut release = codex("0.161.0");
        release["assets"][0]["name"] = json!("codex-aarch64-apple-darwin.tar.gz.evil");
        assert!(codex_response(&current, release).is_err());
        let mut release = codex("0.161.0");
        let duplicate = release["assets"][0].clone();
        release["assets"].as_array_mut().unwrap().push(duplicate);
        assert!(codex_response(&current, release).is_err());
        assert!(codex_response(
            &current,
            json!({"tag_name":"rust-v0.161.0","draft":false,"prerelease":false})
        )
        .is_err());
    }

    #[test]
    fn claude_latest_uses_current_architecture_and_manifest_integrity() {
        let mut current = super::super::catalog::claude();
        current.version = "2.1.289".into();
        for (arch, url, size) in [
            ("aarch64", "https://storage.googleapis.com/claude-code-dist-86c565f3-f756-42ad-8dfa-d59b1c096819/claude-code-releases/2.1.290/darwin-arm64/claude", 229616464),
            ("x86_64", "https://storage.googleapis.com/claude-code-dist-86c565f3-f756-42ad-8dfa-d59b1c096819/claude-code-releases/2.1.290/darwin-x64/claude", 238082176),
        ] {
            current.architecture = arch.into();
            let next = claude_response(&current, claude_manifest("2.1.290")).unwrap().unwrap();
            assert_eq!(next.url, url);
            assert_eq!(next.version, "2.1.290");
            assert_eq!(next.executable_name, "claude");
            assert_eq!(next.download_sha256, HASH);
            assert_eq!(next.executable_sha256.as_deref(), Some(HASH));
            assert_eq!(next.installed_bytes, Some(size));
            assert_eq!(next.download_bytes, size);
        }
    }

    #[test]
    fn claude_skips_manifest_for_replayed_lower_major_or_prerelease_latest() {
        let mut current = super::super::catalog::claude();
        current.version = "2.1.289".into();
        for version in ["2.1.289", "2.1.288", "3.0.0", "2.1.290-rc.1"] {
            assert_eq!(
                resolve(
                    &current,
                    vec![(
                        &format!("{CLAUDE_RELEASES}/latest"),
                        version.as_bytes().to_vec()
                    )]
                )
                .unwrap(),
                None
            );
        }
    }

    #[test]
    fn claude_rejects_mismatched_version_binary_platform_and_integrity() {
        let mut current = super::super::catalog::claude();
        current.version = "2.1.289".into();
        current.architecture = "aarch64".into();
        assert!(claude_response(&current, claude_manifest("2.1.289")).is_err());
        let mut manifest = claude_manifest("2.1.290");
        manifest["platforms"]
            .as_object_mut()
            .unwrap()
            .remove("darwin-arm64");
        assert!(claude_response(&current, manifest).is_err());
        for (field, bad) in [
            ("binary", json!("../claude")),
            ("checksum", json!("abc")),
            ("size", json!(0)),
            ("size", json!(MAX_RELEASE_BYTES + 1)),
        ] {
            let mut manifest = claude_manifest("2.1.290");
            manifest["platforms"]["darwin-arm64"][field] = bad;
            assert!(claude_response(&current, manifest).is_err());
        }
        let mut manifest = claude_manifest("2.1.290");
        manifest["platforms"]["darwin-arm64"]
            .as_object_mut()
            .unwrap()
            .remove("checksum");
        assert!(claude_response(&current, manifest).is_err());
    }

    fn fixture_server(response: &'static [u8]) -> (String, std::thread::JoinHandle<()>) {
        use std::io::{Read, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/metadata", listener.local_addr().unwrap());
        let server = std::thread::spawn(move || {
            let (mut socket, _) = listener.accept().unwrap();
            socket
                .set_read_timeout(Some(Duration::from_secs(2)))
                .unwrap();
            let mut request = [0; 4096];
            socket.read(&mut request).unwrap();
            socket.write_all(response).unwrap();
            // The timeout fixture leaves its body incomplete. Dropping the
            // timed-out request must close the socket rather than keep reading.
            let _ = socket.read(&mut request);
        });
        (url, server)
    }

    #[test]
    fn metadata_bounds_both_declared_and_streamed_response_bodies() {
        let _ = rustls::crypto::ring::default_provider().install_default();
        let client = reqwest::Client::builder()
            .no_proxy()
            .timeout(Duration::from_secs(2))
            .build()
            .unwrap();
        for response in [
            &b"HTTP/1.1 200 OK\r\nContent-Length: 1000000\r\n\r\n"[..],
            &b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n20\r\n01234567890123456789012345678901\r\n0\r\n\r\n"[..],
        ] {
            let (url, server) = fixture_server(response);
            let result = tauri::async_runtime::block_on(metadata(&client, &url, 16));
            assert_eq!(result.unwrap_err(), "PROVIDER_INVALID_RELEASE");
            server.join().unwrap();
        }
    }

    #[test]
    fn metadata_timeout_cancels_an_incomplete_response() {
        let _ = rustls::crypto::ring::default_provider().install_default();
        let client = reqwest::Client::builder()
            .no_proxy()
            .timeout(Duration::from_millis(100))
            .build()
            .unwrap();
        let (url, server) = fixture_server(b"HTTP/1.1 200 OK\r\nContent-Length: 8\r\n\r\nx");
        let result = tauri::async_runtime::block_on(metadata(&client, &url, 16));
        assert_eq!(result.unwrap_err(), "PROVIDER_RELEASE_LOOKUP_FAILED");
        server.join().unwrap();
    }

    #[test]
    #[ignore = "live official release channels; opt in explicitly"]
    fn official_release_channels_resolve_live_same_major_artifacts() {
        let mut codex = super::super::catalog::codex();
        let mut claude = super::super::catalog::claude();
        codex.version = "0.0.0".into();
        claude.version = "2.0.0".into();
        let (codex_result, claude_result) = tauri::async_runtime::block_on(
            futures_util::future::join(latest(&codex), latest(&claude)),
        );
        for (current, result) in [(codex, codex_result), (claude, claude_result)] {
            let artifact = result
                .unwrap_or_else(|error| {
                    panic!("{} official channel failed: {error}", current.provider.id())
                })
                .unwrap_or_else(|| {
                    panic!(
                        "{} official channel has no eligible same-major release",
                        current.provider.id()
                    )
                });
            artifact.validate_descriptor().unwrap();
            assert_eq!(artifact.provider, current.provider);
            assert_eq!(artifact.architecture, current.architecture);
            let previous = Version::parse(&current.version).unwrap();
            let resolved = Version::parse(&artifact.version).unwrap();
            assert_eq!(resolved.major, previous.major);
            assert!(resolved > previous);
            assert!(resolved.pre.is_empty());
            assert!(resolved.build.is_empty());
            println!(
                "{} version={} architecture={} download_sha256={} download_bytes={} executable_sha256={:?} installed_bytes={:?}",
                artifact.provider.id(), artifact.version, artifact.architecture,
                artifact.download_sha256, artifact.download_bytes,
                artifact.executable_sha256, artifact.installed_bytes,
            );
        }
    }

    #[test]
    fn metadata_failure_and_unsafe_version_do_not_produce_an_update() {
        let current = super::super::catalog::claude();
        let failed = tauri::async_runtime::block_on(latest_from(&current, |_, _| {
            std::future::ready(Err("PROVIDER_RELEASE_LOOKUP_FAILED".into()))
        }));
        assert_eq!(failed.unwrap_err(), "PROVIDER_RELEASE_LOOKUP_FAILED");
        for version in ["../../escape", "", "2.1", "2.1.290/path"] {
            assert!(resolve(
                &current,
                vec![(
                    &format!("{CLAUDE_RELEASES}/latest"),
                    version.as_bytes().to_vec()
                )]
            )
            .is_err());
        }
    }
}
