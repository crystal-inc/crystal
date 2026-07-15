use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::json;

use crate::{
    CancellationToken, ExecutionLimits, GuestErrorKind, GuestProgram, execute_guest_with_limits,
};

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct GuestExecutionRequest {
    pub program: GuestProgram,
    pub limits: WireExecutionLimits,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct WireExecutionLimits {
    pub source_bytes: u64,
    pub result_bytes: u64,
    pub rpc_frame_bytes: u64,
    pub rpc_calls: u64,
    pub heap_bytes: u64,
    pub stack_bytes: u64,
    pub deadline_ms: u64,
}

impl From<&ExecutionLimits> for WireExecutionLimits {
    fn from(value: &ExecutionLimits) -> Self {
        Self {
            source_bytes: value.source_bytes as u64,
            result_bytes: value.result_bytes as u64,
            rpc_frame_bytes: value.rpc_frame_bytes as u64,
            rpc_calls: value.rpc_calls as u64,
            heap_bytes: value.heap_bytes as u64,
            stack_bytes: value.stack_bytes as u64,
            deadline_ms: value.deadline.as_millis() as u64,
        }
    }
}

impl TryFrom<WireExecutionLimits> for ExecutionLimits {
    type Error = &'static str;

    fn try_from(value: WireExecutionLimits) -> Result<Self, Self::Error> {
        const MIB: u64 = 1024 * 1024;
        if value.source_bytes == 0 || value.source_bytes > 16 * MIB {
            return Err("sourceBytes must be in 1..=16777216");
        }
        if value.result_bytes == 0 || value.result_bytes > 16 * MIB {
            return Err("resultBytes must be in 1..=16777216");
        }
        if value.rpc_frame_bytes == 0 || value.rpc_frame_bytes > MIB {
            return Err("rpcFrameBytes must be in 1..=1048576");
        }
        if value.rpc_calls == 0 || value.rpc_calls > 10_000 {
            return Err("rpcCalls must be in 1..=10000");
        }
        if value.heap_bytes < MIB || value.heap_bytes > 256 * MIB {
            return Err("heapBytes must be in 1048576..=268435456");
        }
        if value.stack_bytes < 64 * 1024 || value.stack_bytes > 4 * MIB {
            return Err("stackBytes must be in 65536..=4194304");
        }
        if value.deadline_ms == 0 || value.deadline_ms > 30_000 {
            return Err("deadlineMs must be in 1..=30000");
        }
        Ok(Self {
            source_bytes: usize::try_from(value.source_bytes)
                .map_err(|_| "sourceBytes exceeds this platform")?,
            result_bytes: usize::try_from(value.result_bytes)
                .map_err(|_| "resultBytes exceeds this platform")?,
            rpc_frame_bytes: usize::try_from(value.rpc_frame_bytes)
                .map_err(|_| "rpcFrameBytes exceeds this platform")?,
            rpc_calls: usize::try_from(value.rpc_calls)
                .map_err(|_| "rpcCalls exceeds this platform")?,
            heap_bytes: usize::try_from(value.heap_bytes)
                .map_err(|_| "heapBytes exceeds this platform")?,
            stack_bytes: usize::try_from(value.stack_bytes)
                .map_err(|_| "stackBytes exceeds this platform")?,
            deadline: Duration::from_millis(value.deadline_ms),
        })
    }
}

pub fn execute_wire(request: &[u8]) -> Vec<u8> {
    let response = match serde_json::from_slice::<GuestExecutionRequest>(request) {
        Ok(request) => match ExecutionLimits::try_from(request.limits) {
            Ok(limits) => {
                match execute_guest_with_limits(&request.program, &limits, CancellationToken::new())
                {
                    Ok(output) => json!({
                        "status": "ok",
                        "result": output.result,
                        "rpcCalls": output.rpc_calls,
                    }),
                    Err(error) => error_response(error.kind(), error.to_string()),
                }
            }
            Err(message) => error_response(GuestErrorKind::InvalidLimits, message),
        },
        Err(error) => error_response(GuestErrorKind::InvalidProgram, error.to_string()),
    };
    serde_json::to_vec(&response).expect("wire response contains only JSON values")
}

fn error_response(kind: GuestErrorKind, message: impl Into<String>) -> serde_json::Value {
    json!({
        "status": "error",
        "kind": format!("{kind:?}"),
        "message": message.into(),
    })
}
