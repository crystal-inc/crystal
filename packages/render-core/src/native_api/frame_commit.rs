//! FRAME-COMMIT decoding — one engine frame's ordered command log.
//!
//! WHY THIS WIRE EXISTS. The native host is message-based, and the render loop
//! arms a repaint on every message it handles, painting as soon as its queue
//! drains. The TS queue sends the next command only after the previous
//! round-trip settles, so the queue DOES drain between two commands of the same
//! frame — and a frame could be observed half-applied. At the end of a drag that
//! meant the committed transform had already advanced to the drop position while
//! the gesture overlay still carried the full drag delta: the node painted at
//! `target + delta` for one frame before snapping back (the "element disappears
//! and reappears on drop" report). Reversing the order does not help — it lands
//! on the START position instead. The frame has to arrive as ONE message.
//!
//! The WASM host needs no equivalent: its calls all land inside a single
//! synchronous JS tick that ends in `render()`, so no intermediate state is ever
//! observable there.
//!
//! WHY A COMMAND LOG, NOT A STATE SNAPSHOT. Replaying the exact call sequence
//! keeps the semantics byte-identical to the WASM path and leaves modifier
//! DIFFING in the TS bridge, which deliberately avoids re-sending unchanged
//! overlays (re-applying them every frame would re-dirty tiles at the committed
//! position — the ping-pong that bridge exists to prevent).
//!
//! LAYOUT (little-endian). A 12-byte header, then `record_count` records whose
//! framing (`tag u8 + pad u8×3 + body_len u32`) mirrors the scene-delta record
//! tag, so both wires read the same way:
//!
//! ```text
//!   header:  magic u32 'GLZF' | version u16 | record_count u16 | pad u32
//!   record:  tag u8 | pad u8×3 | body_len u32 | body[body_len]
//! ```
//!
//! The TS encoder lives in `apps/native/src/host/tauriRenderCoreHost.ts`; the
//! `frame_commit_parity` guard test fails if the two sides' tags drift.

use crate::render::RenderState;

/// `'GLZF'` read as a little-endian u32 — the frame magic.
pub(crate) const FRAME_MAGIC: u32 = 0x465a_4c47;

/// The only wire version this decoder accepts.
pub(crate) const FRAME_VERSION: u16 = 1;

/// Header bytes before the first record.
const FRAME_HEADER_SIZE: usize = 12;

/// Per-record tag bytes before the body (`tag u8 + pad u8×3 + body_len u32`).
const FRAME_RECORD_TAG_SIZE: usize = 8;

// Record tags. Mirrored by the TS encoder's `FRAME_RECORD` — keep in lockstep.
pub(crate) const TAG_APPLY_DELTAS: u8 = 1;
pub(crate) const TAG_SET_VIEWPORT: u8 = 2;
pub(crate) const TAG_SET_CHROME: u8 = 3;
pub(crate) const TAG_SET_BACKGROUND: u8 = 4;
pub(crate) const TAG_SET_MODIFIER: u8 = 5;
pub(crate) const TAG_SET_MODIFIER_BOX: u8 = 6;
pub(crate) const TAG_SET_MODIFIER_CORNER: u8 = 7;
pub(crate) const TAG_CLEAN_MODIFIERS: u8 = 8;

/// Rejection codes, deliberately disjoint from the delta status codes
/// (`-1..=-8`) so a caller can tell "the FRAME was malformed" from "the delta
/// inside it was rejected".
pub(crate) const FRAME_ERR_MAGIC: i32 = -20;
pub(crate) const FRAME_ERR_VERSION: i32 = -21;
pub(crate) const FRAME_ERR_TRUNCATED: i32 = -22;
pub(crate) const FRAME_ERR_UNKNOWN_TAG: i32 = -23;
pub(crate) const FRAME_ERR_BODY_LEN: i32 = -24;

fn u16_at(buf: &[u8], off: usize) -> u16 {
    u16::from_le_bytes([buf[off], buf[off + 1]])
}

fn u32_at(buf: &[u8], off: usize) -> u32 {
    u32::from_le_bytes([buf[off], buf[off + 1], buf[off + 2], buf[off + 3]])
}

fn f32_at(buf: &[u8], off: usize) -> f32 {
    f32::from_le_bytes([buf[off], buf[off + 1], buf[off + 2], buf[off + 3]])
}

/// Apply one frame's records to `state`, in order.
///
/// # Returns
/// * `0` — the whole frame applied and every delta inside it was accepted.
/// * a NEGATIVE delta status (`-1..=-8`) — the FIRST delta record the scene
///   mirror rejected. Later records still apply (the frame is a log, and the
///   remaining camera/chrome pushes are independent of the rejected delta), so
///   the caller gets the same "one status per delta push" contract the
///   unbatched `apply_deltas` had, and its recovery ladder re-BULKs as before.
/// * `FRAME_ERR_*` — the frame itself was malformed; NOTHING is applied. A
///   garbage buffer must not leave the mirror half-updated, so the whole buffer
///   is validated (`validate`) before a single record touches `state`.
pub(crate) fn apply_frame(state: &mut RenderState, buf: &[u8]) -> i32 {
    if let Err(code) = validate(buf) {
        return code;
    }

    let mut first_delta_error = 0i32;
    for (tag, body) in Records::new(buf) {
        match tag {
            TAG_APPLY_DELTAS => {
                let code = state.apply_deltas(body);
                if code < 0 && first_delta_error == 0 {
                    first_delta_error = code;
                }
            }
            TAG_SET_VIEWPORT => state.set_viewport(
                f32_at(body, 0),
                f32_at(body, 4),
                f32_at(body, 8),
                f32_at(body, 12),
                f32_at(body, 16),
                f32_at(body, 20),
            ),
            TAG_SET_CHROME => state.set_chrome(body),
            TAG_SET_BACKGROUND => {
                state.set_background(u32_at(body, 0), u32_at(body, 4), u32_at(body, 8) as u8)
            }
            TAG_SET_MODIFIER => {
                state.set_modifier(u32_at(body, 0), f32_at(body, 4), f32_at(body, 8))
            }
            TAG_SET_MODIFIER_BOX => {
                let a = modifier_box_args(body);
                state.set_modifier_box(a.id, a.x, a.y, a.w, a.h, a.rotation, a.skew, a.flip)
            }
            TAG_SET_MODIFIER_CORNER => state.set_modifier_corner(
                u32_at(body, 0),
                [
                    f32_at(body, 4),
                    f32_at(body, 8),
                    f32_at(body, 12),
                    f32_at(body, 16),
                ],
            ),
            TAG_CLEAN_MODIFIERS => state.clean_modifiers(),
            // `validate` already rejected unknown tags.
            _ => unreachable!("validate accepted an unknown tag"),
        }
    }
    first_delta_error
}

/// One `TAG_SET_MODIFIER_BOX` body, decoded.
///
/// WIRE: `u32 id | u32 flipHorizontal | f32 x, y, w, h, rotation, skew`. The
/// mirror bit rides in the u32 run beside the id because the wire has no bool,
/// which keeps the body two naturally-aligned scalar runs rather than a float
/// standing in for a flag. The TS encoder is
/// `apps/native/src/host/tauriRenderCoreHost.ts::setModifierBox`; both sides
/// pin these offsets by test.
///
/// Extracted from the match arm so the byte layout is testable without a
/// `RenderState` (which needs a live GPU surface).
pub(crate) struct ModifierBoxArgs {
    pub id: u32,
    pub x: f32,
    pub y: f32,
    pub w: f32,
    pub h: f32,
    pub rotation: f32,
    pub skew: f32,
    pub flip: bool,
}

/// Decode a `TAG_SET_MODIFIER_BOX` body. `body` is already length-validated by
/// [`validate`] against `fixed_body_len`.
pub(crate) fn modifier_box_args(body: &[u8]) -> ModifierBoxArgs {
    ModifierBoxArgs {
        id: u32_at(body, 0),
        flip: u32_at(body, 4) != 0,
        x: f32_at(body, 8),
        y: f32_at(body, 12),
        w: f32_at(body, 16),
        h: f32_at(body, 20),
        rotation: f32_at(body, 24),
        skew: f32_at(body, 28),
    }
}

/// The exact body length a fixed-size record must carry, or `None` when the tag
/// takes a variable-length body (the delta and chrome blobs).
fn fixed_body_len(tag: u8) -> Option<usize> {
    match tag {
        TAG_SET_VIEWPORT => Some(24),        // 6 × f32
        TAG_SET_BACKGROUND => Some(12),      // 3 × u32
        TAG_SET_MODIFIER => Some(12),        // u32 id + 2 × f32
        TAG_SET_MODIFIER_BOX => Some(32),    // u32 id + u32 flip + 6 × f32
        TAG_SET_MODIFIER_CORNER => Some(20), // u32 id + 4 × f32
        TAG_CLEAN_MODIFIERS => Some(0),
        _ => None,
    }
}

/// Validate header + every record's framing BEFORE anything is applied, so a
/// malformed buffer is a clean rejection rather than a half-applied frame.
fn validate(buf: &[u8]) -> Result<(), i32> {
    if buf.len() < FRAME_HEADER_SIZE {
        return Err(FRAME_ERR_TRUNCATED);
    }
    if u32_at(buf, 0) != FRAME_MAGIC {
        return Err(FRAME_ERR_MAGIC);
    }
    if u16_at(buf, 4) != FRAME_VERSION {
        return Err(FRAME_ERR_VERSION);
    }
    let count = u16_at(buf, 6) as usize;
    let mut off = FRAME_HEADER_SIZE;
    for _ in 0..count {
        if off + FRAME_RECORD_TAG_SIZE > buf.len() {
            return Err(FRAME_ERR_TRUNCATED);
        }
        let tag = buf[off];
        let body_len = u32_at(buf, off + 4) as usize;
        if !matches!(
            tag,
            TAG_APPLY_DELTAS
                | TAG_SET_VIEWPORT
                | TAG_SET_CHROME
                | TAG_SET_BACKGROUND
                | TAG_SET_MODIFIER
                | TAG_SET_MODIFIER_BOX
                | TAG_SET_MODIFIER_CORNER
                | TAG_CLEAN_MODIFIERS
        ) {
            return Err(FRAME_ERR_UNKNOWN_TAG);
        }
        if let Some(expected) = fixed_body_len(tag) {
            if body_len != expected {
                return Err(FRAME_ERR_BODY_LEN);
            }
        }
        let next = off
            .checked_add(FRAME_RECORD_TAG_SIZE)
            .and_then(|o| o.checked_add(body_len))
            .ok_or(FRAME_ERR_TRUNCATED)?;
        if next > buf.len() {
            return Err(FRAME_ERR_TRUNCATED);
        }
        off = next;
    }
    Ok(())
}

/// Iterator over `(tag, body)` of a VALIDATED buffer.
struct Records<'a> {
    buf: &'a [u8],
    off: usize,
    left: usize,
}

impl<'a> Records<'a> {
    fn new(buf: &'a [u8]) -> Self {
        Records {
            buf,
            off: FRAME_HEADER_SIZE,
            left: u16_at(buf, 6) as usize,
        }
    }
}

impl<'a> Iterator for Records<'a> {
    type Item = (u8, &'a [u8]);

    fn next(&mut self) -> Option<Self::Item> {
        if self.left == 0 {
            return None;
        }
        self.left -= 1;
        let tag = self.buf[self.off];
        let body_len = u32_at(self.buf, self.off + 4) as usize;
        let start = self.off + FRAME_RECORD_TAG_SIZE;
        self.off = start + body_len;
        Some((tag, &self.buf[start..self.off]))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Build a frame buffer from `(tag, body)` pairs.
    fn frame(records: &[(u8, Vec<u8>)]) -> Vec<u8> {
        let mut out = Vec::new();
        out.extend_from_slice(&FRAME_MAGIC.to_le_bytes());
        out.extend_from_slice(&FRAME_VERSION.to_le_bytes());
        out.extend_from_slice(&(records.len() as u16).to_le_bytes());
        out.extend_from_slice(&0u32.to_le_bytes()); // reserved pad
        for (tag, body) in records {
            out.push(*tag);
            out.extend_from_slice(&[0, 0, 0]);
            out.extend_from_slice(&(body.len() as u32).to_le_bytes());
            out.extend_from_slice(body);
        }
        out
    }

    fn viewport_body() -> Vec<u8> {
        [1.0f32, 2.0, 3.0, 800.0, 600.0, 2.0]
            .iter()
            .flat_map(|v| v.to_le_bytes())
            .collect()
    }

    #[test]
    fn records_are_yielded_in_order_with_their_bodies() {
        let buf = frame(&[
            (TAG_APPLY_DELTAS, vec![9, 9, 9]),
            (TAG_SET_VIEWPORT, viewport_body()),
            (TAG_CLEAN_MODIFIERS, vec![]),
        ]);
        validate(&buf).expect("well-formed");
        let seen: Vec<(u8, usize)> = Records::new(&buf).map(|(t, b)| (t, b.len())).collect();
        assert_eq!(
            seen,
            vec![
                (TAG_APPLY_DELTAS, 3),
                (TAG_SET_VIEWPORT, 24),
                (TAG_CLEAN_MODIFIERS, 0)
            ]
        );
    }

    /// The modifier-box body is the one record carrying a BOOL, and its layout
    /// is the TS encoder's (`withHeader([id, flip], f32Body([x, y, w, h,
    /// rotation, skew]))`). Every field is given a distinct value so a swapped
    /// pair of offsets cannot pass, and the flip is read from the u32 slot
    /// rather than from a float.
    #[test]
    fn a_modifier_box_body_decodes_the_documented_offsets() {
        let mut body = Vec::new();
        body.extend_from_slice(&42u32.to_le_bytes()); // id
        body.extend_from_slice(&1u32.to_le_bytes()); // flipHorizontal
        for v in [1.5f32, -2.5, 30.0, 40.0, 33.0, -24.0] {
            body.extend_from_slice(&v.to_le_bytes());
        }
        assert_eq!(body.len(), fixed_body_len(TAG_SET_MODIFIER_BOX).unwrap());

        let a = modifier_box_args(&body);
        assert_eq!(
            (a.id, a.x, a.y, a.w, a.h, a.rotation, a.skew, a.flip),
            (42, 1.5, -2.5, 30.0, 40.0, 33.0, -24.0, true)
        );

        // A zero in the flip slot is no mirror — the bit is the only thing that
        // slot means.
        body[4..8].copy_from_slice(&0u32.to_le_bytes());
        assert!(!modifier_box_args(&body).flip);
    }

    /// A body one field short must be rejected BEFORE anything is applied —
    /// `modifier_box_args` reads a fixed 32 bytes and would otherwise walk into
    /// the next record.
    #[test]
    fn rejects_a_modifier_box_body_missing_the_shear_and_mirror_fields() {
        let buf = frame(&[(TAG_SET_MODIFIER_BOX, vec![0; 24])]);
        assert_eq!(validate(&buf), Err(FRAME_ERR_BODY_LEN));
    }

    #[test]
    fn rejects_a_bad_magic() {
        let mut buf = frame(&[(TAG_CLEAN_MODIFIERS, vec![])]);
        buf[0] ^= 0xff;
        assert_eq!(validate(&buf), Err(FRAME_ERR_MAGIC));
    }

    #[test]
    fn rejects_an_unknown_version() {
        let mut buf = frame(&[(TAG_CLEAN_MODIFIERS, vec![])]);
        buf[4] = 99;
        assert_eq!(validate(&buf), Err(FRAME_ERR_VERSION));
    }

    #[test]
    fn rejects_an_unknown_tag() {
        let buf = frame(&[(200, vec![])]);
        assert_eq!(validate(&buf), Err(FRAME_ERR_UNKNOWN_TAG));
    }

    #[test]
    fn rejects_a_fixed_record_whose_body_len_is_wrong() {
        // A viewport record must carry exactly 6 f32 — a short body would make
        // `f32_at` read past its own record into the next one.
        let buf = frame(&[(TAG_SET_VIEWPORT, vec![0; 20])]);
        assert_eq!(validate(&buf), Err(FRAME_ERR_BODY_LEN));
    }

    #[test]
    fn rejects_a_record_body_running_past_the_buffer() {
        let mut buf = frame(&[(TAG_APPLY_DELTAS, vec![1, 2, 3])]);
        // Claim a 999-byte body the buffer does not have.
        let len_off = FRAME_HEADER_SIZE + 4;
        buf[len_off..len_off + 4].copy_from_slice(&999u32.to_le_bytes());
        assert_eq!(validate(&buf), Err(FRAME_ERR_TRUNCATED));
    }

    #[test]
    fn rejects_a_truncated_header() {
        assert_eq!(validate(&[0, 1, 2]), Err(FRAME_ERR_TRUNCATED));
    }

    #[test]
    fn rejects_a_count_larger_than_the_records_present() {
        let mut buf = frame(&[(TAG_CLEAN_MODIFIERS, vec![])]);
        buf[6..8].copy_from_slice(&5u16.to_le_bytes()); // claim 5 records
        assert_eq!(validate(&buf), Err(FRAME_ERR_TRUNCATED));
    }

    #[test]
    fn accepts_an_empty_frame() {
        assert!(validate(&frame(&[])).is_ok());
        assert_eq!(Records::new(&frame(&[])).count(), 0);
    }
}
