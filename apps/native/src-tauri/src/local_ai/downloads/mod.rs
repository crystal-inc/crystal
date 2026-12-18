//! Verified, resumable downloads of managed executables.
//!
//! Shared by every executable the app installs on demand instead of shipping it: the provider
//! CLIs (`provider_tools`) and the helper's Node runtime (`node_runtime`). Each owner keeps its
//! own catalog, storage layout and verification policy; this module only knows how to fetch a
//! pinned archive, account for the disk it will use, coordinate with other running apps and
//! remember a completed verification, and decide the same way what a cleanup must keep.
pub mod admission;
pub mod disk;
pub mod locks;
pub mod retention;
pub mod signature;
pub mod transfer;
pub mod verified;

use serde::Serialize;

#[derive(Clone, Debug, Serialize)]
#[serde(tag = "phase", rename_all = "camelCase")]
pub enum Progress {
    /// An install without a measurable total (npm or a length-less archive).
    Installing,
    Downloading {
        #[serde(rename = "receivedBytes")]
        received_bytes: u64,
        #[serde(rename = "totalBytes")]
        total_bytes: u64,
    },
    Verifying,
    Ready,
}

/// One pinned download: the published archive and the disk its installation may use.
#[derive(Clone, Copy, Debug)]
pub struct Source<'a> {
    pub url: &'a str,
    pub version: &'a str,
    pub architecture: &'a str,
    pub sha256: &'a str,
    pub bytes: u64,
    /// Reserved together with the download, so an unpacked installation cannot run out of disk.
    pub installation_budget: u64,
}
