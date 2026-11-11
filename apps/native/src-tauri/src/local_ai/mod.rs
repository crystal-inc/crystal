pub mod file_previews;
mod file_opening;
mod video_poster;
pub mod provider_tools;
mod process;
mod protocol;
mod editor_diagnostics;
pub mod repository_tools;

pub use process::LocalAiProcessState;
pub(crate) use process::{stop_child, verify_manifest};

use serde_json::{json, Value};
use tauri::{ipc::Channel, Manager, State};

async fn expect_kind(state: &LocalAiProcessState, payload: Value, expected: &str) -> Result<Value, String> {
    let result = state.request(payload).await?;
    if result["kind"] != expected { return Err("LOCAL_AI_INVALID_RESPONSE".into()); }
    Ok(result)
}

#[tauri::command]
pub async fn local_ai_bind_principal(tools: State<'_, repository_tools::RepositoryTools>, files: State<'_, file_previews::FilePreviewState>, principal_id: Option<String>, state: State<'_, LocalAiProcessState>) -> Result<(), String> {
    if let Some(id) = &principal_id {
        if id.is_empty() || id.len() > 512 { return Err("LOCAL_AI_INVALID_PRINCIPAL".into()); }
    }
    tools.bind(principal_id.as_deref());
    files.bind(principal_id.as_deref());
    expect_kind(&state, json!({"kind":"bind-principal","principalId":principal_id}), "ok").await?;
    state.note_principal(principal_id);
    Ok(())
}

#[tauri::command]
pub async fn local_ai_device_id(state: State<'_, LocalAiProcessState>) -> Result<String, String> {
    let result = expect_kind(&state, json!({"kind":"device-identity"}), "identity").await?;
    result["deviceId"].as_str().map(str::to_owned).ok_or("LOCAL_AI_INVALID_IDENTITY".into())
}

#[tauri::command]
pub async fn local_ai_public_key(state: State<'_, LocalAiProcessState>) -> Result<String, String> {
    let result = expect_kind(&state, json!({"kind":"device-identity"}), "identity").await?;
    result["publicKey"].as_str().map(str::to_owned).ok_or("LOCAL_AI_INVALID_IDENTITY".into())
}

#[tauri::command]
pub async fn local_ai_sign_challenge(bytes: String, state: State<'_, LocalAiProcessState>) -> Result<String, String> {
    if bytes.is_empty() || bytes.len() > 8192 { return Err("LOCAL_AI_INVALID_CHALLENGE".into()); }
    let result = expect_kind(&state, json!({"kind":"sign-challenge","bytes":bytes}), "signature").await?;
    result["signature"].as_str().map(str::to_owned).ok_or("LOCAL_AI_INVALID_SIGNATURE".into())
}

#[tauri::command]
pub async fn local_ai_discover(provider: Option<provider_tools::Provider>, state: State<'_, LocalAiProcessState>) -> Result<Value, String> {
    let mut payload = json!({"kind":"discover"});
    if let Some(provider) = provider { payload["provider"] = serde_json::to_value(provider).map_err(|_| "LOCAL_AI_UNKNOWN_PROVIDER")?; }
    Ok(expect_kind(&state, payload, "discovered").await?["discovery"].clone())
}

#[tauri::command]
pub async fn local_ai_execute(assignment: Value, request_id: String, channel: Channel<Value>, state: State<'_, LocalAiProcessState>) -> Result<(), String> {
    state.execute(request_id, assignment, channel).await
}

/// One request to the on-device design agent's RPC contract. Every frame of the answer
/// (`agent-rpc-head`, chunks, then `agent-rpc-end` or `error`) goes to `channel`.
#[tauri::command]
pub async fn local_agent_rpc(request: Value, request_id: String, channel: Channel<Value>, state: State<'_, LocalAiProcessState>) -> Result<(), String> {
    if request["kind"] != "agent-rpc" { return Err("LOCAL_AGENT_INVALID_REQUEST".into()); }
    state.agent_rpc(request_id, request, channel).await
}

#[tauri::command]
pub async fn local_agent_rpc_cancel(request_id: String, state: State<'_, LocalAiProcessState>) -> Result<(), String> {
    if request_id.is_empty() || request_id.len() > 512 { return Err("LOCAL_AI_INVALID_REQUEST_ID".into()); }
    expect_kind(&state, json!({"kind":"agent-rpc-cancel","requestId":request_id}), "ok").await?;
    Ok(())
}

/// The frames the editor sends about its document replicas.
fn is_document_frame(kind: Option<&str>) -> bool {
    matches!(kind, Some("document-open" | "document-update" | "document-sync" | "document-close"))
}

/// Mirrors the editor's replica of a document into the helper. Answers the helper's own
/// reply: `ok` (`document-sync-result` for a sync), or `error` with its code (`UNAVAILABLE`
/// when busy or superseded, `TOO_LARGE`, `NOT_OPEN`).
#[tauri::command]
pub async fn local_agent_document(
    mut frame: Value,
    state: State<'_, LocalAiProcessState>,
    close_gate: State<'_, crate::local_close::CloseGate>,
) -> Result<Value, String> {
    let kind = frame["kind"].as_str();
    if !is_document_frame(kind) {
        return Err("LOCAL_AGENT_INVALID_REQUEST".into());
    }
    if kind == Some("document-close") {
        let fields = frame.as_object_mut().ok_or("LOCAL_AGENT_INVALID_REQUEST")?;
        fields.remove("preserveTurns");
        if close_gate.is_pending() {
            fields.insert("preserveTurns".into(), Value::Bool(true));
        }
    }
    state.request_raw(frame).await
}

/// The agent's writes into open documents, until `document-subscription-end` or `error`.
/// A newer subscription replaces this one.
#[tauri::command]
pub async fn local_agent_document_subscribe(channel: Channel<Value>, state: State<'_, LocalAiProcessState>) -> Result<(), String> {
    let request_id = state.request_id();
    state.stream(request_id, json!({"kind":"document-subscribe"}), channel).await
}

#[tauri::command]
pub async fn local_ai_browser_response(webview: tauri::Webview, request_token: String, result: Option<Value>, error: Option<String>, state: State<'_, LocalAiProcessState>) -> Result<(), String> {
    crate::browser::trusted_caller(&webview)?;
    if request_token.is_empty() || request_token.len() > 512 || result.is_some() == error.is_some() {
        return Err("LOCAL_AI_INVALID_BROWSER_RESPONSE".into());
    }
    expect_kind(&state, json!({"kind":"browser-response","requestToken":request_token,"result":result,"error":error}), "ok").await?;
    Ok(())
}

/// The editor's one answer to an `editor-request` the helper pushed on the document
/// subscription: exactly one of `result` and `error` (the helper validates their shape).
fn editor_response_payload(request_token: String, result: Value, error: Value) -> Result<Value, String> {
    if request_token.is_empty() || request_token.len() > 512 || result.is_null() == error.is_null() {
        return Err("LOCAL_AGENT_INVALID_EDITOR_RESPONSE".into());
    }
    Ok(json!({"kind":"editor-response","requestToken":request_token,"result":result,"error":error}))
}

#[tauri::command]
pub async fn local_agent_editor_response(webview: tauri::Webview, request_token: String, library_id: Option<String>, result: Value, error: Value, state: State<'_, LocalAiProcessState>) -> Result<(), String> {
    crate::browser::trusted_caller(&webview)?;
    let mut payload = editor_response_payload(request_token, result, error)?;
    state.editor_response_entered(payload["requestToken"].as_str().unwrap_or(""));
    if let Some(id) = library_id { payload["libraryId"] = json!(id); }
    expect_kind(&state, payload, "ok").await?;
    Ok(())
}

/// Failure/slow-only observations; never starts or waits for the helper/provider.
#[tauri::command]
pub fn local_agent_editor_diagnostic(webview: tauri::Webview, diagnostic: Value, state: State<'_, LocalAiProcessState>) -> Result<(), String> {
    crate::browser::trusted_caller(&webview)?;
    let diagnostic = editor_diagnostics::validated(diagnostic)?;
    state.editor_observation(&diagnostic);
    if diagnostic["phase"] != "webview-received" && diagnostic["phase"] != "work-stage" {
        eprintln!("{}", json!({"source":"crystal.editor-request-native","diagnostic":diagnostic}));
    }
    Ok(())
}

#[tauri::command]
pub async fn local_ai_cancel(fence: Value, state: State<'_, LocalAiProcessState>) -> Result<(), String> {
    expect_kind(&state, json!({"kind":"cancel","fence":fence}), "ok").await?;
    Ok(())
}

#[tauri::command]
pub async fn local_ai_acknowledge(fence: Value, sequence: u64, state: State<'_, LocalAiProcessState>) -> Result<(), String> {
    expect_kind(&state, json!({"kind":"acknowledge","fence":fence,"sequence":sequence}), "ok").await?;
    Ok(())
}

#[tauri::command]
pub async fn local_ai_status(fence: Value, state: State<'_, LocalAiProcessState>) -> Result<Value, String> {
    Ok(expect_kind(&state, json!({"kind":"status","fence":fence}), "assignment-status").await?["status"].clone())
}

#[tauri::command]
pub async fn local_ai_dispose(tools: State<'_, repository_tools::RepositoryTools>, files: State<'_, file_previews::FilePreviewState>, state: State<'_, LocalAiProcessState>) -> Result<(), String> {
    tools.shutdown();
    files.bind(None);
    state.shutdown_async().await
}

#[tauri::command]
pub async fn local_ai_connect_provider(provider: String, request: Value, state: State<'_, LocalAiProcessState>) -> Result<Value, String> {
    if provider != "codex" && provider != "claude" { return Err("LOCAL_AI_UNKNOWN_PROVIDER".into()); }
    Ok(expect_kind(&state, json!({"kind":"provider-connect","provider":provider,"request":request}), "provider-connection").await?["result"].clone())
}

/// Full startup may discover this machine's provider credentials.
pub fn start_auth_discovery(app: &tauri::AppHandle) {
    use tauri::Manager;
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        if !crate::startup::is_active(&app) {
            return;
        }
        let _ = app
            .state::<LocalAiProcessState>()
            .request(json!({"kind":"provider-auth-startup"}))
            .await;
        if !crate::startup::is_active(&app) {
            let _ = app.state::<LocalAiProcessState>().shutdown_async().await;
        }
    });
}

/// Creates ordinary filesystem projects through the local helper, never the API.
#[tauri::command]
pub async fn local_project_create(name: Option<String>, directory: Option<String>, state: State<'_, LocalAiProcessState>) -> Result<Value, String> {
    if name.as_ref().is_some_and(|value| value.is_empty() || value.len() > 64 ||
        !value.as_bytes()[0].is_ascii_lowercase() && !value.as_bytes()[0].is_ascii_digit() ||
        !value.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')) ||
       directory.as_ref().is_some_and(|value| value.is_empty() || value.len() > 4096) {
        return Err("LOCAL_PROJECT_INVALID_DESTINATION".into());
    }
    let mut payload = json!({"kind":"local-project-create"});
    if let Some(name) = name { payload["name"] = Value::String(name); }
    if let Some(directory) = directory { payload["directory"] = Value::String(directory); }
    let result = state.request(payload).await?;
    if result["kind"] == "local-project-error" {
        let code = result["code"].as_str().unwrap_or("STORAGE_FAILED");
        return Err(format!("LOCAL_PROJECT_{code}"));
    }
    if result["kind"] != "local-project-created" { return Err("LOCAL_AI_INVALID_RESPONSE".into()); }
    Ok(result["project"].clone())
}

/// Local filesystem operations are dispatched only through the authenticated helper.
#[tauri::command]
pub async fn local_code_project(workspace_id: String, input: Value, operation_id: String, tools: State<'_, repository_tools::RepositoryTools>, state: State<'_, LocalAiProcessState>) -> Result<Value, String> {
    if workspace_id.is_empty() || workspace_id.len() > 512 || operation_id.is_empty() || operation_id.len() > 512 {
        return Err("invalid-arguments: invalid project invocation".into());
    }
    if input["action"] == "cancel_operation" {
        if let Some(id) = input["operationId"].as_str().filter(|id| !id.is_empty() && id.len() <= 512) { tools.cancel(&format!("clone:{workspace_id}:{id}")); }
    }
    let operation = if input["action"] == "clone_source" { Some(tools.control(format!("clone:{workspace_id}:{operation_id}"))?) } else { None };
    let mut payload = json!({"kind":"code-project", "workspaceId":workspace_id, "input":input, "operationId":operation_id});
    if payload["input"]["action"] == "clone_source" { payload["runtime"] = tools.runtime().await?; }
    if let Some(operation) = &operation { operation.check()?; }
    let result = state.request(payload).await?;
    if let Some(operation) = &operation { operation.check()?; }
    if result["kind"] == "code-project-error" {
        return Err(result["message"].as_str().unwrap_or("storage-failed: local project request failed").into());
    }
    if result["kind"] != "code-project-result" { return Err("LOCAL_AI_INVALID_RESPONSE".into()); }
    Ok(result["result"].clone())
}

/// Only the product can register picker grants. The helper owns account grants and workspace roots.
#[tauri::command]
pub async fn local_ai_file(files: State<'_, file_previews::FilePreviewState>, app: tauri::AppHandle, webview: tauri::Webview, request: Value, state: State<'_, LocalAiProcessState>) -> Result<Value, String> {
    use tauri_plugin_fs::FsExt;
    use tauri_plugin_opener::OpenerExt;
    crate::browser::trusted_caller(&webview)?;
    let action = request["action"].as_str().ok_or("LOCAL_AI_INVALID_FILE")?;
    let path = request["path"].as_str().ok_or("LOCAL_AI_INVALID_FILE")?;
    if action == "register" && !app.fs_scope().is_allowed(path) {
        return Err("LOCAL_AI_FILE_NOT_SELECTED".into());
    }
    let epoch = files.epoch().ok_or("LOCAL_AI_UNAUTHORIZED")?;
    let result = expect_kind(&state, json!({"kind":"local-file", "request":request}), "local-file-result").await?;
    let file = &result["file"];
    if file.is_null() { return Ok(Value::Null); }
    let validated = file["path"].as_str().ok_or("LOCAL_AI_INVALID_FILE")?;
    let media_type = file["mediaType"].as_str().ok_or("LOCAL_AI_INVALID_FILE")?;
    if media_type == "inode/directory" {
        if action == "open" { return Err("LOCAL_AI_DIRECTORY_CONTEXT_ONLY".into()); }
        return Ok(json!({ "file": file, "canOpenExternally": false }));
    }
    let token = files.grant(epoch, validated.into(), media_type.into()).ok_or("LOCAL_AI_FILE_SCOPE")?;
    let can_open_externally = file_opening::can_open(std::path::Path::new(validated));
    if action == "open" {
        if !can_open_externally { return Err("LOCAL_AI_FILE_NO_APPLICATION".into()); }
        app.opener().open_path(validated, None::<&str>).map_err(|_| "LOCAL_AI_FILE_OPEN")?;
    }
    Ok(json!({ "file": file, "token": token, "canOpenExternally": can_open_externally }))
}

/// Repository controls are local-only. Paths are resolved for every invocation,
/// never accepted from the webview or installed by restarting the helper.
#[tauri::command]
pub async fn local_repository_connection(request: Value, tools: State<'_, repository_tools::RepositoryTools>, state: State<'_, LocalAiProcessState>) -> Result<Value, String> {
    let action = request["action"].as_str().ok_or("REPOSITORY_UNAVAILABLE")?;
    let object = request.as_object().ok_or("REPOSITORY_UNAVAILABLE")?;
    let valid = if action == "status" { object.len() == 1 } else {
        matches!(action, "start" | "poll" | "cancel" | "repositories") && object.len() == 2 && request["operationId"].as_str().is_some_and(|id| !id.is_empty() && id.len() <= 512)
    };
    if !valid { return Err("REPOSITORY_UNAVAILABLE".into()); }
    let operation_id = request["operationId"].as_str().map(str::to_owned);
    if action == "cancel" { if let Some(id) = &operation_id { tools.cancel(&format!("connection:{id}")); } }
    let operation = if matches!(action, "start" | "repositories") { Some(tools.control(format!("connection:{}", operation_id.as_deref().unwrap_or_default()))?) } else { None };
    let runtime = if action == "cancel" { json!({"git":null,"github":null}) } else { tools.connection_runtime().await? };
    if let Some(operation) = &operation { operation.check()?; }
    let result = state.request(json!({"kind":"repository-connection", "request":request, "runtime":runtime})).await.map_err(|_| "REPOSITORY_UNAVAILABLE")?;
    if let Some(operation) = &operation { operation.check()?; }
    if result["kind"] == "repository-connection-error" {
        return Err(result["code"].as_str().filter(|code| repository_error(code)).unwrap_or("REPOSITORY_UNAVAILABLE").into());
    }
    if result["kind"] != "repository-connection-result" { return Err("REPOSITORY_UNAVAILABLE".into()); }
    Ok(result["result"].clone())
}
fn repository_error(code: &str) -> bool {
    matches!(code, "REPOSITORY_UNAVAILABLE" | "REPOSITORY_AUTH_REQUIRED" | "REPOSITORY_AUTH_FAILED" | "REPOSITORY_AUTH_TIMEOUT" | "REPOSITORY_ACCESS_DENIED" | "REPOSITORY_CANCELLED" | "REPOSITORY_ACCOUNT_CHANGED" | "REPOSITORY_RATE_LIMITED" | "REPOSITORY_INVALID_SOURCE" | "REPOSITORY_PROVIDER_UNAVAILABLE" | "REPOSITORY_CLONE_FAILED" | "REPOSITORY_TOOL_FAILED")
}

#[cfg(test)]
mod tests {
    #[test]
    fn document_commands_carry_only_replica_frames() {
        for kind in ["document-open", "document-update", "document-sync", "document-close"] {
            assert!(super::is_document_frame(Some(kind)), "{kind}");
        }
        for kind in ["document-subscribe", "agent-rpc", "bind-principal"] {
            assert!(!super::is_document_frame(Some(kind)), "{kind}");
        }
        assert!(!super::is_document_frame(None));
    }

    #[test]
    fn editor_response_carries_exactly_one_answer() {
        use serde_json::{json, Value};
        let result = json!({"op":"geometry","boxes":[],"textExtents":[],"substitutedFontIds":[],"diagnostics":[]});
        let error = json!({"code":"failed","detail":"boom"});
        assert_eq!(
            super::editor_response_payload("t-1".into(), result.clone(), Value::Null).unwrap(),
            json!({"kind":"editor-response","requestToken":"t-1","result":result,"error":null}),
        );
        assert_eq!(
            super::editor_response_payload("t-1".into(), Value::Null, error.clone()).unwrap(),
            json!({"kind":"editor-response","requestToken":"t-1","result":null,"error":error}),
        );
        for (token, result, error) in [
            ("t", Value::Null, Value::Null),
            ("t", result.clone(), error.clone()),
            ("", result.clone(), Value::Null),
        ] {
            assert!(super::editor_response_payload(token.into(), result, error).is_err());
        }
        assert!(super::editor_response_payload("x".repeat(513), result, Value::Null).is_err());
    }

    #[test]
    fn a_rendered_look_fits_one_helper_frame() {
        use serde_json::{json, Value};
        // A 24 MiB PNG (the contract's cap) is ~32 MiB of base64, well under the frame cap.
        let png = "A".repeat(32 * 1024 * 1024);
        let payload = super::editor_response_payload(
            "t".into(),
            json!({"op":"render","ok":true,"pngBase64":png}),
            Value::Null,
        ).unwrap();
        let frame = json!({"version":1,"requestId":"r","sequence":0,"payload":payload});
        super::protocol::validate_frame(&frame).unwrap();
        assert!(serde_json::to_vec(&frame).unwrap().len() < super::protocol::MAX_FRAME_BYTES);
    }
}
