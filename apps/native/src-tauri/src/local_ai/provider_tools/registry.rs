//! Fixed native provider policies; registration is compiled into the app.
use super::{
    catalog::{Artifact, Provider},
    providers::{claude, codex},
    releases::MetadataSource,
};
use futures_util::future::BoxFuture;

type ResolveRelease = for<'a> fn(
    &'a Artifact,
    &'a mut dyn MetadataSource,
) -> BoxFuture<'a, Result<Option<Artifact>, String>>;

const CODEX_MINIMUM_VERSION: &str = "0.161.0";
const CLAUDE_MINIMUM_VERSION: &str = "2.1.299";

pub(super) struct Policy {
    pub provider: Provider,
    pub minimum_version: &'static str,
    pub id: &'static str,
    pub binary_environment: &'static str,
    pub team: &'static str,
    pub version_output: fn(&str) -> String,
    pub official_url: fn(&url::Url) -> bool,
    pub allows_missing_executable_metadata: fn(&Artifact) -> bool,
    pub resolve_release: ResolveRelease,
}

pub(super) static PROVIDERS: &[Policy] = &[
    Policy {
        provider: Provider::Codex,
        minimum_version: CODEX_MINIMUM_VERSION,
        id: Provider::Codex.id(),
        binary_environment: Provider::Codex.binary_environment(),
        team: codex::policy::TEAM,
        version_output: codex::policy::version_output,
        official_url: codex::policy::official_url,
        allows_missing_executable_metadata: codex::policy::allows_missing_executable_metadata,
        resolve_release: codex::releases::latest_from,
    },
    Policy {
        provider: Provider::Claude,
        minimum_version: CLAUDE_MINIMUM_VERSION,
        id: Provider::Claude.id(),
        binary_environment: Provider::Claude.binary_environment(),
        team: claude::policy::TEAM,
        version_output: claude::policy::version_output,
        official_url: claude::policy::official_url,
        allows_missing_executable_metadata: claude::policy::allows_missing_executable_metadata,
        resolve_release: claude::releases::latest_from,
    },
];

pub(super) fn policy(provider: Provider) -> &'static Policy {
    PROVIDERS
        .iter()
        .find(|entry| entry.provider == provider)
        .expect("compiled provider policy")
}
