//! The page chooses the initial backing. Showing the window remains a native responsibility.
mod reveal;

pub(crate) use reveal::Reveal;
use tauri::{AppHandle, Manager, WebviewWindow};

pub(crate) fn arm_fallback(app: &AppHandle) {
    // Start in setup, independent of successful navigation, script execution and IPC.
    let app = app.clone();
    tauri::async_runtime::spawn(reveal::after_deadline(move || {
        let owner = app.clone();
        let _ = app.run_on_main_thread(move || {
            let Some(window) = owner.get_webview_window("main") else {
                return;
            };
            if let Err(error) = reveal(&window, None) {
                eprintln!("[crystal-native] could not show the main window: {error}");
            }
        });
    }));
}

#[tauri::command]
pub(crate) fn reveal_start_window(window: WebviewWindow, dark: bool) -> Result<(), String> {
    if window.label() != "main" {
        return Err("wrong window".into());
    }
    reveal(&window, Some(dark)).map_err(|error| error.to_string())
}

// Both the synchronous IPC command and the timer's dispatch run on the main thread.
fn reveal(window: &WebviewWindow, theme: Option<bool>) -> tauri::Result<()> {
    let native = <WebviewWindow as AsRef<tauri::Webview>>::as_ref(window).window();
    let focus = window.state::<Reveal>().apply(
        theme,
        |choice| {
            let dark = choice.unwrap_or_else(|| matches!(window.theme(), Ok(tauri::Theme::Dark)));
            let backing = if dark {
                tauri::utils::config::Color(17, 17, 17, 255)
            } else {
                tauri::utils::config::Color(248, 249, 251, 255)
            };
            // Even a failed backing update must not strand the window.
            if let Err(error) = native.set_background_color(Some(backing)) {
                eprintln!("[crystal-native] could not set the main window colour: {error}");
            }
        },
        || {
            if !window.is_visible().unwrap_or(false) {
                window.show()?;
                super::traffic_lights::reapply(&native);
            }
            Ok::<_, tauri::Error>(())
        },
    )?;
    if focus {
        window.unminimize()?;
        window.set_focus()?;
    }
    Ok(())
}
