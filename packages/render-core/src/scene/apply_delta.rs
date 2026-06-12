// Reader half of the delta boundary: validate + apply a binary delta buffer
// (written by the TS `DeltaSerializer`) onto a `ShapesPool`. Fail-fast on any
// malformation BEFORE mutating the pool where possible; bounds-checked so a
// truncated/garbage buffer returns `Err` instead of panicking.

use crate::delta::generated_layout::{
    read_upsert, DELTA_MAGIC_LE, DELTA_VERSION, HEADER_FLAG_BULK, HEADER_SIZE, OP_REMOVE,
    OP_UPSERT, RECORD_TAG_SIZE, REMOVE_SIZE, UPSERT_FLAG_CLIP_CONTENT, UPSERT_FLAG_VISIBLE,
    UPSERT_SIZE,
};

use super::shape::{Kind, Shape};
use super::shapes_pool::ShapesPool;

/// Header field offsets within the 12-byte header.
const HEADER_OFFSET_MAGIC: usize = 0;
const HEADER_OFFSET_VERSION: usize = 4;
const HEADER_OFFSET_COUNT: usize = 6;
const HEADER_OFFSET_FLAGS: usize = 10;

#[derive(Debug, PartialEq)]
pub enum DeltaError {
    /// Magic bytes did not match `DELTA_MAGIC_LE`.
    Magic,
    /// Version field did not match the reader's `DELTA_VERSION`.
    Version(u16),
    /// Record tag carried an op byte the reader doesn't know (incl. reserved
    /// ops like REORDER whose body size is unknown).
    UnknownOp(u8),
    /// An UPSERT body carried a kind byte outside the known set.
    UnknownKind(u8),
    /// The buffer was shorter than the header or a record claimed.
    Truncated,
}

/// What a successfully applied delta touched — the consumer (the tile-grid
/// re-sync in `wasm_api`) uses this to update ONLY the affected ids instead of
/// re-deriving the whole pool per delta.
#[derive(Debug, Default, PartialEq)]
pub struct AppliedDelta {
    /// The buffer carried the BULK flag — the pool was fully reset, so the
    /// consumer must rebuild its derived state from scratch (the per-id lists
    /// below are still filled, but a full rebuild is the simpler contract).
    pub bulk: bool,
    /// Ids UPSERTed by this buffer (inserted or updated), in record order.
    pub upserted: Vec<u32>,
    /// Ids removed by this buffer — each REMOVE record's id PLUS the cascaded
    /// descendants the pool dropped with it.
    pub removed: Vec<u32>,
}

/// Validate the header, then apply every record to `pool`. A BULK header clears
/// the pool first (full reset). Returns `Err` without leaving the pool in a
/// partially-applied state for header-level failures (magic/version), since
/// those are checked before any mutation. NOTE: a RECORD-level failure (unknown
/// op/kind, truncated body) mid-buffer leaves the records before it applied —
/// fail-fast callers are expected to re-bulk after an error.
pub fn apply_delta(pool: &mut ShapesPool, buf: &[u8]) -> Result<AppliedDelta, DeltaError> {
    if buf.len() < HEADER_SIZE {
        return Err(DeltaError::Truncated);
    }

    // Magic — read the 4 bytes as a LE u32 (matches the TS DataView writer).
    let magic = u32::from_le_bytes([
        buf[HEADER_OFFSET_MAGIC],
        buf[HEADER_OFFSET_MAGIC + 1],
        buf[HEADER_OFFSET_MAGIC + 2],
        buf[HEADER_OFFSET_MAGIC + 3],
    ]);
    if magic != DELTA_MAGIC_LE {
        return Err(DeltaError::Magic);
    }

    let version = u16::from_le_bytes([buf[HEADER_OFFSET_VERSION], buf[HEADER_OFFSET_VERSION + 1]]);
    if version != DELTA_VERSION {
        return Err(DeltaError::Version(version));
    }

    let count = u32::from_le_bytes([
        buf[HEADER_OFFSET_COUNT],
        buf[HEADER_OFFSET_COUNT + 1],
        buf[HEADER_OFFSET_COUNT + 2],
        buf[HEADER_OFFSET_COUNT + 3],
    ]);

    let flags = u16::from_le_bytes([buf[HEADER_OFFSET_FLAGS], buf[HEADER_OFFSET_FLAGS + 1]]);

    // BULK = full reset: drop everything before applying the new buffer.
    let bulk = flags & HEADER_FLAG_BULK != 0;
    if bulk {
        pool.clear();
    }

    let mut applied = AppliedDelta {
        bulk,
        ..AppliedDelta::default()
    };

    let mut cursor = HEADER_SIZE;
    for _ in 0..count {
        // Read the op byte from the 4-byte tag.
        if cursor + RECORD_TAG_SIZE > buf.len() {
            return Err(DeltaError::Truncated);
        }
        let op = buf[cursor];
        let body_off = cursor + RECORD_TAG_SIZE;

        match op {
            OP_UPSERT => {
                if body_off + UPSERT_SIZE > buf.len() {
                    return Err(DeltaError::Truncated);
                }
                let rec = read_upsert(buf, body_off);
                let kind = Kind::from_byte(rec.kind).ok_or(DeltaError::UnknownKind(rec.kind))?;
                let shape = Shape {
                    id: rec.id,
                    parent: rec.parent,
                    kind,
                    x: rec.x,
                    y: rec.y,
                    w: rec.w,
                    h: rec.h,
                    rotation: rec.rotation,
                    opacity: rec.opacity,
                    visible: rec.flags & UPSERT_FLAG_VISIBLE != 0,
                    clip_content: rec.flags & UPSERT_FLAG_CLIP_CONTENT != 0,
                    fill_rgba: rec.fill_rgba,
                    corner_radius: rec.corner_radius,
                    // v2-only fields (paint sections, blend mode, …) take their
                    // defaults — the v1 wire doesn't carry them.
                    ..Shape::default()
                };
                pool.upsert(shape);
                applied.upserted.push(rec.id);
                cursor = body_off + UPSERT_SIZE;
            }
            OP_REMOVE => {
                if body_off + REMOVE_SIZE > buf.len() {
                    return Err(DeltaError::Truncated);
                }
                let id = u32::from_le_bytes([
                    buf[body_off],
                    buf[body_off + 1],
                    buf[body_off + 2],
                    buf[body_off + 3],
                ]);
                applied.removed.extend(pool.remove(id));
                cursor = body_off + REMOVE_SIZE;
            }
            // Any other op (including reserved OP_REORDER) is fatal: we can't
            // know the body size, so we can't skip it safely.
            other => return Err(DeltaError::UnknownOp(other)),
        }
    }

    Ok(applied)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::delta::generated_layout::{
        DELTA_MAGIC_BYTES, KIND_FRAME, KIND_RECT, OFFSET_FLAGS, OFFSET_ID, OFFSET_KIND,
        OFFSET_PARENT, OP_REORDER,
    };

    /// Spec for one UPSERT record, used by the buffer builder below.
    struct UpsertSpec {
        id: u32,
        parent: u32,
        kind: u8,
        flags: u8,
    }

    /// Write a 12-byte header. `bulk` sets the BULK flag.
    fn write_header(buf: &mut Vec<u8>, count: u32, bulk: bool) {
        buf.extend_from_slice(&DELTA_MAGIC_BYTES);
        buf.extend_from_slice(&DELTA_VERSION.to_le_bytes());
        buf.extend_from_slice(&count.to_le_bytes());
        let flags: u16 = if bulk { HEADER_FLAG_BULK } else { 0 };
        buf.extend_from_slice(&flags.to_le_bytes());
        debug_assert_eq!(buf.len(), HEADER_SIZE);
    }

    /// Append one UPSERT record (4-byte tag + 56-byte body) to `buf`.
    fn write_upsert(buf: &mut Vec<u8>, spec: &UpsertSpec) {
        // Tag: op byte + 3 pad bytes.
        buf.push(OP_UPSERT);
        buf.extend_from_slice(&[0u8; RECORD_TAG_SIZE - 1]);

        // Body, built from the generated offset constants.
        let mut body = vec![0u8; UPSERT_SIZE];
        body[OFFSET_ID..OFFSET_ID + 4].copy_from_slice(&spec.id.to_le_bytes());
        body[OFFSET_PARENT..OFFSET_PARENT + 4].copy_from_slice(&spec.parent.to_le_bytes());
        body[OFFSET_KIND] = spec.kind;
        body[OFFSET_FLAGS] = spec.flags;
        // x/y/w/h/rotation/opacity/fill/corners left zeroed — not asserted here.
        buf.extend_from_slice(&body);
    }

    /// Append one REMOVE record (4-byte tag + 4-byte interned id) to `buf`.
    fn write_remove(buf: &mut Vec<u8>, id: u32) {
        buf.push(OP_REMOVE);
        buf.extend_from_slice(&[0u8; RECORD_TAG_SIZE - 1]);
        buf.extend_from_slice(&id.to_le_bytes());
    }

    /// BULK buffer: frame id=1 parent=0, then rect id=2 parent=1.
    fn test_buffer_frame_with_child() -> Vec<u8> {
        let mut buf = Vec::new();
        write_header(&mut buf, 2, true);
        write_upsert(
            &mut buf,
            &UpsertSpec {
                id: 1,
                parent: 0,
                kind: KIND_FRAME,
                flags: UPSERT_FLAG_VISIBLE,
            },
        );
        write_upsert(
            &mut buf,
            &UpsertSpec {
                id: 2,
                parent: 1,
                kind: KIND_RECT,
                flags: UPSERT_FLAG_VISIBLE,
            },
        );
        buf
    }

    /// BULK buffer with the CHILD record emitted BEFORE the parent record.
    fn test_buffer_child_before_parent() -> Vec<u8> {
        let mut buf = Vec::new();
        write_header(&mut buf, 2, true);
        write_upsert(
            &mut buf,
            &UpsertSpec {
                id: 2,
                parent: 1,
                kind: KIND_RECT,
                flags: UPSERT_FLAG_VISIBLE,
            },
        );
        write_upsert(
            &mut buf,
            &UpsertSpec {
                id: 1,
                parent: 0,
                kind: KIND_FRAME,
                flags: UPSERT_FLAG_VISIBLE,
            },
        );
        buf
    }

    #[test]
    fn applies_bulk_buffer_and_rebuilds_hierarchy() {
        let buf = test_buffer_frame_with_child();
        let mut pool = ShapesPool::new();
        apply_delta(&mut pool, &buf).unwrap();
        assert_eq!(pool.len(), 2);
        assert_eq!(pool.get(1).unwrap().kind, Kind::Frame);
        assert_eq!(pool.get(2).unwrap().kind, Kind::Rect);
        assert_eq!(pool.children_of(1), &[2]);
        assert_eq!(pool.roots(), &[1]);
    }

    #[test]
    fn decodes_visible_and_clip_flags() {
        let mut buf = Vec::new();
        write_header(&mut buf, 1, true);
        write_upsert(
            &mut buf,
            &UpsertSpec {
                id: 1,
                parent: 0,
                kind: KIND_FRAME,
                flags: UPSERT_FLAG_VISIBLE | UPSERT_FLAG_CLIP_CONTENT,
            },
        );
        let mut pool = ShapesPool::new();
        apply_delta(&mut pool, &buf).unwrap();
        let shape = pool.get(1).unwrap();
        assert!(shape.visible);
        assert!(shape.clip_content);
    }

    #[test]
    fn rejects_wrong_magic() {
        let mut buf = test_buffer_frame_with_child();
        buf[0] ^= 0xff; // corrupt a magic byte
        assert!(matches!(
            apply_delta(&mut ShapesPool::new(), &buf),
            Err(DeltaError::Magic)
        ));
    }

    #[test]
    fn rejects_wrong_version() {
        let mut buf = test_buffer_frame_with_child();
        buf[4] = 99; // version byte (LE u16 low byte)
        assert!(matches!(
            apply_delta(&mut ShapesPool::new(), &buf),
            Err(DeltaError::Version(99))
        ));
    }

    #[test]
    fn rejects_truncated_buffer() {
        let mut buf = test_buffer_frame_with_child();
        buf.truncate(HEADER_SIZE + 2); // header ok, first record body chopped
        assert!(matches!(
            apply_delta(&mut ShapesPool::new(), &buf),
            Err(DeltaError::Truncated)
        ));
    }

    #[test]
    fn remove_cascades_children_links() {
        // BULK frame+child, then an incremental REMOVE of the frame → the child
        // is orphan-removed too (recursive, matching the engine).
        let mut pool = ShapesPool::new();
        apply_delta(&mut pool, &test_buffer_frame_with_child()).unwrap();
        assert_eq!(pool.len(), 2);

        let mut buf = Vec::new();
        write_header(&mut buf, 1, false); // incremental
        write_remove(&mut buf, 1);
        apply_delta(&mut pool, &buf).unwrap();

        assert_eq!(pool.len(), 0);
        assert!(pool.get(1).is_none());
        assert!(pool.get(2).is_none());
        assert_eq!(pool.children_of(1), &[] as &[u32]);
        assert_eq!(pool.roots(), &[] as &[u32]);
    }

    #[test]
    fn reports_upserted_and_cascaded_removed_ids() {
        let mut pool = ShapesPool::new();
        let applied = apply_delta(&mut pool, &test_buffer_frame_with_child()).unwrap();
        assert!(applied.bulk);
        assert_eq!(applied.upserted, vec![1, 2]);
        assert!(applied.removed.is_empty());

        // REMOVE of the frame reports the frame AND its cascaded child.
        let mut buf = Vec::new();
        write_header(&mut buf, 1, false);
        write_remove(&mut buf, 1);
        let applied = apply_delta(&mut pool, &buf).unwrap();
        assert!(!applied.bulk);
        assert!(applied.upserted.is_empty());
        let mut removed = applied.removed;
        removed.sort_unstable();
        assert_eq!(removed, vec![1, 2]);
    }

    #[test]
    fn bulk_flag_resets_pool() {
        // Seed a non-empty pool, then apply a fresh BULK buffer → the pool is
        // cleared first and ends with only the new buffer's shapes.
        let mut pool = ShapesPool::new();
        let mut seed = Vec::new();
        write_header(&mut seed, 1, true);
        write_upsert(
            &mut seed,
            &UpsertSpec {
                id: 99,
                parent: 0,
                kind: KIND_RECT,
                flags: UPSERT_FLAG_VISIBLE,
            },
        );
        apply_delta(&mut pool, &seed).unwrap();
        assert_eq!(pool.len(), 1);

        apply_delta(&mut pool, &test_buffer_frame_with_child()).unwrap();
        assert_eq!(pool.len(), 2);
        assert!(pool.get(99).is_none());
        assert_eq!(pool.roots(), &[1]);
    }

    #[test]
    fn rejects_unknown_op() {
        // A record tag carrying the reserved REORDER op (3) is fatal.
        let mut buf = Vec::new();
        write_header(&mut buf, 1, true);
        buf.push(OP_REORDER);
        buf.extend_from_slice(&[0u8; RECORD_TAG_SIZE - 1]);
        assert!(matches!(
            apply_delta(&mut ShapesPool::new(), &buf),
            Err(DeltaError::UnknownOp(op)) if op == OP_REORDER
        ));

        // An entirely unknown op (9) too.
        let mut buf2 = Vec::new();
        write_header(&mut buf2, 1, true);
        buf2.push(9u8);
        buf2.extend_from_slice(&[0u8; RECORD_TAG_SIZE - 1]);
        assert!(matches!(
            apply_delta(&mut ShapesPool::new(), &buf2),
            Err(DeltaError::UnknownOp(9))
        ));
    }

    #[test]
    fn rejects_unknown_kind() {
        let mut buf = Vec::new();
        write_header(&mut buf, 1, true);
        write_upsert(
            &mut buf,
            &UpsertSpec {
                id: 1,
                parent: 0,
                kind: 200, // not KIND_RECT / KIND_FRAME
                flags: UPSERT_FLAG_VISIBLE,
            },
        );
        assert!(matches!(
            apply_delta(&mut ShapesPool::new(), &buf),
            Err(DeltaError::UnknownKind(200))
        ));
    }

    #[test]
    fn reparent_moves_child_between_by_parent_lists() {
        // BULK: frame id=1 parent=0, frame id=3 parent=0, rect id=2 parent=1.
        let mut pool = ShapesPool::new();
        let mut bulk = Vec::new();
        write_header(&mut bulk, 3, true);
        write_upsert(
            &mut bulk,
            &UpsertSpec {
                id: 1,
                parent: 0,
                kind: KIND_FRAME,
                flags: UPSERT_FLAG_VISIBLE,
            },
        );
        write_upsert(
            &mut bulk,
            &UpsertSpec {
                id: 3,
                parent: 0,
                kind: KIND_FRAME,
                flags: UPSERT_FLAG_VISIBLE,
            },
        );
        write_upsert(
            &mut bulk,
            &UpsertSpec {
                id: 2,
                parent: 1,
                kind: KIND_RECT,
                flags: UPSERT_FLAG_VISIBLE,
            },
        );
        apply_delta(&mut pool, &bulk).unwrap();
        assert_eq!(pool.children_of(1), &[2]);
        assert_eq!(pool.children_of(3), &[] as &[u32]);
        assert_eq!(pool.len(), 3);

        // Incremental UPSERT of the SAME id=2 with a different parent (1 → 3):
        // an UPDATE, so the by_parent index is repaired (unlink from 1, append
        // under 3) and the pool size is unchanged.
        let mut incr = Vec::new();
        write_header(&mut incr, 1, false); // incremental
        write_upsert(
            &mut incr,
            &UpsertSpec {
                id: 2,
                parent: 3,
                kind: KIND_RECT,
                flags: UPSERT_FLAG_VISIBLE,
            },
        );
        apply_delta(&mut pool, &incr).unwrap();

        assert_eq!(pool.children_of(1), &[] as &[u32]); // unlinked from old parent
        assert_eq!(pool.children_of(3), &[2]); // appended under new parent
        assert_eq!(pool.len(), 3); // update, not insert
        assert_eq!(pool.get(2).unwrap().parent, 3);
    }

    #[test]
    fn forward_reference_parent_is_legal() {
        // The child (parent=1) is carried BEFORE the parent (id=1). After apply,
        // the hierarchy is still correct.
        let mut pool = ShapesPool::new();
        apply_delta(&mut pool, &test_buffer_child_before_parent()).unwrap();
        assert_eq!(pool.len(), 2);
        assert_eq!(pool.children_of(1), &[2]);
        assert_eq!(pool.roots(), &[1]);
    }
}
