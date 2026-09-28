use serde_json::Value;

pub const MAX_FRAME_BYTES: usize = 8 * 1024 * 1024;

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
    if serde_json::to_vec(value).map_err(|_| "LOCAL_AI_INVALID_FRAME")?.len() > MAX_FRAME_BYTES {
        return Err("LOCAL_AI_FRAME_TOO_LARGE".into());
    }
    Ok(())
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
}
