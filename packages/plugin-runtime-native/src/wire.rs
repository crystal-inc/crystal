use serde_json::json;

use crate::{GuestProgram, execute_guest};

pub fn execute_wire(request: &[u8]) -> Vec<u8> {
    let response = match serde_json::from_slice::<GuestProgram>(request) {
        Ok(program) => match execute_guest(&program) {
            Ok(output) => json!({
                "status": "ok",
                "result": output.result,
                "rpcCalls": output.rpc_calls,
            }),
            Err(error) => json!({
                "status": "error",
                "kind": format!("{:?}", error.kind()),
                "message": error.to_string(),
            }),
        },
        Err(error) => json!({
            "status": "error",
            "kind": "InvalidProgram",
            "message": error.to_string(),
        }),
    };
    serde_json::to_vec(&response).expect("wire response contains only JSON values")
}
