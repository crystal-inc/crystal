//! Trusted editor control plane. Guests are plain WebKit views with no Tauri runtime.
mod types;
use tauri::ipc::Channel;
pub use types::{
    BrowserEvent, BrowserHtmlDocument, BrowserRect, BrowserState, PickedElement, PickerAction,
};

#[cfg(target_os = "macos")]
mod asset_fetch;
#[cfg(target_os = "macos")]
mod capture;
#[cfg(target_os = "macos")]
mod macos;

/// Command caller identity AND document origin are required. A label alone is
/// not authorization if the main document were ever navigated away from Crystal.
fn trusted_caller(webview: &tauri::Webview) -> Result<(), String> {
    let url = webview.url().map_err(|e| e.to_string())?;
    if webview.label() == "main" && url.scheme() == "tauri" && url.host_str() == Some("localhost") {
        Ok(())
    } else {
        Err("Browser controls require the trusted Crystal document".into())
    }
}

#[cfg(target_os = "macos")]
async fn on_main<T: Send + 'static>(
    app: &tauri::AppHandle,
    action: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    let (send, receive) = tokio::sync::oneshot::channel();
    app.run_on_main_thread(move || {
        let _ = send.send(action());
    })
    .map_err(|e| e.to_string())?;
    receive
        .await
        .map_err(|_| "Browser main-thread operation was cancelled".to_string())?
}

#[tauri::command]
pub async fn browser_create(
    webview: tauri::Webview,
    id: String,
    initial_url: Option<String>,
    initial_html: Option<BrowserHtmlDocument>,
    on_event: Channel<BrowserEvent>,
) -> Result<(), String> {
    trusted_caller(&webview)?;
    if initial_url.is_some() && initial_html.is_some() {
        return Err("Choose either a web address or a frame preview".into());
    }
    if let Some(document) = &initial_html {
        document.validate()?;
    }
    #[cfg(target_os = "macos")]
    {
        use tauri::Manager;
        let app = webview.app_handle().clone();
        let owner = app.clone();
        return on_main(&app, move || {
            macos::create(&owner, id, initial_url, initial_html, on_event)
        })
        .await;
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (id, initial_url, initial_html, on_event);
        Err("Embedded browsing is available on macOS".into())
    }
}
#[tauri::command]
pub async fn browser_update_view(
    webview: tauri::Webview,
    id: String,
    rect: BrowserRect,
    visible: bool,
) -> Result<(), String> {
    trusted_caller(&webview)?;
    #[cfg(target_os = "macos")]
    {
        use tauri::Manager;
        return on_main(webview.app_handle(), move || {
            macos::update_view(&id, rect, visible)
        })
        .await;
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (id, rect, visible);
        Err("Embedded browsing is available on macOS".into())
    }
}
#[tauri::command]
pub async fn browser_navigate(
    webview: tauri::Webview,
    id: String,
    url: String,
) -> Result<(), String> {
    trusted_caller(&webview)?;
    #[cfg(target_os = "macos")]
    {
        use tauri::Manager;
        return on_main(webview.app_handle(), move || macos::navigate(&id, &url)).await;
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (id, url);
        Err("Embedded browsing is available on macOS".into())
    }
}
macro_rules! browser_action {
    ($name:ident, $action:literal) => {
        #[tauri::command]
        pub async fn $name(webview: tauri::Webview, id: String) -> Result<(), String> {
            trusted_caller(&webview)?;
            #[cfg(target_os = "macos")]
            {
                use tauri::Manager;
                return on_main(webview.app_handle(), move || macos::action(&id, $action)).await;
            }
            #[cfg(not(target_os = "macos"))]
            {
                let _ = id;
                Err("Embedded browsing is available on macOS".into())
            }
        }
    };
}
browser_action!(browser_back, "back");
browser_action!(browser_forward, "forward");
browser_action!(browser_reload, "reload");
browser_action!(browser_stop, "stop");
browser_action!(browser_focus, "focus");
browser_action!(browser_close, "close");

/// Starts or stops the element picker inside the guest's capture world. The
/// guest reports the resulting `picking` state itself, so a document that has
/// not loaded the bridge yet simply stays not-picking.
#[tauri::command]
pub async fn browser_set_picking(
    webview: tauri::Webview,
    id: String,
    on: bool,
) -> Result<(), String> {
    trusted_caller(&webview)?;
    #[cfg(target_os = "macos")]
    {
        use tauri::Manager;
        return on_main(webview.app_handle(), move || macos::set_picking(&id, on)).await;
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (id, on);
        Err("Embedded browsing is available on macOS".into())
    }
}
#[tauri::command]
pub async fn browser_set_picker_busy(
    webview: tauri::Webview,
    id: String,
    busy: bool,
) -> Result<(), String> {
    trusted_caller(&webview)?;
    #[cfg(target_os = "macos")]
    {
        use tauri::Manager;
        return on_main(webview.app_handle(), move || macos::set_picker_busy(&id, busy)).await;
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (id, busy);
        Err("Embedded browsing is available on macOS".into())
    }
}
#[tauri::command]
pub async fn browser_clear_selection(webview: tauri::Webview, id: String) -> Result<(), String> {
    trusted_caller(&webview)?;
    #[cfg(target_os = "macos")]
    {
        use tauri::Manager;
        return on_main(webview.app_handle(), move || macos::clear_selection(&id)).await;
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = id;
        Err("Embedded browsing is available on macOS".into())
    }
}

/// Captures the guest's page or picked element as the bundle's `CaptureResponse`
/// JSON, verbatim. `document_id` is the document the caller saw; a navigation
/// since then answers `stale-document` instead of capturing another page.
#[tauri::command]
pub async fn browser_capture(
    webview: tauri::Webview,
    id: String,
    target: String,
    document_id: u64,
) -> Result<String, String> {
    trusted_caller(&webview)?;
    #[cfg(target_os = "macos")]
    {
        use tauri::Manager;
        return capture(webview.app_handle(), id, target, document_id).await;
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (id, target, document_id);
        Err("Embedded browsing is available on macOS".into())
    }
}

/// Starts the capture on the main thread and awaits its answer off it: the
/// main thread never blocks on WebKit. The capture answers by itself, at the
/// latest with `capture-timeout` (`macos::CaptureConfig`).
#[cfg(target_os = "macos")]
async fn capture(
    app: &tauri::AppHandle,
    id: String,
    target: String,
    document_id: u64,
) -> Result<String, String> {
    let (send, receive) = tokio::sync::oneshot::channel();
    on_main(app, move || {
        macos::start_capture(&id, &target, document_id, move |result| {
            let _ = send.send(result);
        })
    })
    .await?;
    receive
        .await
        .unwrap_or_else(|_| Err("capture-failed".into()))
}

pub fn shutdown(app: &tauri::AppHandle) {
    #[cfg(target_os = "macos")]
    {
        let _ = app.run_on_main_thread(macos::shutdown);
    }
    #[cfg(not(target_os = "macos"))]
    let _ = app;
}
