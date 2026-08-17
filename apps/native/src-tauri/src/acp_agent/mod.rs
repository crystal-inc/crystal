//! ACP agent subprocess host.
//!
//! ACP drives an external coding-agent CLI (Claude Code) as a child process
//! speaking newline-delimited JSON over stdio. A WebView cannot spawn one, so
//! this module owns the process and pipes its bytes to the frontend as events;
//! all ACP protocol logic stays in TypeScript (`@repo/ai/features/llm/acp`),
//! which keeps the framework-neutral, unit-tested pieces in one place.
//!
//! **The frontend names an AGENT, not a command.** A webview that could pass an
//! arbitrary argv would turn any script injected into the page into arbitrary
//! local code execution, so the mapping from id to command line lives here and
//! nothing outside `SUPPORTED_AGENTS` can be started.
//!
//! Wire protocol (frontend ⇄ here):
//!   `acp_agent_spawn { spawn_id, agent_id }`  — start the agent
//!   `acp_agent_write { spawn_id, bytes }`     — write to its stdin
//!   `acp_agent_kill  { spawn_id }`            — stop it
//!   event `acp://data`  `{ spawn_id, bytes }` — a stdout chunk
//!   event `acp://close` `{ spawn_id, unexpected }` — it exited

use std::{
    collections::HashMap,
    io::{BufReader, Read, Write},
    process::{Child, Command, Stdio},
    sync::{Arc, Mutex},
};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, State};

/// One agent the app knows how to start: its argv, and how to say it is missing.
struct SupportedAgent {
    command: &'static str,
    args: &'static [&'static str],
    install_hint: &'static str,
}

/// Claude Code speaks the SDK's stream-json protocol, not ACP, so it is reached
/// through the ACP adapter — which drives the locally installed, already
/// authenticated CLI, so no API key enters this process.
///
/// (The adapter used to ship as `@zed-industries/claude-code-acp`; that name is
/// deprecated and frozen at 0.16.x.)
const SUPPORTED_AGENTS: &[(&str, SupportedAgent)] = &[(
    "claude-code",
    SupportedAgent {
        command: "npx",
        args: &["-y", "@agentclientprotocol/claude-agent-acp"],
        install_hint: "Install Node.js so `npx` can fetch @agentclientprotocol/claude-agent-acp, and install Claude Code.",
    },
)];

fn lookup_agent(agent_id: &str) -> Option<&'static SupportedAgent> {
    SUPPORTED_AGENTS
        .iter()
        .find(|(id, _)| *id == agent_id)
        .map(|(_, agent)| agent)
}

#[derive(Clone, Serialize)]
struct DataEvent {
    spawn_id: String,
    bytes: Vec<u8>,
}

#[derive(Clone, Serialize)]
struct CloseEvent {
    spawn_id: String,
    /// `true` when the process died on its own rather than through `kill`.
    unexpected: bool,
}

#[derive(Deserialize)]
pub struct SpawnRequest {
    pub spawn_id: String,
    pub agent_id: String,
}

struct LiveAgent {
    child: Child,
    /// Set before an intentional kill so the exit is not reported as unexpected.
    killing: bool,
}

#[derive(Default)]
pub struct AcpAgentState {
    live: Arc<Mutex<HashMap<String, LiveAgent>>>,
}

/// Start the named agent and stream its stdout to the frontend.
#[tauri::command]
pub fn acp_agent_spawn(
    app: AppHandle,
    state: State<'_, AcpAgentState>,
    request: SpawnRequest,
) -> Result<(), String> {
    let agent = lookup_agent(&request.agent_id)
        .ok_or_else(|| format!("unknown ACP agent \"{}\"", request.agent_id))?;

    let mut child = Command::new(agent.command)
        .args(agent.args)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|error| format!("{} ({})", error, agent.install_hint))?;

    let stdout = child.stdout.take().ok_or("agent stdout unavailable")?;
    let stderr = child.stderr.take();

    {
        let mut live = state.live.lock().map_err(|_| "agent registry poisoned")?;
        live.insert(
            request.spawn_id.clone(),
            LiveAgent {
                child,
                killing: false,
            },
        );
    }

    // stdout → events. Reading in a thread keeps the command non-blocking; the
    // frontend reassembles the byte stream, so chunk boundaries do not matter.
    let data_app = app.clone();
    let data_id = request.spawn_id.clone();
    std::thread::spawn(move || {
        let mut reader = BufReader::new(stdout);
        let mut buffer = [0u8; 8192];
        loop {
            match reader.read(&mut buffer) {
                Ok(0) | Err(_) => break,
                Ok(read) => {
                    let _ = data_app.emit(
                        "acp://data",
                        DataEvent {
                            spawn_id: data_id.clone(),
                            bytes: buffer[..read].to_vec(),
                        },
                    );
                }
            }
        }
    });

    // stderr is the agent's own diagnostics; it never carries protocol frames,
    // so it goes to this process's log rather than to the frontend.
    if let Some(stderr) = stderr {
        let log_id = request.spawn_id.clone();
        std::thread::spawn(move || {
            let mut reader = BufReader::new(stderr);
            let mut text = String::new();
            let mut chunk = [0u8; 4096];
            loop {
                match reader.read(&mut chunk) {
                    Ok(0) | Err(_) => break,
                    Ok(read) => {
                        text.push_str(&String::from_utf8_lossy(&chunk[..read]));
                        while let Some(newline) = text.find('\n') {
                            let line: String = text.drain(..=newline).collect();
                            eprintln!("[acp {}] {}", log_id, line.trim_end());
                        }
                    }
                }
            }
        });
    }

    // Reap the child so an exit reaches the frontend even when stdout stays open
    // in another handle.
    let exit_app = app.clone();
    let exit_id = request.spawn_id.clone();
    let exit_live = Arc::clone(&state.live);
    std::thread::spawn(move || {
        loop {
            std::thread::sleep(std::time::Duration::from_millis(120));
            let Ok(mut live) = exit_live.lock() else { break };
            let Some(entry) = live.get_mut(&exit_id) else { break };
            match entry.child.try_wait() {
                Ok(Some(_)) => {
                    let unexpected = !entry.killing;
                    live.remove(&exit_id);
                    drop(live);
                    let _ = exit_app.emit(
                        "acp://close",
                        CloseEvent {
                            spawn_id: exit_id.clone(),
                            unexpected,
                        },
                    );
                    break;
                }
                Ok(None) => continue,
                Err(_) => break,
            }
        }
    });

    Ok(())
}

/// The absolute directory the agent runs in.
///
/// ACP's `session/new` requires an ABSOLUTE `cwd`, and the webview has no
/// filesystem to resolve one from — so the shell answers.
///
/// It is the app's own data directory rather than the user's home or the open
/// document's folder: this agent drives the scene through our MCP tools, and a
/// coding agent pointed at a real project would also bring its file tools to
/// bear on it. Somewhere it owns is the conservative default; widening it later
/// is a deliberate decision, not an accident of where the app happened to start.
#[tauri::command]
pub fn acp_agent_working_dir(app: AppHandle) -> Result<String, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|error| format!("no app data dir: {error}"))?
        .join("acp");
    std::fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
    dir.into_os_string()
        .into_string()
        .map_err(|_| "app data dir is not valid UTF-8".to_string())
}

/// Write one chunk to the agent's stdin.
#[tauri::command]
pub fn acp_agent_write(
    state: State<'_, AcpAgentState>,
    spawn_id: String,
    bytes: Vec<u8>,
) -> Result<(), String> {
    let mut live = state.live.lock().map_err(|_| "agent registry poisoned")?;
    let entry = live
        .get_mut(&spawn_id)
        .ok_or_else(|| format!("no live ACP agent \"{spawn_id}\""))?;
    let stdin = entry.child.stdin.as_mut().ok_or("agent stdin unavailable")?;
    stdin.write_all(&bytes).map_err(|error| error.to_string())?;
    stdin.flush().map_err(|error| error.to_string())
}

/// Stop the agent. Idempotent: killing an already-gone agent is not an error.
#[tauri::command]
pub fn acp_agent_kill(
    state: State<'_, AcpAgentState>,
    spawn_id: String,
) -> Result<(), String> {
    let mut live = state.live.lock().map_err(|_| "agent registry poisoned")?;
    let Some(entry) = live.get_mut(&spawn_id) else {
        return Ok(());
    };
    entry.killing = true;
    let _ = entry.child.kill();
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_known_agents_resolve_to_a_command() {
        assert!(lookup_agent("claude-code").is_some());
        assert!(lookup_agent("rm").is_none());
        assert!(lookup_agent("").is_none());
    }

    #[test]
    fn the_claude_agent_runs_the_acp_adapter_not_the_bare_cli() {
        // Claude Code itself has no ACP mode; spawning `claude` directly would
        // connect the transport to a CLI that cannot speak the protocol.
        let agent = lookup_agent("claude-code").expect("claude-code is supported");
        assert_eq!(agent.command, "npx");
        assert!(agent.args.contains(&"@agentclientprotocol/claude-agent-acp"));
    }
}
