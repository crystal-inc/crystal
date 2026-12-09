//! Emscripten host boundary for the cross-target render engine.
//!
//! WebGL state construction, frame commands, resources, read-backs, export, and
//! surfaceless measurement each own one focused adapter module. The render
//! behavior itself stays in the shared `render_core::render::engine` library.
//!
//! `measure` is the one adapter that reaches NO `RenderState`: it answers text
//! sizing for a host that paints elsewhere (the native Metal shell), so it must
//! not require the GL surface a painting host builds. See its module doc.
#![cfg(target_os = "emscripten")]

mod export;
mod frame;
mod measure;
mod raster_prep;
mod readback;
mod resource_budget;
mod resources;
mod state;
