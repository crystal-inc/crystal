//! Disk admission, resumable transfers and cross-process coordination for
//! managed downloads. Each consumer owns its catalog and installation policy.
pub mod admission;
pub mod disk;
pub mod locks;
pub mod transfer;

use serde::Serialize;

#[derive(Clone, Debug, Serialize)]
#[serde(tag = "phase", rename_all = "camelCase")]
pub enum Progress {
    /// An install without a measurable total (npm or a length-less archive).
    #[cfg(any(target_os = "macos", test))]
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
