use std::sync::atomic::{AtomicBool, Ordering};
use tauri::Manager;
#[derive(Default)]
pub struct DeviceStartupState(AtomicBool);
pub fn is_active(app: &tauri::AppHandle) -> bool {
    app.try_state::<DeviceStartupState>()
        .is_some_and(|state| state.0.load(Ordering::Acquire))
}
/// Admitted device integrations own helper launch and account discovery for Free and Pro.
pub fn activate(app: &tauri::AppHandle) {
    app.state::<DeviceStartupState>()
        .0
        .store(true, Ordering::Release);
    // Node and the provider CLIs are prepared from app launch (`local_ai::setup`), not here:
    // they do not depend on the account, so signing in or up never waits for them.
    if app.state::<crate::local_ai::LocalAiBundle>().0 {
        crate::local_ai::start_auth_discovery(app);
    }
}
pub async fn deactivate(app: &tauri::AppHandle) -> Result<(), String> {
    app.state::<crate::local_ai::file_previews::FilePreviewState>()
        .bind(None);
    app.state::<DeviceStartupState>()
        .0
        .store(false, Ordering::Release);
    // Admission ends before either stop can wait on process or control I/O.
    // The startup owner retires both device integrations together.
    let ai = app.state::<crate::local_ai::LocalAiProcessState>();
    let mcp = app.state::<crate::local_mcp::LocalMcpState>();
    let (ai_result, mcp_result) =
        futures_util::future::join(ai.shutdown_async(), mcp.shutdown_async()).await;
    ai_result?;
    mcp_result
}
