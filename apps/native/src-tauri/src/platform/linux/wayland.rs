//! Own the child wl_surface on GTK's connection. GTK destroys its own
//! wl_surface on hide, so visibility changes only the child's subsurface role.

use super::{
    viewport::{Layout, Viewport},
    Handles, Rect,
};
use gtk::{gdk, prelude::*};
use raw_window_handle::{WaylandDisplayHandle, WaylandWindowHandle};
use std::cell::{Cell, RefCell};
use std::ptr::NonNull;
use std::sync::Arc;
use wayland_client::{
    backend::{Backend, ObjectId},
    delegate_noop,
    globals::{registry_queue_init, GlobalListContents},
    protocol::{
        wl_compositor::WlCompositor, wl_region::WlRegion, wl_registry,
        wl_subcompositor::WlSubcompositor, wl_subsurface::WlSubsurface, wl_surface::WlSurface,
    },
    Connection, Dispatch, EventQueue, Proxy, QueueHandle,
};
use wayland_protocols::wp::viewporter::client::{
    wp_viewport::WpViewport, wp_viewporter::WpViewporter,
};

pub(super) struct Child {
    parent: gdk::Window,
    connection: Connection,
    queue: RefCell<EventQueue<Events>>,
    surface: WlSurface,
    subcompositor: WlSubcompositor,
    pub viewport: Arc<Viewport>,
    role: RefCell<Option<WlSubsurface>>,
    active: Cell<bool>,
    position: Cell<Option<(i32, i32)>>,
}

impl Child {
    pub fn new(parent: &gdk::Window) -> Result<(Self, Handles), String> {
        // SAFETY: install verified the Wayland GDK backend. Retaining the
        // parent keeps its display alive. The borrowed connection never
        // disconnects it and uses a separate queue for our own objects.
        let display = unsafe {
            gdk_wayland_sys::gdk_wayland_display_get_wl_display(parent.display().as_ptr().cast())
        };
        let display = NonNull::new(display).ok_or("Wayland display unavailable")?;
        let backend = unsafe { Backend::from_foreign_display(display.as_ptr().cast()) };
        let connection = Connection::from_backend(backend);
        parent_surface(parent, &connection)?;
        let (globals, queue) =
            registry_queue_init::<Events>(&connection).map_err(|e| e.to_string())?;
        let q = queue.handle();
        let compositor: WlCompositor = globals
            .bind(&q, 1..=4, ())
            .map_err(|e| format!("wl_compositor: {e}"))?;
        let subcompositor: WlSubcompositor = globals
            .bind(&q, 1..=1, ())
            .map_err(|e| format!("wl_subcompositor: {e}"))?;
        let viewporter: WpViewporter = globals
            .bind(&q, 1..=1, ())
            .map_err(|e| format!("wp_viewporter: {e}"))?;
        globals.destroy();
        let surface = compositor.create_surface(&q, ());
        let region = compositor.create_region(&q, ());
        surface.set_input_region(Some(&region));
        region.destroy();
        let viewport = viewporter.get_viewport(&surface, &q, ());
        viewporter.destroy();
        let child = Self {
            parent: parent.clone(),
            connection,
            queue: RefCell::new(queue),
            viewport: Arc::new(Viewport::new(surface.clone(), viewport)),
            surface,
            subcompositor,
            role: RefCell::new(None),
            active: Cell::new(false),
            position: Cell::new(None),
        };
        let ptr =
            NonNull::new(child.surface.id().as_ptr().cast()).ok_or("Wayland canvas unavailable")?;
        Ok((
            child,
            Handles(
                WaylandDisplayHandle::new(display).into(),
                WaylandWindowHandle::new(ptr).into(),
            ),
        ))
    }

    pub fn set_active(&self, active: bool) {
        self.active.set(active);
        // GTK may already have unmapped the parent during shutdown. The next
        // layout will retry attachment against the current parent surface.
        let _ = self.position_role(self.position.get());
        self.parent.display().flush();
    }

    fn position_role(&self, position: Option<(i32, i32)>) -> Result<(), String> {
        let mut role = self.role.borrow_mut();
        let Some((x, y)) = position.filter(|_| self.active.get()) else {
            if let Some(subsurface) = role.take() {
                subsurface.destroy();
            }
            return Ok(());
        };
        if role.is_none() {
            let parent = parent_surface(&self.parent, &self.connection)?;
            let sub = self.subcompositor.get_subsurface(
                &self.surface,
                &parent,
                &self.queue.borrow().handle(),
                (),
            );
            sub.place_below(&parent);
            sub.set_desync();
            *role = Some(sub);
        }
        if let Some(sub) = role.as_ref() {
            sub.set_position(x, y);
        }
        Ok(())
    }

    pub fn set_rect(&self, frame: Rect, clip: Option<Rect>, dpr: f64) -> Result<(), String> {
        let layout = Layout {
            frame,
            clip: clip.unwrap_or(Rect {
                x: 0,
                y: 0,
                ..frame
            }),
            dpr,
        };
        let position = layout.visible().then(|| layout.origin()).transpose()?;
        self.queue
            .borrow_mut()
            .dispatch_pending(&mut Events)
            .map_err(|e| e.to_string())?;
        self.position_role(position)?;
        self.position.set(position);
        self.viewport.set_layout(layout);
        self.parent.display().flush();
        Ok(())
    }

    pub fn hidden(&self) -> bool {
        self.role.borrow().is_none() || !self.parent.is_visible()
    }
}

fn parent_surface(window: &gdk::Window, connection: &Connection) -> Result<WlSurface, String> {
    // SAFETY: called only for a Wayland parent on GTK's thread. Use the
    // borrowed proxy synchronously, never cache it across a GTK unmap.
    let id = unsafe {
        let ptr = gdk_wayland_sys::gdk_wayland_window_get_wl_surface(window.as_ptr().cast());
        if ptr.is_null() {
            return Err("GTK window has no mapped Wayland surface".into());
        }
        ObjectId::from_ptr(WlSurface::interface(), ptr.cast()).map_err(|e| e.to_string())?
    };
    WlSurface::from_id(connection, id).map_err(|e| e.to_string())
}

impl Drop for Child {
    fn drop(&mut self) {
        self.set_active(false);
        self.viewport.destroy();
        self.surface.destroy();
        self.subcompositor.destroy();
        self.parent.display().flush();
    }
}

struct Events;
impl Dispatch<wl_registry::WlRegistry, GlobalListContents> for Events {
    fn event(
        _: &mut Self,
        _: &wl_registry::WlRegistry,
        _: wl_registry::Event,
        _: &GlobalListContents,
        _: &Connection,
        _: &QueueHandle<Self>,
    ) {
    }
}
delegate_noop!(Events: ignore WlCompositor);
delegate_noop!(Events: ignore WlSubcompositor);
delegate_noop!(Events: ignore WlSubsurface);
delegate_noop!(Events: ignore WlSurface);
delegate_noop!(Events: ignore WlRegion);
delegate_noop!(Events: ignore WpViewporter);
delegate_noop!(Events: ignore WpViewport);
