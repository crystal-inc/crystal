//! Native authentication is restricted to the configured library backend.
//! WebView2 uses an HTTP origin even for bundled assets. The server must
//! never classify such a browser origin as a native token recipient.
use reqwest::{header, Method, RequestBuilder};
use url::Url;

pub(crate) fn valid_bearer(value: &str) -> bool {
    (16..=8192).contains(&value.len())
        && value.starts_with("Bearer ")
        && !value[7..].chars().any(char::is_whitespace)
}

pub(crate) fn request(
    backend: &Url,
    method: Method,
    route: &str,
    authorization: Option<&str>,
) -> Result<RequestBuilder, &'static str> {
    Ok(authorized_request(backend, method, route, authorization)?
        .timeout(std::time::Duration::from_secs(15)))
}

// Pool connections across authorized requests. The shared client has no cookie
// store or redirects. Only auth requests have a total deadline, as RPC streams
// may remain open for the entire editing session.
pub(crate) fn client() -> Result<&'static reqwest::Client, &'static str> {
    static CLIENT: std::sync::OnceLock<Result<reqwest::Client, &'static str>> =
        std::sync::OnceLock::new();
    CLIENT
        .get_or_init(|| {
            crate::tls_provider::install();
            reqwest::Client::builder()
                .redirect(reqwest::redirect::Policy::none())
                .connect_timeout(std::time::Duration::from_secs(15))
                .build()
                .map_err(|_| "AUTH_CLIENT_UNAVAILABLE")
        })
        .as_ref()
        .map_err(|error| *error)
}

pub(crate) fn authorized_request(
    backend: &Url,
    method: Method,
    route: &str,
    authorization: Option<&str>,
) -> Result<RequestBuilder, &'static str> {
    let client = client()?;
    let mut endpoint = backend.clone();
    endpoint.set_path(&format!(
        "{}{}",
        backend.path().trim_end_matches('/'),
        route
    ));
    let mut request = client
        .request(method, endpoint)
        .header(header::ORIGIN, "tauri://localhost");
    if let Some(value) = authorization {
        let mut bearer =
            header::HeaderValue::from_str(value).map_err(|_| "AUTH_INVALID_AUTHORIZATION")?;
        bearer.set_sensitive(true);
        request = request.header(header::AUTHORIZATION, bearer);
    }
    Ok(request)
}

pub(crate) async fn read_body(response: reqwest::Response) -> Result<Vec<u8>, &'static str> {
    use futures_util::StreamExt;
    let mut stream = response.bytes_stream();
    let mut bytes = Vec::new();
    while let Some(part) = stream.next().await {
        let part = part.map_err(|_| "AUTH_RESPONSE_UNAVAILABLE")?;
        if bytes.len().saturating_add(part.len()) > 64 * 1024 {
            return Err("AUTH_RESPONSE_TOO_LARGE");
        }
        bytes.extend_from_slice(&part);
    }
    Ok(bytes)
}

#[cfg(target_os = "windows")]
pub(crate) mod windows {
    use super::*;
    use crate::local_library::commands::LibraryCommandState;
    use std::sync::Arc;

    #[derive(serde::Serialize)]
    pub(crate) struct Reply {
        status: u16,
        body: String,
    }

    pub(crate) fn validated_backend(
        webview: &tauri::Webview,
        state: &LibraryCommandState,
    ) -> Result<Url, &'static str> {
        crate::browser::trusted_caller(webview).map_err(|_| "AUTH_INVALID_WINDOW")?;
        Ok(state.auth_backend().clone())
    }

    /// The caller can select only a supported operation. Never forward a
    /// caller-supplied host, arbitrary headers, redirects, cookies or Set-Cookie.
    #[tauri::command]
    pub(crate) async fn native_auth_request(
        webview: tauri::Webview,
        state: tauri::State<'_, Arc<LibraryCommandState>>,
        url: String,
        method: String,
        authorization: Option<String>,
        body: Option<String>,
    ) -> Result<Reply, &'static str> {
        let backend = validated_backend(&webview, &state)?;
        let route = url
            .strip_prefix(backend.as_str().trim_end_matches('/'))
            .ok_or("AUTH_INVALID_ENDPOINT")?;
        let (verb, needs_bearer, needs_json) = match (method.as_str(), route) {
            ("GET", "/auth/providers") => (Method::GET, false, false),
            ("GET", "/auth/session" | "/auth/product-access") => (Method::GET, true, false),
            ("POST", "/auth/native/sign-out") => (Method::POST, true, false),
            (
                "POST",
                "/auth/native/exchange"
                | "/auth/native/refresh"
                | "/auth/password/register"
                | "/auth/password/confirm"
                | "/auth/password/sign-in"
                | "/auth/password/forgot"
                | "/auth/password/reset"
                | "/auth/password/resend-verification"
                | "/auth/account/recovery",
            ) => (Method::POST, false, true),
            _ => return Err("AUTH_INVALID_ENDPOINT"),
        };
        if needs_bearer != authorization.is_some()
            || authorization.as_ref().is_some_and(|s| !valid_bearer(s))
            || needs_json != body.is_some()
            || body.as_ref().is_some_and(|s| s.len() > 128 * 1024)
        {
            return Err("AUTH_INVALID_REQUEST");
        }
        let mut req = request(&backend, verb, route, authorization.as_deref())?;
        if let Some(json) = body {
            req = req
                .header(header::CONTENT_TYPE, "application/json")
                .body(json);
        }
        let response = req.send().await.map_err(|_| "AUTH_NETWORK_UNAVAILABLE")?;
        let status = response.status();
        if status.is_redirection() {
            return Err("AUTH_UNEXPECTED_REDIRECT");
        }
        Ok(Reply {
            status: status.as_u16(),
            body: String::from_utf8(read_body(response).await?)
                .map_err(|_| "AUTH_INVALID_RESPONSE")?,
        })
    }
}
