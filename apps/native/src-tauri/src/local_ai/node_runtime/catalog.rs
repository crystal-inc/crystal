//! The pinned Node runtime the helper processes run on.
//!
//! Crystal publishes the runtime itself (`apps/native/scripts/build/nodeRuntime.ts`): the official
//! Node release re-signed with Crystal's Developer ID and only the JIT entitlements, plus npm. It
//! is the binary the app bundle used to ship, moved out of the bundle and fetched on first launch.
use serde::Deserialize;

/// Release downloads of Crystal's public release repository; nothing else is fetched.
const DOWNLOAD_PREFIX: &str = "/crystal-inc/crystal-releases/releases/download/";

#[derive(Clone, Debug, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct Artifact {
    pub architecture: String,
    pub url: String,
    pub download_sha256: String,
    pub download_bytes: u64,
    /// Digest of the unpacked tree (see `install::tree_digest`).
    pub tree_sha256: String,
    pub installed_bytes: u64,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct Runtime {
    pub version: String,
    /// The Developer ID team every installed `bin/node` must be signed by.
    pub team: String,
    pub artifact: Artifact,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Source {
    schema: u32,
    version: String,
    team: String,
    artifacts: Vec<Artifact>,
}

pub fn architecture() -> &'static str {
    if cfg!(target_arch = "aarch64") {
        "aarch64"
    } else {
        "x86_64"
    }
}

/// The runtime compiled into this app for the running architecture.
pub fn current() -> Runtime {
    let source: Source =
        serde_json::from_str(include_str!("catalog.json")).expect("compiled node runtime catalog");
    assert_eq!(source.schema, 1);
    let artifact = source
        .artifacts
        .into_iter()
        .find(|artifact| artifact.architecture == architecture())
        .expect("compiled node runtime artifact");
    Runtime {
        version: source.version,
        team: source.team,
        artifact,
    }
}

/// The major version of the Node this app installs: what an npm agent's dependencies were
/// installed for.
pub fn major() -> u32 {
    current()
        .version
        .split('.')
        .next()
        .and_then(|major| major.parse().ok())
        .expect("compiled node runtime version")
}

impl Runtime {
    pub fn identity(&self) -> String {
        format!(
            "node-{}-{}-{}",
            self.version, self.artifact.architecture, self.artifact.tree_sha256
        )
    }
    pub fn source(&self) -> crate::local_ai::downloads::Source<'_> {
        crate::local_ai::downloads::Source {
            url: &self.artifact.url,
            version: &self.version,
            architecture: &self.artifact.architecture,
            sha256: &self.artifact.download_sha256,
            bytes: self.artifact.download_bytes,
            installation_budget: self.artifact.installed_bytes,
        }
    }
    pub fn validate(&self) -> Result<(), String> {
        let component = |s: &str| {
            !s.is_empty()
                && s.len() <= 64
                && !s.starts_with('.')
                && s.bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
        };
        let hash = |s: &str| s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit());
        let url =
            url::Url::parse(&self.artifact.url).map_err(|_| "NODE_RUNTIME_INVALID_CATALOG")?;
        let limit = 1024 * 1024 * 1024;
        if !component(&self.version)
            || !component(&self.team)
            || !["aarch64", "x86_64"].contains(&self.artifact.architecture.as_str())
            || !hash(&self.artifact.download_sha256)
            || !hash(&self.artifact.tree_sha256)
            || self.artifact.download_bytes == 0
            || self.artifact.download_bytes > limit
            || self.artifact.installed_bytes == 0
            || self.artifact.installed_bytes > limit
            || url.scheme() != "https"
            || url.host_str() != Some("github.com")
            || !url.path().starts_with(DOWNLOAD_PREFIX)
            || !url.username().is_empty()
            || url.password().is_some()
            || url.port().is_some()
            || url.query().is_some()
            || url.fragment().is_some()
        {
            return Err("NODE_RUNTIME_INVALID_CATALOG".into());
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_compiled_runtime_is_a_valid_crystal_release_for_both_architectures() {
        let source: Source = serde_json::from_str(include_str!("catalog.json")).unwrap();
        assert_eq!(source.schema, 1);
        let mut architectures: Vec<_> = source
            .artifacts
            .iter()
            .map(|artifact| artifact.architecture.as_str())
            .collect();
        architectures.sort();
        assert_eq!(architectures, ["aarch64", "x86_64"]);
        for artifact in source.artifacts {
            Runtime {
                version: source.version.clone(),
                team: source.team.clone(),
                artifact,
            }
            .validate()
            .unwrap();
        }
        // The helper journal needs `node:sqlite` without a flag (Node 22.13+).
        let version = semver::Version::parse(&source.version).unwrap();
        assert!(version >= semver::Version::new(22, 13, 0));
    }

    #[test]
    fn rejects_a_download_outside_crystal_releases() {
        let mut runtime = current();
        runtime.artifact.url = "https://nodejs.org/dist/v24.22.3/node.tar.gz".into();
        assert!(runtime.validate().is_err());
        runtime.artifact.url =
            "http://github.com/crystal-inc/crystal-releases/releases/download/x/node.tar.gz".into();
        assert!(runtime.validate().is_err());
    }
}
