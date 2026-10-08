//! OpenAI release trust and version qualification policy.
use crate::local_ai::provider_tools::catalog::{Artifact, Format};

pub(crate) const TEAM: &str = "2DC432GLL2";

pub(crate) fn version_output(version: &str) -> String {
    format!("codex-cli {version}")
}

pub(crate) fn official_url(url: &url::Url) -> bool {
    url.host_str() == Some("github.com")
        && url.path().starts_with("/openai/codex/releases/download/")
}

pub(crate) fn allows_missing_executable_metadata(artifact: &Artifact) -> bool {
    matches!(artifact.format, Format::TarGz | Format::CodexPackage)
}
