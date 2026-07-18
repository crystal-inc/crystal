//! Platform-specific code, grouped one folder per OS family.
//!
//! Everything gated on `#[cfg(target_os = …)]` lives under here — the agnostic
//! modules (`commands`, `plugin_artifact_store`, `plugin_network`) stay at the crate
//! root. Adding a new OS is one folder plus one `pub mod` line here, the same
//! "new target = one Surface" convention render-core follows (its platform code
//! lives only under `platform/`).
//!
//! - `apple` — the shared Metal path (macOS + iOS): layer injection + the
//!   render-host spawn.
//! - `macos` — macOS-only glue (the plugin XPC sandbox adapter).
#[cfg(any(target_os = "macos", target_os = "ios"))]
pub mod apple;
#[cfg(target_os = "macos")]
pub mod macos;
