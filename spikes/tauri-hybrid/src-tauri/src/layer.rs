//! CAMetalLayer creation + injection UNDER the webview.
//! macOS: the window content view (from raw-window-handle) becomes layer-backed
//! and the metal layer goes in at sublayer index 0 — the WKWebView subview's
//! layer composites above it. Main thread only.

use objc2::rc::Retained;
use objc2_core_foundation::{CGPoint, CGRect, CGSize};
use objc2_metal::{MTLCreateSystemDefaultDevice, MTLDevice};
use objc2_quartz_core::{CALayer, CAMetalLayer};
use raw_window_handle::{HasWindowHandle, RawWindowHandle};

use crate::render::SendLayer;

fn make_metal_layer(drawable_size: (f64, f64)) -> Retained<CAMetalLayer> {
    let device = MTLCreateSystemDefaultDevice().expect("no Metal device");
    let layer = CAMetalLayer::new();
    layer.setDevice(Some(&device));
    layer.setPixelFormat(objc2_metal::MTLPixelFormat::BGRA8Unorm);
    layer.setPresentsWithTransaction(false);
    layer.setFramebufferOnly(false);
    layer.setDrawableSize(CGSize::new(drawable_size.0, drawable_size.1));
    layer
}

/// Returns (render-thread handle, main-thread handle) for the same layer.
/// The main-thread handle is used ONLY for setFrame/setContentsScale from
/// run_on_main_thread closures (Task 5).
#[cfg(target_os = "macos")]
pub fn install_canvas_layer(
    window: &tauri::WebviewWindow,
    initial_drawable: (f64, f64),
) -> (SendLayer, SendLayer) {
    use objc2_app_kit::NSView;

    let layer = make_metal_layer(initial_drawable);

    let view_ptr = match window.window_handle().unwrap().as_raw() {
        RawWindowHandle::AppKit(h) => h.ns_view.as_ptr() as *mut NSView,
        _ => panic!("expected an AppKit window handle"),
    };
    let view = unsafe { view_ptr.as_ref().unwrap() };
    view.setWantsLayer(true);
    let root: Retained<CALayer> = view.layer().expect("content view has no layer");

    // Fill the whole window initially; Task 5 narrows it to the canvas rect.
    let bounds = root.bounds();
    layer.setFrame(bounds);
    let scale = view.window().map(|w| w.backingScaleFactor()).unwrap_or(2.0);
    layer.setContentsScale(scale);

    unsafe { root.insertSublayer_atIndex(&layer, 0) };

    (SendLayer(layer.clone()), SendLayer(layer))
}

/// iOS variant: inject the metal layer as sublayer 0 of the webview's root
/// UIView layer, and force the webview subviews transparent so it shows through.
#[cfg(target_os = "ios")]
pub fn install_canvas_layer(
    window: &tauri::WebviewWindow,
    initial_drawable: (f64, f64),
) -> (SendLayer, SendLayer) {
    use objc2_ui_kit::UIView;

    let layer = make_metal_layer(initial_drawable);

    let view_ptr = match window.window_handle().unwrap().as_raw() {
        RawWindowHandle::UiKit(h) => h.ui_view.as_ptr() as *mut UIView,
        _ => panic!("expected a UiKit window handle"),
    };
    let view = unsafe { view_ptr.as_ref().unwrap() };
    // UIView always has a backing layer (unlike NSView, no setWantsLayer needed).
    let root: Retained<CALayer> = view.layer();

    // Fill the whole view initially; set_canvas_rect narrows it to the hole.
    let bounds = root.bounds();
    layer.setFrame(bounds);
    layer.setContentsScale(view.contentScaleFactor());

    root.insertSublayer_atIndex(&layer, 0);

    // The webview must be see-through for the sublayer to show. The Tauri
    // `transparent` window option may not reach the iOS webview — force it,
    // one level deep into the WKWebView's internal scroll view too.
    make_webview_transparent(view);

    (SendLayer(layer.clone()), SendLayer(layer))
}

/// Recursively clear opacity/background so the injected metal layer shows
/// through the WKWebView (and its internal WKScrollView) on iOS.
#[cfg(target_os = "ios")]
fn make_webview_transparent(view: &objc2_ui_kit::UIView) {
    for sub in view.subviews().iter() {
        sub.setOpaque(false);
        sub.setBackgroundColor(None);
        for inner in sub.subviews().iter() {
            inner.setOpaque(false);
            inner.setBackgroundColor(None);
        }
    }
}

/// Update the layer frame (points) — call on the MAIN thread only.
pub fn set_layer_frame(layer: &CAMetalLayer, x: f64, y: f64, w: f64, h: f64) {
    layer.setFrame(CGRect::new(CGPoint::new(x, y), CGSize::new(w, h)));
}
