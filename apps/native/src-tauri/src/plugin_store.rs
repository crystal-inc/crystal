use atomic_write_file::AtomicWriteFile;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet};
use std::fmt;
use std::fs;
use std::io::{Cursor, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use tauri::State;

const CATALOG_VERSION: u32 = 1;
const MAX_PACKAGE_BYTES: usize = 32 * 1024 * 1024;
const CATALOG_FILE: &str = "catalog.json";
const ARTIFACTS_DIRECTORY: &str = "artifacts";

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

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(tag = "kind", rename_all = "kebab-case", deny_unknown_fields)]
pub(crate) enum Provenance {
    LocalFile {
        #[serde(rename = "fileName")]
        file_name: String,
    },
    HttpsDownload {
        #[serde(rename = "sourceUrl")]
        source_url: String,
    },
}

#[derive(Clone, Debug, Deserialize, Serialize)]
struct Trust {
    status: TrustStatus,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
enum TrustStatus {
    Unverified,
}

impl Trust {
    fn unverified() -> Self {
        Self {
            status: TrustStatus::Unverified,
        }
    }
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub(crate) struct Snapshot {
    pub(crate) catalog_version: u32,
    pub(crate) plugin_id: String,
    pub(crate) version: String,
    pub(crate) digest: String,
    pub(crate) package_bytes: Vec<u8>,
    pub(crate) provenance: Provenance,
    trust: Trust,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Eq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub(crate) struct GrantState {
    pub(crate) plugin_id: String,
    pub(crate) artifact_digest: String,
    pub(crate) permissions: Vec<String>,
    pub(crate) network_origins: Vec<String>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Installation {
    pub(crate) artifact: Snapshot,
    pub(crate) grants: GrantState,
}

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
) -> Result<InstalledManifest, PluginStoreError> {
    let mut archive = zip::ZipArchive::new(Cursor::new(package))
        .map_err(|_| PluginStoreError::InvalidSnapshot)?;
    let mut entry = archive
        .by_name("manifest.json")
        .map_err(|_| PluginStoreError::InvalidSnapshot)?;
    if entry.size() > 256 * 1024 {
        return Err(PluginStoreError::InvalidSnapshot);
    }
    let mut bytes = Vec::with_capacity(entry.size() as usize);
    entry
        .read_to_end(&mut bytes)
        .map_err(|_| PluginStoreError::InvalidSnapshot)?;
    serde_json::from_slice(&bytes).map_err(|_| PluginStoreError::InvalidSnapshot)
}

impl Snapshot {
    #[cfg(test)]
    pub(crate) fn new(
        plugin_id: String,
        version: String,
        package_bytes: Vec<u8>,
        provenance: Provenance,
    ) -> Self {
        let digest = sha256_hex(&package_bytes);
        Self {
            catalog_version: CATALOG_VERSION,
            plugin_id,
            version,
            digest,
            package_bytes,
            provenance,
            trust: Trust::unverified(),
        }
    }
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct CatalogEntry {
    version: String,
    digest: String,
    provenance: Provenance,
    trust: Trust,
    grants: GrantState,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Catalog {
    #[serde(rename = "catalogVersion")]
    catalog_version: u32,
    active: BTreeMap<String, CatalogEntry>,
}

impl Catalog {
    fn empty() -> Self {
        Self {
            catalog_version: CATALOG_VERSION,
            active: BTreeMap::new(),
        }
    }
}

pub(crate) struct PluginStore {
    root: PathBuf,
    catalog: Catalog,
}

pub(crate) struct PluginStoreState {
    inner: Arc<Mutex<PluginStore>>,
}

impl PluginStoreState {
    pub(crate) fn new(store: PluginStore) -> Self {
        Self {
            inner: Arc::new(Mutex::new(store)),
        }
    }

    pub(crate) async fn read_active(
        &self,
        plugin_id: String,
    ) -> Result<Option<Installation>, PluginStoreCommandError> {
        let store = Arc::clone(&self.inner);
        tauri::async_runtime::spawn_blocking(move || {
            let store = store
                .lock()
                .map_err(|_| PluginStoreCommandError::StorageFailure)?;
            store
                .read_active(&plugin_id)
                .map_err(PluginStoreCommandError::from)
        })
        .await
        .map_err(|_| PluginStoreCommandError::StorageFailure)?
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

async fn with_store<T: Send + 'static>(
    state: State<'_, PluginStoreState>,
    operation: impl FnOnce(&mut PluginStore) -> Result<T, PluginStoreError> + Send + 'static,
) -> Result<T, PluginStoreCommandError> {
    let store = Arc::clone(&state.inner);
    tauri::async_runtime::spawn_blocking(move || {
        let mut store = store
            .lock()
            .map_err(|_| PluginStoreCommandError::StorageFailure)?;
        operation(&mut store).map_err(PluginStoreCommandError::from)
    })
    .await
    .map_err(|_| PluginStoreCommandError::StorageFailure)?
}

#[tauri::command]
pub(crate) async fn plugin_store_list(
    state: State<'_, PluginStoreState>,
) -> Result<Vec<Installation>, PluginStoreCommandError> {
    with_store(state, |store| store.list_active()).await
}

#[tauri::command]
pub(crate) async fn plugin_store_read(
    plugin_id: String,
    state: State<'_, PluginStoreState>,
) -> Result<Option<Installation>, PluginStoreCommandError> {
    with_store(state, move |store| store.read_active(&plugin_id)).await
}

#[tauri::command]
pub(crate) async fn plugin_store_activate(
    installation: Installation,
    expected_active_digest: Option<String>,
    state: State<'_, PluginStoreState>,
) -> Result<(), PluginStoreCommandError> {
    with_store(state, move |store| {
        store.activate(&installation, expected_active_digest.as_deref())
    })
    .await
}

#[tauri::command]
pub(crate) async fn plugin_store_update_grants(
    grants: GrantState,
    expected_active_digest: String,
    state: State<'_, PluginStoreState>,
) -> Result<(), PluginStoreCommandError> {
    with_store(state, move |store| {
        store.update_grants(&grants, &expected_active_digest)
    })
    .await
}

#[tauri::command]
pub(crate) async fn plugin_store_remove(
    plugin_id: String,
    expected_active_digest: String,
    state: State<'_, PluginStoreState>,
) -> Result<(), PluginStoreCommandError> {
    with_store(state, move |store| {
        store.remove(&plugin_id, &expected_active_digest)
    })
    .await
}

impl PluginStore {
    pub(crate) fn open_or_create(root: impl AsRef<Path>) -> Result<Self, PluginStoreError> {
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
            return Err(PluginStoreError::CatalogVersionMissing);
        }
        let bytes = fs::read(&catalog_path)?;
        let value: serde_json::Value =
            serde_json::from_slice(&bytes).map_err(|_| PluginStoreError::InvalidCatalog)?;
        let Some(version) = value.get("catalogVersion") else {
            return Err(PluginStoreError::CatalogVersionMissing);
        };
        let Some(version) = version.as_u64() else {
            return Err(PluginStoreError::InvalidCatalog);
        };
        if version != u64::from(CATALOG_VERSION) {
            return Err(PluginStoreError::UnsupportedCatalogVersion(version));
        }
        let catalog: Catalog =
            serde_json::from_value(value).map_err(|_| PluginStoreError::InvalidCatalog)?;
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
    ) -> Result<Option<Installation>, PluginStoreError> {
        let Some(entry) = self.catalog.active.get(plugin_id) else {
            return Ok(None);
        };
        let bytes =
            read_artifact_bytes(&self.artifact_path(&entry.digest), plugin_id, &entry.digest)?;
        if sha256_hex(&bytes) != entry.digest {
            return Err(PluginStoreError::ArtifactCorrupt {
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

    pub(crate) fn list_active(&self) -> Result<Vec<Installation>, PluginStoreError> {
        self.catalog
            .active
            .keys()
            .map(|plugin_id| {
                self.read_active(plugin_id)?
                    .ok_or_else(|| PluginStoreError::ArtifactCorrupt {
                        plugin_id: plugin_id.clone(),
                        digest: String::new(),
                    })
            })
            .collect()
    }

    pub(crate) fn activate(
        &mut self,
        installation: &Installation,
        expected_active_digest: Option<&str>,
    ) -> Result<(), PluginStoreError> {
        let snapshot = &installation.artifact;
        if snapshot.package_bytes.len() > MAX_PACKAGE_BYTES {
            return Err(PluginStoreError::PackageTooLarge);
        }
        if snapshot.catalog_version != CATALOG_VERSION
            || !matches!(snapshot.trust.status, TrustStatus::Unverified)
            || !valid_plugin_id(&snapshot.plugin_id)
            || snapshot.version.is_empty()
            || snapshot.version.len() > 128
            || !valid_provenance(&snapshot.provenance)
        {
            return Err(PluginStoreError::InvalidSnapshot);
        }
        if !is_digest(&snapshot.digest) || sha256_hex(&snapshot.package_bytes) != snapshot.digest {
            return Err(PluginStoreError::DigestMismatch);
        }
        validate_grants(&installation.grants, &snapshot.plugin_id, &snapshot.digest)?;
        validate_installation_authority(installation)?;
        let current_digest = self
            .catalog
            .active
            .get(&snapshot.plugin_id)
            .map(|entry| entry.digest.as_str());
        if current_digest != expected_active_digest {
            return Err(PluginStoreError::ConcurrentModification);
        }

        let artifact_path = self.artifact_path(&snapshot.digest);
        if artifact_path.exists() {
            if sha256_hex(&read_artifact_bytes(
                &artifact_path,
                &snapshot.plugin_id,
                &snapshot.digest,
            )?) != snapshot.digest
            {
                return Err(PluginStoreError::ArtifactCorrupt {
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
    ) -> Result<(), PluginStoreError> {
        let entry = self
            .catalog
            .active
            .get(&grants.plugin_id)
            .ok_or(PluginStoreError::ConcurrentModification)?;
        if entry.digest != expected_active_digest {
            return Err(PluginStoreError::ConcurrentModification);
        }
        validate_grants(grants, &grants.plugin_id, expected_active_digest)?;
        let active = self
            .read_active(&grants.plugin_id)?
            .ok_or(PluginStoreError::ConcurrentModification)?;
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
    ) -> Result<(), PluginStoreError> {
        let current = self
            .catalog
            .active
            .get(plugin_id)
            .map(|entry| entry.digest.as_str());
        if current != Some(expected_active_digest) {
            return Err(PluginStoreError::ConcurrentModification);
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
            .join(format!("{digest}.glaze-plugin"))
    }

    fn garbage_collect(&self) -> Result<(), PluginStoreError> {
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
            let digest = name.strip_suffix(".glaze-plugin");
            if digest.is_none_or(|digest| !referenced.contains(digest)) {
                fs::remove_file(entry.path())?;
            }
        }
        Ok(())
    }
}

fn sha256_hex(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    digest.iter().map(|byte| format!("{byte:02x}")).collect()
}

fn is_digest(value: &str) -> bool {
    value.len() == 64
        && value
            .bytes()
            .all(|byte| byte.is_ascii_hexdigit() && !byte.is_ascii_uppercase())
}

fn valid_plugin_id(value: &str) -> bool {
    if !(3..=128).contains(&value.len()) {
        return false;
    }
    let mut separators = 0;
    let mut previous_separator = true;
    for byte in value.bytes() {
        let separator = byte == b'.' || byte == b'-';
        if separator {
            separators += 1;
            if previous_separator {
                return false;
            }
        } else if !byte.is_ascii_lowercase() && !byte.is_ascii_digit() {
            return false;
        }
        previous_separator = separator;
    }
    separators > 0 && !previous_separator
}

fn validate_grants(
    grants: &GrantState,
    plugin_id: &str,
    artifact_digest: &str,
) -> Result<(), PluginStoreError> {
    let unique_permissions: BTreeSet<&str> =
        grants.permissions.iter().map(String::as_str).collect();
    let unique_origins: BTreeSet<&str> =
        grants.network_origins.iter().map(String::as_str).collect();
    if grants.plugin_id != plugin_id
        || grants.artifact_digest != artifact_digest
        || unique_permissions.len() != grants.permissions.len()
        || unique_origins.len() != grants.network_origins.len()
        || grants
            .permissions
            .iter()
            .any(|permission| !is_permission(permission))
        || (!grants.network_origins.is_empty() && !unique_permissions.contains("network"))
        || grants
            .network_origins
            .iter()
            .any(|origin| !is_valid_network_origin(origin))
    {
        return Err(PluginStoreError::InvalidGrantState);
    }
    Ok(())
}

fn validate_installation_authority(installation: &Installation) -> Result<(), PluginStoreError> {
    let manifest = read_installed_manifest(&installation.artifact.package_bytes)?;
    let granted_permissions: BTreeSet<&str> = installation
        .grants
        .permissions
        .iter()
        .map(String::as_str)
        .collect();
    let granted_origins: BTreeSet<&str> = installation
        .grants
        .network_origins
        .iter()
        .map(String::as_str)
        .collect();
    let declared_permissions: BTreeSet<&str> =
        manifest.permissions.iter().map(String::as_str).collect();
    let declared_origins: BTreeSet<&str> = manifest
        .network
        .as_ref()
        .map(|network| network.allowed_origins.iter().map(String::as_str).collect())
        .unwrap_or_default();
    if manifest.id != installation.artifact.plugin_id
        || manifest.version != installation.artifact.version
        || manifest
            .permissions
            .iter()
            .any(|permission| !is_permission(permission))
        || declared_permissions.len() != manifest.permissions.len()
        || declared_origins.len()
            != manifest
                .network
                .as_ref()
                .map_or(0, |network| network.allowed_origins.len())
        || !granted_permissions.is_subset(&declared_permissions)
        || !granted_origins.is_subset(&declared_origins)
        || declared_origins
            .iter()
            .any(|origin| !is_valid_network_origin(origin))
    {
        return Err(PluginStoreError::InvalidGrantState);
    }
    Ok(())
}

fn is_permission(value: &str) -> bool {
    matches!(
        value,
        "document.read"
            | "document.write"
            | "variables.read"
            | "variables.write"
            | "pluginData.private"
            | "pluginData.shared"
            | "clientStorage"
            | "ui"
            | "network"
            | "export"
            | "viewport"
            | "fonts"
            | "images"
            | "notifications"
            | "events"
    )
}

pub(crate) fn is_valid_network_origin(value: &str) -> bool {
    url::Url::parse(value).is_ok_and(|url| {
        url.scheme() == "https"
            && url.username().is_empty()
            && url.password().is_none()
            && url.path() == "/"
            && url.query().is_none()
            && url.fragment().is_none()
            && url.origin().ascii_serialization() == value
            && matches!(url.host(), Some(url::Host::Domain(host)) if !host.contains('*'))
    })
}

fn valid_provenance(provenance: &Provenance) -> bool {
    match provenance {
        Provenance::LocalFile { file_name } => {
            !file_name.trim().is_empty() && file_name.len() <= 512
        }
        Provenance::HttpsDownload { source_url } => {
            if source_url.len() > 2_048 {
                return false;
            }
            url::Url::parse(source_url).is_ok_and(|url| {
                url.scheme() == "https"
                    && url.username().is_empty()
                    && url.password().is_none()
                    && url.fragment().is_none()
            })
        }
    }
}

fn write_catalog(root: &Path, catalog: &Catalog) -> Result<(), PluginStoreError> {
    let bytes = serde_json::to_vec(catalog).map_err(|_| PluginStoreError::InvalidCatalog)?;
    write_atomic(&root.join(CATALOG_FILE), &bytes)
}

fn write_atomic(path: &Path, bytes: &[u8]) -> Result<(), PluginStoreError> {
    let mut file = AtomicWriteFile::open(path).map_err(PluginStoreError::Io)?;
    file.write_all(bytes)?;
    file.sync_all()?;
    file.commit().map_err(PluginStoreError::Io)?;
    #[cfg(unix)]
    if let Some(parent) = path.parent() {
        fs::File::open(parent)?.sync_all()?;
    }
    Ok(())
}

fn remove_if_exists(path: &Path) -> Result<(), PluginStoreError> {
    match fs::remove_file(path) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(PluginStoreError::Io(error)),
    }
}

fn read_artifact_bytes(
    path: &Path,
    plugin_id: &str,
    digest: &str,
) -> Result<Vec<u8>, PluginStoreError> {
    let corrupt = || PluginStoreError::ArtifactCorrupt {
        plugin_id: plugin_id.to_owned(),
        digest: digest.to_owned(),
    };
    let metadata = fs::symlink_metadata(path).map_err(|error| {
        if error.kind() == std::io::ErrorKind::NotFound {
            corrupt()
        } else {
            PluginStoreError::Io(error)
        }
    })?;
    if !metadata.file_type().is_file() {
        return Err(corrupt());
    }
    fs::read(path).map_err(PluginStoreError::Io)
}

#[cfg(test)]
mod tests {
    use super::{GrantState, Installation, PluginStore, PluginStoreError, Provenance, Snapshot};
    use std::fs;
    use std::io::{Cursor, Write};
    use std::path::PathBuf;
    use std::time::{SystemTime, UNIX_EPOCH};
    use zip::{write::SimpleFileOptions, ZipWriter};

    fn test_root(name: &str) -> PathBuf {
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("clock")
            .as_nanos();
        std::env::temp_dir().join(format!(
            "glaze-plugin-store-{name}-{}-{nonce}",
            std::process::id()
        ))
    }

    fn snapshot(version: &str, bytes: &[u8]) -> Installation {
        let mut archive = ZipWriter::new(Cursor::new(Vec::new()));
        archive
            .start_file("manifest.json", SimpleFileOptions::default())
            .expect("manifest entry");
        archive
            .write_all(
                serde_json::json!({
                    "manifestVersion": 1,
                    "id": "dev.glaze.example",
                    "name": "Example",
                    "version": version,
                    "dialect": "universal",
                    "main": { "path": "main.js" },
                    "permissions": ["network"],
                    "network": { "allowedOrigins": ["https://api.example.com"] }
                })
                .to_string()
                .as_bytes(),
            )
            .expect("manifest bytes");
        archive
            .start_file("main.js", SimpleFileOptions::default())
            .expect("main entry");
        archive.write_all(bytes).expect("main bytes");
        let package_bytes = archive.finish().expect("package").into_inner();
        let artifact = Snapshot::new(
            "dev.glaze.example".to_owned(),
            version.to_owned(),
            package_bytes,
            Provenance::LocalFile {
                file_name: "example.glaze-plugin".to_owned(),
            },
        );
        Installation {
            grants: GrantState {
                plugin_id: artifact.plugin_id.clone(),
                artifact_digest: artifact.digest.clone(),
                permissions: vec!["network".to_owned()],
                network_origins: vec!["https://api.example.com".to_owned()],
            },
            artifact,
        }
    }

    #[test]
    fn persists_and_atomically_replaces_content_addressed_snapshots() {
        let root = test_root("replace");
        let mut store = PluginStore::open_or_create(&root).expect("fresh store");
        let first = snapshot("1.0.0", b"first package");
        store.activate(&first, None).expect("first activation");
        let second = snapshot("2.0.0", b"second package");
        store
            .activate(&second, Some(&first.artifact.digest))
            .expect("atomic update");
        drop(store);

        let store = PluginStore::open_or_create(&root).expect("reopen");
        assert_eq!(store.list_active().expect("list").len(), 1);
        let active = store
            .read_active("dev.glaze.example")
            .expect("read")
            .expect("active");
        assert_eq!(active.artifact.version, "2.0.0");
        assert_eq!(active.artifact.package_bytes, second.artifact.package_bytes);
        assert_eq!(active.grants.network_origins, ["https://api.example.com"]);
        assert!(!root
            .join("artifacts")
            .join(format!("{}.glaze-plugin", first.artifact.digest))
            .exists());
        let mut store = store;
        store
            .remove("dev.glaze.example", &second.artifact.digest)
            .expect("remove");
        assert!(store.list_active().expect("empty list").is_empty());
        fs::remove_dir_all(root).expect("cleanup");
    }

    #[test]
    fn persists_digest_bound_revocations_without_rewriting_the_artifact() {
        let root = test_root("revoke");
        let mut store = PluginStore::open_or_create(&root).expect("fresh store");
        let installation = snapshot("1.0.0", b"package bytes");
        store.activate(&installation, None).expect("activate");
        let revoked = GrantState {
            plugin_id: installation.artifact.plugin_id.clone(),
            artifact_digest: installation.artifact.digest.clone(),
            permissions: Vec::new(),
            network_origins: Vec::new(),
        };
        store
            .update_grants(&revoked, &installation.artifact.digest)
            .expect("revoke");
        let undeclared = GrantState {
            permissions: vec!["ui".to_owned()],
            ..revoked.clone()
        };
        assert!(matches!(
            store.update_grants(&undeclared, &installation.artifact.digest),
            Err(PluginStoreError::InvalidGrantState)
        ));
        drop(store);

        let active = PluginStore::open_or_create(&root)
            .expect("reopen")
            .read_active("dev.glaze.example")
            .expect("read")
            .expect("active");
        assert_eq!(
            active.artifact.package_bytes,
            installation.artifact.package_bytes
        );
        assert_eq!(active.grants, revoked);
        fs::remove_dir_all(root).expect("cleanup");
    }

    #[test]
    fn rejects_missing_or_different_catalog_versions_without_repair() {
        let missing = test_root("missing");
        fs::create_dir_all(&missing).expect("root");
        assert!(matches!(
            PluginStore::open_or_create(&missing),
            Err(PluginStoreError::CatalogVersionMissing)
        ));
        assert!(!missing.join("catalog.json").exists());
        fs::remove_dir_all(missing).expect("cleanup");

        let different = test_root("different");
        fs::create_dir_all(&different).expect("root");
        fs::write(
            different.join("catalog.json"),
            br#"{"catalogVersion":2,"active":{}}"#,
        )
        .expect("catalog");
        assert!(matches!(
            PluginStore::open_or_create(&different),
            Err(PluginStoreError::UnsupportedCatalogVersion(2))
        ));
        assert_eq!(
            fs::read_to_string(different.join("catalog.json")).expect("unchanged"),
            r#"{"catalogVersion":2,"active":{}}"#
        );
        fs::remove_dir_all(different).expect("cleanup");
    }

    #[test]
    fn failed_candidate_and_corrupt_persisted_bytes_never_replace_the_current_snapshot() {
        let root = test_root("corrupt");
        let mut store = PluginStore::open_or_create(&root).expect("fresh");
        let first = snapshot("1.0.0", b"first package");
        store.activate(&first, None).expect("first");
        let mut invalid = snapshot("2.0.0", b"second package");
        invalid.artifact.digest = "0".repeat(64);
        assert!(matches!(
            store.activate(&invalid, Some(&first.artifact.digest)),
            Err(PluginStoreError::DigestMismatch)
        ));
        assert_eq!(
            store
                .read_active("dev.glaze.example")
                .expect("read")
                .expect("active")
                .artifact
                .version,
            "1.0.0"
        );

        fs::write(
            root.join("artifacts")
                .join(format!("{}.glaze-plugin", first.artifact.digest)),
            b"tampered",
        )
        .expect("corrupt");
        assert!(matches!(
            store.read_active("dev.glaze.example"),
            Err(PluginStoreError::ArtifactCorrupt { .. })
        ));
        fs::remove_dir_all(root).expect("cleanup");
    }

    #[test]
    fn rejects_oversized_or_invalid_snapshot_metadata_before_writing() {
        let root = test_root("limits");
        let mut store = PluginStore::open_or_create(&root).expect("fresh");
        let mut oversized = snapshot("1.0.0", b"main");
        oversized
            .artifact
            .package_bytes
            .resize(super::MAX_PACKAGE_BYTES + 1, 0);
        oversized.artifact.digest = super::sha256_hex(&oversized.artifact.package_bytes);
        oversized.grants.artifact_digest = oversized.artifact.digest.clone();
        assert!(matches!(
            store.activate(&oversized, None),
            Err(PluginStoreError::PackageTooLarge)
        ));
        oversized.artifact.package_bytes.clear();
        oversized.artifact.digest = super::sha256_hex(&oversized.artifact.package_bytes);
        oversized.artifact.plugin_id = "../not-an-id".to_owned();
        assert!(matches!(
            store.activate(&oversized, None),
            Err(PluginStoreError::InvalidSnapshot)
        ));
        assert!(store.list_active().expect("empty").is_empty());
        fs::remove_dir_all(root).expect("cleanup");
    }

    #[test]
    fn arbitrary_update_restart_remove_and_failed_candidate_sequences_match_the_model() {
        for seed in 0_u64..20 {
            let root = test_root(&format!("model-{seed}"));
            let mut store = PluginStore::open_or_create(&root).expect("fresh");
            let mut expected: Option<Installation> = None;
            let mut state = seed + 1;
            let mut version = 0;
            for _ in 0..20 {
                state = state
                    .wrapping_mul(6_364_136_223_846_793_005)
                    .wrapping_add(1);
                match state % 4 {
                    0 => {
                        version += 1;
                        let next = snapshot(
                            &format!("{version}.0.0"),
                            format!("package-{version}").as_bytes(),
                        );
                        store
                            .activate(
                                &next,
                                expected
                                    .as_ref()
                                    .map(|active| active.artifact.digest.as_str()),
                            )
                            .expect("activate");
                        expected = Some(next);
                    }
                    1 => {
                        drop(store);
                        store = PluginStore::open_or_create(&root).expect("restart");
                    }
                    2 => {
                        if let Some(active) = expected.take() {
                            store
                                .remove("dev.glaze.example", &active.artifact.digest)
                                .expect("remove");
                        }
                    }
                    _ => {
                        let mut invalid = snapshot("999.0.0", b"invalid candidate");
                        invalid.artifact.digest = "0".repeat(64);
                        assert!(matches!(
                            store.activate(
                                &invalid,
                                expected
                                    .as_ref()
                                    .map(|active| active.artifact.digest.as_str())
                            ),
                            Err(PluginStoreError::DigestMismatch)
                        ));
                    }
                }
                let actual = store.read_active("dev.glaze.example").expect("read model");
                assert_eq!(
                    actual.as_ref().map(|item| (
                        &item.artifact.version,
                        &item.artifact.digest,
                        &item.grants
                    )),
                    expected.as_ref().map(|item| (
                        &item.artifact.version,
                        &item.artifact.digest,
                        &item.grants
                    ))
                );
            }
            fs::remove_dir_all(root).expect("cleanup");
        }
    }

    #[cfg(unix)]
    #[test]
    fn refuses_to_follow_a_symlink_at_an_artifact_path() {
        use std::os::unix::fs::symlink;

        let root = test_root("symlink");
        let outside = test_root("outside");
        let mut store = PluginStore::open_or_create(&root).expect("fresh");
        let active = snapshot("1.0.0", b"package bytes");
        store.activate(&active, None).expect("activate");
        fs::write(&outside, &active.artifact.package_bytes).expect("outside file");
        let artifact_path = root
            .join("artifacts")
            .join(format!("{}.glaze-plugin", active.artifact.digest));
        fs::remove_file(&artifact_path).expect("remove artifact");
        symlink(&outside, &artifact_path).expect("replace with symlink");

        assert!(matches!(
            store.read_active("dev.glaze.example"),
            Err(PluginStoreError::ArtifactCorrupt { .. })
        ));
        assert_eq!(
            fs::read(&outside).expect("outside unchanged"),
            active.artifact.package_bytes
        );
        fs::remove_dir_all(root).expect("cleanup root");
        fs::remove_file(outside).expect("cleanup outside");
    }
}
