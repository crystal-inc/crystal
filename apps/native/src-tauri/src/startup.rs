use std::sync::atomic::{AtomicBool, Ordering};
use tauri::Manager;
#[derive(Default)]
pub struct FullStartupState(AtomicBool);
pub fn is_active(app: &tauri::AppHandle) -> bool {
    app.try_state::<FullStartupState>()
        .is_some_and(|state| state.0.load(Ordering::Acquire))
}
/// Full integration admission owns provider preparation and discovery; local boot does neither.
pub fn activate(app: &tauri::AppHandle) {
    app.state::<FullStartupState>()
        .0
        .store(true, Ordering::Release);
    crate::local_ai::provider_tools::start_prefetch(app);
    crate::local_ai::start_auth_discovery(app);
}
pub async fn deactivate(app: &tauri::AppHandle) -> Result<(), String> {
    app.state::<crate::local_ai::file_previews::FilePreviewState>().bind(None);
    app.state::<FullStartupState>()
        .0
        .store(false, Ordering::Release);
    app.state::<crate::local_ai::LocalAiProcessState>()
        .shutdown_async().await
}
