//! glaze native shell — the Tauri entry point.
//!
//! This crate is deliberately THIN: it opens the native product frontend in a
//! transparent webview and injects a `CAMetalLayer` behind it that a render-core
//! `RenderHost` paints natively (Metal). All 19 render-core protocol commands
//! plus the `set_canvas_rect` layer-geometry extra (see `commands.rs` and the
//! TS-side table in `tauriRenderCoreHost.ts`) are wired
//! into the invoke handler. The native `ClientHost` selects this renderer and
//! streams deltas/chrome/viewport here; the Metal layer paints the
//! scene behind the transparent canvas hole.

mod commands;
mod detached_renderer;
mod platform;
mod plugin_artifact_store;
mod plugin_network;

use std::sync::{Arc, Mutex};

use tauri::Manager;

use render_core::native_api::RenderHost;
use render_core::platform::metal::SendLayer;
use render_core::render::Viewport;

/// Shared app state: the render host + the main-thread layer handle.
pub(crate) struct AppState {
    /// The render-core host. Kept alive here so its render thread outlives setup;
    /// the command surface (`commands.rs`) forwards into it. Wrapped in `Arc` so
    /// the blocking read-back/`apply_deltas` commands can clone the handle into a
    /// `spawn_blocking` closure (off Tauri's main thread) without moving the
    /// non-`'static` `State` borrow.
    pub(crate) host: Arc<Mutex<Option<RenderHost>>>,
    pub(crate) detached_sessions: Arc<detached_renderer::DetachedRenderSessionRegistry<RenderHost>>,
    /// Main-thread-only layer handle for `set_layer_frame` updates (used by
    /// `set_canvas_rect`). Held so the injected layer outlives setup.
    pub(crate) main_layer: Mutex<Option<SendLayer>>,
    #[cfg(target_os = "macos")]
    pub(crate) toolbar_glass: Mutex<platform::macos::toolbar_glass::ToolbarGlassState>,
}

pub(crate) trait DetachedRegistryState<H: detached_renderer::registry::DetachedHost> {
    fn detached_sessions(&self) -> &Arc<detached_renderer::DetachedRenderSessionRegistry<H>>;
}

impl DetachedRegistryState<RenderHost> for AppState {
    fn detached_sessions(
        &self,
    ) -> &Arc<detached_renderer::DetachedRenderSessionRegistry<RenderHost>> {
        &self.detached_sessions
    }
}

#[cfg(test)]
pub(crate) fn detached_sessions_for_boundary<H, S>(
    state: &S,
) -> Arc<detached_renderer::DetachedRenderSessionRegistry<H>>
where
    H: detached_renderer::registry::DetachedHost,
    S: DetachedRegistryState<H>,
{
    Arc::clone(state.detached_sessions())
}

pub(crate) fn production_detached_sessions(
) -> Arc<detached_renderer::DetachedRenderSessionRegistry<RenderHost>> {
    Arc::new(detached_renderer::DetachedRenderSessionRegistry::new(|| {
        platform::apple::host::spawn_offscreen_render_host()
            .map_err(|_| "detached-renderer: host-dead".to_owned())
    }))
}

pub(crate) fn detached_sessions_for_app_state(
    state: &AppState,
) -> Arc<detached_renderer::DetachedRenderSessionRegistry<RenderHost>> {
    Arc::clone(&state.detached_sessions)
}

fn should_shutdown_detached_sessions(label: &str, event: &tauri::WindowEvent) -> bool {
    label == "main" && matches!(event, tauri::WindowEvent::Destroyed)
}

pub(crate) fn handle_detached_window_event<H, S>(state: &S, label: &str, event: &tauri::WindowEvent)
where
    H: detached_renderer::registry::DetachedHost,
    S: DetachedRegistryState<H>,
{
    if should_shutdown_detached_sessions(label, event) {
        state.detached_sessions().shutdown_all();
    }
}

/// Rebuild the render-core surface to the canvas layer's current size.
///
/// Runs on the MAIN thread. `resize_surface` is a request/reply that rebuilds the
/// drawable plus the screen surface and renders; the blocking hop is deliberate,
/// since a native app draws synchronously with its own resize.
///
/// Locks are taken one at a time so a resize never contends with a command
/// holding the other.
#[cfg(any(target_os = "macos", target_os = "ios"))]
fn sync_canvas_surface(app: &tauri::AppHandle, scale: Option<f64>) {
    let state = app.state::<AppState>();

    let size = {
        let guard = state.main_layer.lock().unwrap_or_else(|e| e.into_inner());
        guard.as_ref().and_then(|layer| {
            // Keep density current: the device size below is `bounds ×
            // contentsScale`, and the web side derives the same size from
            // `devicePixelRatio`. A stale scale (window moved to a display of
            // another density) makes the two disagree, and both push
            // `resize_surface`.
            if let Some(scale) = scale {
                platform::apple::layer::set_layer_scale(&layer.0, scale);
            }
            platform::apple::layer::canvas_device_size(&layer.0)
        })
    };
    let Some((width, height)) = size else { return };

    let host = state.host.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(host) = host.as_ref() {
        let _ = host.resize_surface(width, height);
    }
}

/// Desktop / mobile entry point invoked by `main.rs`.
///
/// ## iOS lifecycle (backgrounding)
///
/// iOS kills an app that touches the GPU while backgrounded, so a naive
/// always-on render loop would be a crash risk. This shell is safe by
/// construction WITHOUT an explicit pause hook: the render-core `RenderHost`
/// loop is render-on-demand — it parks on its channel `recv` when idle and only
/// wakes on a command that implies a visual change. When iOS resigns-active the
/// WKWebView suspends its JS, so no `apply_deltas`/`set_viewport`/… commands are
/// dispatched and the render thread naturally parks (zero frames) until the app
/// returns to foreground. The only unguarded window is an in-flight present at
/// the exact instant of suspension.
///
/// `RenderHost` (`render_core::native_api`) exposes NO pause/resume primitive
/// today (methods: `apply_deltas`, `set_viewport`, `set_fast_mode`, read-backs,
/// `shutdown`), and adding one is out of scope for this shell. If the in-flight
/// window ever proves to matter on a physical device, the fix is a pause
/// `AtomicBool` on the render loop in render-core, wired here from a Tauri
/// `RunEvent` — recorded as a follow-up, not built for the simulator-verified v1.
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // Native file export (save dialog + fs write) for the native ClientHost.
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .manage(AppState {
            host: Arc::new(Mutex::new(None)),
            detached_sessions: production_detached_sessions(),
            main_layer: Mutex::new(None),
            #[cfg(target_os = "macos")]
            toolbar_glass: Mutex::new(platform::macos::toolbar_glass::ToolbarGlassState::new()),
        })
        .setup(|app| {
            let plugin_artifact_store_root = app.path().app_data_dir()?.join("plugins");
            let plugin_artifact_store =
                plugin_artifact_store::FileSystemPluginArtifactStore::open_or_create(
                    plugin_artifact_store_root,
                )
                .map_err(|error| std::io::Error::other(error.to_string()))?;
            app.manage(plugin_artifact_store::PluginArtifactStoreState::new(
                plugin_artifact_store,
            ));

            #[cfg(target_os = "macos")]
            app.manage(platform::macos::sandbox::PlatformSandboxState::new(
                &app.path().resource_dir()?,
            ));

            #[cfg(any(target_os = "macos", target_os = "ios"))]
            {
                let window = app.get_webview_window("main").expect("main window");
                let scale = window.scale_factor().unwrap_or(2.0);
                // `inner_size` is device (physical) pixels — the drawable, the
                // screen surface, and the viewport all work in device px.
                let size = window.inner_size().expect("inner size");
                let dev_w = size.width as f64;
                let dev_h = size.height as f64;

                let (render_layer, main_layer) =
                    platform::apple::layer::install_canvas_layer(&window, (dev_w, dev_h));

                let viewport = Viewport {
                    scale: 1.0,
                    dpr: scale as f32,
                    surface_w: dev_w as f32,
                    surface_h: dev_h as f32,
                    ..Default::default()
                };

                match platform::apple::host::spawn_render_host(render_layer, (dev_w, dev_h), viewport)
                {
                    Ok(host) => {
                        let state = app.state::<AppState>();
                        *state.host.lock().unwrap_or_else(|e| e.into_inner()) = Some(host);
                        *state.main_layer.lock().unwrap_or_else(|e| e.into_inner()) =
                            Some(main_layer);

                        // Setup breadcrumb (debug only): distinguishes "Rust host
                        // never spawned" from "webview never sent commands" during
                        // the headless integration proof. Paired with the per-
                        // command `[cmd] first …` stream in `commands.rs`.
                        #[cfg(debug_assertions)]
                        eprintln!("[glaze-native] setup complete: render host spawned");
                    }
                    Err(_) => {
                        eprintln!(
                            "[glaze-native] render host spawn failed (no Metal GPU / GUI session); native renderer unavailable"
                        );
                        // The render thread never started, so the injected
                        // zero-size layer would be orphaned in the view. Remove it
                        // (main-thread-safe here — setup runs on the main thread) so
                        // nothing remains visible behind the product canvas.
                        main_layer.0.removeFromSuperlayer();
                    }
                }
            }
            Ok(())
        })
        .on_window_event(|_window, _event| {
            handle_detached_window_event(
                _window.app_handle().state::<AppState>().inner(),
                _window.label(),
                _event,
            );
            // Drive the surface from the OS resize, not the webview: WKWebView
            // withholds `resize` from page JS until the gesture ends, so a
            // JS-driven rebuild leaves the whole drag on a stale drawable.
            // `windowDidResize:` fires DURING it, by which point the autoresizing
            // mask has already grown the layer.
            //
            // `ScaleFactorChanged` rides along — a density change resizes the
            // framebuffer without moving a single point coordinate.
            #[cfg(any(target_os = "macos", target_os = "ios"))]
            if matches!(
                _event,
                tauri::WindowEvent::Resized(_) | tauri::WindowEvent::ScaleFactorChanged { .. }
            ) {
                sync_canvas_surface(_window.app_handle(), _window.scale_factor().ok());
            }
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
            commands::export_node,
            commands::export_node_pdf,
            commands::set_canvas_active,
            commands::set_toolbar_glass_rects,
            commands::host_platform,
            plugin_artifact_store::plugin_artifact_store_list,
            plugin_artifact_store::plugin_artifact_store_read,
            plugin_artifact_store::plugin_artifact_store_activate,
            plugin_artifact_store::plugin_artifact_store_update_grants,
            plugin_artifact_store::plugin_artifact_store_remove,
            #[cfg(target_os = "macos")]
            platform::macos::sandbox::plugin_sandbox_execute,
            plugin_network::plugin_network_request,
            detached_renderer::detached_renderer_create_session,
            detached_renderer::detached_renderer_destroy_session,
            detached_renderer::detached_renderer_register_font,
            detached_renderer::detached_renderer_register_asset_rgba,
            detached_renderer::detached_renderer_seal_resources,
            detached_renderer::detached_renderer_resize_surface,
            detached_renderer::detached_renderer_set_viewport,
            detached_renderer::detached_renderer_set_background,
            detached_renderer::detached_renderer_apply_deltas,
            detached_renderer::detached_renderer_node_export_geometry,
            detached_renderer::detached_renderer_wait_until_full,
            detached_renderer::detached_renderer_export_node,
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app_handle, event| {
            // Explicit shutdown on process exit: take the host out of state and
            // stop + join its render thread. `shutdown()` is idempotent and Drop
            // remains the backstop, but draining here guarantees the render thread
            // is joined before the event loop tears the process down.
            if let tauri::RunEvent::Exit = event {
                let state = app_handle.state::<AppState>();
                state.detached_sessions.shutdown_all();
                let host = state
                    .host
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .take();
                if let Some(mut host) = host {
                    host.shutdown();
                }
            }
        });
}

#[cfg(test)]
mod detached_window_lifecycle_tests {
    use super::*;

    #[test]
    fn only_destroying_the_main_window_requests_detached_shutdown() {
        assert!(should_shutdown_detached_sessions(
            "main",
            &tauri::WindowEvent::Destroyed,
        ));
        assert!(!should_shutdown_detached_sessions(
            "preferences",
            &tauri::WindowEvent::Destroyed,
        ));
        assert!(!should_shutdown_detached_sessions(
            "main",
            &tauri::WindowEvent::Focused(false),
        ));
    }
}
