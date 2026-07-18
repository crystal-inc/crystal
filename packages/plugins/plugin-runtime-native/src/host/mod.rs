//! The native plugin **host runtime** — the host-side services that run around an
//! isolated guest:
//!
//! - [`sandbox`] — launches an isolated guest process and drives its authenticated
//!   handshake ([`sandbox::PluginSandboxLauncher`]).
//! - [`network`] — a permissioned, SSRF-hardened in-process broker for a plugin's
//!   outbound HTTP ([`network::execute`]).
//!
//! Both take ALREADY-RESOLVED authority as input — a [`network::NetworkPolicy`], a
//! [`sandbox::SandboxLaunchRequest`] — so the runtime is decoupled from where
//! installed plugins and their grants are persisted. A host app resolves that
//! authority from its own store and calls in; the runtime never reads persistence.

pub mod network;
pub mod sandbox;
