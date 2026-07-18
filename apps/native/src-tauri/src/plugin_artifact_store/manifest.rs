use serde::Deserialize;
use std::io::{Cursor, Read};

use super::error::PluginArtifactStoreError;

#[derive(Deserialize)]
pub(crate) struct InstalledManifestNetwork {
    #[serde(rename = "allowedOrigins")]
    pub(crate) allowed_origins: Vec<String>,
}

#[derive(Deserialize)]
pub(crate) struct InstalledManifest {
    pub(crate) id: String,
    pub(crate) version: String,
    pub(crate) permissions: Vec<String>,
    pub(crate) network: Option<InstalledManifestNetwork>,
}

pub(crate) fn read_installed_manifest(
    package: &[u8],
) -> Result<InstalledManifest, PluginArtifactStoreError> {
    let mut archive = zip::ZipArchive::new(Cursor::new(package))
        .map_err(|_| PluginArtifactStoreError::InvalidSnapshot)?;
    let mut entry = archive
        .by_name("manifest.json")
        .map_err(|_| PluginArtifactStoreError::InvalidSnapshot)?;
    if entry.size() > 256 * 1024 {
        return Err(PluginArtifactStoreError::InvalidSnapshot);
    }
    let mut bytes = Vec::with_capacity(entry.size() as usize);
    entry
        .read_to_end(&mut bytes)
        .map_err(|_| PluginArtifactStoreError::InvalidSnapshot)?;
    serde_json::from_slice(&bytes).map_err(|_| PluginArtifactStoreError::InvalidSnapshot)
}
