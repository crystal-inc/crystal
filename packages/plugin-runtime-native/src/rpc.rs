use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct GuestRpcCall {
    pub sequence: u64,
    pub method: String,
    pub payload: Value,
}
