//! Generated previews open in the default HTTP browser, independent of .html file associations.
use crate::html_preview_files::HtmlPreviewFiles;
use objc2_app_kit::NSWorkspace;
use objc2_foundation::{NSString, NSURL};
use std::{path::Path, process::Command, sync::Mutex};
use tauri::Manager;

#[derive(Default)]
pub struct HtmlPreviewState(Mutex<HtmlPreviewFiles>);
impl HtmlPreviewState {
    pub fn clear(&self) {
        if let Ok(mut files) = self.0.lock() {
            files.clear();
        }
    }
}

fn open_file_in_system_browser(path: &Path) -> Result<(), String> {
    // Resolution only: this address is never navigated to or fetched.
    let protocol = NSURL::URLWithString(&NSString::from_str("https://example.invalid/"))
        .ok_or_else(|| "Could not resolve the system browser".to_owned())?;
    let application = NSWorkspace::sharedWorkspace()
        .URLForApplicationToOpenURL(&protocol)
        .ok_or_else(|| "No default web browser is installed".to_owned())?;
    let application_path = application
        .path()
        .ok_or_else(|| "Could not resolve the system browser path".to_owned())?;
    let status = Command::new("/usr/bin/open")
        .arg("-a")
        .arg(application_path.to_string())
        .arg(path)
        .status()
        .map_err(|error| error.to_string())?;
    if status.success() {
        Ok(())
    } else {
        Err("Could not open the system browser".to_owned())
    }
}

#[tauri::command]
pub async fn open_html_in_browser(app: tauri::AppHandle, html: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<HtmlPreviewState>();
        let mut files = state
            .0
            .lock()
            .map_err(|_| "HTML preview state unavailable".to_owned())?;
        files.open(&html, open_file_in_system_browser)
    })
    .await
    .map_err(|error| error.to_string())?
}
