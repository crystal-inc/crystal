use crate::node_helper as launch;
use std::io::{BufRead, BufReader, Read, Write};
use std::path::PathBuf;
use std::process::{Child, Stdio};
use std::sync::{mpsc, Arc, Mutex};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::State;

#[derive(Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct ClientConfiguration {
    client: String,
    status: String,
}

/// The most clients one choice may name. Which clients exist is the relay's catalogue
/// (`@repo/api-contracts/mcp-host/client-setup`); it writes only to clients it knows, so the
/// shell checks a choice's shape and does not keep a copy of that list.
const MAX_SETUP_CLIENTS: usize = 128;

/// A client id as the catalogue spells them: lowercase words joined by hyphens.
fn setup_client_id(client: &str) -> bool {
    (1..=32).contains(&client.len())
        && client.split('-').all(|word| {
            !word.is_empty()
                && word
                    .bytes()
                    .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit())
        })
}

/// What the user chose for this device's MCP setup. Any choice ends the setup here.
#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
#[serde(tag = "mode", rename_all = "lowercase", deny_unknown_fields)]
pub enum SetupChoice {
    Automatic { clients: Vec<String> },
    // Struct variants, so `deny_unknown_fields` holds for them too.
    Manual {},
    Later {},
}

impl SetupChoice {
    fn validate(self) -> Result<Self, &'static str> {
        if let SetupChoice::Automatic { clients } = &self {
            let mut seen = std::collections::HashSet::new();
            if clients.len() > MAX_SETUP_CLIENTS
                || !clients
                    .iter()
                    .all(|client| setup_client_id(client) && seen.insert(client.as_str()))
            {
                return Err("MCP_SETUP_CHOICE_INVALID");
            }
        }
        Ok(self)
    }
}

#[derive(Serialize)]
pub struct SetupState {
    offered: bool,
    choice: Option<SetupChoice>,
}

/// The choice lives beside the relay's own data, so it belongs to this app identity on this Mac:
/// every Crystal account here shares it, and each dev slot has its own.
const SETUP_FILE: &str = "client-setup.json";

fn read_choice(data: &std::path::Path) -> Option<SetupChoice> {
    let bytes = std::fs::read(data.join(SETUP_FILE)).ok()?;
    // An unreadable record asks again rather than guessing what was chosen.
    serde_json::from_slice::<SetupChoice>(&bytes)
        .ok()
        .and_then(|choice| choice.validate().ok())
}

fn write_choice(data: &std::path::Path, choice: &SetupChoice) -> Result<(), &'static str> {
    const ERROR: &str = "MCP_SETUP_WRITE_FAILED";
    crate::managed_downloads::disk::private_directory(data).map_err(|_| ERROR)?;
    let options = atomic_write_file::AtomicWriteFile::options();
    #[cfg(unix)]
    let options = {
        use std::os::unix::fs::OpenOptionsExt;
        let mut options = options;
        options.mode(0o600);
        options
    };
    let mut file = options.open(data.join(SETUP_FILE)).map_err(|_| ERROR)?;
    serde_json::to_writer(&mut file, choice).map_err(|_| ERROR)?;
    file.commit().map_err(|_| ERROR)
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct ServerEntry {
    name: String,
    url: String,
    command: String,
    args: Vec<String>,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct ClientStatus {
    client: String,
    installed: bool,
    status: String,
    via: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    manual: Option<ManualConfiguration>,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct ManualConfiguration {
    path: String,
    text: String,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct ClientInspection {
    entry: ServerEntry,
    clients: Vec<ClientStatus>,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct ObservedClient {
    name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    title: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    description: Option<String>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ObservedClients {
    observed_clients: Vec<ObservedClient>,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct ClientConfigurationResult {
    clients: Vec<ClientConfiguration>,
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
    /// A host is admitted for the account's library; which file is open is not part of it.
    library_id: String,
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
    Inspection(ControlResult<ClientInspection>),
    ObservedClients(ControlResult<ObservedClients>),
    Configuration(ControlResult<ClientConfigurationResult>),
    Error(ControlError),
}
fn inspection_reply(reply: ControlReply, id: &str) -> Result<ClientInspection, &'static str> {
    match reply {
        ControlReply::Inspection(reply) if reply.id == id => Ok(reply.result),
        ControlReply::Error(reply)
            if reply.id == id && reply.error == "MCP_CLIENT_SETUP_FAILED" =>
        {
            Err("MCP_CLIENT_SETUP_FAILED")
        }
        _ => Err("MCP_PROCESS_OUTPUT_INVALID"),
    }
}
fn configuration_reply(
    reply: ControlReply,
    id: &str,
) -> Result<ClientConfigurationResult, &'static str> {
    match reply {
        ControlReply::Configuration(reply) if reply.id == id => Ok(reply.result),
        ControlReply::Error(reply)
            if reply.id == id && reply.error == "MCP_CLIENT_SETUP_FAILED" =>
        {
            Err("MCP_CLIENT_SETUP_FAILED")
        }
        _ => Err("MCP_PROCESS_OUTPUT_INVALID"),
    }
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
    #[cfg(windows)]
    _job: std::os::windows::io::OwnedHandle,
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

/// The relay port an installation starts from, so agent apps can keep one address for it:
/// production `23589`, dev slot `n` `23590 + n`, Preview `23690`.
fn relay_default_port(application_id: &str) -> Option<u16> {
    let canonical = crate::build_identity::CANONICAL_APP_BUNDLE_ID;
    if application_id == crate::build_identity::PREVIEW_BUNDLE_ID {
        return Some(23690);
    }
    if application_id == canonical {
        return Some(23589);
    }
    application_id
        .strip_prefix(&format!("{canonical}.dev.s"))
        .filter(|slot| !slot.is_empty() && slot.bytes().all(|byte| byte.is_ascii_digit()))
        .and_then(|slot| slot.parse::<u16>().ok())
        .filter(|slot| *slot < 100)
        .map(|slot| 23590 + slot)
}

// Registration follows the app identity, including dev builds on a hosted backend.
fn client_name(application_id: &str, binary_name: Option<&str>) -> Result<String, &'static str> {
    let canonical = crate::build_identity::CANONICAL_APP_BUNDLE_ID;
    if application_id == crate::build_identity::PREVIEW_BUNDLE_ID {
        return Ok("crystal-preview".into());
    }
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

/// LaunchServices needs the bundle. Other desktops start the exact installed executable.
fn application_path() -> Option<PathBuf> {
    #[cfg(target_os = "linux")]
    if let Some(image) = std::env::var_os("APPIMAGE")
        .map(PathBuf::from)
        .filter(|path| path.is_absolute() && path.is_file())
    {
        return Some(image);
    }
    let path = std::env::current_exe().ok()?;
    #[cfg(target_os = "macos")]
    return path
        .ancestors()
        .find(|ancestor| {
            ancestor
                .extension()
                .is_some_and(|extension| extension == "app")
        })
        .map(PathBuf::from);
    #[cfg(not(target_os = "macos"))]
    Some(path)
}

#[cfg(not(target_os = "macos"))]
#[tauri::command]
pub fn local_mcp_bundled(state: State<'_, LocalMcpState>) -> bool {
    launch::Bundle::Relay.compatible(&state.root)
}

pub struct LocalMcpState {
    root: PathBuf,
    data: PathBuf,
    application_id: String,
    binary_name: Option<String>,
    #[cfg(target_os = "macos")]
    node: crate::local_ai::node_runtime::NodeRuntime,
    running: Arc<Mutex<Option<Running>>>,
}

impl LocalMcpState {
    pub fn new(
        root: PathBuf,
        data: PathBuf,
        application_id: String,
        binary_name: Option<String>,
        #[cfg(target_os = "macos")] node: crate::local_ai::node_runtime::NodeRuntime,
    ) -> Self {
        Self {
            root,
            data,
            application_id,
            binary_name,
            #[cfg(target_os = "macos")]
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
        let client_name = client_name(
            &self.application_id,
            option_env!("CRYSTAL_MCP_DEV_BINARY_NAME").or(self.binary_name.as_deref()),
        )?;
        let default_port = relay_default_port(&self.application_id);
        // A first start waits for the Node runtime the startup prefetch is installing.
        #[cfg(target_os = "macos")]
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
                        let reply =
                            exchange(existing, serde_json::json!({"id": id, "action": "resolve"}))?;
                        let connection = resolve_reply(reply, &id)?;
                        Ok(connection)
                    })();
                    if let Ok(connection) = refreshed {
                        return Ok(connection);
                    }
                }
                if let Some(previous) = state.take() {
                    launch::stop_child(previous.child);
                }
            }
            #[cfg(target_os = "macos")]
            {
                launch::Bundle::Agent.verify(&root)?;
                crate::managed_downloads::disk::private_directory(&data)?;
            }
            #[cfg(not(target_os = "macos"))]
            let root = launch::relay_root(&root, &data)?;
            #[cfg(not(target_os = "macos"))]
            let node = root.join(launch::NODE);
            if !root.join("mcp.mjs").is_file() {
                return Err("MCP_ARTIFACT_MISSING".into());
            }
            let home = launch::home().ok_or("MCP_HOME_MISSING")?;
            let mut command = launch::command(&node, &home);
            command
                .arg(root.join("mcp.mjs"))
                .arg("--native")
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .stderr(Stdio::inherit());
            // The relay inspects files on the user's search path, but never resolves a
            // subprocess against that path.
            if let Some(path) = std::env::var_os("PATH") {
                command.env("CRYSTAL_MCP_COMMAND_PATH", path);
            }
            #[cfg(windows)]
            if let Some(programs) = std::env::var_os("ProgramFiles") {
                command.env("ProgramFiles", programs);
            }
            // Where agent apps keep their configuration when moved from the default.
            for name in [
                "CODEX_HOME",
                "CLAUDE_CONFIG_DIR",
                "COPILOT_HOME",
                "DEEPAGENTS_HOME",
                "GROK_HOME",
                "HERMES_HOME",
                "KIMI_CODE_HOME",
                "QWEN_HOME",
                "VIBE_HOME",
                "XDG_CONFIG_HOME",
            ] {
                if let Some(value) = std::env::var_os(name) {
                    command.env(name, value);
                }
            }
            let mut child = command.spawn().map_err(|_| "MCP_PROCESS_START_FAILED")?;
            #[cfg(windows)]
            let job = match launch::own_process_tree(&child) {
                Ok(job) => job,
                Err(_) => {
                    launch::stop_child(child);
                    return Err("MCP_PROCESS_JOB_FAILED".into());
                }
            };
            // A start only keeps Crystal's existing client entries working; the device's choice
            // adds Crystal to the chosen clients once, when it is applied.
            let result = (|| -> Result<_, &'static str> {
                let mut input = serde_json::json!({
                    "apiOrigin": api_origin, "hostOrigin": host_origin,
                    "dataDirectory": data,
                    "clientName": client_name,
                    "webOrigin": web_origin,
                    "applicationPath": application_path(),
                });
                if let Some(port) = default_port {
                    input["defaultPort"] = serde_json::json!(port);
                }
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
                        if matches!(read, Ok(0)) {
                            break;
                        }
                        let result = read.map_err(|_| "MCP_PROCESS_OUTPUT_FAILED").and_then(|_| {
                            serde_json::from_str::<ControlReply>(&line)
                                .map_err(|_| "MCP_PROCESS_OUTPUT_INVALID")
                        });
                        if send.send(result).is_err() {
                            break;
                        }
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
                        #[cfg(windows)]
                        _job: job,
                    });
                    Ok(connection)
                }
                Err(error) => {
                    launch::stop_child(child);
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
                if let Some(previous) = state.take() { launch::stop_child(previous.child); }
            }
            result.map_err(str::to_owned)
        }).await.map_err(|_| "MCP_PROCESS_REPLY_FAILED")?
    }

    fn setup_state(&self) -> SetupState {
        SetupState {
            // An isolated run never touches client configurations, so it offers no setup.
            offered: !cfg!(feature = "e2e-runtime"),
            choice: read_choice(&self.data),
        }
    }

    /// One control exchange with the running relay, for the client setup.
    async fn setup_exchange<T: Send + 'static>(
        &self,
        input: serde_json::Value,
        accept: fn(ControlReply, &str) -> Result<T, &'static str>,
    ) -> Result<T, String> {
        if cfg!(feature = "e2e-runtime") {
            return Err("MCP_CLIENT_SETUP_UNAVAILABLE".into());
        }
        let running = self.running.clone();
        tauri::async_runtime::spawn_blocking(move || {
            let mut state = running.lock().unwrap_or_else(|error| error.into_inner());
            let result = (|| -> Result<T, &'static str> {
                let existing = state.as_mut().ok_or("MCP_PROCESS_NOT_RUNNING")?;
                let id = uuid::Uuid::new_v4().to_string();
                let mut request = input;
                request["id"] = serde_json::json!(id);
                accept(exchange(existing, request)?, &id)
            })();
            // As for authorization: a broken exchange poisons the pipe, so the relay restarts.
            if matches!(result, Err(error) if error != "MCP_CLIENT_SETUP_FAILED" && error != "MCP_PROCESS_NOT_RUNNING") {
                if let Some(previous) = state.take() { launch::stop_child(previous.child); }
            }
            result.map_err(str::to_owned)
        })
        .await
        .map_err(|_| "MCP_PROCESS_REPLY_FAILED")?
    }

    async fn apply_setup(&self, choice: SetupChoice) -> Result<ClientConfigurationResult, String> {
        let choice = choice.validate()?;
        let result = match &choice {
            SetupChoice::Automatic { clients } => {
                self.setup_exchange(
                    serde_json::json!({"action": "configure-clients", "clients": clients}),
                    configuration_reply,
                )
                .await?
            }
            SetupChoice::Manual {} | SetupChoice::Later {} => {
                if cfg!(feature = "e2e-runtime") {
                    return Err("MCP_CLIENT_SETUP_UNAVAILABLE".into());
                }
                ClientConfigurationResult {
                    clients: Vec::new(),
                }
            }
        };
        // Recorded once the clients were written, also when some could not be: the setup is done
        // on this device. Later starts repair the entries written here and add none, so an
        // entry the user removes from an app stays removed.
        write_choice(&self.data, &choice)?;
        Ok(result)
    }

    pub fn shutdown(&self) {
        shutdown_running(&self.running);
    }

    /// A live owner may wait for an in-flight control exchange and process exit.
    /// Keep both blocking waits off the async command executor.
    pub async fn shutdown_async(&self) -> Result<(), String> {
        let running = self.running.clone();
        tauri::async_runtime::spawn_blocking(move || shutdown_running(&running))
            .await
            .map_err(|_| "MCP_PROCESS_STOP_FAILED".to_owned())
    }
}

fn shutdown_running(running: &Mutex<Option<Running>>) {
    // Retain ownership through termination so a replacement cannot overlap it.
    let mut state = running.lock().unwrap_or_else(|error| error.into_inner());
    if let Some(previous) = state.take() {
        launch::stop_child(previous.child);
    }
}

impl Drop for LocalMcpState {
    fn drop(&mut self) {
        self.shutdown();
    }
}

/// Keep the relay's origin grants tied to the actual product document and
/// the same checked backend used for library access. Vite is a valid caller
/// only in a development build at the configured slot's exact origin.
#[cfg(not(target_os = "macos"))]
fn validate_origins(
    webview: &tauri::Webview,
    api_origin: &str,
    host_origin: &str,
    web_origin: Option<&str>,
) -> Result<(), &'static str> {
    use crate::local_library::commands::LibraryCommandState;
    use tauri::Manager;

    const INVALID: &str = "MCP_ORIGIN_INVALID";
    let (document, dev) = crate::browser::editor_document(webview).map_err(|_| INVALID)?;
    let origin = if document.scheme() == "tauri" {
        "tauri://localhost".to_owned()
    } else {
        document.origin().ascii_serialization()
    };
    let api = url::Url::parse(api_origin).map_err(|_| INVALID)?;
    let library = webview.state::<Arc<LibraryCommandState>>();
    let backend = library.auth_backend();
    // In local development the editor can use Vite's same-origin API proxy.
    let proxy = dev && backend.scheme() == "http" && api.origin() == document.origin();
    if host_origin != origin
        || !api.username().is_empty()
        || api.password().is_some()
        || (!proxy && api.origin() != backend.origin())
        || web_origin.is_some_and(|web| {
            Some(web) != option_env!("VITE_MCP_WEB_ORIGIN")
                || (!dev && !web.starts_with("https://"))
        })
    {
        return Err(INVALID);
    }
    Ok(())
}

#[tauri::command]
pub async fn local_mcp_start(
    webview: tauri::Webview,
    api_origin: String,
    host_origin: String,
    web_origin: Option<String>,
    state: State<'_, LocalMcpState>,
) -> Result<McpConnection, String> {
    use tauri::Manager;
    #[cfg(not(target_os = "macos"))]
    validate_origins(&webview, &api_origin, &host_origin, web_origin.as_deref())?;
    crate::startup::activate(webview.app_handle());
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

/// Whether this device still has to choose how Crystal joins its agents. Reads a file; no relay.
#[tauri::command]
pub fn local_mcp_setup_state(state: State<'_, LocalMcpState>) -> SetupState {
    state.setup_state()
}

/// The agent apps on this Mac and what each holds for this installation's Crystal.
#[tauri::command]
pub async fn local_mcp_inspect_clients(
    state: State<'_, LocalMcpState>,
) -> Result<ClientInspection, String> {
    state
        .setup_exchange(
            serde_json::json!({"action": "inspect-clients"}),
            inspection_reply,
        )
        .await
}

/// Direct external clients seen by the relay for this installation.
#[tauri::command]
pub async fn local_mcp_observed_clients(
    state: State<'_, LocalMcpState>,
) -> Result<ObservedClients, String> {
    state
        .setup_exchange(
            serde_json::json!({"action": "list-observed-clients"}),
            |reply, id| match reply {
                ControlReply::ObservedClients(reply) if reply.id == id => Ok(reply.result),
                ControlReply::Error(reply)
                    if reply.id == id && reply.error == "MCP_CLIENT_SETUP_FAILED" =>
                {
                    Err("MCP_CLIENT_SETUP_FAILED")
                }
                _ => Err("MCP_PROCESS_OUTPUT_INVALID"),
            },
        )
        .await
}

/// Record this device's choice; an automatic one first adds Crystal to the chosen clients.
#[tauri::command]
pub async fn local_mcp_apply_setup(
    choice: SetupChoice,
    state: State<'_, LocalMcpState>,
) -> Result<ClientConfigurationResult, String> {
    state.apply_setup(choice).await
}

/// Remove this installation's entry from a single agent app's user configuration.
#[tauri::command]
pub async fn local_mcp_disconnect_client(
    client: String,
    state: State<'_, LocalMcpState>,
) -> Result<(), String> {
    if !setup_client_id(&client) {
        return Err("MCP_SETUP_CHOICE_INVALID".into());
    }
    let reply = state
        .setup_exchange(
            serde_json::json!({"action": "disconnect-client", "client": client}),
            configuration_reply,
        )
        .await?;
    match reply.clients.as_slice() {
        [result] if result.client == client && result.status == "disconnected" => Ok(()),
        _ => Err("MCP_PROCESS_OUTPUT_INVALID".into()),
    }
}

#[tauri::command]
pub async fn local_mcp_stop(app: tauri::AppHandle) -> Result<(), String> {
    crate::startup::deactivate(&app).await
}

#[cfg(test)]
mod tests {
    use super::client_name;

    #[cfg(target_os = "macos")]
    #[test]
    fn live_shutdown_keeps_the_async_caller_schedulable_while_control_is_busy() {
        use std::sync::mpsc;
        use std::time::Duration;
        let directory = tempfile::tempdir().unwrap();
        let state = super::LocalMcpState::new(
            directory.path().join("runtime"),
            directory.path().join("data"),
            crate::build_identity::CANONICAL_APP_BUNDLE_ID.into(),
            None,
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
        let runtime = tokio::runtime::Builder::new_current_thread()
            .enable_time()
            .build()
            .unwrap();
        let (stopped, caller_released_control) = runtime.block_on(async {
            futures_util::future::join(state.shutdown_async(), async {
                tokio::time::sleep(Duration::from_millis(10)).await;
                release.send(()).is_ok()
            })
            .await
        });
        stopped.unwrap();
        assert!(
            control.join().unwrap(),
            "control timed out before the async caller could release it"
        );
        assert!(
            caller_released_control,
            "MCP shutdown blocked its async caller on the control owner"
        );
    }

    #[test]
    fn registration_follows_each_app_identity() {
        let canonical = crate::build_identity::CANONICAL_APP_BUNDLE_ID;
        assert_eq!(client_name(canonical, None), Ok("crystal".into()));
        let preview = crate::build_identity::PREVIEW_BUNDLE_ID;
        assert_eq!(client_name(preview, None), Ok("crystal-preview".into()));
        assert_eq!(super::relay_default_port(preview), Some(23690));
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
    fn a_setup_choice_is_kept_per_installation_and_validated() {
        use super::{read_choice, write_choice, SetupChoice};
        let directory = tempfile::tempdir().unwrap();
        let data = directory.path().join("mcp");
        assert_eq!(read_choice(&data), None, "a new device has not chosen yet");
        let automatic = SetupChoice::Automatic {
            clients: vec!["codex".into(), "cursor".into()],
        };
        write_choice(&data, &automatic).unwrap();
        assert_eq!(read_choice(&data), Some(automatic.clone()));
        write_choice(&data, &SetupChoice::Later {}).unwrap();
        assert_eq!(read_choice(&data), Some(SetupChoice::Later {}));
        let manual: SetupChoice =
            serde_json::from_value(serde_json::json!({"mode": "manual"})).unwrap();
        assert_eq!(manual, SetupChoice::Manual {});
        for invalid in [
            serde_json::json!({"mode": "automatic", "clients": ["codex", "codex"]}),
            serde_json::json!({"mode": "automatic", "clients": ["../codex"]}),
            serde_json::json!({"mode": "automatic", "clients": ["Claude Code"]}),
            serde_json::json!({"mode": "automatic", "clients": [""]}),
        ] {
            let parsed: SetupChoice = serde_json::from_value(invalid).unwrap();
            assert!(parsed.validate().is_err());
        }
        assert!(serde_json::from_value::<SetupChoice>(
            serde_json::json!({"mode": "manual", "clients": []})
        )
        .is_err());
        // A damaged record asks again instead of guessing.
        std::fs::write(data.join(super::SETUP_FILE), b"{not json").unwrap();
        assert_eq!(read_choice(&data), None);
        std::fs::write(
            data.join(super::SETUP_FILE),
            br#"{"mode":"automatic","clients":["../codex"]}"#,
        )
        .unwrap();
        assert_eq!(read_choice(&data), None);
        // A client a newer build knows is kept; the relay writes only to the clients it knows.
        std::fs::write(
            data.join(super::SETUP_FILE),
            br#"{"mode":"automatic","clients":["some-new-agent"]}"#,
        )
        .unwrap();
        assert_eq!(
            read_choice(&data),
            Some(SetupChoice::Automatic {
                clients: vec!["some-new-agent".to_string()]
            })
        );
    }

    #[test]
    fn each_installation_keeps_its_own_relay_address() {
        let canonical = crate::build_identity::CANONICAL_APP_BUNDLE_ID;
        assert_eq!(super::relay_default_port(canonical), Some(23589));
        assert_eq!(
            super::relay_default_port(&format!("{canonical}.dev.s0")),
            Some(23590)
        );
        assert_eq!(
            super::relay_default_port(&format!("{canonical}.dev.s12")),
            Some(23602)
        );
        for other in [
            format!("{canonical}.dev.wabc123"),
            format!("{canonical}.dev.s"),
            format!("{canonical}.dev.s100"),
            "other.app".to_owned(),
        ] {
            assert_eq!(super::relay_default_port(&other), None, "{other}");
        }
    }

    #[test]
    fn client_setup_replies_are_told_apart_by_shape() {
        let inspection: super::ControlReply = serde_json::from_value(serde_json::json!({"id": "request", "result": {
            "entry": {"name": "crystal", "url": "http://127.0.0.1:23589/mcp", "command": "/node", "args": ["/mcp.mjs", "--stdio", "--connection", "/c.json"]},
            "clients": [{"client": "codex", "installed": true, "status": "absent", "via": ["Conductor"]}],
        }})).unwrap();
        let result = super::inspection_reply(inspection, "request").unwrap();
        assert!(result.clients[0].manual.is_none());
        let client: super::ClientStatus = serde_json::from_value(serde_json::json!({
            "client": "zed", "installed": true, "status": "absent", "via": [],
            "manual": {"path": "settings.json", "text": "example"}
        }))
        .unwrap();
        assert_eq!(
            serde_json::to_value(client).unwrap()["manual"]["text"],
            "example"
        );
        let configured = || -> super::ControlReply {
            serde_json::from_value(serde_json::json!({"id": "request", "result": {
                "clients": [{"client": "codex", "status": "configured"}],
            }}))
            .unwrap()
        };
        assert!(super::inspection_reply(configured(), "request").is_err());
        assert!(super::configuration_reply(configured(), "request").is_ok());
        let failed: super::ControlReply = serde_json::from_value(
            serde_json::json!({"id": "request", "error": "MCP_CLIENT_SETUP_FAILED"}),
        )
        .unwrap();
        assert_eq!(
            super::configuration_reply(failed, "request").err(),
            Some("MCP_CLIENT_SETUP_FAILED")
        );
        let other: super::ControlReply =
            serde_json::from_value(serde_json::json!({"id": "other", "result": {"clients": []}}))
                .unwrap();
        assert_eq!(
            super::configuration_reply(other, "request").err(),
            Some("MCP_PROCESS_OUTPUT_INVALID")
        );
    }

    #[test]
    fn control_replies_require_matching_ids_and_result_kinds() {
        let connection: super::ControlReply = serde_json::from_value(serde_json::json!({"id":"request", "result":{"origin":"http://127.0.0.1:23589", "clients":[]}})).unwrap();
        assert!(super::resolve_reply(connection, "different").is_err());
        let wrong_kind: super::ControlReply = serde_json::from_value(serde_json::json!({"id":"request", "result":{"origin":"http://127.0.0.1:23589", "clients":[]}})).unwrap();
        assert!(super::authorization_reply(wrong_kind, "request").is_err());
        let proof = serde_json::json!({"kind":"local", "claims": {"binding":{"relayId":"relay", "hostId":"host", "relayOrigin":"http://127.0.0.1:23589"}, "scope":{"userId":"user", "sessionId":"session", "libraryId":"library"}, "expiresAt": 123}, "proof":"a".repeat(43)});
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

    #[test]
    fn a_host_is_scoped_to_its_library_and_never_names_a_file() {
        let library =
            serde_json::json!({"userId":"user", "sessionId":"session", "libraryId":"library"});
        let scope: super::HostScope = serde_json::from_value(library.clone()).unwrap();
        assert_eq!(serde_json::to_value(&scope).unwrap(), library);
        // A scope naming a file is not this protocol's: it is refused, never signed.
        assert!(serde_json::from_value::<super::HostScope>(serde_json::json!({"userId":"user", "sessionId":"session", "libraryId":"library", "documentId":"document"})).is_err());
    }
}
