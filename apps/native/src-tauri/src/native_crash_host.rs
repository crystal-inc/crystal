use crate::{
    native_crash::{self, Initialized},
    native_crash_delivery::{Configuration, CrashService, NativePrivacyPolicy},
};
use std::{path::PathBuf, sync::OnceLock};
static SERVICE: OnceLock<CrashService> = OnceLock::new();

#[cfg(target_os = "macos")]
fn profile_root() -> Option<PathBuf> {
    // Crash reporting opens the macOS profile before Tauri starts.
    let identifier = objc2_foundation::NSBundle::mainBundle()
        .bundleIdentifier()
        .map(|value| value.to_string());
    assert_eq!(
        identifier.as_deref() == Some(crate::build_identity::PREVIEW_BUNDLE_ID),
        cfg!(feature = "release-preview"),
        "Preview feature and installed bundle identifier must match"
    );
    let identifier = identifier?;
    if identifier.len() > 255
        || identifier.is_empty()
        || !identifier
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'.' || b == b'-')
    {
        return None;
    }
    Some(
        PathBuf::from(std::env::var_os("HOME")?)
            .join("Library/Application Support")
            .join(identifier)
            .join("native-crash"),
    )
}
/// Runs before Tauri. The reporter re-exec enters the SDK and never returns.
#[cfg(target_os = "macos")]
pub fn initialize() -> Option<Initialized> {
    initialize_at(profile_root())
}

#[cfg(not(target_os = "macos"))]
pub fn initialize(identifier: &str) -> Option<Initialized> {
    initialize_at(dirs::data_local_dir().map(|root| root.join(identifier).join("native-crash")))
}

fn initialize_at(root: Option<PathBuf>) -> Option<Initialized> {
    let reporter = native_crash::is_reporter_process();
    let result = root
        .ok_or_else(|| std::io::Error::other("native crash profile unavailable"))
        .and_then(native_crash::init);
    match result {
        Ok(initialized) => {
            if let Ok(service) = CrashService::new(
                initialized.spool.clone(),
                initialized.launch,
                Configuration::from_build(),
            ) {
                let _ = SERVICE.set(service);
            }
            Some(initialized)
        }
        Err(_) => {
            eprintln!("native-crash-initialization-failed");
            if reporter {
                std::process::exit(1);
            }
            None
        }
    }
}
fn service() -> Result<&'static CrashService, String> {
    SERVICE
        .get()
        .ok_or_else(|| "native crash service unavailable".into())
}

#[tauri::command]
pub async fn native_crash_set_identity(
    webview: tauri::Webview,
    authorization: Option<String>,
) -> Result<(), String> {
    crate::browser::trusted_caller(&webview)?;
    service()?.set_identity(authorization).await
}
#[tauri::command]
pub fn native_crash_set_privacy_policy(
    webview: tauri::Webview,
    policy: NativePrivacyPolicy,
) -> Result<(), String> {
    crate::browser::trusted_caller(&webview)?;
    service()?.set_privacy_policy(policy)
}

#[tauri::command]
pub fn native_crash_pending(
    webview: tauri::Webview,
) -> Result<Vec<native_crash::ReportMetadata>, String> {
    crate::browser::trusted_caller(&webview)?;
    service()?.pending()
}
#[tauri::command]
pub async fn native_crash_upload(
    webview: tauri::Webview,
    event_id: String,
    authorization: String,
) -> Result<(), String> {
    crate::browser::trusted_caller(&webview)?;
    service()?.upload(&event_id, &authorization).await
}

#[tauri::command]
pub fn native_crash_health(webview: tauri::Webview) -> Result<native_crash::Health, String> {
    crate::browser::trusted_caller(&webview)?;
    service()?.health()
}
