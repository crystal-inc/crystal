// Reader half of the v2 delta boundary: validate + apply a binary v2 delta
// buffer (written by the TS `DeltaSerializerV2` / `encodeSections.ts`) onto a
// `ShapesPool`. Fail-fast on any malformation; every read is bounds-checked so
// a truncated/garbage buffer returns `Err` instead of panicking.
//
// v2 record shape: 8 B tag (op u8 + pad + bodyLen u32) followed by `bodyLen`
// body bytes. An UPSERT body is the fixed 64 B CORE block plus variable
// sections in the FIXED order fills → strokes → effects → points → path →
// image, gated by the CORE `sectionMask`. After parsing a record the cursor
// must land exactly on `body_off + body_len` — drift is `BodyLenMismatch`.
//
// FORWARD-PARENT-REFERENCE CONTRACT: incremental UPSERTs may reference a
// parent id BEFORE that parent's own UPSERT in the same buffer (only bulk is
// guaranteed parents-first) — `ShapesPool::upsert` already tolerates this.

use crate::delta::generated_layout_v2::{
    DELTA_MAGIC_LE, DELTA_V2_VERSION, HEADER_FLAG_BULK, HEADER_SIZE, OP_REMOVE, OP_REORDER,
    OP_UPSERT, RECORD_TAG_V2_SIZE, REMOVE_SIZE, SECTION_BIT_EFFECTS, SECTION_BIT_FILLS,
    SECTION_BIT_IMAGE, SECTION_BIT_PATH, SECTION_BIT_POINTS, SECTION_BIT_STROKES,
    UPSERT_CORE_SIZE,
};
use crate::delta::generated_layout_v2::{
    CORE_FLAG_CLIP_CONTENT, CORE_FLAG_FLIP_HORIZONTAL, CORE_FLAG_VISIBLE, OFFSET_BLENDMODE,
    OFFSET_CORNERRADIUS, OFFSET_CORNERSMOOTHING, OFFSET_FLAGS, OFFSET_H, OFFSET_ID, OFFSET_KIND,
    OFFSET_OPACITY, OFFSET_PARENT, OFFSET_ROTATION, OFFSET_SECTIONMASK, OFFSET_W, OFFSET_X,
    OFFSET_Y, PAINT_ANGULAR, PAINT_DIAMOND, PAINT_LINEAR, PAINT_RADIAL, PAINT_SOLID,
};

use super::paint_data::{
    ArrowheadKind, BlendMode, Effect, EffectKind, Fill, FillRule, GradientStop, ImageFit,
    ImageRef, Paint, PathData, PathVertex, PointsData, Stroke, StrokePosition, SubPath,
    VertexType, HANDLE_FLAG_IN, HANDLE_FLAG_OUT,
};
use super::shape::{Kind, Shape};
use super::shapes_pool::ShapesPool;

/// Header field offsets within the 12-byte header (same layout as v1).
const HEADER_OFFSET_VERSION: usize = 4;
const HEADER_OFFSET_COUNT: usize = 6;
const HEADER_OFFSET_FLAGS: usize = 10;

/// v2 reader error. Deliberately self-contained: the v1 enum lives in
/// `apply_delta.rs`, which is deleted in A.8 — duplicating the shared variants
/// here (instead of cross-importing) keeps the two readers independent until
/// then. TEMPORARY duplication, collapses to one enum in A.8.
#[derive(Debug, PartialEq)]
pub enum DeltaError {
    /// Magic bytes did not match `DELTA_MAGIC_LE`.
    Magic,
    /// Version field did not match `DELTA_V2_VERSION` — the v2 reader reads
    /// ONLY v2 buffers (a v1 buffer is `Version(1)`).
    Version(u16),
    /// Record tag carried an op byte outside {UPSERT, REMOVE, REORDER}.
    UnknownOp(u8),
    /// A body carried an enum byte outside the known set (node kind, paint
    /// type, effect type, blend mode, stroke position, arrowhead, vertex
    /// type, fill rule, image fit). Includes kind=text(10), which the
    /// serializer never emits — fail-fast on drift.
    UnknownKind(u8),
    /// The buffer was shorter than the header, a record's declared body, or a
    /// section claimed more bytes than its record body has left.
    Truncated,
    /// A REORDER's id list was not set-equal to the parent's current children.
    BadReorder,
    /// A record's declared `bodyLen` disagreed with the actually-parsed length.
    BodyLenMismatch,
}

/// What a successfully applied v2 delta touched — same contract as v1's
/// `AppliedDelta`, plus the REORDERed parents.
#[derive(Debug, Default, PartialEq)]
pub struct AppliedDelta {
    /// The buffer carried the BULK flag — the pool was fully reset.
    pub bulk: bool,
    /// Ids UPSERTed by this buffer (inserted or updated), in record order.
    pub upserted: Vec<u32>,
    /// Ids removed by this buffer — each REMOVE record's id PLUS the cascaded
    /// descendants the pool dropped with it.
    pub removed: Vec<u32>,
    /// Parents whose child order was replaced by a REORDER record (0 = root).
    pub reordered: Vec<u32>,
}

/// Bounds-checked sequential reader over one record body. Every primitive read
/// goes through `take`, so an overrun is always `Err(Truncated)`, never a
/// panic. Multi-byte values are read via `from_le_bytes` on byte slices (the
/// buffer has no alignment guarantees — never transmute/cast).
struct Cursor<'a> {
    buf: &'a [u8],
    pos: usize,
    end: usize,
}

impl<'a> Cursor<'a> {
    fn new(buf: &'a [u8], pos: usize, end: usize) -> Self {
        Self { buf, pos, end }
    }

    fn take(&mut self, n: usize) -> Result<&'a [u8], DeltaError> {
        if self.end - self.pos < n {
            return Err(DeltaError::Truncated);
        }
        let slice = &self.buf[self.pos..self.pos + n];
        self.pos += n;
        Ok(slice)
    }

    fn u8(&mut self) -> Result<u8, DeltaError> {
        Ok(self.take(1)?[0])
    }

    fn u16(&mut self) -> Result<u16, DeltaError> {
        let b = self.take(2)?;
        Ok(u16::from_le_bytes([b[0], b[1]]))
    }

    fn u32(&mut self) -> Result<u32, DeltaError> {
        let b = self.take(4)?;
        Ok(u32::from_le_bytes([b[0], b[1], b[2], b[3]]))
    }

    fn f32(&mut self) -> Result<f32, DeltaError> {
        let b = self.take(4)?;
        Ok(f32::from_le_bytes([b[0], b[1], b[2], b[3]]))
    }

    fn skip(&mut self, n: usize) -> Result<(), DeltaError> {
        self.take(n).map(|_| ())
    }

    fn remaining(&self) -> usize {
        self.end - self.pos
    }
}

/// Unaligned LE reads at fixed offsets within the (size-checked) CORE block.
fn u16_at(core: &[u8], off: usize) -> u16 {
    u16::from_le_bytes([core[off], core[off + 1]])
}

fn u32_at(core: &[u8], off: usize) -> u32 {
    u32::from_le_bytes([core[off], core[off + 1], core[off + 2], core[off + 3]])
}

fn f32_at(core: &[u8], off: usize) -> f32 {
    f32::from_le_bytes([core[off], core[off + 1], core[off + 2], core[off + 3]])
}

fn blend_mode(byte: u8) -> Result<BlendMode, DeltaError> {
    BlendMode::from_byte(byte).ok_or(DeltaError::UnknownKind(byte))
}

/// Parse one PAINT block (shared by fills + strokes).
fn parse_paint(c: &mut Cursor) -> Result<Paint, DeltaError> {
    let paint_type = c.u8()?;
    if paint_type == PAINT_SOLID {
        return Ok(Paint::Solid { rgba: c.u32()? });
    }
    // Reject an unknown type byte BEFORE consuming the stop list — otherwise
    // garbage bytes get read as a stop count and the wire-drift case surfaces
    // as a misleading `Truncated` instead of `UnknownKind`.
    if !matches!(
        paint_type,
        PAINT_LINEAR | PAINT_RADIAL | PAINT_ANGULAR | PAINT_DIAMOND
    ) {
        return Err(DeltaError::UnknownKind(paint_type));
    }
    // All gradient types start with the stop list.
    let stop_count = c.u16()? as usize;
    let mut stops = Vec::with_capacity(stop_count.min(c.remaining() / 8));
    for _ in 0..stop_count {
        stops.push(GradientStop {
            position: c.f32()?,
            rgba: c.u32()?,
        });
    }
    match paint_type {
        PAINT_LINEAR => Ok(Paint::Linear {
            stops,
            angle: c.f32()?,
        }),
        PAINT_RADIAL => Ok(Paint::Radial {
            stops,
            center: (c.f32()?, c.f32()?),
            radius: (c.f32()?, c.f32()?),
        }),
        PAINT_ANGULAR => Ok(Paint::Angular {
            stops,
            center: (c.f32()?, c.f32()?),
            angle: c.f32()?,
        }),
        PAINT_DIAMOND => Ok(Paint::Diamond {
            stops,
            center: (c.f32()?, c.f32()?),
            radius: (c.f32()?, c.f32()?),
        }),
        other => Err(DeltaError::UnknownKind(other)),
    }
}

/// FILL: visible u8 + blendMode u8 + pad u16 + opacity f32 + PAINT.
fn parse_fills(c: &mut Cursor) -> Result<Vec<Fill>, DeltaError> {
    let count = c.u16()? as usize;
    let mut fills = Vec::with_capacity(count.min(c.remaining() / 8));
    for _ in 0..count {
        let visible = c.u8()? != 0;
        let blend = blend_mode(c.u8()?)?;
        c.skip(2)?; // pad
        let opacity = c.f32()?;
        fills.push(Fill {
            visible,
            blend_mode: blend,
            opacity,
            paint: parse_paint(c)?,
        });
    }
    Ok(fills)
}

/// STROKE: visible u8 + blendMode u8 + position u8 + pad u8 + opacity f32 +
/// width f32 + PAINT.
fn parse_strokes(c: &mut Cursor) -> Result<Vec<Stroke>, DeltaError> {
    let count = c.u16()? as usize;
    let mut strokes = Vec::with_capacity(count.min(c.remaining() / 12));
    for _ in 0..count {
        let visible = c.u8()? != 0;
        let blend = blend_mode(c.u8()?)?;
        let position_byte = c.u8()?;
        let position =
            StrokePosition::from_byte(position_byte).ok_or(DeltaError::UnknownKind(position_byte))?;
        c.skip(1)?; // pad
        let opacity = c.f32()?;
        let width = c.f32()?;
        strokes.push(Stroke {
            visible,
            blend_mode: blend,
            position,
            opacity,
            width,
            paint: parse_paint(c)?,
        });
    }
    Ok(strokes)
}

/// EFFECT (24 B): type u8 + visible u8 + pad u16 + rgba u32 + offsetX f32 +
/// offsetY f32 + radius f32 + spread f32.
fn parse_effects(c: &mut Cursor) -> Result<Vec<Effect>, DeltaError> {
    let count = c.u16()? as usize;
    let mut effects = Vec::with_capacity(count.min(c.remaining() / 24));
    for _ in 0..count {
        let kind_byte = c.u8()?;
        let kind = EffectKind::from_byte(kind_byte).ok_or(DeltaError::UnknownKind(kind_byte))?;
        let visible = c.u8()? != 0;
        c.skip(2)?; // pad
        effects.push(Effect {
            kind,
            visible,
            rgba: c.u32()?,
            offset: (c.f32()?, c.f32()?),
            radius: c.f32()?,
            spread: c.f32()?,
        });
    }
    Ok(effects)
}

/// POINTS: count u16 + startArrowhead u8 + endArrowhead u8 + (x, y) f32 pairs.
fn parse_points(c: &mut Cursor) -> Result<PointsData, DeltaError> {
    let count = c.u16()? as usize;
    let start_byte = c.u8()?;
    let end_byte = c.u8()?;
    let start_arrowhead =
        ArrowheadKind::from_byte(start_byte).ok_or(DeltaError::UnknownKind(start_byte))?;
    let end_arrowhead =
        ArrowheadKind::from_byte(end_byte).ok_or(DeltaError::UnknownKind(end_byte))?;
    let mut points = Vec::with_capacity(count.min(c.remaining() / 8));
    for _ in 0..count {
        points.push((c.f32()?, c.f32()?));
    }
    Ok(PointsData {
        start_arrowhead,
        end_arrowhead,
        points,
    })
}

/// PATH: fillRule u8 + pad u8 + subPathCount u16; per sub-path closed u8 + pad
/// u8 + vertexCount u16; per vertex 28 B (x, y, hIn, hOut f32×6 + vertexType
/// u8 + handleFlags u8 + pad u8×2). A handle is `None` when its flag bit is
/// cleared — the f32 slots are carried on the wire but ignored.
fn parse_path(c: &mut Cursor) -> Result<PathData, DeltaError> {
    let rule_byte = c.u8()?;
    let fill_rule = FillRule::from_byte(rule_byte).ok_or(DeltaError::UnknownKind(rule_byte))?;
    c.skip(1)?; // pad
    let sub_path_count = c.u16()? as usize;
    let mut sub_paths = Vec::with_capacity(sub_path_count.min(c.remaining() / 4));
    for _ in 0..sub_path_count {
        let closed = c.u8()? != 0;
        c.skip(1)?; // pad
        let vertex_count = c.u16()? as usize;
        let mut vertices = Vec::with_capacity(vertex_count.min(c.remaining() / 28));
        for _ in 0..vertex_count {
            let x = c.f32()?;
            let y = c.f32()?;
            let h_in = (c.f32()?, c.f32()?);
            let h_out = (c.f32()?, c.f32()?);
            let type_byte = c.u8()?;
            let vertex_type =
                VertexType::from_byte(type_byte).ok_or(DeltaError::UnknownKind(type_byte))?;
            let handle_flags = c.u8()?;
            c.skip(2)?; // pad
            vertices.push(PathVertex {
                x,
                y,
                handle_in: (handle_flags & HANDLE_FLAG_IN != 0).then_some(h_in),
                handle_out: (handle_flags & HANDLE_FLAG_OUT != 0).then_some(h_out),
                vertex_type,
            });
        }
        sub_paths.push(SubPath { closed, vertices });
    }
    Ok(PathData {
        fill_rule,
        sub_paths,
    })
}

/// IMAGE (8 B): assetId u32 + fit u8 + pad u8×3.
fn parse_image(c: &mut Cursor) -> Result<ImageRef, DeltaError> {
    let asset_id = c.u32()?;
    let fit_byte = c.u8()?;
    let fit = ImageFit::from_byte(fit_byte).ok_or(DeltaError::UnknownKind(fit_byte))?;
    c.skip(3)?; // pad
    Ok(ImageRef { asset_id, fit })
}

/// BRIDGE to A.8: derive the LEGACY v1 `fill_rgba` from the FIRST VISIBLE
/// SOLID fill, with the alpha byte premultiplied by the fill's opacity (v1
/// semantics: `a = round(color_alpha_byte × opacity)`) — so `render/paint.rs`
/// paints correctly between A.6 and A.8. 0 (fully transparent) when no
/// visible solid fill exists.
fn legacy_fill_rgba(fills: &[Fill]) -> u32 {
    for fill in fills {
        if !fill.visible {
            continue;
        }
        if let Paint::Solid { rgba } = fill.paint {
            let alpha = ((rgba & 0xff) as f32 * fill.opacity)
                .round()
                .clamp(0.0, 255.0) as u32;
            return (rgba & 0xffff_ff00) | alpha;
        }
    }
    0
}

/// Parse one UPSERT body (CORE + mask-gated sections) into a `Shape`.
fn parse_upsert(buf: &[u8], body_off: usize, body_end: usize) -> Result<Shape, DeltaError> {
    if body_end - body_off < UPSERT_CORE_SIZE {
        return Err(DeltaError::Truncated);
    }
    let core = &buf[body_off..body_off + UPSERT_CORE_SIZE];

    let kind_byte = core[OFFSET_KIND];
    let kind = Kind::from_byte(kind_byte).ok_or(DeltaError::UnknownKind(kind_byte))?;
    let flags = core[OFFSET_FLAGS];
    let blend = blend_mode(core[OFFSET_BLENDMODE])?;
    let section_mask = u16_at(core, OFFSET_SECTIONMASK);

    // Variable sections follow the CORE block in the FIXED wire order.
    let mut c = Cursor::new(buf, body_off + UPSERT_CORE_SIZE, body_end);
    let fills = if section_mask & SECTION_BIT_FILLS != 0 {
        parse_fills(&mut c)?
    } else {
        Vec::new()
    };
    let strokes = if section_mask & SECTION_BIT_STROKES != 0 {
        parse_strokes(&mut c)?
    } else {
        Vec::new()
    };
    let effects = if section_mask & SECTION_BIT_EFFECTS != 0 {
        parse_effects(&mut c)?
    } else {
        Vec::new()
    };
    let points = if section_mask & SECTION_BIT_POINTS != 0 {
        Some(parse_points(&mut c)?)
    } else {
        None
    };
    let path = if section_mask & SECTION_BIT_PATH != 0 {
        Some(parse_path(&mut c)?)
    } else {
        None
    };
    let image = if section_mask & SECTION_BIT_IMAGE != 0 {
        Some(parse_image(&mut c)?)
    } else {
        None
    };

    // The parsed length must agree exactly with the record's declared bodyLen.
    if c.pos != body_end {
        return Err(DeltaError::BodyLenMismatch);
    }

    let fill_rgba = legacy_fill_rgba(&fills);
    Ok(Shape {
        id: u32_at(core, OFFSET_ID),
        parent: u32_at(core, OFFSET_PARENT),
        kind,
        x: f32_at(core, OFFSET_X),
        y: f32_at(core, OFFSET_Y),
        w: f32_at(core, OFFSET_W),
        h: f32_at(core, OFFSET_H),
        rotation: f32_at(core, OFFSET_ROTATION),
        opacity: f32_at(core, OFFSET_OPACITY),
        visible: flags & CORE_FLAG_VISIBLE != 0,
        clip_content: flags & CORE_FLAG_CLIP_CONTENT != 0,
        flip_horizontal: flags & CORE_FLAG_FLIP_HORIZONTAL != 0,
        blend_mode: blend,
        corner_radius: [
            f32_at(core, OFFSET_CORNERRADIUS),
            f32_at(core, OFFSET_CORNERRADIUS + 4),
            f32_at(core, OFFSET_CORNERRADIUS + 8),
            f32_at(core, OFFSET_CORNERRADIUS + 12),
        ],
        corner_smoothing: f32_at(core, OFFSET_CORNERSMOOTHING),
        fills,
        strokes,
        effects,
        points,
        path,
        image,
        fill_rgba,
    })
}

/// Validate the header, then apply every record to `pool`. A BULK header
/// clears the pool first (full reset). Header-level failures (magic/version)
/// return `Err` before any mutation; a RECORD-level failure mid-buffer leaves
/// the records before it applied — fail-fast callers re-bulk after an error
/// (same contract as v1).
pub fn apply_delta_v2(pool: &mut ShapesPool, buf: &[u8]) -> Result<AppliedDelta, DeltaError> {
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
                applied.upserted.push(shape.id);
                pool.upsert(shape);
            }
            OP_REMOVE => {
                if body_len != REMOVE_SIZE {
                    return Err(DeltaError::BodyLenMismatch);
                }
                let id = u32_at(buf, body_off);
                applied.removed.extend(pool.remove(id));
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
                if !pool.reorder_children(parent, &ids) {
                    return Err(DeltaError::BadReorder);
                }
                applied.reordered.push(parent);
            }
            other => return Err(DeltaError::UnknownOp(other)),
        }
        cursor = body_end;
    }

    Ok(applied)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::delta::generated_layout_v2::{
        BLEND_MULTIPLY, BLEND_NORMAL, DELTA_MAGIC_BYTES, EFFECT_DROP_SHADOW, KIND_ELLIPSE,
        KIND_FRAME, KIND_IMAGE, KIND_LINE, KIND_PATH, KIND_RECT, KIND_TEXT,
    };
    use crate::scene::paint_data::{
        WIRE_ARROWHEAD_ARROW, WIRE_ARROWHEAD_NONE, WIRE_FILL_RULE_EVENODD, WIRE_IMAGE_FIT_COVER,
        WIRE_STROKE_INSIDE, WIRE_VERTEX_MIRRORED, WIRE_VERTEX_STRAIGHT,
    };

    // -- byte-by-byte v2 buffer builders ------------------------------------

    /// Write a 12-byte v2 header. `bulk` sets the BULK flag.
    fn write_header(buf: &mut Vec<u8>, count: u32, bulk: bool) {
        buf.extend_from_slice(&DELTA_MAGIC_BYTES);
        buf.extend_from_slice(&DELTA_V2_VERSION.to_le_bytes());
        buf.extend_from_slice(&count.to_le_bytes());
        let flags: u16 = if bulk { HEADER_FLAG_BULK } else { 0 };
        buf.extend_from_slice(&flags.to_le_bytes());
        debug_assert_eq!(buf.len(), HEADER_SIZE);
    }

    /// Append one 8-byte record tag (op u8 + pad u8×3 + bodyLen u32).
    fn write_tag(buf: &mut Vec<u8>, op: u8, body_len: u32) {
        buf.push(op);
        buf.extend_from_slice(&[0u8; 3]);
        buf.extend_from_slice(&body_len.to_le_bytes());
    }

    /// Spec for one UPSERT CORE block. Geometry left settable; pads zero.
    struct CoreSpec {
        id: u32,
        parent: u32,
        kind: u8,
        flags: u8,
        blend: u8,
        x: f32,
        y: f32,
        w: f32,
        h: f32,
        rotation: f32,
        opacity: f32,
        corner_radius: [f32; 4],
        corner_smoothing: f32,
        section_mask: u16,
    }

    impl CoreSpec {
        fn new(id: u32, parent: u32, kind: u8) -> Self {
            Self {
                id,
                parent,
                kind,
                flags: CORE_FLAG_VISIBLE,
                blend: BLEND_NORMAL,
                x: 0.0,
                y: 0.0,
                w: 0.0,
                h: 0.0,
                rotation: 0.0,
                opacity: 1.0,
                corner_radius: [0.0; 4],
                corner_smoothing: 0.0,
                section_mask: 0,
            }
        }
    }

    /// Build the fixed 64-byte CORE block from a spec via the generated offsets.
    fn core_bytes(spec: &CoreSpec) -> Vec<u8> {
        let mut core = vec![0u8; UPSERT_CORE_SIZE];
        core[OFFSET_ID..OFFSET_ID + 4].copy_from_slice(&spec.id.to_le_bytes());
        core[OFFSET_PARENT..OFFSET_PARENT + 4].copy_from_slice(&spec.parent.to_le_bytes());
        core[OFFSET_KIND] = spec.kind;
        core[OFFSET_FLAGS] = spec.flags;
        core[OFFSET_BLENDMODE] = spec.blend;
        core[OFFSET_X..OFFSET_X + 4].copy_from_slice(&spec.x.to_le_bytes());
        core[OFFSET_Y..OFFSET_Y + 4].copy_from_slice(&spec.y.to_le_bytes());
        core[OFFSET_W..OFFSET_W + 4].copy_from_slice(&spec.w.to_le_bytes());
        core[OFFSET_H..OFFSET_H + 4].copy_from_slice(&spec.h.to_le_bytes());
        core[OFFSET_ROTATION..OFFSET_ROTATION + 4].copy_from_slice(&spec.rotation.to_le_bytes());
        core[OFFSET_OPACITY..OFFSET_OPACITY + 4].copy_from_slice(&spec.opacity.to_le_bytes());
        for (i, r) in spec.corner_radius.iter().enumerate() {
            let off = OFFSET_CORNERRADIUS + i * 4;
            core[off..off + 4].copy_from_slice(&r.to_le_bytes());
        }
        core[OFFSET_CORNERSMOOTHING..OFFSET_CORNERSMOOTHING + 4]
            .copy_from_slice(&spec.corner_smoothing.to_le_bytes());
        core[OFFSET_SECTIONMASK..OFFSET_SECTIONMASK + 2]
            .copy_from_slice(&spec.section_mask.to_le_bytes());
        core
    }

    /// Append a full UPSERT record (tag + CORE + raw section bytes).
    fn write_upsert(buf: &mut Vec<u8>, spec: &CoreSpec, sections: &[u8]) {
        write_tag(buf, OP_UPSERT, (UPSERT_CORE_SIZE + sections.len()) as u32);
        buf.extend_from_slice(&core_bytes(spec));
        buf.extend_from_slice(sections);
    }

    fn write_remove(buf: &mut Vec<u8>, id: u32) {
        write_tag(buf, OP_REMOVE, REMOVE_SIZE as u32);
        buf.extend_from_slice(&id.to_le_bytes());
    }

    fn write_reorder(buf: &mut Vec<u8>, parent: u32, ids: &[u32]) {
        write_tag(buf, OP_REORDER, (8 + ids.len() * 4) as u32);
        buf.extend_from_slice(&parent.to_le_bytes());
        buf.extend_from_slice(&(ids.len() as u32).to_le_bytes());
        for id in ids {
            buf.extend_from_slice(&id.to_le_bytes());
        }
    }

    // -- section byte builders (mirror encodeSections.ts) --------------------

    /// One FILL item with a solid paint (8 B header + 5 B paint).
    fn fill_solid_bytes(visible: bool, blend: u8, opacity: f32, rgba: u32) -> Vec<u8> {
        let mut b = Vec::new();
        b.push(u8::from(visible));
        b.push(blend);
        b.extend_from_slice(&[0u8; 2]); // pad
        b.extend_from_slice(&opacity.to_le_bytes());
        b.push(PAINT_SOLID);
        b.extend_from_slice(&rgba.to_le_bytes());
        b
    }

    /// One FILL item with a linear-gradient paint.
    fn fill_linear_bytes(opacity: f32, stops: &[(f32, u32)], angle: f32) -> Vec<u8> {
        let mut b = Vec::new();
        b.push(1); // visible
        b.push(BLEND_NORMAL);
        b.extend_from_slice(&[0u8; 2]); // pad
        b.extend_from_slice(&opacity.to_le_bytes());
        b.push(PAINT_LINEAR);
        b.extend_from_slice(&(stops.len() as u16).to_le_bytes());
        for (pos, rgba) in stops {
            b.extend_from_slice(&pos.to_le_bytes());
            b.extend_from_slice(&rgba.to_le_bytes());
        }
        b.extend_from_slice(&angle.to_le_bytes());
        b
    }

    /// A whole FILLS section: count u16 + items.
    fn fills_section(items: &[Vec<u8>]) -> Vec<u8> {
        let mut b = Vec::new();
        b.extend_from_slice(&(items.len() as u16).to_le_bytes());
        for item in items {
            b.extend_from_slice(item);
        }
        b
    }

    /// A whole STROKES section with one inside-aligned solid stroke.
    fn strokes_section_one_solid(width: f32, opacity: f32, rgba: u32) -> Vec<u8> {
        let mut b = Vec::new();
        b.extend_from_slice(&1u16.to_le_bytes());
        b.push(1); // visible
        b.push(BLEND_MULTIPLY);
        b.push(WIRE_STROKE_INSIDE);
        b.push(0); // pad
        b.extend_from_slice(&opacity.to_le_bytes());
        b.extend_from_slice(&width.to_le_bytes());
        b.push(PAINT_SOLID);
        b.extend_from_slice(&rgba.to_le_bytes());
        b
    }

    /// A whole EFFECTS section with one drop shadow.
    fn effects_section_one_shadow(rgba: u32, ox: f32, oy: f32, radius: f32, spread: f32) -> Vec<u8> {
        let mut b = Vec::new();
        b.extend_from_slice(&1u16.to_le_bytes());
        b.push(EFFECT_DROP_SHADOW);
        b.push(1); // visible
        b.extend_from_slice(&[0u8; 2]); // pad
        b.extend_from_slice(&rgba.to_le_bytes());
        b.extend_from_slice(&ox.to_le_bytes());
        b.extend_from_slice(&oy.to_le_bytes());
        b.extend_from_slice(&radius.to_le_bytes());
        b.extend_from_slice(&spread.to_le_bytes());
        b
    }

    /// A whole POINTS section.
    fn points_section(points: &[(f32, f32)], start: u8, end: u8) -> Vec<u8> {
        let mut b = Vec::new();
        b.extend_from_slice(&(points.len() as u16).to_le_bytes());
        b.push(start);
        b.push(end);
        for (x, y) in points {
            b.extend_from_slice(&x.to_le_bytes());
            b.extend_from_slice(&y.to_le_bytes());
        }
        b
    }

    /// One 28-byte PATH vertex.
    fn vertex_bytes(
        x: f32,
        y: f32,
        h_in: (f32, f32),
        h_out: (f32, f32),
        vertex_type: u8,
        handle_flags: u8,
    ) -> Vec<u8> {
        let mut b = Vec::new();
        b.extend_from_slice(&x.to_le_bytes());
        b.extend_from_slice(&y.to_le_bytes());
        b.extend_from_slice(&h_in.0.to_le_bytes());
        b.extend_from_slice(&h_in.1.to_le_bytes());
        b.extend_from_slice(&h_out.0.to_le_bytes());
        b.extend_from_slice(&h_out.1.to_le_bytes());
        b.push(vertex_type);
        b.push(handle_flags);
        b.extend_from_slice(&[0u8; 2]); // pad
        b
    }

    /// A whole PATH section with one sub-path.
    fn path_section(fill_rule: u8, closed: bool, vertices: &[Vec<u8>]) -> Vec<u8> {
        let mut b = Vec::new();
        b.push(fill_rule);
        b.push(0); // pad
        b.extend_from_slice(&1u16.to_le_bytes()); // subPathCount
        b.push(u8::from(closed));
        b.push(0); // pad
        b.extend_from_slice(&(vertices.len() as u16).to_le_bytes());
        for v in vertices {
            b.extend_from_slice(v);
        }
        b
    }

    /// A whole IMAGE section (8 B).
    fn image_section(asset_id: u32, fit: u8) -> Vec<u8> {
        let mut b = Vec::new();
        b.extend_from_slice(&asset_id.to_le_bytes());
        b.push(fit);
        b.extend_from_slice(&[0u8; 3]); // pad
        b
    }

    /// BULK buffer: ellipse id=1 at root with TWO solid fills.
    fn buffer_ellipse_two_fills() -> Vec<u8> {
        let mut buf = Vec::new();
        write_header(&mut buf, 1, true);
        let mut spec = CoreSpec::new(1, 0, KIND_ELLIPSE);
        spec.section_mask = SECTION_BIT_FILLS;
        // Fill 0: half-opacity red with a STRAIGHT 0x80 alpha byte; fill 1:
        // opaque green. Straight alpha must survive (no premultiplication).
        let sections = fills_section(&[
            fill_solid_bytes(true, BLEND_NORMAL, 0.5, 0xFF000080),
            fill_solid_bytes(true, BLEND_MULTIPLY, 1.0, 0x00FF00FF),
        ]);
        write_upsert(&mut buf, &spec, &sections);
        buf
    }

    /// BULK buffer: frame id=1 with three rect children 2, 3, 4 (in order).
    fn buffer_frame_three_children() -> Vec<u8> {
        let mut buf = Vec::new();
        write_header(&mut buf, 4, true);
        write_upsert(&mut buf, &CoreSpec::new(1, 0, KIND_FRAME), &[]);
        for id in 2..=4 {
            write_upsert(&mut buf, &CoreSpec::new(id, 1, KIND_RECT), &[]);
        }
        buf
    }

    // -- tests ----------------------------------------------------------------

    #[test]
    fn ellipse_with_two_fills_round_trips_straight_alpha() {
        let mut pool = ShapesPool::new();
        apply_delta_v2(&mut pool, &buffer_ellipse_two_fills()).unwrap();
        let shape = pool.get(1).unwrap();
        assert_eq!(shape.kind, Kind::Ellipse);
        assert_eq!(shape.fills.len(), 2);
        // Straight stop/color alpha preserved — the 0x80 alpha byte is NOT
        // premultiplied by the 0.5 fill opacity in the decoded Fill.
        assert_eq!(shape.fills[0].paint, Paint::Solid { rgba: 0xFF000080 });
        assert_eq!(shape.fills[0].opacity, 0.5);
        assert_eq!(shape.fills[0].blend_mode, BlendMode::Normal);
        assert_eq!(shape.fills[1].paint, Paint::Solid { rgba: 0x00FF00FF });
        assert_eq!(shape.fills[1].blend_mode, BlendMode::Multiply);
    }

    #[test]
    fn bridge_fill_rgba_is_first_visible_solid_premultiplied() {
        // BRIDGE to A.8: fill[0] is visible solid 0xFF000080 at opacity 0.5 →
        // legacy alpha = round(0x80 × 0.5) = 0x40.
        let mut pool = ShapesPool::new();
        apply_delta_v2(&mut pool, &buffer_ellipse_two_fills()).unwrap();
        assert_eq!(pool.get(1).unwrap().fill_rgba, 0xFF000040);
    }

    #[test]
    fn bridge_fill_rgba_skips_invisible_and_gradient_fills() {
        let mut buf = Vec::new();
        write_header(&mut buf, 1, true);
        let mut spec = CoreSpec::new(1, 0, KIND_RECT);
        spec.section_mask = SECTION_BIT_FILLS;
        let sections = fills_section(&[
            fill_solid_bytes(false, BLEND_NORMAL, 1.0, 0x112233FF), // invisible
            fill_linear_bytes(1.0, &[(0.0, 0xFF0000FF), (1.0, 0x0000FFFF)], 90.0), // gradient
            fill_solid_bytes(true, BLEND_NORMAL, 1.0, 0x00FF00FF), // ← the bridge pick
        ]);
        write_upsert(&mut buf, &spec, &sections);

        let mut pool = ShapesPool::new();
        apply_delta_v2(&mut pool, &buf).unwrap();
        let shape = pool.get(1).unwrap();
        assert_eq!(shape.fills.len(), 3);
        assert_eq!(shape.fill_rgba, 0x00FF00FF);
        // The gradient itself round-tripped.
        assert_eq!(
            shape.fills[1].paint,
            Paint::Linear {
                stops: vec![
                    GradientStop { position: 0.0, rgba: 0xFF0000FF },
                    GradientStop { position: 1.0, rgba: 0x0000FFFF },
                ],
                angle: 90.0,
            }
        );
    }

    #[test]
    fn reorder_reorders_children_of() {
        let mut pool = ShapesPool::new();
        apply_delta_v2(&mut pool, &buffer_frame_three_children()).unwrap();
        assert_eq!(pool.children_of(1), &[2, 3, 4]);

        let mut buf = Vec::new();
        write_header(&mut buf, 1, false);
        write_reorder(&mut buf, 1, &[4, 2, 3]);
        let applied = apply_delta_v2(&mut pool, &buf).unwrap();
        assert_eq!(pool.children_of(1), &[4, 2, 3]);
        assert_eq!(applied.reordered, vec![1]);
    }

    #[test]
    fn reorder_with_mismatched_id_set_is_bad_reorder() {
        let mut pool = ShapesPool::new();
        apply_delta_v2(&mut pool, &buffer_frame_three_children()).unwrap();

        let mut buf = Vec::new();
        write_header(&mut buf, 1, false);
        write_reorder(&mut buf, 1, &[4, 2, 99]); // 99 is not a child of 1
        assert_eq!(
            apply_delta_v2(&mut pool, &buf),
            Err(DeltaError::BadReorder)
        );
        // The pool's order is untouched.
        assert_eq!(pool.children_of(1), &[2, 3, 4]);
    }

    #[test]
    fn truncation_inside_a_section_is_truncated() {
        let mut buf = buffer_ellipse_two_fills();
        buf.truncate(buf.len() - 6); // chop into the second fill's paint
        assert_eq!(
            apply_delta_v2(&mut ShapesPool::new(), &buf),
            Err(DeltaError::Truncated)
        );

        // Also: buffer long enough, but the declared bodyLen ends INSIDE the
        // sections the mask demands → the bounded section reader runs out.
        let mut short = Vec::new();
        write_header(&mut short, 1, true);
        let mut spec = CoreSpec::new(1, 0, KIND_ELLIPSE);
        spec.section_mask = SECTION_BIT_FILLS;
        let sections = fills_section(&[fill_solid_bytes(true, BLEND_NORMAL, 1.0, 0xFF0000FF)]);
        // Declare a body 4 bytes shorter than the sections actually need,
        // and append that truncated body.
        write_tag(
            &mut short,
            OP_UPSERT,
            (UPSERT_CORE_SIZE + sections.len() - 4) as u32,
        );
        short.extend_from_slice(&core_bytes(&spec));
        short.extend_from_slice(&sections[..sections.len() - 4]);
        assert_eq!(
            apply_delta_v2(&mut ShapesPool::new(), &short),
            Err(DeltaError::Truncated)
        );
    }

    #[test]
    fn body_len_disagreeing_with_parsed_length_is_mismatch() {
        // bodyLen declares 4 EXTRA bytes after the sections; parsing consumes
        // CORE + fills only → cursor lands short of body_end.
        let mut buf = Vec::new();
        write_header(&mut buf, 1, true);
        let mut spec = CoreSpec::new(1, 0, KIND_ELLIPSE);
        spec.section_mask = SECTION_BIT_FILLS;
        let sections = fills_section(&[fill_solid_bytes(true, BLEND_NORMAL, 1.0, 0xFF0000FF)]);
        write_tag(
            &mut buf,
            OP_UPSERT,
            (UPSERT_CORE_SIZE + sections.len() + 4) as u32,
        );
        buf.extend_from_slice(&core_bytes(&spec));
        buf.extend_from_slice(&sections);
        buf.extend_from_slice(&[0u8; 4]); // the over-declared slack
        assert_eq!(
            apply_delta_v2(&mut ShapesPool::new(), &buf),
            Err(DeltaError::BodyLenMismatch)
        );
    }

    #[test]
    fn v1_version_is_rejected() {
        let mut buf = Vec::new();
        buf.extend_from_slice(&DELTA_MAGIC_BYTES);
        buf.extend_from_slice(&1u16.to_le_bytes()); // version 1
        buf.extend_from_slice(&0u32.to_le_bytes());
        buf.extend_from_slice(&0u16.to_le_bytes());
        assert_eq!(
            apply_delta_v2(&mut ShapesPool::new(), &buf),
            Err(DeltaError::Version(1))
        );
    }

    #[test]
    fn kind_text_is_rejected() {
        let mut buf = Vec::new();
        write_header(&mut buf, 1, true);
        write_upsert(&mut buf, &CoreSpec::new(1, 0, KIND_TEXT), &[]);
        assert_eq!(
            apply_delta_v2(&mut ShapesPool::new(), &buf),
            Err(DeltaError::UnknownKind(KIND_TEXT))
        );
    }

    #[test]
    fn rejects_wrong_magic_and_unknown_op() {
        let mut buf = buffer_ellipse_two_fills();
        buf[0] ^= 0xff;
        assert_eq!(
            apply_delta_v2(&mut ShapesPool::new(), &buf),
            Err(DeltaError::Magic)
        );

        let mut buf2 = Vec::new();
        write_header(&mut buf2, 1, true);
        write_tag(&mut buf2, 9, 0);
        assert_eq!(
            apply_delta_v2(&mut ShapesPool::new(), &buf2),
            Err(DeltaError::UnknownOp(9))
        );
    }

    #[test]
    fn forward_parent_reference_is_legal() {
        // Incremental buffer: child (parent=1) BEFORE its parent's own UPSERT —
        // the documented forward-reference contract.
        let mut buf = Vec::new();
        write_header(&mut buf, 2, false);
        write_upsert(&mut buf, &CoreSpec::new(2, 1, KIND_RECT), &[]);
        write_upsert(&mut buf, &CoreSpec::new(1, 0, KIND_FRAME), &[]);

        let mut pool = ShapesPool::new();
        apply_delta_v2(&mut pool, &buf).unwrap();
        assert_eq!(pool.len(), 2);
        assert_eq!(pool.children_of(1), &[2]);
        assert_eq!(pool.roots(), &[1]);
    }

    #[test]
    fn full_section_record_round_trips_all_fields() {
        let mut buf = Vec::new();
        write_header(&mut buf, 1, true);
        let mut spec = CoreSpec::new(7, 0, KIND_LINE);
        spec.flags = CORE_FLAG_VISIBLE | CORE_FLAG_CLIP_CONTENT | CORE_FLAG_FLIP_HORIZONTAL;
        spec.blend = BLEND_MULTIPLY;
        spec.x = 1.5;
        spec.y = -2.5;
        spec.w = 100.0;
        spec.h = 50.0;
        spec.rotation = 45.0;
        spec.opacity = 0.75;
        spec.corner_radius = [1.0, 2.0, 3.0, 4.0];
        spec.corner_smoothing = 0.6;
        spec.section_mask =
            SECTION_BIT_FILLS | SECTION_BIT_STROKES | SECTION_BIT_EFFECTS | SECTION_BIT_POINTS;

        let mut sections = Vec::new();
        sections.extend_from_slice(&fills_section(&[fill_solid_bytes(
            true,
            BLEND_NORMAL,
            0.9,
            0x336699FF,
        )]));
        sections.extend_from_slice(&strokes_section_one_solid(2.5, 0.8, 0x000000FF));
        sections.extend_from_slice(&effects_section_one_shadow(0x00000080, 3.0, 4.0, 8.0, 1.0));
        sections.extend_from_slice(&points_section(
            &[(0.0, 0.0), (100.0, 50.0)],
            WIRE_ARROWHEAD_NONE,
            WIRE_ARROWHEAD_ARROW,
        ));
        write_upsert(&mut buf, &spec, &sections);

        let mut pool = ShapesPool::new();
        apply_delta_v2(&mut pool, &buf).unwrap();
        let s = pool.get(7).unwrap();

        // CORE.
        assert_eq!(s.kind, Kind::Line);
        assert!(s.visible && s.clip_content && s.flip_horizontal);
        assert_eq!(s.blend_mode, BlendMode::Multiply);
        assert_eq!((s.x, s.y, s.w, s.h), (1.5, -2.5, 100.0, 50.0));
        assert_eq!((s.rotation, s.opacity), (45.0, 0.75));
        assert_eq!(s.corner_radius, [1.0, 2.0, 3.0, 4.0]);
        assert_eq!(s.corner_smoothing, 0.6);

        // Fills.
        assert_eq!(s.fills.len(), 1);
        assert_eq!(s.fills[0].opacity, 0.9);
        assert_eq!(s.fills[0].paint, Paint::Solid { rgba: 0x336699FF });

        // Strokes.
        assert_eq!(s.strokes.len(), 1);
        let stroke = &s.strokes[0];
        assert!(stroke.visible);
        assert_eq!(stroke.blend_mode, BlendMode::Multiply);
        assert_eq!(stroke.position, StrokePosition::Inside);
        assert_eq!((stroke.opacity, stroke.width), (0.8, 2.5));
        assert_eq!(stroke.paint, Paint::Solid { rgba: 0x000000FF });

        // Effects.
        assert_eq!(s.effects.len(), 1);
        let effect = &s.effects[0];
        assert_eq!(effect.kind, EffectKind::DropShadow);
        assert!(effect.visible);
        assert_eq!(effect.rgba, 0x00000080);
        assert_eq!(effect.offset, (3.0, 4.0));
        assert_eq!((effect.radius, effect.spread), (8.0, 1.0));

        // Points.
        let points = s.points.as_ref().unwrap();
        assert_eq!(points.start_arrowhead, ArrowheadKind::None);
        assert_eq!(points.end_arrowhead, ArrowheadKind::Arrow);
        assert_eq!(points.points, vec![(0.0, 0.0), (100.0, 50.0)]);
        assert!(s.path.is_none() && s.image.is_none());
    }

    #[test]
    fn path_vertex_handle_flags_gate_optionals() {
        let mut buf = Vec::new();
        write_header(&mut buf, 1, true);
        let mut spec = CoreSpec::new(1, 0, KIND_PATH);
        spec.section_mask = SECTION_BIT_PATH;
        // Vertex 0: both handle slots carry numbers, but ONLY the OUT bit is
        // set → handle_in must decode as None despite the non-zero bytes.
        // Vertex 1: no flags → both None.
        let sections = path_section(
            WIRE_FILL_RULE_EVENODD,
            true,
            &[
                vertex_bytes(
                    10.0,
                    20.0,
                    (7.0, 8.0),
                    (1.0, 2.0),
                    WIRE_VERTEX_MIRRORED,
                    HANDLE_FLAG_OUT,
                ),
                vertex_bytes(30.0, 40.0, (0.0, 0.0), (0.0, 0.0), WIRE_VERTEX_STRAIGHT, 0),
            ],
        );
        write_upsert(&mut buf, &spec, &sections);

        let mut pool = ShapesPool::new();
        apply_delta_v2(&mut pool, &buf).unwrap();
        let path = pool.get(1).unwrap().path.as_ref().unwrap().clone();
        assert_eq!(path.fill_rule, FillRule::EvenOdd);
        assert_eq!(path.sub_paths.len(), 1);
        assert!(path.sub_paths[0].closed);
        let v = &path.sub_paths[0].vertices;
        assert_eq!(v.len(), 2);
        assert_eq!((v[0].x, v[0].y), (10.0, 20.0));
        assert_eq!(v[0].handle_in, None);
        assert_eq!(v[0].handle_out, Some((1.0, 2.0)));
        assert_eq!(v[0].vertex_type, VertexType::Mirrored);
        assert_eq!(v[1].handle_in, None);
        assert_eq!(v[1].handle_out, None);
    }

    #[test]
    fn image_section_round_trips() {
        let mut buf = Vec::new();
        write_header(&mut buf, 1, true);
        let mut spec = CoreSpec::new(1, 0, KIND_IMAGE);
        spec.section_mask = SECTION_BIT_IMAGE;
        write_upsert(&mut buf, &spec, &image_section(42, WIRE_IMAGE_FIT_COVER));

        let mut pool = ShapesPool::new();
        apply_delta_v2(&mut pool, &buf).unwrap();
        let s = pool.get(1).unwrap();
        assert_eq!(s.kind, Kind::Image);
        assert_eq!(
            s.image,
            Some(ImageRef {
                asset_id: 42,
                fit: ImageFit::Cover,
            })
        );
        // No visible solid fill → the legacy bridge is fully transparent.
        assert_eq!(s.fill_rgba, 0);
    }

    #[test]
    fn bulk_resets_pool_and_remove_cascades() {
        let mut pool = ShapesPool::new();
        // Seed, then re-bulk: the old shape disappears.
        apply_delta_v2(&mut pool, &buffer_ellipse_two_fills()).unwrap();
        let applied = apply_delta_v2(&mut pool, &buffer_frame_three_children()).unwrap();
        assert!(applied.bulk);
        assert_eq!(applied.upserted, vec![1, 2, 3, 4]);
        assert_eq!(pool.len(), 4);

        // REMOVE the frame → children cascade, all reported.
        let mut buf = Vec::new();
        write_header(&mut buf, 1, false);
        write_remove(&mut buf, 1);
        let applied = apply_delta_v2(&mut pool, &buf).unwrap();
        let mut removed = applied.removed;
        removed.sort_unstable();
        assert_eq!(removed, vec![1, 2, 3, 4]);
        assert!(pool.is_empty());
    }
}
