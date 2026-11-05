//! The attachment picker accepts files and directories in one native panel.
//! The dialog plugin's file-only and directory-only pickers remain unchanged.
use block2::RcBlock;
use objc2::{msg_send, rc::Retained, ClassType, MainThreadMarker};
use objc2_app_kit::{NSModalResponseOK, NSOpenPanel, NSWindow};
use std::{cell::RefCell, path::PathBuf};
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
}

fn selected_entries(paths: Vec<PathBuf>) -> Result<Vec<SelectedEntry>, String> {
    paths
        .into_iter()
        .map(|path| {
            let metadata = std::fs::metadata(&path).map_err(|error| error.to_string())?;
            let kind = if metadata.is_dir() {
                EntryKind::Directory
            } else if metadata.is_file() {
                EntryKind::File
            } else {
                return Err("Unsupported selected file type".to_owned());
            };
            Ok(SelectedEntry { path, kind })
        })
        .collect()
}

#[tauri::command]
pub async fn pick_file_entries(
    window: tauri::Window,
    multiple: bool,
) -> Result<Option<Vec<SelectedEntry>>, String> {
    let app = window.app_handle().clone();
    let (sender, result) = tokio::sync::oneshot::channel();
    window
        .clone()
        .run_on_main_thread(move || {
            let Some(_mtm) = MainThreadMarker::new() else {
                return;
            };
            // SAFETY: AppKit's factory runs on the main thread. As in our rfd
            // adapter, allow nil instead of aborting if macOS cannot open a panel.
            let panel: Option<Retained<NSOpenPanel>> =
                unsafe { msg_send![NSOpenPanel::class(), openPanel] };
            let Some(panel) = panel else {
                let _ = sender.send(Err("System file picker is unavailable".to_owned()));
                return;
            };
            let parent = match window.ns_window() {
                Ok(parent) => parent,
                Err(error) => {
                    let _ = sender.send(Err(error.to_string()));
                    return;
                }
            };
            panel.setCanChooseFiles(true);
            panel.setCanChooseDirectories(true);
            panel.setAllowsMultipleSelection(multiple);
            let selected = panel.clone();
            let pending = RefCell::new(Some(sender));
            let completion = RcBlock::new(move |response| {
                let Some(sender) = pending.borrow_mut().take() else {
                    return;
                };
                let paths = (response == NSModalResponseOK).then(|| {
                    selected
                        .URLs()
                        .iter()
                        .filter_map(|url| url.path())
                        .map(|path| PathBuf::from(path.to_string()))
                        .collect()
                });
                let _ = sender.send(Ok(paths));
            });
            // SAFETY: the window pointer is owned by the live Tauri window;
            // this main-thread closure only borrows it to attach the sheet.
            let parent = unsafe { &*parent.cast::<NSWindow>() };
            panel.beginSheetModalForWindow_completionHandler(parent, &completion);
        })
        .map_err(|error| error.to_string())?;
    let paths = result
        .await
        .map_err(|_| "System file picker closed without a result".to_owned())??;
    let Some(paths) = paths else { return Ok(None) };
    // Filesystem classification stays off AppKit's UI thread. No directory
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
        Ok(Some(entries))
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
}
