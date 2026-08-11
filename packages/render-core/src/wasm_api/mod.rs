//! Emscripten host boundary for the cross-target render engine.
//!
//! WebGL state construction, frame commands, resources, read-backs, and export
//! each own one focused adapter module. The render behavior itself stays in the
//! shared `render_core::render::engine` library.
#![cfg(target_os = "emscripten")]

mod export;
mod frame;
mod readback;
mod resources;
mod state;
