//! glaze native shell — the Tauri entry point.
//!
//! This crate is deliberately THIN: it opens a transparent webview loading the
//! `apps/web` editor and injects a `CAMetalLayer` behind it that a render-core
//! `RenderHost` paints natively (Metal). At this stage no protocol commands are
//! wired yet, so the web app still latches its native host dead and falls back to
//! WASM for the SCENE — but the Metal layer already paints render-core's
//! background (canvas colour + dot grid) behind the transparent canvas hole.

mod commands;
mod host;
#[cfg(target_os = "macos")]
mod layer;

use std::sync::Mutex;

use tauri::Manager;

use render_core::native_api::RenderHost;
use render_core::platform::metal::SendLayer;
use render_core::render::Viewport;

/// Default canvas background pushed before any scene delta arrives — mirrors what
/// the web state provider sends pre-first-delta (light theme). Sources:
/// - `bg` = `WorkspaceDoc` `DEFAULT_CANVAS_BACKGROUND.color` `#f6f7f8` (`packages/workspace/src/doc/WorkspaceDoc.ts:65-68`)
/// - `dot` = apps/web light-theme `--canvas-dot: #d3d3d3` (`apps/web/src/app/index.css:96`)
/// - `pattern` 0 = dots (the web path sends `pattern === 'plain' ? 1 : 0`; the default `DEFAULT_CANVAS_BACKGROUND.pattern` is `'dots'`)
const DEFAULT_BG_COLOR: u32 = 0x00F6_F7F8;
const DEFAULT_DOT_COLOR: u32 = 0x00D3_D3D3;
const DEFAULT_BG_PATTERN: u32 = 0;

/// Shared app state: the render host + the main-thread layer handle.
pub(crate) struct AppState {
    /// The render-core host. Kept alive here so its render thread outlives setup;
    /// the command surface (`commands.rs`) forwards into it.
    pub(crate) host: Mutex<Option<RenderHost>>,
    /// Main-thread-only layer handle for `set_layer_frame` updates (used by
    /// `set_canvas_rect`). Held so the injected layer outlives setup.
    pub(crate) main_layer: Mutex<Option<SendLayer>>,
}

/// Desktop / mobile entry point invoked by `main.rs`.
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(AppState {
            host: Mutex::new(None),
            main_layer: Mutex::new(None),
        })
        .setup(|app| {
            #[cfg(target_os = "macos")]
            {
                let window = app.get_webview_window("main").expect("main window");
                let scale = window.scale_factor().unwrap_or(2.0);
                // `inner_size` is device (physical) pixels — the drawable, the
                // screen surface, and the viewport all work in device px.
                let size = window.inner_size().expect("inner size");
                let dev_w = size.width as f64;
                let dev_h = size.height as f64;

                let (render_layer, main_layer) =
                    layer::install_canvas_layer(&window, (dev_w, dev_h));

                let viewport = Viewport {
                    scale: 1.0,
                    dpr: scale as f32,
                    surface_w: dev_w as f32,
                    surface_h: dev_h as f32,
                    ..Default::default()
                };

                match host::spawn_render_host(render_layer, (dev_w, dev_h), viewport) {
                    Ok(host) => {
                        // Seed the pre-delta background, then a viewport push to
                        // trigger the first render — the bg colour + dot grid paint
                        // even with no scene delta.
                        let _ = host.set_background(
                            DEFAULT_BG_COLOR,
                            DEFAULT_DOT_COLOR,
                            DEFAULT_BG_PATTERN,
                        );
                        let _ = host.set_viewport(
                            0.0,
                            0.0,
                            1.0,
                            dev_w as f32,
                            dev_h as f32,
                            scale as f32,
                        );
                        // Non-visual render proof (GUI screen capture is blocked
                        // while the macOS session is locked): a read-back renders
                        // until `Full` before answering, so a non-empty metrics
                        // buffer proves the Metal pipeline produced a frame.
                        if let Ok(bytes) = host.read_frame_metrics() {
                            eprintln!(
                                "[glaze-native] first frame metrics: {} bytes",
                                bytes.len()
                            );
                        }
                        if let Ok(n) = host.saved_layer_count() {
                            eprintln!("[glaze-native] saved_layer_count = {n}");
                        }

                        let state = app.state::<AppState>();
                        *state.host.lock().unwrap() = Some(host);
                        *state.main_layer.lock().unwrap() = Some(main_layer);
                    }
                    Err(_) => {
                        eprintln!(
                            "[glaze-native] render host spawn failed (no Metal GPU / GUI session); scene falls back to WASM"
                        );
                    }
                }
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::apply_deltas,
            commands::set_chrome,
            commands::set_viewport,
            commands::resize_surface,
            commands::set_background,
            commands::set_modifier,
            commands::set_modifier_box,
            commands::set_modifier_corner,
            commands::clean_modifiers,
            commands::set_debug_tiles,
            commands::set_phantom_check,
            commands::register_font,
            commands::register_asset,
            commands::register_asset_rgba,
            commands::text_extents,
            commands::text_layout_snapshot,
            commands::read_frame_metrics,
            commands::sample_pixels,
            commands::set_canvas_rect,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
