mod commands;
mod error;
mod manifest;
mod persistence;
mod store;
mod types;
mod validation;

#[cfg(test)]
mod tests;

pub(crate) const CATALOG_VERSION: u32 = 1;
pub(crate) const MAX_PACKAGE_BYTES: usize = 32 * 1024 * 1024;
pub(crate) const CATALOG_FILE: &str = "catalog.json";
pub(crate) const ARTIFACTS_DIRECTORY: &str = "artifacts";

// Glob re-export so the Tauri command handlers AND their generated `__cmd__*`
// helper macros are both reachable at `plugin_artifact_store::<name>` (a plain
// `use` of the fn name alone would not carry the macro), keeping `lib.rs` edit-free.
pub(crate) use commands::*;
#[cfg(target_vendor = "apple")]
pub(crate) use manifest::read_installed_manifest;
pub(crate) use store::{FileSystemPluginArtifactStore, PluginArtifactStoreState};
#[cfg(target_vendor = "apple")]
pub(crate) use validation::is_valid_network_origin;

// The remaining facade names are referenced only by the test module (via
// `super::`); production consumers reach the same `pub(crate)` types
// structurally through their defining submodules.
#[cfg(test)]
pub(crate) use error::PluginArtifactStoreError;
#[cfg(test)]
pub(crate) use types::{GrantState, Installation, Provenance, Snapshot};
#[cfg(test)]
pub(crate) use validation::sha256_hex;
