//! The loopback listener.
//!
//! Deliberately a dumb pipe: it authenticates a connection, then moves text
//! frames between it and the frontend without reading them. Every decision about
//! what a frame MEANS lives in TypeScript, where the protocol and its bounded
//! parser are — if this file ever needs to understand a message, it is doing too
//! much.
//!
//! It binds `127.0.0.1` and nothing else. `0.0.0.0` would additionally put the
//! app behind the macOS firewall prompt, and there is no caller off this machine
//! this is meant to serve.

use std::{
    collections::HashMap,
    io,
    net::{Ipv4Addr, SocketAddr},
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc, Mutex,
    },
    time::Instant,
};

use futures_util::{SinkExt, StreamExt};
use tokio::{
    net::{TcpListener, TcpStream},
    sync::{mpsc, oneshot},
};
use tokio_tungstenite::tungstenite::{
    handshake::server::{ErrorResponse, Request, Response},
    http::{Response as HttpResponse, StatusCode},
    protocol::WebSocketConfig,
    Message,
};

use crate::auth::{Authenticated, PairingAuthority};

/// The address the bridge binds. Loopback, always — asserted by a test.
pub const BRIDGE_ADDRESS: Ipv4Addr = Ipv4Addr::LOCALHOST;

/// Longest frame accepted off the wire, matching the protocol's own limit.
const MAX_FRAME_BYTES: usize = 4 * 1024 * 1024;

/// The handshake query parameter carrying the pairing code or session token.
const KEY_PARAMETER: &str = "key";

/// Open connections, by the id the frontend was handed.
type Connections = Arc<Mutex<HashMap<String, mpsc::UnboundedSender<Message>>>>;

/// What the handshake callback learned, read back once it has run.
type HandshakeOutcome = Arc<Mutex<Option<(Authenticated, Option<String>)>>>;

/// One authenticated connection, as the frontend sees it.
#[derive(Debug, Clone)]
pub struct OpenedConnection {
    pub connection_id: String,
    pub session_token: String,
    /// `true` when a stored session token was presented rather than a new code.
    pub resumed: bool,
    /// What the caller claimed in `Origin`.
    ///
    /// RECORDED, never trusted. A plugin iframe sends `null`, and so does every
    /// sandboxed iframe on every website, so this can only ever be a breadcrumb
    /// in a log — the token above is the gate.
    pub origin: Option<String>,
}

/// Where the bridge reports what happened. A trait so the whole server is
/// testable without a Tauri application around it.
pub trait BridgeEvents: Send + Sync + 'static {
    fn opened(&self, connection: OpenedConnection);
    fn message(&self, connection_id: &str, frame: &str);
    fn closed(&self, connection_id: &str);
}

pub struct BridgeServer {
    port: u16,
    connections: Connections,
    shutdown: Option<oneshot::Sender<()>>,
}

impl BridgeServer {
    pub fn port(&self) -> u16 {
        self.port
    }

    /// Push one frame to an open connection. `false` when that connection is gone.
    pub fn send(&self, connection_id: &str, frame: String) -> bool {
        let connections = self.connections.lock().expect("bridge connections poisoned");
        connections
            .get(connection_id)
            .is_some_and(|sender| sender.send(Message::Text(frame.into())).is_ok())
    }

    /// Stop accepting and drop every open connection.
    pub fn stop(&mut self) {
        if let Some(shutdown) = self.shutdown.take() {
            let _ = shutdown.send(());
        }
        self.connections
            .lock()
            .expect("bridge connections poisoned")
            .clear();
    }
}

impl Drop for BridgeServer {
    fn drop(&mut self) {
        self.stop();
    }
}

/// Bind the loopback listener and start accepting.
///
/// `port` comes from the caller because the protocol publishes it: a client
/// carries only a pairing code between the two applications, so the address has
/// to be agreed in advance. Pass `0` for an ephemeral port — only tests do.
/// A taken port is an error, never a quiet move to another one.
pub async fn start<E: BridgeEvents>(
    events: Arc<E>,
    authority: Arc<Mutex<PairingAuthority>>,
    port: u16,
) -> io::Result<BridgeServer> {
    let listener = TcpListener::bind(SocketAddr::from((BRIDGE_ADDRESS, port))).await?;
    let port = listener.local_addr()?.port();
    let connections: Connections = Arc::new(Mutex::new(HashMap::new()));
    let (shutdown, mut shutdown_signal) = oneshot::channel();

    let accept_connections = Arc::clone(&connections);
    tokio::spawn(async move {
        let ids = AtomicU64::new(0);
        loop {
            let stream = tokio::select! {
                _ = &mut shutdown_signal => break,
                accepted = listener.accept() => match accepted {
                    Ok((stream, _peer)) => stream,
                    // A failed accept is one caller's problem, not the listener's.
                    Err(_) => continue,
                },
            };

            let connection_id = format!("bridge-{}", ids.fetch_add(1, Ordering::Relaxed));
            tokio::spawn(serve(
                stream,
                connection_id,
                Arc::clone(&events),
                Arc::clone(&authority),
                Arc::clone(&accept_connections),
            ));
        }
    });

    Ok(BridgeServer {
        port,
        connections,
        shutdown: Some(shutdown),
    })
}

fn query_value(query: Option<&str>, name: &str) -> Option<String> {
    query?.split('&').find_map(|pair| {
        let (key, value) = pair.split_once('=')?;
        (key == name).then(|| value.to_owned())
    })
}

fn unauthorized() -> ErrorResponse {
    HttpResponse::builder()
        .status(StatusCode::UNAUTHORIZED)
        .body(Some(
            "the local bridge needs a pairing code or a session token".to_owned(),
        ))
        .expect("a static unauthorized response is always well-formed")
}

// The refusal type is tungstenite's `ErrorResponse`, fixed by the handshake
// callback signature, so there is nothing here to box or shrink.
#[allow(clippy::result_large_err)]
async fn serve<E: BridgeEvents>(
    stream: TcpStream,
    connection_id: String,
    events: Arc<E>,
    authority: Arc<Mutex<PairingAuthority>>,
    connections: Connections,
) {
    let observed: HandshakeOutcome = Arc::new(Mutex::new(None));
    let observed_in_handshake = Arc::clone(&observed);

    // The gate sits in the HANDSHAKE, so a caller without a valid key never
    // reaches a WebSocket at all — it gets 401 and the socket closes.
    let handshake = move |request: &Request, response: Response| -> Result<Response, ErrorResponse> {
        let key = query_value(request.uri().query(), KEY_PARAMETER).unwrap_or_default();
        let origin = request
            .headers()
            .get("origin")
            .and_then(|value| value.to_str().ok())
            .map(str::to_owned);
        let authenticated = authority
            .lock()
            .expect("bridge authority poisoned")
            .authenticate(&key, Instant::now())
            .ok_or_else(unauthorized)?;
        *observed_in_handshake
            .lock()
            .expect("bridge handshake state poisoned") = Some((authenticated, origin));
        Ok(response)
    };

    let config = WebSocketConfig::default().max_message_size(Some(MAX_FRAME_BYTES));
    let Ok(socket) = tokio_tungstenite::accept_hdr_async_with_config(stream, handshake, Some(config)).await
    else {
        return;
    };
    let Some((authenticated, origin)) = observed
        .lock()
        .expect("bridge handshake state poisoned")
        .take()
    else {
        return;
    };

    let (mut writer, mut reader) = socket.split();
    let (outbound, mut outbound_rx) = mpsc::unbounded_channel::<Message>();
    connections
        .lock()
        .expect("bridge connections poisoned")
        .insert(connection_id.clone(), outbound);

    events.opened(OpenedConnection {
        connection_id: connection_id.clone(),
        session_token: authenticated.session_token().to_owned(),
        resumed: authenticated.resumed(),
        origin,
    });

    let writer_task = tokio::spawn(async move {
        while let Some(message) = outbound_rx.recv().await {
            if writer.send(message).await.is_err() {
                break;
            }
        }
    });

    while let Some(Ok(message)) = reader.next().await {
        match message {
            Message::Text(frame) => events.message(&connection_id, frame.as_str()),
            Message::Close(_) => break,
            // Binary, ping and pong carry nothing this protocol says anything in.
            _ => {}
        }
    }

    connections
        .lock()
        .expect("bridge connections poisoned")
        .remove(&connection_id);
    writer_task.abort();
    events.closed(&connection_id);
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio_tungstenite::tungstenite::client::IntoClientRequest;

    #[derive(Debug, PartialEq, Eq)]
    enum Observed {
        Opened {
            session_token: String,
            resumed: bool,
            origin: Option<String>,
        },
        Message(String),
        Closed,
    }

    /// A tokio channel, not `std::sync::mpsc`: these tests await on the recorder
    /// from inside the runtime, and a blocking `recv` there would park the very
    /// thread the accept loop needs to make progress on.
    struct Recorder(mpsc::UnboundedSender<Observed>);

    impl BridgeEvents for Recorder {
        fn opened(&self, connection: OpenedConnection) {
            let _ = self.0.send(Observed::Opened {
                session_token: connection.session_token,
                resumed: connection.resumed,
                origin: connection.origin,
            });
        }
        fn message(&self, _connection_id: &str, frame: &str) {
            let _ = self.0.send(Observed::Message(frame.to_owned()));
        }
        fn closed(&self, _connection_id: &str) {
            let _ = self.0.send(Observed::Closed);
        }
    }

    fn harness() -> (
        Arc<Recorder>,
        mpsc::UnboundedReceiver<Observed>,
        Arc<Mutex<PairingAuthority>>,
    ) {
        let (sender, receiver) = mpsc::unbounded_channel();
        (
            Arc::new(Recorder(sender)),
            receiver,
            Arc::new(Mutex::new(PairingAuthority::default())),
        )
    }

    /// Wait for the next reported event, failing the test rather than hanging.
    async fn next_event(observed: &mut mpsc::UnboundedReceiver<Observed>) -> Observed {
        tokio::time::timeout(std::time::Duration::from_secs(5), observed.recv())
            .await
            .expect("an event is reported before the deadline")
            .expect("the recorder is still connected")
    }

    async fn connect(
        port: u16,
        key: &str,
        origin: Option<&str>,
    ) -> Result<
        tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<TcpStream>>,
        tokio_tungstenite::tungstenite::Error,
    > {
        let mut request = format!("ws://127.0.0.1:{port}/?key={key}")
            .into_client_request()
            .expect("a loopback url is a valid request");
        if let Some(origin) = origin {
            request
                .headers_mut()
                .insert("origin", origin.parse().expect("a test origin header parses"));
        }
        let (socket, _response) = tokio_tungstenite::connect_async(request).await?;
        Ok(socket)
    }

    #[tokio::test]
    async fn binds_loopback_only() {
        let (events, _observed, authority) = harness();
        let server = start(events, authority, 0).await.expect("the bridge binds");

        assert!(BRIDGE_ADDRESS.is_loopback());
        // The port is real and reachable on loopback.
        assert!(server.port() > 0);
        assert!(TcpStream::connect((Ipv4Addr::LOCALHOST, server.port()))
            .await
            .is_ok());
    }

    #[tokio::test]
    async fn refuses_a_connection_without_a_valid_token() {
        let (events, mut observed, authority) = harness();
        let server = start(events, authority, 0).await.expect("the bridge binds");

        for key in ["", "guessed", "AAAAAA"] {
            let refused = connect(server.port(), key, None).await;
            assert!(refused.is_err(), "key {key:?} must not reach a WebSocket");
        }

        assert!(
            observed.try_recv().is_err(),
            "a refused caller must not be reported as an open connection"
        );
    }

    #[tokio::test]
    async fn accepts_a_pairing_code_then_the_token_it_minted() {
        let (events, mut observed, authority) = harness();
        let code = authority
            .lock()
            .expect("authority")
            .issue_code(Instant::now());
        let server = start(events, Arc::clone(&authority), 0)
            .await
            .expect("the bridge binds");

        let paired = connect(server.port(), &code, Some("null")).await;
        assert!(paired.is_ok(), "a live pairing code is accepted");

        let Observed::Opened {
            session_token,
            resumed,
            origin,
        } = next_event(&mut observed).await
        else {
            panic!("expected an open");
        };
        assert!(!resumed);
        // What a sandboxed iframe sends, and why the token is the gate.
        assert_eq!(origin.as_deref(), Some("null"));

        // The spent code is refused; the token it minted is not.
        assert!(connect(server.port(), &code, None).await.is_err());
        assert!(connect(server.port(), &session_token, None).await.is_ok());
    }

    #[tokio::test]
    async fn relays_frames_in_both_directions() {
        let (events, mut observed, authority) = harness();
        let code = authority
            .lock()
            .expect("authority")
            .issue_code(Instant::now());
        let server = start(events, Arc::clone(&authority), 0)
            .await
            .expect("the bridge binds");

        let mut client = connect(server.port(), &code, None)
            .await
            .expect("the client connects");
        let Observed::Opened { .. } = next_event(&mut observed).await else {
            panic!("expected an open");
        };

        client
            .send(Message::Text("{\"hello\":true}".into()))
            .await
            .expect("the client sends");
        assert_eq!(
            next_event(&mut observed).await,
            Observed::Message("{\"hello\":true}".to_owned())
        );

        // The connection id the frontend was handed is the one `send` takes.
        let connection_id = server
            .connections
            .lock()
            .expect("connections")
            .keys()
            .next()
            .cloned()
            .expect("one open connection");
        assert!(server.send(&connection_id, "{\"ack\":true}".to_owned()));
        assert_eq!(
            client.next().await.expect("a reply arrives").expect("a text frame"),
            Message::Text("{\"ack\":true}".into())
        );

        client.close(None).await.expect("the client closes");
        assert_eq!(next_event(&mut observed).await, Observed::Closed);
        assert!(!server.send(&connection_id, "{}".to_owned()), "a closed connection takes nothing");
    }

    #[tokio::test]
    async fn stopping_the_bridge_stops_accepting() {
        let (events, _observed, authority) = harness();
        let code = authority
            .lock()
            .expect("authority")
            .issue_code(Instant::now());
        let mut server = start(events, Arc::clone(&authority), 0)
            .await
            .expect("the bridge binds");
        let port = server.port();

        server.stop();
        authority.lock().expect("authority").clear();

        assert!(connect(port, &code, None).await.is_err());
    }
}
