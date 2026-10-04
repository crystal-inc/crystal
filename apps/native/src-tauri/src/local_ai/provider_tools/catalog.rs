//! Compiled, qualified provider artifacts; no remote catalog selects a binary.
use serde::Deserialize;

#[derive(Clone, Copy, Debug, Deserialize, Eq, Hash, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Provider {
    Codex,
    Claude,
}

impl Provider {
    pub fn id(self) -> &'static str {
        match self {
            Self::Codex => "codex",
            Self::Claude => "claude",
        }
    }
    pub fn team(self) -> &'static str {
        match self {
            Self::Codex => "2DC432GLL2",
            Self::Claude => "Q6L2SF6YDW",
        }
    }
    pub fn version_output(self, version: &str) -> String {
        match self {
            Self::Codex => format!("codex-cli {version}"),
            Self::Claude => format!("{version} (Claude Code)"),
        }
    }
}

#[derive(Clone, Copy)]
pub enum Format {
    TarGz,
    Executable,
}
#[derive(Clone)]
pub struct Artifact {
    pub provider: Provider,
    pub format: Format,
    pub version: String,
    pub architecture: String,
    pub url: String,
    pub download_sha256: String,
    pub download_bytes: u64,
    pub executable_name: String,
    pub executable_sha256: String,
    pub installed_bytes: u64,
}

pub fn codex() -> Artifact {
    let (architecture, download_bytes, installed_bytes, download_sha256, executable_sha256) =
        if cfg!(target_arch = "aarch64") {
            (
                "aarch64",
                95_893_648,
                241_555_024,
                "07c3c7ca376a8f791115342f53138dda37e97cfa29b8125d0652d93784894b5d",
                "112fae7a5a1223e673c8a1791d32338f37df8b527ff1159bb8adac6c4dbf1b4b",
            )
        } else {
            (
                "x86_64",
                104_691_669,
                260_633_072,
                "a50c10606e4e81b8dd2f7b6bab635595aabc773c84cf2071773fbaf067825fbf",
                "5383ef71dd1bd8d2f3658c04a219e2cf165c7969aebd0cceced1bc9f0f68877f",
            )
        };
    let name = format!("codex-{architecture}-apple-darwin");
    Artifact {
        provider: Provider::Codex,
        format: Format::TarGz,
        version: "0.160.0".into(),
        architecture: architecture.into(),
        url: format!(
            "https://github.com/openai/codex/releases/download/rust-v0.160.0/{name}.tar.gz"
        ),
        download_sha256: download_sha256.into(),
        download_bytes,
        executable_name: name,
        executable_sha256: executable_sha256.into(),
        installed_bytes,
    }
}

// Anthropic's signed 2.1.289 manifest was verified against fingerprint
// 31DDDE24DDFAB679F42D7BD2BAA929FF1A7ECACE before compiling these values.
pub fn claude() -> Artifact {
    let (architecture, bytes, sha256) = if cfg!(target_arch = "aarch64") {
        (
            "aarch64",
            229_616_464,
            "03d66745e3bb69ec727d66023696f3820bc0a00a8a5ba725eb6706d0c67cbe69",
        )
    } else {
        (
            "x86_64",
            238_082_176,
            "358aa0e31666c48b2340ad9fa4003436105086ca12e1ecd4c5266d18598c2f7f",
        )
    };
    let platform = if architecture == "aarch64" {
        "darwin-arm64"
    } else {
        "darwin-x64"
    };
    Artifact {
        provider: Provider::Claude,
        format: Format::Executable,
        version: "2.1.289".into(),
        architecture: architecture.into(),
        url: format!("https://storage.googleapis.com/claude-code-dist-86c565f3-f756-42ad-8dfa-d59b1c096819/claude-code-releases/2.1.289/{platform}/claude"),
        download_sha256: sha256.into(),
        download_bytes: bytes,
        executable_name: "claude".into(),
        executable_sha256: sha256.into(),
        installed_bytes: bytes,
    }
}
