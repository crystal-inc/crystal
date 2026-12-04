use std::{
    process,
    time::{SystemTime, UNIX_EPOCH},
};

use serde::Serialize;
use tauri::State;

pub const RUNTIME_PROTOCOL_VERSION: u8 = 1;

pub struct RuntimeState {
    boot_id: String,
    local_library_run_id: String,
}

impl Default for RuntimeState {
    fn default() -> Self {
        Self::new()
    }
}

impl RuntimeState {
    pub fn new() -> Self {
        let started_at = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos();
        let boot_id = format!("{}-{started_at}", process::id());
        let local_library_run_id =
            std::env::var("CRYSTAL_E2E_STORAGE_RUN_ID").unwrap_or_else(|_| boot_id.clone());
        Self {
            boot_id,
            local_library_run_id,
        }
    }

    /// The harness can preserve one run namespace across deliberate process restarts.
    pub fn local_library_namespace(&self) -> &str {
        &self.local_library_run_id
    }

    fn identity(&self) -> RuntimeIdentity {
        RuntimeIdentity {
            status: "success",
            protocol_version: RUNTIME_PROTOCOL_VERSION,
            command: "runtime_identity",
            boot_id: self.boot_id.clone(),
        }
    }
}

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeIdentity {
    status: &'static str,
    protocol_version: u8,
    command: &'static str,
    boot_id: String,
}

#[tauri::command]
pub fn runtime_identity(state: State<'_, RuntimeState>) -> RuntimeIdentity {
    state.identity()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn one_runtime_state_has_one_stable_non_blank_boot_identity() {
        let state = RuntimeState::new();
        let first = state.identity();
        let second = state.identity();

        assert_eq!(first, second);
        assert!(!first.boot_id.trim().is_empty());
        assert_eq!(
            serde_json::to_value(first).unwrap(),
            serde_json::json!({
                "status": "success",
                "protocolVersion": 1,
                "command": "runtime_identity",
                "bootId": second.boot_id,
            })
        );
    }
}
