//! The attachment picker accepts files and directories in one native panel.
//! The dialog plugin's file-only and directory-only pickers remain unchanged.
use crate::platform::file_entries::{grant_selected_entries, SelectedEntry};
use block2::RcBlock;
use objc2::{msg_send, rc::Retained, ClassType, MainThreadMarker};
use objc2_app_kit::{NSModalResponseOK, NSOpenPanel, NSWindow};
use std::{cell::RefCell, path::PathBuf};
use tauri::Manager;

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
    grant_selected_entries(app, paths).await.map(Some)
}
