//! Desktop attachments. A drop can only describe paths already in Tauri's
//! filesystem scope. Only the system picker and typed clipboard supply new grants.
use std::path::PathBuf;
use tauri::Manager;
use tauri_plugin_fs::FsExt;

#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "kebab-case")]
enum EntryKind {
    File,
    Directory,
}

#[derive(Debug, serde::Serialize)]
pub struct SelectedEntry {
    path: PathBuf,
    kind: EntryKind,
    #[serde(skip_serializing_if = "Option::is_none")]
    size: Option<u64>,
}

fn selected_entry(path: PathBuf) -> Result<SelectedEntry, String> {
    let metadata = std::fs::metadata(&path).map_err(|error| error.to_string())?;
    let (kind, size) = if metadata.is_dir() {
        (EntryKind::Directory, None)
    } else if metadata.is_file() {
        (EntryKind::File, Some(metadata.len()))
    } else {
        return Err("Unsupported selected file type".to_owned());
    };
    Ok(SelectedEntry { path, kind, size })
}

fn selected_entries(
    paths: impl IntoIterator<Item = PathBuf>,
) -> Result<Vec<SelectedEntry>, String> {
    let mut entries = Vec::new();
    let mut first_error = None;
    for path in paths {
        match selected_entry(path) {
            Ok(entry) => entries.push(entry),
            Err(error) => {
                first_error.get_or_insert(error);
            }
        }
    }
    match (entries.is_empty(), first_error) {
        (true, Some(error)) => Err(error),
        _ => Ok(entries),
    }
}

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
            .filter(|path| path.is_absolute() && scope.is_allowed(path));
        selected_entries(allowed)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn read_clipboard_file_entries(
    app: tauri::AppHandle,
) -> Result<Vec<SelectedEntry>, String> {
    #[cfg(target_os = "windows")]
    let paths = tauri::async_runtime::spawn_blocking(super::windows::file_clipboard::read_paths)
        .await
        .map_err(|error| error.to_string())??;

    #[cfg(any(target_os = "linux", target_os = "macos"))]
    let paths = {
        #[cfg(target_os = "linux")]
        use super::linux::file_clipboard;
        #[cfg(target_os = "macos")]
        use super::macos::file_clipboard;

        let (sender, result) = tokio::sync::oneshot::channel();
        app.run_on_main_thread(move || {
            file_clipboard::request_paths(move |paths| {
                let _ = sender.send(paths);
            });
        })
        .map_err(|error| error.to_string())?;
        result.await.map_err(|error| error.to_string())?
    };

    if paths.is_empty() {
        return Ok(Vec::new());
    }
    grant_selected_entries(app, paths).await
}

pub(super) async fn grant_selected_entries(
    app: tauri::AppHandle,
    paths: Vec<PathBuf>,
) -> Result<Vec<SelectedEntry>, String> {
    // Filesystem classification stays off the UI thread. No directory
    // content is read or granted recursively by attaching a folder reference.
    tauri::async_runtime::spawn_blocking(move || {
        let entries = selected_entries(paths)?;
        let scopes = app.state::<tauri::scope::Scopes>();
        let fs = app.fs_scope();
        for entry in &entries {
            match entry.kind {
                EntryKind::Directory => {
                    fs.allow_directory(&entry.path, false)
                        .map_err(|error| error.to_string())?;
                    scopes
                        .allow_directory(&entry.path, false)
                        .map_err(|error| error.to_string())?;
                }
                EntryKind::File => {
                    fs.allow_file(&entry.path)
                        .map_err(|error| error.to_string())?;
                    scopes
                        .allow_file(&entry.path)
                        .map_err(|error| error.to_string())?;
                }
            }
        }
        Ok(entries)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mixed_selection_classifies_by_filesystem_not_extension() {
        let directory = tempfile::tempdir().unwrap();
        let folder = directory.path().join("folder.png");
        let file = directory.path().join("file-without-extension");
        std::fs::create_dir(&folder).unwrap();
        std::fs::write(&file, "content").unwrap();
        let entries = selected_entries(vec![folder.clone(), file.clone()]).unwrap();
        assert!(matches!(entries[0].kind, EntryKind::Directory));
        assert!(matches!(entries[1].kind, EntryKind::File));
        assert_eq!(entries[0].path, folder);
        assert_eq!(entries[1].path, file);
    }

    #[test]
    fn removed_selection_is_an_error_instead_of_a_file_reference() {
        let directory = tempfile::tempdir().unwrap();
        assert!(selected_entries(vec![directory.path().join("missing")]).is_err());
    }

    #[test]
    fn a_missing_item_does_not_discard_the_rest_of_a_selection() {
        let directory = tempfile::tempdir().unwrap();
        let clip = directory.path().join("clip.mov");
        std::fs::write(&clip, "video").unwrap();
        let entries =
            selected_entries(vec![directory.path().join("missing"), clip.clone()]).unwrap();
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].path, clip);
        assert!(matches!(entries[0].kind, EntryKind::File));
        assert_eq!(entries[0].size, Some(5));
    }
}
