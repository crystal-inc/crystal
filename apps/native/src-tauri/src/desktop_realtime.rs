//! WebView2 cannot send the packaged app's native Origin. Only the authenticated
//! workspace socket crosses this boundary, never an arbitrary destination.
use crate::{
    desktop_auth::windows::validated_backend, local_library::commands::LibraryCommandState,
};
use futures_util::{SinkExt, StreamExt};
use std::{sync::Arc, time::Duration};
use tauri::{
    ipc::{InvokeBody, Request, Response},
    Manager, Resource, ResourceId, State, Webview,
};
use tokio::sync::{mpsc, oneshot, watch, Mutex};
use tokio_tungstenite::{
    connect_async_with_config,
    tungstenite::{
        client::IntoClientRequest,
        handshake::client::Request as Upgrade,
        http::{header, HeaderValue},
        protocol::{CloseFrame, Message, WebSocketConfig},
        Error,
    },
};

const CLOSED: &str = "REALTIME_CLOSED";
const INVALID: &str = "REALTIME_INVALID_REQUEST";
// Match the server's 2 MiB incoming frame budget. Allow larger server replies
// for base64 state vectors and the enclosing snapshot metadata.
const MAX_SEND: usize = 2 * 1024 * 1024;
const MAX_RECEIVE: usize = 8 * 1024 * 1024;
const MAX_CONNECTIONS: usize = 32;

type Write = (Message, oneshot::Sender<()>);

struct Socket {
    writes: mpsc::Sender<Write>,
    reads: Arc<Mutex<mpsc::Receiver<Response>>>,
    stop: watch::Sender<Option<CloseFrame>>,
}

impl Resource for Socket {
    fn close(self: Arc<Self>) {
        self.stop.send_replace(None);
    }
}

fn socket_ids(table: &tauri::ResourceTable) -> Vec<ResourceId> {
    table
        .names()
        .filter_map(|(id, name)| (name == std::any::type_name::<Socket>()).then_some(id))
        .collect()
}

pub(crate) fn close_for_navigation(webview: &Webview) {
    let mut table = webview.resources_table();
    for rid in socket_ids(&table) {
        let _ = table.close(rid);
    }
}

fn upgrade(
    mut backend: url::Url,
    url: &str,
    protocols: &[String; 2],
) -> Result<Upgrade, &'static str> {
    let scheme = match backend.scheme() {
        "https" => "wss",
        "http" => "ws", // LibraryCommandState admits HTTP only for loopback.
        _ => return Err(INVALID),
    };
    backend.set_scheme(scheme).map_err(|_| INVALID)?;
    backend.set_path("/realtime/workspace");
    let [protocol, token] = protocols;
    if url != backend.as_str()
        || !matches!(
            protocol.as_str(),
            "crystal-workspace-bearer-v2"
                | "crystal-workspace-bearer-v3"
                | "crystal-workspace-bearer-v4"
        )
        || token.is_empty()
        || token.len() > 8192
        || !token
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"-_.~".contains(&b))
    {
        return Err(INVALID);
    }
    let mut request = backend
        .as_str()
        .into_client_request()
        .map_err(|_| INVALID)?;
    let mut pair = HeaderValue::from_str(&format!("{protocol}, {token}")).map_err(|_| INVALID)?;
    pair.set_sensitive(true);
    request
        .headers_mut()
        .insert(header::SEC_WEBSOCKET_PROTOCOL, pair);
    request.headers_mut().insert(
        header::ORIGIN,
        HeaderValue::from_static("tauri://localhost"),
    );
    Ok(request)
}

#[tauri::command]
pub(crate) async fn native_realtime_open(
    webview: Webview,
    state: State<'_, Arc<LibraryCommandState>>,
    url: String,
    protocols: [String; 2],
) -> Result<ResourceId, &'static str> {
    let request = upgrade(validated_backend(&webview, &state)?, &url, &protocols)?;
    let (writer, writes) = mpsc::channel(1);
    let (reads, reader) = mpsc::channel(1);
    let (stop, cancelled) = watch::channel(None);
    let mut table = webview.resources_table();
    if socket_ids(&table).len() >= MAX_CONNECTIONS {
        return Err("REALTIME_LIMIT");
    }
    let rid = table.add(Socket {
        writes: writer,
        reads: Arc::new(Mutex::new(reader)),
        stop,
    });
    // Return the resource before DNS/TLS so close can interrupt even a pending upgrade.
    let [protocol, _] = protocols;
    tauri::async_runtime::spawn(run(request, protocol, reads, writes, cancelled));
    Ok(rid)
}

fn closed(code: u16, reason: &str, clean: bool) -> Response {
    Response::new(
        serde_json::json!({"kind":"close", "code":code, "reason":reason, "clean":clean})
            .to_string(),
    )
}

async fn run(
    request: Upgrade,
    protocol: String,
    reads: mpsc::Sender<Response>,
    mut writes: mpsc::Receiver<Write>,
    mut cancelled: watch::Receiver<Option<CloseFrame>>,
) {
    crate::tls_provider::install();
    let config = WebSocketConfig::default()
        .max_message_size(Some(MAX_RECEIVE))
        .max_frame_size(Some(MAX_RECEIVE))
        .max_write_buffer_size(MAX_SEND * 2);
    // Direct TCP/TLS only. Do not follow redirects, forward cookies, or expose
    // raw handshake errors, which may contain the credential subprotocol.
    let connected = tokio::select! {
        biased;
        _ = cancelled.changed() => return,
        result = connect_async_with_config(request, Some(config), false) => result,
    };
    let (mut socket, response) = match connected {
        Ok(pair) => pair,
        Err(Error::Http(reply)) => {
            let code = match reply.status().as_u16() {
                401 => 4401,
                // The v3 client retries a refused protocol once with v2.
                // A failed HTTP upgrade is not a workspace revocation.
                403 if protocol == "crystal-workspace-bearer-v3" => return,
                403 => 4403,
                _ => return,
            };
            let _ = reads.send(closed(code, "", false)).await;
            return;
        }
        Err(_) => return,
    };
    if response
        .headers()
        .get(header::SEC_WEBSOCKET_PROTOCOL)
        .and_then(|v| v.to_str().ok())
        != Some(protocol.as_str())
    {
        return;
    }
    let opened = Response::new(serde_json::json!({"kind":"open","protocol":protocol}).to_string());
    if reads.send(opened).await.is_err() {
        return;
    }
    // Cancellation also preempts blocked writes or a webview that stopped reading.
    let pump = async {
        loop {
            let frame = tokio::select! {
                outgoing = writes.recv() => {
                    let Some((message, ack)) = outgoing else { return };
                    if socket.send(message).await.is_err() { return; }
                    let _ = ack.send(());
                    continue;
                }
                incoming = socket.next() => incoming,
            };
            let reply = match frame {
                Some(Ok(Message::Text(text))) => {
                    Response::new(serde_json::json!(text.as_str()).to_string())
                }
                Some(Ok(Message::Binary(data))) => Response::new(data.to_vec()),
                Some(Ok(Message::Close(frame))) => {
                    let close = frame.map_or_else(
                        || closed(1005, "", true),
                        |frame| closed(frame.code.into(), frame.reason.as_str(), true),
                    );
                    let _ = reads.send(close).await;
                    let _ = socket.flush().await;
                    return;
                }
                Some(Ok(_)) => continue, // Tungstenite handles ping/pong.
                _ => return,
            };
            if reads.send(reply).await.is_err() {
                return;
            }
        }
    };
    tokio::select! {
        biased;
        _ = cancelled.changed() => {}
        () = pump => return,
    }
    // A disconnected peer may never drain writes. Limit only the best-effort
    // close handshake, then drop the socket unconditionally.
    let frame = cancelled.borrow().clone();
    let _ = tokio::time::timeout(Duration::from_secs(2), socket.close(frame)).await;
}

#[tauri::command]
pub(crate) async fn native_realtime_receive(
    webview: Webview,
    state: State<'_, Arc<LibraryCommandState>>,
    rid: ResourceId,
) -> Result<Response, &'static str> {
    validated_backend(&webview, &state)?;
    let reads = webview
        .resources_table()
        .get::<Socket>(rid)
        .map_err(|_| CLOSED)?
        .reads
        .clone();
    let mut reader = reads.try_lock().map_err(|_| "REALTIME_BUSY")?;
    reader.recv().await.ok_or(CLOSED)
}

#[tauri::command]
pub(crate) async fn native_realtime_send(
    webview: Webview,
    state: State<'_, Arc<LibraryCommandState>>,
    request: Request<'_>,
) -> Result<(), &'static str> {
    validated_backend(&webview, &state)?;
    let header = |key| {
        request
            .headers()
            .get(key)
            .and_then(|v| v.to_str().ok())
            .ok_or(INVALID)
    };
    let rid = header("x-crystal-socket")?.parse().map_err(|_| INVALID)?;
    let InvokeBody::Raw(data) = request.body() else {
        return Err(INVALID);
    };
    if data.len() > MAX_SEND {
        return Err(INVALID);
    }
    let message = match header("x-crystal-frame")? {
        "text" => Message::text(std::str::from_utf8(data).map_err(|_| INVALID)?.to_owned()),
        "binary" => Message::binary(data.clone()),
        _ => return Err(INVALID),
    };
    let (ack, done) = oneshot::channel();
    webview
        .resources_table()
        .get::<Socket>(rid)
        .map_err(|_| CLOSED)?
        .writes
        .try_send((message, ack))
        .map_err(|_| CLOSED)?;
    done.await.map_err(|_| CLOSED)
}

#[tauri::command]
pub(crate) async fn native_realtime_close(
    webview: Webview,
    state: State<'_, Arc<LibraryCommandState>>,
    rid: ResourceId,
    code: u16,
    reason: String,
) -> Result<(), &'static str> {
    validated_backend(&webview, &state)?;
    if !matches!(code, 1000 | 3000..=4999) || reason.len() > 123 {
        return Err(INVALID);
    }
    if let Ok(socket) = webview.resources_table().take::<Socket>(rid) {
        socket.stop.send_replace(Some(CloseFrame {
            code: code.into(),
            reason: reason.into(),
        }));
    }
    Ok(())
}
