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

/// Update the layer frame (points) — call on the MAIN thread only.
pub fn set_layer_frame(layer: &CAMetalLayer, x: f64, y: f64, w: f64, h: f64) {
    layer.setFrame(CGRect::new(CGPoint::new(x, y), CGSize::new(w, h)));
}
