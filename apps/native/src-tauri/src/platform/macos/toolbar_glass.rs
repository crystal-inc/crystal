//! Native AppKit backing surfaces for the HTML toolbar.
//!
//! The views live below WKWebView and above the Metal canvas. The web toolbar
//! remains responsible for controls and hit testing; AppKit only renders glass.

use std::collections::HashMap;

use objc2::rc::Retained;
use objc2::{MainThreadMarker, MainThreadOnly};
use objc2_app_kit::{
    NSColor, NSGlassEffectContainerView, NSGlassEffectView, NSGlassEffectViewStyle, NSView,
    NSVisualEffectBlendingMode, NSVisualEffectMaterial, NSVisualEffectState, NSVisualEffectView,
    NSWindowOrderingMode,
};
use objc2_core_foundation::{CGPoint, CGRect, CGSize};
use raw_window_handle::{HasWindowHandle, RawWindowHandle};

use crate::commands::{ToolbarGlassRect, ToolbarGlassRole};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum ToolbarGlassRoleStyle {
    Regular,
    Selected,
}

fn role_style(role: ToolbarGlassRole) -> ToolbarGlassRoleStyle {
    match role {
        ToolbarGlassRole::Selection => ToolbarGlassRoleStyle::Selected,
        ToolbarGlassRole::Bar | ToolbarGlassRole::Auxiliary => ToolbarGlassRoleStyle::Regular,
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum ToolbarGlassMode {
    Liquid,
    Vibrancy,
}

impl ToolbarGlassMode {
    pub(crate) fn as_str(self) -> &'static str {
        match self {
            Self::Liquid => "liquid",
            Self::Vibrancy => "vibrancy",
        }
    }
}

pub(crate) fn preferred_mode() -> ToolbarGlassMode {
    if objc2::available!(macos = 26.0) {
        ToolbarGlassMode::Liquid
    } else {
        ToolbarGlassMode::Vibrancy
    }
}

/// AppKit objects are retained by their superviews. We store only addresses in
/// Tauri state so the state remains Send + Sync; every dereference and mutation
/// happens on the main thread before a view can be removed.
#[derive(Default)]
pub(crate) struct ToolbarGlassState {
    mode: Option<ToolbarGlassMode>,
    container: Option<usize>,
    content: Option<usize>,
    surfaces: HashMap<ToolbarGlassRole, usize>,
}

impl ToolbarGlassState {
    pub(crate) fn new() -> Self {
        Self::default()
    }
}

fn ns_rect(x: f64, y: f64, width: f64, height: f64) -> CGRect {
    CGRect::new(CGPoint::new(x, y), CGSize::new(width, height))
}

fn root_view(window: &tauri::WebviewWindow) -> &NSView {
    let ptr = match window.window_handle().expect("window handle").as_raw() {
        RawWindowHandle::AppKit(handle) => handle.ns_view.as_ptr() as *mut NSView,
        _ => panic!("expected AppKit window handle"),
    };
    // The Tauri window owns this view for the lifetime of the command.
    unsafe { ptr.as_ref().expect("missing AppKit content view") }
}

fn add_below_webview(root: &NSView, view: &NSView) {
    let subviews = root.subviews();
    let webview = subviews.firstObject();
    root.addSubview_positioned_relativeTo(view, NSWindowOrderingMode::Below, webview.as_deref());
}

fn clear_views(state: &mut ToolbarGlassState) {
    if let Some(ptr) = state.container.take() {
        let view = unsafe { (ptr as *mut NSView).as_ref().expect("live glass container") };
        view.removeFromSuperview();
    }
    state.content = None;
    state.surfaces.clear();
    state.mode = None;
}

fn install_container(root: &NSView, state: &mut ToolbarGlassState, mode: ToolbarGlassMode) {
    let mtm = MainThreadMarker::new().expect("toolbar glass must run on the main thread");
    let frame = root.bounds();

    match mode {
        ToolbarGlassMode::Liquid => {
            let container = NSGlassEffectContainerView::initWithFrame(
                NSGlassEffectContainerView::alloc(mtm),
                frame,
            );
            container.setSpacing(0.0);
            let content = NSView::initWithFrame(NSView::alloc(mtm), frame);
            container.setContentView(Some(&content));
            add_below_webview(root, &container);
            state.container = Some(Retained::as_ptr(&container) as usize);
            state.content = Some(Retained::as_ptr(&content) as usize);
        }
        ToolbarGlassMode::Vibrancy => {
            let container = NSView::initWithFrame(NSView::alloc(mtm), frame);
            add_below_webview(root, &container);
            let ptr = Retained::as_ptr(&container) as usize;
            state.container = Some(ptr);
            state.content = Some(ptr);
        }
    }
    state.mode = Some(mode);
}

fn make_surface(content: &NSView, mode: ToolbarGlassMode, role: ToolbarGlassRole) -> usize {
    let mtm = MainThreadMarker::new().expect("toolbar glass must run on the main thread");
    let zero = ns_rect(0.0, 0.0, 0.0, 0.0);
    match mode {
        ToolbarGlassMode::Liquid => {
            let view = NSGlassEffectView::initWithFrame(NSGlassEffectView::alloc(mtm), zero);
            match role_style(role) {
                ToolbarGlassRoleStyle::Regular => {
                    view.setStyle(NSGlassEffectViewStyle::Regular);
                }
                ToolbarGlassRoleStyle::Selected => {
                    view.setStyle(NSGlassEffectViewStyle::Clear);
                    let tint = NSColor::colorWithWhite_alpha(0.5, 0.16);
                    view.setTintColor(Some(&tint));
                }
            }
            content.addSubview(&view);
            Retained::as_ptr(&view) as usize
        }
        ToolbarGlassMode::Vibrancy => {
            let view = NSVisualEffectView::initWithFrame(NSVisualEffectView::alloc(mtm), zero);
            view.setMaterial(match role_style(role) {
                ToolbarGlassRoleStyle::Regular => NSVisualEffectMaterial::Popover,
                ToolbarGlassRoleStyle::Selected => NSVisualEffectMaterial::Selection,
            });
            view.setBlendingMode(NSVisualEffectBlendingMode::WithinWindow);
            view.setState(NSVisualEffectState::Active);
            content.addSubview(&view);
            Retained::as_ptr(&view) as usize
        }
    }
}

fn set_surface_frame(ptr: usize, mode: ToolbarGlassMode, rect: &ToolbarGlassRect, viewport_h: f64) {
    let frame = ns_rect(
        rect.x,
        viewport_h - rect.y - rect.height,
        rect.width,
        rect.height,
    );
    match mode {
        ToolbarGlassMode::Liquid => {
            let view = unsafe {
                (ptr as *mut NSGlassEffectView)
                    .as_ref()
                    .expect("live liquid glass surface")
            };
            view.setFrame(frame);
            view.setCornerRadius(rect.corner_radius);
        }
        ToolbarGlassMode::Vibrancy => {
            let view = unsafe {
                (ptr as *mut NSVisualEffectView)
                    .as_ref()
                    .expect("live vibrancy surface")
            };
            view.setFrame(frame);
            view.setWantsLayer(true);
            if let Some(layer) = view.layer() {
                layer.setCornerRadius(rect.corner_radius);
                layer.setMasksToBounds(true);
            }
        }
    }
}

pub(crate) fn update(
    window: &tauri::WebviewWindow,
    state: &mut ToolbarGlassState,
    rects: &[ToolbarGlassRect],
    viewport_h: f64,
) -> ToolbarGlassMode {
    let root = root_view(window);
    let mode = preferred_mode();
    if rects.is_empty() {
        clear_views(state);
        return mode;
    }
    if state.mode != Some(mode) || state.container.is_none() {
        clear_views(state);
        install_container(root, state, mode);
    }

    let container = unsafe {
        (state.container.expect("installed glass container") as *mut NSView)
            .as_ref()
            .expect("live glass container")
    };
    container.setFrame(root.bounds());
    let content = unsafe {
        (state.content.expect("installed glass content") as *mut NSView)
            .as_ref()
            .expect("live glass content")
    };
    content.setFrame(root.bounds());

    let stale_roles: Vec<_> = state
        .surfaces
        .keys()
        .copied()
        .filter(|role| !rects.iter().any(|rect| rect.role == *role))
        .collect();
    for role in stale_roles {
        let ptr = state.surfaces.remove(&role).expect("known stale role");
        let view = unsafe { (ptr as *mut NSView).as_ref().expect("live glass surface") };
        view.removeFromSuperview();
    }

    for rect in rects {
        let ptr = *state
            .surfaces
            .entry(rect.role)
            .or_insert_with(|| make_surface(content, mode, rect.role));
        set_surface_frame(ptr, mode, rect, viewport_h);
    }
    mode
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn semantic_roles_map_to_native_styles() {
        assert_eq!(
            role_style(ToolbarGlassRole::Bar),
            ToolbarGlassRoleStyle::Regular
        );
        assert_eq!(
            role_style(ToolbarGlassRole::Selection),
            ToolbarGlassRoleStyle::Selected
        );
        assert_eq!(
            role_style(ToolbarGlassRole::Auxiliary),
            ToolbarGlassRoleStyle::Regular
        );
    }
}
