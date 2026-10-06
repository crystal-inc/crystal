//! Anthropic release trust and version qualification policy.
use crate::local_ai::provider_tools::catalog::Artifact;

pub(crate) const TEAM: &str = "Q6L2SF6YDW";

pub(crate) fn version_output(version: &str) -> String {
    format!("{version} (Claude Code)")
}

pub(crate) fn official_url(url: &url::Url) -> bool {
    url.host_str() == Some("storage.googleapis.com")
        && url.path().starts_with(
            "/claude-code-dist-86c565f3-f756-42ad-8dfa-d59b1c096819/claude-code-releases/",
        )
}

pub(crate) fn allows_missing_executable_metadata(_artifact: &Artifact) -> bool {
    false
}
