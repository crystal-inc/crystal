//! The macOS XPC **client** — the host app's safe handle to the `.xpc` service.
//!
//! [`XpcPluginClient::connect`] opens a connection to the service named by
//! [`XpcHostConfig::service_name`], PINS the peer's code signature
//! (`XpcHostConfig::code_signing_requirement`, enforced by the kernel before any
//! message is delivered), and installs an event handler that marks the client dead
//! on interruption/invalidation. `authenticate` and `execute` send one request each
//! and block up to `timeout` for the reply (async send + a condvar, so a wedged
//! service can't hang the caller — the guest's own limits bound execution time).
//!
//! The one app-specific value — the service bundle id — arrives via [`XpcHostConfig`];
//! nothing here hard-codes an app identity.

use std::ffi::{CStr, CString};
use std::ptr::{self, NonNull};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::time::Duration;

use block2::RcBlock;

use super::sys::{
    Xpc, dispatch_get_global_queue, xpc_connection_cancel, xpc_connection_create,
    xpc_connection_resume, xpc_connection_send_message_with_reply,
    xpc_connection_set_event_handler, xpc_connection_set_peer_code_signing_requirement,
    xpc_connection_t, xpc_dictionary_create, xpc_dictionary_get_bool, xpc_dictionary_get_data,
    xpc_dictionary_set_data, xpc_dictionary_set_int64, xpc_get_type, xpc_object_t, xpc_release,
    xpc_retain, xpc_type_error,
};
use super::{
    KEY_ACCEPTED, KEY_ERROR, KEY_OP, KEY_REQUEST, KEY_RESPONSE, KEY_SECRET, OP_AUTHENTICATE,
    OP_EXECUTE, SECRET_LEN,
};

/// Identifies the XPC service to connect to. Both fields are app-supplied — the
/// service's bundle id and the code-signing requirement its binary must satisfy.
#[derive(Debug, Clone)]
pub struct XpcHostConfig {
    /// The `.xpc` service's `CFBundleIdentifier` (e.g. `"com.example.app.plugin-host"`).
    pub service_name: String,
    /// A code-signing requirement string the peer must satisfy (e.g.
    /// `r#"identifier "com.example.app.plugin-host""#`).
    pub code_signing_requirement: String,
}

/// Why a connection could not be established.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ConnectError {
    /// The config could not be turned into a valid connection request.
    InvalidConfig(String),
    /// The code-signing requirement was rejected by libxpc.
    CodeSigningRequirement(String),
}

/// The outcome of an [`XpcPluginClient::authenticate`] handshake.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AuthResult {
    /// The service bound this session's secret.
    Accepted,
    /// The service refused the secret (already bound, or wrong shape).
    Rejected,
    /// The connection is dead (interrupted/invalidated) or the reply timed out.
    Closed,
}

/// Why an [`XpcPluginClient::execute`] call failed.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ExecFailure {
    /// The service replied with an authorization error (session not authenticated).
    Unauthorized,
    /// The reply carried neither a response nor an error body.
    Malformed,
    /// The connection is dead or the reply timed out.
    Closed,
}

/// A live connection to the XPC plugin host.
pub struct XpcPluginClient {
    connection: xpc_connection_t,
    alive: Arc<AtomicBool>,
}

// SAFETY: an xpc connection is internally thread-safe; the handle carries only that
// pointer plus an `Arc<AtomicBool>`. The Tauri command that owns it may move it
// across threads/await points.
unsafe impl Send for XpcPluginClient {}

impl XpcPluginClient {
    /// Open + resume a connection to the configured service, pinning its signature.
    pub fn connect(config: &XpcHostConfig) -> Result<Self, ConnectError> {
        let name = CString::new(config.service_name.as_bytes())
            .map_err(|_| ConnectError::InvalidConfig("service name contains a NUL byte".into()))?;
        let requirement =
            CString::new(config.code_signing_requirement.as_bytes()).map_err(|_| {
                ConnectError::InvalidConfig("code-signing requirement contains a NUL byte".into())
            })?;

        // SAFETY: `name` outlives the call; a NULL target queue selects the default.
        let connection = unsafe { xpc_connection_create(name.as_ptr(), ptr::null_mut()) };
        let connection = NonNull::new(connection)
            .ok_or_else(|| {
                ConnectError::InvalidConfig("could not create the XPC connection".into())
            })?
            .as_ptr();

        // SAFETY: `requirement` outlives the call.
        let rc = unsafe {
            xpc_connection_set_peer_code_signing_requirement(connection, requirement.as_ptr())
        };
        if rc != 0 {
            // SAFETY: the freshly-created connection is owned here; released once.
            unsafe {
                xpc_connection_cancel(connection);
                xpc_release(connection);
            }
            return Err(ConnectError::CodeSigningRequirement(format!(
                "libxpc rejected the requirement (code {rc})"
            )));
        }

        let alive = Arc::new(AtomicBool::new(true));
        let alive_for_handler = Arc::clone(&alive);
        let event_handler = RcBlock::new(move |event: xpc_object_t| {
            // Any connection-level error object (interrupted / invalid) is terminal.
            // SAFETY: `event` is a live object delivered to this handler.
            if unsafe { xpc_get_type(event) } == xpc_type_error() {
                alive_for_handler.store(false, Ordering::SeqCst);
            }
        });
        // SAFETY: libxpc copies the handler; the connection is live.
        unsafe {
            xpc_connection_set_event_handler(connection, &event_handler);
            xpc_connection_resume(connection);
        }

        Ok(Self { connection, alive })
    }

    /// Whether the connection is still usable.
    pub fn is_alive(&self) -> bool {
        self.alive.load(Ordering::SeqCst)
    }

    /// Mark the client dead and cancel the connection. Idempotent; the underlying
    /// object is released on drop.
    pub fn invalidate(&self) {
        self.alive.store(false, Ordering::SeqCst);
        // SAFETY: cancelling a live-or-already-cancelled connection is sound.
        unsafe { xpc_connection_cancel(self.connection) };
    }

    /// Bind this session's secret on the service.
    pub fn authenticate(&self, secret: &[u8; SECRET_LEN], timeout: Duration) -> AuthResult {
        match self.call(timeout, |message| {
            // SAFETY: `message` is the owned request; `secret` lives for the call.
            unsafe {
                xpc_dictionary_set_int64(message, KEY_OP.as_ptr(), OP_AUTHENTICATE);
                xpc_dictionary_set_data(
                    message,
                    KEY_SECRET.as_ptr(),
                    secret.as_ptr().cast(),
                    SECRET_LEN,
                );
            }
        }) {
            Ok(reply) => {
                // SAFETY: `reply` is a live dictionary owned by `Xpc`.
                if unsafe { xpc_dictionary_get_bool(reply.as_ptr(), KEY_ACCEPTED.as_ptr()) } {
                    AuthResult::Accepted
                } else {
                    AuthResult::Rejected
                }
            }
            Err(CallFailure::Closed) => AuthResult::Closed,
        }
    }

    /// Run one guest wire request on the authenticated session.
    pub fn execute(
        &self,
        secret: &[u8; SECRET_LEN],
        request: &[u8],
        timeout: Duration,
    ) -> Result<Vec<u8>, ExecFailure> {
        let reply = self
            .call(timeout, |message| {
                // SAFETY: `message` is owned; `secret` and `request` live for the call.
                unsafe {
                    xpc_dictionary_set_int64(message, KEY_OP.as_ptr(), OP_EXECUTE);
                    xpc_dictionary_set_data(
                        message,
                        KEY_SECRET.as_ptr(),
                        secret.as_ptr().cast(),
                        SECRET_LEN,
                    );
                    xpc_dictionary_set_data(
                        message,
                        KEY_REQUEST.as_ptr(),
                        request.as_ptr().cast(),
                        request.len(),
                    );
                }
            })
            .map_err(|CallFailure::Closed| ExecFailure::Closed)?;

        if let Some(response) = read_data(reply.as_ptr(), KEY_RESPONSE) {
            Ok(response)
        } else if read_data(reply.as_ptr(), KEY_ERROR).is_some() {
            Err(ExecFailure::Unauthorized)
        } else {
            Err(ExecFailure::Malformed)
        }
    }

    /// Send one message and block up to `timeout` for its reply.
    fn call(
        &self,
        timeout: Duration,
        build: impl FnOnce(xpc_object_t),
    ) -> Result<Xpc, CallFailure> {
        if !self.is_alive() {
            return Err(CallFailure::Closed);
        }
        // SAFETY: an empty dictionary is `+1` owned; released via `Xpc`.
        let Some(message) =
            (unsafe { Xpc::from_owned(xpc_dictionary_create(ptr::null(), ptr::null(), 0)) })
        else {
            return Err(CallFailure::Closed);
        };
        build(message.as_ptr());

        let shared = Arc::new((Mutex::new(Slot::Pending), Condvar::new()));
        let shared_for_reply = Arc::clone(&shared);
        let reply_handler = RcBlock::new(move |reply: xpc_object_t| {
            let (lock, condvar) = &*shared_for_reply;
            let mut slot = lock.lock().expect("reply mutex poisoned");
            if matches!(*slot, Slot::Taken) {
                return; // the caller already gave up; drop the borrowed reply
            }
            // SAFETY: `reply` is a live object; on failure it is the error sentinel.
            *slot = if unsafe { xpc_get_type(reply) } == xpc_type_error() {
                Slot::Failed
            } else {
                // Retain the reply so it outlives this callback.
                match unsafe { Xpc::from_owned(xpc_retain(reply)) } {
                    Some(owned) => Slot::Ready(owned),
                    None => Slot::Failed,
                }
            };
            condvar.notify_one();
        });

        // SAFETY: message + handler are live; libxpc copies the handler; the reply
        // queue is a process-wide global.
        unsafe {
            xpc_connection_send_message_with_reply(
                self.connection,
                message.as_ptr(),
                dispatch_get_global_queue(0, 0),
                &reply_handler,
            );
        }

        let (lock, condvar) = &*shared;
        let slot = lock.lock().expect("reply mutex poisoned");
        let (mut slot, _timed_out) = condvar
            .wait_timeout_while(slot, timeout, |slot| matches!(slot, Slot::Pending))
            .expect("reply mutex poisoned");
        // The slot is the source of truth (a reply landing exactly at the deadline
        // still counts). `Taken` also tells a late callback to drop its reply.
        match std::mem::replace(&mut *slot, Slot::Taken) {
            Slot::Ready(reply) => Ok(reply),
            Slot::Failed => {
                drop(slot);
                self.alive.store(false, Ordering::SeqCst);
                Err(CallFailure::Closed)
            }
            Slot::Pending => {
                drop(slot);
                self.invalidate();
                Err(CallFailure::Closed)
            }
            Slot::Taken => unreachable!("only this waiter transitions out of the slot"),
        }
    }
}

impl Drop for XpcPluginClient {
    fn drop(&mut self) {
        // SAFETY: the connection is owned by this handle; cancelled + released once.
        unsafe {
            xpc_connection_cancel(self.connection);
            xpc_release(self.connection);
        }
    }
}

/// The single failure mode of an in-flight call (kept internal; public methods map
/// it to their own richer outcomes).
enum CallFailure {
    Closed,
}

/// Pending → the waiter's decision. `Taken` is set by whichever side resolves first.
enum Slot {
    Pending,
    Ready(Xpc),
    Failed,
    Taken,
}

/// Read the bytes at `key`, or `None` if the key is absent.
fn read_data(dictionary: xpc_object_t, key: &CStr) -> Option<Vec<u8>> {
    let mut length = 0usize;
    // SAFETY: reads on a live dictionary; `length` is written by libxpc.
    let ptr = unsafe { xpc_dictionary_get_data(dictionary, key.as_ptr(), &mut length) };
    if ptr.is_null() {
        return None;
    }
    // SAFETY: libxpc guarantees `length` readable bytes at `ptr` for this call.
    Some(unsafe { std::slice::from_raw_parts(ptr.cast::<u8>(), length) }.to_vec())
}
