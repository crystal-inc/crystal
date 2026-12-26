use std::collections::BTreeSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

#[cfg(target_vendor = "apple")]
use super::error::PluginArtifactStoreCommandError;
use super::error::PluginArtifactStoreError;
use super::persistence::{read_artifact_bytes, remove_if_exists, write_atomic, write_catalog};
use super::types::{Catalog, CatalogEntry, GrantState, Installation, Snapshot, Trust, TrustStatus};
use super::validation::{
    is_digest, sha256_hex, valid_plugin_id, valid_provenance, validate_grants,
    validate_installation_authority,
};
use super::{ARTIFACTS_DIRECTORY, CATALOG_FILE, CATALOG_VERSION, MAX_PACKAGE_BYTES};

pub(crate) struct FileSystemPluginArtifactStore {
    root: PathBuf,
    catalog: Catalog,
}

pub(crate) struct PluginArtifactStoreState {
    pub(crate) inner: Arc<Mutex<FileSystemPluginArtifactStore>>,
}

impl PluginArtifactStoreState {
    pub(crate) fn new(store: FileSystemPluginArtifactStore) -> Self {
        Self {
            inner: Arc::new(Mutex::new(store)),
        }
    }

    #[cfg(target_vendor = "apple")]
    pub(crate) async fn read_active(
        &self,
        plugin_id: String,
    ) -> Result<Option<Installation>, PluginArtifactStoreCommandError> {
        let store = Arc::clone(&self.inner);
        tauri::async_runtime::spawn_blocking(move || {
            let store = store
                .lock()
                .map_err(|_| PluginArtifactStoreCommandError::StorageFailure)?;
            store
                .read_active(&plugin_id)
                .map_err(PluginArtifactStoreCommandError::from)
        })
        .await
        .map_err(|_| PluginArtifactStoreCommandError::StorageFailure)?
    }
}

impl FileSystemPluginArtifactStore {
    pub(crate) fn open_or_create(root: impl AsRef<Path>) -> Result<Self, PluginArtifactStoreError> {
        let root = root.as_ref();
        if !root.exists() {
            fs::create_dir_all(root.join(ARTIFACTS_DIRECTORY))?;
            let catalog = Catalog::empty();
            write_catalog(root, &catalog)?;
            return Ok(Self {
                root: root.to_owned(),
                catalog,
            });
        }

        let catalog_path = root.join(CATALOG_FILE);
        if !catalog_path.exists() {
            return Err(PluginArtifactStoreError::CatalogVersionMissing);
        }
        let bytes = fs::read(&catalog_path)?;
        let value: serde_json::Value =
            serde_json::from_slice(&bytes).map_err(|_| PluginArtifactStoreError::InvalidCatalog)?;
        let Some(version) = value.get("catalogVersion") else {
            return Err(PluginArtifactStoreError::CatalogVersionMissing);
        };
        let Some(version) = version.as_u64() else {
            return Err(PluginArtifactStoreError::InvalidCatalog);
        };
        if version != u64::from(CATALOG_VERSION) {
            return Err(PluginArtifactStoreError::UnsupportedCatalogVersion(version));
        }
        let catalog: Catalog =
            serde_json::from_value(value).map_err(|_| PluginArtifactStoreError::InvalidCatalog)?;
        fs::create_dir_all(root.join(ARTIFACTS_DIRECTORY))?;
        let store = Self {
            root: root.to_owned(),
            catalog,
        };
        store.garbage_collect()?;
        Ok(store)
    }

    pub(crate) fn read_active(
        &self,
        plugin_id: &str,
    ) -> Result<Option<Installation>, PluginArtifactStoreError> {
        let Some(entry) = self.catalog.active.get(plugin_id) else {
            return Ok(None);
        };
        let bytes =
            read_artifact_bytes(&self.artifact_path(&entry.digest), plugin_id, &entry.digest)?;
        if sha256_hex(&bytes) != entry.digest {
            return Err(PluginArtifactStoreError::ArtifactCorrupt {
                plugin_id: plugin_id.to_owned(),
                digest: entry.digest.clone(),
            });
        }
        validate_grants(&entry.grants, plugin_id, &entry.digest)?;
        let installation = Installation {
            artifact: Snapshot {
                catalog_version: CATALOG_VERSION,
                plugin_id: plugin_id.to_owned(),
                version: entry.version.clone(),
                digest: entry.digest.clone(),
                package_bytes: bytes,
                provenance: entry.provenance.clone(),
                trust: Trust::unverified(),
            },
            grants: entry.grants.clone(),
        };
        validate_installation_authority(&installation)?;
        Ok(Some(installation))
    }

    pub(crate) fn list_active(&self) -> Result<Vec<Installation>, PluginArtifactStoreError> {
        self.catalog
            .active
            .keys()
            .map(|plugin_id| {
                self.read_active(plugin_id)?.ok_or_else(|| {
                    PluginArtifactStoreError::ArtifactCorrupt {
                        plugin_id: plugin_id.clone(),
                        digest: String::new(),
                    }
                })
            })
            .collect()
    }

    pub(crate) fn activate(
        &mut self,
        installation: &Installation,
        expected_active_digest: Option<&str>,
    ) -> Result<(), PluginArtifactStoreError> {
        let snapshot = &installation.artifact;
        if snapshot.package_bytes.len() > MAX_PACKAGE_BYTES {
            return Err(PluginArtifactStoreError::PackageTooLarge);
        }
        if snapshot.catalog_version != CATALOG_VERSION
            || !matches!(snapshot.trust.status, TrustStatus::Unverified)
            || !valid_plugin_id(&snapshot.plugin_id)
            || snapshot.version.is_empty()
            || snapshot.version.len() > 128
            || !valid_provenance(&snapshot.provenance)
        {
            return Err(PluginArtifactStoreError::InvalidSnapshot);
        }
        if !is_digest(&snapshot.digest) || sha256_hex(&snapshot.package_bytes) != snapshot.digest {
            return Err(PluginArtifactStoreError::DigestMismatch);
        }
        validate_grants(&installation.grants, &snapshot.plugin_id, &snapshot.digest)?;
        validate_installation_authority(installation)?;
        let current_digest = self
            .catalog
            .active
            .get(&snapshot.plugin_id)
            .map(|entry| entry.digest.as_str());
        if current_digest != expected_active_digest {
            return Err(PluginArtifactStoreError::ConcurrentModification);
        }

        let artifact_path = self.artifact_path(&snapshot.digest);
        if artifact_path.exists() {
            if sha256_hex(&read_artifact_bytes(
                &artifact_path,
                &snapshot.plugin_id,
                &snapshot.digest,
            )?) != snapshot.digest
            {
                return Err(PluginArtifactStoreError::ArtifactCorrupt {
                    plugin_id: snapshot.plugin_id.clone(),
                    digest: snapshot.digest.clone(),
                });
            }
        } else {
            write_atomic(&artifact_path, &snapshot.package_bytes)?;
        }

        let previous_digest = current_digest.map(str::to_owned);
        let mut next = self.catalog.clone();
        next.active.insert(
            snapshot.plugin_id.clone(),
            CatalogEntry {
                version: snapshot.version.clone(),
                digest: snapshot.digest.clone(),
                provenance: snapshot.provenance.clone(),
                trust: Trust::unverified(),
                grants: installation.grants.clone(),
            },
        );
        write_catalog(&self.root, &next)?;
        self.catalog = next;
        if let Some(previous) = previous_digest {
            if previous != snapshot.digest
                && !self
                    .catalog
                    .active
                    .values()
                    .any(|entry| entry.digest == previous)
            {
                remove_if_exists(&self.artifact_path(&previous))?;
            }
        }
        Ok(())
    }

    pub(crate) fn update_grants(
        &mut self,
        grants: &GrantState,
        expected_active_digest: &str,
    ) -> Result<(), PluginArtifactStoreError> {
        let entry = self
            .catalog
            .active
            .get(&grants.plugin_id)
            .ok_or(PluginArtifactStoreError::ConcurrentModification)?;
        if entry.digest != expected_active_digest {
            return Err(PluginArtifactStoreError::ConcurrentModification);
        }
        validate_grants(grants, &grants.plugin_id, expected_active_digest)?;
        let active = self
            .read_active(&grants.plugin_id)?
            .ok_or(PluginArtifactStoreError::ConcurrentModification)?;
        validate_installation_authority(&Installation {
            artifact: active.artifact,
            grants: grants.clone(),
        })?;
        let mut next = self.catalog.clone();
        next.active
            .get_mut(&grants.plugin_id)
            .expect("active entry was checked")
            .grants = grants.clone();
        write_catalog(&self.root, &next)?;
        self.catalog = next;
        Ok(())
    }

    pub(crate) fn remove(
        &mut self,
        plugin_id: &str,
        expected_active_digest: &str,
    ) -> Result<(), PluginArtifactStoreError> {
        let current = self
            .catalog
            .active
            .get(plugin_id)
            .map(|entry| entry.digest.as_str());
        if current != Some(expected_active_digest) {
            return Err(PluginArtifactStoreError::ConcurrentModification);
        }
        let mut next = self.catalog.clone();
        next.active.remove(plugin_id);
        write_catalog(&self.root, &next)?;
        self.catalog = next;
        if !self
            .catalog
            .active
            .values()
            .any(|entry| entry.digest == expected_active_digest)
        {
            remove_if_exists(&self.artifact_path(expected_active_digest))?;
        }
        Ok(())
    }

    fn artifact_path(&self, digest: &str) -> PathBuf {
        self.root
            .join(ARTIFACTS_DIRECTORY)
            .join(format!("{digest}.crystal-plugin"))
    }

    fn garbage_collect(&self) -> Result<(), PluginArtifactStoreError> {
        let referenced: BTreeSet<&str> = self
            .catalog
            .active
            .values()
            .map(|entry| entry.digest.as_str())
            .collect();
        for entry in fs::read_dir(self.root.join(ARTIFACTS_DIRECTORY))? {
            let entry = entry?;
            if !entry.file_type()?.is_file() {
                continue;
            }
            let name = entry.file_name();
            let name = name.to_string_lossy();
            let digest = name.strip_suffix(".crystal-plugin");
            if digest.is_none_or(|digest| !referenced.contains(digest)) {
                fs::remove_file(entry.path())?;
            }
        }
        Ok(())
    }
}
