use std::sync::atomic::{AtomicBool, Ordering};
use tauri::Manager;
#[derive(Default)]
pub struct DeviceStartupState(AtomicBool);
pub fn is_active(app: &tauri::AppHandle) -> bool {
    app.try_state::<DeviceStartupState>()
        .is_some_and(|state| state.0.load(Ordering::Acquire))
}
/// Admitted device integrations own provider preparation and discovery for Free and Pro.
pub fn activate(app: &tauri::AppHandle) {
    app.state::<DeviceStartupState>()
        .0
        .store(true, Ordering::Release);
    crate::local_ai::provider_tools::start_prefetch(app);
    crate::local_ai::start_auth_discovery(app);
}
pub fn deactivate(app: &tauri::AppHandle) {
    app.state::<crate::local_ai::file_previews::FilePreviewState>().bind(None);
    app.state::<DeviceStartupState>()
        .0
        .store(false, Ordering::Release);
    app.state::<crate::local_ai::LocalAiProcessState>()
        .shutdown();
}
