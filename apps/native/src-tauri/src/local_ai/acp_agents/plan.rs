//! An install plan the helper relays from the ACP registry. Every value is untrusted:
//! the identifiers are validated newtypes that can only be built by `parse`.
#[cfg(target_os = "macos")]
use crate::local_ai::provider_tools::releases::MetadataSource;
use crate::local_ai::target::valid_hash;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;
use std::path::{Component, Path, PathBuf};

const INVALID: &str = "LOCAL_AI_AGENT_PLAN_INVALID";
const MAX_PATH: usize = 4096;
const MAX_ARCHIVE: usize = 2048;
const MAX_CMD: usize = 1024;
const MAX_PACKAGE: usize = 214;
#[cfg(target_os = "macos")]
const MAX_RELEASE_JSON: usize = 1024 * 1024;
const MAX_REGISTRY_LAUNCH: usize = 8 * 1024;

fn invalid<T>() -> Result<T, String> {
    Err(INVALID.into())
}

/// `acp:` plus a registry id `[a-z][a-z0-9-]{0,63}`.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub struct AgentId(String);
impl AgentId {
    pub(in crate::local_ai) fn new(value: &str) -> Result<Self, String> {
        let id = value.strip_prefix("acp:").ok_or(INVALID)?;
        let mut bytes = id.bytes();
        let ok = id.len() <= 64
            && bytes.next().is_some_and(|b| b.is_ascii_lowercase())
            && bytes.all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-');
        if ok {
            Ok(Self(value.into()))
        } else {
            invalid()
        }
    }
    pub fn as_str(&self) -> &str {
        &self.0
    }
    /// The registry id, which names the agent's store folder.
    pub fn registry_id(&self) -> &str {
        &self.0["acp:".len()..]
    }
}

/// A folder name: `[A-Za-z0-9._+-]{1,64}`, no leading `.`, no `..`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Version(String);
impl Version {
    pub(super) fn new(value: &str) -> Result<Self, String> {
        let ok = (1..=64).contains(&value.len())
            && !value.starts_with('.')
            && !value.contains("..")
            && value
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"._+-".contains(&b));
        if ok {
            Ok(Self(value.into()))
        } else {
            invalid()
        }
    }
    pub fn as_str(&self) -> &str {
        &self.0
    }
}

/// An npm package name: optional lowercase `@scope/`, characters `[a-z0-9-._~]`, no
/// leading `-`, `.` or `_`, at most 214 characters.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PackageName(String);
impl PackageName {
    pub(super) fn new(value: &str) -> Result<Self, String> {
        fn part(part: &str) -> bool {
            let mut bytes = part.bytes();
            bytes
                .next()
                .is_some_and(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'~')
                && bytes
                    .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b"-._~".contains(&b))
        }
        let ok = value.len() <= MAX_PACKAGE
            && match value.strip_prefix('@') {
                Some(scoped) => scoped
                    .split_once('/')
                    .is_some_and(|(scope, name)| part(scope) && part(name)),
                None => part(value),
            };
        if ok {
            Ok(Self(value.into()))
        } else {
            invalid()
        }
    }
    #[cfg(target_os = "macos")]
    pub fn as_str(&self) -> &str {
        &self.0
    }
}

/// The agent's executable inside the extracted tree: at most 1024 bytes, no trailing `/`,
/// and after an optional leading `./` every component is a normal name. Stored normalized.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RelativeCmd(PathBuf);
impl RelativeCmd {
    pub(super) fn new(value: &str) -> Result<Self, String> {
        let trimmed = value.strip_prefix("./").unwrap_or(value);
        let path = Path::new(trimmed);
        let ok = !trimmed.is_empty()
            && !trimmed.ends_with('/')
            && value.len() <= MAX_CMD
            && !value.contains('\0')
            && path.components().all(|c| matches!(c, Component::Normal(_)));
        if ok {
            // Components are collected, so `a/./b` and `a//b` are stored as `a/b`.
            Ok(Self(path.components().collect()))
        } else {
            invalid()
        }
    }
    pub fn as_path(&self) -> &Path {
        &self.0
    }
}

/// Arguments and environment supplied by the registry for one distribution version.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RegistryLaunch {
    args: Vec<String>,
    env: BTreeMap<String, String>,
}

impl RegistryLaunch {
    pub(super) fn validate(self) -> Result<Self, String> {
        if self.args.iter().any(|arg| arg.contains('\0'))
            || self.env.iter().any(|(key, value)| {
                key.is_empty() || key.contains(['=', '\0']) || value.contains('\0')
            })
            || serde_json::to_vec(&self).map_err(|_| INVALID)?.len() > MAX_REGISTRY_LAUNCH
        {
            return invalid();
        }
        Ok(self)
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Plan {
    User {
        agent: AgentId,
        path: PathBuf,
        version: Option<String>,
    },
    Binary {
        agent: AgentId,
        version: Version,
        archive: url::Url,
        sha256: Option<String>,
        cmd: RelativeCmd,
        registry_launch: Option<RegistryLaunch>,
    },
    Npm {
        agent: AgentId,
        version: Version,
        package: PackageName,
        registry_launch: Option<RegistryLaunch>,
    },
}

fn text<'a>(object: &'a serde_json::Map<String, Value>, key: &str) -> Result<&'a str, String> {
    object
        .get(key)
        .and_then(Value::as_str)
        .ok_or(INVALID.into())
}
fn optional<'a>(
    object: &'a serde_json::Map<String, Value>,
    key: &str,
) -> Result<Option<&'a str>, String> {
    match object.get(key) {
        None => Ok(None),
        Some(Value::String(value)) => Ok(Some(value)),
        Some(_) => invalid(),
    }
}
fn only_keys(object: &serde_json::Map<String, Value>, allowed: &[&str]) -> Result<(), String> {
    if object.keys().all(|key| allowed.contains(&key.as_str())) {
        Ok(())
    } else {
        invalid()
    }
}

fn archive_url(value: &str) -> Result<url::Url, String> {
    let url = url::Url::parse(value).map_err(|_| INVALID)?;
    let ok = value.len() <= MAX_ARCHIVE
        && url.scheme() == "https"
        && url.host_str().is_some()
        && url.username().is_empty()
        && url.password().is_none()
        && url.port().is_none_or(|port| port == 443);
    if ok {
        Ok(url)
    } else {
        invalid()
    }
}

/// Validate the helper's `AgentInstallPlan` JSON. Unknown keys are refused.
pub fn parse(value: &Value) -> Result<Plan, String> {
    let object = value.as_object().ok_or(INVALID)?;
    let agent = AgentId::new(text(object, "agentId")?)?;
    let registry_launch = || {
        object
            .get("registryLaunch")
            .map(|launch| {
                RegistryLaunch::deserialize(launch)
                    .map_err(|_| INVALID)?
                    .validate()
            })
            .transpose()
    };
    match text(object, "source")? {
        "user" => {
            only_keys(object, &["source", "agentId", "path", "version"])?;
            let path = text(object, "path")?;
            if !path.starts_with('/') || path.len() > MAX_PATH || path.contains('\0') {
                return invalid();
            }
            let version = optional(object, "version")?
                .map(|v| Version::new(v).map(|v| v.0))
                .transpose()?;
            Ok(Plan::User {
                agent,
                path: PathBuf::from(path),
                version,
            })
        }
        "binary" => {
            only_keys(
                object,
                &[
                    "source",
                    "agentId",
                    "version",
                    "archive",
                    "sha256",
                    "cmd",
                    "registryLaunch",
                ],
            )?;
            let sha256 = optional(object, "sha256")?
                .map(|hash| {
                    // The helper strips a `sha256:` prefix and lowercases; only a lowercase digest is accepted here.
                    if valid_hash(hash) && !hash.bytes().any(|b| b.is_ascii_uppercase()) {
                        Ok(hash.to_owned())
                    } else {
                        invalid()
                    }
                })
                .transpose()?;
            Ok(Plan::Binary {
                agent,
                version: Version::new(text(object, "version")?)?,
                archive: archive_url(text(object, "archive")?)?,
                sha256,
                cmd: RelativeCmd::new(text(object, "cmd")?)?,
                registry_launch: registry_launch()?,
            })
        }
        "npm" => {
            only_keys(
                object,
                &["source", "agentId", "version", "package", "registryLaunch"],
            )?;
            Ok(Plan::Npm {
                agent,
                version: Version::new(text(object, "version")?)?,
                package: PackageName::new(text(object, "package")?)?,
                registry_launch: registry_launch()?,
            })
        }
        _ => invalid(),
    }
}

/// What an install is checked against.
#[derive(Debug, Clone, PartialEq, Eq)]
#[cfg(target_os = "macos")]
pub enum Expected {
    Digest(String),
    Unverified,
}

/// `https://github.com/<owner>/<repo>/releases/download/<tag>/<asset>` as the release API
/// URL for its tag and the asset name.
#[cfg(target_os = "macos")]
fn github_release(archive: &url::Url) -> Option<(String, String)> {
    if archive.host_str() != Some("github.com") {
        return None;
    }
    let segments: Vec<&str> = archive.path_segments()?.collect();
    let [owner, repo, "releases", "download", tag, asset] = segments[..] else {
        return None;
    };
    if [owner, repo, tag, asset].iter().any(|s| s.is_empty()) {
        return None;
    }
    Some((
        format!("https://api.github.com/repos/{owner}/{repo}/releases/tags/{tag}"),
        percent_encoding::percent_decode_str(asset)
            .decode_utf8()
            .ok()?
            .into_owned(),
    ))
}

/// The digest to verify an archive against (lenient: any failure is `Unverified`).
/// A passed `sha256` comes from a `parse`-validated plan (lowercase 64-hex); `parse` is
/// the boundary that refuses anything else.
#[cfg(target_os = "macos")]
pub async fn expected_digest(
    archive: &url::Url,
    sha256: Option<&str>,
    source: &mut dyn MetadataSource,
) -> Expected {
    if let Some(hash) = sha256 {
        debug_assert!(valid_hash(hash) && !hash.bytes().any(|b| b.is_ascii_uppercase()));
        return Expected::Digest(hash.to_ascii_lowercase());
    }
    let Some((api, asset)) = github_release(archive) else {
        return Expected::Unverified;
    };
    let Ok(bytes) = source.read(api, MAX_RELEASE_JSON).await else {
        return Expected::Unverified;
    };
    let digest = serde_json::from_slice::<Value>(&bytes)
        .ok()
        .and_then(|release| {
            release["assets"]
                .as_array()?
                .iter()
                .find(|entry| entry["name"] == asset.as_str())?["digest"]
                .as_str()?
                .strip_prefix("sha256:")
                .filter(|hash| valid_hash(hash))
                .map(str::to_ascii_lowercase)
        });
    digest.map_or(Expected::Unverified, Expected::Digest)
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use super::*;
    use futures_util::future::BoxFuture;
    use serde_json::json;

    const HEX: &str = "03d66745e3bb69ec727d66023696f3820bc0a00a8a5ba725eb6706d0c67cbe69";

    fn binary(patch: Value) -> Value {
        let mut plan = json!({"source":"binary","agentId":"acp:gemini","version":"1.2.3",
            "archive":"https://github.com/o/r/releases/download/v1/agent.tar.gz","cmd":"./bin/agent"});
        for (key, value) in patch.as_object().unwrap() {
            plan[key] = value.clone();
        }
        plan
    }

    #[test]
    fn accepts_each_source_and_refuses_unsafe_values() {
        assert!(matches!(
            parse(
                &json!({"source":"user","agentId":"acp:gemini","path":"/usr/local/bin/gemini","version":"0.4.0"})
            ),
            Ok(Plan::User { .. })
        ));
        assert!(matches!(
            parse(&binary(
                json!({"sha256":HEX,"archive":"https://downloads.cursor.com:443/a?channel=x"})
            )),
            Ok(Plan::Binary { .. })
        ));
        assert!(matches!(
            parse(
                &json!({"source":"npm","agentId":"acp:muse-code","version":"2.0.0-rc.1","package":"@scope/pkg.name"})
            ),
            Ok(Plan::Npm { .. })
        ));
        let ok_cmd = |cmd: String| parse(&binary(json!({ "cmd": cmd })));
        match ok_cmd("a/./b".into()) {
            Ok(Plan::Binary { cmd, .. }) => assert_eq!(cmd.as_path(), Path::new("a/b")),
            other => panic!("{other:?}"),
        }
        match ok_cmd("a//b".into()) {
            Ok(Plan::Binary { cmd, .. }) => assert_eq!(cmd.as_path(), Path::new("a/b")),
            other => panic!("{other:?}"),
        }
        assert!(ok_cmd("a".repeat(1024)).is_ok());
        assert!(parse(&binary(json!({"version":"a".repeat(64)}))).is_ok());
        assert!(parse(&binary(json!({"sha256":HEX}))).is_ok());
        assert!(parse(
            &json!({"source":"npm","agentId":"acp:a","version":"1","package":"@google/gemini-cli"})
        )
        .is_ok());
        assert!(parse(
            &json!({"source":"user","agentId":"acp:a","path":"/a".to_string() + &"b".repeat(4094)})
        )
        .is_ok());

        let user = |patch: Value| {
            let mut plan = json!({"source":"user","agentId":"acp:a","path":"/bin/a"});
            for (key, value) in patch.as_object().unwrap() {
                plan[key] = value.clone();
            }
            plan
        };
        let npm = |patch: Value| {
            let mut plan = json!({"source":"npm","agentId":"acp:a","version":"1","package":"pkg"});
            for (key, value) in patch.as_object().unwrap() {
                plan[key] = value.clone();
            }
            plan
        };
        let bad = [
            binary(json!({"registryLaunch":{"args":["a\u{0}b"],"env":{}}})),
            binary(json!({"registryLaunch":{"args":[],"env":{"BAD=KEY":"value"}}})),
            binary(json!({"archive":"http://example.com/a.tgz"})),
            binary(json!({"archive":"https://user:pw@example.com/a.tgz"})),
            binary(json!({"archive":"https://example.com:8443/a.tgz"})),
            binary(json!({"archive":format!("https://example.com/{}", "a".repeat(2048))})),
            binary(json!({"cmd":"../x"})),
            binary(json!({"cmd":"/abs"})),
            binary(json!({"cmd":"a/../b"})),
            binary(json!({"cmd":""})),
            binary(json!({"cmd":"a".repeat(1025)})),
            binary(json!({"cmd":"bin/a\u{0}"})),
            binary(json!({"cmd":".//x"})),
            binary(json!({"cmd":"./"})),
            binary(json!({"cmd":"bin/"})),
            binary(json!({"version":".."})),
            binary(json!({"version":".hidden"})),
            binary(json!({"version":"a..b"})),
            binary(json!({"version":"a".repeat(65)})),
            binary(json!({"version":"a/b"})),
            binary(json!({"version":""})),
            binary(json!({"sha256":"abc"})),
            binary(json!({"sha256":HEX.to_uppercase()})),
            binary(json!({"agentId":"gemini"})),
            binary(json!({"agentId":"acp:Gemini"})),
            binary(json!({"extra":true})),
            npm(json!({"extra":true})),
            npm(json!({"package":"Bad-Package"})),
            npm(json!({"package":"_leading"})),
            npm(json!({"package":"a".repeat(215)})),
            npm(json!({"package":"@scope"})),
            npm(json!({"package":"@a/b/c"})),
            npm(json!({"package":"@Scope/x"})),
            user(json!({"extra":true})),
            user(json!({"path":"relative/gemini"})),
            user(json!({"path":"/bin/a\u{0}"})),
            user(json!({"path":format!("/{}", "a".repeat(4096))})),
            user(json!({"version":"a..b"})),
            user(json!({"version":5})),
            json!({"source":"other","agentId":"acp:a"}),
            json!([]),
            json!("plan"),
        ];
        for plan in bad {
            assert_eq!(
                parse(&plan).unwrap_err(),
                "LOCAL_AI_AGENT_PLAN_INVALID",
                "{plan}"
            );
        }
    }

    struct Fake {
        reads: Vec<(String, usize)>,
        reply: Result<Vec<u8>, String>,
    }
    impl MetadataSource for Fake {
        fn read(&mut self, url: String, limit: usize) -> BoxFuture<'_, Result<Vec<u8>, String>> {
            self.reads.push((url, limit));
            let reply = self.reply.clone();
            Box::pin(std::future::ready(reply))
        }
    }

    fn release(name: &str, digest: Value) -> Vec<u8> {
        serde_json::to_vec(&json!({"assets":[
            {"name":"other.tar.gz","digest":format!("sha256:{}", "0".repeat(64))},
            {"name":name,"digest":digest}]}))
        .unwrap()
    }

    #[tokio::test]
    async fn verifies_with_the_registry_digest_then_githubs_then_installs_unverified() {
        let url = |value: &str| url::Url::parse(value).unwrap();
        let github = url("https://github.com/o/r/releases/download/v1.0/agent-aarch64.tar.gz");
        let upper = Value::from(format!("sha256:{}", HEX.to_uppercase()));
        let mut fake = Fake {
            reads: vec![],
            reply: Ok(release("agent-aarch64.tar.gz", upper)),
        };

        let registry = expected_digest(&github, Some(HEX), &mut fake).await;
        assert_eq!(registry, Expected::Digest(HEX.into()));
        assert!(fake.reads.is_empty());

        assert_eq!(
            expected_digest(&github, None, &mut fake).await,
            Expected::Digest(HEX.into())
        );
        assert_eq!(
            fake.reads,
            [(
                "https://api.github.com/repos/o/r/releases/tags/v1.0".to_owned(),
                1024 * 1024
            )]
        );

        // Percent-encoded tag stays encoded in the API URL; the asset is matched decoded.
        fake.reads.clear();
        fake.reply = Ok(release(
            "agent mac.tar.gz",
            Value::from(format!("sha256:{HEX}")),
        ));
        let encoded =
            url("https://github.com/o/r/releases/download/v1.0%2Bbuild/agent%20mac.tar.gz");
        assert_eq!(
            expected_digest(&encoded, None, &mut fake).await,
            Expected::Digest(HEX.into())
        );
        assert_eq!(
            fake.reads[0].0,
            "https://api.github.com/repos/o/r/releases/tags/v1.0%2Bbuild"
        );

        // Archives that are not exactly a GitHub release download are never looked up.
        for not_github in [
            "https://github.com.evil.com/o/r/releases/download/v1/a.tgz",
            "https://gist.github.com/o/r/releases/download/v1/a.tgz",
            "https://github.com/o/r/releases/download/v1/a/b.tgz",
            "https://github.com/o/r/releases/download/a.tgz",
            "https://github.com/o/r/releases/latest/download/v1/a.tgz",
            "https://github.com/o/r/releases/download//a.tgz",
            "https://github.com/o/r/releases/download/v1/",
            "https://github.com//r/releases/download/v1/a.tgz",
            "https://downloads.cursor.com/lab/1/agent?channel=stable",
            "https://github.com/o/r/releases/download/v1/%FF.tgz",
        ] {
            fake.reads.clear();
            assert_eq!(
                expected_digest(&url(not_github), None, &mut fake).await,
                Expected::Unverified,
                "{not_github}"
            );
            assert!(fake.reads.is_empty(), "{not_github}");
        }

        let missing = url("https://github.com/o/r/releases/download/v1.0/gone.tar.gz");
        assert_eq!(
            expected_digest(&missing, None, &mut fake).await,
            Expected::Unverified
        );

        // A release whose digest is not a lowercase-able sha256 installs unverified.
        let asset = url("https://github.com/o/r/releases/download/v1.0/a.tgz");
        for digest in [
            Value::from(format!("sha1:{}", "a".repeat(40))),
            Value::from(format!("sha256:{}", "a".repeat(63))),
            Value::from(HEX),
            Value::Null,
        ] {
            fake.reply = Ok(release("a.tgz", digest.clone()));
            assert_eq!(
                expected_digest(&asset, None, &mut fake).await,
                Expected::Unverified,
                "{digest}"
            );
        }

        fake.reply = Ok(b"not json".to_vec());
        assert_eq!(
            expected_digest(&asset, None, &mut fake).await,
            Expected::Unverified
        );
        fake.reply = Err("PROVIDER_RELEASE_LOOKUP_FAILED".into());
        assert_eq!(
            expected_digest(&github, None, &mut fake).await,
            Expected::Unverified
        );
    }
}
