//! Apple (macOS + iOS) shared Metal path.
//!
//! Both Apple targets share one Metal implementation: `layer` injects a
//! `CAMetalLayer` under the webview and `host` spawns the render-core
//! `RenderHost` over it. Only the view-injection details differ per-OS, handled
//! by the per-OS `#[cfg]` functions inside `layer`; the host spawn is identical.
pub mod host;
pub mod layer;
