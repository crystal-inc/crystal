// Reader half of the v2 delta boundary: validate + apply a binary v2 delta
// buffer (written by the TS `DeltaSerializerV2` / `encodeSections.ts`) onto a
// `ShapesPool`. Fail-fast on any malformation; every read is bounds-checked so
// a truncated/garbage buffer returns `Err` instead of panicking.
//
// v2 record shape: 8 B tag (op u8 + pad + bodyLen u32) followed by `bodyLen`
// body bytes. An UPSERT body is the fixed 68 B CORE block plus variable
// sections in the FIXED order fills → strokes → effects → points → path →
// image → text → component-props → radial, gated by the CORE `sectionMask`.
// After parsing a record the cursor must land exactly on `body_off + body_len`:
// drift is `BodyLenMismatch`.
//
// FORWARD-PARENT-REFERENCE CONTRACT: incremental UPSERTs may reference a
// parent id BEFORE that parent's own UPSERT in the same buffer (only bulk is
// guaranteed parents-first); `ShapesPool::upsert` already tolerates this.
//
// This is a folder module: the driver + `AppliedDelta` live here; the decoders
// are split into siblings: `error` (the FFI status table), `reader` (the
// bounds-checked `Cursor` + `*_at` helpers + `blend_mode`), `sections` (the
// paint sections), `text`, `component_props`, and `upsert` (CORE → `Shape`).
// The module path `crate::scene::apply_delta_v2::…` is unchanged, so the
// re-exports below keep every external consumer (`scene::mod`,
// `render::engine::delta`, `scene::chrome_state`) resolving as before.

mod component_props;
mod error;
mod instance_overrides;
mod reader;
mod sections;
mod text;
mod upsert;

pub use error::DeltaError;
pub(crate) use reader::Cursor;

use reader::{f32_at, u16_at, u32_at};
use sections::parse_fills;
use upsert::parse_upsert;

use crate::delta::generated_layout_v2::{
    DELTA_MAGIC_LE, DELTA_V2_VERSION, HEADER_FLAG_BULK, HEADER_SIZE, OP_FILLS, OP_POSITION,
    OP_REMOVE, OP_REORDER, OP_UPSERT, POSITION_OFFSET_ID, POSITION_OFFSET_X, POSITION_OFFSET_Y,
    POSITION_RECORD_SIZE, RECORD_TAG_V2_SIZE, REMOVE_SIZE,
};
use crate::scene::component_set::VariantMembershipChanges;
use crate::scene::shape::NodeChange;
use crate::scene::shapes_pool::{ShapesPool, ROOT_PARENT};
use std::collections::HashMap;

/// Header field offsets within the 12-byte header.
const HEADER_OFFSET_VERSION: usize = 4;
const HEADER_OFFSET_COUNT: usize = 6;
const HEADER_OFFSET_FLAGS: usize = 10;

/// What a successfully applied delta touched.
#[derive(Debug, Default, PartialEq)]
pub struct AppliedDelta {
    /// The buffer carried the BULK flag: the pool was fully reset.
    pub bulk: bool,
    /// Ids UPSERTed by this buffer (inserted or updated), in record order.
    pub upserted: Vec<u32>,
    /// Ids removed by this buffer: each REMOVE record's id PLUS the cascaded
    /// descendants the pool dropped with it.
    pub removed: Vec<u32>,
    /// Ids whose POSITION shifted in a REORDER record's child list (old index ≠
    /// new index), across every REORDER in this buffer. A REORDER is paint-order
    /// only (geometry/tile-membership is untouched) so only these ids' subtrees
    /// need re-rasterizing for the new z-order, NOT the parent's whole child list.
    /// A full-list root REORDER that bumps one node thus re-tiles O(moved), not
    /// O(roots) (9b.2: the bounded-root-reorder fix).
    pub reordered_moved: Vec<u32>,
    /// Variant roots captured before REMOVE or a reparenting UPSERT changes
    /// their descendant's old parent chain. Post-apply ancestor walks cannot
    /// recover those old owners. The engine drops these variants'
    /// snapshots and repaints their instances (the upserted side walks up live).
    pub dirty_variants: Vec<u32>,
    /// Ancestor identities captured before reparenting UPSERTs. Render-side
    /// subtree summaries may survive without any current instance referring to
    /// their root, so the decoder preserves the old chain without filtering it.
    pub previous_ancestors: Vec<u32>,
    /// The ancestor chains of REMOVED nodes, captured before the removal tore
    /// them down: whatever renders a subtree as one unit (a program effect's
    /// node image) changes when a node under it goes.
    pub removed_ancestors: Vec<u32>,
    /// Live Component Sets whose direct variant membership crossed the wrapper
    /// threshold between the start and end of this buffer.
    pub rewrapped_component_sets: Vec<u32>,
    /// What each touched id's records changed, merged across the buffer:
    /// classified where the old and new shape are both in hand. A removed id
    /// (cascade included) is `HIERARCHY`, a reordered one `ORDER`. Empty for
    /// a bulk, which replaces everything.
    pub changes: HashMap<u32, NodeChange>,
}

impl AppliedDelta {
    pub(crate) fn note(&mut self, id: u32, change: NodeChange) {
        if !self.bulk {
            *self.changes.entry(id).or_default() |= change;
        }
    }
}

/// Parse a STANDALONE TEXT section (the same bytes the `text` section of an
/// UPSERT record carries) into a `TextData`.
///
/// This exists so canonical text-layout measurement can be handed
/// a text payload directly, without a delta record, a node id, or a scene to
/// apply it to. It deliberately reuses `parse_text` rather than restating the
/// wire: there is exactly ONE decoder for the text section, so a measurement
/// and a paint can never disagree about what the bytes meant. Every read stays
/// bounds-checked, so a malformed or hostile buffer returns `Err`, never a
/// panic.
///
/// The section must be the WHOLE buffer: trailing bytes are not an error here
/// (the section is self-describing and `parse_text` stops at its own end), but
/// a caller passing anything other than one encoded section gets whatever that
/// prefix decodes to, exactly as the record path would.
pub fn parse_text_section(buf: &[u8]) -> Result<crate::text::doc::TextData, DeltaError> {
    let mut cursor = Cursor::new(buf, 0, buf.len());
    text::parse_text(&mut cursor)
}

fn decode_header(buf: &[u8]) -> Result<(u32, bool), DeltaError> {
    if buf.len() < HEADER_SIZE {
        return Err(DeltaError::Truncated);
    }

    let magic = u32_at(buf, 0);
    if magic != DELTA_MAGIC_LE {
        return Err(DeltaError::Magic);
    }

    let version = u16_at(buf, HEADER_OFFSET_VERSION);
    if version != DELTA_V2_VERSION {
        return Err(DeltaError::Version(version));
    }

    let count = u32_at(buf, HEADER_OFFSET_COUNT);
    let flags = u16_at(buf, HEADER_OFFSET_FLAGS);
    Ok((count, flags & HEADER_FLAG_BULK != 0))
}

#[cfg(all(feature = "native-driver", not(target_os = "emscripten")))]
pub(crate) fn replaces_scene(buf: &[u8]) -> bool {
    decode_header(buf).is_ok_and(|(_, bulk)| bulk)
}

/// Validate the header, then apply every record to `pool`. A BULK header
/// clears the pool first (full reset). Header-level failures (magic/version)
/// return `Err` before any mutation; a RECORD-level failure mid-buffer leaves
/// the records before it applied: fail-fast callers re-bulk after an error.
pub fn apply_delta_v2(pool: &mut ShapesPool, buf: &[u8]) -> Result<AppliedDelta, DeltaError> {
    let (count, bulk) = decode_header(buf)?;
    if bulk {
        pool.clear();
    }

    let mut applied = AppliedDelta {
        bulk,
        ..AppliedDelta::default()
    };
    let mut membership = VariantMembershipChanges::default();

    let mut cursor = HEADER_SIZE;
    for _ in 0..count {
        // Record tag: op u8 + pad u8×3 + bodyLen u32.
        if buf.len() - cursor < RECORD_TAG_V2_SIZE {
            return Err(DeltaError::Truncated);
        }
        let op = buf[cursor];
        let body_len = u32_at(buf, cursor + 4) as usize;
        let body_off = cursor + RECORD_TAG_V2_SIZE;
        if buf.len() - body_off < body_len {
            return Err(DeltaError::Truncated);
        }
        let body_end = body_off + body_len;

        match op {
            OP_UPSERT => {
                let shape = parse_upsert(buf, body_off, body_end)?;
                // WIRE-BOUNDARY CYCLE GUARD (P0 #13, primary defense): reject a
                // parent link that would close a cycle (self-parent, or a
                // multi-hop loop) BEFORE it ever lands in the pool. Checked
                // against the pool's state as it stands right now, which is why
                // this also catches a cycle assembled across TWO buffers (buffer
                // 1 upserts A→B as a forward reference, buffer 2 later upserts
                // B→A: by the time B's UPSERT is validated, A is already in the
                // pool with parent B, so walking up from B reaches A's id).
                if shape.parent != ROOT_PARENT
                    && pool.would_create_parent_cycle(shape.id, shape.parent)
                {
                    return Err(DeltaError::ParentCycle);
                }
                pool.acknowledge_text_upsert(
                    shape.id,
                    matches!(shape.kind, crate::scene::shape::Kind::Text),
                );
                if pool.get(shape.id) != Some(&shape) {
                    if !applied.bulk {
                        membership.record(pool, pool.get(shape.id), Some(&shape));
                        if let Some(old) =
                            pool.get(shape.id).filter(|old| old.parent != shape.parent)
                        {
                            let mut current = old.parent;
                            for _ in 0..=pool.len() {
                                if current == ROOT_PARENT {
                                    break;
                                }
                                applied.previous_ancestors.push(current);
                                if pool.is_variant_key(current) {
                                    applied.dirty_variants.push(current);
                                }
                                let Some(ancestor) = pool.get(current) else {
                                    break;
                                };
                                current = ancestor.parent;
                            }
                        }
                    }
                    applied.upserted.push(shape.id);
                    let id = shape.id;
                    let change = pool.replace_shape(shape);
                    applied.note(id, change);
                }
            }
            OP_POSITION => {
                // A reset cannot attest an existing receiver identity, even if
                // an earlier UPSERT in this same bulk created it.
                if bulk {
                    return Err(DeltaError::UnknownOp(OP_POSITION));
                }
                if body_len != POSITION_RECORD_SIZE {
                    return Err(DeltaError::BodyLenMismatch);
                }
                let id = u32_at(buf, body_off + POSITION_OFFSET_ID);
                let is_text = matches!(
                    pool.get(id).ok_or(DeltaError::MissingPositionNode)?.kind,
                    crate::scene::shape::Kind::Text
                );
                // Every accepted POSITION acknowledges the wire readback, even
                // a no-op. The pool owns revision, pinning and mutation precision.
                pool.acknowledge_text_upsert(id, is_text);
                if pool.update_position(
                    id,
                    f32_at(buf, body_off + POSITION_OFFSET_X),
                    f32_at(buf, body_off + POSITION_OFFSET_Y),
                ) == Some(true)
                {
                    applied.upserted.push(id);
                    applied.note(id, NodeChange::PLACEMENT);
                }
            }
            OP_FILLS => {
                // Body: id u32 + the fills section. As with POSITION, a reset
                // cannot attest the rest of the node it repaints.
                if bulk {
                    return Err(DeltaError::UnknownOp(OP_FILLS));
                }
                let mut c = Cursor::new(buf, body_off, body_end);
                let id = c.u32()?;
                let fills = parse_fills(&mut c)?;
                if c.pos != body_end {
                    return Err(DeltaError::BodyLenMismatch);
                }
                let old = pool.get(id).ok_or(DeltaError::MissingPositionNode)?;
                let shape = old.with_fills(fills);
                let changed = *old != shape;
                pool.acknowledge_text_upsert(
                    id,
                    matches!(shape.kind, crate::scene::shape::Kind::Text),
                );
                if changed {
                    applied.upserted.push(id);
                    let change = pool.replace_shape(shape);
                    applied.note(id, change);
                }
            }
            OP_REMOVE => {
                if body_len != REMOVE_SIZE {
                    return Err(DeltaError::BodyLenMismatch);
                }
                let id = u32_at(buf, body_off);
                if !applied.bulk {
                    membership.record(pool, pool.get(id), None);
                }
                // #3: capture the owning variant root(s) BEFORE the subtree's parent
                // links are torn down by `remove`; a post-removal walk-up can't reach
                // them. The engine invalidates these snapshots + repaints instances.
                applied.dirty_variants.extend(pool.owning_variants_of(id));
                let mut current = pool.get(id).map(|shape| shape.parent);
                for _ in 0..=pool.len() {
                    let Some(ancestor) = current.filter(|&a| a != ROOT_PARENT) else {
                        break;
                    };
                    applied.removed_ancestors.push(ancestor);
                    current = pool.get(ancestor).map(|shape| shape.parent);
                }
                let removed = pool.remove(id);
                for &gone in &removed {
                    applied.note(gone, NodeChange::HIERARCHY);
                }
                applied.removed.extend(removed);
            }
            OP_REORDER => {
                // Body: parent u32 + count u32 + ids u32×count.
                let mut c = Cursor::new(buf, body_off, body_end);
                let parent = c.u32()?;
                let id_count = c.u32()? as usize;
                if id_count > c.remaining() / 4 {
                    return Err(DeltaError::Truncated);
                }
                let mut ids = Vec::with_capacity(id_count);
                for _ in 0..id_count {
                    ids.push(c.u32()?);
                }
                if c.pos != body_end {
                    return Err(DeltaError::BodyLenMismatch);
                }
                let Some(moved) = pool.reorder_children(parent, &ids) else {
                    return Err(DeltaError::BadReorder);
                };
                for &id in &moved {
                    applied.note(id, NodeChange::ORDER);
                }
                applied.reordered_moved.extend(moved);
            }
            other => return Err(DeltaError::UnknownOp(other)),
        }
        cursor = body_end;
    }

    applied.rewrapped_component_sets = membership.changed_wrappers(pool);
    Ok(applied)
}

#[cfg(test)]
mod tests;
