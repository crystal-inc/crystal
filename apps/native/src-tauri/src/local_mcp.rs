use std::io::{BufRead, BufReader, Read, Write};
use std::os::unix::process::CommandExt;
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::{mpsc, Arc, Mutex};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::{Manager, State};

#[derive(Clone, Deserialize, Serialize)]
pub struct ClientConfiguration {
    client: String,
    status: String,
}

#[derive(Clone, Deserialize, Serialize)]
pub struct McpConnection {
    pub origin: String,
    pub clients: Vec<ClientConfiguration>,
}

struct Running {
    child: Child,
    output: mpsc::Receiver<Result<McpConnection, &'static str>>,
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
        .filter(|suffix| !suffix.is_empty() && suffix.bytes().all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'-'))
        .ok_or("MCP_APPLICATION_ID_INVALID")?;
    if suffix.strip_prefix('s').is_some_and(|slot| !slot.is_empty() && slot.bytes().all(|byte| byte.is_ascii_digit())) {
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
    running: Arc<Mutex<Option<Running>>>,
}

impl LocalMcpState {
    pub fn new(root: PathBuf, data: PathBuf, application_id: String, binary_name: Option<String>) -> Self {
        Self {
            root,
            data,
            application_id,
            binary_name,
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
                        let stdin = existing.child.stdin.as_mut().ok_or("MCP_PROCESS_INPUT_MISSING")?;
                        writeln!(stdin, "{{\"action\":\"resolve\"}}")
                            .map_err(|_| "MCP_PROCESS_INPUT_FAILED")?;
                        let connection = existing.output
                            .recv_timeout(Duration::from_secs(15))
                            .map_err(|_| "MCP_PROCESS_START_TIMEOUT")??;
                        validate_connection(&connection)?;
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
            let mut command = Command::new(root.join("bin/node"));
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
                            .and_then(|_| serde_json::from_str::<McpConnection>(&line)
                                .map_err(|_| "MCP_PROCESS_OUTPUT_INVALID"));
                        if send.send(result).is_err() { break; }
                    }
                });
                let connection = receive
                    .recv_timeout(Duration::from_secs(15))
                    .map_err(|_| "MCP_PROCESS_START_TIMEOUT")??;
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

    pub fn shutdown(&self) {
        if let Some(running) = self
            .running
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .take()
        {
            crate::local_ai::stop_child(running.child);
        }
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
pub async fn local_mcp_stop(app: tauri::AppHandle) -> Result<(), String> {
    // Process retirement can wait for an in-flight startup or child exit. The
    // AppKit thread must remain free to process WebKit mouse acknowledgements.
    tauri::async_runtime::spawn_blocking(move || {
        crate::startup::deactivate(&app);
        app.state::<LocalMcpState>().shutdown();
    })
    .await
    .map_err(|_| "MCP_PROCESS_STOP_FAILED".to_owned())
}

#[cfg(test)]
mod tests {
    use super::client_name;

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
            assert_eq!(client_name(&format!("{canonical}.dev.{suffix}"), label), Ok(expected.into()));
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
}
