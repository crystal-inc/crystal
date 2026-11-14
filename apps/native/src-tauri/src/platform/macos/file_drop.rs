use super::file_picker::{selected_entries, SelectedEntry};
use std::path::PathBuf;
use tauri_plugin_fs::FsExt;

#[tauri::command]
pub async fn describe_dropped_file_entries(
    app: tauri::AppHandle,
    paths: Vec<PathBuf>,
) -> Result<Vec<SelectedEntry>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        // Tauri's filesystem plugin grants the paths from the OS drop. Inspect
        // only paths already in scope, without granting access here.
        let scope = app.fs_scope();
        let allowed = paths
            .into_iter()
            .filter(|path| path.is_absolute() && scope.is_allowed(path))
            .collect();
        selected_entries(allowed)
    })
    .await
    .map_err(|error| error.to_string())?
}
