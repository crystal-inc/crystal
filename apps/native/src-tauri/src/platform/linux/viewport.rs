//! wp_viewport coordinates are relative to the buffer attached at commit.
//! GTK may move a divider without asking the renderer for a new frame. Serialize
//! those commits with WSI without holding a lock across vkQueuePresentKHR.

use super::Rect;
use render_core::platform::vulkan::WaylandViewport;
use std::sync::Mutex;
use wayland_client::{protocol::wl_surface::WlSurface, Proxy};
use wayland_protocols::wp::viewporter::client::wp_viewport::WpViewport;

#[derive(Clone, Copy, PartialEq)]
pub(super) struct Layout {
    pub frame: Rect,
    pub clip: Rect,
    pub dpr: f64,
}

impl Layout {
    pub fn visible(self) -> bool {
        self.clip.width > 0 && self.clip.height > 0
    }

    pub fn origin(self) -> Result<(i32, i32), String> {
        let x = self.frame.x.checked_add(self.clip.x);
        let y = self.frame.y.checked_add(self.clip.y);
        x.zip(y)
            .ok_or_else(|| "Wayland canvas origin exceeds native coordinates".into())
    }
}

#[derive(Clone, Copy, PartialEq)]
struct Buffer {
    size: (i32, i32),
    layout: Option<Layout>,
}

#[derive(Default)]
struct State {
    layout: Option<Layout>,
    presenting: Option<Buffer>,
    committed: Option<Buffer>,
}

/// Only Wayland proxies cross the thread boundary. Their owner destroys them
/// on the GTK thread after the render host has joined.
pub(super) struct Viewport {
    surface: WlSurface,
    viewport: WpViewport,
    state: Mutex<State>,
}

impl Viewport {
    pub fn new(surface: WlSurface, viewport: WpViewport) -> Self {
        Self {
            surface,
            viewport,
            state: Mutex::default(),
        }
    }

    pub fn destroy(&self) {
        self.viewport.destroy();
    }

    pub fn set_layout(&self, layout: Layout) {
        let mut state = self.state.lock().unwrap_or_else(|e| e.into_inner());
        state.layout = Some(layout);
        self.commit_layout(&mut state);
    }

    pub fn geometry(&self) -> Option<(Layout, (i32, i32))> {
        let state = self.state.lock().unwrap_or_else(|e| e.into_inner());
        let buffer = state.committed?;
        let layout = buffer.layout?;
        (state.layout == Some(layout)).then_some((layout, buffer.size))
    }

    // A clip change during a present supersedes the earlier one. Apply only
    // the latest geometry, against the extent that actually reached WSI.
    fn commit_layout(&self, state: &mut State) {
        let Some(buffer) = state.committed.as_mut() else {
            return;
        };
        if state.presenting.is_some() || buffer.layout == state.layout {
            return;
        }
        buffer.layout = state.layout;
        self.configure(*buffer);
        self.surface.commit();
        // GTK may already have flushed and gone idle when WSI returns. The
        // display remains owned by GDK, including writable-socket retries.
        if let Some(backend) = self.surface.backend().upgrade() {
            let _ = backend.flush();
        }
    }

    fn configure(&self, buffer: Buffer) {
        let Some(layout) = buffer.layout.filter(|layout| layout.visible()) else {
            // The UI removes the subsurface role for an empty intersection.
            // Reset the source too, as the next image may be smaller.
            self.viewport.set_source(-1., -1., -1., -1.);
            self.viewport.set_destination(-1, -1);
            return;
        };
        let Layout { frame, clip, .. } = layout;
        if clip.width == frame.width && clip.height == frame.height {
            self.viewport.set_source(-1., -1., -1., -1.);
        } else {
            let (x, w) = crop(clip.x, clip.width, frame.width, buffer.size.0);
            let (y, h) = crop(clip.y, clip.height, frame.height, buffer.size.1);
            self.viewport.set_source(x, y, w, h);
        }
        self.viewport.set_destination(clip.width, clip.height);
    }
}

// Wayland fixed-point has eight fractional bits. Round both edges once,
// retaining at least one unit inside the image even during a large resize.
fn crop(start: i32, length: i32, logical: i32, pixels: i32) -> (f64, f64) {
    let end = f64::from(pixels) * 256.;
    let fixed = |v| (f64::from(v) * end / f64::from(logical)).round();
    let left = fixed(start).min(end - 1.);
    let right = fixed(start + length).clamp(left + 1., end);
    (left / 256., (right - left) / 256.)
}

impl WaylandViewport for Viewport {
    fn before_present(&self, width: i32, height: i32) {
        let mut state = self.state.lock().unwrap_or_else(|e| e.into_inner());
        let buffer = Buffer {
            size: (width, height),
            layout: state.layout,
        };
        if state.committed != Some(buffer) {
            self.configure(buffer);
        }
        state.presenting = Some(buffer);
    }

    fn after_present(&self, accepted: bool) {
        let mut state = self.state.lock().unwrap_or_else(|e| e.into_inner());
        // After a rejection the pending viewport cannot safely be committed
        // independently. The next present reissues it for its own image.
        state.committed = state.presenting.take().filter(|_| accepted);
        self.commit_layout(&mut state);
    }
}
