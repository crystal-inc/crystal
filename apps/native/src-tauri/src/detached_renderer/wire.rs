pub(crate) const INVALID_PAYLOAD: &str = "detached-renderer: invalid-payload";
// The detached wire is private to one Tauri bundle and migrates lockstep with
// its TypeScript packer. Raw payloads therefore carry no compatibility prefix;
// this fixture version pins both halves to the same build-time schema.
#[cfg(test)]
const WIRE_VERSION: u64 = 2;
pub(crate) const SESSION_HEADER_BYTES: usize = 8;
pub(crate) const FONT_HEADER_BYTES: usize = 28;
pub(crate) const RGBA_HEADER_BYTES: usize = 20;

#[cfg(test)]
pub(crate) const COMMANDS: [&str; 15] = [
    "detached_renderer_create_session",
    "detached_renderer_destroy_session",
    "detached_renderer_register_font",
    "detached_renderer_register_asset_rgba",
    "detached_renderer_register_program",
    "detached_renderer_seal_resources",
    "detached_renderer_resize_surface",
    "detached_renderer_set_viewport",
    "detached_renderer_set_background",
    "detached_renderer_apply_deltas",
    "detached_renderer_node_export_geometry",
    "detached_renderer_wait_until_full",
    "detached_renderer_export_node",
    "detached_renderer_export_node_pdf",
    "detached_renderer_export_selection",
];

#[derive(Debug, PartialEq, Eq)]
pub(crate) struct FontPayload<'a> {
    pub session_id: u64,
    pub family_id: u32,
    pub face_id: u32,
    pub weight: u32,
    pub style: u8,
    pub flags: u8,
    pub bytes: &'a [u8],
}

#[derive(Debug, PartialEq, Eq)]
pub(crate) struct RgbaPayload<'a> {
    pub session_id: u64,
    pub id: u32,
    pub width: u32,
    pub height: u32,
    pub rgba: &'a [u8],
}

fn u32_le(bytes: &[u8], offset: usize) -> Result<u32, &'static str> {
    let value = bytes
        .get(offset..offset.checked_add(4).ok_or(INVALID_PAYLOAD)?)
        .ok_or(INVALID_PAYLOAD)?;
    Ok(u32::from_le_bytes(
        value.try_into().map_err(|_| INVALID_PAYLOAD)?,
    ))
}

fn u64_le(bytes: &[u8], offset: usize) -> Result<u64, &'static str> {
    let value = bytes
        .get(offset..offset.checked_add(8).ok_or(INVALID_PAYLOAD)?)
        .ok_or(INVALID_PAYLOAD)?;
    let id = u64::from_le_bytes(value.try_into().map_err(|_| INVALID_PAYLOAD)?);
    if id == 0 {
        return Err(INVALID_PAYLOAD);
    }
    Ok(id)
}

pub(crate) fn parse_session_id(value: &str) -> Result<u64, &'static str> {
    if value.is_empty()
        || value.starts_with('0')
        || !value.bytes().all(|byte| byte.is_ascii_digit())
    {
        return Err(INVALID_PAYLOAD);
    }
    let parsed = value.parse::<u64>().map_err(|_| INVALID_PAYLOAD)?;
    if parsed == 0 || parsed.to_string() != value {
        return Err(INVALID_PAYLOAD);
    }
    Ok(parsed)
}

pub(crate) fn parse_register_font(bytes: &[u8]) -> Result<FontPayload<'_>, &'static str> {
    if bytes.len() <= FONT_HEADER_BYTES {
        return Err(INVALID_PAYLOAD);
    }
    let weight = u32_le(bytes, 16)?;
    let style = u32_le(bytes, 20)?;
    let flags = u32_le(bytes, 24)?;
    if !(1..=1_000).contains(&weight) || style > 1 || flags > 3 {
        return Err(INVALID_PAYLOAD);
    }
    Ok(FontPayload {
        session_id: u64_le(bytes, 0)?,
        family_id: u32_le(bytes, 8)?,
        face_id: u32_le(bytes, 12)?,
        weight,
        style: style as u8,
        flags: flags as u8,
        bytes: &bytes[FONT_HEADER_BYTES..],
    })
}

pub(crate) fn parse_register_asset_rgba(bytes: &[u8]) -> Result<RgbaPayload<'_>, &'static str> {
    if bytes.len() < RGBA_HEADER_BYTES {
        return Err(INVALID_PAYLOAD);
    }
    let width = u32_le(bytes, 12)?;
    let height = u32_le(bytes, 16)?;
    if width == 0 || height == 0 || width > 8_192 || height > 8_192 {
        return Err(INVALID_PAYLOAD);
    }
    let expected = usize::try_from(width)
        .ok()
        .and_then(|width| {
            usize::try_from(height)
                .ok()
                .and_then(|height| width.checked_mul(height))
        })
        .filter(|pixels| *pixels <= 64_000_000)
        .and_then(|pixels| pixels.checked_mul(4))
        .ok_or(INVALID_PAYLOAD)?;
    if bytes.len().checked_sub(RGBA_HEADER_BYTES) != Some(expected) {
        return Err(INVALID_PAYLOAD);
    }
    Ok(RgbaPayload {
        session_id: u64_le(bytes, 0)?,
        id: u32_le(bytes, 8)?,
        width,
        height,
        rgba: &bytes[RGBA_HEADER_BYTES..],
    })
}

/// The session id and the program-definition registration payload behind it.
/// The definition's own shape is checked at admission, by render-core's decoder.
pub(crate) fn parse_register_program(bytes: &[u8]) -> Result<(u64, &[u8]), &'static str> {
    if bytes.len() <= SESSION_HEADER_BYTES {
        return Err(INVALID_PAYLOAD);
    }
    Ok((u64_le(bytes, 0)?, &bytes[SESSION_HEADER_BYTES..]))
}

pub(crate) fn parse_apply_deltas(bytes: &[u8]) -> Result<(u64, &[u8]), &'static str> {
    if bytes.len() <= SESSION_HEADER_BYTES {
        return Err(INVALID_PAYLOAD);
    }
    Ok((u64_le(bytes, 0)?, &bytes[SESSION_HEADER_BYTES..]))
}

pub(crate) fn validate_settle_budget(
    max_frames: u32,
    max_wall_time_ms: f64,
) -> Result<(), &'static str> {
    if max_frames == 0
        || max_frames > 240
        || !max_wall_time_ms.is_finite()
        || max_wall_time_ms <= 0.0
        || max_wall_time_ms > 30_000.0
    {
        return Err(INVALID_PAYLOAD);
    }
    Ok(())
}

pub(crate) fn validate_resize(width: u32, height: u32) -> Result<(), &'static str> {
    if width == 0 || height == 0 || width > 8_192 || height > 8_192 {
        return Err(INVALID_PAYLOAD);
    }
    let pixels = u64::from(width)
        .checked_mul(u64::from(height))
        .ok_or(INVALID_PAYLOAD)?;
    if pixels > 64_000_000 {
        return Err(INVALID_PAYLOAD);
    }
    Ok(())
}

pub(crate) fn preflight_bulk_delta(bytes: &[u8]) -> Result<(), &'static str> {
    use render_core::delta::generated_layout_v2::{
        DELTA_MAGIC_BYTES, DELTA_V2_VERSION, HEADER_FLAG_BULK, HEADER_SIZE, OP_UPSERT,
        RECORD_TAG_V2_SIZE,
    };
    if bytes.len() < HEADER_SIZE || bytes[..4] != DELTA_MAGIC_BYTES {
        return Err(INVALID_PAYLOAD);
    }
    let version = u16::from_le_bytes(bytes[4..6].try_into().map_err(|_| INVALID_PAYLOAD)?);
    let count = u32::from_le_bytes(bytes[6..10].try_into().map_err(|_| INVALID_PAYLOAD)?);
    let flags = u16::from_le_bytes(bytes[10..12].try_into().map_err(|_| INVALID_PAYLOAD)?);
    if version != DELTA_V2_VERSION || flags != HEADER_FLAG_BULK || !(1..=10_000).contains(&count) {
        return Err(INVALID_PAYLOAD);
    }
    let mut cursor = HEADER_SIZE;
    for _ in 0..count {
        let tag_end = cursor
            .checked_add(RECORD_TAG_V2_SIZE)
            .ok_or(INVALID_PAYLOAD)?;
        let tag = bytes.get(cursor..tag_end).ok_or(INVALID_PAYLOAD)?;
        if tag[0] != OP_UPSERT {
            return Err(INVALID_PAYLOAD);
        }
        let body_len = usize::try_from(u32::from_le_bytes(
            tag[4..8].try_into().map_err(|_| INVALID_PAYLOAD)?,
        ))
        .map_err(|_| INVALID_PAYLOAD)?;
        cursor = tag_end.checked_add(body_len).ok_or(INVALID_PAYLOAD)?;
        if cursor > bytes.len() {
            return Err(INVALID_PAYLOAD);
        }
    }
    if cursor != bytes.len() {
        return Err(INVALID_PAYLOAD);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::Value;

    const FIXTURE: &str = include_str!("../../../fixtures/detached-renderer-wire-v2.json");

    fn fixture() -> Value {
        serde_json::from_str(FIXTURE).expect("valid shared fixture")
    }

    fn hex(value: &str) -> Vec<u8> {
        assert_eq!(value.len() % 2, 0);
        value
            .as_bytes()
            .chunks_exact(2)
            .map(|pair| u8::from_str_radix(std::str::from_utf8(pair).unwrap(), 16).unwrap())
            .collect()
    }

    #[test]
    fn shared_fixture_pins_commands_session_and_little_endian_headers() {
        let fixture = fixture();
        assert_eq!(fixture["version"].as_u64(), Some(WIRE_VERSION));
        let commands: Vec<&str> = fixture["commands"]
            .as_array()
            .unwrap()
            .iter()
            .map(|value| value.as_str().unwrap())
            .collect();
        assert_eq!(commands, COMMANDS);
        let session = fixture["session"]["decimal"].as_str().unwrap();
        assert_eq!(parse_session_id(session), Ok(0x0102_0304_0506_0708));
        assert_eq!(
            hex(fixture["session"]["littleEndianHex"].as_str().unwrap()),
            0x0102_0304_0506_0708_u64.to_le_bytes()
        );

        let font_bytes = hex(fixture["binary"]["registerFont"]["payloadHex"]
            .as_str()
            .unwrap());
        assert_eq!(
            fixture["binary"]["registerFont"]["headerBytes"],
            FONT_HEADER_BYTES
        );
        let font = parse_register_font(&font_bytes).unwrap();
        assert_eq!(font.session_id, 0x0102_0304_0506_0708);
        assert_eq!(font.family_id, 0x1122_3344);
        assert_eq!(font.face_id, 0x5566_7788);
        assert_eq!(font.weight, 700);
        assert_eq!(font.style, 1);
        assert_eq!(font.flags, 0);
        assert_eq!(font.bytes, &[0xaa, 0xbb, 0xcc]);

        let rgba_bytes = hex(fixture["binary"]["registerAssetRgba"]["payloadHex"]
            .as_str()
            .unwrap());
        assert_eq!(
            fixture["binary"]["registerAssetRgba"]["headerBytes"],
            RGBA_HEADER_BYTES
        );
        let rgba = parse_register_asset_rgba(&rgba_bytes).unwrap();
        assert_eq!((rgba.width, rgba.height), (2, 1));
        assert_eq!(rgba.rgba, &[1, 2, 3, 4, 5, 6, 7, 8]);

        let delta_bytes = hex(fixture["binary"]["applyDeltas"]["payloadHex"]
            .as_str()
            .unwrap());
        assert_eq!(
            fixture["binary"]["applyDeltas"]["headerBytes"],
            SESSION_HEADER_BYTES
        );
        let (session_id, delta) = parse_apply_deltas(&delta_bytes).unwrap();
        assert_eq!(session_id, 0x0102_0304_0506_0708);
        assert_eq!(preflight_bulk_delta(delta), Ok(()));
    }

    #[test]
    fn shared_fixture_pins_every_malformed_delta_limit_and_stable_error() {
        use crate::detached_renderer::registry::{
            BACKGROUND_UNREADY, CANCELLED, HOST_DEAD, INVALID_DRIVE_POLICY,
            INVALID_PAYLOAD as REGISTRY_INVALID_PAYLOAD, LIMIT, LOCAL_ALLOCATION, RESOURCE_BUSY,
            SESSION_CAP, SHUTDOWN, UNKNOWN_SESSION,
        };

        let fixture = fixture();
        let invalid = fixture["binary"]["applyDeltas"]["invalidBodyHex"]
            .as_object()
            .unwrap();
        let mut names = invalid.keys().map(String::as_str).collect::<Vec<_>>();
        names.sort_unstable();
        assert_eq!(
            names,
            [
                "extraFlag",
                "incremental",
                "missingFlag",
                "trailingByte",
                "truncatedBody",
                "truncatedTag",
                "wrongMagic",
                "wrongVersion",
                "zeroRecords",
            ]
        );
        for body in invalid.values() {
            assert_eq!(
                preflight_bulk_delta(&hex(body.as_str().unwrap())),
                Err(INVALID_PAYLOAD)
            );
        }

        assert_eq!(
            fixture["limits"],
            serde_json::json!({
                "combinedResourceEntries": { "accepted": 512, "rejected": 513 },
                "aggregateFontBytes": { "accepted": 67_108_864, "rejected": 67_108_865 },
                "aggregateRgbaPixels": { "accepted": 64_000_000, "rejected": 64_000_001 },
                "deltaRecords": { "accepted": [1, 10_000], "rejected": [0, 10_001] },
                "maxFrames": { "accepted": [1, 240], "rejected": [0, 241] },
                "maxWallTimeMs": {
                    "accepted": [0.000_001, 30_000],
                    "rejected": [-1, 0, 30_000.000_001]
                },
                "surfaceDimension": { "accepted": [1, 8_192], "rejected": [0, 8_193] },
                "surfacePixels": { "accepted": 64_000_000, "rejected": 64_000_001 },
                "viewportScale": {
                    "accepted": [0.000_001, 8],
                    "rejected": [-1, 0, 8.000_001]
                },
                "exportQuality": { "accepted": [1, 100], "rejected": [0, 101] },
                "viewportWorldDimension": {
                    "accepted": [0.000_001, 1_048_576],
                    "rejected": [0, 1_048_577]
                }
            })
        );
        assert_eq!(
            fixture["errors"],
            serde_json::json!({
                "invalidPayload": REGISTRY_INVALID_PAYLOAD,
                "hostDead": HOST_DEAD,
                "cancelled": CANCELLED,
                "backgroundUnready": BACKGROUND_UNREADY,
                "invalidDrivePolicy": INVALID_DRIVE_POLICY,
                "sessionCap": SESSION_CAP,
                "unknownSession": UNKNOWN_SESSION,
                "resourceBusy": RESOURCE_BUSY,
                "limit": LIMIT,
                "localAllocation": LOCAL_ALLOCATION,
                "shutdown": SHUTDOWN,
            })
        );
    }

    #[test]
    fn malformed_truncated_overflow_and_rgba_length_are_rejected() {
        let fixture = fixture();
        for invalid in fixture["session"]["invalidDecimal"].as_array().unwrap() {
            assert_eq!(
                parse_session_id(invalid.as_str().unwrap()),
                Err(INVALID_PAYLOAD)
            );
        }
        assert_eq!(parse_register_font(&[]), Err(INVALID_PAYLOAD));
        let mut font = vec![0; FONT_HEADER_BYTES + 1];
        font[0] = 1;
        font[16..20].copy_from_slice(&400_u32.to_le_bytes());
        font[20..24].copy_from_slice(&2_u32.to_le_bytes());
        assert_eq!(parse_register_font(&font), Err(INVALID_PAYLOAD));

        let mut rgba = vec![0; RGBA_HEADER_BYTES + 7];
        rgba[0] = 1;
        rgba[12..16].copy_from_slice(&2_u32.to_le_bytes());
        rgba[16..20].copy_from_slice(&1_u32.to_le_bytes());
        assert_eq!(parse_register_asset_rgba(&rgba), Err(INVALID_PAYLOAD));
        assert_eq!(
            parse_apply_deltas(&[1; SESSION_HEADER_BYTES]),
            Err(INVALID_PAYLOAD)
        );
    }
}
