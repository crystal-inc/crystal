pub mod provider_tools;
mod process;
mod protocol;

pub use process::LocalAiProcessState;

use serde_json::{json, Value};
use tauri::{ipc::Channel, State};

async fn expect_kind(state: &LocalAiProcessState, payload: Value, expected: &str) -> Result<Value, String> {
    let result = state.request(payload).await?;
    if result["kind"] != expected { return Err("LOCAL_AI_INVALID_RESPONSE".into()); }
    Ok(result)
}

#[tauri::command]
pub async fn local_ai_bind_principal(principal_id: Option<String>, state: State<'_, LocalAiProcessState>) -> Result<(), String> {
    if let Some(id) = &principal_id {
        if id.is_empty() || id.len() > 512 { return Err("LOCAL_AI_INVALID_PRINCIPAL".into()); }
    }
    expect_kind(&state, json!({"kind":"bind-principal","principalId":principal_id}), "ok").await?;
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

#[tauri::command]
pub async fn local_ai_cancel(fence: Value, state: State<'_, LocalAiProcessState>) -> Result<(), String> {
    expect_kind(&state, json!({"kind":"cancel","fence":fence}), "ok").await?;
    Ok(())
}

#[tauri::command]
pub async fn local_ai_media_chunk(chunk: Value, state: State<'_, LocalAiProcessState>) -> Result<(), String> {
    expect_kind(&state, json!({"kind":"media-chunk","chunk":chunk}), "ok").await?;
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
pub fn local_ai_canvas_subscribe(channel: Channel<Value>, state: State<'_, LocalAiProcessState>) {
    state.subscribe_canvas(channel);
}

#[tauri::command]
pub fn local_ai_canvas_respond(request_id: String, result: Option<Value>, error: Option<String>, state: State<'_, LocalAiProcessState>) -> Result<(), String> {
    state.canvas_response(request_id, result, error)
}

#[tauri::command]
pub fn local_ai_dispose(state: State<'_, LocalAiProcessState>) {
    state.shutdown();
}

#[tauri::command]
pub async fn local_ai_connect_provider(provider: String, request: Value, state: State<'_, LocalAiProcessState>) -> Result<Value, String> {
    if provider != "codex" && provider != "claude" { return Err("LOCAL_AI_UNKNOWN_PROVIDER".into()); }
    Ok(expect_kind(&state, json!({"kind":"provider-connect","provider":provider,"request":request}), "provider-connection").await?["result"].clone())
}

/// Profile credential startup is independent of Crystal-account authorization.
pub fn start_auth_discovery(app: &tauri::AppHandle) {
    use tauri::Manager;
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let _ = app.state::<LocalAiProcessState>().request(json!({"kind":"provider-auth-startup"})).await;
    });
}
