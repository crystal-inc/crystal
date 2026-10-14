use std::io::{BufRead, BufReader, Read, Write};
use std::os::unix::process::CommandExt;
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::{mpsc, Arc, Mutex};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::State;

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
    connection: McpConnection,
}

pub struct LocalMcpState {
    root: PathBuf,
    data: PathBuf,
    running: Arc<Mutex<Option<Running>>>,
}

impl LocalMcpState {
    pub fn new(root: PathBuf, data: PathBuf) -> Self {
        Self {
            root,
            data,
            running: Arc::new(Mutex::new(None)),
        }
    }

    async fn start(
        &self,
        api_origin: String,
        host_origin: String,
        web_origin: Option<String>,
    ) -> Result<McpConnection, String> {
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
                    return Ok(existing.connection.clone());
                }
                state.take();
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
                .stderr(Stdio::piped())
                .process_group(0);
            for name in ["CODEX_HOME", "CLAUDE_CONFIG_DIR"] {
                if let Some(value) = std::env::var_os(name) {
                    command.env(name, value);
                }
            }
            let mut child = command.spawn().map_err(|_| "MCP_PROCESS_START_FAILED")?;
            let result = (|| {
                let input = serde_json::json!({
                    "apiOrigin": api_origin, "hostOrigin": host_origin,
                    "dataDirectory": data,
                    "webOrigin": web_origin,
                    "applicationPath": std::env::current_exe().ok().and_then(|path| {
                        path.ancestors().find(|ancestor| ancestor.extension().is_some_and(|extension| extension == "app"))
                            .map(|path| path.to_path_buf())
                    }),
                });
                let stdin = child.stdin.as_mut().ok_or("MCP_PROCESS_INPUT_MISSING")?;
                writeln!(stdin, "{input}").map_err(|_| "MCP_PROCESS_INPUT_FAILED")?;
                let stdout = child.stdout.take().ok_or("MCP_PROCESS_OUTPUT_MISSING")?;
                let stderr = child.stderr.take().ok_or("MCP_PROCESS_OUTPUT_MISSING")?;
                std::thread::spawn(move || {
                    let _ = std::io::copy(&mut BufReader::new(stderr), &mut std::io::sink());
                });
                let (send, receive) = mpsc::channel();
                std::thread::spawn(move || {
                    let mut output = BufReader::new(stdout).take(64 * 1024);
                    let mut line = String::new();
                    let result = output
                        .read_line(&mut line)
                        .map_err(|_| "MCP_PROCESS_OUTPUT_FAILED")
                        .and_then(|_| {
                            serde_json::from_str::<McpConnection>(&line)
                                .map_err(|_| "MCP_PROCESS_OUTPUT_INVALID")
                        });
                    let _ = send.send(result);
                    let _ = std::io::copy(&mut output, &mut std::io::sink());
                });
                let connection = receive
                    .recv_timeout(Duration::from_secs(15))
                    .map_err(|_| "MCP_PROCESS_START_TIMEOUT")??;
                let url = url::Url::parse(&connection.origin)
                    .map_err(|_| "MCP_PROCESS_OUTPUT_INVALID")?;
                if url.scheme() != "http"
                    || url.host_str() != Some("127.0.0.1")
                    || url.port().is_none()
                {
                    return Err("MCP_PROCESS_OUTPUT_INVALID");
                }
                Ok(connection)
            })();
            match result {
                Ok(connection) => {
                    *state = Some(Running {
                        child,
                        connection: connection.clone(),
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
    api_origin: String,
    host_origin: String,
    web_origin: Option<String>,
    state: State<'_, LocalMcpState>,
) -> Result<McpConnection, String> {
    state.start(api_origin, host_origin, web_origin).await
}
