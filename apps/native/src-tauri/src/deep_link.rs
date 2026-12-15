//! Incoming deep links (`crystal-auth://…`) bring the editor forward.
//!
//! The link usually comes from the system browser, at the end of provider
//! sign-in or from a mailed link. macOS delivers the URL to the running app
//! without activating it, so without this the browser stays in front and the
//! app finishes signing in behind it.
use tauri::Manager;
use tauri_plugin_deep_link::DeepLinkExt;

pub fn focus_main_window_on_open(app: &tauri::App) {
    let handle = app.handle().clone();
    app.deep_link().on_open_url(move |_event| {
        let Some(window) = handle.get_webview_window("main") else {
            return;
        };
        // `set_focus` only activates a visible, unminimized window.
        if let Err(error) = window
            .unminimize()
            .and_then(|()| window.show())
            .and_then(|()| window.set_focus())
        {
            eprintln!("[crystal-native] failed to focus the window for a deep link: {error}");
        }
    });
}
