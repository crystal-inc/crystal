mod layer;
mod render;

use std::sync::{Arc, Mutex};

use tauri::Manager;

/// Main-thread-only layer handle for frame updates, plus the shared render state.
struct SpikeState {
    shared: Arc<render::RenderShared>,
    /// Only ever touched inside run_on_main_thread closures.
    main_layer: Mutex<Option<render::SendLayer>>,
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let shared = Arc::new(render::RenderShared::new((1200.0 * 2.0, 700.0 * 2.0)));

    tauri::Builder::default()
        .manage(SpikeState {
            shared: shared.clone(),
            main_layer: Mutex::new(None),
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
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
