//! E2E-only actual compositor capture of this application's own window.
//! ScreenCaptureKit current-process content avoids a TCC consent flow. This is
//! an observation, never a renderer, scheduling, or image-resource owner.
use block2::RcBlock;
use objc2::AnyThread;
use objc2_app_kit::{NSBitmapImageFileType, NSBitmapImageRep, NSView};
use objc2_core_graphics::CGImage;
use objc2_foundation::{NSDictionary, NSError};
use objc2_screen_capture_kit::{
    SCContentFilter, SCScreenshotManager, SCShareableContent, SCStreamConfiguration,
};
use raw_window_handle::{HasWindowHandle, RawWindowHandle};
use std::sync::mpsc::Sender;

type CaptureResult = Result<Vec<u8>, String>;
/// Runs on native main thread. Callback payload pointers are borrowed only
/// during their documented callback lifetime; PNG bytes are copied before reply.
pub fn capture(window: &tauri::WebviewWindow, tx: Sender<CaptureResult>) -> Result<(), String> {
    let pointer = match window.window_handle().map_err(|e| e.to_string())?.as_raw() {
        RawWindowHandle::AppKit(handle) => handle.ns_view.as_ptr() as *mut NSView,
        _ => return Err("AppKit window required".to_owned()),
    };
    let view =
        unsafe { pointer.as_ref() }.ok_or_else(|| "native content view unavailable".to_owned())?;
    let native_window = view
        .window()
        .ok_or_else(|| "native window unavailable".to_owned())?;
    let number = native_window.windowNumber() as u32;
    let frame = native_window.frame();
    let dpr = native_window.backingScaleFactor();
    let width = (frame.size.width * dpr).round() as usize;
    let height = (frame.size.height * dpr).round() as usize;
    if width == 0 || height == 0 || width * height > 16_000_000 {
        return Err("own window capture exceeds 16MP observation bound".to_owned());
    }
    let content_block = RcBlock::new(
        move |content: *mut SCShareableContent, error: *mut NSError| {
            let result = (|| {
                if let Some(error) = unsafe { error.as_ref() } {
                    return Err(error.localizedDescription().to_string());
                }
                let content = unsafe { content.as_ref() }
                    .ok_or_else(|| "own-process shareable content unavailable".to_owned())?;
                let windows = unsafe { content.windows() };
                let own_window = windows
                    .iter()
                    .find(|window| unsafe { window.windowID() } == number)
                    .ok_or_else(|| {
                        "owned native window not present in ScreenCaptureKit".to_owned()
                    })?;
                let filter = unsafe {
                    SCContentFilter::initWithDesktopIndependentWindow(
                        SCContentFilter::alloc(),
                        &own_window,
                    )
                };
                let config = unsafe { SCStreamConfiguration::new() };
                unsafe {
                    config.setWidth(width);
                    config.setHeight(height);
                    config.setIgnoreShadowsSingleWindow(true);
                    config.setShowsCursor(false);
                }
                let reply = tx.clone();
                let image_block = RcBlock::new(move |image: *mut CGImage, error: *mut NSError| {
                    let outcome = (|| {
                        if let Some(error) = unsafe { error.as_ref() } {
                            return Err(error.localizedDescription().to_string());
                        }
                        let image = unsafe { image.as_ref() }
                            .ok_or_else(|| "own window compositor image unavailable".to_owned())?;
                        let bitmap =
                            NSBitmapImageRep::initWithCGImage(NSBitmapImageRep::alloc(), image);
                        let png = unsafe {
                            bitmap.representationUsingType_properties(
                                NSBitmapImageFileType::PNG,
                                &NSDictionary::new(),
                            )
                        }
                        .ok_or_else(|| "own window PNG encoding failed".to_owned())?;
                        Ok(png.to_vec())
                    })();
                    let _ = reply.send(outcome);
                });
                unsafe {
                    SCScreenshotManager::captureImageWithFilter_configuration_completionHandler(
                        &filter,
                        &config,
                        Some(&image_block),
                    );
                }
                Ok(())
            })();
            if let Err(error) = result {
                let _ = tx.send(Err(error));
            }
        },
    );
    unsafe {
        SCShareableContent::getCurrentProcessShareableContentWithCompletionHandler(&content_block);
    }
    Ok(())
}
