use tauri::{
    plugin::{Builder, TauriPlugin},
    Manager, Runtime, State, Webview,
};

mod executor;
mod macos;
pub mod protocol;
mod runtime;
#[cfg(target_os = "macos")]
pub use macos::observe_wheel;
pub use runtime::RuntimeState;

/// Only the embedded driver opts into in-process background input.
pub fn background_input() -> bool {
    std::env::var("CRYSTAL_E2E_BACKGROUND").as_deref() == Ok("1")
}

/// Puts a background run's window on screen behind the user's windows,
/// without making it key, and lets the user's own clicks pass through it.
/// The test's AppKit events are dispatched to the window directly.
#[cfg(target_os = "macos")]
pub fn order_in_behind<R: Runtime>(window: &tauri::WebviewWindow<R>) -> tauri::Result<()> {
    window.set_ignore_cursor_events(true)?;
    macos::order_back(window)
}

use protocol::{
    parse_held_request, parse_request, InputCapabilities, InputError, PerformSuccess,
    ReleaseSuccess,
};

fn correlation_program_id(request: &serde_json::Value) -> Option<String> {
    request
        .get("programId")
        .and_then(serde_json::Value::as_str)
        .filter(|program_id| !program_id.trim().is_empty())
        .map(str::to_owned)
}

#[tauri::command]
fn capabilities<R: Runtime>(_webview: Webview<R>) -> InputCapabilities {
    InputCapabilities::default()
}

#[tauri::command]
async fn activate_main_window<R: Runtime>(webview: Webview<R>) -> Result<(), String> {
    macos::wait_until_appkit_ready(&webview)
        .await
        .map_err(|error| match error.platform_reason {
            Some(reason) => format!("{}: {reason}", error.message),
            None => error.message,
        })
}

#[tauri::command]
async fn perform<R: Runtime>(
    webview: Webview<R>,
    executors: State<'_, macos::ExecutorRegistry<R>>,
    request: serde_json::Value,
) -> Result<PerformSuccess, Box<InputError>> {
    let program_id = correlation_program_id(&request);
    let request = parse_request(request)
        .map_err(|error| Box::new(InputError::from_validation(program_id, error)))?;
    executors.perform(&webview, request).await.map_err(Box::new)
}

#[tauri::command]
async fn begin_held<R: Runtime>(
    webview: Webview<R>,
    executors: State<'_, macos::ExecutorRegistry<R>>,
    request: serde_json::Value,
) -> Result<PerformSuccess, Box<InputError>> {
    let program_id = correlation_program_id(&request);
    let request = parse_held_request(request)
        .map_err(|error| Box::new(InputError::from_validation(program_id, error)))?;
    executors
        .begin_held(&webview, request)
        .await
        .map_err(Box::new)
}

#[tauri::command]
async fn release_all<R: Runtime>(
    webview: Webview<R>,
    executors: State<'_, macos::ExecutorRegistry<R>>,
) -> Result<ReleaseSuccess, Box<InputError>> {
    executors.release_all(&webview).await.map_err(Box::new)
}

#[must_use]
pub fn init<R: Runtime>() -> TauriPlugin<R> {
    let mut builder = Builder::new("crystal-e2e-runtime");
    if background_input() {
        builder = builder.js_init_script(include_str!("background-frames.js"));
    }
    builder
        .setup(|app, _api| {
            app.manage(macos::ExecutorRegistry::<R>::default());
            app.manage(runtime::RuntimeState::new());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            runtime::runtime_identity,
            capabilities,
            activate_main_window,
            perform,
            begin_held,
            release_all
        ])
        .build()
}

#[cfg(test)]
mod tests {
    use serde_json::{json, Value};

    use super::*;
    use crate::protocol::InputErrorCode;

    fn validation_error(value: Value) -> InputError {
        let program_id = correlation_program_id(&value);
        let error = parse_request(value).unwrap_err();
        InputError::from_validation(program_id, error)
    }

    #[test]
    fn correlation_accepts_only_non_blank_string_ids() {
        for value in [
            json!({}),
            json!({ "programId": null }),
            json!({ "programId": 42 }),
            json!({ "programId": "" }),
            json!({ "programId": " \t\n" }),
        ] {
            assert_eq!(correlation_program_id(&value), None);
        }
        assert_eq!(
            correlation_program_id(&json!({ "programId": "  original id  " })),
            Some("  original id  ".to_owned())
        );
    }

    #[test]
    fn blank_ids_serialize_as_null_in_structured_validation_errors() {
        for blank_id in ["", " \t\n"] {
            let error = validation_error(json!({
                "protocolVersion": 5,
                "coordinateSpace": "viewport-css-pixels",
                "programId": blank_id,
                "ticks": [{
                    "durationMs": 0,
                    "actions": [{ "type": "pointerMove", "x": 10, "y": 20 }]
                }]
            }));

            assert_eq!(error.code, InputErrorCode::InvalidRequest);
            assert_eq!(
                serde_json::to_value(error).unwrap(),
                json!({
                    "status": "error",
                    "protocolVersion": 5,
                    "command": "perform",
                    "code": "invalid-request",
                    "message": "programId must be a non-whitespace string",
                    "programId": null,
                    "tickIndex": null,
                    "actionIndex": null,
                    "platformReason": null,
                    "executedEventCount": 0,
                    "elapsedDurationMs": 0,
                    "finalPointerState": {
                        "position": null,
                        "pressedButtons": [],
                        "pressedModifiers": [],
                        "pressedKeys": []
                    }
                })
            );
        }
    }

    #[test]
    fn non_blank_correlation_preserves_the_original_id() {
        let error = validation_error(json!({
            "protocolVersion": 5,
            "coordinateSpace": "viewport-css-pixels",
            "programId": "  original id  ",
            "ticks": []
        }));

        assert_eq!(error.code, InputErrorCode::InvalidRequest);
        assert_eq!(error.program_id.as_deref(), Some("  original id  "));
        assert_eq!(
            serde_json::to_value(error).unwrap()["programId"],
            json!("  original id  ")
        );
    }
}
