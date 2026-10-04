//! Qualified from official rust-v0.160.0 release assets. Hashes bind both the
//! archive and extracted executable; sizes are measured, not estimates.
#[derive(Clone)]
pub struct Artifact {
    pub version: String,
    pub architecture: String,
    pub url: String,
    pub archive_sha256: String,
    pub download_bytes: u64,
    pub executable_name: String,
    pub executable_sha256: String,
    pub installed_bytes: u64,
}

pub fn codex() -> Artifact {
    let (architecture, download_bytes, installed_bytes, archive_sha256, executable_sha256) =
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
        version: "0.160.0".into(),
        architecture: architecture.into(),
        url: format!(
            "https://github.com/openai/codex/releases/download/rust-v0.160.0/{name}.tar.gz"
        ),
        archive_sha256: archive_sha256.into(),
        download_bytes,
        executable_name: name,
        executable_sha256: executable_sha256.into(),
        installed_bytes,
    }
}
