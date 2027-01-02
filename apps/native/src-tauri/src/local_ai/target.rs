//! Translate the Rust build target into the names used by Node and the helper.
//! An architecture alone never qualifies an artifact for a different operating system.
use std::env::consts::{ARCH, OS};
use std::path::PathBuf;

pub fn architecture() -> &'static str {
    ARCH
}

#[cfg(target_os = "macos")]
pub(super) use crate::node_helper::node_architecture;

/// Both schema-1 catalogs contain only Developer ID signed Mac payloads.
#[cfg(target_os = "macos")]
pub(super) fn matches_mac_catalog(architecture: &str) -> bool {
    OS == "macos" && ARCH == architecture && node_architecture(architecture).is_some()
}

/// Keep the shipped Mac layout. Elsewhere isolate even npm trees by target, since they may
/// contain native dependencies and a roaming profile can be shared across architectures.
pub(super) fn store_roots(data: PathBuf, cache: PathBuf, store: &str) -> (PathBuf, PathBuf) {
    let mut root = PathBuf::from(crate::build_identity::DOWNLOAD_NAMESPACE);
    if OS != "macos" {
        root.push(format!("{OS}-{ARCH}"));
    }
    root.push(store);
    (data.join(&root), cache.join(root))
}

pub(crate) fn valid_hash(hash: &str) -> bool {
    hash.len() == 64 && hash.bytes().all(|byte| byte.is_ascii_hexdigit())
}
