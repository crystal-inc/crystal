use std::io::{BufRead, BufReader, Read, Write};
use std::os::unix::process::CommandExt;
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::{mpsc, Arc, Mutex};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::{Manager, State};

#[derive(Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct ClientConfiguration {
    client: String,
    status: String,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct McpConnection {
    pub origin: String,
    pub clients: Vec<ClientConfiguration>,
}

#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct HostBinding {
    relay_id: String,
    host_id: String,
    relay_origin: String,
}
#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct HostScope {
    user_id: String,
    session_id: String,
    library_id: String,
    document_id: String,
}
#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LocalHostClaims {
    binding: HostBinding,
    scope: HostScope,
    expires_at: u64,
}
#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
enum LocalKind {
    Local,
}
#[derive(Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct LocalHostAuthorization {
    kind: LocalKind,
    claims: LocalHostClaims,
    proof: String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ControlResult<T> {
    id: String,
    result: T,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ControlError {
    id: String,
    error: String,
}
#[derive(Deserialize)]
#[serde(untagged)]
enum ControlReply {
    Startup(McpConnection),
    Resolve(ControlResult<McpConnection>),
    Authorization(ControlResult<LocalHostAuthorization>),
    Error(ControlError),
}
fn resolve_reply(reply: ControlReply, id: &str) -> Result<McpConnection, &'static str> {
    match reply {
        ControlReply::Resolve(reply) if reply.id == id => {
            validate_connection(&reply.result)?;
            Ok(reply.result)
        }
        _ => Err("MCP_PROCESS_OUTPUT_INVALID"),
    }
}
fn authorization_reply(
    reply: ControlReply,
    id: &str,
) -> Result<LocalHostAuthorization, &'static str> {
    match reply {
        ControlReply::Authorization(reply) if reply.id == id => Ok(reply.result),
        ControlReply::Error(reply)
            if reply.id == id && reply.error == "MCP_LOCAL_AUTHORIZATION_FAILED" =>
        {
            Err("MCP_LOCAL_AUTHORIZATION_FAILED")
        }
        _ => Err("MCP_PROCESS_OUTPUT_INVALID"),
    }
}
fn exchange(running: &mut Running, input: serde_json::Value) -> Result<ControlReply, &'static str> {
    let stdin = running
        .child
        .stdin
        .as_mut()
        .ok_or("MCP_PROCESS_INPUT_MISSING")?;
    writeln!(stdin, "{input}").map_err(|_| "MCP_PROCESS_INPUT_FAILED")?;
    running
        .output
        .recv_timeout(Duration::from_secs(15))
        .map_err(|_| "MCP_PROCESS_REPLY_TIMEOUT")?
}

struct Running {
    child: Child,
    output: mpsc::Receiver<Result<ControlReply, &'static str>>,
}

fn validate_connection(connection: &McpConnection) -> Result<(), &'static str> {
    let url = url::Url::parse(&connection.origin).map_err(|_| "MCP_PROCESS_OUTPUT_INVALID")?;
    if url.scheme() != "http"
        || url.host_str() != Some("127.0.0.1")
        || url.port().is_none()
        || url.origin().ascii_serialization() != connection.origin
    {
        return Err("MCP_PROCESS_OUTPUT_INVALID");
    }
    Ok(())
}

// Registration follows the app identity, including dev builds on a hosted backend.
fn client_name(application_id: &str, binary_name: Option<&str>) -> Result<String, &'static str> {
    let canonical = crate::build_identity::CANONICAL_APP_BUNDLE_ID;
    if application_id == canonical {
        return Ok("crystal".into());
    }
    let suffix = application_id
        .strip_prefix(&format!("{canonical}.dev."))
        .filter(|suffix| {
            !suffix.is_empty()
                && suffix
                    .bytes()
                    .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'-')
        })
        .ok_or("MCP_APPLICATION_ID_INVALID")?;
    if suffix
        .strip_prefix('s')
        .is_some_and(|slot| !slot.is_empty() && slot.bytes().all(|byte| byte.is_ascii_digit()))
    {
        let port = binary_name
            .and_then(|name| name.strip_prefix("Crystal "))
            .and_then(|port| port.parse::<u16>().ok())
            .filter(|port| *port != 0)
            .ok_or("MCP_APPLICATION_NAME_INVALID")?;
        return Ok(format!("crystal-dev-{port}"));
    }
    Ok(format!("crystal-dev-{suffix}"))
}

pub struct LocalMcpState {
    root: PathBuf,
    data: PathBuf,
    application_id: String,
    binary_name: Option<String>,
    node: crate::local_ai::node_runtime::NodeRuntime,
    running: Arc<Mutex<Option<Running>>>,
}

impl LocalMcpState {
    pub fn new(
        root: PathBuf,
        data: PathBuf,
        application_id: String,
        binary_name: Option<String>,
        node: crate::local_ai::node_runtime::NodeRuntime,
    ) -> Self {
        Self {
            root,
            data,
            application_id,
            binary_name,
            node,
            running: Arc::new(Mutex::new(None)),
        }
    }

    async fn start(
        &self,
        api_origin: String,
        host_origin: String,
        web_origin: Option<String>,
    ) -> Result<McpConnection, String> {
        let client_name = client_name(&self.application_id, self.binary_name.as_deref())?;
        // A first start waits for the Node runtime the startup prefetch is installing.
        let node = self.node.ready().await?;
        let root = self.root.clone();
        let data = self.data.clone();
        let running = self.running.clone();
        tauri::async_runtime::spawn_blocking(move || {
            let mut state = running.lock().unwrap_or_else(|error| error.into_inner());
            if let Some(existing) = state.as_mut() {
                if existing
                    .child
                    .try_wait()
                    .map_err(|_| "MCP_PROCESS_STATUS_FAILED")?
                    .is_none()
                {
                    let refreshed = (|| -> Result<McpConnection, &'static str> {
                        let id = uuid::Uuid::new_v4().to_string();
                        let reply = exchange(existing, serde_json::json!({"id": id, "action": "resolve"}))?;
                        let connection = resolve_reply(reply, &id)?;
                        Ok(connection)
                    })();
                    if let Ok(connection) = refreshed {
                        return Ok(connection);
                    }
                }
                if let Some(previous) = state.take() {
                    crate::local_ai::stop_child(previous.child);
                }
            }
            crate::local_ai::verify_manifest(&root)?;
            if !root.join("mcp.mjs").is_file() {
                return Err("MCP_ARTIFACT_MISSING".into());
            }
            let home = std::env::var_os("HOME").ok_or("MCP_HOME_MISSING")?;
            let mut command = Command::new(&node);
            command
                .arg(root.join("mcp.mjs"))
                .arg("--native")
                .env_clear()
                .env("HOME", home)
                .env("LANG", "en_US.UTF-8")
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .stderr(Stdio::inherit())
                .process_group(0);
            for name in ["CODEX_HOME", "CLAUDE_CONFIG_DIR"] {
                if let Some(value) = std::env::var_os(name) {
                    command.env(name, value);
                }
            }
            let mut child = command.spawn().map_err(|_| "MCP_PROCESS_START_FAILED")?;
            let result = (|| -> Result<_, &'static str> {
                let input = serde_json::json!({
                    "apiOrigin": api_origin, "hostOrigin": host_origin,
                    "dataDirectory": data,
                    "clientName": client_name,
                    "webOrigin": web_origin,
                    "applicationPath": std::env::current_exe().ok().and_then(|path| {
                        path.ancestors().find(|ancestor| ancestor.extension().is_some_and(|extension| extension == "app"))
                            .map(|path| path.to_path_buf())
                    }),
                });
                #[cfg(feature = "e2e-runtime")]
                let input = {
                    let mut isolated = input;
                    isolated["configureClients"] = serde_json::json!(false);
                    isolated["port"] = serde_json::json!(0);
                    isolated
                };
                let stdin = child.stdin.as_mut().ok_or("MCP_PROCESS_INPUT_MISSING")?;
                writeln!(stdin, "{input}").map_err(|_| "MCP_PROCESS_INPUT_FAILED")?;
                let stdout = child.stdout.take().ok_or("MCP_PROCESS_OUTPUT_MISSING")?;
                let (send, receive) = mpsc::channel();
                std::thread::spawn(move || {
                    let mut output = BufReader::new(stdout);
                    loop {
                        let mut line = String::new();
                        let read = (&mut output).take(64 * 1024).read_line(&mut line);
                        if matches!(read, Ok(0)) { break; }
                        let result = read
                            .map_err(|_| "MCP_PROCESS_OUTPUT_FAILED")
                            .and_then(|_| serde_json::from_str::<ControlReply>(&line)
                                .map_err(|_| "MCP_PROCESS_OUTPUT_INVALID"));
                        if send.send(result).is_err() { break; }
                    }
                });
                let reply = receive
                    .recv_timeout(Duration::from_secs(15))
                    .map_err(|_| "MCP_PROCESS_START_TIMEOUT")??;
                let ControlReply::Startup(connection) = reply else {
                    return Err("MCP_PROCESS_OUTPUT_INVALID");
                };
                validate_connection(&connection)?;
                Ok((connection, receive))
            })();
            match result {
                Ok((connection, output)) => {
                    *state = Some(Running {
                        child,
                        output,
                    });
                    Ok(connection)
                }
                Err(error) => {
                    crate::local_ai::stop_child(child);
                    Err(error.to_owned())
                }
            }
        })
        .await
        .map_err(|_| "MCP_PROCESS_START_FAILED")?
    }

    async fn authorize_host(
        &self,
        binding: HostBinding,
        scope: HostScope,
        expires_at: u64,
    ) -> Result<LocalHostAuthorization, String> {
        let running = self.running.clone();
        tauri::async_runtime::spawn_blocking(move || {
            let mut state = running.lock().unwrap_or_else(|error| error.into_inner());
            let result = (|| -> Result<LocalHostAuthorization, &'static str> {
                let existing = state.as_mut().ok_or("MCP_PROCESS_NOT_RUNNING")?;
                let id = uuid::Uuid::new_v4().to_string();
                let reply = exchange(existing, serde_json::json!({
                    "id": id, "action": "authorize-local-host", "binding": binding,
                    "scope": scope, "expiresAt": expires_at,
                }))?;
                let authorization = authorization_reply(reply, &id)?;
                if authorization.claims.binding != binding || authorization.claims.scope != scope || authorization.claims.expires_at != expires_at || authorization.proof.len() != 43 || !authorization.proof.bytes().all(|byte| byte.is_ascii_alphanumeric() || byte == b'_' || byte == b'-') {
                    return Err("MCP_PROCESS_OUTPUT_INVALID");
                }
                Ok(authorization)
            })();
            // A timed out/malformed exchange poisons this byte stream. Stop it
            // before another command can accidentally consume its late reply.
            if matches!(result, Err(error) if error != "MCP_LOCAL_AUTHORIZATION_FAILED" && error != "MCP_PROCESS_NOT_RUNNING") {
                if let Some(previous) = state.take() { crate::local_ai::stop_child(previous.child); }
            }
            result.map_err(str::to_owned)
        }).await.map_err(|_| "MCP_PROCESS_REPLY_FAILED")?
    }

    pub fn shutdown(&self) {
        shutdown_running(&self.running);
    }

    /// A live owner may wait for an in-flight control exchange and process exit.
    /// Keep both blocking waits off the async command executor.
    pub async fn shutdown_async(&self) -> Result<(), String> {
        let running = self.running.clone();
        tauri::async_runtime::spawn_blocking(move || shutdown_running(&running))
            .await.map_err(|_| "MCP_PROCESS_STOP_FAILED".to_owned())
    }
}

fn shutdown_running(running: &Mutex<Option<Running>>) {
    // Retain ownership through termination so a replacement cannot overlap it.
    let mut state = running.lock().unwrap_or_else(|error| error.into_inner());
    if let Some(previous) = state.take() {
        crate::local_ai::stop_child(previous.child);
    }
}

impl Drop for LocalMcpState {
    fn drop(&mut self) {
        self.shutdown();
    }
}

#[tauri::command]
pub async fn local_mcp_start(
    app: tauri::AppHandle,
    api_origin: String,
    host_origin: String,
    web_origin: Option<String>,
    state: State<'_, LocalMcpState>,
) -> Result<McpConnection, String> {
    crate::startup::activate(&app);
    state.start(api_origin, host_origin, web_origin).await
}

#[tauri::command]
pub async fn local_mcp_authorize_host(
    binding: HostBinding,
    scope: HostScope,
    expires_at: u64,
    state: State<'_, LocalMcpState>,
) -> Result<LocalHostAuthorization, String> {
    state.authorize_host(binding, scope, expires_at).await
}

#[tauri::command]
pub async fn local_mcp_stop(app: tauri::AppHandle) -> Result<(), String> {
    crate::startup::deactivate(&app).await
}

#[cfg(test)]
mod tests {
    use super::client_name;

    #[test]
    fn live_shutdown_keeps_the_async_caller_schedulable_while_control_is_busy() {
        use std::sync::mpsc;
        use std::time::Duration;
        let directory = tempfile::tempdir().unwrap();
        let state = super::LocalMcpState::new(
            directory.path().join("runtime"), directory.path().join("data"),
            crate::build_identity::CANONICAL_APP_BUNDLE_ID.into(), None,
            crate::local_ai::node_runtime::NodeRuntime::installed_at(directory.path().join("node")),
        );
        let running = state.running.clone();
        let (locked, ready) = mpsc::channel();
        let (release, wait) = mpsc::channel();
        let control = std::thread::spawn(move || {
            let _owner = running.lock().unwrap();
            locked.send(()).unwrap();
            // This models the running lock held by a control-pipe exchange.
            wait.recv_timeout(Duration::from_secs(2)).is_ok()
        });
        ready.recv_timeout(Duration::from_secs(5)).unwrap();
        let runtime = tokio::runtime::Builder::new_current_thread().enable_time().build().unwrap();
        let (stopped, caller_released_control) = runtime.block_on(async {
            futures_util::future::join(state.shutdown_async(), async {
                tokio::time::sleep(Duration::from_millis(10)).await;
                release.send(()).is_ok()
            }).await
        });
        stopped.unwrap();
        assert!(control.join().unwrap(), "control timed out before the async caller could release it");
        assert!(caller_released_control, "MCP shutdown blocked its async caller on the control owner");
    }

    #[test]
    fn registration_follows_each_app_identity() {
        let canonical = crate::build_identity::CANONICAL_APP_BUNDLE_ID;
        assert_eq!(client_name(canonical, None), Ok("crystal".into()));
        for (suffix, label, expected) in [
            ("s0", Some("Crystal 3011"), "crystal-dev-3011"),
            ("s1", Some("Crystal 3111"), "crystal-dev-3111"),
            ("s12", Some("Crystal 4211"), "crystal-dev-4211"),
            ("wabc123", None, "crystal-dev-wabc123"),
        ] {
            assert_eq!(
                client_name(&format!("{canonical}.dev.{suffix}"), label),
                Ok(expected.into())
            );
        }
        for (identifier, label) in [
            (format!("{canonical}.dev."), None),
            (format!("{canonical}.dev.s0.other"), None),
            (format!("{canonical}.dev.s0"), Some("Crystal")),
            (format!("{canonical}.dev.s0"), Some("Crystal 0")),
            ("other.app".into(), None),
        ] {
            assert!(client_name(&identifier, label).is_err());
        }
    }
    #[test]
    fn control_replies_require_matching_ids_and_result_kinds() {
        let connection: super::ControlReply = serde_json::from_value(serde_json::json!({"id":"request", "result":{"origin":"http://127.0.0.1:23589", "clients":[]}})).unwrap();
        assert!(super::resolve_reply(connection, "different").is_err());
        let wrong_kind: super::ControlReply = serde_json::from_value(serde_json::json!({"id":"request", "result":{"origin":"http://127.0.0.1:23589", "clients":[]}})).unwrap();
        assert!(super::authorization_reply(wrong_kind, "request").is_err());
        let proof = serde_json::json!({"kind":"local", "claims": {"binding":{"relayId":"relay", "hostId":"host", "relayOrigin":"http://127.0.0.1:23589"}, "scope":{"userId":"user", "sessionId":"session", "libraryId":"library", "documentId":"document"}, "expiresAt": 123}, "proof":"a".repeat(43)});
        let wrong_id: super::ControlReply =
            serde_json::from_value(serde_json::json!({"id":"other", "result":proof})).unwrap();
        assert!(super::authorization_reply(wrong_id, "request").is_err());
        let wrong_kind: super::ControlReply =
            serde_json::from_value(serde_json::json!({"id":"request", "result":proof})).unwrap();
        assert!(super::resolve_reply(wrong_kind, "request").is_err());
        let mut leaked = proof;
        leaked["credential"] = serde_json::json!("secret");
        assert!(serde_json::from_value::<super::ControlReply>(
            serde_json::json!({"id":"request", "result":leaked})
        )
        .is_err());
        let raw: super::ControlReply = serde_json::from_value(
            serde_json::json!({"origin":"http://127.0.0.1:23589", "clients":[]}),
        )
        .unwrap();
        assert!(super::resolve_reply(raw, "request").is_err());
        assert!(serde_json::from_value::<super::ControlReply>(serde_json::json!({"id":"request", "result":{"origin":"http://127.0.0.1:23589", "clients":[], "credential":"secret"}})).is_err());
    }
}
