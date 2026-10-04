/// Startup orchestration delegates asynchronous work to its owning modules.
pub fn start(app: &tauri::AppHandle) {
    crate::local_ai::provider_tools::start_prefetch(app);
}
