//! Official Claude release parsing and artifact selection.
use crate::local_ai::provider_tools::{
    catalog::{Artifact, Format, Provider},
    releases::{eligible, invalid, valid_hash, valid_size, MetadataSource},
};
use futures_util::future::BoxFuture;
use serde::Deserialize;
use std::collections::HashMap;

pub(crate) const CLAUDE_RELEASES: &str = "https://storage.googleapis.com/claude-code-dist-86c565f3-f756-42ad-8dfa-d59b1c096819/claude-code-releases";
const MANIFEST_LIMIT: usize = 64 * 1024;
const VERSION_LIMIT: usize = 128;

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

pub(crate) fn latest_from<'a>(
    current: &'a Artifact,
    metadata: &'a mut dyn MetadataSource,
) -> BoxFuture<'a, Result<Option<Artifact>, String>> {
    Box::pin(async move {
        let bytes = metadata
            .read(format!("{CLAUDE_RELEASES}/latest"), VERSION_LIMIT)
            .await?;
        let version = std::str::from_utf8(&bytes).map_err(|_| invalid())?.trim();
        if !eligible(current, version)? {
            return Ok(None);
        }
        let bytes = metadata
            .read(
                format!("{CLAUDE_RELEASES}/{version}/manifest.json"),
                MANIFEST_LIMIT,
            )
            .await?;
        let manifest: ClaudeManifest = serde_json::from_slice(&bytes).map_err(|_| invalid())?;
        if manifest.version != version {
            return Err(invalid());
        }
        let arch = crate::local_ai::target::node_architecture(&current.architecture)
            .ok_or_else(invalid)?;
        let platform = format!("darwin-{arch}");
        let binary = manifest.platforms.get(&platform).ok_or_else(invalid)?;
        if binary.binary != "claude" || !valid_hash(&binary.checksum) || !valid_size(binary.size) {
            return Err(invalid());
        }
        let hash = binary.checksum.to_ascii_lowercase();
        let artifact = Artifact {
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
        };
        artifact.validate_descriptor()?;
        Ok(Some(artifact))
    })
}
