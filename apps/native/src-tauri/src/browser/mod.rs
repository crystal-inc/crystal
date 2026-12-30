//! Trusted editor control plane for the browser beside a page, hidden page
//! captures, host lookups and the system browsers. Guests and capture sessions
//! are plain WebKit views with no Tauri runtime.
pub mod external_apps;
#[cfg(desktop)]
mod public_address;
#[cfg(any(target_os = "linux", target_os = "windows"))]
mod server_target;
mod types;
use tauri::ipc::Channel;
pub use types::{
    BrowserEvent, BrowserOcclusion, BrowserOcclusionKind, BrowserRect, BrowserState, DocumentRect,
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
mod profile;
#[cfg(target_os = "macos")]
mod view;

const UNTRUSTED: &str = "Browser controls require the trusted Crystal document";

fn main_document(webview: &tauri::Webview) -> Result<url::Url, String> {
    let url = webview.url().map_err(|e| e.to_string())?;
    if webview.label() != "main" || !url.username().is_empty() || url.password().is_some() {
        return Err(UNTRUSTED.into());
    }
    Ok(url)
}

fn require_packaged(url: &url::Url) -> Result<(), String> {
    // WebView2 maps the bundled custom protocol onto an HTTP(S) origin.
    // Never admit the Vite server or other loopback documents here.
    #[cfg(target_os = "windows")]
    let local = matches!(
        url.origin().ascii_serialization().as_str(),
        "http://tauri.localhost" | "https://tauri.localhost"
    );
    #[cfg(not(target_os = "windows"))]
    let local =
        url.scheme() == "tauri" && url.host_str() == Some("localhost") && url.port().is_none();
    if local {
        Ok(())
    } else {
        Err(UNTRUSTED.into())
    }
}

/// Privileged operations always require the packaged main document.
pub(crate) fn trusted_caller(webview: &tauri::Webview) -> Result<(), String> {
    require_packaged(&main_document(webview)?)
}

/// Only system browser controls, public-origin checks and the MCP relay
/// also run in the unbundled desktop editor at its configured Vite origin.
pub(crate) fn editor_document(webview: &tauri::Webview) -> Result<(url::Url, bool), String> {
    let document = main_document(webview)?;
    #[cfg(all(debug_assertions, any(target_os = "linux", target_os = "windows")))]
    {
        use tauri::Manager;
        if tauri::is_dev()
            && matches!(document.scheme(), "http" | "https")
            && webview
                .config()
                .build
                .dev_url
                .as_ref()
                .is_some_and(|url| url.origin() == document.origin())
        {
            return Ok((document, true));
        }
    }
    require_packaged(&document)?;
    Ok((document, false))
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
    on_event: Channel<BrowserEvent>,
) -> Result<(), String> {
    trusted_caller(&webview)?;
    #[cfg(target_os = "macos")]
    {
        use tauri::Manager;
        let app = webview.app_handle().clone();
        let owner = app.clone();
        return on_main(&app, move || {
            view::create(&owner, id, initial_url, on_event)
        })
        .await;
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (id, initial_url, on_event);
        Err("Embedded browsing is available on macOS".into())
    }
}
#[tauri::command]
pub async fn browser_update_view(
    webview: tauri::Webview,
    id: String,
    rect: BrowserRect,
    visible: bool,
    occlusions: Vec<BrowserOcclusion>,
) -> Result<(), String> {
    trusted_caller(&webview)?;
    #[cfg(target_os = "macos")]
    {
        use tauri::Manager;
        return on_main(webview.app_handle(), move || {
            view::update_view(&id, rect, visible, &occlusions)
        })
        .await;
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (id, rect, visible, occlusions);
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
        return on_main(webview.app_handle(), move || view::navigate(&id, &url)).await;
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
                return on_main(webview.app_handle(), move || view::action(&id, $action)).await;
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

/// Whether `url`'s host name resolves on this device (`host_lookup.rs`):
/// `"resolves"`, `"unresolvable"` (the resolver says the name does not exist)
/// or `"unknown"`, which includes no answer within its bound. Contacts nothing
/// but the system resolver, off the main thread. With `forServerCapture`,
/// check instead whether the origin is public enough to send to the service.
/// An older shell answers "unknown", which never authorizes disclosure.
#[tauri::command]
pub async fn browser_resolve_host(
    webview: tauri::Webview,
    url: String,
    for_server_capture: Option<bool>,
) -> Result<&'static str, String> {
    if for_server_capture == Some(true) {
        editor_document(&webview)?;
        #[cfg(any(target_os = "linux", target_os = "windows"))]
        return Ok(server_target::classify(&url).await);
        #[cfg(not(any(target_os = "linux", target_os = "windows")))]
        return Ok("unknown");
    }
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
    page_script: Option<String>,
) -> Result<String, String> {
    trusted_caller(&webview)?;
    #[cfg(target_os = "macos")]
    {
        use tauri::Manager;
        let app = webview.app_handle().clone();
        let identifier = app.config().identifier.clone();
        let denied = profile::denied_origins(&app);
        return session_call(&app, move |done| {
            let request = capture_session::OpenRequest {
                url,
                width,
                height,
                pixel_ratio,
                page_script,
            };
            capture_session::open(&identifier, denied, Default::default(), request, done)
        })
        .await;
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (url, width, height, pixel_ratio, page_script);
        Err("capture-session-unsupported".into())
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
        Err("capture-session-unsupported".into())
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
        Err("capture-session-unsupported".into())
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
        Err("capture-session-unsupported".into())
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
        Err("capture-session-unsupported".into())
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

/// The editor's document started loading: the one that opened these pages, and
/// could place or close them, is gone.
pub fn on_page_load(webview: &tauri::Webview, event: tauri::webview::PageLoadEvent) {
    if webview.label() != "main" || !matches!(event, tauri::webview::PageLoadEvent::Started) {
        return;
    }
    #[cfg(target_os = "macos")]
    {
        use tauri::Manager;
        let _ = webview.app_handle().run_on_main_thread(view::shutdown);
    }
}

pub fn shutdown(app: &tauri::AppHandle) {
    #[cfg(target_os = "macos")]
    {
        let _ = app.run_on_main_thread(|| {
            capture_session::shutdown();
            view::shutdown();
            profile::shutdown();
        });
    }
    #[cfg(not(target_os = "macos"))]
    let _ = app;
}
