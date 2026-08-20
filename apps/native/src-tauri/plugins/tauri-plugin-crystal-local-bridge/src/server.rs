//! The loopback listener.
//!
//! Deliberately a dumb pipe: it authenticates a connection, then moves text
//! frames between it and the frontend without reading them. Every decision about
//! what a frame MEANS lives in TypeScript, where the protocol and its bounded
//! parser are — if this file ever needs to understand a message, it is doing too
//! much.
//!
//! It binds both loopback addresses — `127.0.0.1` and `::1` — and nothing else.
//! Both, because a client is granted the bridge by NAME: `localhost`, which on
//! macOS resolves to `::1` first, and a plugin may only connect to what its
//! manifest granted. Nothing else, because `0.0.0.0` / `::` are every interface
//! rather than loopback: they would put the app behind the macOS firewall prompt
//! and expose a port there is no caller off this machine to serve.

use std::{
    collections::HashMap,
    io,
    net::{Ipv4Addr, Ipv6Addr, SocketAddr},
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

use crate::auth::{Authenticated, BurnedPairing, PairingAuthority, Refusal};

/// The IPv4 address the bridge binds. Loopback, always — asserted by a test.
pub const BRIDGE_ADDRESS_V4: Ipv4Addr = Ipv4Addr::LOCALHOST;

/// The IPv6 address the bridge binds, on the same port. Loopback, always —
/// asserted by a test.
pub const BRIDGE_ADDRESS_V6: Ipv6Addr = Ipv6Addr::LOCALHOST;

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
    /// A pairing window ran out of guesses and its codes were cancelled.
    ///
    /// This is the only route by which Crystal can learn it happened. The 401
    /// the guesser receives names the burn too, but a browser hands a failed
    /// WebSocket handshake to script as a bare close — the body is unreadable
    /// there — so a client cannot relay this even when it wants to. Refusals
    /// are never silent, and for this one the frontend is where it is said.
    fn pairing_burned(&self, burned: BurnedPairing);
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

/// Bind both loopback listeners, on one port.
///
/// IPv4 goes first because it is the one that may be handed an ephemeral port:
/// whatever it lands on is then the port IPv6 must take too, so the single port
/// the protocol publishes is true of both families. Binding both to `0` would
/// yield two different ports and make that published port a half-truth.
///
/// A failed IPv6 bind fails the whole start, dropping the IPv4 listener with it.
/// Keeping the half that bound would leave the bridge up on one family only, and
/// since `localhost` resolves per client, whether a client reached it would be
/// luck — the exact non-determinism binding both exists to remove. Better to
/// refuse loudly at startup, where the caller already surfaces the error.
///
/// Every failure here names the address it could not take, so this is the only
/// layer that has to phrase one — the caller adds no addressing of its own. The
/// `kind()` of the underlying error is carried through, so `AddrInUse` stays
/// matchable; only the raw OS number is lost, and no caller reads it.
///
/// Returns the port both listeners share, so the caller does not ask again.
async fn bind_loopback_pair(port: u16) -> io::Result<(TcpListener, TcpListener, u16)> {
    let v4 = TcpListener::bind(SocketAddr::from((BRIDGE_ADDRESS_V4, port)))
        .await
        .map_err(|error| {
            io::Error::new(
                error.kind(),
                format!("could not bind {BRIDGE_ADDRESS_V4}:{port} ({error})"),
            )
        })?;
    let port = v4.local_addr()?.port();
    let v6 = TcpListener::bind(SocketAddr::from((BRIDGE_ADDRESS_V6, port)))
        .await
        .map_err(|error| {
            io::Error::new(
                error.kind(),
                format!(
                    "bound {BRIDGE_ADDRESS_V4}:{port} but not [{BRIDGE_ADDRESS_V6}]:{port} ({error}); \
                     a client resolving localhost to ::1 would be refused, so neither is kept"
                ),
            )
        })?;
    Ok((v4, v6, port))
}

/// Bind the loopback listeners and start accepting.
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
    let (v4, v6, port) = bind_loopback_pair(port).await?;
    let connections: Connections = Arc::new(Mutex::new(HashMap::new()));
    let (shutdown, mut shutdown_signal) = oneshot::channel();

    let accept_connections = Arc::clone(&connections);
    tokio::spawn(async move {
        // One loop over both listeners, so the two families share the shutdown
        // signal and the connection-id sequence — a caller is one connection
        // here regardless of the address it came in on. Breaking out drops both
        // listeners together, which is what stops accepting.
        //
        // Two facts make selecting over three branches safe. `select!` polls
        // them in RANDOM order, so neither family starves the other and neither
        // drowns the shutdown; and `TcpListener::accept` is cancel-safe, so the
        // losing branch's dropped future costs nothing — no connection is
        // consumed by a poll that did not win.
        let ids = AtomicU64::new(0);
        loop {
            // A failed accept is one caller's problem, not the listener's, on
            // either family.
            let stream = tokio::select! {
                _ = &mut shutdown_signal => break,
                accepted = v4.accept() => match accepted {
                    Ok((stream, _peer)) => stream,
                    Err(_) => continue,
                },
                accepted = v6.accept() => match accepted {
                    Ok((stream, _peer)) => stream,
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

/// The 401 a refused caller receives, saying which refusal it was.
///
/// A browser cannot read this — a failed WebSocket handshake reaches script as a
/// close with no body — so it is not the channel that tells the user anything.
/// It is here because a refusal that does not name itself is one somebody has to
/// guess at later, and `curl` and a non-browser client both read it.
fn unauthorized(refusal: &Refusal) -> ErrorResponse {
    let reason = match refusal {
        Refusal::Unknown => "the local bridge needs a pairing code or a session token",
        Refusal::CodesBurned(_) => {
            "too many wrong pairing codes; this one has been cancelled — ask Crystal for a new one"
        }
    };
    HttpResponse::builder()
        .status(StatusCode::UNAUTHORIZED)
        .body(Some(reason.to_owned()))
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
    let events_in_handshake = Arc::clone(&events);

    // The gate sits in the HANDSHAKE, so a caller without a valid key never
    // reaches a WebSocket at all — it gets 401 and the socket closes.
    let handshake = move |request: &Request, response: Response| -> Result<Response, ErrorResponse> {
        let key = query_value(request.uri().query(), KEY_PARAMETER).unwrap_or_default();
        let origin = request
            .headers()
            .get("origin")
            .and_then(|value| value.to_str().ok())
            .map(str::to_owned);
        // The lock is scoped to the check alone. Reporting a burn reaches the
        // frontend, and holding the gate's mutex across that would let one
        // caller's event delivery stall every other caller's handshake.
        let checked = {
            let mut authority = authority.lock().expect("bridge authority poisoned");
            authority.authenticate(&key, Instant::now())
        };
        let authenticated = match checked {
            Ok(authenticated) => authenticated,
            Err(refusal) => {
                if let Refusal::CodesBurned(burned) = &refusal {
                    events_in_handshake.pairing_burned(burned.clone());
                }
                return Err(unauthorized(&refusal));
            }
        };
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
    use crate::auth::MAX_CODE_GUESSES_PER_WINDOW;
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
        PairingBurned(BurnedPairing),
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
        fn pairing_burned(&self, burned: BurnedPairing) {
            let _ = self.0.send(Observed::PairingBurned(burned));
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
        connect_to("127.0.0.1", port, key, origin).await
    }

    /// Dial one named loopback host. IPv6 literals arrive bracketed, as a URL
    /// wants them — `[::1]`, never a bare `::1`.
    async fn connect_to(
        host: &str,
        port: u16,
        key: &str,
        origin: Option<&str>,
    ) -> Result<
        tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<TcpStream>>,
        tokio_tungstenite::tungstenite::Error,
    > {
        let mut request = format!("ws://{host}:{port}/?key={key}")
            .into_client_request()
            .expect("a loopback url is a valid request");
        if let Some(origin) = origin {
            request
                .headers_mut()
                .insert("origin", origin.parse().expect("a test origin header parses"));
        }
        // Bounded, because a listener that is bound but never `accept`ed leaves
        // the handshake waiting forever: that has to read as a failed dial, not
        // as a hung test.
        let dialled = tokio::time::timeout(
            std::time::Duration::from_secs(5),
            tokio_tungstenite::connect_async(request),
        )
        .await
        .map_err(|_elapsed| {
            tokio_tungstenite::tungstenite::Error::Io(io::ErrorKind::TimedOut.into())
        })?;
        let (socket, _response) = dialled?;
        Ok(socket)
    }

    #[tokio::test]
    async fn binds_loopback_only() {
        let (events, _observed, authority) = harness();
        let server = start(events, authority, 0).await.expect("the bridge binds");

        assert!(BRIDGE_ADDRESS_V4.is_loopback());
        assert!(BRIDGE_ADDRESS_V6.is_loopback());
        // The port is real and reachable on both loopback addresses. Reachable
        // is all a bare TCP dial can show — a bound listener answers one even if
        // nothing ever accepts it — so that a client is really SERVED on either
        // address is `accepts_a_client_on_either_loopback_address`'s claim.
        assert!(server.port() > 0);
        assert!(TcpStream::connect((Ipv4Addr::LOCALHOST, server.port()))
            .await
            .is_ok());
        assert!(TcpStream::connect((Ipv6Addr::LOCALHOST, server.port()))
            .await
            .is_ok());
    }

    /// The ephemeral-port path: the port the caller is handed has to be the port
    /// BOTH listeners are on, or the one number the protocol publishes is wrong
    /// for half the clients that use it.
    #[tokio::test]
    async fn binds_both_loopback_families_on_one_port() {
        let (v4, v6, published) = bind_loopback_pair(0)
            .await
            .expect("both loopback listeners bind");
        let v4_address = v4.local_addr().expect("the ipv4 listener has an address");
        let v6_address = v6.local_addr().expect("the ipv6 listener has an address");

        assert!(v4_address.is_ipv4(), "{v4_address} is not IPv4");
        assert!(v6_address.is_ipv6(), "{v6_address} is not IPv6");
        assert!(v4_address.ip().is_loopback(), "{v4_address} is not loopback");
        assert!(v6_address.ip().is_loopback(), "{v6_address} is not loopback");
        assert_ne!(published, 0, "an ephemeral bind resolves to a real port");
        // The number the caller publishes is the number BOTH sockets are on.
        assert_eq!(v4_address.port(), published, "ipv4 is not on the published port");
        assert_eq!(v6_address.port(), published, "ipv6 is not on the published port");
    }

    /// The other order. Nothing is half-bound when IPv4 itself is taken, but the
    /// refusal still has to say which address it was — this crate is the only
    /// layer that knows, so `local_bridge_start` can pass the error straight on.
    #[tokio::test]
    async fn refuses_to_start_when_the_ipv4_address_is_taken() {
        let held = TcpListener::bind(SocketAddr::from((Ipv4Addr::LOCALHOST, 0)))
            .await
            .expect("an ephemeral ipv4 loopback port is available");
        let port = held
            .local_addr()
            .expect("the held listener has an address")
            .port();

        let refused = bind_loopback_pair(port)
            .await
            .expect_err("the ipv4 half is taken, so the pair must not bind");

        let reported = refused.to_string();
        assert!(
            reported.contains("127.0.0.1") && reported.contains(&port.to_string()),
            "the refusal must name the address it could not take, got {reported}"
        );
        drop(held);
    }

    /// A bridge up on one family only is a coin flip per client, so a second
    /// bind that fails takes the first down with it — loudly, and by name.
    #[tokio::test]
    async fn refuses_to_start_on_one_family_when_the_other_is_taken() {
        let (held, port) = hold_ipv6_loopback_port().await;

        let refused = bind_loopback_pair(port)
            .await
            .expect_err("the ipv6 half is taken, so the pair must not bind");

        let reported = refused.to_string();
        assert!(
            reported.contains("::1") && reported.contains(&port.to_string()),
            "the refusal must name the address it could not take, got {reported}"
        );
        assert!(
            TcpStream::connect((Ipv4Addr::LOCALHOST, port)).await.is_err(),
            "the half that did bind must not be left listening"
        );
        drop(held);
    }

    /// Take `[::1]:port` on a port whose IPv4 twin is free, so a test can force
    /// the SECOND bind to fail rather than the first.
    async fn hold_ipv6_loopback_port() -> (TcpListener, u16) {
        for _ in 0..20 {
            let held = TcpListener::bind(SocketAddr::from((Ipv6Addr::LOCALHOST, 0)))
                .await
                .expect("an ephemeral ipv6 loopback port is available");
            let port = held.local_addr().expect("the held listener has an address").port();
            // Probe and release: the IPv4 twin has to be free, or the pair would
            // fail on the first bind and this test would prove nothing.
            if let Ok(probe) = TcpListener::bind(SocketAddr::from((Ipv4Addr::LOCALHOST, port))).await {
                drop(probe);
                return (held, port);
            }
        }
        panic!("no port found where ::1 is taken and 127.0.0.1 is free");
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

    /// Guessing in parallel must not buy more guesses than guessing in turn.
    ///
    /// This is the shape the obvious wrong answer cannot see. A counter kept per
    /// CONNECTION would give every socket below its own budget — and since the
    /// gate lives in the handshake, one socket is one attempt, so such a counter
    /// could never reach a second attempt to count. A page dialling a loopback
    /// port is not limited to one socket, which is why the budget belongs to the
    /// pairing window and is reached through the one lock every caller shares.
    ///
    /// Driven, not asserted: the real code is presented at the end, and the test
    /// only passes because it is refused.
    #[tokio::test(flavor = "multi_thread")]
    async fn concurrent_guesses_across_many_sockets_cannot_outrun_the_limit() {
        let (events, mut observed, authority) = harness();
        let code = authority
            .lock()
            .expect("authority")
            .issue_code(Instant::now());
        let server = start(events, Arc::clone(&authority), 0)
            .await
            .expect("the bridge binds");
        let port = server.port();

        // Held at a barrier and released together, so the guesses genuinely race
        // rather than merely being written next to each other.
        let guesses = crate::auth::wrong_codes(MAX_CODE_GUESSES_PER_WINDOW as usize, &code);
        let released = Arc::new(tokio::sync::Barrier::new(guesses.len()));
        let dials: Vec<_> = guesses
            .into_iter()
            .map(|guess| {
                let released = Arc::clone(&released);
                tokio::spawn(async move {
                    released.wait().await;
                    connect(port, &guess, None).await.is_err()
                })
            })
            .collect();

        for dial in dials {
            assert!(
                dial.await.expect("the guessing dial finishes"),
                "a wrong code must never reach a WebSocket"
            );
        }

        // What the brute force ACHIEVED comes first deliberately: give every
        // socket its own budget and this is the line that stops the test, with
        // the guessing run holding a live pairing.
        assert!(
            connect(port, &code, None).await.is_err(),
            "the real code must be worthless once concurrent guessing has burned the window"
        );
        // And Crystal is told, so a user whose window was attacked is not left
        // with a code that stopped working for no reason they can see.
        assert_eq!(
            next_event(&mut observed).await,
            Observed::PairingBurned(BurnedPairing {
                codes_burned: 1,
                guesses: MAX_CODE_GUESSES_PER_WINDOW,
            })
        );
    }

    /// The other half of the same rule: a person who gets it wrong on the way to
    /// getting it right keeps their pairing.
    #[tokio::test]
    async fn a_client_that_mistypes_short_of_the_cap_still_pairs() {
        let (events, mut observed, authority) = harness();
        let code = authority
            .lock()
            .expect("authority")
            .issue_code(Instant::now());
        let server = start(events, Arc::clone(&authority), 0)
            .await
            .expect("the bridge binds");

        for guess in crate::auth::wrong_codes(MAX_CODE_GUESSES_PER_WINDOW as usize - 1, &code) {
            assert!(connect(server.port(), &guess, None).await.is_err());
        }

        assert!(
            connect(server.port(), &code, None).await.is_ok(),
            "a code must survive every mistype short of the cap"
        );
        let Observed::Opened { .. } = next_event(&mut observed).await else {
            panic!("expected the pairing to open");
        };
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

    /// The manifest a plugin is granted names `localhost`, not an address, and
    /// on macOS that resolves to `::1` before `127.0.0.1`. Whichever family the
    /// client happens to pick has to be answered on the one published port.
    #[tokio::test]
    async fn accepts_a_client_on_either_loopback_address() {
        let (events, mut observed, authority) = harness();
        let server = start(events, Arc::clone(&authority), 0)
            .await
            .expect("the bridge binds");

        // Held open together, so the two are concurrent connections rather than
        // one socket reused — and so no close lands between the two opens.
        let mut clients = Vec::new();
        for host in ["127.0.0.1", "[::1]"] {
            let code = authority
                .lock()
                .expect("authority")
                .issue_code(Instant::now());

            let paired = connect_to(host, server.port(), &code, None).await;
            match paired {
                Ok(client) => clients.push(client),
                Err(error) => panic!("{host} must answer on the published port, got {error}"),
            }
            let Observed::Opened { .. } = next_event(&mut observed).await else {
                panic!("expected an open from {host}");
            };
        }

        assert_eq!(
            server.connections.lock().expect("connections").len(),
            2,
            "both loopback families reach the same bridge"
        );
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
        // Both listeners go, not just the one the client above happened to use.
        assert_both_loopback_addresses_refuse(port).await;
    }

    async fn assert_both_loopback_addresses_refuse(port: u16) {
        for address in [
            SocketAddr::from((Ipv4Addr::LOCALHOST, port)),
            SocketAddr::from((Ipv6Addr::LOCALHOST, port)),
        ] {
            assert_refuses(address).await;
        }
    }

    /// Longest a stopped listener is given to actually close, and the most dials
    /// spent finding out. `stop()` only signals the accept loop — the sockets
    /// close when that loop is next polled and drops them — so asserting on the
    /// first dial would race the runtime rather than the behaviour.
    ///
    /// The CAP is what keeps the assertion honest. A listener nobody accepts
    /// from still completes a connect until its backlog fills, so an unbounded
    /// retry would eventually read a full backlog as refusal and let a listener
    /// that outlived the shutdown pass for a closed one. Ten dials is far below
    /// any listen backlog, so a listener that is still up answers every one.
    const REFUSAL_ATTEMPTS: usize = 10;
    const REFUSAL_GRACE: std::time::Duration = std::time::Duration::from_millis(20);

    async fn assert_refuses(address: SocketAddr) {
        for _ in 0..REFUSAL_ATTEMPTS {
            if TcpStream::connect(address).await.is_err() {
                return;
            }
            tokio::time::sleep(REFUSAL_GRACE).await;
        }
        panic!(
            "{address} answered all {REFUSAL_ATTEMPTS} dials after the bridge stopped, \
             so its listener outlived the shutdown"
        );
    }
}
