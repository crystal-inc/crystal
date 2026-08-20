//! The local bridge: a loopback listener local clients connect to in order to
//! speak Crystal's local document API.
//!
//! The plugin owns the socket and the gate, and nothing else. It never parses a
//! frame — the protocol, its closed vocabulary and its bounded parser live in
//! TypeScript, so this crate cannot be the place a malformed message turns into
//! behaviour.
//!
//! Wire protocol (frontend ⇄ here):
//!   `local_bridge_start`                    — bind both loopback addresses on one port
//!   `local_bridge_stop`                     — stop accepting, drop every pairing
//!   `local_bridge_issue_pairing_code`       — mint a one-time code for the user
//!   `local_bridge_send { connectionId, frame }` — push one frame to a client
//!   event `local-bridge://open`    `{ connectionId, sessionToken, resumed, origin }`
//!   event `local-bridge://message` `{ connectionId, frame }`
//!   event `local-bridge://close`   `{ connectionId }`
//!   event `local-bridge://pairing-burned` `{ codesBurned, guesses }`

use std::sync::{Arc, Mutex};

use serde::Serialize;
use tauri::{
    plugin::{Builder, TauriPlugin},
    AppHandle, Emitter, Manager, Runtime, State,
};

mod auth;
mod server;

use auth::{BurnedPairing, PairingAuthority, PAIRING_CODE_TTL};
use server::{BridgeEvents, BridgeServer, OpenedConnection};

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct OpenEvent {
    connection_id: String,
    session_token: String,
    resumed: bool,
    /// Recorded for the log, never used as a gate — see `auth.rs`.
    origin: Option<String>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct MessageEvent {
    connection_id: String,
    frame: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct CloseEvent {
    connection_id: String,
}

/// A pairing window was cancelled because it ran out of guesses.
///
/// Crystal is the only place this can be said. The guesser gets a 401 that names
/// the burn, but a browser hands a failed WebSocket handshake to script as a
/// bare close with no body, so no client can be relied on to pass it back — and
/// the person who needs to hear it is the one watching Crystal, not the one
/// doing the guessing.
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct PairingBurnedEvent {
    codes_burned: usize,
    guesses: u32,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct BridgeStarted {
    port: u16,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct PairingCode {
    code: String,
    expires_in_ms: u64,
}

struct TauriEventSink<R: Runtime> {
    app: AppHandle<R>,
}

impl<R: Runtime> BridgeEvents for TauriEventSink<R> {
    fn opened(&self, connection: OpenedConnection) {
        let _ = self.app.emit(
            "local-bridge://open",
            OpenEvent {
                connection_id: connection.connection_id,
                session_token: connection.session_token,
                resumed: connection.resumed,
                origin: connection.origin,
            },
        );
    }

    fn message(&self, connection_id: &str, frame: &str) {
        let _ = self.app.emit(
            "local-bridge://message",
            MessageEvent {
                connection_id: connection_id.to_owned(),
                frame: frame.to_owned(),
            },
        );
    }

    fn closed(&self, connection_id: &str) {
        let _ = self.app.emit(
            "local-bridge://close",
            CloseEvent {
                connection_id: connection_id.to_owned(),
            },
        );
    }

    fn pairing_burned(&self, burned: BurnedPairing) {
        let _ = self.app.emit(
            "local-bridge://pairing-burned",
            PairingBurnedEvent {
                codes_burned: burned.codes_burned,
                guesses: burned.guesses,
            },
        );
    }
}

#[derive(Default)]
struct LocalBridgeState {
    authority: Arc<Mutex<PairingAuthority>>,
    server: Mutex<Option<BridgeServer>>,
}

impl LocalBridgeState {
    fn running_port(&self) -> Option<u16> {
        self.server
            .lock()
            .expect("local bridge state poisoned")
            .as_ref()
            .map(BridgeServer::port)
    }
}

/// Bind the loopback listeners, or report the port of the pair already running.
#[tauri::command]
async fn local_bridge_start<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, LocalBridgeState>,
    port: u16,
) -> Result<BridgeStarted, String> {
    if let Some(running) = state.running_port() {
        return Ok(BridgeStarted { port: running });
    }

    let authority = Arc::clone(&state.authority);
    let server = server::start(Arc::new(TauriEventSink { app }), authority, port)
        .await
        // The error already names the address and port it could not take, and on
        // the ephemeral path `port` here is still 0 — so restating it would be
        // noise at best and a contradiction at worst.
        .map_err(|error| format!("the local bridge could not start: {error}"))?;
    let port = server.port();
    *state.server.lock().expect("local bridge state poisoned") = Some(server);
    Ok(BridgeStarted { port })
}

/// Stop accepting and forget every pairing, so no token outlives the listener.
#[tauri::command]
fn local_bridge_stop(state: State<'_, LocalBridgeState>) -> Result<(), String> {
    if let Some(mut server) = state
        .server
        .lock()
        .expect("local bridge state poisoned")
        .take()
    {
        server.stop();
    }
    state
        .authority
        .lock()
        .expect("local bridge authority poisoned")
        .clear();
    Ok(())
}

/// Mint the short-lived one-time code the user reads out of Crystal.
#[tauri::command]
fn local_bridge_issue_pairing_code(
    state: State<'_, LocalBridgeState>,
) -> Result<PairingCode, String> {
    if state.running_port().is_none() {
        return Err("the local bridge is not running".to_owned());
    }
    let code = state
        .authority
        .lock()
        .expect("local bridge authority poisoned")
        .issue_code(std::time::Instant::now());
    Ok(PairingCode {
        code,
        expires_in_ms: u64::try_from(PAIRING_CODE_TTL.as_millis()).unwrap_or(u64::MAX),
    })
}

/// Push one frame to an open connection.
#[tauri::command]
fn local_bridge_send(
    state: State<'_, LocalBridgeState>,
    connection_id: String,
    frame: String,
) -> Result<(), String> {
    let server = state.server.lock().expect("local bridge state poisoned");
    let Some(server) = server.as_ref() else {
        return Err("the local bridge is not running".to_owned());
    };
    if server.send(&connection_id, frame) {
        Ok(())
    } else {
        Err(format!("connection \"{connection_id}\" is not open"))
    }
}

#[must_use]
pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("crystal-local-bridge")
        .setup(|app, _api| {
            app.manage(LocalBridgeState::default());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            local_bridge_start,
            local_bridge_stop,
            local_bridge_issue_pairing_code,
            local_bridge_send
        ])
        .build()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_fresh_state_is_not_listening() {
        let state = LocalBridgeState::default();
        assert_eq!(state.running_port(), None);
    }

    #[test]
    fn the_open_event_carries_the_origin_it_observed_without_gating_on_it() {
        let event = OpenEvent {
            connection_id: "bridge-0".to_owned(),
            session_token: "token".to_owned(),
            resumed: false,
            origin: Some("null".to_owned()),
        };

        assert_eq!(
            serde_json::to_value(event).expect("the open event serializes"),
            serde_json::json!({
                "connectionId": "bridge-0",
                "sessionToken": "token",
                "resumed": false,
                "origin": "null",
            })
        );
    }

    /// The burn has to arrive at the frontend in the shape the frontend reads,
    /// because this event is the only channel that can tell a user their code
    /// was cancelled rather than merely broken.
    #[test]
    fn the_burn_event_names_what_the_window_cost() {
        let event = PairingBurnedEvent {
            codes_burned: 1,
            guesses: auth::MAX_CODE_GUESSES_PER_WINDOW,
        };

        assert_eq!(
            serde_json::to_value(event).expect("the burn event serializes"),
            serde_json::json!({
                "codesBurned": 1,
                "guesses": auth::MAX_CODE_GUESSES_PER_WINDOW,
            })
        );
    }
}
