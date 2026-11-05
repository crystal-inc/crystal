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
use objc2_core_foundation::{CGRect, CGSize};
use objc2_metal::MTLPixelFormat;
use objc2_quartz_core::{CAAutoresizingMask, CALayer, CAMetalLayer, CATransaction};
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

/// Pin the injected layer to the WEBVIEW's frame.
///
/// The frame must match the webview exactly: the product mounts one full-window
/// canvas element inside it and the renderer sizes its framebuffer from that
/// element, so any mismatch makes the native and web sides disagree about the
/// surface size and fight over it. On macOS the content view is taller than the
/// webview by the title-bar band, which is why it is the wrong reference.
///
/// `WidthSizable | HeightSizable` then keeps them congruent: identical fixed
/// margins mean Core Animation resizes this layer as AppKit resizes the webview,
/// in the same main-thread pass — no round trip through the webview, which is
/// what used to make window geometry arrive late.
///
/// Rounding is left to AppKit's window mask; the canvas silhouette is the DOM
/// masks' job. Starts hidden — visibility is lifecycle (`set_layer_active`), not
/// geometry, so nothing paints behind non-editor routes.
fn configure_injected_layer(layer: &CAMetalLayer, frame: CGRect, scale: f64) {
    layer.setFrame(frame);
    layer.setAutoresizingMask(
        CAAutoresizingMask::LayerWidthSizable | CAAutoresizingMask::LayerHeightSizable,
    );
    layer.setContentsScale(scale);
    layer.setHidden(true);
}

/// Split the view-owned layer into its two audited application roles.
fn split_layer_handles(layer: Retained<CAMetalLayer>) -> (SendLayer, SendLayer) {
    // SAFETY: both installation paths call this after attaching/configuring the
    // layer on the main thread. The first handle is consumed by `host.rs`, whose
    // render thread only performs Metal device/drawable operations. The second
    // remains behind AppState's main-thread hops for visibility, scale, bounds
    // reads, and setup-failure removal. No unrestricted safe raw access exists.
    unsafe {
        (
            SendLayer::new_unchecked(layer.clone()),
            SendLayer::new_unchecked(layer),
        )
    }
}

/// Show or hide the canvas layer — the editor mounting / unmounting.
///
/// Actions are disabled so the layer snaps instead of fading: a standalone
/// sublayer does not inherit AppKit's suppression of implicit animations.
///
/// Call on the MAIN thread only.
pub fn set_layer_active(layer: &CAMetalLayer, active: bool) {
    CATransaction::begin();
    CATransaction::setDisableActions(true);
    layer.setHidden(!active);
    CATransaction::commit();
}

/// Update the layer's backing density (points → device pixels).
///
/// Call on the MAIN thread only.
pub fn set_layer_scale(layer: &CAMetalLayer, scale: f64) {
    if scale > 0.0 && layer.contentsScale() != scale {
        CATransaction::begin();
        CATransaction::setDisableActions(true);
        layer.setContentsScale(scale);
        CATransaction::commit();
    }
}

/// The layer's current size in DEVICE pixels — what the render thread must
/// rebuild its drawable and screen surface to.
///
/// Read after AppKit has resized the window: the autoresizing mask has already
/// grown the bounds, so this is authoritative without waiting on the webview.
///
/// Call on the MAIN thread only.
pub fn canvas_device_size(layer: &CAMetalLayer) -> Option<(i32, i32)> {
    let bounds = layer.bounds();
    let scale = layer.contentsScale();
    let width = (bounds.size.width * scale).round() as i32;
    let height = (bounds.size.height * scale).round() as i32;
    (width > 0 && height > 0).then_some((width, height))
}

/// Inject the Metal layer at sublayer index 0 of the window's content view (macOS).
///
/// Returns `(render, main)` handles to the SAME underlying layer — the render
/// handle crosses to the render thread (only it draws the layer after spawn), the
/// main handle stays here for `set_layer_active` updates driven from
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
    // At setup the webview is the content view's only subview (toolbar-glass
    // views are added later, on demand). Falling back to the full bounds keeps a
    // missing subview from leaving a zero-size canvas.
    let frame = view
        .subviews()
        .firstObject()
        .map(|webview| webview.frame())
        .unwrap_or_else(|| root.bounds());
    root.insertSublayer_atIndex(&layer, 0);
    configure_injected_layer(&layer, frame, scale);

    split_layer_handles(layer)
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

    // On iOS `root` IS the webview's own layer, so its bounds are already the
    // congruent rect the macOS path has to go looking for.
    let frame = root.bounds();
    root.insertSublayer_atIndex(&layer, 0);
    configure_injected_layer(&layer, frame, view.contentScaleFactor() as f64);

    // The webview must be see-through for the sublayer to show. The Tauri
    // `transparent` window option may not reach the iOS webview, so force it —
    // two levels deep into the WKWebView's internal scroll view.
    make_webview_transparent(view);

    // A canvas app must NOT scroll/bounce/pinch-zoom the PAGE — those gestures
    // belong to the editor (pan/zoom the scene), not the WKWebView's own scroll
    // view. Disable them on the internal `UIScrollView`.
    harden_webview_scroll(view);

    split_layer_handles(layer)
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

/// Explicit pane geometry. CSS origin is top-left of the webview, while the
/// injected parent layer uses the native webview frame and AppKit's origin.
/// Called only on the main thread. Render-thread owns drawableSize separately.
pub fn set_canvas_output_rect(
    layer: &CAMetalLayer,
    frame: CGRect,
    dpr: f64,
    full_window: bool,
    anchor_right: bool,
    clip: Option<CGRect>,
    scale_content: bool,
) {
    CATransaction::begin();
    CATransaction::setDisableActions(true);
    layer.setAutoresizingMask(if full_window {
        CAAutoresizingMask::LayerWidthSizable | CAAutoresizingMask::LayerHeightSizable
    } else {
        CAAutoresizingMask::empty()
    });
    // Geometry and rendering cross separate native threads. Until the next
    // drawable arrives, clip the previous frame at its stable screen edge;
    // CALayer's default Resize gravity stretches it to the new pane width.
    // Side's right edge is stable as its divider / Tokens opening moves; Main
    // stays at the window's left edge. Neither order of frame/rect arrival pans
    // the old image. Respect the texture's vertical orientation on both OSes.
    // SAFETY: QuartzCore exports these immutable NSString constants for the
    // entire process lifetime. No mutable framework storage is accessed here.
    // Presentation scaling keeps the drawable/camera fixed; ordinary pane resizing
    // retains the pinned-edge behavior above until its next rendered frame arrives.
    let gravity = unsafe {
        match (scale_content, anchor_right, layer.contentsAreFlipped()) {
            (true, _, _) => objc2_quartz_core::kCAGravityResize,
            (false, false, false) => objc2_quartz_core::kCAGravityTopLeft,
            (false, false, true) => objc2_quartz_core::kCAGravityBottomLeft,
            (false, true, false) => objc2_quartz_core::kCAGravityTopRight,
            (false, true, true) => objc2_quartz_core::kCAGravityBottomRight,
        }
    };
    layer.setContentsGravity(gravity);
    layer.setFrame(frame);
    layer.setContentsScale(dpr);
    layer.setMasksToBounds(true);
    if let Some(clip) = clip {
        // Reuse one inexpensive mask; the full-window drawable and its painted
        // pixels stay intact while a divider reveals or hides more of Main.
        let mask = layer.mask().unwrap_or_else(|| {
            let mask = CALayer::new();
            let color = objc2_core_graphics::CGColor::new_generic_gray(0.0, 1.0);
            mask.setBackgroundColor(Some(&color));
            mask
        });
        mask.setFrame(clip);
        // SAFETY: this Main-thread-owned mask is neither this layer nor any
        // ancestor and has no superlayer. CALayer retains it for this lifetime.
        unsafe { layer.setMask(Some(&mask)) };
    } else {
        // SAFETY: removing the owned mask cannot create a layer hierarchy cycle.
        unsafe { layer.setMask(None) };
    }
    CATransaction::commit();
}

/// Stable actual WKWebView identity from Tauri, independent of toolbar/glass
/// sibling insertion order. All conversions run only on the main thread.
#[cfg(target_os = "macos")]
pub fn canvas_native_frame(
    window: &tauri::WebviewWindow,
    webview_ptr: usize,
    css: CGRect,
) -> CGRect {
    use objc2_app_kit::NSView;
    let content_ptr = match window.window_handle().unwrap().as_raw() {
        RawWindowHandle::AppKit(h) => h.ns_view.as_ptr() as *mut NSView,
        _ => panic!("expected AppKit"),
    };
    let content = unsafe { content_ptr.as_ref().unwrap() };
    let webview = unsafe { (webview_ptr as *mut NSView).as_ref().unwrap() };
    let bounds = webview.bounds();
    let y = if webview.isFlipped() {
        bounds.origin.y + css.origin.y
    } else {
        bounds.origin.y + bounds.size.height - css.origin.y - css.size.height
    };
    let in_webview = CGRect::new(
        objc2_core_foundation::CGPoint::new(bounds.origin.x + css.origin.x, y),
        css.size,
    );
    content.convertRectToLayer(webview.convertRect_toView(in_webview, Some(content)))
}
#[cfg(target_os = "ios")]
pub fn canvas_native_frame(
    _window: &tauri::WebviewWindow,
    _webview_ptr: usize,
    css: CGRect,
) -> CGRect {
    css
}

/// Independent observation: convert the ACTUAL layer frame back through native
/// NSView coordinates to WKWebView CSS coordinates, rather than repeat setter math.
#[cfg(target_os = "macos")]
pub fn canvas_css_frame(
    window: &tauri::WebviewWindow,
    webview_ptr: usize,
    native: CGRect,
) -> CGRect {
    use objc2_app_kit::NSView;
    let content_ptr = match window.window_handle().unwrap().as_raw() {
        RawWindowHandle::AppKit(h) => h.ns_view.as_ptr() as *mut NSView,
        _ => panic!("expected AppKit"),
    };
    let content = unsafe { content_ptr.as_ref().unwrap() };
    let webview = unsafe { (webview_ptr as *mut NSView).as_ref().unwrap() };
    let in_webview =
        webview.convertRect_fromView(content.convertRectFromLayer(native), Some(content));
    let bounds = webview.bounds();
    let y = if webview.isFlipped() {
        in_webview.origin.y - bounds.origin.y
    } else {
        bounds.origin.y + bounds.size.height - in_webview.origin.y - in_webview.size.height
    };
    CGRect::new(
        objc2_core_foundation::CGPoint::new(in_webview.origin.x - bounds.origin.x, y),
        in_webview.size,
    )
}
#[cfg(target_os = "ios")]
pub fn canvas_css_frame(
    _window: &tauri::WebviewWindow,
    _webview_ptr: usize,
    native: CGRect,
) -> CGRect {
    native
}

#[cfg(target_os = "macos")]
pub fn canvas_window_frame(window: &tauri::WebviewWindow, native: CGRect) -> (CGRect, CGSize) {
    use objc2_app_kit::NSView;
    let content_ptr = match window.window_handle().unwrap().as_raw() {
        RawWindowHandle::AppKit(h) => h.ns_view.as_ptr() as *mut NSView,
        _ => panic!("expected AppKit"),
    };
    let content = unsafe { content_ptr.as_ref().unwrap() };
    let rect = content.convertRect_toView(content.convertRectFromLayer(native), None);
    let size = content.window().expect("live native window").frame().size;
    (
        CGRect::new(
            objc2_core_foundation::CGPoint::new(
                rect.origin.x,
                size.height - rect.origin.y - rect.size.height,
            ),
            rect.size,
        ),
        size,
    )
}
#[cfg(target_os = "ios")]
pub fn canvas_window_frame(_window: &tauri::WebviewWindow, native: CGRect) -> (CGRect, CGSize) {
    (native, native.size)
}
