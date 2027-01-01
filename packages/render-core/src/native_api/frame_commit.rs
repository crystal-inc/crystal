//! FRAME-COMMIT decoding: one engine frame's ordered command log.
//!
//! WHY THIS WIRE EXISTS. The native host is message-based, and the render loop
//! arms a repaint on every message it handles, painting as soon as its queue
//! drains. The TS queue sends the next command only after the previous
//! round-trip settles, so the queue DOES drain between two commands of the same
//! frame, and a frame could be observed half-applied. At the end of a drag that
//! meant the committed transform had already advanced to the drop position while
//! the gesture overlay still carried the full drag delta: the node painted at
//! `target + delta` for one frame before snapping back (the "element disappears
//! and reappears on drop" report). Reversing the order does not help. It lands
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
//! position: the ping-pong that bridge exists to prevent).
//!
//! LAYOUT (little-endian). A 12-byte header, then `record_count` records whose
//! framing (`tag u8 + pad u8×3 + body_len u32`) mirrors the scene-delta record
//! tag, so both wires read the same way:
//!
//! ```text
//!   header:  magic u32 'GLZF' | version u16 | record_count u16 | context_len u32
//!   context: compact profiler context bytes (v2 only)
//!   record:  tag u8 | pad u8×3 | body_len u32 | body[body_len]
//! ```
//!
//! The TS encoder lives in `apps/native/src/host/tauriRenderCoreHost.ts`; the
//! `frame_commit_parity` guard test fails if the two sides' tags drift.

use crate::render::RenderState;
use crate::trace::generated_schema_v2::decode_compact_frame_context_v2;
#[cfg(any(debug_assertions, feature = "input-presentation-probe"))]
use crate::trace::generated_schema_v2::CompactFrameContextV2;

#[cfg(feature = "blood")]
#[path = "frame_commit_blood.rs"]
mod blood_commit;
#[cfg(feature = "blood")]
pub(crate) use blood_commit::apply_validated_frame;
#[cfg(feature = "blood")]
pub use blood_commit::decode_frame;

/// `'GLZF'` read as a little-endian u32: the frame magic.
pub const FRAME_MAGIC: u32 = 0x465a_4c47;

/// The causal frame wire emitted once a compact context is available.
#[cfg(not(feature = "blood"))]
pub(crate) const FRAME_VERSION: u16 = 2;
#[cfg(any(test, not(feature = "blood")))]
pub(crate) const FRAME_VERSION_V1: u16 = 1;

/// Header bytes before the first record.
const FRAME_HEADER_SIZE: usize = 12;

/// Per-record tag bytes before the body (`tag u8 + pad u8×3 + body_len u32`).
const FRAME_RECORD_TAG_SIZE: usize = 8;

// Record tags. Mirrored by the TS encoder's `FRAME_RECORD`: keep in lockstep.
pub(crate) const TAG_APPLY_DELTAS: u8 = 1;
pub(crate) const TAG_SET_VIEWPORT: u8 = 2;
pub(crate) const TAG_SET_CHROME: u8 = 3;
pub(crate) const TAG_SET_BACKGROUND: u8 = 4;
pub(crate) const TAG_SET_MODIFIER: u8 = 5;
pub(crate) const TAG_SET_MODIFIER_BOX: u8 = 6;
pub(crate) const TAG_SET_MODIFIER_CORNER: u8 = 7;
pub(crate) const TAG_CLEAN_MODIFIERS: u8 = 8;
pub(crate) const TAG_SET_MODIFIER_GROUP: u8 = 9;
pub(crate) const TAG_UPDATE_MODIFIER_GROUP: u8 = 10;
pub(crate) const TAG_SET_PROGRAM_POINTER: u8 = 11;

/// Rejection codes, deliberately disjoint from the delta status codes
/// (`-1..=-8`) so a caller can tell "the FRAME was malformed" from "the delta
/// inside it was rejected".
pub const FRAME_ERR_MAGIC: i32 = -20;
pub const FRAME_ERR_VERSION: i32 = -21;
pub const FRAME_ERR_TRUNCATED: i32 = -22;
pub const FRAME_ERR_UNKNOWN_TAG: i32 = -23;
pub const FRAME_ERR_BODY_LEN: i32 = -24;
pub const FRAME_ERR_CONTEXT: i32 = -25;

#[derive(Debug)]
pub struct DecodedFrameCommit<'a> {
    #[cfg(any(debug_assertions, feature = "input-presentation-probe"))]
    pub context: Option<CompactFrameContextV2>,
    pub records: Records<'a>,
}

impl DecodedFrameCommit<'_> {
    pub(crate) fn replaces_scene(&self) -> bool {
        self.records.clone().any(|(tag, body)| {
            tag == TAG_APPLY_DELTAS && crate::scene::apply_delta_v2::replaces_scene(body)
        })
    }
}

#[cfg(not(feature = "blood"))]
fn u16_at(buf: &[u8], off: usize) -> u16 {
    u16::from_le_bytes([buf[off], buf[off + 1]])
}

fn u32_at(buf: &[u8], off: usize) -> u32 {
    u32::from_le_bytes([buf[off], buf[off + 1], buf[off + 2], buf[off + 3]])
}

#[cfg(any(test, not(feature = "blood")))]
fn f32_at(buf: &[u8], off: usize) -> f32 {
    f32::from_le_bytes([buf[off], buf[off + 1], buf[off + 2], buf[off + 3]])
}

/// Apply one validated frame's records to `state`, in order.
///
/// # Returns
/// * `0`: the whole frame applied and every delta inside it was accepted.
/// * a NEGATIVE delta status (`-1..=-8`): the FIRST delta record the scene
///   mirror rejected. Later records still apply (the frame is a log, and the
///   remaining camera/chrome pushes are independent of the rejected delta), so
///   the caller gets the same "one status per delta push" contract the
///   unbatched `apply_deltas` had, and its recovery ladder re-BULKs as before.
///
/// `RenderHost` first accepts the whole owned buffer with [`decode_frame`], so
/// malformed frames return `FRAME_ERR_*` before this is enqueued and cannot
/// touch `RenderState`. Re-walking framing on the render thread would double
/// production frame parsing for no safety gain.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "blood", repr(C))]
pub(crate) struct AppliedFrame {
    pub status: i32,
    pub visual_changed: bool,
}

#[cfg(any(test, not(feature = "blood")))]
impl AppliedFrame {
    pub fn identity_eligible(self) -> bool {
        self.status == 0 && self.visual_changed
    }
}

#[cfg(any(test, not(feature = "blood")))]
trait FrameMutationTarget {
    fn apply_deltas(&mut self, body: &[u8]) -> (i32, bool);
    fn set_viewport(
        &mut self,
        values: [f32; 6],
        activation: u64,
        intent: u64,
        event_ms: Option<f64>,
    ) -> bool;
    fn set_chrome(&mut self, body: &[u8]) -> bool;
    fn set_background(&mut self, bg: u32, dot: u32, pattern: u8) -> bool;
    fn set_modifier(&mut self, id: u32, tx: f32, ty: f32) -> bool;
    fn set_modifier_group(&mut self, ids: &[u32], tx: f32, ty: f32) -> bool;
    fn update_modifier_group(&mut self, tx: f32, ty: f32) -> bool;
    fn set_modifier_box(&mut self, args: ModifierBoxArgs) -> bool;
    fn set_modifier_corner(&mut self, id: u32, radii: [f32; 4]) -> bool;
    fn clean_modifiers(&mut self) -> bool;
    fn set_program_pointer(&mut self, world_x: f32, world_y: f32, flags: u32) -> bool;
}

#[cfg(not(feature = "blood"))]
impl FrameMutationTarget for RenderState {
    fn apply_deltas(&mut self, body: &[u8]) -> (i32, bool) {
        self.apply_deltas_with_change(body)
    }

    fn set_viewport(
        &mut self,
        values: [f32; 6],
        activation: u64,
        intent: u64,
        event_ms: Option<f64>,
    ) -> bool {
        self.set_frame_viewport(values, activation, intent, event_ms)
    }

    fn set_chrome(&mut self, body: &[u8]) -> bool {
        self.set_chrome(body)
    }

    fn set_background(&mut self, bg: u32, dot: u32, pattern: u8) -> bool {
        self.set_background(bg, dot, pattern)
    }

    fn set_modifier(&mut self, id: u32, tx: f32, ty: f32) -> bool {
        self.set_modifier(id, tx, ty)
    }

    fn set_modifier_group(&mut self, ids: &[u32], tx: f32, ty: f32) -> bool {
        self.set_modifier_group(ids, tx, ty)
    }

    fn update_modifier_group(&mut self, tx: f32, ty: f32) -> bool {
        self.update_modifier_group(tx, ty)
    }

    fn set_modifier_box(&mut self, args: ModifierBoxArgs) -> bool {
        self.set_modifier_box(
            args.id,
            args.x,
            args.y,
            args.w,
            args.h,
            args.rotation,
            args.skew,
            args.flip,
        )
    }

    fn set_modifier_corner(&mut self, id: u32, radii: [f32; 4]) -> bool {
        self.set_modifier_corner(id, radii)
    }

    fn clean_modifiers(&mut self) -> bool {
        self.clean_modifiers()
    }

    fn set_program_pointer(&mut self, world_x: f32, world_y: f32, flags: u32) -> bool {
        self.set_program_pointer(world_x, world_y, flags)
    }
}

#[cfg(not(feature = "blood"))]
pub(crate) fn apply_validated_frame(state: &mut RenderState, buf: &[u8]) -> AppliedFrame {
    #[cfg(debug_assertions)]
    let _scope = crate::diagnostics::functions::Scope::enter(
        crate::diagnostics::functions::Function::FrameCommit,
    );
    let context_len = u32_at(buf, 8) as usize;
    let records_offset = FRAME_HEADER_SIZE + context_len;
    let record_count = u16_at(buf, 6) as usize;
    apply_records(state, Records::new(buf, records_offset, record_count))
}

#[cfg(any(test, not(feature = "blood")))]
fn apply_records(state: &mut impl FrameMutationTarget, records: Records<'_>) -> AppliedFrame {
    #[cfg(debug_assertions)]
    let _scope = crate::diagnostics::functions::Scope::enter(
        crate::diagnostics::functions::Function::FrameRecords,
    );
    let mut first_delta_error = 0i32;
    let mut visual_changed = false;
    for (tag, body) in records {
        let changed = match tag {
            TAG_APPLY_DELTAS => {
                let (code, changed) = state.apply_deltas(body);
                if code < 0 && first_delta_error == 0 {
                    first_delta_error = code;
                }
                changed
            }
            TAG_SET_VIEWPORT => state.set_viewport(
                std::array::from_fn(|index| f32_at(body, index * 4)),
                body.get(40..48)
                    .map_or(0, |bytes| u64::from_le_bytes(bytes.try_into().unwrap())),
                body.get(24..32)
                    .map_or(0, |bytes| u64::from_le_bytes(bytes.try_into().unwrap())),
                body.get(32..40)
                    .map(|bytes| f64::from_le_bytes(bytes.try_into().unwrap()))
                    .filter(|time| time.is_finite() && *time > 0.),
            ),
            TAG_SET_CHROME => state.set_chrome(body),
            TAG_SET_BACKGROUND => {
                state.set_background(u32_at(body, 0), u32_at(body, 4), u32_at(body, 8) as u8)
            }
            TAG_SET_MODIFIER => {
                state.set_modifier(u32_at(body, 0), f32_at(body, 4), f32_at(body, 8))
            }
            TAG_SET_MODIFIER_GROUP => {
                let count = u32_at(body, 0) as usize;
                let ids = (0..count)
                    .map(|index| u32_at(body, 12 + index * 4))
                    .collect::<Vec<_>>();
                state.set_modifier_group(&ids, f32_at(body, 4), f32_at(body, 8))
            }
            TAG_UPDATE_MODIFIER_GROUP => {
                state.update_modifier_group(f32_at(body, 0), f32_at(body, 4))
            }
            TAG_SET_MODIFIER_BOX => state.set_modifier_box(modifier_box_args(body)),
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
            TAG_SET_PROGRAM_POINTER => {
                state.set_program_pointer(f32_at(body, 0), f32_at(body, 4), u32_at(body, 8))
            }
            // `validate` already rejected unknown tags.
            _ => unreachable!("validate accepted an unknown tag"),
        };
        visual_changed |= changed;
    }
    AppliedFrame {
        status: first_delta_error,
        visual_changed,
    }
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
#[derive(Clone, Copy)]
#[cfg(any(test, not(feature = "blood")))]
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
#[cfg(any(test, not(feature = "blood")))]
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
#[cfg(any(test, not(feature = "blood")))]
fn fixed_body_len(tag: u8) -> Option<usize> {
    match tag {
        TAG_SET_BACKGROUND => Some(12),      // 3 × u32
        TAG_SET_MODIFIER => Some(12),        // u32 id + 2 × f32
        TAG_SET_MODIFIER_BOX => Some(32),    // u32 id + u32 flip + 6 × f32
        TAG_SET_MODIFIER_CORNER => Some(20), // u32 id + 4 × f32
        TAG_CLEAN_MODIFIERS => Some(0),
        TAG_UPDATE_MODIFIER_GROUP => Some(8), // 2 × f32
        TAG_SET_PROGRAM_POINTER => Some(12),  // 2 × f32 world + u32 flags
        _ => None,
    }
}

/// Validate header + every record's framing BEFORE anything is applied, so a
/// malformed buffer is a clean rejection rather than a half-applied frame.
#[cfg(not(feature = "blood"))]
pub fn decode_frame(buf: &[u8]) -> Result<DecodedFrameCommit<'_>, i32> {
    if buf.len() < FRAME_HEADER_SIZE {
        return Err(FRAME_ERR_TRUNCATED);
    }
    if u32_at(buf, 0) != FRAME_MAGIC {
        return Err(FRAME_ERR_MAGIC);
    }
    let version = u16_at(buf, 4);
    let count = u16_at(buf, 6) as usize;
    let context_len = u32_at(buf, 8) as usize;
    let context_end = FRAME_HEADER_SIZE
        .checked_add(context_len)
        .ok_or(FRAME_ERR_CONTEXT)?;
    if context_end > buf.len() {
        return Err(FRAME_ERR_CONTEXT);
    }
    let _context = match version {
        FRAME_VERSION_V1 if context_len == 0 => None,
        FRAME_VERSION_V1 => return Err(FRAME_ERR_CONTEXT),
        FRAME_VERSION if context_len > 0 => Some(
            decode_compact_frame_context_v2(&buf[FRAME_HEADER_SIZE..context_end])
                .map_err(|_| FRAME_ERR_CONTEXT)?,
        ),
        FRAME_VERSION => return Err(FRAME_ERR_CONTEXT),
        _ => return Err(FRAME_ERR_VERSION),
    };
    let mut off = context_end;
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
                | TAG_SET_MODIFIER_GROUP
                | TAG_UPDATE_MODIFIER_GROUP
                | TAG_SET_PROGRAM_POINTER
        ) {
            return Err(FRAME_ERR_UNKNOWN_TAG);
        }
        if let Some(expected) = fixed_body_len(tag) {
            if body_len != expected {
                return Err(FRAME_ERR_BODY_LEN);
            }
        } else if tag == TAG_SET_VIEWPORT {
            // 6 × f32, optionally followed by intent u64, event time f64 and activation u64.
            if !matches!(body_len, 24 | 48) {
                return Err(FRAME_ERR_BODY_LEN);
            }
        } else if tag == TAG_SET_MODIFIER_GROUP {
            if body_len < 16 || !(body_len - 12).is_multiple_of(4) {
                return Err(FRAME_ERR_BODY_LEN);
            }
            let body_start = off + FRAME_RECORD_TAG_SIZE;
            if buf.len() - body_start < 4 {
                return Err(FRAME_ERR_TRUNCATED);
            }
            let count = u32_at(buf, body_start) as usize;
            if body_len != 12 + count.saturating_mul(4) {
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
    if off != buf.len() {
        return Err(FRAME_ERR_TRUNCATED);
    }
    Ok(DecodedFrameCommit {
        #[cfg(any(debug_assertions, feature = "input-presentation-probe"))]
        context: _context,
        records: Records::new(buf, context_end, count),
    })
}

pub fn decode_frame_commit(buf: &[u8]) -> Result<DecodedFrameCommit<'_>, i32> {
    decode_frame(buf)
}

/// Iterator over `(tag, body)` of a VALIDATED buffer.
#[derive(Clone, Debug)]
pub struct Records<'a> {
    buf: &'a [u8],
    off: usize,
    left: usize,
}

impl<'a> Records<'a> {
    fn new(buf: &'a [u8], off: usize, left: usize) -> Self {
        Records { buf, off, left }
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

    #[derive(Default)]
    struct FakeMutationTarget {
        delta_status: i32,
        changed: bool,
        viewport: Option<([f32; 6], u64, u64, Option<f64>)>,
        pointer: Option<(f32, f32, u32)>,
    }

    impl FrameMutationTarget for FakeMutationTarget {
        fn apply_deltas(&mut self, _body: &[u8]) -> (i32, bool) {
            (self.delta_status, self.changed && self.delta_status == 0)
        }

        fn set_viewport(
            &mut self,
            values: [f32; 6],
            activation: u64,
            intent: u64,
            event_ms: Option<f64>,
        ) -> bool {
            self.viewport = Some((values, activation, intent, event_ms));
            self.changed
        }

        fn set_chrome(&mut self, _body: &[u8]) -> bool {
            self.changed
        }

        fn set_background(&mut self, _bg: u32, _dot: u32, _pattern: u8) -> bool {
            self.changed
        }

        fn set_modifier(&mut self, _id: u32, _tx: f32, _ty: f32) -> bool {
            self.changed
        }

        fn set_modifier_group(&mut self, _ids: &[u32], _tx: f32, _ty: f32) -> bool {
            self.changed
        }

        fn update_modifier_group(&mut self, _tx: f32, _ty: f32) -> bool {
            self.changed
        }

        fn set_modifier_box(&mut self, _args: ModifierBoxArgs) -> bool {
            self.changed
        }

        fn set_modifier_corner(&mut self, _id: u32, _radii: [f32; 4]) -> bool {
            self.changed
        }

        fn clean_modifiers(&mut self) -> bool {
            self.changed
        }

        fn set_program_pointer(&mut self, world_x: f32, world_y: f32, flags: u32) -> bool {
            self.pointer = Some((world_x, world_y, flags));
            self.changed
        }
    }

    /// Build a frame buffer from `(tag, body)` pairs.
    fn frame(records: &[(u8, Vec<u8>)]) -> Vec<u8> {
        let mut out = Vec::new();
        out.extend_from_slice(&FRAME_MAGIC.to_le_bytes());
        out.extend_from_slice(&FRAME_VERSION_V1.to_le_bytes());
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
    fn validates_a_sequenced_viewport_alongside_other_records() {
        let intent = u64::from(u32::MAX) + 2;
        let mut body = viewport_body();
        body.extend_from_slice(&intent.to_le_bytes());
        body.extend_from_slice(&42.25_f64.to_le_bytes());
        body.extend_from_slice(&9_u64.to_le_bytes());
        let buf = frame(&[(TAG_SET_VIEWPORT, body), (TAG_CLEAN_MODIFIERS, vec![])]);
        let decoded = decode_frame(&buf).expect("valid sequenced viewport");
        let mut state = FakeMutationTarget::default();
        apply_records(&mut state, decoded.records);
        assert_eq!(
            state.viewport,
            Some(([1., 2., 3., 800., 600., 2.], 9, intent, Some(42.25)))
        );
    }

    #[test]
    fn records_are_yielded_in_order_with_their_bodies() {
        let buf = frame(&[
            (TAG_APPLY_DELTAS, vec![9, 9, 9]),
            (TAG_SET_VIEWPORT, viewport_body()),
            (TAG_CLEAN_MODIFIERS, vec![]),
        ]);
        let seen: Vec<(u8, usize)> = decode_frame(&buf)
            .expect("well-formed")
            .records
            .map(|(t, b)| (t, b.len()))
            .collect();
        assert_eq!(
            seen,
            vec![
                (TAG_APPLY_DELTAS, 3),
                (TAG_SET_VIEWPORT, 24),
                (TAG_CLEAN_MODIFIERS, 0)
            ]
        );
    }

    #[test]
    fn a_program_pointer_record_carries_world_xy_and_flags() {
        let mut body = Vec::new();
        body.extend_from_slice(&12.5f32.to_le_bytes());
        body.extend_from_slice(&(-3.0f32).to_le_bytes());
        body.extend_from_slice(&3u32.to_le_bytes());
        let buf = frame(&[(TAG_SET_PROGRAM_POINTER, body)]);
        let decoded = decode_frame(&buf).expect("well-formed");
        let mut target = FakeMutationTarget::default();
        apply_records(&mut target, decoded.records);
        assert_eq!(target.pointer, Some((12.5, -3.0, 3)));
        assert_eq!(
            decode_frame(&frame(&[(TAG_SET_PROGRAM_POINTER, vec![0; 8])])).unwrap_err(),
            FRAME_ERR_BODY_LEN
        );
    }

    #[test]
    fn shared_modifier_group_validates_its_counted_id_payload() {
        let mut body = Vec::new();
        body.extend_from_slice(&2u32.to_le_bytes());
        body.extend_from_slice(&5.0f32.to_le_bytes());
        body.extend_from_slice(&(-7.0f32).to_le_bytes());
        body.extend_from_slice(&11u32.to_le_bytes());
        body.extend_from_slice(&42u32.to_le_bytes());
        assert!(decode_frame(&frame(&[(TAG_SET_MODIFIER_GROUP, body.clone())])).is_ok());

        body[0..4].copy_from_slice(&3u32.to_le_bytes());
        assert_eq!(
            decode_frame(&frame(&[(TAG_SET_MODIFIER_GROUP, body)])).unwrap_err(),
            FRAME_ERR_BODY_LEN
        );
        assert_eq!(
            decode_frame(&frame(&[(TAG_UPDATE_MODIFIER_GROUP, vec![0; 4])])).unwrap_err(),
            FRAME_ERR_BODY_LEN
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

        // A zero in the flip slot is no mirror: the bit is the only thing that
        // slot means.
        body[4..8].copy_from_slice(&0u32.to_le_bytes());
        assert!(!modifier_box_args(&body).flip);
    }

    /// A body one field short must be rejected BEFORE anything is applied:
    /// `modifier_box_args` reads a fixed 32 bytes and would otherwise walk into
    /// the next record.
    #[test]
    fn rejects_a_modifier_box_body_missing_the_shear_and_mirror_fields() {
        let buf = frame(&[(TAG_SET_MODIFIER_BOX, vec![0; 24])]);
        assert_eq!(decode_frame(&buf).unwrap_err(), FRAME_ERR_BODY_LEN);
    }

    #[test]
    fn rejects_a_bad_magic() {
        let mut buf = frame(&[(TAG_CLEAN_MODIFIERS, vec![])]);
        buf[0] ^= 0xff;
        assert_eq!(decode_frame(&buf).unwrap_err(), FRAME_ERR_MAGIC);
    }

    #[test]
    fn rejects_an_unknown_version() {
        let mut buf = frame(&[(TAG_CLEAN_MODIFIERS, vec![])]);
        buf[4] = 99;
        assert_eq!(decode_frame(&buf).unwrap_err(), FRAME_ERR_VERSION);
    }

    #[test]
    fn rejects_an_unknown_tag() {
        let buf = frame(&[(200, vec![])]);
        assert_eq!(decode_frame(&buf).unwrap_err(), FRAME_ERR_UNKNOWN_TAG);
    }

    #[test]
    fn rejects_a_fixed_record_whose_body_len_is_wrong() {
        // A viewport record must carry exactly 6 f32: a short body would make
        // `f32_at` read past its own record into the next one.
        let buf = frame(&[(TAG_SET_VIEWPORT, vec![0; 20])]);
        assert_eq!(decode_frame(&buf).unwrap_err(), FRAME_ERR_BODY_LEN);
    }

    #[test]
    fn rejects_a_record_body_running_past_the_buffer() {
        let mut buf = frame(&[(TAG_APPLY_DELTAS, vec![1, 2, 3])]);
        // Claim a 999-byte body the buffer does not have.
        let len_off = FRAME_HEADER_SIZE + 4;
        buf[len_off..len_off + 4].copy_from_slice(&999u32.to_le_bytes());
        assert_eq!(decode_frame(&buf).unwrap_err(), FRAME_ERR_TRUNCATED);
    }

    #[test]
    fn rejects_a_truncated_header() {
        assert_eq!(decode_frame(&[0, 1, 2]).unwrap_err(), FRAME_ERR_TRUNCATED);
    }

    #[test]
    fn rejects_a_count_larger_than_the_records_present() {
        let mut buf = frame(&[(TAG_CLEAN_MODIFIERS, vec![])]);
        buf[6..8].copy_from_slice(&5u16.to_le_bytes()); // claim 5 records
        assert_eq!(decode_frame(&buf).unwrap_err(), FRAME_ERR_TRUNCATED);
    }

    #[test]
    fn accepts_an_empty_frame() {
        assert!(decode_frame(&frame(&[])).is_ok());
        assert_eq!(decode_frame(&frame(&[])).unwrap().records.count(), 0);
    }

    #[test]
    fn no_op_records_do_not_claim_visual_work() {
        let buf = frame(&[
            (TAG_SET_VIEWPORT, viewport_body()),
            (TAG_SET_BACKGROUND, vec![0; 12]),
        ]);
        let mut target = FakeMutationTarget::default();

        let applied = apply_records(
            &mut target,
            decode_frame(&buf).expect("valid frame").records,
        );

        assert_eq!(applied.status, 0);
        assert!(!applied.visual_changed);
    }

    #[test]
    fn rejected_delta_is_not_identity_eligible_even_when_a_later_record_changes() {
        let buf = frame(&[
            (TAG_APPLY_DELTAS, vec![1]),
            (TAG_SET_BACKGROUND, vec![0; 12]),
        ]);
        let mut target = FakeMutationTarget {
            delta_status: -3,
            changed: true,
            ..Default::default()
        };

        let applied = apply_records(
            &mut target,
            decode_frame(&buf).expect("valid frame").records,
        );

        assert_eq!(applied.status, -3);
        assert!(
            applied.visual_changed,
            "the later valid record still applied"
        );
        assert!(!applied.identity_eligible());
    }
}
