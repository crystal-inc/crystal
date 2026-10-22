use super::LocalLibraryError;
use serde_json::Value;
pub const MAX_BODY: usize = 8 * 1024 * 1024;
const MAX_HEADER: usize = 16 * 1024;
const MAGIC: u32 = 0x314a4c43;
pub fn encode_frame(header: &Value, body: &[u8]) -> Result<Vec<u8>, LocalLibraryError> {
    if !header.is_object() || body.len() > MAX_BODY {
        return Err(LocalLibraryError::FrameInvalid);
    }
    let metadata = serde_json::to_vec(header).map_err(|_| LocalLibraryError::FrameInvalid)?;
    if metadata.len() > MAX_HEADER {
        return Err(LocalLibraryError::FrameInvalid);
    }
    let mut frame = Vec::with_capacity(12 + metadata.len() + body.len());
    frame.extend_from_slice(&MAGIC.to_le_bytes());
    frame.extend_from_slice(&(metadata.len() as u32).to_le_bytes());
    frame.extend_from_slice(&(body.len() as u32).to_le_bytes());
    frame.extend_from_slice(&metadata);
    frame.extend_from_slice(body);
    Ok(frame)
}
pub fn decode_frame(bytes: &[u8]) -> Result<(Value, Vec<u8>), LocalLibraryError> {
    if bytes.len() < 12 {
        return Err(LocalLibraryError::FrameInvalid);
    }
    let number = |offset| {
        u32::from_le_bytes([
            bytes[offset],
            bytes[offset + 1],
            bytes[offset + 2],
            bytes[offset + 3],
        ]) as usize
    };
    let metadata = number(4);
    let body = number(8);
    if number(0) != MAGIC as usize
        || metadata == 0
        || metadata > MAX_HEADER
        || body > MAX_BODY
        || 12 + metadata + body != bytes.len()
    {
        return Err(LocalLibraryError::FrameInvalid);
    }
    let header: Value = serde_json::from_slice(&bytes[12..12 + metadata])
        .map_err(|_| LocalLibraryError::FrameInvalid)?;
    if !header.is_object() {
        return Err(LocalLibraryError::FrameInvalid);
    }
    Ok((header, bytes[12 + metadata..].to_vec()))
}
pub(super) fn text<'a>(
    header: &'a Value,
    key: &str,
    limit: usize,
) -> Result<&'a str, LocalLibraryError> {
    let value = header
        .get(key)
        .and_then(Value::as_str)
        .ok_or(LocalLibraryError::FrameInvalid)?;
    if value.is_empty() || value.len() > limit {
        return Err(LocalLibraryError::FrameInvalid);
    }
    Ok(value)
}
pub(super) fn number(
    header: &Value,
    key: &str,
    maximum: usize,
) -> Result<usize, LocalLibraryError> {
    let raw = text(header, key, 20)?;
    let value = raw
        .parse::<usize>()
        .map_err(|_| LocalLibraryError::FrameInvalid)?;
    if value > maximum || value.to_string() != raw {
        return Err(LocalLibraryError::ResourceLimit);
    }
    Ok(value)
}
