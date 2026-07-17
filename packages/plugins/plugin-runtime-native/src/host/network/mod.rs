//! Permissioned, SSRF-hardened in-process broker for a plugin's outbound HTTP.
//!
//! [`execute`] takes an already-resolved [`NetworkPolicy`] (the host app derives it
//! from the plugin's installed manifest + grants) and one [`NetworkRequest`], and
//! returns a [`NetworkResponse`] — enforcing exact-origin allow-listing, DNS +
//! public-address checks (no SSRF into private ranges), method / size / timeout
//! ceilings, request-header sanitization, and bounded redirect handling.

mod resolver;
mod transport;

use std::{
    collections::{BTreeMap, BTreeSet},
    time::Duration,
};

use serde::{Deserialize, Serialize};
use url::Url;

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

/// The resolved authority for a single brokered request: exactly which origins,
/// methods, and headers are allowed, plus the size/time ceilings.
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

/// One outbound request a plugin asked the broker to make.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct NetworkRequest {
    pub url: String,
    pub method: String,
    pub headers: BTreeMap<String, String>,
    pub body: Option<Vec<u8>>,
}

/// The broker's reply, with response headers already filtered to a safe allow-list.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NetworkResponse {
    pub status: u16,
    pub headers: BTreeMap<String, String>,
    pub body: Vec<u8>,
}

/// Why a brokered request was refused or failed at the transport layer.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum NetworkError {
    OriginDenied,
    MethodDenied,
    RequestTooLarge,
    DnsFailure,
    AddressDenied,
    RedirectDenied,
    ResponseTooLarge,
    TransportFailure,
}

/// Broker one request under `policy`: authorize the origin, resolve + reject
/// non-public addresses, send with the size/time ceilings, and follow redirects
/// (re-validating every hop) up to [`MAX_REDIRECTS`].
pub async fn execute(
    policy: &NetworkPolicy,
    mut request: NetworkRequest,
) -> Result<NetworkResponse, NetworkError> {
    if !policy.methods.contains(&request.method) {
        return Err(NetworkError::MethodDenied);
    }
    if request.body.as_ref().map_or(0, Vec::len) > policy.max_request_bytes {
        return Err(NetworkError::RequestTooLarge);
    }
    request.headers = sanitize_request_headers(&request.headers, policy);

    for redirect in 0..=MAX_REDIRECTS {
        let url = authorize_url(&request.url, &policy.exact_origins)?;
        let port = url
            .port_or_known_default()
            .ok_or(NetworkError::OriginDenied)?;
        let addresses = resolver::resolve_public(
            url.host_str().ok_or(NetworkError::OriginDenied)?,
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
            return Err(NetworkError::RedirectDenied);
        }
        let location = response
            .headers
            .get("location")
            .ok_or(NetworkError::RedirectDenied)?;
        request.url = url
            .join(location)
            .map_err(|_| NetworkError::RedirectDenied)?
            .into();
        if matches!(response.status, 301..=303) {
            request.method = "GET".into();
            request.body = None;
            request.headers.remove("content-type");
            request.headers.remove("content-encoding");
        }
    }
    Err(NetworkError::RedirectDenied)
}

fn authorize_url(raw: &str, exact_origins: &BTreeSet<String>) -> Result<Url, NetworkError> {
    let url = Url::parse(raw).map_err(|_| NetworkError::OriginDenied)?;
    if url.scheme() != "https" || !url.username().is_empty() || url.password().is_some() {
        return Err(NetworkError::OriginDenied);
    }
    if !exact_origins.contains(&url.origin().ascii_serialization()) {
        return Err(NetworkError::OriginDenied);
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
    use super::authorize_url;
    use std::collections::BTreeSet;

    #[test]
    fn exact_origin_policy_rejects_neighboring_authority() {
        let grants = BTreeSet::from(["https://api.example.com".to_owned()]);
        assert!(authorize_url("https://api.example.com/v1", &grants).is_ok());
        assert!(authorize_url("https://sub.api.example.com/v1", &grants).is_err());
        assert!(authorize_url("https://api.example.com:8443/v1", &grants).is_err());
        assert!(authorize_url("https://user:pw@api.example.com/v1", &grants).is_err());
    }
}
