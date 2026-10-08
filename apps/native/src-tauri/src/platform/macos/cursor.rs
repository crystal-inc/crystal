use objc2::{AnyThread, MainThreadMarker};
use objc2_app_kit::{NSApplication, NSCursor, NSImage};
use objc2_foundation::{NSData, NSPoint, NSSize};

/// CSS is the source of truth while the pointer moves. Reassert its current
/// artwork through AppKit when it changes under a stationary pointer: WebKit
/// otherwise sometimes leaves the previous image on screen until mouseMoved.
#[tauri::command]
pub fn set_canvas_cursor(
    window: tauri::Window,
    svg: Option<String>,
    hotspot_x: f64,
    hotspot_y: f64,
    keyword: String,
) -> Result<(), String> {
    window
        .run_on_main_thread(move || {
            let Some(mtm) = MainThreadMarker::new() else {
                return;
            };
            if !NSApplication::sharedApplication(mtm).isActive() {
                return;
            }
            let cursor = if let Some(svg) = svg {
                let bytes = svg.as_bytes();
                // SAFETY: NSData copies the bytes during this call.
                let data =
                    unsafe { NSData::dataWithBytes_length(bytes.as_ptr().cast(), bytes.len()) };
                let Some(image) = NSImage::initWithData(NSImage::alloc(), &data) else {
                    return;
                };
                let size = image.size();
                image.setSize(NSSize::new(size.width / 2.0, size.height / 2.0));
                NSCursor::initWithImage_hotSpot(
                    NSCursor::alloc(),
                    &image,
                    NSPoint::new(hotspot_x, hotspot_y),
                )
            } else {
                match keyword.as_str() {
                    "grab" => NSCursor::openHandCursor(),
                    "grabbing" => NSCursor::closedHandCursor(),
                    "crosshair" => NSCursor::crosshairCursor(),
                    "ew-resize" => NSCursor::columnResizeCursor(),
                    "ns-resize" => NSCursor::rowResizeCursor(),
                    "text" => NSCursor::IBeamCursor(),
                    "pointer" => NSCursor::pointingHandCursor(),
                    _ => NSCursor::arrowCursor(),
                }
            };
            cursor.set();
            NSCursor::setHiddenUntilMouseMoves(false);
        })
        .map_err(|error| error.to_string())
}

/// WKWebView hides the pointer after a handled key-down. Canvas shortcuts keep
/// the pointer relevant, so reveal it once their key-up reaches the webview.
#[tauri::command]
pub fn restore_canvas_cursor(window: tauri::Window) -> Result<(), String> {
    window
        .run_on_main_thread(|| NSCursor::setHiddenUntilMouseMoves(false))
        .map_err(|error| error.to_string())
}
