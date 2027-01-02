//! A close intent belongs to the exact mounted frontend that drains its writers.
use serde::Serialize;
use std::{
    sync::Mutex,
    time::{Duration, Instant},
};
use tauri::{Emitter, Manager};
use uuid::Uuid;
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum CloseKind {
    Window,
    Quit,
    /// AppKit is waiting for replyToApplicationShouldTerminate:, even if a
    /// subsequent Tauri request joins this ticket.
    #[cfg(target_os = "macos")]
    AppKitQuit,
    #[cfg(not(feature = "release-preview"))]
    Update,
}
#[derive(Clone, Serialize)]
pub struct CloseRequest {
    pub owner: String,
    pub ticket: String,
}
#[derive(Serialize)]
pub struct Armed {
    pub owner: String,
    pub pending: Option<CloseRequest>,
}
pub struct Decision {
    pub intercept: bool,
    pub request: Option<CloseRequest>,
    watch: Option<String>,
}
#[derive(Default)]
struct State {
    owner: Option<String>,
    pending: Option<Pending>,
}
// A large paste, page return or document apply can occupy the page for
// one to two seconds before it can even receive quit. Leave room for that
// work and IPC while still releasing AppKit if the page has frozen.
const ACK_LIMIT: Duration = Duration::from_secs(5);
const STALL_LIMIT: Duration = Duration::from_secs(15);
struct Pending {
    ticket: String,
    kind: CloseKind,
    acknowledged: bool,
    deadline: Option<Instant>,
}
enum Wait {
    Done,
    Until(Instant),
    Expired(CloseKind),
}
#[derive(Default)]
pub struct CloseGate(Mutex<State>);
impl CloseGate {
    pub(crate) fn is_pending(&self) -> bool {
        self.0.lock().is_ok_and(|state| state.pending.is_some())
    }

    // A replacement frontend can adopt the outstanding close ticket on arm.
    pub(crate) fn retire_page(&self) {
        if let Ok(mut state) = self.0.lock() {
            state.owner = None;
        }
    }

    pub fn arm(&self) -> Result<Armed, String> {
        let mut state = self.0.lock().map_err(|_| "Close owner unavailable")?;
        let owner = Uuid::new_v4().to_string();
        state.owner = Some(owner.clone());
        Ok(Armed {
            owner: owner.clone(),
            pending: state.pending.as_ref().map(|pending| CloseRequest {
                owner,
                ticket: pending.ticket.clone(),
            }),
        })
    }
    pub fn disarm(&self, owner: &str) -> Result<Option<CloseKind>, String> {
        let mut state = self.0.lock().map_err(|_| "Close owner unavailable")?;
        if state.owner.as_deref() == Some(owner) {
            state.owner = None;
            return Ok(state.pending.take().map(|pending| pending.kind));
        }
        Ok(None)
    }
    pub fn request(&self, kind: CloseKind) -> Result<Decision, String> {
        self.request_at(kind, Instant::now())
    }
    fn request_at(&self, kind: CloseKind, now: Instant) -> Result<Decision, String> {
        let mut state = self.0.lock().map_err(|_| "Close owner unavailable")?;
        // WebKit recovery retires the page but preserves its pending close.
        // A second quit still joins that ticket, including its original timer.
        let owner = state.owner.clone();
        if owner.is_none() && state.pending.is_none() {
            return Ok(Decision {
                watch: None,
                intercept: false,
                request: None,
            });
        };
        let pending = state.pending.get_or_insert_with(|| Pending {
            ticket: Uuid::new_v4().to_string(),
            kind,
            acknowledged: false,
            deadline: None,
        });
        pending.kind = match (pending.kind, kind) {
            #[cfg(target_os = "macos")]
            (CloseKind::AppKitQuit, _) => CloseKind::AppKitQuit,
            (previous, CloseKind::Window) => previous,
            (_, next) => next,
        };
        // Joining a close must not reset its deadline or start another timer.
        #[cfg(target_os = "macos")]
        let watch = pending.kind != CloseKind::Window && pending.deadline.is_none();
        #[cfg(not(target_os = "macos"))]
        let watch = false;
        if watch {
            pending.deadline = Some(
                now + if pending.acknowledged {
                    STALL_LIMIT
                } else {
                    ACK_LIMIT
                },
            );
        }
        Ok(Decision {
            watch: watch.then(|| pending.ticket.clone()),
            intercept: true,
            request: owner.map(|owner| CloseRequest {
                owner,
                ticket: pending.ticket.clone(),
            }),
        })
    }
    fn progress(&self, owner: &str, ticket: &str, now: Instant) -> Result<(), String> {
        let mut state = self.0.lock().map_err(|_| "Close owner unavailable")?;
        Self::check(&state, owner, ticket)?;
        let pending = state.pending.as_mut().unwrap();
        pending.acknowledged = true;
        if pending.deadline.is_some() {
            pending.deadline = Some(now + STALL_LIMIT);
        }
        Ok(())
    }
    fn poll(&self, ticket: &str, now: Instant) -> Wait {
        let Ok(mut state) = self.0.lock() else {
            return Wait::Done;
        };
        let Some(pending) = state.pending.as_ref().filter(|p| p.ticket == ticket) else {
            return Wait::Done;
        };
        let Some(deadline) = pending.deadline else {
            return Wait::Done;
        };
        if deadline > now {
            return Wait::Until(deadline);
        }
        state.owner = None;
        Wait::Expired(state.pending.take().unwrap().kind)
    }
    fn check(state: &State, owner: &str, ticket: &str) -> Result<(), String> {
        if state.owner.as_deref() != Some(owner)
            || state
                .pending
                .as_ref()
                .is_none_or(|current| current.ticket != ticket)
        {
            return Err("Close owner retired".into());
        }
        Ok(())
    }
    pub fn complete(&self, owner: &str, ticket: &str) -> Result<CloseKind, String> {
        let mut state = self.0.lock().map_err(|_| "Close owner unavailable")?;
        Self::check(&state, owner, ticket)?;
        let kind = state.pending.take().unwrap().kind;
        state.owner = None;
        Ok(kind)
    }
    pub fn cancel(&self, owner: &str, ticket: &str) -> Result<CloseKind, String> {
        let mut state = self.0.lock().map_err(|_| "Close owner unavailable")?;
        Self::check(&state, owner, ticket)?;
        Ok(state.pending.take().unwrap().kind)
    }
    /// The person leaves although a save failed. Give up the page's claim, so
    /// that nothing waits for its writers any more. The refused request was
    /// answered already, only a new one can still be waiting for AppKit.
    pub fn abandon(&self, owner: &str) -> Result<CloseKind, String> {
        let mut state = self.0.lock().map_err(|_| "Close owner unavailable")?;
        if state.owner.as_deref() != Some(owner) {
            return Err("Close owner retired".into());
        }
        state.owner = None;
        Ok(match state.pending.take() {
            #[cfg(target_os = "macos")]
            Some(pending) if pending.kind == CloseKind::AppKitQuit => CloseKind::AppKitQuit,
            _ => CloseKind::Quit,
        })
    }
}
fn main_view(view: &tauri::Webview) -> Result<(), String> {
    if view.label() != "main" {
        return Err("Close owner unavailable".into());
    }
    Ok(())
}
#[tauri::command]
pub fn local_close_arm(
    view: tauri::Webview,
    gate: tauri::State<'_, CloseGate>,
) -> Result<Armed, String> {
    main_view(&view)?;
    gate.arm()
}
#[tauri::command]
pub fn local_close_disarm(
    view: tauri::Webview,
    gate: tauri::State<'_, CloseGate>,
    owner: String,
) -> Result<(), String> {
    main_view(&view)?;
    // The page disarms only after a successful drain. A replacement page
    // owns a different token, so a stale disarm cannot complete its ticket.
    if let Some(kind) = gate.disarm(&owner)? {
        finish_close(view.app_handle(), kind)?;
    }
    Ok(())
}
#[tauri::command]
pub fn local_close_progress(
    view: tauri::Webview,
    gate: tauri::State<'_, CloseGate>,
    owner: String,
    ticket: String,
) -> Result<(), String> {
    main_view(&view)?;
    gate.progress(&owner, &ticket, Instant::now())
}
#[tauri::command]
pub fn local_close_cancel(
    view: tauri::Webview,
    gate: tauri::State<'_, CloseGate>,
    owner: String,
    ticket: String,
) -> Result<(), String> {
    main_view(&view)?;
    let _cancelled = gate.cancel(&owner, &ticket)?;
    #[cfg(target_os = "macos")]
    if _cancelled == CloseKind::AppKitQuit {
        crate::platform::macos::app_quit::reply(false);
    }
    Ok(())
}
#[tauri::command]
pub async fn local_close_complete(
    view: tauri::Webview,
    gate: tauri::State<'_, CloseGate>,
    owner: String,
    ticket: String,
) -> Result<(), String> {
    main_view(&view)?;
    let app = view.app_handle();
    let libraries = app
        .state::<std::sync::Arc<crate::local_library::commands::LibraryCommandState>>()
        .inner()
        .clone();
    tauri::async_runtime::spawn_blocking(move || libraries.flush_open_writers())
        .await
        .map_err(|_| "Could not finish saving local files")?
        .map_err(|_| "Could not finish saving local files")?;
    finish_close(app, gate.complete(&owner, &ticket)?)
}
#[tauri::command]
pub fn local_close_abandon(
    view: tauri::Webview,
    gate: tauri::State<'_, CloseGate>,
    owner: String,
) -> Result<(), String> {
    main_view(&view)?;
    let kind = gate.abandon(&owner)?;
    #[cfg(all(target_os = "macos", not(feature = "release-preview")))]
    crate::app_updates::skip_install_on_exit(view.app_handle());
    finish_close(view.app_handle(), kind)
}

fn finish_close(app: &tauri::AppHandle, kind: CloseKind) -> Result<(), String> {
    match kind {
        CloseKind::Quit => app.exit(0),
        #[cfg(target_os = "macos")]
        CloseKind::AppKitQuit => crate::platform::macos::app_quit::reply(true),
        #[cfg(not(feature = "release-preview"))]
        CloseKind::Update => crate::app_updates::restart_after_close(app)?,

        CloseKind::Window => {
            if let Some(window) = app.get_webview_window("main") {
                window.close().map_err(|_| "Could not close window")?;
            }
        }
    }
    Ok(())
}
pub fn emit(app: &tauri::AppHandle, kind: CloseKind) -> bool {
    try_emit(app, kind).unwrap_or(true)
}

pub(crate) fn try_emit(app: &tauri::AppHandle, kind: CloseKind) -> Result<bool, String> {
    let gate = app.state::<CloseGate>();
    let decision = gate.request(kind)?;
    if let Some(request) = decision.request {
        if let Err(error) = app.emit_to("main", "crystal:close-requested", &request) {
            // Delivery failure is silence, not a reported storage failure.
            eprintln!("[crystal-native] could not deliver close request: {error}");
        }
    }
    if let Some(ticket) = decision.watch {
        let app = app.clone();
        tauri::async_runtime::spawn(async move {
            loop {
                match app.state::<CloseGate>().poll(&ticket, Instant::now()) {
                    Wait::Done => return,
                    Wait::Until(deadline) => tokio::time::sleep_until(deadline.into()).await,
                    Wait::Expired(kind) => {
                        #[cfg(all(target_os = "macos", not(feature = "release-preview")))]
                        crate::app_updates::skip_install_on_exit(&app);
                        eprintln!(
                            "[crystal-native] close stopped making progress, finishing {kind:?}"
                        );
                        if let Err(error) = finish_close(&app, kind) {
                            eprintln!("[crystal-native] could not finish close: {error}");
                        }
                        return;
                    }
                }
            }
        });
    }
    Ok(decision.intercept)
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use super::*;
    fn armed(kind: CloseKind, now: Instant) -> (CloseGate, CloseRequest) {
        let gate = CloseGate::default();
        gate.arm().unwrap();
        let decision = gate.request_at(kind, now).unwrap();
        assert!(decision.watch.is_some());
        (gate, decision.request.unwrap())
    }

    #[test]
    fn leaving_without_saving_needs_the_page_and_then_waits_for_nobody() {
        let now = Instant::now();
        let (gate, refused) = armed(CloseKind::AppKitQuit, now);
        gate.cancel(&refused.owner, &refused.ticket).unwrap();
        assert!(gate.abandon("another page").is_err());
        // AppKit was told no already. The app has to quit on its own now.
        assert_eq!(gate.abandon(&refused.owner).unwrap(), CloseKind::Quit);
        assert!(!gate.request(CloseKind::Quit).unwrap().intercept);
        assert!(gate.abandon(&refused.owner).is_err());

        // A second Cmd+Q is still being saved when the person decides.
        let (gate, again) = armed(CloseKind::AppKitQuit, now);
        assert_eq!(gate.abandon(&again.owner).unwrap(), CloseKind::AppKitQuit);
        assert!(matches!(
            gate.poll(&again.ticket, now + ACK_LIMIT),
            Wait::Done
        ));
    }

    #[test]
    fn unanswered_quit_expires_once_even_after_another_cmd_q() {
        let now = Instant::now();
        let (gate, request) = armed(CloseKind::AppKitQuit, now);
        assert!(gate
            .request_at(CloseKind::AppKitQuit, now + ACK_LIMIT / 2)
            .unwrap()
            .watch
            .is_none());
        assert!(matches!(
            gate.poll(&request.ticket, now + ACK_LIMIT),
            Wait::Expired(CloseKind::AppKitQuit)
        ));
        assert!(matches!(
            gate.poll(&request.ticket, now + ACK_LIMIT),
            Wait::Done
        ));
        assert!(gate.complete(&request.owner, &request.ticket).is_err());
    }

    #[test]
    fn busy_page_can_answer_after_a_two_second_paste() {
        let now = Instant::now();
        let (gate, request) = armed(CloseKind::AppKitQuit, now);
        let ready = now + Duration::from_millis(2100);
        assert!(matches!(gate.poll(&request.ticket, ready), Wait::Until(_)));
        gate.progress(&request.owner, &request.ticket, ready)
            .unwrap();
        assert_eq!(
            gate.complete(&request.owner, &request.ticket).unwrap(),
            CloseKind::AppKitQuit
        );
    }

    #[test]
    fn a_drained_page_finishes_only_its_own_pending_quit() {
        let now = Instant::now();
        let (gate, first) = armed(CloseKind::AppKitQuit, now);
        assert_eq!(
            gate.disarm(&first.owner).unwrap(),
            Some(CloseKind::AppKitQuit)
        );
        assert!(matches!(
            gate.poll(&first.ticket, now + ACK_LIMIT),
            Wait::Done
        ));
        let next = gate.arm().unwrap();
        assert!(next.pending.is_none());
        let again = gate
            .request(CloseKind::AppKitQuit)
            .unwrap()
            .request
            .unwrap();
        assert_ne!(again.ticket, first.ticket);
        assert_eq!(
            gate.complete(&next.owner, &again.ticket).unwrap(),
            CloseKind::AppKitQuit
        );
    }

    #[test]
    fn acknowledgement_alone_cannot_keep_a_hung_writer_alive() {
        let now = Instant::now();
        let (gate, request) = armed(CloseKind::AppKitQuit, now);
        gate.progress(&request.owner, &request.ticket, now).unwrap();
        assert!(matches!(
            gate.poll(&request.ticket, now + ACK_LIMIT),
            Wait::Until(_)
        ));
        assert!(matches!(
            gate.poll(&request.ticket, now + STALL_LIMIT),
            Wait::Expired(CloseKind::AppKitQuit)
        ));
    }

    #[test]
    fn progress_keeps_a_long_save_alive_and_cancellation_retires_its_timer() {
        let now = Instant::now();
        let (gate, request) = armed(CloseKind::AppKitQuit, now);
        for n in 0..20 {
            let time = now + STALL_LIMIT / 2 * n;
            assert!(matches!(gate.poll(&request.ticket, time), Wait::Until(_)));
            gate.progress(&request.owner, &request.ticket, time)
                .unwrap();
        }
        gate.cancel(&request.owner, &request.ticket).unwrap();
        let next = gate
            .request(CloseKind::AppKitQuit)
            .unwrap()
            .request
            .unwrap();
        assert!(matches!(
            gate.poll(&request.ticket, now + STALL_LIMIT * 20),
            Wait::Done
        ));
        assert!(gate.progress(&request.owner, &request.ticket, now).is_err());
        assert_eq!(
            gate.complete(&next.owner, &next.ticket).unwrap(),
            CloseKind::AppKitQuit
        );
    }

    #[cfg(not(feature = "release-preview"))]
    #[test]
    fn an_unanswered_update_still_restarts_into_the_installed_version() {
        let now = Instant::now();
        let (gate, request) = armed(CloseKind::Update, now);
        assert!(matches!(
            gate.poll(&request.ticket, now + ACK_LIMIT),
            Wait::Expired(CloseKind::Update)
        ));
        assert!(!gate.request(CloseKind::Quit).unwrap().intercept);
    }

    #[test]
    fn quit_during_recovery_still_waits_for_the_replacement_page() {
        let gate = CloseGate::default();
        gate.arm().unwrap();
        let first = gate.request(CloseKind::Window).unwrap().request.unwrap();
        gate.retire_page();
        let now = Instant::now();
        let joining = gate.request_at(CloseKind::AppKitQuit, now).unwrap();
        assert!(joining.intercept);
        assert!(joining.request.is_none());
        assert_eq!(joining.watch.as_deref(), Some(first.ticket.as_str()));
        let repeated = gate.request_at(CloseKind::AppKitQuit, now).unwrap();
        assert!(repeated.intercept);
        assert!(repeated.watch.is_none());
        let next = gate.arm().unwrap().pending.unwrap();
        assert_eq!(next.ticket, first.ticket);
        assert_eq!(
            gate.complete(&next.owner, &next.ticket).unwrap(),
            CloseKind::AppKitQuit
        );
        assert!(matches!(
            gate.poll(&first.ticket, now + ACK_LIMIT),
            Wait::Done
        ));
    }

    #[test]
    fn an_absent_replacement_cannot_hold_appkit_forever() {
        let now = Instant::now();
        let (gate, first) = armed(CloseKind::AppKitQuit, now);
        gate.retire_page();
        let again = gate
            .request_at(CloseKind::Quit, now + ACK_LIMIT / 2)
            .unwrap();
        assert!(again.intercept);
        assert!(again.watch.is_none());
        assert!(matches!(
            gate.poll(&first.ticket, now + ACK_LIMIT),
            Wait::Expired(CloseKind::AppKitQuit)
        ));
        assert!(!gate.request(CloseKind::Quit).unwrap().intercept);
    }
}
