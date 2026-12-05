//! Official provider artifacts and the bundled baseline for offline startup.
use super::registry;
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, Deserialize, Serialize, Eq, Hash, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Provider {
    Codex,
    Claude,
}

impl Provider {
    pub fn id(self) -> &'static str {
        registry::policy(self).id
    }
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize, Eq, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum Format {
    TarGz,
    CodexPackage,
    Executable,
}
#[derive(Clone, Debug, Deserialize, Serialize, Eq, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct Artifact {
    pub provider: Provider,
    pub format: Format,
    pub version: String,
    pub architecture: String,
    pub url: String,
    pub download_sha256: String,
    pub download_bytes: u64,
    pub executable_name: String,
    pub executable_sha256: Option<String>,
    pub installed_bytes: Option<u64>,
}

pub fn architecture() -> &'static str {
    if cfg!(target_arch = "aarch64") {
        "aarch64"
    } else {
        "x86_64"
    }
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Source {
    schema: u32,
    artifacts: Vec<Artifact>,
}
pub(super) fn current(provider: Provider) -> Artifact {
    let source: Source =
        serde_json::from_str(include_str!("catalog.json")).expect("compiled catalog");
    assert_eq!(source.schema, 1);
    source
        .artifacts
        .into_iter()
        .find(|a| a.provider == provider && a.architecture == architecture())
        .expect("compiled native artifact")
}
impl Artifact {
    pub fn identity(&self) -> String {
        format!(
            "{}-{}-{}-{}-{}",
            self.provider.id(),
            self.version,
            self.architecture,
            self.download_sha256,
            self.executable_sha256.as_deref().unwrap_or("vendor-signed")
        )
    }
    pub fn same_slot(&self, other: &Self) -> bool {
        self.provider == other.provider
            && self.version == other.version
            && self.architecture == other.architecture
    }
    /// One immutable payload can have additional unpacked metadata in a later
    /// bundled catalog. Conflicting known metadata still describes a collision.
    pub fn compatible_payload(&self, other: &Self) -> bool {
        self.same_slot(other)
            && self.format == other.format
            && self.url == other.url
            && self.download_sha256 == other.download_sha256
            && self.download_bytes == other.download_bytes
            && self.executable_name == other.executable_name
            && self
                .executable_sha256
                .as_ref()
                .zip(other.executable_sha256.as_ref())
                .is_none_or(|(left, right)| left == right)
            && self
                .installed_bytes
                .zip(other.installed_bytes)
                .is_none_or(|(left, right)| left == right)
    }
    pub fn validate_descriptor(&self) -> Result<(), String> {
        let component = |s: &str| {
            !s.is_empty()
                && s.len() <= 128
                && !s.starts_with('.')
                && s.bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
        };
        let hash = |s: &str| s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit());
        let url = url::Url::parse(&self.url).map_err(|_| "PROVIDER_INVALID_CATALOG")?;
        let policy = registry::policy(self.provider);
        if !component(&self.version)
            || !component(&self.executable_name)
            || (self.format == Format::CodexPackage
                && (self.provider != Provider::Codex || self.executable_name != "codex"))
            || !["aarch64", "x86_64"].contains(&self.architecture.as_str())
            || !hash(&self.download_sha256)
            || self
                .executable_sha256
                .as_deref()
                .is_some_and(|digest| !hash(digest))
            || self.download_bytes == 0
            || self.installed_bytes == Some(0)
            || self.download_bytes > 2 * 1024 * 1024 * 1024
            || self
                .installed_bytes
                .is_some_and(|bytes| bytes > 2 * 1024 * 1024 * 1024)
            || self.executable_sha256.is_some() != self.installed_bytes.is_some()
            || (self.installed_bytes.is_none()
                && !(policy.allows_missing_executable_metadata)(self))
            || url.scheme() != "https"
            || !(policy.official_url)(&url)
            || !url.username().is_empty()
            || url.password().is_some()
            || url.port().is_some()
            || url.query().is_some()
            || url.fragment().is_some()
        {
            return Err("PROVIDER_INVALID_CATALOG".into());
        }
        Ok(())
    }

    /// Codex publishes the compressed digest, but not unpacked size/digest.
    /// Reserve a bounded expansion budget; the original vendor signature is
    /// still mandatory before this executable can run.
    pub fn installation_budget(&self) -> u64 {
        if self.format != Format::CodexPackage {
            if let Some(bytes) = self.installed_bytes {
                return bytes;
            }
        }
        self.download_bytes
            .saturating_mul(4)
            .saturating_add(if self.format == Format::CodexPackage {
                1024 * 1024
            } else {
                0
            })
            .min(2 * 1024 * 1024 * 1024)
    }
    /// The pinned download that installs this artifact.
    pub fn source(&self) -> crate::local_ai::downloads::Source<'_> {
        crate::local_ai::downloads::Source {
            url: &self.url,
            version: &self.version,
            architecture: &self.architecture,
            sha256: &self.download_sha256,
            bytes: self.download_bytes,
            installation_budget: self.installation_budget(),
        }
    }
    pub fn executable_relative_path(&self) -> std::path::PathBuf {
        if self.format == Format::CodexPackage {
            std::path::PathBuf::from("bin").join(&self.executable_name)
        } else {
            self.executable_name.clone().into()
        }
    }
}
