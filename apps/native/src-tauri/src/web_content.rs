//! The page cannot report its own death. Keep at most one incident in the
//! surviving shell, scoped to the diagnostic receipt that was valid at exit.
mod evidence;

use crate::{local_close::CloseGate, local_library::commands::LibraryCommandState};
use evidence::{Evidence, PageState, Reason, Watch};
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
pub(crate) struct Recovery {
    state: Mutex<State>,
    watch: Watch,
}

#[derive(Default)]
struct State {
    last_loss: Option<u64>,
    losses: u32,
    recovery: Option<Restored>,
    armed: Option<([u8; 32], u64)>,
    pending: Option<([u8; 32], Loss)>,
}

struct Loss {
    event_id: String,
    timestamp: u64,
    evidence: Evidence,
}

/// How the page was brought back.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
enum Restored {
    Reload,
    StartScreen,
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
    #[serde(flatten)]
    evidence: Evidence,
    /// Pages lost since the app started, up to the one that took this report.
    losses: u32,
    recovery: Option<Restored>,
    recovered_after_ms: u64,
}

impl State {
    fn sync(&mut self, receipt: Option<Receipt>, now: u64) -> Option<Incident> {
        self.armed = receipt
            .filter(|r| {
                r.expires_at > now && !r.generation.is_empty() && r.generation.len() <= 4096
            })
            .map(|r| (Sha256::digest(r.generation.as_bytes()).into(), r.expires_at));
        let (source, loss) = self.pending.take()?;
        (self.armed?.0 == source).then(|| Incident {
            event_id: loss.event_id,
            timestamp: loss.timestamp,
            evidence: loss.evidence,
            losses: self.losses,
            recovery: self.recovery,
            recovered_after_ms: now.saturating_sub(loss.timestamp),
        })
    }

    /// Returns whether the page was lost again before it had time to recover.
    fn terminated(&mut self, now: u64, evidence: Evidence) -> bool {
        if let Some((source, expires)) = self.armed.take() {
            if now < expires {
                self.pending = Some((
                    source,
                    Loss {
                        event_id: Uuid::new_v4().simple().to_string(),
                        timestamp: now,
                        evidence,
                    },
                ));
            }
        }
        let repeated = self
            .last_loss
            .replace(now)
            .is_some_and(|last| now.saturating_sub(last) < REPEATED_LOSS_MS);
        self.losses = self.losses.saturating_add(1);
        self.recovery = Some(if repeated {
            Restored::StartScreen
        } else {
            Restored::Reload
        });
        repeated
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
    state.state.lock().ok()?.sync(receipt, now_ms())
}

/// Off the main thread: it waits for nothing there.
#[tauri::command(async)]
pub(crate) fn report_page_state(
    webview: tauri::Webview,
    recovery: tauri::State<'_, Recovery>,
    state: PageState,
) {
    if webview.label() == "main" {
        recovery.watch.page_told(state);
    }
}

fn recover(page: &tauri::Webview, reason: Reason) {
    let app = page.app_handle();
    let repeated = app.try_state::<Recovery>().is_some_and(|recovery| {
        let evidence = recovery.watch.ended(reason, evidence::window_state(page));
        recovery
            .state
            .lock()
            .is_ok_and(|mut state| state.terminated(now_ms(), evidence))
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

pub(crate) fn on_page_load(webview: &tauri::Webview, event: tauri::webview::PageLoadEvent) {
    if webview.label() != "main" {
        return;
    }
    match event {
        tauri::webview::PageLoadEvent::Started => {
            if let Some(recovery) = webview.try_state::<Recovery>() {
                recovery.watch.page_started();
            }
            #[cfg(target_os = "macos")]
            evidence::macos::find_process(webview);
        }
        tauri::webview::PageLoadEvent::Finished => {}
    }
}

#[cfg(target_os = "macos")]
pub(crate) fn install(app: &tauri::AppHandle) {
    evidence::macos::keep_measuring(app.clone());
}

// Setting this callback replaces Tauri's default reload, also for non-editor views.
#[cfg(target_os = "macos")]
pub(crate) fn on_termination(webview: &tauri::Webview) {
    if webview.label() == "main" {
        recover(
            webview,
            evidence::macos::reason(wry::web_content_process_termination_reason()),
        );
    } else {
        let _ = webview.reload();
    }
}

#[cfg(any(target_os = "windows", target_os = "linux"))]
fn recover_main(app: &tauri::AppHandle, reason: Reason) {
    if let Some(main) = app.get_webview_window("main") {
        recover(main.as_ref(), reason);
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
                        match reason {
                            WebProcessTerminationReason::Crashed => Reason::Crash,
                            WebProcessTerminationReason::ExceededMemoryLimit => Reason::MemoryLimit,
                            _ => Reason::Unknown,
                        },
                    );
                }
            });
    })
}

#[cfg(target_os = "windows")]
pub(crate) fn install(main: &tauri::WebviewWindow) -> tauri::Result<()> {
    use webview2_com::{
        Microsoft::Web::WebView2::Win32::{
            ICoreWebView2ProcessFailedEventArgs2, COREWEBVIEW2_PROCESS_FAILED_KIND,
            COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED,
            COREWEBVIEW2_PROCESS_FAILED_REASON, COREWEBVIEW2_PROCESS_FAILED_REASON_CRASHED,
            COREWEBVIEW2_PROCESS_FAILED_REASON_LAUNCH_FAILED,
            COREWEBVIEW2_PROCESS_FAILED_REASON_OUT_OF_MEMORY,
            COREWEBVIEW2_PROCESS_FAILED_REASON_TERMINATED,
            COREWEBVIEW2_PROCESS_FAILED_REASON_UNEXPECTED,
            COREWEBVIEW2_PROCESS_FAILED_REASON_UNRESPONSIVE,
        },
        ProcessFailedEventHandler,
    };
    use windows_core::Interface;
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
                    let mut code = COREWEBVIEW2_PROCESS_FAILED_REASON(-1);
                    // An older WebView2 runtime can't say why.
                    if let Ok(args) = args.cast::<ICoreWebView2ProcessFailedEventArgs2>() {
                        let _ = args.Reason(&mut code);
                    }
                    let reason = match code {
                        COREWEBVIEW2_PROCESS_FAILED_REASON_CRASHED
                        | COREWEBVIEW2_PROCESS_FAILED_REASON_UNEXPECTED => Reason::Crash,
                        COREWEBVIEW2_PROCESS_FAILED_REASON_OUT_OF_MEMORY => Reason::MemoryLimit,
                        COREWEBVIEW2_PROCESS_FAILED_REASON_UNRESPONSIVE => Reason::Unresponsive,
                        COREWEBVIEW2_PROCESS_FAILED_REASON_TERMINATED => Reason::Killed,
                        COREWEBVIEW2_PROCESS_FAILED_REASON_LAUNCH_FAILED => Reason::LaunchFailed,
                        _ => Reason::Unknown,
                    };
                    recover_main(&app, reason);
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

    fn evidence(reason: Reason) -> Evidence {
        Evidence {
            reason,
            platform: "macos",
            window_state: Some(evidence::WindowState::Unfocused),
            app_age_ms: 7,
            page_age_ms: Some(5),
            page_memory_mb: Some(300),
            memory_pressure: Some(evidence::MemoryPressure::Normal),
            large_memory: Some(false),
            out_of_sight_ms: Some(4),
            page_state: Some(evidence::ToldState {
                age_ms: 3,
                state: PageState {
                    in_sight: false,
                    file_open: true,
                    file_layers: Some(1_200),
                    files_opened: 2,
                    closed_files_in_memory: 1,
                    agent_working: true,
                    text_core_mb: 40,
                    checkpoint_running: false,
                },
            }),
        }
    }

    #[test]
    fn a_report_says_how_the_page_ended_and_came_back() {
        let mut state = State::default();
        assert!(state.sync(receipt("a"), 1).is_none());
        state.terminated(2, evidence(Reason::Crash));
        // The reloaded page was lost too, before it could take the report.
        state.terminated(5, evidence(Reason::MemoryLimit));
        let mut report = serde_json::to_value(state.sync(receipt("a"), 9).unwrap()).unwrap();
        report.as_object_mut().unwrap().remove("eventId");
        assert_eq!(
            report,
            serde_json::json!({
                "timestamp": 2,
                "reason": "crash",
                "platform": "macos",
                "windowState": "unfocused",
                "appAgeMs": 7,
                "pageAgeMs": 5,
                "pageMemoryMb": 300,
                "memoryPressure": "normal",
                "largeMemory": false,
                "outOfSightMs": 4,
                "pageState": {
                    "ageMs": 3,
                    "fileOpen": true,
                    "fileLayers": 1_200,
                    "filesOpened": 2,
                    "closedFilesInMemory": 1,
                    "agentWorking": true,
                    "textCoreMb": 40,
                    "checkpointRunning": false,
                },
                "losses": 2,
                "recovery": "start-screen",
                "recoveredAfterMs": 7,
            })
        );
    }

    #[test]
    fn only_a_matching_receipt_can_take_an_incident_once() {
        let mut state = State::default();
        state.terminated(1, evidence(Reason::Crash));
        assert!(state.sync(receipt("a"), 2).is_none());
        state.terminated(3, evidence(Reason::Crash));
        let event = state.sync(receipt("a"), 4).unwrap();
        assert_eq!(event.timestamp, 3);
        assert_eq!(event.evidence.reason, Reason::Crash);
        assert_eq!(event.recovered_after_ms, 1);
        assert_eq!(event.event_id.len(), 32);
        assert!(state.sync(receipt("a"), 5).is_none());
        state.terminated(6, evidence(Reason::MemoryLimit));
        assert!(state.sync(receipt("b"), 7).is_none());
        assert!(state.sync(receipt("a"), 8).is_none());
        state.terminated(9, evidence(Reason::Crash));
        assert!(state.sync(None, 10).is_none());
        assert!(state.sync(receipt("a"), 11).is_none());
        state.terminated(20, evidence(Reason::MemoryLimit));
        assert!(state.pending.is_none());
    }

    #[test]
    fn a_second_loss_during_recovery_leaves_the_document() {
        let mut state = State::default();
        assert!(!state.terminated(1_000, evidence(Reason::Crash)));
        assert!(state.terminated(1_000 + REPEATED_LOSS_MS - 1, evidence(Reason::Crash)));
        let later = 1_000 + 2 * REPEATED_LOSS_MS;
        assert!(!state.terminated(later, evidence(Reason::Crash)));
        let url = "tauri://localhost/local/libraries/a/workspaces/b?linkId=c#d";
        assert_eq!(
            start_screen(url.parse().unwrap()).as_str(),
            "tauri://localhost/"
        );
    }
}
