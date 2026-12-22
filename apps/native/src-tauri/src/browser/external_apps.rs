//! System URL destinations. The webview receives opaque handler IDs, never executable paths.
use serde::Serialize;

#[cfg(target_os = "linux")]
#[path = "external_apps/linux.rs"]
mod platform;
#[cfg(target_os = "windows")]
#[path = "external_apps/windows.rs"]
mod platform;

#[derive(Serialize)]
pub struct ExternalBrowser {
    id: String,
    name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    icon: Option<String>,
}

fn web_url(value: &str) -> Result<String, String> {
    super::types::web_address(value)
        .map(String::from)
        .ok_or_else(|| "Enter a full HTTP or HTTPS address without credentials.".into())
}

/// `web_url` has already normalized the scheme and restricted it to HTTP(S).
#[cfg(any(target_os = "linux", target_os = "windows"))]
fn scheme(url: &str) -> &'static str {
    if url.starts_with("https:") {
        "https"
    } else {
        "http"
    }
}

#[tauri::command]
pub async fn browser_list_external_apps(
    webview: tauri::Webview,
    url: String,
) -> Result<Vec<ExternalBrowser>, String> {
    super::editor_document(&webview)?;
    let url = web_url(&url)?;
    #[cfg(target_os = "macos")]
    {
        use tauri::Manager;
        return super::on_main(webview.app_handle(), move || macos::list(&url)).await;
    }
    #[cfg(any(target_os = "windows", target_os = "linux"))]
    {
        tauri::async_runtime::spawn_blocking(move || {
            let mut browsers: Vec<_> = platform::handlers(scheme(&url))
                .into_iter()
                .map(|(browser, _)| browser)
                .collect();
            browsers.sort_by_key(|browser| browser.name.to_lowercase());
            browsers
        })
        .await
        .map_err(|_| "Listing system browsers was cancelled".to_string())
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows", target_os = "linux")))]
    {
        let _ = url;
        Ok(Vec::new())
    }
}

#[tauri::command]
pub async fn browser_open_external_app(
    webview: tauri::Webview,
    url: String,
    application_id: String,
) -> Result<(), String> {
    super::editor_document(&webview)?;
    let url = web_url(&url)?;
    #[cfg(target_os = "macos")]
    {
        use tauri::Manager;
        let (send, receive) = tokio::sync::oneshot::channel();
        super::on_main(webview.app_handle(), move || {
            macos::open(&url, &application_id, send)
        })
        .await?;
        receive
            .await
            .map_err(|_| "Opening the browser was cancelled".to_string())?
    }
    #[cfg(any(target_os = "windows", target_os = "linux"))]
    {
        tauri::async_runtime::spawn_blocking(move || {
            // Resolve again for this scheme. Neither a stale ID nor an arbitrary
            // path from IPC can select an unregistered application.
            let (_, handler) = platform::handlers(scheme(&url))
                .into_iter()
                .find(|(browser, _)| browser.id == application_id)
                .ok_or("This browser is no longer available")?;
            platform::launch(handler, &url)
        })
        .await
        .map_err(|_| "Opening the browser was cancelled".to_string())?
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows", target_os = "linux")))]
    {
        let _ = (url, application_id);
        Err("Choosing a system browser is unavailable".into())
    }
}

#[cfg(target_os = "macos")]
mod macos {
    use super::ExternalBrowser;
    use base64::{engine::general_purpose::STANDARD, Engine};
    use block2::RcBlock;
    use objc2::rc::Retained;
    use objc2::AnyThread;
    use objc2_app_kit::{
        NSBitmapImageFileType, NSBitmapImageRep, NSCompositingOperation, NSDeviceRGBColorSpace,
        NSGraphicsContext, NSWorkspace, NSWorkspaceOpenConfiguration,
    };
    use objc2_foundation::{
        NSArray, NSBundle, NSDictionary, NSError, NSPoint, NSRect, NSSize, NSString, NSURL,
    };
    use std::cell::RefCell;
    use std::collections::HashSet;

    fn url(value: &str) -> Result<Retained<NSURL>, String> {
        NSURL::URLWithString(&NSString::from_str(value)).ok_or_else(|| "Invalid web address".into())
    }

    fn bundle_id(application: &NSURL) -> Option<String> {
        NSBundle::bundleWithURL(application)?
            .bundleIdentifier()
            .map(|id| id.to_string())
    }

    fn icon(workspace: &NSWorkspace, application: &NSURL) -> Option<String> {
        let path = application.path()?;
        let image = workspace.iconForFile(&path);
        const ICON_PIXELS: isize = 32;
        // Null planes ask AppKit to allocate and own the bitmap storage.
        let bitmap = unsafe {
            NSBitmapImageRep::initWithBitmapDataPlanes_pixelsWide_pixelsHigh_bitsPerSample_samplesPerPixel_hasAlpha_isPlanar_colorSpaceName_bytesPerRow_bitsPerPixel(
                NSBitmapImageRep::alloc(),
                std::ptr::null_mut(),
                ICON_PIXELS,
                ICON_PIXELS,
                8,
                4,
                true,
                false,
                NSDeviceRGBColorSpace,
                0,
                0,
            )
        }?;
        let context = NSGraphicsContext::graphicsContextWithBitmapImageRep(&bitmap)?;
        let size = ICON_PIXELS as f64;
        NSGraphicsContext::saveGraphicsState_class();
        NSGraphicsContext::setCurrentContext(Some(&context));
        image.drawInRect_fromRect_operation_fraction(
            NSRect::new(NSPoint::ZERO, NSSize::new(size, size)),
            NSRect::ZERO,
            NSCompositingOperation::Copy,
            1.0,
        );
        NSGraphicsContext::restoreGraphicsState_class();
        // The empty dictionary has no incorrectly typed representation properties.
        let png = unsafe {
            bitmap.representationUsingType_properties(
                NSBitmapImageFileType::PNG,
                &NSDictionary::new(),
            )
        }?;
        let bytes = png.to_vec();
        (bytes.len() <= 256 * 1024)
            .then(|| format!("data:image/png;base64,{}", STANDARD.encode(bytes)))
    }

    pub fn list(value: &str) -> Result<Vec<ExternalBrowser>, String> {
        let workspace = NSWorkspace::sharedWorkspace();
        let target = url(value)?;
        let apps = workspace.URLsForApplicationsToOpenURL(&target);
        let mut seen = HashSet::new();
        let mut browsers = Vec::new();
        for application in apps.iter() {
            let Some(id) = bundle_id(&application) else {
                continue;
            };
            // Crystal has its own in-app destination. ChatGPT also claims web URLs.
            if matches!(
                id.as_str(),
                "com.crystal.design" | "com.openai.chat" | "com.openai.codex"
            ) || id.starts_with("com.crystal.design.")
                || !seen.insert(id.clone())
            {
                continue;
            }
            let Some(bundle) = NSBundle::bundleWithURL(&application) else {
                continue;
            };
            let name = ["CFBundleDisplayName", "CFBundleName"]
                .iter()
                .find_map(|key| {
                    let value = bundle.objectForInfoDictionaryKey(&NSString::from_str(key))?;
                    value
                        .downcast_ref::<NSString>()
                        .map(|name| name.to_string())
                })
                .unwrap_or_else(|| id.clone());
            browsers.push(ExternalBrowser {
                id,
                name,
                icon: icon(&workspace, &application),
            });
        }
        browsers.sort_by_key(|browser| browser.name.to_lowercase());
        Ok(browsers)
    }

    pub fn open(
        value: &str,
        id: &str,
        send: tokio::sync::oneshot::Sender<Result<(), String>>,
    ) -> Result<(), String> {
        let workspace = NSWorkspace::sharedWorkspace();
        let target = url(value)?;
        // Re-resolve registered handlers now: stale or forged IDs cannot launch arbitrary apps.
        let apps = workspace.URLsForApplicationsToOpenURL(&target);
        let application = apps
            .iter()
            .find(|application| bundle_id(application).as_deref() == Some(id))
            .ok_or_else(|| "This browser is no longer available".to_string())?;
        let send = RefCell::new(Some(send));
        let completion = RcBlock::new(
            move |_app: *mut objc2_app_kit::NSRunningApplication, error: *mut NSError| {
                let result = if error.is_null() {
                    Ok(())
                } else {
                    // AppKit owns the error for the duration of this callback.
                    Err(unsafe { &*error }.localizedDescription().to_string())
                };
                if let Some(send) = send.borrow_mut().take() {
                    let _ = send.send(result);
                }
            },
        );
        workspace.openURLs_withApplicationAtURL_configuration_completionHandler(
            &NSArray::from_retained_slice(&[target]),
            &application,
            &NSWorkspaceOpenConfiguration::configuration(),
            Some(&completion),
        );
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::web_url;
    #[test]
    fn accepts_only_web_destinations() {
        assert_eq!(
            web_url("https://example.com").unwrap(),
            "https://example.com/"
        );
        for value in [
            "file:///tmp/a",
            "javascript:alert(1)",
            "crystal://open",
            "/tmp/a",
        ] {
            assert!(web_url(value).is_err());
        }
    }
}
