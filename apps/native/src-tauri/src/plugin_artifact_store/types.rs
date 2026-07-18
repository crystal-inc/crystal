use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

#[cfg(test)]
use super::validation::sha256_hex;
use super::CATALOG_VERSION;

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
pub(crate) struct Trust {
    pub(crate) status: TrustStatus,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub(crate) enum TrustStatus {
    Unverified,
}

impl Trust {
    pub(crate) fn unverified() -> Self {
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
    pub(crate) trust: Trust,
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
pub(crate) struct CatalogEntry {
    pub(crate) version: String,
    pub(crate) digest: String,
    pub(crate) provenance: Provenance,
    pub(crate) trust: Trust,
    pub(crate) grants: GrantState,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Catalog {
    #[serde(rename = "catalogVersion")]
    catalog_version: u32,
    pub(crate) active: BTreeMap<String, CatalogEntry>,
}

impl Catalog {
    pub(crate) fn empty() -> Self {
        Self {
            catalog_version: CATALOG_VERSION,
            active: BTreeMap::new(),
        }
    }
}
