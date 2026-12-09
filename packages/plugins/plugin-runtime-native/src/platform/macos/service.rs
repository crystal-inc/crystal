//! The macOS XPC **service** — the `.xpc` helper's entry point.
//!
//! `run()` hands `xpc_main` a connection handler; each peer gets a per-connection
//! event handler that owns one session secret. The handshake:
//!
//! - first `authenticate` carrying a 32-byte secret binds the session and replies
//!   `accepted = true`; a second authenticate, or a wrong-length secret, replies
//!   `accepted = false`;
//! - `execute` requires the presented secret to equal the bound one, else replies
//!   the verbatim [`UNAUTHORIZED_JSON`] as `error`; otherwise it runs the request
//!   through [`execute_session_wire`] and replies the bytes as `response`.
//!
//! The guest runs IN-PROCESS here (a direct [`execute_session_wire`] call) — there
//! is no C ABI between the service and the engine.

use std::ffi::CStr;
use std::sync::Mutex;

use block2::RcBlock;

use super::sys::{
    Xpc, xpc_connection_resume, xpc_connection_send_message, xpc_connection_set_event_handler,
    xpc_connection_t, xpc_dictionary_create_reply, xpc_dictionary_get_data,
    xpc_dictionary_get_int64, xpc_dictionary_set_bool, xpc_dictionary_set_data, xpc_get_type,
    xpc_main, xpc_object_t, xpc_type_error,
};
use super::{
    KEY_ACCEPTED, KEY_ERROR, KEY_OP, KEY_REQUEST, KEY_RESPONSE, KEY_SECRET, OP_AUTHENTICATE,
    OP_EXECUTE, SECRET_LEN, UNAUTHORIZED_JSON,
};
use crate::execute_session_wire;

/// Run the XPC service loop. Never returns (drives the dispatch main loop).
pub fn run() -> ! {
    let connection_handler = RcBlock::new(|connection: xpc_connection_t| {
        // One secret per connection, bound on first authenticate. `Mutex` because
        // xpc may deliver a connection's events on different (serial) threads.
        let session: Mutex<Option<[u8; SECRET_LEN]>> = Mutex::new(None);
        let event_handler = RcBlock::new(move |event: xpc_object_t| {
            handle_event(connection, &session, event);
        });
        // SAFETY: `connection` is the live peer from xpc_main; the handler is copied
        // by libxpc for the connection's lifetime.
        unsafe {
            xpc_connection_set_event_handler(connection, &event_handler);
            xpc_connection_resume(connection);
        }
    });
    // SAFETY: the handler outlives the call (xpc_main never returns).
    unsafe { xpc_main(&connection_handler) }
}

fn handle_event(
    connection: xpc_connection_t,
    session: &Mutex<Option<[u8; SECRET_LEN]>>,
    event: xpc_object_t,
) {
    // Connection-error events (interruption / invalidation) carry the error type —
    // there is nothing to answer; the connection is tearing down.
    // SAFETY: `event` is a live object delivered to this handler.
    if unsafe { xpc_get_type(event) } == xpc_type_error() {
        return;
    }

    // SAFETY: reads on a live dictionary; a missing key yields 0 / null.
    match unsafe { xpc_dictionary_get_int64(event, KEY_OP.as_ptr()) } {
        OP_AUTHENTICATE => {
            let accepted = try_bind_session(session, event);
            reply(connection, event, |reply| {
                // SAFETY: `reply` is the owned reply dictionary.
                unsafe { xpc_dictionary_set_bool(reply, KEY_ACCEPTED.as_ptr(), accepted) };
            });
        }
        OP_EXECUTE => {
            if !session_matches(session, event) {
                reply(connection, event, |reply| {
                    // SAFETY: `reply` is owned; bytes live for the call.
                    unsafe {
                        xpc_dictionary_set_data(
                            reply,
                            KEY_ERROR.as_ptr(),
                            UNAUTHORIZED_JSON.as_ptr().cast(),
                            UNAUTHORIZED_JSON.len(),
                        );
                    }
                });
                return;
            }
            let response = execute_session_wire(&read_data(event, KEY_REQUEST));
            reply(connection, event, |reply| {
                // SAFETY: `reply` is owned; `response` lives for the call.
                unsafe {
                    xpc_dictionary_set_data(
                        reply,
                        KEY_RESPONSE.as_ptr(),
                        response.as_ptr().cast(),
                        response.len(),
                    );
                }
            });
        }
        // Unknown op — no reply.
        _ => {}
    }
}

/// Bind the session secret on first authenticate. Returns whether it was accepted.
fn try_bind_session(session: &Mutex<Option<[u8; SECRET_LEN]>>, event: xpc_object_t) -> bool {
    let mut guard = session.lock().expect("session mutex poisoned");
    if guard.is_some() {
        return false; // already bound — reject a second authenticate
    }
    match read_secret(event) {
        Some(secret) => {
            *guard = Some(secret);
            true
        }
        None => false, // wrong-length / missing secret
    }
}

/// Whether the presented execute secret equals the bound session secret.
fn session_matches(session: &Mutex<Option<[u8; SECRET_LEN]>>, event: xpc_object_t) -> bool {
    let guard = session.lock().expect("session mutex poisoned");
    matches!((guard.as_ref(), read_secret(event)), (Some(bound), Some(presented)) if *bound == presented)
}

/// Read a 32-byte secret from `key = "secret"`, or `None` if absent / wrong length.
fn read_secret(event: xpc_object_t) -> Option<[u8; SECRET_LEN]> {
    let mut length = 0usize;
    // SAFETY: reads on a live dictionary; `length` is written by libxpc.
    let ptr = unsafe { xpc_dictionary_get_data(event, KEY_SECRET.as_ptr(), &mut length) };
    if ptr.is_null() || length != SECRET_LEN {
        return None;
    }
    let mut secret = [0u8; SECRET_LEN];
    // SAFETY: libxpc guarantees `length` readable bytes at `ptr`.
    unsafe { std::ptr::copy_nonoverlapping(ptr.cast::<u8>(), secret.as_mut_ptr(), SECRET_LEN) };
    Some(secret)
}

/// Read the bytes at `key` (empty vec if absent / empty).
fn read_data(event: xpc_object_t, key: &CStr) -> Vec<u8> {
    let mut length = 0usize;
    // SAFETY: reads on a live dictionary; `length` is written by libxpc.
    let ptr = unsafe { xpc_dictionary_get_data(event, key.as_ptr(), &mut length) };
    if ptr.is_null() || length == 0 {
        return Vec::new();
    }
    // SAFETY: libxpc guarantees `length` readable bytes at `ptr` for this call.
    unsafe { std::slice::from_raw_parts(ptr.cast::<u8>(), length) }.to_vec()
}

/// Build a reply dictionary tied to `event`, let `fill` populate it, and send it
/// back to the peer.
fn reply(connection: xpc_connection_t, event: xpc_object_t, fill: impl FnOnce(xpc_object_t)) {
    // SAFETY: `event` is a live request dictionary; the reply is owned (`+1`).
    let Some(reply) = (unsafe { Xpc::from_owned(xpc_dictionary_create_reply(event)) }) else {
        return;
    };
    fill(reply.as_ptr());
    // SAFETY: sending an owned reply on the live peer connection.
    unsafe { xpc_connection_send_message(connection, reply.as_ptr()) };
    // `reply` drops here → xpc_release.
}
