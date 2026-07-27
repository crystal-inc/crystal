//! `CAMetalLayer` creation + injection UNDER the webview (macOS + iOS).
//!
//! **macOS:** the window's content view (reached through `raw-window-handle`)
//! becomes layer-backed and the Metal layer goes in at sublayer index 0 — the
//! `WKWebView` subview's layer composites ABOVE it, so the transparent webview
//! shows the Metal content through wherever the page is see-through (the canvas
//! hole).
//!
//! **iOS:** the webview's root `UIView` (a `UiKit` raw handle) already has a
//! backing layer (no `setWantsLayer`); the Metal layer goes in at sublayer 0 the
//! same way, and the WKWebView subtree is forced transparent so the sublayer
//! shows through (Tauri's `transparent` window option doesn't reach the iOS
//! webview).
//!
//! Everything here runs on the MAIN thread (the view is main-thread-owned); the
//! layer's `MTLDevice` is set later ON THE RENDER THREAD (see `host.rs`) so the
//! layer, the Skia context, and the present queue share one device.

use objc2::rc::Retained;
use objc2_core_foundation::{CGPoint, CGRect, CGSize};
use objc2_metal::MTLPixelFormat;
use objc2_quartz_core::{CALayer, CAMetalLayer};
#[cfg(target_os = "macos")]
use objc2_quartz_core::CACornerMask;
use raw_window_handle::{HasWindowHandle, RawWindowHandle};

use render_core::platform::metal::SendLayer;

/// Build a bare `CAMetalLayer` configured for render-core. No device is set here
/// — the render thread sets it inside the host builder so all three (layer, Skia
/// context, present queue) share one `MTLDevice`.
fn make_metal_layer(drawable_size: (f64, f64)) -> Retained<CAMetalLayer> {
    let layer = CAMetalLayer::new();
    layer.setPixelFormat(MTLPixelFormat::BGRA8Unorm);
    layer.setPresentsWithTransaction(false);
    // Lets Skia's blend modes work (the framebuffer is not write-only).
    layer.setFramebufferOnly(false);
    layer.setDrawableSize(CGSize::new(drawable_size.0, drawable_size.1));
    layer
}

/// Configure the freshly-injected layer with a ZERO-SIZE frame + the view's
/// content scale. Shared by both platforms: on non-editor routes (the workspace
/// picker) no canvas is mounted and `set_canvas_rect` never fires, so a
/// full-view layer would paint the render-core background (dot grid) behind the
/// whole page. The layer becomes visible only when the editor mounts and pushes
/// its first canvas rect; leaving the editor zeroes it again (the TS
/// `wireCanvasRect` dispose pushes a zero rect).
fn configure_injected_layer(layer: &CAMetalLayer, scale: f64) {
    layer.setFrame(CGRect::new(CGPoint::new(0.0, 0.0), CGSize::new(0.0, 0.0)));
    layer.setContentsScale(scale);
    #[cfg(target_os = "macos")]
    {
        layer.setCornerRadius(16.0);
        layer.setMaskedCorners(
            CACornerMask::LayerMinXMinYCorner
                | CACornerMask::LayerMaxXMinYCorner
                | CACornerMask::LayerMinXMaxYCorner
                | CACornerMask::LayerMaxXMaxYCorner,
        );
        layer.setMasksToBounds(true);
    }
}

/// Inject the Metal layer at sublayer index 0 of the window's content view (macOS).
///
/// Returns `(render, main)` handles to the SAME underlying layer — the render
/// handle crosses to the render thread (only it draws the layer after spawn), the
/// main handle stays here for `set_layer_frame` updates driven from
/// `run_on_main_thread` closures.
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

    let scale = view.window().map(|w| w.backingScaleFactor()).unwrap_or(2.0);
    configure_injected_layer(&layer, scale);

    root.insertSublayer_atIndex(&layer, 0);

    (SendLayer(layer.clone()), SendLayer(layer))
}

/// Inject the Metal layer at sublayer index 0 of the webview's root `UIView`
/// layer (iOS), then force the webview subtree transparent so it shows through.
///
/// Returns the same `(render, main)` pair as the macOS path:
/// `RawWindowHandle::UiKit` → `UIView` → `view.layer()` → inject →
/// `setContentsScale(view.contentScaleFactor())` → `make_webview_transparent`.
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
    // UIView always has a backing layer (unlike NSView — no setWantsLayer needed).
    let root: Retained<CALayer> = view.layer();

    configure_injected_layer(&layer, view.contentScaleFactor() as f64);

    root.insertSublayer_atIndex(&layer, 0);

    // The webview must be see-through for the sublayer to show. The Tauri
    // `transparent` window option may not reach the iOS webview, so force it —
    // two levels deep into the WKWebView's internal scroll view.
    make_webview_transparent(view);

    // A canvas app must NOT scroll/bounce/pinch-zoom the PAGE — those gestures
    // belong to the editor (pan/zoom the scene), not the WKWebView's own scroll
    // view. Disable them on the internal `UIScrollView`.
    harden_webview_scroll(view);

    (SendLayer(layer.clone()), SendLayer(layer))
}

/// Recursively clear opacity/background so the injected Metal layer shows through
/// the WKWebView (and its internal WKScrollView) on iOS.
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

/// Walk the webview subtree (same two levels the transparency loop relies on) and
/// disable page scroll/bounce/zoom on the WKWebView's internal `UIScrollView`.
///
/// The WKWebView owns a private `WKScrollView` (a `UIScrollView` subclass) as its
/// first subview; every touch that isn't consumed by page content otherwise pans
/// or rubber-bands the page and pinch-zooms it. A canvas editor routes those
/// gestures to the scene through pointer events, so the page scroll view must be
/// inert. We locate it by downcasting each subview to `UIScrollView` (objc2's
/// class-checked `downcast_ref`, the mirror of an `isKindOfClass:` test) rather
/// than assuming a fixed subview index.
#[cfg(target_os = "ios")]
fn harden_webview_scroll(view: &objc2_ui_kit::UIView) {
    use objc2_ui_kit::UIScrollView;

    fn disable_page_gestures(scroll: &UIScrollView) {
        // No rubber-band overscroll at the page edges.
        scroll.setBounces(false);
        // No page panning at all — the canvas owns pan.
        scroll.setScrollEnabled(false);
        // Pin the zoom range to 1× and kill zoom rubber-banding so double-tap /
        // pinch can never scale the PAGE (CSS `user-scalable=no` alone doesn't
        // reliably stop WKWebView's own pinch zoom).
        scroll.setMinimumZoomScale(1.0);
        scroll.setMaximumZoomScale(1.0);
        scroll.setBouncesZoom(false);
    }

    for sub in view.subviews().iter() {
        if let Some(scroll) = sub.downcast_ref::<UIScrollView>() {
            disable_page_gestures(scroll);
        }
        for inner in sub.subviews().iter() {
            if let Some(scroll) = inner.downcast_ref::<UIScrollView>() {
                disable_page_gestures(scroll);
            }
        }
    }
}

/// Update the layer frame from a CSS-space (top-left origin) rect, in points.
///
/// The y handling is per-OS:
///
/// - **macOS** — the content view's `CALayer` uses a bottom-left origin (the
///   NSView is not flipped), so the y coordinate is flipped:
///   `y_layer = viewport_h - y_css - h`. `viewport_h` is the WEBVIEW's height
///   (`window.innerHeight`) — the webview's bottom edge is flush with the content
///   view's bottom, while its top sits below the macOS title-bar band, so
///   anchoring the flip to the (taller) superlayer height would float the layer
///   up by that band.
/// - **iOS** — UIKit layer geometry is TOP-LEFT origin, so `y` passes straight
///   through, no flip (spike coordinate fact; `viewport_h` is unused here).
///
/// Call on the MAIN thread only.
pub fn set_layer_frame(layer: &CAMetalLayer, x: f64, y: f64, w: f64, h: f64, viewport_h: f64) {
    #[cfg(target_os = "macos")]
    let y_layer = viewport_h - y - h;
    #[cfg(target_os = "ios")]
    let y_layer = {
        let _ = viewport_h;
        y
    };
    layer.setFrame(CGRect::new(CGPoint::new(x, y_layer), CGSize::new(w, h)));
}
