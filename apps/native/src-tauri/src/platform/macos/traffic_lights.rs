//! Keeps the window buttons where `trafficLightPosition` puts them.
//!
//! tao applies that position only from its own view's `drawRect:`. In this
//! app the view never redraws: the webview and the Metal canvas cover it. So
//! AppKit's own titlebar layout — at launch, on every resize, on leaving full
//! screen — wins, and the buttons sit at the system default, out of line with
//! the titlebar row the product lays out around them. This module re-applies
//! the configured position on the window events after which AppKit lays the
//! titlebar out again, using the same placement tao defines for it.
use objc2_app_kit::{NSView, NSWindow, NSWindowButton, NSWindowStyleMask};
use objc2_foundation::NSRect;
use tauri::{Manager, Window, WindowEvent};

/// Where the configured position puts the titlebar container and the buttons,
/// in AppKit points (origin bottom-left, as the window's own frame).
#[derive(Debug, PartialEq)]
struct Placement {
    container_y: f64,
    container_height: f64,
    button_x: [f64; 3],
}

/// The placement tao defines for `trafficLightPosition`: the titlebar container
/// is as tall as a button plus `y`, pinned to the window's top, and the three
/// buttons start at `x` with AppKit's own spacing between them.
fn placement(x: f64, y: f64, window_height: f64, button_height: f64, spacing: f64) -> Placement {
    let container_height = button_height + y;
    Placement {
        container_y: window_height - container_height,
        container_height,
        button_x: [x, x + spacing, x + 2.0 * spacing],
    }
}

fn configured_position(window: &Window) -> Option<(f64, f64)> {
    window
        .app_handle()
        .config()
        .app
        .windows
        .iter()
        .find(|config| config.label == window.label())?
        .traffic_light_position
        .as_ref()
        .map(|position| (position.x, position.y))
}

fn apply(native: &NSWindow, x: f64, y: f64) {
    // Full screen hides the buttons in the menu-bar reveal; AppKit owns them there.
    if native.styleMask().contains(NSWindowStyleMask::FullScreen) {
        return;
    }
    let buttons = [
        NSWindowButton::CloseButton,
        NSWindowButton::MiniaturizeButton,
        NSWindowButton::ZoomButton,
    ]
    .map(|kind| native.standardWindowButton(kind));
    let [Some(close), Some(miniaturize), Some(zoom)] = buttons else {
        return;
    };
    // SAFETY: the buttons live in AppKit's titlebar view, itself inside the
    // titlebar container; both are live views of this window on the main thread.
    let Some(container) = (unsafe { close.superview().and_then(|view| view.superview()) }) else {
        return;
    };
    let close_frame = close.frame();
    let spacing = miniaturize.frame().origin.x - close_frame.origin.x;
    let at = placement(
        x,
        y,
        native.frame().size.height,
        close_frame.size.height,
        spacing,
    );

    let mut container_frame: NSRect = container.frame();
    container_frame.origin.y = at.container_y;
    container_frame.size.height = at.container_height;
    container.setFrame(container_frame);
    for (button, x) in [&close, &miniaturize, &zoom].into_iter().zip(at.button_x) {
        let mut origin = button.frame().origin;
        origin.x = x;
        let view: &NSView = button;
        view.setFrameOrigin(origin);
    }
}

/// Re-apply the configured position to `window` now.
pub(crate) fn reapply(window: &Window) {
    let Some((x, y)) = configured_position(window) else {
        return;
    };
    let Ok(pointer) = window.ns_window() else {
        return;
    };
    if pointer.is_null() {
        return;
    }
    // SAFETY: Tauri owns this live NSWindow; window events and setup run on the
    // main thread, and the reference never leaves this call.
    apply(unsafe { &*pointer.cast::<NSWindow>() }, x, y);
}

/// The window events after which AppKit lays the titlebar out again.
pub(crate) fn on_window_event(window: &Window, event: &WindowEvent) {
    if matches!(
        event,
        WindowEvent::Resized(_)
            | WindowEvent::ScaleFactorChanged { .. }
            | WindowEvent::Focused(true)
    ) {
        reapply(window);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pins_a_container_of_button_height_plus_y_to_the_top() {
        let at = placement(18.0, 24.0, 800.0, 14.0, 20.0);
        assert_eq!(
            at,
            Placement {
                container_y: 762.0,
                container_height: 38.0,
                button_x: [18.0, 38.0, 58.0],
            }
        );
    }
}
