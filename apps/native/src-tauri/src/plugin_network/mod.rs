use std::{collections::BTreeSet, time::Duration};

use serde::{Deserialize, Serialize};
use tauri::State;

use crystal_plugin_runtime_native::host::network::{
    execute, NetworkError, NetworkPolicy, NetworkRequest, NetworkResponse,
};

use crate::plugin_artifact_store::{
    is_valid_network_origin, read_installed_manifest, PluginArtifactStoreState,
};

/// The frontend-facing broker error (serialized to the plugin UI). Covers both the
/// authority failures this command derives from the store and the transport failures
/// the broker returns.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(tag = "kind")]
pub enum PluginNetworkError {
    OriginDenied,
    MethodDenied,
    RequestTooLarge,
    DnsFailure,
    AddressDenied,
    RedirectDenied,
    ResponseTooLarge,
    TransportFailure,
    ArtifactUnavailable,
    ArtifactChanged,
    ArtifactInvalid,
    GrantMismatch,
}

impl From<NetworkError> for PluginNetworkError {
    fn from(error: NetworkError) -> Self {
        match error {
            NetworkError::OriginDenied => Self::OriginDenied,
            NetworkError::MethodDenied => Self::MethodDenied,
            NetworkError::RequestTooLarge => Self::RequestTooLarge,
            NetworkError::DnsFailure => Self::DnsFailure,
            NetworkError::AddressDenied => Self::AddressDenied,
            NetworkError::RedirectDenied => Self::RedirectDenied,
            NetworkError::ResponseTooLarge => Self::ResponseTooLarge,
            NetworkError::TransportFailure => Self::TransportFailure,
        }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct NetworkCommand {
    plugin_id: String,
    artifact_digest: String,
    request: NetworkRequest,
}

/// Broker one plugin network request: re-derive the plugin's network authority from
/// its installed package + persisted grants, build the [`NetworkPolicy`], and hand it
/// to the crate broker. The guest can never supply or restore its own authority.
#[tauri::command]
pub(crate) async fn plugin_network_request(
    input: NetworkCommand,
    store: State<'_, PluginArtifactStoreState>,
) -> Result<NetworkResponse, PluginNetworkError> {
    let snapshot = store
        .read_active(input.plugin_id.clone())
        .await
        .map_err(|_| PluginNetworkError::ArtifactUnavailable)?
        .ok_or(PluginNetworkError::ArtifactUnavailable)?;
    if snapshot.artifact.digest != input.artifact_digest {
        return Err(PluginNetworkError::ArtifactChanged);
    }
    let manifest = read_installed_manifest(&snapshot.artifact.package_bytes)
        .map_err(|_| PluginNetworkError::ArtifactInvalid)?;
    if manifest.id != snapshot.artifact.plugin_id
        || manifest.version != snapshot.artifact.version
        || !manifest
            .permissions
            .iter()
            .any(|permission| permission == "network")
    {
        return Err(PluginNetworkError::ArtifactInvalid);
    }
    let declared = manifest
        .network
        .ok_or(PluginNetworkError::ArtifactInvalid)?
        .allowed_origins
        .into_iter()
        .collect();
    let granted_origins: BTreeSet<String> = snapshot.grants.network_origins.into_iter().collect();
    if !snapshot
        .grants
        .permissions
        .iter()
        .any(|permission| permission == "network")
        || !granted_origins.is_subset(&declared)
        || granted_origins
            .iter()
            .any(|origin| parse_origin_grant(origin).is_err())
    {
        return Err(PluginNetworkError::GrantMismatch);
    }
    let request_headers = input
        .request
        .headers
        .keys()
        .map(|name| name.to_ascii_lowercase())
        .collect();
    let policy = NetworkPolicy {
        exact_origins: granted_origins,
        methods: BTreeSet::from([input.request.method.clone()]),
        request_headers,
        max_request_bytes: 10 * 1024 * 1024,
        max_response_bytes: 20 * 1024 * 1024,
        timeout: Duration::from_secs(30),
        // TODO: Add native local-network grants after a separate prominent permission is approved.
        allow_local_network: false,
    };
    execute(&policy, input.request)
        .await
        .map_err(PluginNetworkError::from)
}

fn parse_origin_grant(raw: &str) -> Result<String, PluginNetworkError> {
    if !is_valid_network_origin(raw) {
        return Err(PluginNetworkError::GrantMismatch);
    }
    Ok(raw.to_owned())
}

#[cfg(test)]
mod tests {
    use super::{parse_origin_grant, NetworkCommand};
    use crate::plugin_artifact_store::read_installed_manifest;
    use std::io::{Cursor, Write};
    use zip::{write::SimpleFileOptions, ZipWriter};

    #[derive(serde::Deserialize)]
    struct OriginCorpus {
        accepted: Vec<String>,
        rejected: Vec<String>,
    }

    #[test]
    fn origin_grants_are_canonical_https_domains_only() {
        let corpus: OriginCorpus = serde_json::from_str(include_str!(
            "../../../../../packages/plugins/plugin-runtime/__tests__/network/fixtures/origin-corpus.json"
        ))
        .unwrap();
        for value in corpus.accepted {
            assert!(parse_origin_grant(&value).is_ok(), "{value}");
        }
        for value in corpus.rejected {
            assert!(parse_origin_grant(&value).is_err(), "{value}");
        }
    }

    #[test]
    fn network_authority_is_rederived_from_installed_package_bytes() {
        let cursor = Cursor::new(Vec::new());
        let mut archive = ZipWriter::new(cursor);
        archive
            .start_file("manifest.json", SimpleFileOptions::default())
            .unwrap();
        archive
            .write_all(
                br#"{
          "manifestVersion": 1,
          "id": "example.plugin",
          "name": "Example",
          "version": "1.0.0",
          "dialect": "universal",
          "main": { "path": "main.js" },
          "permissions": ["network"],
          "network": { "allowedOrigins": ["https://api.example.com"] }
        }"#,
            )
            .unwrap();
        let package = archive.finish().unwrap().into_inner();
        let manifest = read_installed_manifest(&package).unwrap();
        assert_eq!(manifest.id, "example.plugin");
        assert_eq!(
            manifest.network.unwrap().allowed_origins,
            ["https://api.example.com"],
        );
        assert!(read_installed_manifest(b"not a package").is_err());
    }

    #[test]
    fn guest_cannot_supply_or_restore_revoked_network_grants() {
        let payload = serde_json::json!({
            "pluginId": "example.plugin",
            "artifactDigest": "0".repeat(64),
            "grantedOrigins": ["https://api.example.com"],
            "request": {
                "url": "https://api.example.com/v1",
                "method": "GET",
                "headers": {},
                "body": null
            }
        });

        assert!(serde_json::from_value::<NetworkCommand>(payload).is_err());
    }
}
