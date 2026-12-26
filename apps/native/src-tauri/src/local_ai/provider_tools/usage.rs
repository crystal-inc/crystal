//! Which provider CLIs the user is already signed in to, so startup prepares only those.
//!
//! Nothing secret is read. A signal is a credential's PRESENCE where the CLI itself stores it:
//! a file's metadata, or a Keychain item's attributes (`security find-generic-password` without
//! `-w`, which never returns the password). Use alone (sessions, projects, a binary on disk) does
//! not count: it says nothing about a sign-in. A signal is a hint for what to download by default
//! and for whether a shortage is worth telling the user about; the CLI's own status stays the
//! only authority on the account. Any other provider is prepared when the user picks it.
use super::Provider;
use std::path::{Path, PathBuf};

pub(super) fn detect() -> Vec<Provider> {
    let Some(home) = crate::node_helper::home() else {
        return Vec::new();
    };
    let mut signed_in = Vec::new();
    if codex(&home) {
        signed_in.push(Provider::Codex);
    }
    if claude(&home) {
        signed_in.push(Provider::Claude);
    }
    signed_in
}

fn codex(home: &Path) -> bool {
    let root = std::env::var_os("CODEX_HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|| home.join(".codex"));
    // `codex login` writes it, for a subscription and for an API key alike.
    root.join("auth.json").is_file()
}

fn claude(home: &Path) -> bool {
    let root = std::env::var_os("CLAUDE_CONFIG_DIR")
        .map(PathBuf::from)
        .unwrap_or_else(|| home.join(".claude"));
    // On macOS Claude Code keeps its sign-in in the Keychain; elsewhere, or when the Keychain
    // is unavailable to it, in this file.
    root.join(".credentials.json").is_file()
        || (cfg!(target_os = "macos") && keychain_item("Claude Code-credentials"))
}

/// Whether a generic-password item with this service exists. Attributes only: the password is
/// never requested, so macOS asks nothing and nothing secret leaves the Keychain.
fn keychain_item(service: &str) -> bool {
    std::process::Command::new("/usr/bin/security")
        .args(["find-generic-password", "-s", service])
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status()
        .is_ok_and(|status| status.success())
}
