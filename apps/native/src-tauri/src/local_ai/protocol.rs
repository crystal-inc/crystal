use serde_json::Value;

/// The helper's own line cap (`LOCAL_AGENT_LIMITS.frameBytes`): a document snapshot or an
/// agent RPC body travels as one base64 line.
pub const MAX_FRAME_BYTES: usize = 192 * 1024 * 1024;

pub struct FrameDecoder {
    pending: Vec<u8>,
}

impl FrameDecoder {
    pub fn new() -> Self {
        Self { pending: Vec::new() }
    }

    pub fn push(&mut self, chunk: &[u8]) -> Result<Vec<Value>, String> {
        let mut frames = Vec::new();
        for part in chunk.split_inclusive(|byte| *byte == b'\n') {
            let complete = part.last() == Some(&b'\n');
            let body = if complete { &part[..part.len() - 1] } else { part };
            if self.pending.len().saturating_add(body.len()) > MAX_FRAME_BYTES {
                return Err("LOCAL_AI_FRAME_TOO_LARGE".into());
            }
            self.pending.extend_from_slice(body);
            if complete {
                let value: Value = serde_json::from_slice(&self.pending)
                    .map_err(|_| "LOCAL_AI_INVALID_FRAME".to_owned())?;
                validate_frame(&value)?;
                frames.push(value);
                self.pending.clear();
            }
        }
        Ok(frames)
    }

    pub fn buffered_bytes(&self) -> usize { self.pending.len() }

    pub fn finish(&self) -> Result<(), String> {
        if self.pending.is_empty() { Ok(()) } else { Err("LOCAL_AI_INCOMPLETE_FRAME".into()) }
    }
}

pub fn validate_frame(value: &Value) -> Result<(), String> {
    let object = value.as_object().ok_or("LOCAL_AI_INVALID_FRAME")?;
    if object.len() != 4 ||
        value.get("version").and_then(Value::as_u64) != Some(1) ||
        value.get("requestId").and_then(Value::as_str).is_none_or(|id| id.is_empty() || id.len() > 512) ||
        value.get("sequence").and_then(Value::as_u64).is_none() ||
        value.get("payload").and_then(Value::as_object).and_then(|p| p.get("kind")).and_then(Value::as_str).is_none()
    {
        return Err("LOCAL_AI_INVALID_FRAME".into());
    }
    // Size is bounded where the bytes exist: the decoder's line, the writer's encoding.
    let payload = &value["payload"];
    let valid = match payload["kind"].as_str() {
        Some("repository-connection") => fields(payload, &["kind", "request", "runtime"], &[]) && repository_request(&payload["request"]) && repository_runtime(&payload["runtime"]),
        Some("repository-connection-result") => fields(payload, &["kind", "result"], &[]) && repository_result(&payload["result"]),
        Some("repository-connection-error") => fields(payload, &["kind", "code"], &[]) && payload["code"].as_str().is_some_and(super::repository_error),
        Some("code-project") if payload["input"]["action"] == "clone_source" => {
            let input = &payload["input"];
            fields(payload, &["kind", "workspaceId", "input", "operationId", "runtime"], &[])
                && text(&payload["workspaceId"], 512, false)
                && text(&payload["operationId"], 512, false)
                && fields(input, &["action", "source"], &["add"])
                && input.get("add").is_none_or(|value| value.as_bool() == Some(true))
                && repository_source(&input["source"])
                && repository_runtime(&payload["runtime"])
        },
        _ => true,
    };
    if !valid { return Err("LOCAL_AI_INVALID_FRAME".into()); }
    Ok(())
}

fn fields(value: &Value, required: &[&str], optional: &[&str]) -> bool {
    value.as_object().is_some_and(|object| required.iter().all(|key| object.contains_key(*key)) && object.keys().all(|key| required.contains(&key.as_str()) || optional.contains(&key.as_str())))
}
fn text(value: &Value, max: usize, empty: bool) -> bool { value.as_str().is_some_and(|value| (empty || !value.is_empty()) && value.len() <= max) }
fn id(value: &Value) -> bool { value.as_u64().is_some_and(|id| id > 0 && id <= 9_007_199_254_740_991) }
fn absolute(value: &Value) -> bool { text(value, 4096, false) && value.as_str().is_some_and(|value| value.starts_with('/') && !value.contains('\0')) }
fn repository_request(value: &Value) -> bool {
    match value["action"].as_str() {
        Some("status") => fields(value, &["action"], &[]),
        Some("start" | "poll" | "cancel" | "repositories") => fields(value, &["action", "operationId"], &[]) && text(&value["operationId"], 512, false),
        _ => false,
    }
}
fn repository_runtime(value: &Value) -> bool {
    fields(value, &["git", "github"], &["sshAuthSock", "gitExecPath", "gitTemplateDir"]) && ["git", "github"].iter().all(|key| value[*key].is_null() || absolute(&value[*key])) && ["sshAuthSock", "gitExecPath", "gitTemplateDir"].iter().all(|key| value.get(*key).is_none_or(absolute))
}
fn repository_source(value: &Value) -> bool {
    match value["kind"].as_str() {
        Some("url") => fields(value, &["kind", "url"], &[]) && text(&value["url"], 4096, false),
        Some("github") => fields(value, &["kind", "accountId", "repositoryId", "owner", "name"], &[]) && id(&value["accountId"]) && id(&value["repositoryId"]) && text(&value["owner"], 100, false) && text(&value["name"], 100, false),
        _ => false,
    }
}
fn account(value: &Value) -> bool { fields(value, &["id", "login"], &[]) && id(&value["id"]) && text(&value["login"], 100, false) }
fn repository(value: &Value) -> bool {
    fields(value, &["id", "owner", "name", "fullName", "private", "defaultBranch", "htmlUrl"], &[]) && id(&value["id"]) && text(&value["owner"], 100, false) && text(&value["name"], 100, false) && text(&value["fullName"], 256, false) && value["private"].is_boolean() && text(&value["defaultBranch"], 1024, true) && text(&value["htmlUrl"], 2048, false) && value["htmlUrl"].as_str().is_some_and(|url| url::Url::parse(url).is_ok())
}
fn repository_result(value: &Value) -> bool {
    match value["status"].as_str() {
        Some("disconnected" | "cancelled") => fields(value, &["status"], &[]),
        Some("connected") => fields(value, &["status", "account"], &[]) && account(&value["account"]),
        Some("pending") => {
            let auth = &value["authorization"];
            fields(value, &["status", "authorization"], &[]) && fields(auth, &["id", "userCode", "verificationUri"], &[]) && text(&auth["id"], 512, false) && text(&auth["userCode"], 64, false) && auth["verificationUri"] == "https://github.com/login/device"
        },
        Some("repositories") => fields(value, &["status", "account", "repositories"], &[]) && account(&value["account"]) && value["repositories"].as_array().is_some_and(|repositories| repositories.iter().all(repository)),
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_fragmented_frames_and_rejects_incomplete_eof() {
        let mut decoder = FrameDecoder::new();
        assert!(decoder.push(b"{\"version\":1,\"requestId\":\"r\",").unwrap().is_empty());
        assert!(decoder.finish().is_err());
        let frames = decoder.push(b"\"sequence\":0,\"payload\":{\"kind\":\"ok\"}}\n").unwrap();
        assert_eq!(frames.len(), 1);
        decoder.finish().unwrap();
    }

    #[test]
    fn rejects_oversized_and_wrong_version_without_unbounded_buffering() {
        let mut decoder = FrameDecoder::new();
        assert!(decoder.push(&vec![b'x'; MAX_FRAME_BYTES + 1]).is_err());
        assert!(validate_frame(&serde_json::json!({"version":2,"requestId":"r","sequence":0,"payload":{"kind":"ok"}})).is_err());
        assert!(validate_frame(&serde_json::json!({"version":1,"requestId":"r","sequence":0,"payload":{"kind":"ok"},"extra":true})).is_err());
    }

    #[test]
    fn repository_frames_reject_secret_fields_untrusted_paths_and_authorization_urls() {
        use serde_json::json;
        let frame = |payload| json!({"version":1,"requestId":"repo","sequence":0,"payload":payload});
        assert!(validate_frame(&frame(json!({"kind":"repository-connection","request":{"action":"status"},"runtime":{"git":null,"github":"/private/gh","gitExecPath":"/private/git/libexec/git-core"}}))).is_ok());
        for payload in [
            json!({"kind":"repository-connection","request":{"action":"status","accessToken":"secret"},"runtime":{"git":null,"github":null}}),
            json!({"kind":"repository-connection","request":{"action":"start","operationId":"id"},"runtime":{"git":"git","github":null}}),
            json!({"kind":"repository-connection-result","result":{"status":"connected","account":{"id":1,"login":"test"},"token":"secret"}}),
            json!({"kind":"repository-connection-result","result":{"status":"pending","authorization":{"id":"id","userCode":"ABCD-1234","verificationUri":"https://evil.example/device"}}}),
            json!({"kind":"repository-connection-error","code":"stderr with credentials"}),
        ] { assert!(validate_frame(&frame(payload)).is_err()); }
    }

    #[test]
    fn clone_source_accepts_additive_requests_and_keeps_strict_fields() {
        use serde_json::json;
        let mut frame = json!({
            "version": 1, "requestId": "repo", "sequence": 0,
            "payload": {
                "kind": "code-project", "workspaceId": "workspace", "operationId": "op",
                "input": {
                    "action": "clone_source",
                    "source": {
                        "kind": "github", "accountId": 1, "repositoryId": 2,
                        "owner": "example", "name": "website"
                    }
                },
                "runtime": { "git": "/private/git", "github": "/private/gh" }
            }
        });
        assert_eq!(validate_frame(&frame), Ok(()));
        frame["payload"]["input"]["add"] = json!(true);
        assert_eq!(validate_frame(&frame), Ok(()));

        for invalid in [json!(false), json!(null), json!("true")] {
            frame["payload"]["input"]["add"] = invalid;
            assert_eq!(validate_frame(&frame), Err("LOCAL_AI_INVALID_FRAME".into()));
        }
        frame["payload"]["input"]["add"] = json!(true);
        frame["payload"]["input"]["token"] = json!("unexpected");
        assert_eq!(validate_frame(&frame), Err("LOCAL_AI_INVALID_FRAME".into()));
    }

    #[test]
    fn carries_frames_up_to_the_helpers_own_large_frame_cap() {
        // The helper reads lines up to 192 MiB (document snapshots, agent RPC bodies).
        assert_eq!(MAX_FRAME_BYTES, 192 * 1024 * 1024);
        let data = "A".repeat(9 * 1024 * 1024);
        let line = format!("{{\"version\":1,\"requestId\":\"r\",\"sequence\":0,\"payload\":{{\"kind\":\"document-agent-update\",\"documentId\":\"d\",\"update\":\"{data}\"}}}}\n");
        let mut decoder = FrameDecoder::new();
        let mut frames = Vec::new();
        for chunk in line.as_bytes().chunks(16 * 1024) {
            frames.extend(decoder.push(chunk).unwrap());
        }
        assert_eq!(frames.len(), 1);
        assert_eq!(frames[0]["payload"]["update"].as_str().unwrap().len(), data.len());
        decoder.finish().unwrap();
    }
}
