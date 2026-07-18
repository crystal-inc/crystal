use sha2::{Digest, Sha256};
use std::collections::BTreeSet;

use super::error::PluginArtifactStoreError;
use super::manifest::read_installed_manifest;
use super::types::{GrantState, Installation, Provenance};

pub(crate) fn sha256_hex(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    digest.iter().map(|byte| format!("{byte:02x}")).collect()
}

pub(crate) fn is_digest(value: &str) -> bool {
    value.len() == 64
        && value
            .bytes()
            .all(|byte| byte.is_ascii_hexdigit() && !byte.is_ascii_uppercase())
}

pub(crate) fn valid_plugin_id(value: &str) -> bool {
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

pub(crate) fn validate_grants(
    grants: &GrantState,
    plugin_id: &str,
    artifact_digest: &str,
) -> Result<(), PluginArtifactStoreError> {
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
        return Err(PluginArtifactStoreError::InvalidGrantState);
    }
    Ok(())
}

pub(crate) fn validate_installation_authority(
    installation: &Installation,
) -> Result<(), PluginArtifactStoreError> {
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
        return Err(PluginArtifactStoreError::InvalidGrantState);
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

pub(crate) fn valid_provenance(provenance: &Provenance) -> bool {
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
