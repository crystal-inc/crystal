#[cfg(not(target_os = "macos"))]
mod bundled;
mod provider;
#[cfg(not(target_os = "macos"))]
pub(crate) use bundled::{node_runtime, provider_tools};
pub mod acp_agents;
#[cfg(target_os = "macos")]
pub mod downloads;
mod editor_diagnostics;
mod file_opening;
pub mod file_previews;
#[cfg(target_os = "macos")]
pub mod node_runtime;
mod process;
mod protocol;
#[cfg(target_os = "macos")]
pub mod provider_tools;
#[cfg(target_os = "macos")]
pub mod setup;
mod target;
#[cfg(target_os = "macos")]
mod video_poster;

pub use process::LocalAiProcessState;

use serde_json::{json, Value};
use tauri::{ipc::Channel, State};

/// Only builds carrying the private executor offer on-device AI. Windows and Linux
/// can still run the public MCP relay independently.
pub struct LocalAiBundle(pub bool);

impl LocalAiBundle {
    pub fn of(root: &std::path::Path) -> Self {
        Self(crate::node_helper::Bundle::Agent.compatible(root))
    }
}

#[tauri::command]
pub fn local_ai_bundled(bundle: State<'_, LocalAiBundle>) -> bool {
    bundle.0
}

async fn expect_kind(
    state: &LocalAiProcessState,
    payload: Value,
    expected: &str,
) -> Result<Value, String> {
    let result = state.request(payload).await?;
    if result["kind"] != expected {
        return Err("LOCAL_AI_INVALID_RESPONSE".into());
    }
    Ok(result)
}

#[tauri::command]
pub async fn local_ai_bind_principal(
    files: State<'_, file_previews::FilePreviewState>,
    principal_id: Option<String>,
    state: State<'_, LocalAiProcessState>,
) -> Result<(), String> {
    if let Some(id) = &principal_id {
        if id.is_empty() || id.len() > 512 {
            return Err("LOCAL_AI_INVALID_PRINCIPAL".into());
        }
    }
    let (_binding, changing) = state.begin_binding(principal_id.as_deref()).await;
    if changing {
        files.bind(None);
    }
    if let Err(error) = expect_kind(
        &state,
        json!({"kind":"bind-principal","principalId":principal_id}),
        "ok",
    )
    .await
    {
        files.bind(None);
        state.note_principal(None);
        // An unacknowledged bind leaves the helper's account ambiguous.
        state.shutdown_async().await?;
        return Err(error);
    }
    files.bind(principal_id.as_deref());
    state.note_principal(principal_id);
    Ok(())
}

#[tauri::command]
pub async fn local_ai_device_id(state: State<'_, LocalAiProcessState>) -> Result<String, String> {
    let result = expect_kind(&state, json!({"kind":"device-identity"}), "identity").await?;
    result["deviceId"]
        .as_str()
        .map(str::to_owned)
        .ok_or("LOCAL_AI_INVALID_IDENTITY".into())
}

#[tauri::command]
pub async fn local_ai_public_key(state: State<'_, LocalAiProcessState>) -> Result<String, String> {
    let result = expect_kind(&state, json!({"kind":"device-identity"}), "identity").await?;
    result["publicKey"]
        .as_str()
        .map(str::to_owned)
        .ok_or("LOCAL_AI_INVALID_IDENTITY".into())
}

#[tauri::command]
pub async fn local_ai_sign_challenge(
    bytes: String,
    state: State<'_, LocalAiProcessState>,
) -> Result<String, String> {
    if bytes.is_empty() || bytes.len() > 8192 {
        return Err("LOCAL_AI_INVALID_CHALLENGE".into());
    }
    let result = expect_kind(
        &state,
        json!({"kind":"sign-challenge","bytes":bytes}),
        "signature",
    )
    .await?;
    result["signature"]
        .as_str()
        .map(str::to_owned)
        .ok_or("LOCAL_AI_INVALID_SIGNATURE".into())
}

#[tauri::command]
pub async fn local_ai_discover(
    provider: Option<provider_tools::Provider>,
    state: State<'_, LocalAiProcessState>,
) -> Result<Value, String> {
    let mut payload = json!({"kind":"discover"});
    if let Some(provider) = provider {
        payload["provider"] =
            serde_json::to_value(provider).map_err(|_| "LOCAL_AI_UNKNOWN_PROVIDER")?;
    }
    Ok(expect_kind(&state, payload, "discovered").await?["discovery"].clone())
}

#[tauri::command]
pub async fn local_ai_agent_catalog(
    state: State<'_, LocalAiProcessState>,
) -> Result<Value, String> {
    agent_catalog(&state).await
}

async fn agent_catalog(state: &LocalAiProcessState) -> Result<Value, String> {
    Ok(expect_kind(
        state,
        json!({"kind":"agent-catalog"}),
        "agent-catalog-result",
    )
    .await?["catalog"]
        .clone())
}

fn validate_user_mcp_server_id(server_id: &str) -> Result<(), String> {
    if server_id.is_empty()
        || server_id.len() > 64
        || !server_id
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
    {
        return Err("LOCAL_AI_INVALID_USER_MCP_SERVER".into());
    }
    Ok(())
}

fn user_mcp_status_requests(
    refresh: bool,
    refresh_id: Option<&str>,
    provider_details: bool,
) -> Result<Vec<Value>, String> {
    let mut request = json!({"kind": "user-mcp-server-status", "refresh": refresh});
    let mut requests = vec![request.clone()];
    if provider_details {
        request["providerDetails"] = json!(true);
        requests.push(request.clone());
    }
    if let Some(id) = refresh_id.filter(|_| refresh) {
        validate_user_mcp_server_id(id)?;
        request["refreshId"] = json!(id);
        requests.push(request);
    }
    requests.reverse();
    Ok(requests)
}

#[tauri::command]
pub async fn local_ai_user_mcp_servers(
    status: Option<bool>,
    refresh: Option<bool>,
    refresh_id: Option<String>,
    provider_details: Option<bool>,
    state: State<'_, LocalAiProcessState>,
) -> Result<Value, String> {
    if status.unwrap_or(false) {
        // Old helpers validate frames strictly. Only fall back on an explicit protocol rejection.
        for request in user_mcp_status_requests(
            refresh.unwrap_or(false),
            refresh_id.as_deref(),
            provider_details.unwrap_or(false),
        )? {
            let response = state.request_raw(request).await?;
            match response["kind"].as_str() {
                Some("user-mcp-server-status-result") => return Ok(response["list"].clone()),
                Some("error") if response["code"] == "INVALID_PROTOCOL" => (),
                Some("error") => return Err("LOCAL_AI_UNAVAILABLE".into()),
                _ => return Err("LOCAL_AI_INVALID_RESPONSE".into()),
            }
        }
    }
    Ok(expect_kind(
        &state,
        json!({"kind":"user-mcp-servers"}),
        "user-mcp-servers-result",
    )
    .await?["list"]
        .clone())
}

#[tauri::command]
pub async fn local_ai_user_mcp_preferences(
    change: Option<Value>,
    state: State<'_, LocalAiProcessState>,
) -> Result<Value, String> {
    let mut payload = json!({"kind":"user-mcp-preferences"});
    if let Some(change) = change {
        payload["change"] = change;
    }
    Ok(expect_kind(&state, payload, "user-mcp-preferences-result").await?["preferences"].clone())
}

#[tauri::command]
pub async fn local_ai_execute(
    assignment: Value,
    request_id: String,
    channel: Channel<Value>,
    state: State<'_, LocalAiProcessState>,
) -> Result<(), String> {
    state.execute(request_id, assignment, channel).await
}

/// One request to the on-device design agent's RPC contract. Every frame of the answer
/// (`agent-rpc-head`, chunks, then `agent-rpc-end` or `error`) goes to `channel`.
#[tauri::command]
pub async fn local_agent_rpc(
    request: Value,
    request_id: String,
    channel: Channel<Value>,
    state: State<'_, LocalAiProcessState>,
) -> Result<(), String> {
    if request["kind"] != "agent-rpc" {
        return Err("LOCAL_AGENT_INVALID_REQUEST".into());
    }
    state.agent_rpc(request_id, request, channel).await
}

#[tauri::command]
pub async fn local_agent_rpc_cancel(
    request_id: String,
    state: State<'_, LocalAiProcessState>,
) -> Result<(), String> {
    if request_id.is_empty() || request_id.len() > 512 {
        return Err("LOCAL_AI_INVALID_REQUEST_ID".into());
    }
    expect_kind(
        &state,
        json!({"kind":"agent-rpc-cancel","requestId":request_id}),
        "ok",
    )
    .await?;
    Ok(())
}

/// The frames the editor sends about its document replicas.
fn is_document_frame(kind: Option<&str>) -> bool {
    matches!(
        kind,
        Some("document-open" | "document-update" | "document-sync" | "document-close")
    )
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

/// Hands the helper a whole document: `[u32 LE head length][head JSON][records]`, answered
/// like `local_agent_document`. Raw, so its size never passes through JSON in the window.
#[tauri::command]
pub async fn local_agent_document_open(
    request: tauri::ipc::Request<'_>,
    state: State<'_, LocalAiProcessState>,
) -> Result<Value, String> {
    let tauri::ipc::InvokeBody::Raw(body) = request.body() else {
        return Err("LOCAL_AGENT_INVALID_REQUEST".into());
    };
    state.open_document(body).await
}

/// The agent's writes into open documents, until `document-subscription-end` or `error`.
/// A newer subscription replaces this one.
#[tauri::command]
pub async fn local_agent_document_subscribe(
    channel: Channel<Value>,
    state: State<'_, LocalAiProcessState>,
) -> Result<(), String> {
    let request_id = state.request_id();
    state
        .stream(request_id, json!({"kind":"document-subscribe"}), channel)
        .await
}

#[tauri::command]
pub async fn local_ai_browser_response(
    webview: tauri::Webview,
    request_token: String,
    result: Option<Value>,
    error: Option<String>,
    state: State<'_, LocalAiProcessState>,
) -> Result<(), String> {
    crate::browser::trusted_caller(&webview)?;
    if request_token.is_empty() || request_token.len() > 512 || result.is_some() == error.is_some()
    {
        return Err("LOCAL_AI_INVALID_BROWSER_RESPONSE".into());
    }
    expect_kind(&state, json!({"kind":"browser-response","requestToken":request_token,"result":result,"error":error}), "ok").await?;
    Ok(())
}

/// A dev WebView can still send the original named arguments after switching frontend branches.
fn named_editor_response(
    body: &Value,
) -> Result<(String, Option<String>, process::EditorAnswer, Vec<u8>), String> {
    const INVALID: &str = "LOCAL_AGENT_INVALID_EDITOR_RESPONSE";
    let token = body
        .get("requestToken")
        .and_then(Value::as_str)
        .ok_or(INVALID)?;
    let library_id = match body.get("libraryId") {
        None | Some(Value::Null) => None,
        Some(value) => Some(value.as_str().ok_or(INVALID)?.to_owned()),
    };
    let result = body.get("result").ok_or(INVALID)?;
    let error = body.get("error").ok_or(INVALID)?;
    let (answer, value) = match (result.is_null(), error.is_null()) {
        (false, true) => (process::EditorAnswer::Result, result),
        (true, false) => (process::EditorAnswer::Error, error),
        _ => return Err(INVALID.into()),
    };
    let bytes = serde_json::to_vec(value).map_err(|_| INVALID)?;
    Ok((token.to_owned(), library_id, answer, bytes))
}

/// The editor's one answer to an `editor-request`. Raw JSON preserves the
/// fast path for a whole-document result while the dev bridge accepts named args.
#[tauri::command]
pub async fn local_agent_editor_response(
    webview: tauri::Webview,
    request: tauri::ipc::Request<'_>,
    state: State<'_, LocalAiProcessState>,
) -> Result<(), String> {
    crate::browser::trusted_caller(&webview)?;
    let (token, library_id, answer, json) = match request.body() {
        tauri::ipc::InvokeBody::Json(body) => named_editor_response(body)?,
        tauri::ipc::InvokeBody::Raw(json) => {
            let header = |name: &str| {
                request
                    .headers()
                    .get(name)
                    .and_then(|value| value.to_str().ok())
            };
            let token = header("x-crystal-request-token")
                .ok_or("LOCAL_AGENT_INVALID_EDITOR_RESPONSE_TOKEN")?;
            let library_id = header("x-crystal-library-id").map(str::to_owned);
            let answer = match header("x-crystal-answer") {
                Some("result") => process::EditorAnswer::Result,
                Some("error") => process::EditorAnswer::Error,
                _ => return Err("LOCAL_AGENT_INVALID_EDITOR_RESPONSE_ANSWER".into()),
            };
            (token.to_owned(), library_id, answer, json.clone())
        }
    };
    state.editor_response_entered(&token);
    let result = state
        .editor_response(token, library_id, answer, json)
        .await?;
    if result["kind"] != "ok" {
        return Err("LOCAL_AI_INVALID_RESPONSE".into());
    }
    Ok(())
}

/// Failure/slow-only observations; never starts or waits for the helper/provider.
#[tauri::command]
pub fn local_agent_editor_diagnostic(
    webview: tauri::Webview,
    diagnostic: Value,
    state: State<'_, LocalAiProcessState>,
) -> Result<(), String> {
    crate::browser::trusted_caller(&webview)?;
    let diagnostic = editor_diagnostics::validated(diagnostic)?;
    state.editor_observation(&diagnostic);
    if diagnostic["phase"] != "webview-received" && diagnostic["phase"] != "work-stage" {
        eprintln!(
            "{}",
            json!({"source":"crystal.editor-request-native","diagnostic":diagnostic})
        );
    }
    Ok(())
}

#[tauri::command]
pub async fn local_ai_cancel(
    fence: Value,
    state: State<'_, LocalAiProcessState>,
) -> Result<(), String> {
    expect_kind(&state, json!({"kind":"cancel","fence":fence}), "ok").await?;
    Ok(())
}

#[tauri::command]
pub async fn local_ai_acknowledge(
    fence: Value,
    sequence: u64,
    state: State<'_, LocalAiProcessState>,
) -> Result<(), String> {
    expect_kind(
        &state,
        json!({"kind":"acknowledge","fence":fence,"sequence":sequence}),
        "ok",
    )
    .await?;
    Ok(())
}

#[tauri::command]
pub async fn local_ai_status(
    fence: Value,
    state: State<'_, LocalAiProcessState>,
) -> Result<Value, String> {
    Ok(expect_kind(
        &state,
        json!({"kind":"status","fence":fence}),
        "assignment-status",
    )
    .await?["status"]
        .clone())
}

#[tauri::command]
pub async fn local_ai_dispose(
    files: State<'_, file_previews::FilePreviewState>,
    state: State<'_, LocalAiProcessState>,
) -> Result<(), String> {
    files.bind(None);
    state.shutdown_async().await
}

#[tauri::command]
pub async fn local_ai_connect_provider(
    provider: String,
    request: Value,
    state: State<'_, LocalAiProcessState>,
) -> Result<Value, String> {
    if provider != "codex" && provider != "claude" {
        return Err("LOCAL_AI_UNKNOWN_PROVIDER".into());
    }
    Ok(expect_kind(
        &state,
        json!({"kind":"provider-connect","provider":provider,"request":request}),
        "provider-connection",
    )
    .await?["result"]
        .clone())
}

/// Reconnect of an ACP agent: the helper checks it again or runs one of its sign-in methods.
#[tauri::command]
pub async fn local_ai_connect_agent(
    agent_id: String,
    request: Value,
    state: State<'_, LocalAiProcessState>,
) -> Result<Value, String> {
    connect_agent(&state, &agent_id, request).await
}

async fn connect_agent(
    state: &LocalAiProcessState,
    agent_id: &str,
    request: Value,
) -> Result<Value, String> {
    let agent =
        acp_agents::plan::AgentId::new(agent_id).map_err(|_| acp_agents::NOT_FOUND.to_owned())?;
    Ok(expect_kind(
        state,
        json!({"kind":"agent-connect","agentId":agent.as_str(),"request":request}),
        "agent-connection",
    )
    .await?["result"]
        .clone())
}

#[tauri::command]
pub async fn local_ai_connect_user_mcp(
    server_id: String,
    request: Value,
    state: State<'_, LocalAiProcessState>,
) -> Result<Value, String> {
    validate_user_mcp_server_id(&server_id)?;
    Ok(expect_kind(
        &state,
        json!({"kind":"user-mcp-connect","serverId":server_id,"request":request}),
        "user-mcp-connection",
    )
    .await?["result"]
        .clone())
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
pub async fn local_project_create(
    name: Option<String>,
    directory: Option<String>,
    state: State<'_, LocalAiProcessState>,
) -> Result<Value, String> {
    if name.as_ref().is_some_and(|value| {
        value.is_empty()
            || value.len() > 64
            || !value.as_bytes()[0].is_ascii_lowercase() && !value.as_bytes()[0].is_ascii_digit()
            || !value
                .bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
    }) || directory
        .as_ref()
        .is_some_and(|value| value.is_empty() || value.len() > 4096)
    {
        return Err("LOCAL_PROJECT_INVALID_DESTINATION".into());
    }
    let mut payload = json!({"kind":"local-project-create"});
    if let Some(name) = name {
        payload["name"] = Value::String(name);
    }
    if let Some(directory) = directory {
        payload["directory"] = Value::String(directory);
    }
    let result = state.request(payload).await?;
    if result["kind"] == "local-project-error" {
        let code = result["code"].as_str().unwrap_or("STORAGE_FAILED");
        return Err(format!("LOCAL_PROJECT_{code}"));
    }
    if result["kind"] != "local-project-created" {
        return Err("LOCAL_AI_INVALID_RESPONSE".into());
    }
    Ok(result["project"].clone())
}

/// Local filesystem operations are dispatched only through the authenticated helper.
#[tauri::command]
pub async fn local_code_project(
    workspace_id: String,
    input: Value,
    operation_id: String,
    state: State<'_, LocalAiProcessState>,
) -> Result<Value, String> {
    if workspace_id.is_empty()
        || workspace_id.len() > 512
        || operation_id.is_empty()
        || operation_id.len() > 512
    {
        return Err("invalid-arguments: invalid project invocation".into());
    }
    let result = state.request(json!({"kind":"code-project", "workspaceId":workspace_id, "input":input, "operationId":operation_id})).await?;
    if result["kind"] == "code-project-error" {
        return Err(result["message"]
            .as_str()
            .unwrap_or("storage-failed: local project request failed")
            .into());
    }
    if result["kind"] != "code-project-result" {
        return Err("LOCAL_AI_INVALID_RESPONSE".into());
    }
    Ok(result["result"].clone())
}

/// Only the product can register picker grants. The helper owns account grants and workspace roots.
#[tauri::command]
pub async fn local_ai_file(
    files: State<'_, file_previews::FilePreviewState>,
    app: tauri::AppHandle,
    webview: tauri::Webview,
    request: Value,
    state: State<'_, LocalAiProcessState>,
) -> Result<Value, String> {
    use tauri_plugin_fs::FsExt;
    use tauri_plugin_opener::OpenerExt;
    crate::browser::trusted_caller(&webview)?;
    let action = request["action"].as_str().ok_or("LOCAL_AI_INVALID_FILE")?;
    let path = request["path"].as_str().ok_or("LOCAL_AI_INVALID_FILE")?;
    if action == "register" && !app.fs_scope().is_allowed(path) {
        return Err("LOCAL_AI_FILE_NOT_SELECTED".into());
    }
    let epoch = files.epoch().ok_or("LOCAL_AI_UNAUTHORIZED")?;
    let result = expect_kind(
        &state,
        json!({"kind":"local-file", "request":request}),
        "local-file-result",
    )
    .await?;
    let file = &result["file"];
    if file.is_null() {
        files.revoke(epoch, std::path::Path::new(path));
        return Ok(Value::Null);
    }
    let validated = file["path"].as_str().ok_or("LOCAL_AI_INVALID_FILE")?;
    let media_type = file["mediaType"].as_str().ok_or("LOCAL_AI_INVALID_FILE")?;
    if media_type == "inode/directory" {
        if action == "open" {
            return Err("LOCAL_AI_DIRECTORY_CONTEXT_ONLY".into());
        }
        return Ok(json!({ "file": file, "canOpenExternally": false }));
    }
    let token = files
        .grant(epoch, validated.into(), media_type.into())
        .ok_or("LOCAL_AI_FILE_SCOPE")?;
    let can_open_externally = file_opening::can_open(std::path::Path::new(validated));
    if action == "open" {
        if !can_open_externally {
            return Err("LOCAL_AI_FILE_NO_APPLICATION".into());
        }
        if files.epoch() != Some(epoch) {
            return Err("LOCAL_AI_FILE_SCOPE".into());
        }
        app.opener()
            .open_path(validated, None::<&str>)
            .map_err(|_| "LOCAL_AI_FILE_OPEN")?;
    }
    Ok(json!({ "file": file, "token": token, "canOpenExternally": can_open_externally }))
}

#[cfg(test)]
mod tests {
    #[test]
    fn user_mcp_refresh_negotiates_newest_first_and_never_targets_background_reads() {
        use super::user_mcp_status_requests;
        use serde_json::json;

        assert_eq!(
            user_mcp_status_requests(true, Some("abc"), true).unwrap(),
            vec![
                json!({"kind":"user-mcp-server-status","refresh":true,"providerDetails":true,"refreshId":"abc"}),
                json!({"kind":"user-mcp-server-status","refresh":true,"providerDetails":true}),
                json!({"kind":"user-mcp-server-status","refresh":true}),
            ]
        );
        assert_eq!(
            user_mcp_status_requests(false, Some("abc"), false).unwrap(),
            vec![json!({"kind":"user-mcp-server-status","refresh":false})]
        );
        assert!(user_mcp_status_requests(true, Some("not-an-id"), true).is_err());
    }

    #[test]
    fn document_commands_carry_only_replica_frames() {
        for kind in [
            "document-open",
            "document-update",
            "document-sync",
            "document-close",
        ] {
            assert!(super::is_document_frame(Some(kind)), "{kind}");
        }
        for kind in ["document-subscribe", "agent-rpc", "bind-principal"] {
            assert!(!super::is_document_frame(Some(kind)), "{kind}");
        }
        assert!(!super::is_document_frame(None));
    }

    #[test]
    fn a_document_is_opened_from_its_raw_records() {
        use super::process::document_open_frame;
        use serde_json::{json, Value};
        let body = |head: &str, records: &[u8]| {
            let mut body = (head.len() as u32).to_le_bytes().to_vec();
            body.extend_from_slice(head.as_bytes());
            body.extend_from_slice(records);
            body
        };
        let frame = |head: Value, records: &[u8]| {
            document_open_frame("r", &body(&head.to_string(), records)).map(|bytes| {
                assert!(!bytes.contains(&b'\n'));
                serde_json::from_slice::<Value>(&bytes).unwrap()
            })
        };
        let whole = frame(
            json!({"documentId":"d\"1","libraryId":"lib","unused":true,"records":[3,1,2]}),
            &[1, 2, 3, 4, 5, 6],
        )
        .unwrap();
        super::protocol::validate_frame(&whole).unwrap();
        assert_eq!(
            whole,
            json!({"version":1,"requestId":"r","sequence":0,"payload":{
                "kind":"document-open","documentId":"d\"1","libraryId":"lib","unused":true,
                "snapshot":"AQID","updates":["BA==","BQY="],
            }}),
        );
        // One record is the frame every released helper reads.
        assert_eq!(
            frame(json!({"documentId":"d","records":[1]}), &[1]).unwrap()["payload"],
            json!({"kind":"document-open","documentId":"d","snapshot":"AQ=="}),
        );
        for (head, records) in [
            (json!({"documentId":"d","records":[]}), &[][..]),
            (json!({"documentId":"d","records":[2]}), &[1][..]),
            (json!({"documentId":"d","records":[1]}), &[1, 2][..]),
            (
                json!({"documentId":"d","records":[usize::MAX, 2]}),
                &[1][..],
            ),
            (json!({"documentId":"","records":[1]}), &[1][..]),
            (json!({"documentId":"d","records":[1],"kind":"x"}), &[1][..]),
        ] {
            assert!(frame(head.clone(), records).is_err(), "{head}");
        }
        assert!(document_open_frame("r", &[1, 0]).is_err());
        assert!(document_open_frame("r", &[255, 0, 0, 0, b'{']).is_err());
    }

    #[test]
    fn editor_response_carries_exactly_one_answer() {
        use super::process::{editor_response_frame, EditorAnswer};
        use serde_json::{json, Value};
        let frame = |token: &str, library: Option<&str>, answer, text: &str| {
            editor_response_frame("r", token, library, answer, text.as_bytes())
                .map(|(_, bytes)| serde_json::from_slice::<Value>(&bytes).unwrap())
        };
        let result = json!({"op":"geometry","boxes":[],"textExtents":[],"substitutedFontIds":[],"diagnostics":[]});
        let error = json!({"code":"failed","detail":"boom"});
        let sent = frame("t-1", None, EditorAnswer::Result, &result.to_string()).unwrap();
        super::protocol::validate_frame(&sent).unwrap();
        assert_eq!(
            sent,
            json!({"version":1,"requestId":"r","sequence":0,"payload":{"kind":"editor-response","requestToken":"t-1","result":result,"error":null}}),
        );
        assert_eq!(
            frame("t-1", Some("lib"), EditorAnswer::Error, &error.to_string()).unwrap()["payload"],
            json!({"kind":"editor-response","requestToken":"t-1","libraryId":"lib","result":null,"error":error}),
        );
        for (token, text) in [
            ("t", "null"),
            ("t", ""),
            ("t", "{\"a\":1} {"),
            ("t", "{\"a\":"),
            ("", "{}"),
        ] {
            assert!(
                frame(token, None, EditorAnswer::Result, text).is_err(),
                "{token:?} {text:?}"
            );
        }
        assert!(frame(&"x".repeat(513), None, EditorAnswer::Result, "{}").is_err());
        // A raw line break between tokens would end the helper's frame early.
        assert!(frame("t", None, EditorAnswer::Result, "{\n\"a\":1}").is_err());
        assert!(frame("t", None, EditorAnswer::Result, "{\"a\":1}\r").is_err());
        assert!(frame("t", None, EditorAnswer::Result, "{\"a\":\"x\\ny\"}").is_ok());
        // The token and library id are escaped, never spliced.
        let quoted = frame("a\"b", Some("c\\d"), EditorAnswer::Result, "{}").unwrap();
        assert_eq!(quoted["payload"]["requestToken"], "a\"b");
        assert_eq!(quoted["payload"]["libraryId"], "c\\d");
    }

    #[test]
    fn named_editor_response_uses_the_same_helper_frame() {
        use super::{named_editor_response, process::editor_response_frame};
        use serde_json::{json, Value};

        let body = json!({
            "requestToken": "t-1", "libraryId": "lib-1", "result": null,
            "error": {"code": "failed", "detail": "line one\nline two"},
        });
        let (token, library, answer, bytes) = named_editor_response(&body).unwrap();
        let (_, sent) =
            editor_response_frame("r", &token, library.as_deref(), answer, &bytes).unwrap();
        let frame = serde_json::from_slice::<Value>(&sent).unwrap();
        assert_eq!(frame["payload"]["requestToken"], body["requestToken"]);
        assert_eq!(frame["payload"]["libraryId"], body["libraryId"]);
        assert_eq!(frame["payload"]["error"], body["error"]);
        assert!(frame["payload"]["result"].is_null());

        let mut double = body.clone();
        double["result"] = json!({"op": "geometry"});
        assert!(named_editor_response(&double).is_err());
        assert!(named_editor_response(&json!({"requestToken": "t-1"})).is_err());
    }

    #[test]
    fn a_rendered_look_fits_one_helper_frame() {
        use super::process::{editor_response_frame, EditorAnswer};
        use serde_json::json;
        // A 24 MiB PNG (the contract's cap) is ~32 MiB of base64, well under the frame cap.
        let png = "A".repeat(32 * 1024 * 1024);
        let text = json!({"op":"render","ok":true,"pngBase64":png}).to_string();
        let (_, frame) =
            editor_response_frame("r", "t", None, EditorAnswer::Result, text.as_bytes()).unwrap();
        assert!(frame.len() < super::protocol::MAX_FRAME_BYTES);
    }
}
