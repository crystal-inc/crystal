//! Incoming deep links bring the editor forward. Apple delivers the URL to
//! the existing app. Windows and Linux start another process with the URL.
use tauri::Manager;
use tauri_plugin_deep_link::DeepLinkExt;

/// The plugin uses the running bundle identifier for its Windows mutex or
/// Linux D-Bus name, keeping release, dev slots and E2E worktrees separate.
/// Its deep-link feature forwards arguments to the configured scheme handler
/// before this callback. Never re-emit or log the URL or command line.
#[cfg(any(target_os = "windows", target_os = "linux"))]
pub fn single_instance() -> tauri::plugin::TauriPlugin<tauri::Wry> {
    tauri_plugin_single_instance::init(|app, args, _| {
        // A plain relaunch should also bring the running editor forward.
        // Auth links already trigger on_open_url and background tests retain focus.
        if args.len() == 1 && !cfg!(feature = "e2e-runtime") {
            focus_main_window(app);
        }
    })
}

pub fn focus_main_window_on_open(app: &tauri::App) {
    let handle = app.handle().clone();
    app.deep_link()
        .on_open_url(move |_event| focus_main_window(&handle));
}

/// Development builds on Windows and Linux are not installed by an installer,
/// so register their configured scheme(s) for this launch. The dev scheme is
/// separate from the release scheme registered by the installed app.
#[cfg(all(debug_assertions, any(target_os = "windows", target_os = "linux")))]
pub fn register_development_schemes(app: &tauri::App) {
    if let Err(error) = app.deep_link().register_all() {
        eprintln!("[crystal-native] failed to register development deep-link schemes: {error}");
    }
}

fn focus_main_window(handle: &tauri::AppHandle) {
    let Some(window) = handle.get_webview_window("main") else {
        return;
    };
    // A cold link may precede the page's theme. Let the first reveal
    // honour its focus request after painting the backing.
    #[cfg(all(target_os = "macos", not(feature = "e2e-runtime")))]
    if window
        .state::<crate::platform::macos::start_window::Reveal>()
        .defer_focus()
    {
        return;
    }
    // `set_focus` only activates a visible, unminimized window.
    if let Err(error) = window
        .unminimize()
        .and_then(|()| window.show())
        .and_then(|()| window.set_focus())
    {
        eprintln!("[crystal-native] failed to focus the main window: {error}");
    }
}
