//! Main-window geometry in AppKit logical screen points. Resize events only
//! update memory; final destruction/exit atomically writes the preference.
mod model;
mod store;
#[cfg(test)]
mod tests;

use model::{Display, Rect, Screen};
use objc2::MainThreadMarker;
use objc2_app_kit::{NSScreen, NSWindow, NSWindowStyleMask};
use objc2_foundation::{NSPoint, NSRect, NSSize};
use std::{path::PathBuf, sync::Mutex};
use store::{Preferences, Sample};
use tauri::{AppHandle, Manager, Window, WindowEvent};

struct WindowGeometry(Mutex<Preferences>);

fn settings_path(app: &AppHandle) -> Option<PathBuf> {
    let root = match app.path().app_config_dir() {
        Ok(root) => root,
        Err(error) => {
            eprintln!("[crystal-native] window settings directory unavailable: {error}");
            return None;
        }
    };
    #[cfg(feature = "e2e-runtime")]
    {
        use sha2::{Digest, Sha256};
        let runtime = app.state::<tauri_plugin_crystal_e2e_runtime::RuntimeState>();
        let namespace = format!(
            "{:x}",
            Sha256::digest(runtime.local_library_namespace().as_bytes())
        );
        Some(
            root.join("e2e-window-state")
                .join(namespace)
                .with_extension("json"),
        )
    }
    #[cfg(not(feature = "e2e-runtime"))]
    Some(root.join("window-state.json"))
}

fn rect(frame: NSRect) -> Rect {
    Rect {
        x: frame.origin.x,
        y: frame.origin.y,
        width: frame.size.width,
        height: frame.size.height,
    }
}

fn screen(native: &NSScreen) -> Screen {
    let origin = native.frame().origin;
    Screen {
        display: Display {
            name: Some(native.localizedName().to_string()),
            origin: [origin.x, origin.y],
        },
        work_area: rect(native.visibleFrame()),
    }
}

fn with_native<T>(
    window: &Window,
    action: impl FnOnce(&NSWindow, MainThreadMarker) -> T,
) -> Option<T> {
    let mtm = MainThreadMarker::new()?;
    let pointer = window.ns_window().ok()?;
    if pointer.is_null() {
        return None;
    }
    // SAFETY: Tauri owns this live NSWindow. Setup/window-event callbacks run on
    // the main thread, verified above; the reference never leaves this call.
    Some(action(unsafe { &*pointer.cast::<NSWindow>() }, mtm))
}

pub(crate) fn initialize(window: &Window) {
    let mut prefs = Preferences::load(settings_path(window.app_handle()));
    let maximize = prefs.current().is_some_and(|saved| saved.maximized);
    let applied = with_native(window, |native, mtm| {
        let screens: Vec<_> = NSScreen::screens(mtm)
            .iter()
            .map(|native| screen(&native))
            .collect();
        let current = native
            .screen()
            .or_else(|| NSScreen::mainScreen(mtm))
            .map(|native| screen(&native));
        let fallback = current
            .as_ref()
            .and_then(|current| {
                screens
                    .iter()
                    .position(|screen| screen.display == current.display)
            })
            .unwrap_or(0);
        if let Some((index, frame)) = model::placement(prefs.current(), &screens, fallback) {
            // Tauri's size/position setters enqueue AppKit work. Set the outer
            // frame synchronously before Metal reads its initial drawable size.
            native.setFrame_display(
                NSRect::new(
                    NSPoint::new(frame.x, frame.y),
                    NSSize::new(frame.width, frame.height),
                ),
                false,
            );
            prefs.observe(Sample::Normal(screens[index].clone(), rect(native.frame())));
            if maximize {
                if !native.isZoomed() {
                    native.zoom(None);
                }
                prefs.observe(Sample::Maximized);
            }
        }
    });
    if applied.is_none() {
        eprintln!("[crystal-native] window geometry unavailable; using configured size");
    }
    window
        .app_handle()
        .manage(WindowGeometry(Mutex::new(prefs)));
}

pub(crate) fn on_window_event(window: &Window, event: &WindowEvent) {
    if window.label() != "main" {
        return;
    }
    if matches!(event, WindowEvent::Destroyed) {
        save(window.app_handle());
        return;
    }
    if !matches!(
        event,
        WindowEvent::Moved(_) | WindowEvent::Resized(_) | WindowEvent::ScaleFactorChanged { .. }
    ) {
        return;
    }
    let Some(state) = window.app_handle().try_state::<WindowGeometry>() else {
        return;
    };
    let sample = with_native(window, |native, _| {
        if native.isMiniaturized() || native.styleMask().contains(NSWindowStyleMask::FullScreen) {
            Sample::Ignore
        } else if native.isZoomed() {
            Sample::Maximized
        } else {
            native
                .screen()
                .map(|display| Sample::Normal(screen(&display), rect(native.frame())))
                .unwrap_or(Sample::Ignore)
        }
    });
    if let Some(sample) = sample {
        state
            .0
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .observe(sample);
    }
}

pub(crate) fn save(app: &AppHandle) {
    let Some(state) = app.try_state::<WindowGeometry>() else {
        return;
    };
    let result = state
        .0
        .lock()
        .unwrap_or_else(|error| error.into_inner())
        .save();
    if let Err(error) = result {
        eprintln!("[crystal-native] could not save window settings: {error}");
    }
}
