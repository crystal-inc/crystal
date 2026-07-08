//! glaze native shell — the Tauri entry point.
//!
//! This crate is deliberately THIN: it opens a transparent webview loading the
//! `apps/web` editor and (from Task 2 onward) injects a `CAMetalLayer` behind it
//! that a render-core `RenderHost` paints natively. Task 1 is just the shell —
//! the web app loads and, finding no native render commands yet, latches its host
//! dead and falls back to the WASM renderer (the expected pre-wiring behaviour).

/// Desktop / mobile entry point invoked by `main.rs`.
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
