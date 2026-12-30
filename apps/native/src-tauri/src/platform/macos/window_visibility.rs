//! Tells every canvas whether anyone can see the window.
//!
//! macOS shows nothing of a window that is hidden, minimised, on another
//! desktop or covered whole, nor of any on a display that sleeps. It then hands
//! back at once every picture a canvas presents. Only the display paces an
//! animation, so a canvas that kept drawing one would draw it as fast as the
//! graphics chip can. WebKit stops the page's animation frames by the same signal.

use objc2::{
    define_class, msg_send,
    rc::Retained,
    runtime::{AnyObject, NSObject},
    sel, DefinedClass, MainThreadMarker, MainThreadOnly,
};
use objc2_app_kit::{
    NSScreen, NSWindow, NSWindowDidChangeOcclusionStateNotification,
    NSWindowDidChangeScreenNotification, NSWindowOcclusionState, NSWorkspace,
    NSWorkspaceScreensDidSleepNotification, NSWorkspaceScreensDidWakeNotification,
};
use objc2_foundation::{
    ns_string, NSNotification, NSNotificationCenter, NSNumber, NSObjectProtocol, NSRect,
};
use std::cell::OnceCell;
use tauri::{AppHandle, Manager};

use crate::AppState;

thread_local! {
    /// Main thread only; kept for the life of the app, like its window.
    static WATCHER: OnceCell<Retained<Watcher>> = const { OnceCell::new() };
}

struct WatcherState {
    app: AppHandle,
    window: Retained<NSWindow>,
}

define_class!(
    #[unsafe(super(NSObject))]
    #[name = "CrystalWindowVisibilityWatcher"]
    #[thread_kind = MainThreadOnly]
    #[ivars = WatcherState]
    struct Watcher;
    unsafe impl NSObjectProtocol for Watcher {}
    impl Watcher {
        /// Every event asks macOS anew, so none depends on an earlier one: a
        /// display that wakes shows nothing of a window still hidden, and a
        /// window moved off a sleeping display is seen at once.
        #[unsafe(method(visibilityChanged:))]
        fn visibility_changed(&self, notification: &NSNotification) {
            // SAFETY: AppKit's own constant name.
            let woke = unsafe { NSWorkspaceScreensDidWakeNotification };
            self.tell_canvases(*notification.name() == *woke);
        }
    }
);

impl Watcher {
    /// Watch the main window; `None` before it exists.
    fn new(app: &AppHandle) -> Option<Retained<Self>> {
        let mtm = MainThreadMarker::new()?;
        let pointer = app.get_webview_window("main")?.ns_window().ok()?;
        // SAFETY: Tauri owns this live NSWindow, read here on the main thread.
        let window = unsafe { Retained::retain(pointer.cast::<NSWindow>()) }?;
        let watcher = Self::alloc(mtm).set_ivars(WatcherState {
            app: app.clone(),
            window: window.clone(),
        });
        // SAFETY: NSObject's plain initializer; the ivars are set.
        let watcher: Retained<Self> = unsafe { msg_send![super(watcher), init] };
        let watch = |center: &NSNotificationCenter, name, of: Option<&NSWindow>| {
            // SAFETY: the selector is the watcher's own and takes the notification.
            unsafe {
                center.addObserver_selector_name_object(
                    &watcher,
                    sel!(visibilityChanged:),
                    Some(name),
                    of.map(|window| window as &AnyObject),
                );
            }
        };
        let windows = NSNotificationCenter::defaultCenter();
        let displays = NSWorkspace::sharedWorkspace().notificationCenter();
        // SAFETY: AppKit's own constant names.
        unsafe {
            watch(
                &windows,
                NSWindowDidChangeOcclusionStateNotification,
                Some(&window),
            );
            watch(&windows, NSWindowDidChangeScreenNotification, Some(&window));
            watch(&displays, NSWorkspaceScreensDidSleepNotification, None);
            watch(&displays, NSWorkspaceScreensDidWakeNotification, None);
        }
        Some(watcher)
    }

    /// `woke`: a display has just woken.
    fn tell_canvases(&self, woke: bool) {
        let state = self.ivars();
        let displays: Vec<_> = NSScreen::screens(self.mtm())
            .iter()
            .map(|screen| Display {
                frame: screen.frame(),
                asleep: is_asleep(&screen),
            })
            .collect();
        let shown = state
            .window
            .occlusionState()
            .contains(NSWindowOcclusionState::Visible);
        let seen = is_seen(shown, woke, state.window.frame(), &displays);
        let Some(canvases) = state.app.try_state::<AppState>() else {
            return;
        };
        for host in crate::canvas_outputs::hosts(canvases.inner()) {
            // A host that already shut down draws nothing.
            let _ = host.set_window_seen(seen);
        }
    }
}

struct Display {
    frame: NSRect,
    asleep: bool,
}

/// Whether someone can see part of a window. `shown` is what macOS says of its
/// occlusion. Only a window whose every display sleeps is taken as unseen
/// against that, so a doubt never freezes what is on screen. After `woke` no
/// display is taken as asleep: one may still say so in that moment, and for a
/// window that nothing covers no later event would correct it.
fn is_seen(shown: bool, woke: bool, window: NSRect, displays: &[Display]) -> bool {
    let all_asleep = displays
        .iter()
        .filter(|display| overlap(display.frame, window))
        .map(|display| display.asleep)
        .reduce(|all, asleep| all && asleep);
    shown && (woke || all_asleep != Some(true))
}

fn overlap(a: NSRect, b: NSRect) -> bool {
    a.origin.x < b.origin.x + b.size.width
        && b.origin.x < a.origin.x + a.size.width
        && a.origin.y < b.origin.y + b.size.height
        && b.origin.y < a.origin.y + a.size.height
}

fn is_asleep(screen: &NSScreen) -> bool {
    #[link(name = "CoreGraphics", kind = "framework")]
    unsafe extern "C" {
        safe fn CGDisplayIsAsleep(display: u32) -> i32;
    }
    screen
        .deviceDescription()
        .objectForKey(ns_string!("NSScreenNumber"))
        .and_then(|number| number.downcast::<NSNumber>().ok())
        .is_some_and(|number| CGDisplayIsAsleep(number.unsignedIntValue()) != 0)
}

/// Tell a canvas that was just installed, and every canvas at each change from
/// then on. The main thread orders the two.
pub(crate) fn watch(app: &AppHandle) {
    let owner = app.clone();
    let _ = app.run_on_main_thread(move || {
        WATCHER.with(|slot| {
            if slot.get().is_none() {
                if let Some(watcher) = Watcher::new(&owner) {
                    let _ = slot.set(watcher);
                }
            }
            if let Some(watcher) = slot.get() {
                watcher.tell_canvases(false);
            }
        });
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use objc2_foundation::{NSPoint, NSSize};

    fn rect(x: f64, width: f64) -> NSRect {
        NSRect::new(NSPoint::new(x, 0.), NSSize::new(width, 900.))
    }

    /// Two displays side by side, 1440 points each.
    fn displays(left_asleep: bool, right_asleep: bool) -> [Display; 2] {
        [
            Display {
                frame: rect(0., 1440.),
                asleep: left_asleep,
            },
            Display {
                frame: rect(1440., 1440.),
                asleep: right_asleep,
            },
        ]
    }

    #[test]
    fn a_display_that_wakes_shows_nothing_of_a_window_still_hidden() {
        let window = rect(100., 800.);
        assert!(is_seen(true, false, window, &displays(false, false)));
        assert!(!is_seen(false, false, window, &displays(false, false)));
        assert!(!is_seen(false, false, window, &displays(true, true)));
        assert!(!is_seen(false, true, window, &displays(false, false)));
    }

    #[test]
    fn a_display_that_wakes_shows_the_window_though_it_still_says_it_sleeps() {
        let window = rect(100., 800.);
        assert!(!is_seen(true, false, window, &displays(true, true)));
        assert!(is_seen(true, true, window, &displays(true, true)));
    }

    #[test]
    fn a_window_moved_off_a_sleeping_display_is_seen_again() {
        let left_asleep = displays(true, false);
        assert!(!is_seen(true, false, rect(100., 800.), &left_asleep));
        assert!(
            is_seen(true, false, rect(1000., 800.), &left_asleep),
            "on both"
        );
        assert!(is_seen(true, false, rect(1500., 800.), &left_asleep));
    }

    #[test]
    fn a_doubt_keeps_the_window_animated() {
        assert!(is_seen(true, false, rect(100., 800.), &[]));
        assert!(is_seen(
            true,
            false,
            rect(9000., 800.),
            &displays(true, true)
        ));
    }
}
