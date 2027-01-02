//! Bearer-only product HTTP for the packaged WebView2 main window. The
//! browser owns session renewal. Native code owns origin and route selection,
//! redirects, and the lifetime of each request and streaming response.

use crate::{
    desktop_auth::{self, windows::validated_backend},
    local_library::commands::LibraryCommandState,
};
use futures_util::FutureExt;
use reqwest::Method;
use std::{
    collections::{BTreeMap, HashMap},
    sync::{Arc, Mutex},
    time::Duration,
};
use tauri::{
    ipc::{InvokeBody, Request, Response},
    Manager, State, Webview,
};
use tokio::sync::{mpsc, oneshot, Semaphore};
use url::Url;

type ResultOf<T> = Result<T, &'static str>;
const INVALID: &str = "INVALID_PRODUCT_REQUEST";
const CLOSED: &str = "PRODUCT_REQUEST_CLOSED";
const CHUNK: usize = 256 * 1024;
const MIB: usize = 1024 * 1024;
const MAX_REQUESTS: usize = 128;
// Discard an abandoned IPC exchange (e.g. webview reload). This applies
// only while waiting for the consumer, never while awaiting a server event.
const CONSUMER_IDLE: Duration = Duration::from_secs(60);

/// Match the product's RPC roots and its separate HTTP handlers. In
/// particular HEAD and PATCH are exclusive to a server-issued tus ticket.
fn route_limit(method: &Method, route: &str) -> Option<usize> {
    let path = route.strip_prefix("/rpc/")?;
    let parts: Vec<_> = path.split('/').collect();
    if parts.iter().any(|part| {
        let part = percent_encoding::percent_decode_str(part).decode_utf8_lossy();
        part.is_empty()
            || part.len() > 256
            || matches!(part.as_ref(), "." | "..")
            || !part
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"_.:-".contains(&b))
    }) {
        return None;
    }
    let parts = parts.as_slice();
    if let ["uploads", ticket] = parts {
        if *ticket == "capabilities" && *method == Method::GET {
            return Some(0);
        }
        let id = ticket.strip_prefix("staged-")?;
        if uuid::Uuid::parse_str(id).ok()?.to_string() != id {
            return None;
        }
        return match *method {
            Method::HEAD => Some(0),
            Method::POST | Method::PATCH => Some(8 * MIB),
            _ => None,
        };
    }
    match (method, parts) {
        (
            &Method::GET,
            ["catalog", "state"]
            | ["account", "deletion", "review"]
            | ["profile", "avatar", "image", _]
            | ["teams", "avatar", "image", _, _]
            | ["documents", _, "probe" | "snapshot" | "updates"]
            | ["documents", _, "images" | "updates", _],
        ) => Some(0),
        (
            &Method::POST,
            ["documents", _, "uploads", "seed" | "update"]
            | ["documents", _, "seed" | "updates", "commit"]
            | ["documents", _, "images", "uploads" | "commit"]
            | ["account", "deletion" | "email-change", "request"]
            | ["design-tools", "execute"]
            | ["mcp", "host-grants"],
        ) => Some(8 * MIB),
        // The largest oRPC body carries four base64 images plus a patch.
        (&Method::POST, ["agentDocument" | "externalDocument", "execute"]) => Some(48 * MIB),
        (
            &Method::POST,
            ["teams" | "catalog" | "sharing" | "notifications" | "agent" | "localAi" | "capture"
            | "profile" | "onboarding" | "tour" | "appUsage" | "productAnalytics" | "imageSearch"
            | "designConnections", _, ..],
        ) => Some(8 * MIB),
        _ => None,
    }
}

fn prepare(
    backend: &Url,
    url: &str,
    method: &str,
    authorization: &str,
    headers: BTreeMap<String, String>,
) -> ResultOf<(reqwest::Request, usize)> {
    if url.len() > 16 * 1024 || url.contains('#') || !desktop_auth::valid_bearer(authorization) {
        return Err(INVALID);
    }
    let endpoint = url
        .strip_prefix(backend.as_str().trim_end_matches('/'))
        .ok_or(INVALID)?;
    let (path, query) = match endpoint.split_once('?') {
        Some((path, query)) if method == "GET" => (path, Some(query)),
        Some(_) => return Err(INVALID),
        None => (endpoint, None),
    };
    let method = Method::from_bytes(method.as_bytes()).map_err(|_| INVALID)?;
    let limit = route_limit(&method, path).ok_or(INVALID)?;
    let mut builder = desktop_auth::authorized_request(backend, method, path, Some(authorization))?;
    let tus = path.starts_with("/rpc/uploads/staged-");
    for (name, value) in headers {
        let allowed = match name.as_str() {
            "content-type" => matches!(
                value.split(';').next(),
                Some(
                    "application/json"
                        | "application/octet-stream"
                        | "multipart/form-data"
                        | "application/offset+octet-stream"
                )
            ),
            "accept" | "last-event-id" | "x-crystal-resource-link" => true,
            "x-crystal-agent-analytics" => path == "/rpc/agent/sendMessage",
            "x-crystal-transfer-destination-link" => matches!(
                path,
                "/rpc/catalog/transfers/preview" | "/rpc/catalog/transfers/commit"
            ),
            "tus-resumable" | "upload-length" | "upload-offset" | "upload-metadata" => tus,
            _ => false,
        };
        if !allowed || value.len() > 8192 {
            return Err(INVALID);
        }
        builder = builder.header(name, value);
    }
    let mut request = builder.build().map_err(|_| INVALID)?;
    request.url_mut().set_query(query);
    Ok((request, limit))
}

#[derive(serde::Serialize)]
pub(crate) struct Head {
    status: u16,
    headers: BTreeMap<&'static str, String>,
    body: bool,
}

impl Head {
    fn new(response: &reqwest::Response, head_only: bool) -> ResultOf<Self> {
        let status = response.status();
        if status.is_redirection() {
            return Err("UNEXPECTED_PRODUCT_REDIRECT");
        }
        let mut headers = BTreeMap::new();
        for name in [
            "content-type",
            "content-length",
            "content-disposition",
            "retry-after",
            "etag",
            "x-document-author",
            "x-document-update-hash",
            "x-document-state-hash",
            "x-document-server-seq",
            "x-document-generation",
            "location",
            "tus-resumable",
            "upload-offset",
            "upload-length",
            "upload-expires",
            "upload-metadata",
        ] {
            if let Some(value) = response.headers().get(name) {
                headers.insert(
                    name,
                    value
                        .to_str()
                        .map_err(|_| "INVALID_PRODUCT_RESPONSE")?
                        .to_owned(),
                );
            }
        }
        Ok(Self {
            status: status.as_u16(),
            headers,
            body: !head_only && !matches!(status.as_u16(), 204 | 205),
        })
    }
}

type Reply<T> = oneshot::Sender<ResultOf<T>>;
enum Step {
    Write(Vec<u8>, Reply<()>),
    Send(Reply<Head>),
    Read(Reply<Vec<u8>>),
}

struct Exchange {
    steps: mpsc::Sender<Step>,
    // Dropping this sender also interrupts an outstanding network await.
    _cancel: oneshot::Sender<()>,
}

#[derive(Clone)]
pub(crate) struct HttpState {
    active: Arc<Mutex<HashMap<String, Exchange>>>,
    // Covers request bytes held across parallel invocations. Responses
    // including document snapshots and SSE are read only on demand.
    budget: Arc<Semaphore>,
}

impl Default for HttpState {
    fn default() -> Self {
        Self {
            active: Arc::default(),
            budget: Arc::new(Semaphore::new(128 * MIB)),
        }
    }
}

/// A replacement page must not inherit exchanges from its predecessor,
/// including a read parked indefinitely on an otherwise quiet event stream.
pub(crate) fn close_for_navigation(webview: &Webview) {
    if webview.label() == "main" {
        if let Some(http) = webview.try_state::<HttpState>() {
            http.active
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .clear();
        }
    }
}

impl HttpState {
    fn remove(&self, id: &str) {
        self.active
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(id);
    }

    async fn step<T>(&self, id: &str, step: impl FnOnce(Reply<T>) -> Step) -> ResultOf<T> {
        let (reply, result) = oneshot::channel();
        self.active
            .lock()
            .map_err(|_| CLOSED)?
            .get(id)
            .ok_or(CLOSED)?
            .steps
            .try_send(step(reply))
            .map_err(|_| CLOSED)?;
        result.await.map_err(|_| CLOSED)?
    }
}

async fn next(steps: &mut mpsc::Receiver<Step>) -> Option<Step> {
    tokio::time::timeout(CONSUMER_IDLE, steps.recv())
        .await
        .ok()
        .flatten()
}

async fn exchange(
    client: reqwest::Client,
    mut request: reqwest::Request,
    limit: usize,
    budget: Arc<Semaphore>,
    mut steps: mpsc::Receiver<Step>,
) {
    let mut body = Vec::new();
    let Ok(mut permits) = budget.try_acquire_many(0) else {
        return;
    };
    let reply = loop {
        match next(&mut steps).await {
            Some(Step::Write(bytes, reply)) => {
                let Ok(permit) = budget.try_acquire_many(bytes.len() as u32) else {
                    let _ = reply.send(Err("PRODUCT_BODY_BUDGET_EXCEEDED"));
                    return;
                };
                if body.len() + bytes.len() > limit {
                    let _ = reply.send(Err("PRODUCT_BODY_TOO_LARGE"));
                    return;
                }
                permits.merge(permit);
                body.extend_from_slice(&bytes);
                if reply.send(Ok(())).is_err() {
                    return;
                }
            }
            Some(Step::Send(reply)) => break reply,
            _ => return,
        }
    };
    if !body.is_empty() {
        *request.body_mut() = Some(body.into());
    }
    let head_only = request.method() == Method::HEAD;
    let response = client.execute(request).await;
    drop(permits);
    let Ok(mut response) = response else {
        let _ = reply.send(Err("PRODUCT_NETWORK_UNAVAILABLE"));
        return;
    };
    let head = Head::new(&response, head_only);
    let has_body = head.as_ref().is_ok_and(|head| head.body);
    if reply.send(head).is_err() || !has_body {
        return;
    }

    // Drain already-ready network frames together, without waiting to fill
    // a block (a live event stream can be quiet between individual events).
    let mut rest = Vec::new();
    let mut eof = false;
    while let Some(Step::Read(reply)) = next(&mut steps).await {
        let mut bytes = std::mem::take(&mut rest);
        // Reserve one byte for an end flag so completing a short response
        // does not require an extra round trip or waiting for a consumer
        // who only looked at the status (for example during 401 recovery).
        while bytes.len() < CHUNK - 1 && !eof {
            let frame = if bytes.is_empty() {
                response.chunk().await
            } else if let Some(frame) = response.chunk().now_or_never() {
                frame
            } else {
                break;
            };
            match frame {
                Ok(Some(chunk)) => bytes.extend_from_slice(&chunk),
                Ok(None) => eof = true,
                Err(_) => {
                    let _ = reply.send(Err("PRODUCT_RESPONSE_UNAVAILABLE"));
                    return;
                }
            }
        }
        if bytes.len() > CHUNK - 1 {
            rest = bytes.split_off(CHUNK - 1);
        }
        let done = eof && rest.is_empty();
        bytes.push(u8::from(done));
        if reply.send(Ok(bytes)).is_err() || done {
            return;
        }
    }
}

#[tauri::command]
pub(crate) async fn native_http_open(
    webview: Webview,
    library: State<'_, Arc<LibraryCommandState>>,
    http: State<'_, HttpState>,
    url: String,
    method: String,
    authorization: String,
    headers: BTreeMap<String, String>,
) -> ResultOf<String> {
    let backend = validated_backend(&webview, &library)?;
    let client = desktop_auth::client()?.clone();
    let (request, limit) = prepare(&backend, &url, &method, &authorization, headers)?;
    let id = uuid::Uuid::new_v4().to_string();
    let (sender, steps) = mpsc::channel(1);
    let (cancel, cancelled) = oneshot::channel();
    {
        let mut active = http.active.lock().map_err(|_| CLOSED)?;
        if active.len() >= MAX_REQUESTS {
            return Err("PRODUCT_REQUEST_LIMIT");
        }
        active.insert(
            id.clone(),
            Exchange {
                steps: sender,
                _cancel: cancel,
            },
        );
    }
    let state = http.inner().clone();
    let key = id.clone();
    tauri::async_runtime::spawn(async move {
        tokio::select! {
            biased;
            _ = cancelled => {},
            _ = exchange(client, request, limit, state.budget.clone(), steps) => {},
        }
        state.remove(&key);
    });
    Ok(id)
}

#[tauri::command]
pub(crate) async fn native_http_write(
    http: State<'_, HttpState>,
    request: Request<'_>,
) -> ResultOf<()> {
    let id = request
        .headers()
        .get("x-crystal-http-id")
        .and_then(|v| v.to_str().ok())
        .ok_or(INVALID)?;
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err(INVALID);
    };
    if bytes.is_empty() || bytes.len() > CHUNK {
        return Err(INVALID);
    }
    http.step(id, |reply| Step::Write(bytes.clone(), reply))
        .await
}

#[tauri::command]
pub(crate) async fn native_http_send(http: State<'_, HttpState>, id: String) -> ResultOf<Head> {
    http.step(&id, Step::Send).await
}

#[tauri::command]
pub(crate) async fn native_http_read(http: State<'_, HttpState>, id: String) -> ResultOf<Response> {
    http.step(&id, Step::Read).await.map(Response::new)
}

#[tauri::command]
pub(crate) fn native_http_cancel(http: State<'_, HttpState>, id: String) {
    http.remove(&id);
}
