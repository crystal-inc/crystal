use atomic_write_file::AtomicWriteFile;
use std::fs;
use std::io::Write;
use std::path::Path;

use super::error::PluginArtifactStoreError;
use super::types::Catalog;
use super::CATALOG_FILE;

pub(crate) fn write_catalog(
    root: &Path,
    catalog: &Catalog,
) -> Result<(), PluginArtifactStoreError> {
    let bytes =
        serde_json::to_vec(catalog).map_err(|_| PluginArtifactStoreError::InvalidCatalog)?;
    write_atomic(&root.join(CATALOG_FILE), &bytes)
}

pub(crate) fn write_atomic(path: &Path, bytes: &[u8]) -> Result<(), PluginArtifactStoreError> {
    let mut file = AtomicWriteFile::open(path).map_err(PluginArtifactStoreError::Io)?;
    file.write_all(bytes)?;
    file.sync_all()?;
    file.commit().map_err(PluginArtifactStoreError::Io)?;
    #[cfg(unix)]
    if let Some(parent) = path.parent() {
        fs::File::open(parent)?.sync_all()?;
    }
    Ok(())
}

pub(crate) fn remove_if_exists(path: &Path) -> Result<(), PluginArtifactStoreError> {
    match fs::remove_file(path) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(PluginArtifactStoreError::Io(error)),
    }
}

pub(crate) fn read_artifact_bytes(
    path: &Path,
    plugin_id: &str,
    digest: &str,
) -> Result<Vec<u8>, PluginArtifactStoreError> {
    let corrupt = || PluginArtifactStoreError::ArtifactCorrupt {
        plugin_id: plugin_id.to_owned(),
        digest: digest.to_owned(),
    };
    let metadata = fs::symlink_metadata(path).map_err(|error| {
        if error.kind() == std::io::ErrorKind::NotFound {
            corrupt()
        } else {
            PluginArtifactStoreError::Io(error)
        }
    })?;
    if !metadata.file_type().is_file() {
        return Err(corrupt());
    }
    fs::read(path).map_err(PluginArtifactStoreError::Io)
}
