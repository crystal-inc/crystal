//! Per-OS **host embeddings** of the guest engine.
//!
//! The guest engine ([`crate::execute_session_wire`]) is platform-agnostic: bytes
//! in, bytes out. What differs per operating system is how that engine is run in
//! an ISOLATED process and how the host app talks to it. Each OS provides one
//! `platform::<os>` module implementing the same shape:
//!
//! - a **service** entry (`service::run`) — the isolated helper process that owns
//!   a guest and answers authenticated execute requests, and
//! - a **client** (`client`) — a safe handle the host app uses to connect,
//!   authenticate, and execute against that helper.
//!
//! The web embedding is the sibling of this tree: it compiles the SAME engine to
//! `wasm32` (see `scripts/build-wasm.sh`) and runs it in a Web Worker. New desktop
//! targets add a `platform::<os>` module here (never a new crate) — e.g. iOS
//! (XPC), Windows (AppContainer + named pipe), Android (isolatedProcess + Binder).
//!
//! The ONE app-specific value a host supplies is the service identity (its bundle
//! id); everything else — the wire schema, the 32-byte session-secret handshake,
//! the guest call — lives here and is reused verbatim across apps.
//!
//! Today only macOS is implemented (`libxpc`, gated by the `macos-host` feature).

#[cfg(all(target_os = "macos", feature = "macos-host"))]
pub mod macos;
