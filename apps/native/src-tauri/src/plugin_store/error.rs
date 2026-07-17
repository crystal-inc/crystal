use serde::Serialize;
use std::fmt;

#[derive(Debug)]
pub(crate) enum PluginStoreError {
    CatalogVersionMissing,
    UnsupportedCatalogVersion(u64),
    InvalidCatalog,
    ConcurrentModification,
    InvalidSnapshot,
    PackageTooLarge,
    DigestMismatch,
    InvalidGrantState,
    ArtifactCorrupt { plugin_id: String, digest: String },
    Io(std::io::Error),
}

impl From<std::io::Error> for PluginStoreError {
    fn from(value: std::io::Error) -> Self {
        Self::Io(value)
    }
}

impl fmt::Display for PluginStoreError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::CatalogVersionMissing => formatter.write_str("plugin catalog version is missing"),
            Self::UnsupportedCatalogVersion(version) => {
                write!(formatter, "unsupported plugin catalog version {version}")
            }
            Self::InvalidCatalog => formatter.write_str("plugin catalog is invalid"),
            Self::ConcurrentModification => {
                formatter.write_str("plugin catalog changed concurrently")
            }
            Self::InvalidSnapshot => formatter.write_str("plugin snapshot metadata is invalid"),
            Self::PackageTooLarge => formatter.write_str("plugin package exceeds the byte ceiling"),
            Self::DigestMismatch => {
                formatter.write_str("plugin artifact digest does not match its bytes")
            }
            Self::InvalidGrantState => formatter.write_str("plugin grant state is invalid"),
            Self::ArtifactCorrupt { plugin_id, digest } => {
                write!(formatter, "plugin artifact {plugin_id}@{digest} is corrupt")
            }
            Self::Io(error) => write!(formatter, "plugin store I/O failed: {error}"),
        }
    }
}

impl std::error::Error for PluginStoreError {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        match self {
            Self::Io(error) => Some(error),
            _ => None,
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub(crate) enum PluginStoreCommandError {
    CatalogVersionMissing,
    UnsupportedCatalogVersion { found: u64 },
    InvalidCatalog,
    ConcurrentModification,
    InvalidSnapshot,
    PackageTooLarge,
    DigestMismatch,
    InvalidGrantState,
    ArtifactCorrupt { plugin_id: String, digest: String },
    StorageFailure,
}

impl From<PluginStoreError> for PluginStoreCommandError {
    fn from(value: PluginStoreError) -> Self {
        match value {
            PluginStoreError::CatalogVersionMissing => Self::CatalogVersionMissing,
            PluginStoreError::UnsupportedCatalogVersion(found) => {
                Self::UnsupportedCatalogVersion { found }
            }
            PluginStoreError::InvalidCatalog => Self::InvalidCatalog,
            PluginStoreError::ConcurrentModification => Self::ConcurrentModification,
            PluginStoreError::InvalidSnapshot => Self::InvalidSnapshot,
            PluginStoreError::PackageTooLarge => Self::PackageTooLarge,
            PluginStoreError::DigestMismatch => Self::DigestMismatch,
            PluginStoreError::InvalidGrantState => Self::InvalidGrantState,
            PluginStoreError::ArtifactCorrupt { plugin_id, digest } => {
                Self::ArtifactCorrupt { plugin_id, digest }
            }
            PluginStoreError::Io(_) => Self::StorageFailure,
        }
    }
}
