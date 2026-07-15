mod resolver;
mod transport;

use std::{
    collections::{BTreeMap, BTreeSet},
    io::{Cursor, Read},
    time::Duration,
};

use serde::{Deserialize, Serialize};
use tauri::State;
use url::{Host, Url};

use crate::plugin_store::PluginStoreState;

const MAX_REDIRECTS: usize = 5;
const RESPONSE_HEADERS: [&str; 5] = [
    "cache-control",
    "content-language",
    "content-type",
    "etag",
    "last-modified",
];
const FORBIDDEN_REQUEST_HEADERS: [&str; 11] = [
    "cookie",
    "host",
    "connection",
    "content-length",
    "proxy-authorization",
    "proxy-connection",
    "te",
    "trailer",
    "transfer-encoding",
    "upgrade",
    "forwarded",
];

#[derive(Clone, Debug)]
pub struct NetworkPolicy {
    pub exact_origins: BTreeSet<String>,
    pub methods: BTreeSet<String>,
    pub request_headers: BTreeSet<String>,
    pub max_request_bytes: usize,
    pub max_response_bytes: usize,
    pub timeout: Duration,
    pub allow_local_network: bool,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct NetworkRequest {
    pub url: String,
    pub method: String,
    pub headers: BTreeMap<String, String>,
    pub body: Option<Vec<u8>>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NetworkResponse {
    pub status: u16,
    pub headers: BTreeMap<String, String>,
    pub body: Vec<u8>,
}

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

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct NetworkCommand {
    plugin_id: String,
    artifact_digest: String,
    granted_origins: BTreeSet<String>,
    request: NetworkRequest,
}

#[derive(Deserialize)]
struct ManifestNetwork {
    #[serde(rename = "allowedOrigins")]
    allowed_origins: BTreeSet<String>,
}

#[derive(Deserialize)]
struct InstalledManifest {
    id: String,
    permissions: BTreeSet<String>,
    network: Option<ManifestNetwork>,
}

#[tauri::command]
pub(crate) async fn plugin_network_request(
    input: NetworkCommand,
    store: State<'_, PluginStoreState>,
) -> Result<NetworkResponse, PluginNetworkError> {
    let snapshot = store
        .read_active(input.plugin_id.clone())
        .await
        .map_err(|_| PluginNetworkError::ArtifactUnavailable)?
        .ok_or(PluginNetworkError::ArtifactUnavailable)?;
    if snapshot.digest != input.artifact_digest {
        return Err(PluginNetworkError::ArtifactChanged);
    }
    let manifest = read_network_manifest(&snapshot.package_bytes)?;
    if manifest.id != snapshot.plugin_id || !manifest.permissions.contains("network") {
        return Err(PluginNetworkError::ArtifactInvalid);
    }
    let declared = manifest
        .network
        .ok_or(PluginNetworkError::ArtifactInvalid)?
        .allowed_origins;
    if !input.granted_origins.is_subset(&declared)
        || input
            .granted_origins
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
        exact_origins: input.granted_origins,
        methods: BTreeSet::from([input.request.method.clone()]),
        request_headers,
        max_request_bytes: 10 * 1024 * 1024,
        max_response_bytes: 20 * 1024 * 1024,
        timeout: Duration::from_secs(30),
        // TODO: Add native local-network grants after a separate prominent permission is approved.
        allow_local_network: false,
    };
    execute(&policy, input.request).await
}

fn read_network_manifest(package: &[u8]) -> Result<InstalledManifest, PluginNetworkError> {
    let mut archive = zip::ZipArchive::new(Cursor::new(package))
        .map_err(|_| PluginNetworkError::ArtifactInvalid)?;
    let mut entry = archive
        .by_name("manifest.json")
        .map_err(|_| PluginNetworkError::ArtifactInvalid)?;
    if entry.size() > 256 * 1024 {
        return Err(PluginNetworkError::ArtifactInvalid);
    }
    let mut bytes = Vec::with_capacity(entry.size() as usize);
    entry
        .read_to_end(&mut bytes)
        .map_err(|_| PluginNetworkError::ArtifactInvalid)?;
    serde_json::from_slice(&bytes).map_err(|_| PluginNetworkError::ArtifactInvalid)
}

fn parse_origin_grant(raw: &str) -> Result<String, PluginNetworkError> {
    let url = Url::parse(raw).map_err(|_| PluginNetworkError::GrantMismatch)?;
    if url.scheme() != "https"
        || !url.username().is_empty()
        || url.password().is_some()
        || url.path() != "/"
        || url.query().is_some()
        || url.fragment().is_some()
        || url.origin().ascii_serialization() != raw
        || !matches!(url.host(), Some(Host::Domain(host)) if !host.contains('*'))
    {
        return Err(PluginNetworkError::GrantMismatch);
    }
    Ok(raw.to_owned())
}

pub async fn execute(
    policy: &NetworkPolicy,
    mut request: NetworkRequest,
) -> Result<NetworkResponse, PluginNetworkError> {
    if !policy.methods.contains(&request.method) {
        return Err(PluginNetworkError::MethodDenied);
    }
    if request.body.as_ref().map_or(0, Vec::len) > policy.max_request_bytes {
        return Err(PluginNetworkError::RequestTooLarge);
    }
    request.headers = sanitize_request_headers(&request.headers, policy);

    for redirect in 0..=MAX_REDIRECTS {
        let url = authorize_url(&request.url, &policy.exact_origins)?;
        let port = url
            .port_or_known_default()
            .ok_or(PluginNetworkError::OriginDenied)?;
        let addresses = resolver::resolve_public(
            url.host_str().ok_or(PluginNetworkError::OriginDenied)?,
            port,
            policy.allow_local_network,
        )?;
        let mut response = transport::request_pinned(
            &url,
            addresses[0],
            &request.method,
            &request.headers,
            request.body.as_deref(),
            policy.max_response_bytes,
            policy.timeout,
        )
        .await?;
        if !matches!(response.status, 301 | 302 | 303 | 307 | 308) {
            response
                .headers
                .retain(|name, _| RESPONSE_HEADERS.contains(&name.as_str()));
            return Ok(response);
        }
        if redirect == MAX_REDIRECTS {
            return Err(PluginNetworkError::RedirectDenied);
        }
        let location = response
            .headers
            .get("location")
            .ok_or(PluginNetworkError::RedirectDenied)?;
        request.url = url
            .join(location)
            .map_err(|_| PluginNetworkError::RedirectDenied)?
            .into();
        if matches!(response.status, 301..=303) {
            request.method = "GET".into();
            request.body = None;
            request.headers.remove("content-type");
            request.headers.remove("content-encoding");
        }
    }
    Err(PluginNetworkError::RedirectDenied)
}

fn authorize_url(raw: &str, exact_origins: &BTreeSet<String>) -> Result<Url, PluginNetworkError> {
    let url = Url::parse(raw).map_err(|_| PluginNetworkError::OriginDenied)?;
    if url.scheme() != "https" || !url.username().is_empty() || url.password().is_some() {
        return Err(PluginNetworkError::OriginDenied);
    }
    if !exact_origins.contains(&url.origin().ascii_serialization()) {
        return Err(PluginNetworkError::OriginDenied);
    }
    Ok(url)
}

fn sanitize_request_headers(
    input: &BTreeMap<String, String>,
    policy: &NetworkPolicy,
) -> BTreeMap<String, String> {
    input
        .iter()
        .filter_map(|(raw_name, value)| {
            let name = raw_name.to_ascii_lowercase();
            (policy.request_headers.contains(&name)
                && !FORBIDDEN_REQUEST_HEADERS.contains(&name.as_str())
                && name
                    .bytes()
                    .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'-'))
            .then(|| (name, value.clone()))
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::{authorize_url, parse_origin_grant, read_network_manifest};
    use std::{
        collections::BTreeSet,
        io::{Cursor, Write},
    };
    use zip::{write::SimpleFileOptions, ZipWriter};

    #[derive(serde::Deserialize)]
    struct OriginCorpus {
        accepted: Vec<String>,
        rejected: Vec<String>,
    }

    #[test]
    fn exact_origin_policy_rejects_neighboring_authority() {
        let grants = BTreeSet::from(["https://api.example.com".to_owned()]);
        assert!(authorize_url("https://api.example.com/v1", &grants).is_ok());
        assert!(authorize_url("https://sub.api.example.com/v1", &grants).is_err());
        assert!(authorize_url("https://api.example.com:8443/v1", &grants).is_err());
        assert!(authorize_url("https://user:pw@api.example.com/v1", &grants).is_err());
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
        let manifest = read_network_manifest(&package).unwrap();
        assert_eq!(manifest.id, "example.plugin");
        assert_eq!(
            manifest.network.unwrap().allowed_origins,
            BTreeSet::from(["https://api.example.com".to_owned()]),
        );
        assert!(read_network_manifest(b"not a package").is_err());
    }
}
