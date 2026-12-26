//! GTK owns the webview and display. The render thread receives the WSI
//! handles and optional Wayland viewport, never the GTK objects themselves.

pub(crate) mod file_clipboard;
mod viewport;
mod wayland;
mod x11;
pub(crate) use x11::init_display_threads;

use super::desktop_geometry::Rect;
use gtk::glib::{self, thread_guard::ThreadGuard};
use gtk::prelude::*;
use raw_window_handle::{RawDisplayHandle, RawWindowHandle};
use render_core::platform::vulkan::WaylandViewport;
use std::sync::Arc;

#[derive(Clone)]
pub(crate) struct CanvasView(Arc<Child>);

struct Child {
    handles: Handles,
    viewport: Option<Arc<dyn WaylandViewport>>,
    ui: Option<ThreadGuard<Ui>>,
}

struct Handles(RawDisplayHandle, RawWindowHandle);

// SAFETY: the pair identifies a dedicated Vulkan child, never a GTK object.
// Only WSI uses these addresses on the render thread. The host owner retains
// CanvasView (and hence the GDK display and native child) through shutdown.
unsafe impl Send for Handles {}
unsafe impl Sync for Handles {}

struct Ui {
    surface: Surface,
    webview: gtk::Widget,
    window: gtk::ApplicationWindow,
}

enum Surface {
    X11(x11::Child),
    Wayland(Box<wayland::Child>),
}

impl CanvasView {
    pub(crate) fn install(
        window: &tauri::WebviewWindow,
        initial: (f64, f64),
    ) -> Result<Self, String> {
        let gtk_window = window.gtk_window().map_err(|e| e.to_string())?;
        // Crystal starts with visible=false. Realize without mapping, so the
        // renderer can prepare before the shell's first reveal.
        gtk_window.realize();
        let parent = gtk_window.window().ok_or("GTK window is not realized")?;
        let display = parent.display();
        if display.is_closed() || parent.is_destroyed() {
            return Err("GTK display or window closed".into());
        }
        // Wry packs the window-content webview into the default vbox. Account
        // for its allocation independently of the menu bar and client chrome.
        let webkit = glib::Type::from_name("WebKitWebView").ok_or("WebKitGTK unavailable")?;
        let webview = window
            .default_vbox()
            .map_err(|e| e.to_string())?
            .children()
            .into_iter()
            .find(|widget| widget.type_().is_a(webkit))
            .ok_or("WebKitGTK view unavailable")?;
        webview.realize();
        let (surface, handles) = match display.type_().name() {
            "GdkX11Display" => {
                let (child, handles) = x11::Child::new(&parent, &webview, initial)?;
                (Surface::X11(child), handles)
            }
            "GdkWaylandDisplay" => {
                let (child, handles) = wayland::Child::new(&parent)?;
                (Surface::Wayland(Box::new(child)), handles)
            }
            backend => return Err(format!("unsupported GTK display backend: {backend}")),
        };
        let viewport = match &surface {
            Surface::X11(_) => None,
            Surface::Wayland(child) => Some(child.viewport.clone() as Arc<dyn WaylandViewport>),
        };
        let ui = Ui {
            surface,
            webview,
            window: gtk_window,
        };
        Ok(Self(Arc::new(Child {
            handles,
            viewport,
            ui: Some(ThreadGuard::new(ui)),
        })))
    }

    pub(crate) fn handles(&self) -> (RawDisplayHandle, RawWindowHandle) {
        (self.0.handles.0, self.0.handles.1)
    }

    pub(crate) fn wayland_viewport(&self) -> Option<Arc<dyn WaylandViewport>> {
        self.0.viewport.clone()
    }

    fn ui(&self) -> &Ui {
        self.0.ui.as_ref().expect("live canvas").get_ref()
    }

    pub(crate) fn set_active(&self, active: bool) {
        let ui = self.ui();
        match &ui.surface {
            Surface::X11(child) => child.set_active(active),
            Surface::Wayland(child) => {
                child.set_active(active);
                ui.window.queue_draw();
            }
        }
    }

    pub(crate) fn set_rect(
        &self,
        frame: [f64; 4],
        dpr: f64,
        _full_window: bool,
        clip: Option<[f64; 4]>,
    ) -> Result<(), String> {
        let ui = self.ui();
        let scale = dpr / f64::from(ui.webview.scale_factor());
        let mut frame = Rect::from_css(frame, scale)?;
        let clip = clip.map(|c| frame.local_clip(c, scale));
        let (x, y) = ui.origin()?;
        frame.x = frame.x.saturating_add(x);
        frame.y = frame.y.saturating_add(y);
        match &ui.surface {
            Surface::X11(child) => child.set_rect(frame, clip),
            Surface::Wayland(child) => {
                child.set_rect(frame, clip, dpr)?;
                ui.window.queue_draw();
                Ok(())
            }
        }
    }

    pub(crate) fn geometry(
        &self,
        id: &str,
        additional: usize,
    ) -> Result<serde_json::Value, String> {
        let ui = self.ui();
        let (x, y) = ui.origin()?;
        let native_scale = f64::from(ui.webview.scale_factor());
        let (mut frame, hidden, dpr, buffer) = match &ui.surface {
            Surface::X11(child) => {
                let (frame, hidden) = child.geometry()?;
                (frame, hidden, native_scale, None)
            }
            Surface::Wayland(child) => {
                let (layout, size) = child
                    .viewport
                    .geometry()
                    .ok_or("Wayland viewport has no matching committed buffer")?;
                (
                    layout.frame,
                    child.hidden(),
                    layout.dpr,
                    Some((layout.clip, size)),
                )
            }
        };
        let units = dpr / native_scale;
        let window_x = f64::from(frame.x) / units;
        let window_y = f64::from(frame.y) / units;
        frame.x = frame.x.saturating_sub(x);
        frame.y = frame.y.saturating_sub(y);
        let size = (ui.window.allocated_width(), ui.window.allocated_height());
        let mut geometry = frame.geometry(id, additional, size, units, dpr, hidden);
        geometry["windowX"] = window_x.into();
        geometry["windowTopY"] = window_y.into();
        if let Some((clip, (width, height))) = buffer {
            // wl_subsurface has no position readback. The source is submitted
            // protocol state plus the accepted Vulkan image's actual extent.
            geometry["geometrySource"] = "wayland-submitted".into();
            geometry["compositorVerified"] = false.into();
            geometry["waylandViewport"] = serde_json::json!({
                "windowX": window_x + f64::from(clip.x) / units,
                "windowTopY": window_y + f64::from(clip.y) / units,
                "width": f64::from(clip.width) / units,
                "height": f64::from(clip.height) / units,
            });
            geometry["deviceWidth"] = width.into();
            geometry["deviceHeight"] = height.into();
        }
        Ok(geometry)
    }
}

impl Ui {
    fn origin(&self) -> Result<(i32, i32), String> {
        self.webview
            .translate_coordinates(&self.window, 0, 0)
            .ok_or_else(|| "WebKitGTK window coordinates unavailable".into())
    }
}

impl Drop for Child {
    fn drop(&mut self) {
        if let Some(ui) = self.ui.take() {
            if !ui.is_owner() {
                // The default GLib main context is Tauri's GTK thread.
                glib::idle_add_once(move || drop(ui));
            }
        }
    }
}
