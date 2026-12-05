//! Trusted editor control plane. Guests are plain WebKit views with no Tauri runtime.
mod types;
pub mod external_apps;
use tauri::ipc::Channel;
pub use types::{
    BrowserEvent, BrowserHtmlDocument, BrowserOcclusion, BrowserOcclusionKind, BrowserRect,
    BrowserScreenshotOptions, BrowserState, DocumentRect, PickedElement, PickerAction,
};

#[cfg(target_os = "macos")]
mod asset_fetch;
#[cfg(target_os = "macos")]
mod capture;
#[cfg(target_os = "macos")]
mod capture_session;
#[cfg(target_os = "macos")]
mod host_lookup;
#[cfg(target_os = "macos")]
mod macos;
#[cfg(target_os = "macos")]
mod snapshot;

/// Command caller identity AND document origin are required. A label alone is
/// not authorization if the main document were ever navigated away from Crystal.
pub(crate) fn trusted_caller(webview: &tauri::Webview) -> Result<(), String> {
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
    page_zoom: Option<f64>,
    occlusions: Option<Vec<BrowserOcclusion>>,
) -> Result<(), String> {
    trusted_caller(&webview)?;
    #[cfg(target_os = "macos")]
    {
        use tauri::Manager;
        return on_main(webview.app_handle(), move || {
            let overlays = occlusions.as_deref().unwrap_or_default();
            match (page_zoom, overlays) {
                (None, []) => macos::update_view(&id, rect, visible),
                _ => macos::update_view_with_occlusions(
                    &id,
                    rect,
                    visible,
                    overlays,
                    page_zoom.unwrap_or(1.),
                ),
            }
        })
        .await;
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (id, rect, visible, occlusions, page_zoom);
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
/// Captures the same live document; native owns restoration and operation deadlines.
#[tauri::command]
pub async fn browser_screenshot(webview: tauri::Webview, id: String, capture_id: String, options: BrowserScreenshotOptions) -> Result<String, String> {
    trusted_caller(&webview)?;
    #[cfg(target_os = "macos")]
    {
        use tauri::Manager;
        let (send, receive) = tokio::sync::oneshot::channel();
        on_main(webview.app_handle(), move || macos::screenshot(&id, capture_id, options, Box::new(move |result| { let _ = send.send(result); }))).await?;
        receive.await.map_err(|_| "screenshot-failed".to_string())?
    }
    #[cfg(not(target_os = "macos"))]
    { let _ = (id, capture_id, options); Err("Embedded browsing is available on macOS".into()) }
}
#[tauri::command]
pub async fn browser_cancel_screenshot(webview: tauri::Webview, id: String, capture_id: String) -> Result<(), String> {
    trusted_caller(&webview)?;
    #[cfg(target_os = "macos")]
    {
        use tauri::Manager;
        return on_main(webview.app_handle(), move || { macos::cancel_screenshot(&id, &capture_id); Ok(()) }).await;
    }
    #[cfg(not(target_os = "macos"))]
    { let _ = (id, capture_id); Ok(()) }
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
        return on_main(webview.app_handle(), move || {
            macos::set_picker_busy(&id, busy)
        })
        .await;
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (id, busy);
        Err("Embedded browsing is available on macOS".into())
    }
}
/// What the element picker would pick at a viewport point of the guest's current document, as
/// JSON; `"null"` when nothing pickable is there. Bounded to 2 s.
#[tauri::command]
pub async fn browser_element_at(
    webview: tauri::Webview,
    id: String,
    x: f64,
    y: f64,
) -> Result<String, String> {
    trusted_caller(&webview)?;
    #[cfg(target_os = "macos")]
    {
        use tauri::Manager;
        let (send, receive) = tokio::sync::oneshot::channel();
        on_main(webview.app_handle(), move || macos::element_at(&id, x, y, send)).await?;
        match tokio::time::timeout(std::time::Duration::from_secs(2), receive).await {
            Ok(Ok(answer)) => answer,
            Ok(Err(_)) => Err("Browser session is closed".into()),
            Err(_) => Err("Element lookup timed out".into()),
        }
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (id, x, y);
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

/// Whether `url`'s host name resolves on this device (`host_lookup.rs`):
/// `"resolves"`, `"unresolvable"` (the resolver says the name does not exist)
/// or `"unknown"` — which includes no answer within its bound. Contacts nothing
/// but the system resolver, off the main thread.
#[tauri::command]
pub async fn browser_resolve_host(
    webview: tauri::Webview,
    url: String,
) -> Result<&'static str, String> {
    trusted_caller(&webview)?;
    #[cfg(target_os = "macos")]
    {
        return Ok(host_lookup::lookup(&url).await.wire());
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = url;
        Ok("unknown")
    }
}

/// Opens a hidden capture session (`capture_session.rs`) on `url` at a
/// `width`×`height` CSS px viewport and answers its id once the page loaded.
#[tauri::command]
pub async fn capture_session_open(
    webview: tauri::Webview,
    url: String,
    width: u32,
    height: u32,
    pixel_ratio: f64,
    isolated_import: Option<bool>,
) -> Result<String, String> {
    trusted_caller(&webview)?;
    #[cfg(target_os = "macos")]
    {
        use tauri::Manager;
        let app = webview.app_handle().clone();
        let identifier = app.config().identifier.clone();
        let denied = macos::denied_origins(&app);
        return session_call(&app, move |done| {
            let request = capture_session::OpenRequest {
                url,
                width,
                height,
                pixel_ratio,
            };
            let config = capture_session::SessionConfig {
                isolated_import: isolated_import.unwrap_or(false),
                ..Default::default()
            };
            capture_session::open(&identifier, denied, config, request, done)
        })
        .await;
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (url, width, height, pixel_ratio, isolated_import);
        Err("Embedded browsing is available on macOS".into())
    }
}
/// Runs one self-contained closure (`source`, a function expression) on
/// `arg_json`'s value in the session's page and answers its result as JSON.
#[tauri::command]
pub async fn capture_session_evaluate(
    webview: tauri::Webview,
    session_id: String,
    source: String,
    arg_json: String,
    timeout_ms: u32,
) -> Result<String, String> {
    trusted_caller(&webview)?;
    #[cfg(target_os = "macos")]
    {
        use tauri::Manager;
        return session_call(webview.app_handle(), move |done| {
            capture_session::evaluate(&session_id, &source, arg_json, timeout_ms, done)
        })
        .await;
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (session_id, source, arg_json, timeout_ms);
        Err("Embedded browsing is available on macOS".into())
    }
}
/// A PNG `data:` URL of a document rect, or `""` when it is unavailable.
#[tauri::command]
pub async fn capture_session_snapshot(
    webview: tauri::Webview,
    session_id: String,
    rect: DocumentRect,
) -> Result<String, String> {
    trusted_caller(&webview)?;
    #[cfg(target_os = "macos")]
    {
        use tauri::Manager;
        return session_call(webview.app_handle(), move |done| {
            capture_session::snapshot(&session_id, rect, done)
        })
        .await;
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (session_id, rect);
        Err("Embedded browsing is available on macOS".into())
    }
}
/// One asset of `kind` (`"image" | "font" | "stylesheet"`) as a `data:` URL,
/// fetched with the profile's cookies, or `""` when it is unavailable.
#[tauri::command]
pub async fn capture_session_fetch(
    webview: tauri::Webview,
    session_id: String,
    url: String,
    kind: String,
) -> Result<String, String> {
    trusted_caller(&webview)?;
    #[cfg(target_os = "macos")]
    {
        use tauri::Manager;
        let kind = asset_fetch::FetchKind::parse(&kind).ok_or("invalid-kind")?;
        return session_call(webview.app_handle(), move |done| {
            capture_session::fetch(&session_id, &url, kind, done)
        })
        .await;
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (session_id, url, kind);
        Err("Embedded browsing is available on macOS".into())
    }
}
/// Closes a capture session. Closing one that is not open does nothing.
#[tauri::command]
pub async fn capture_session_close(
    webview: tauri::Webview,
    session_id: String,
) -> Result<(), String> {
    trusted_caller(&webview)?;
    #[cfg(target_os = "macos")]
    {
        use tauri::Manager;
        return on_main(webview.app_handle(), move || {
            capture_session::close(&session_id);
            Ok(())
        })
        .await;
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = session_id;
        Err("Embedded browsing is available on macOS".into())
    }
}

/// Starts one session call on the main thread and awaits its answer off it:
/// the main thread never blocks on WebKit, and every call answers by itself.
#[cfg(target_os = "macos")]
async fn session_call(
    app: &tauri::AppHandle,
    start: impl FnOnce(capture_session::Done) -> Result<(), String> + Send + 'static,
) -> Result<String, String> {
    let (send, receive) = tokio::sync::oneshot::channel();
    on_main(app, move || {
        start(Box::new(move |result| {
            let _ = send.send(result);
        }))
    })
    .await?;
    receive
        .await
        .unwrap_or_else(|_| Err("capture-session-closed".into()))
}

pub fn shutdown(app: &tauri::AppHandle) {
    #[cfg(target_os = "macos")]
    {
        let _ = app.run_on_main_thread(|| {
            capture_session::shutdown();
            macos::shutdown();
        });
    }
    #[cfg(not(target_os = "macos"))]
    let _ = app;
}
