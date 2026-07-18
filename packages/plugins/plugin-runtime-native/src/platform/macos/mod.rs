//! macOS host embedding of the guest engine over **libxpc**.
//!
//! Two halves, one wire schema:
//! - [`service`] — the `.xpc` helper's entry point ([`service::run`]); owns a
//!   guest and answers authenticated `execute` requests.
//! - [`client`] — the safe handle the host app uses ([`client::XpcPluginClient`]).
//!
//! libxpc is dictionary-based, so the host is authored in pure Rust: `sys` binds the
//! ~20 libxpc symbols we use and `block2` supplies the two handler blocks. The peer's
//! code signature is pinned via `xpc_connection_set_peer_code_signing_requirement`
//! (macOS 12+).

use std::ffi::CStr;

pub mod client;
pub mod service;
pub mod sys;

// The macOS sandbox adapter (the guest-isolation `IsolationAdapter` for the
// launcher). It additionally needs `native-host`, because the launcher traits it
// implements live under the agnostic `host/` tree (gated by `native-host`). The
// `.xpc` service bin builds with `macos-host` but WITHOUT `native-host`, so this
// submodule must stay absent there.
#[cfg(all(target_os = "macos", feature = "macos-host", feature = "native-host"))]
mod sandbox;

pub use client::{AuthResult, ConnectError, ExecFailure, XpcHostConfig, XpcPluginClient};
#[cfg(all(target_os = "macos", feature = "macos-host", feature = "native-host"))]
pub use sandbox::{MacOsIsolationAdapter, MacOsSandboxConfig};

/// Session-secret length in bytes — must match the host's per-launch IPC secret.
pub const SECRET_LEN: usize = 32;

// --- Wire dictionary schema (shared verbatim by service + client) ------------

/// Message key: the operation tag ([`OP_AUTHENTICATE`] / [`OP_EXECUTE`]), int64.
pub(crate) const KEY_OP: &CStr = c"op";
/// Message key: the 32-byte session secret, data.
pub(crate) const KEY_SECRET: &CStr = c"secret";
/// Message key: the guest wire request bytes (execute), data.
pub(crate) const KEY_REQUEST: &CStr = c"request";
/// Reply key: the guest wire response bytes (execute), data.
pub(crate) const KEY_RESPONSE: &CStr = c"response";
/// Reply key: whether authentication was accepted (authenticate), bool.
pub(crate) const KEY_ACCEPTED: &CStr = c"accepted";
/// Reply key: an error body (e.g. an unauthorized execute), data.
pub(crate) const KEY_ERROR: &CStr = c"error";

/// `op` value: bind this connection's session secret (first, once).
pub(crate) const OP_AUTHENTICATE: i64 = 0;
/// `op` value: run one guest wire request on the authenticated session.
pub(crate) const OP_EXECUTE: i64 = 1;

/// Reply body when `execute` arrives without the matching authenticated secret.
pub(crate) const UNAUTHORIZED_JSON: &[u8] =
    br#"{"status":"error","kind":"Unauthorized","message":"invalid session"}"#;
