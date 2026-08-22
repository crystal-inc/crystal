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
use objc2_core_foundation::{CFRetained, CGPoint, CGRect, CGSize};
use objc2_core_graphics::CGMutablePath;
#[cfg(test)]
use objc2_core_graphics::CGPath;
use objc2_quartz_core::{CAShapeLayer, CATransaction};
use raw_window_handle::{HasWindowHandle, RawWindowHandle};

use crate::commands::{ToolbarGlassRect, ToolbarGlassRole};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum ToolbarGlassRoleStyle {
    Regular,
    Selected,
    TabBlur,
}

fn role_style(role: ToolbarGlassRole) -> ToolbarGlassRoleStyle {
    match role {
        ToolbarGlassRole::Selection => ToolbarGlassRoleStyle::Selected,
        ToolbarGlassRole::Bar | ToolbarGlassRole::Auxiliary => ToolbarGlassRoleStyle::Regular,
        ToolbarGlassRole::TabBlur => ToolbarGlassRoleStyle::TabBlur,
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

const TAB_BLUR_SAMPLE_OVERSCAN: f64 = 6.0;

fn tab_blur_sample_frame(visible_width: f64, visible_height: f64) -> CGRect {
    ns_rect(
        -TAB_BLUR_SAMPLE_OVERSCAN,
        -TAB_BLUR_SAMPLE_OVERSCAN,
        visible_width + TAB_BLUR_SAMPLE_OVERSCAN * 2.0,
        visible_height + TAB_BLUR_SAMPLE_OVERSCAN * 2.0,
    )
}

/// The blur owns one cheap rectangular sample, but its visible output follows
/// the tab's exact centre-plus-shoulders silhouette. In AppKit's bottom-left
/// coordinate system the two CSS `radial-gradient(... 10px)` shoulders become
/// these two quarter arcs.
fn tab_blur_visible_path(visible_width: f64, visible_height: f64) -> CFRetained<CGMutablePath> {
    let path = CGMutablePath::new();
    let radius = visible_height.min(visible_width / 2.0).max(0.0);
    let no_transform = std::ptr::null();

    unsafe {
        CGMutablePath::move_to_point(Some(&path), no_transform, 0.0, 0.0);
        CGMutablePath::add_line_to_point(Some(&path), no_transform, visible_width, 0.0);
        CGMutablePath::add_arc(
            Some(&path),
            no_transform,
            visible_width,
            radius,
            radius,
            -std::f64::consts::FRAC_PI_2,
            -std::f64::consts::PI,
            true,
        );
        CGMutablePath::add_line_to_point(Some(&path), no_transform, radius, radius);
        CGMutablePath::add_arc(
            Some(&path),
            no_transform,
            0.0,
            radius,
            radius,
            0.0,
            -std::f64::consts::FRAC_PI_2,
            true,
        );
    }
    CGMutablePath::close_subpath(Some(&path));
    path
}

fn update_tab_blur_mask(clip: &NSView, visible_width: f64, visible_height: f64) {
    let layer = clip.layer().expect("layer-backed tab blur clip");
    let mask = layer.mask().expect("tab blur shape mask");
    let bounds = ns_rect(0.0, 0.0, visible_width, visible_height);
    let current = mask.bounds().size;
    if current.width == visible_width && current.height == visible_height {
        return;
    }

    let shape = unsafe {
        (Retained::as_ptr(&mask) as *mut CAShapeLayer)
            .as_ref()
            .expect("tab blur CAShapeLayer mask")
    };
    let path = tab_blur_visible_path(visible_width, visible_height);

    // Geometry changes only when the tab itself changes width. Disable Core
    // Animation interpolation so switching pages cannot leave the blur one
    // frame behind the DOM silhouette.
    CATransaction::begin();
    CATransaction::setDisableActions(true);
    mask.setFrame(bounds);
    shape.setPath(Some(&path));
    CATransaction::commit();
}

fn make_surface(content: &NSView, mode: ToolbarGlassMode, role: ToolbarGlassRole) -> usize {
    let mtm = MainThreadMarker::new().expect("toolbar glass must run on the main thread");
    let zero = ns_rect(0.0, 0.0, 0.0, 0.0);
    if role_style(role) == ToolbarGlassRoleStyle::TabBlur {
        // Keep the visible output clipped to the tab's ten-pixel band, but let
        // the effect sample past every edge. Without this overscan, AppKit's
        // kernel cannot see content that enters by only a few pixels and it
        // also loses the sample at the two concave shoulders.
        let clip = NSView::initWithFrame(NSView::alloc(mtm), zero);
        clip.setWantsLayer(true);
        if let Some(layer) = clip.layer() {
            layer.setMasksToBounds(true);
            let mask = CAShapeLayer::layer();
            unsafe { layer.setMask(Some(&mask)) };
        }
        let view = NSVisualEffectView::initWithFrame(NSVisualEffectView::alloc(mtm), zero);
        view.setMaterial(NSVisualEffectMaterial::UnderPageBackground);
        view.setBlendingMode(NSVisualEffectBlendingMode::WithinWindow);
        view.setState(NSVisualEffectState::Active);
        // NSVisualEffectView uses a wider system kernel than the historical
        // CSS blur(6px). Blending it lightly restores the same restrained look
        // while leaving the renderer sharp immediately below the tab.
        view.setAlphaValue(0.28);
        clip.addSubview(&view);
        content.addSubview(&clip);
        return Retained::as_ptr(&clip) as usize;
    }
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
                ToolbarGlassRoleStyle::TabBlur => unreachable!(),
            }
            content.addSubview(&view);
            Retained::as_ptr(&view) as usize
        }
        ToolbarGlassMode::Vibrancy => {
            let view = NSVisualEffectView::initWithFrame(NSVisualEffectView::alloc(mtm), zero);
            view.setMaterial(match role_style(role) {
                ToolbarGlassRoleStyle::Regular => NSVisualEffectMaterial::Popover,
                ToolbarGlassRoleStyle::Selected => NSVisualEffectMaterial::Selection,
                ToolbarGlassRoleStyle::TabBlur => unreachable!(),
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
    if rect.role == ToolbarGlassRole::TabBlur {
        let clip = unsafe {
            (ptr as *mut NSView)
                .as_ref()
                .expect("live tab blur surface")
        };
        clip.setFrame(frame);
        update_tab_blur_mask(clip, rect.width, rect.height);
        let sample = clip.subviews().firstObject().expect("tab blur sample view");
        sample.setFrame(tab_blur_sample_frame(rect.width, rect.height));
        return;
    }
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
    fn tab_blur_samples_beyond_the_visible_band() {
        let frame = tab_blur_sample_frame(138.0, 10.0);

        assert_eq!(frame.origin.x, -6.0);
        assert_eq!(frame.origin.y, -6.0);
        assert_eq!(frame.size.width, 150.0);
        assert_eq!(frame.size.height, 22.0);
    }

    #[test]
    fn tab_blur_mask_follows_the_same_ten_pixel_shoulders_as_the_tab() {
        let path = tab_blur_visible_path(138.0, 10.0);
        let contains = |x, y| unsafe {
            CGPath::contains_point(Some(&path), std::ptr::null(), CGPoint::new(x, y), false)
        };

        assert!(contains(69.0, 9.0), "the tab centre stays visible");
        assert!(contains(9.0, 1.0), "the left shoulder stays visible");
        assert!(contains(129.0, 1.0), "the right shoulder stays visible");
        assert!(!contains(1.0, 9.0), "the left notch remains clipped");
        assert!(!contains(137.0, 9.0), "the right notch remains clipped");
    }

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
        assert_eq!(
            role_style(ToolbarGlassRole::TabBlur),
            ToolbarGlassRoleStyle::TabBlur
        );
    }
}
