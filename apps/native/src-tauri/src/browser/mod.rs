//! Trusted editor control plane for hidden page captures, host lookups and the
//! system browsers. Capture sessions are plain WebKit views with no Tauri runtime.
pub mod external_apps;
mod types;
pub use types::DocumentRect;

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

/// Whether `url`'s host name resolves on this device (`host_lookup.rs`):
/// `"resolves"`, `"unresolvable"` (the resolver says the name does not exist)
/// or `"unknown"`, which includes no answer within its bound. Contacts nothing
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
        Err("Page capture is available on macOS".into())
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
        Err("Page capture is available on macOS".into())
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
        Err("Page capture is available on macOS".into())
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
        Err("Page capture is available on macOS".into())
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
        Err("Page capture is available on macOS".into())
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
            profile::shutdown();
        });
    }
    #[cfg(not(target_os = "macos"))]
    let _ = app;
}
