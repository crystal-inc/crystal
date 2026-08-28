use tauri::Runtime;

pub(crate) fn make_windows_incognito<R: Runtime>(context: &mut tauri::Context<R>) {
    for window in &mut context.config_mut().app.windows {
        // Each test process reads assets from its exact binary instead of a
        // previous WKWebView cache. Product builds retain their normal store.
        window.incognito = true;
    }
}
