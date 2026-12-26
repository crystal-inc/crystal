use super::{Handles, Rect};
use gtk::{cairo, gdk, glib::translate::IntoGlibPtr, prelude::*};
use raw_window_handle::{XlibDisplayHandle, XlibWindowHandle};
use std::ptr::NonNull;
use std::sync::OnceLock;

static XLIB_THREADS: OnceLock<bool> = OnceLock::new();

/// Vulkan WSI may use GTK's Xlib connection from a presentation thread.
/// Run before GTK opens a display, even when the backend isn't known yet.
pub(crate) fn init_display_threads() {
    // SAFETY: this is the application's first Xlib call, before Tauri startup.
    XLIB_THREADS.get_or_init(|| unsafe { ::x11::xlib::XInitThreads() != 0 });
}

pub(super) struct Child(Option<gdk::Window>);

impl Child {
    pub fn new(
        parent: &gdk::Window,
        webview: &gtk::Widget,
        initial: (f64, f64),
    ) -> Result<(Self, Handles), String> {
        if XLIB_THREADS.get() != Some(&true) {
            return Err("Xlib thread support unavailable for Vulkan presentation".into());
        }
        let display = parent.display();
        let overlay = webview.window().ok_or("WebKitGTK window unavailable")?;
        if overlay == *parent || !overlay.ensure_native() {
            return Err("WebKitGTK requires a separate native X11 overlay".into());
        }
        if !display.supports_input_shapes() || !display.supports_shapes() {
            return Err("X11 server lacks canvas input/clip regions".into());
        }
        let frame = Rect::from_css(
            [0.0, 0.0, initial.0, initial.1],
            1.0 / f64::from(parent.scale_factor()),
        )?;
        let child = Self(Some(gdk::Window::new(
            Some(parent),
            &gdk::WindowAttr {
                window_type: gdk::WindowType::Child,
                width: frame.width,
                height: frame.height,
                ..Default::default()
            },
        )));
        let window = child.window();
        if !window.ensure_native() {
            return Err("cannot create native X11 canvas".into());
        }
        window.set_pass_through(true);
        window.input_shape_combine_region(&cairo::Region::create(), 0, 0);
        window.lower();
        display.flush();
        // SAFETY: install checked the X11 backend and this is a native child
        // of that display. The screen belongs to the same GDK window.
        let (connection, screen, xid) = unsafe {
            (
                gdk_x11_sys::gdk_x11_display_get_xdisplay(display.as_ptr().cast()),
                gdk_x11_sys::gdk_x11_screen_get_screen_number(window.screen().as_ptr().cast()),
                gdk_x11_sys::gdk_x11_window_get_xid(window.as_ptr().cast()),
            )
        };
        let connection = NonNull::new(connection.cast()).ok_or("Xlib display unavailable")?;
        if xid == 0 {
            return Err("X11 canvas has no XID".into());
        }
        Ok((
            child,
            Handles(
                XlibDisplayHandle::new(Some(connection), screen).into(),
                XlibWindowHandle::new(xid).into(),
            ),
        ))
    }

    fn window(&self) -> &gdk::Window {
        self.0.as_ref().expect("live X11 canvas")
    }

    pub fn set_active(&self, active: bool) {
        if active {
            self.window().show_unraised();
            self.window().lower();
        } else {
            self.window().hide();
        }
    }

    pub fn set_rect(&self, frame: Rect, clip: Option<Rect>) -> Result<(), String> {
        let window = self.window();
        if window.is_destroyed() {
            return Err("X11 canvas closed".into());
        }
        window.move_resize(frame.x, frame.y, frame.width, frame.height);
        let region = clip.map(|r| {
            cairo::Region::create_rectangle(&cairo::RectangleInt::new(r.x, r.y, r.width, r.height))
        });
        window.shape_combine_region(region.as_ref(), 0, 0);
        window.display().flush();
        Ok(())
    }

    pub fn geometry(&self) -> Result<(Rect, bool), String> {
        let window = self.window();
        if window.is_destroyed() {
            return Err("X11 canvas closed".into());
        }
        let (x, y, width, height) = window.geometry();
        Ok((
            Rect {
                x,
                y,
                width,
                height,
            },
            !window.is_visible(),
        ))
    }
}

impl Drop for Child {
    fn drop(&mut self) {
        if let Some(window) = self.0.take() {
            // SAFETY: gdk_window_destroy consumes the reference returned by
            // gdk_window_new. Transfer it instead of unref'ing it a second time.
            unsafe { gdk::ffi::gdk_window_destroy(window.into_glib_ptr()) }
        }
    }
}
