mod layer;
mod render;

use std::borrow::Cow;
use std::sync::atomic::Ordering;
use std::sync::{Arc, Mutex};

use tauri::Manager;

/// Main-thread-only layer handle for frame updates, plus the shared render state.
struct SpikeState {
    shared: Arc<render::RenderShared>,
    /// Only ever touched inside run_on_main_thread closures.
    main_layer: Mutex<Option<render::SendLayer>>,
}

/// G4 — binary delta channel: raw request body in, 1-byte ack out.
#[tauri::command]
fn apply_deltas(
    state: tauri::State<'_, SpikeState>,
    request: tauri::ipc::Request<'_>,
) -> tauri::ipc::Response {
    let len = match request.body() {
        tauri::ipc::InvokeBody::Raw(bytes) => bytes.len(),
        _ => 0,
    };
    debug_assert!(len > 0, "expected a raw binary body");
    state.shared.delta_count.fetch_add(1, Ordering::Relaxed);
    tauri::ipc::Response::new(vec![1u8])
}

/// G1 — pointer echo: stores X for the mover, returns it (JS measures RTT).
#[tauri::command]
fn set_pointer(state: tauri::State<'_, SpikeState>, x: f64) -> f64 {
    state.shared.cursor_x_bits.store((x as f32).to_bits(), Ordering::Relaxed);
    x
}

/// Canvas geometry from the webview's ResizeObserver (Task 5 wires the layer update).
#[tauri::command]
fn set_canvas_rect(
    app: tauri::AppHandle,
    state: tauri::State<'_, SpikeState>,
    x: f64,
    y: f64,
    w: f64,
    h: f64,
    dpr: f64,
) {
    *state.shared.drawable_size.lock().unwrap() = (w * dpr, h * dpr);
    // tauri 2's run_on_main_thread takes a zero-arg FnOnce(), so capture an
    // AppHandle clone and use it inside instead of a handle argument.
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        let state = handle.state::<SpikeState>();
        let guard = state.main_layer.lock().unwrap();
        if let Some(layer) = guard.as_ref() {
            // macOS: the content view's CALayer is bottom-left origin (the view
            // is not flipped), so convert from the CSS top-left rect.
            #[cfg(target_os = "macos")]
            {
                let parent_h = layer
                    .0
                    .superlayer()
                    .map(|s| s.bounds().size.height)
                    .unwrap_or(h);
                crate::layer::set_layer_frame(&layer.0, x, parent_h - y - h, w, h);
            }
            // iOS: UIKit layer geometry is top-left origin — pass y straight through.
            #[cfg(target_os = "ios")]
            {
                crate::layer::set_layer_frame(&layer.0, x, y, w, h);
            }
        }
    });
}

/// Spike-harness only: surface a JS-computed result line on the dev-process
/// stdout so headless runs can capture gate numbers.
#[tauri::command]
fn log_result(line: String) {
    println!("[harness] {line}");
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let shared = Arc::new(render::RenderShared::new((1200.0 * 2.0, 700.0 * 2.0)));

    tauri::Builder::default()
        .manage(SpikeState {
            shared: shared.clone(),
            main_layer: Mutex::new(None),
        })
        // G4 transport comparison: a custom URI scheme the page POSTs deltas to
        // via native fetch(), to measure protocol RTT against Tauri's invoke IPC.
        // On macOS the page reaches it at `glz://localhost/ipc` (custom-scheme
        // origin form); permissive CORS so the tauri://localhost page can fetch it.
        .register_uri_scheme_protocol("glz", |_ctx, request: tauri::http::Request<Vec<u8>>| {
            let is_options = request.method() == tauri::http::Method::OPTIONS;
            tauri::http::Response::builder()
                .status(if is_options { 204u16 } else { 200u16 })
                .header(tauri::http::header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
                .header(tauri::http::header::ACCESS_CONTROL_ALLOW_METHODS, "POST, GET, OPTIONS")
                .header(tauri::http::header::ACCESS_CONTROL_ALLOW_HEADERS, "*")
                .header(tauri::http::header::CONTENT_TYPE, "text/plain")
                .body(Cow::Owned(b"ok".to_vec()))
                .unwrap()
        })
        .setup(move |app| {
            let window = app.get_webview_window("main").expect("main window");
            let (render_layer, main_layer) =
                layer::install_canvas_layer(&window, *shared.drawable_size.lock().unwrap());
            *app.state::<SpikeState>().main_layer.lock().unwrap() = Some(main_layer);

            let thread_shared = shared.clone();
            std::thread::spawn(move || render::render_thread_main(render_layer, thread_shared));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            apply_deltas,
            set_pointer,
            set_canvas_rect,
            log_result
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
