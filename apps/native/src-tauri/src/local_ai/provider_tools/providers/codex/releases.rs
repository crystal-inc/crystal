//! Official Codex release parsing and artifact selection.
use crate::local_ai::provider_tools::{
    catalog::{Artifact, Format, Provider},
    releases::{eligible, invalid, valid_hash, valid_size, MetadataSource},
};
use futures_util::future::BoxFuture;
use serde::Deserialize;

pub(crate) const CODEX_LATEST: &str = "https://api.github.com/repos/openai/codex/releases/latest";
const GITHUB_METADATA_LIMIT: usize = 2 * 1024 * 1024;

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
pub(crate) fn latest_from<'a>(
    current: &'a Artifact,
    metadata: &'a mut dyn MetadataSource,
) -> BoxFuture<'a, Result<Option<Artifact>, String>> {
    Box::pin(async move {
        let bytes = metadata
            .read(CODEX_LATEST.into(), GITHUB_METADATA_LIMIT)
            .await?;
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
        let artifact = Artifact {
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
        };
        artifact.validate_descriptor()?;
        Ok(Some(artifact))
    })
}
