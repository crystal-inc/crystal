use std::{collections::BTreeMap, net::SocketAddr, time::Duration};

use futures_util::StreamExt;
use reqwest::{redirect::Policy, Client, Method};
use url::Url;

use super::{NetworkResponse, PluginNetworkError};

pub async fn request_pinned(
    url: &Url,
    address: SocketAddr,
    method: &str,
    headers: &BTreeMap<String, String>,
    body: Option<&[u8]>,
    response_limit: usize,
    timeout: Duration,
) -> Result<NetworkResponse, PluginNetworkError> {
    let client = Client::builder()
        .no_proxy()
        .redirect(Policy::none())
        .timeout(timeout)
        .resolve(
            url.host_str().ok_or(PluginNetworkError::OriginDenied)?,
            address,
        )
        .build()
        .map_err(|_| PluginNetworkError::TransportFailure)?;
    let method =
        Method::from_bytes(method.as_bytes()).map_err(|_| PluginNetworkError::MethodDenied)?;
    let mut request = client.request(method, url.clone());
    for (name, value) in headers {
        request = request.header(name, value);
    }
    if let Some(bytes) = body {
        request = request.body(bytes.to_vec());
    }
    let response = request
        .send()
        .await
        .map_err(|_| PluginNetworkError::TransportFailure)?;
    let status = response.status().as_u16();
    let headers = response
        .headers()
        .iter()
        .map(|(name, value)| {
            (
                name.as_str().to_owned(),
                value.to_str().unwrap_or_default().to_owned(),
            )
        })
        .collect();
    let mut stream = response.bytes_stream();
    let mut body = Vec::new();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|_| PluginNetworkError::TransportFailure)?;
        if body.len().saturating_add(chunk.len()) > response_limit {
            return Err(PluginNetworkError::ResponseTooLarge);
        }
        body.extend_from_slice(&chunk);
    }
    Ok(NetworkResponse {
        status,
        headers,
        body,
    })
}
