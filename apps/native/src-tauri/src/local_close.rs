//! A close intent belongs to the exact mounted frontend that drains its writers.
use serde::Serialize;
use std::sync::Mutex;
use tauri::{Emitter, Manager};
use uuid::Uuid;
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum CloseKind {
    Window,
    Quit,
    #[cfg(any(windows, target_os = "linux"))]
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
}
#[derive(Default)]
struct State {
    owner: Option<String>,
    pending: Option<(String, CloseKind)>,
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
            pending: state.pending.as_ref().map(|(ticket, _)| CloseRequest {
                owner,
                ticket: ticket.clone(),
            }),
        })
    }
    pub fn disarm(&self, owner: &str) -> Result<(), String> {
        let mut state = self.0.lock().map_err(|_| "Close owner unavailable")?;
        if state.owner.as_deref() == Some(owner) {
            state.owner = None;
            state.pending = None;
        }
        Ok(())
    }
    pub fn request(&self, kind: CloseKind) -> Result<Decision, String> {
        let mut state = self.0.lock().map_err(|_| "Close owner unavailable")?;
        let Some(owner) = state.owner.clone() else {
            return Ok(Decision {
                intercept: false,
                request: None,
            });
        };
        let pending = state
            .pending
            .get_or_insert_with(|| (Uuid::new_v4().to_string(), kind));
        if kind != CloseKind::Window {
            pending.1 = kind;
        }
        Ok(Decision {
            intercept: true,
            request: Some(CloseRequest {
                owner,
                ticket: pending.0.clone(),
            }),
        })
    }
    fn check(state: &State, owner: &str, ticket: &str) -> Result<(), String> {
        if state.owner.as_deref() != Some(owner)
            || state
                .pending
                .as_ref()
                .is_none_or(|(current, _)| current != ticket)
        {
            return Err("Close owner retired".into());
        }
        Ok(())
    }
    pub fn complete(&self, owner: &str, ticket: &str) -> Result<CloseKind, String> {
        let mut state = self.0.lock().map_err(|_| "Close owner unavailable")?;
        Self::check(&state, owner, ticket)?;
        let kind = state.pending.take().unwrap().1;
        state.owner = None;
        Ok(kind)
    }
    pub fn cancel(&self, owner: &str, ticket: &str) -> Result<(), String> {
        let mut state = self.0.lock().map_err(|_| "Close owner unavailable")?;
        Self::check(&state, owner, ticket)?;
        state.pending = None;
        Ok(())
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
    gate.disarm(&owner)
}
#[tauri::command]
pub fn local_close_cancel(
    view: tauri::Webview,
    gate: tauri::State<'_, CloseGate>,
    owner: String,
    ticket: String,
) -> Result<(), String> {
    main_view(&view)?;
    gate.cancel(&owner, &ticket)
}
#[tauri::command]
pub fn local_close_complete(
    view: tauri::Webview,
    gate: tauri::State<'_, CloseGate>,
    owner: String,
    ticket: String,
) -> Result<(), String> {
    main_view(&view)?;
    let app = view.app_handle();
    app.state::<std::sync::Arc<crate::local_library::commands::LibraryCommandState>>()
        .assert_closed()
        .map_err(|_| "Local files are still open")?;
    match gate.complete(&owner, &ticket)? {
        CloseKind::Quit => app.exit(0),
        #[cfg(any(windows, target_os = "linux"))]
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
    match app.state::<CloseGate>().request(kind) {
        Ok(decision) => {
            if let Some(request) = decision.request {
                let _ = app.emit_to("main", "crystal:close-requested", request);
            }
            decision.intercept
        }
        Err(_) => true,
    }
}
