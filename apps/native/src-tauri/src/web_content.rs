//! The page cannot report its own death. Keep at most one incident in the
//! surviving shell, scoped to the diagnostic receipt that was valid at exit.
use crate::{local_close::CloseGate, local_library::commands::LibraryCommandState};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    sync::{Arc, Mutex},
    time::{SystemTime, UNIX_EPOCH},
};
use tauri::Manager;
use uuid::Uuid;

/// Opening a document can itself exhaust the page. A second loss this soon means
/// that reopening the same address would only repeat it.
const REPEATED_LOSS_MS: u64 = 2 * 60_000;

#[derive(Default)]
pub(crate) struct Recovery(Mutex<State>);

#[derive(Default)]
struct State {
    last_loss: Option<u64>,
    armed: Option<([u8; 32], u64)>,
    pending: Option<([u8; 32], Incident)>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Receipt {
    generation: String,
    expires_at: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Incident {
    event_id: String,
    timestamp: u64,
    memory_limit: bool,
}

impl State {
    fn sync(&mut self, receipt: Option<Receipt>, now: u64) -> Option<Incident> {
        self.armed = receipt
            .filter(|r| {
                r.expires_at > now && !r.generation.is_empty() && r.generation.len() <= 4096
            })
            .map(|r| (Sha256::digest(r.generation.as_bytes()).into(), r.expires_at));
        let (source, event) = self.pending.take()?;
        (self.armed?.0 == source).then_some(event)
    }

    /// Returns whether the page was lost again before it had time to recover.
    fn terminated(&mut self, now: u64, memory_limit: bool) -> bool {
        if let Some((source, expires)) = self.armed.take() {
            if now < expires {
                self.pending = Some((
                    source,
                    Incident {
                        event_id: Uuid::new_v4().simple().to_string(),
                        timestamp: now,
                        memory_limit,
                    },
                ));
            }
        }
        self.last_loss
            .replace(now)
            .is_some_and(|last| now.saturating_sub(last) < REPEATED_LOSS_MS)
    }
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

#[tauri::command]
pub(crate) fn sync_web_content_diagnostic(
    webview: tauri::Webview,
    state: tauri::State<'_, Recovery>,
    receipt: Option<Receipt>,
) -> Option<Incident> {
    if webview.label() != "main" {
        return None;
    }
    state.inner().0.lock().ok()?.sync(receipt, now_ms())
}

fn recover(page: &tauri::Webview, memory_limit: bool) {
    let app = page.app_handle();
    let repeated = app.try_state::<Recovery>().is_some_and(|recovery| {
        recovery
            .0
            .lock()
            .is_ok_and(|mut state| state.terminated(now_ms(), memory_limit))
    });
    if let Some(gate) = app.try_state::<CloseGate>() {
        gate.retire_page();
    }
    if let Some(library) = app.try_state::<Arc<LibraryCommandState>>() {
        tauri::async_runtime::spawn_blocking(library.retire_main_page());
    }
    // The start screen opens no document, so the user can choose what to do next.
    let start = repeated
        .then(|| page.url().ok())
        .flatten()
        .map(start_screen);
    let _ = match start {
        Some(url) => page.navigate(url),
        None => page.reload(),
    };
}

fn start_screen(mut url: tauri::Url) -> tauri::Url {
    url.set_path("/");
    url.set_query(None);
    url.set_fragment(None);
    url
}

// Setting this callback replaces Tauri's default reload, also for non-editor views.
#[cfg(target_os = "macos")]
pub(crate) fn on_termination(webview: &tauri::Webview) {
    if webview.label() == "main" {
        recover(webview, false);
    } else {
        let _ = webview.reload();
    }
}

#[cfg(any(target_os = "windows", target_os = "linux"))]
fn recover_main(app: &tauri::AppHandle, memory_limit: bool) {
    if let Some(main) = app.get_webview_window("main") {
        recover(main.as_ref(), memory_limit);
    }
}

#[cfg(target_os = "linux")]
pub(crate) fn install(main: &tauri::WebviewWindow) -> tauri::Result<()> {
    use webkit2gtk::{WebProcessTerminationReason, WebViewExt};
    let app = main.app_handle().clone();
    main.with_webview(move |platform| {
        platform
            .inner()
            .connect_web_process_terminated(move |_, reason| {
                if reason != WebProcessTerminationReason::TerminatedByApi {
                    recover_main(
                        &app,
                        reason == WebProcessTerminationReason::ExceededMemoryLimit,
                    );
                }
            });
    })
}

#[cfg(target_os = "windows")]
pub(crate) fn install(main: &tauri::WebviewWindow) -> tauri::Result<()> {
    use webview2_com::{
        Microsoft::Web::WebView2::Win32::{
            COREWEBVIEW2_PROCESS_FAILED_KIND,
            COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED,
        },
        ProcessFailedEventHandler,
    };
    let app = main.app_handle().clone();
    main.with_webview(move |platform| unsafe {
        let Ok(core) = platform.controller().CoreWebView2() else {
            return;
        };
        let handler = ProcessFailedEventHandler::create(Box::new(move |_, args| {
            if let Some(args) = args {
                let mut kind = COREWEBVIEW2_PROCESS_FAILED_KIND::default();
                args.ProcessFailedKind(&mut kind)?;
                // A hung renderer, a subframe or a GPU restart isn't a lost page.
                if kind == COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED {
                    recover_main(&app, false);
                }
            }
            Ok(())
        }));
        let mut token = 0;
        let _ = core.add_ProcessFailed(&handler, &mut token);
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    fn receipt(generation: &str) -> Option<Receipt> {
        Some(Receipt {
            generation: generation.into(),
            expires_at: 20,
        })
    }

    #[test]
    fn only_a_matching_receipt_can_take_an_incident_once() {
        let mut state = State::default();
        state.terminated(1, false);
        assert!(state.sync(receipt("a"), 2).is_none());
        state.terminated(3, false);
        let event = state.sync(receipt("a"), 4).unwrap();
        assert_eq!(event.timestamp, 3);
        assert!(!event.memory_limit);
        assert_eq!(event.event_id.len(), 32);
        assert!(state.sync(receipt("a"), 5).is_none());
        state.terminated(6, true);
        assert!(state.sync(receipt("b"), 7).is_none());
        assert!(state.sync(receipt("a"), 8).is_none());
        state.terminated(9, false);
        assert!(state.sync(None, 10).is_none());
        assert!(state.sync(receipt("a"), 11).is_none());
        state.terminated(20, true);
        assert!(state.pending.is_none());
    }

    #[test]
    fn a_second_loss_during_recovery_leaves_the_document() {
        let mut state = State::default();
        assert!(!state.terminated(1_000, false));
        assert!(state.terminated(1_000 + REPEATED_LOSS_MS - 1, false));
        let later = 1_000 + 2 * REPEATED_LOSS_MS;
        assert!(!state.terminated(later, false));
        let url = "tauri://localhost/local/libraries/a/workspaces/b?linkId=c#d";
        assert_eq!(
            start_screen(url.parse().unwrap()).as_str(),
            "tauri://localhost/"
        );
    }
}
