//! GIO resolves the desktop's registered scheme handlers and owns Exec expansion.
use super::ExternalBrowser;
use gtk::gio::{prelude::AppInfoExt, AppInfo, AppLaunchContext};

pub(super) fn handlers(scheme: &str) -> Vec<(ExternalBrowser, AppInfo)> {
    AppInfo::all_for_type(&format!("x-scheme-handler/{scheme}"))
        .into_iter()
        .filter(|app| app.should_show() && app.supports_uris())
        .filter_map(|app| {
            let browser = ExternalBrowser {
                id: app.id()?.to_string(),
                name: app.display_name().to_string(),
                icon: None,
            };
            Some((browser, app))
        })
        .collect()
}

pub(super) fn launch(app: AppInfo, url: &str) -> Result<(), String> {
    app.launch_uris(&[url], None::<&AppLaunchContext>)
        .map_err(|error| error.to_string())
}
