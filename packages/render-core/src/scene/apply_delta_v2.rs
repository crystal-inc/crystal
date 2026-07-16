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
    OP_UPSERT, RECORD_TAG_V2_SIZE, REMOVE_SIZE, SECTION_BIT_COMPONENT_PROPS, SECTION_BIT_EFFECTS,
    SECTION_BIT_FILLS, SECTION_BIT_IMAGE, SECTION_BIT_PATH, SECTION_BIT_POINTS, SECTION_BIT_STROKES,
    SECTION_BIT_TEXT, UPSERT_CORE_SIZE,
};
use crate::delta::generated_layout_v2::{
    TEXT_CONTAINER_HEADER_SIZE, TEXT_CONTAINER_OFFSET_AUTORESIZE, TEXT_CONTAINER_OFFSET_MAXLINES,
    TEXT_CONTAINER_OFFSET_PARAGRAPHCOUNT, TEXT_CONTAINER_OFFSET_TEXTTRUNCATION,
    TEXT_CONTAINER_OFFSET_VERTICALALIGN, TEXT_PARAGRAPH_HEADER_SIZE,
    TEXT_PARAGRAPH_OFFSET_LISTLEVEL, TEXT_PARAGRAPH_OFFSET_LISTSTYLE,
    TEXT_PARAGRAPH_OFFSET_PARAGRAPHINDENT, TEXT_PARAGRAPH_OFFSET_PARAGRAPHSPACING,
    TEXT_PARAGRAPH_OFFSET_SPANCOUNT, TEXT_PARAGRAPH_OFFSET_TEXTALIGN, TEXT_SPAN_OFFSET_BYTELEN,
    TEXT_SPAN_OFFSET_COLOR, TEXT_SPAN_OFFSET_DECORATIONCOLOR, TEXT_SPAN_OFFSET_DECORATIONOFFSET,
    TEXT_SPAN_OFFSET_DECORATIONSTYLE, TEXT_SPAN_OFFSET_DECORATIONTHICKNESS,
    TEXT_SPAN_OFFSET_FONTID, TEXT_SPAN_OFFSET_FONTSIZE, TEXT_SPAN_OFFSET_FONTSTYLE,
    TEXT_SPAN_OFFSET_FONTWEIGHT, TEXT_SPAN_OFFSET_LETTERSPACING,
    TEXT_SPAN_OFFSET_LETTERSPACINGUNIT, TEXT_SPAN_OFFSET_LINEHEIGHT, TEXT_SPAN_OFFSET_LINEHEIGHTUNIT,
    TEXT_SPAN_OFFSET_PMSTART, TEXT_SPAN_OFFSET_TEXTCASE, TEXT_SPAN_OFFSET_TEXTDECORATION,
    TEXT_SPAN_RECORD_SIZE,
};
use crate::delta::generated_layout_v2::{
    CORE_FLAG_CLIP_CONTENT, CORE_FLAG_FLIP_HORIZONTAL, CORE_FLAG_VISIBLE, HANDLE_FLAG_IN,
    HANDLE_FLAG_OUT, OFFSET_BLENDMODE, OFFSET_CORNERRADIUS, OFFSET_CORNERSMOOTHING, OFFSET_FLAGS,
    OFFSET_H, OFFSET_ID, OFFSET_KIND, OFFSET_OPACITY, OFFSET_PARENT, OFFSET_ROTATION,
    OFFSET_SECTIONMASK, OFFSET_W, OFFSET_X, OFFSET_Y, OFFSET__RESERVED, PAINT_ANGULAR,
    PAINT_DIAMOND, PAINT_LINEAR, PAINT_RADIAL, PAINT_SOLID,
};

use super::paint_data::{
    ArrowheadKind, AutoResize, BlendMode, Effect, EffectKind, Fill, FillRule, GradientStop,
    ImageFit, ImageRef, LetterSpacingUnit, LineHeightUnit, ListStyle, Paint, PathData, PathVertex,
    PointsData, Stroke, StrokeCap, StrokePosition, SubPath, TextAlign, TextCase, TextDecoration,
    TextTruncation, VertexType, VerticalAlign,
};
use super::path_simplify::{compute_effective_areas, SIMPLIFY_MIN_VERTICES};
use super::shape::{Kind, PropValue, Shape};
use super::shapes_pool::{ShapesPool, ROOT_PARENT};
use crate::text::doc::{TextData, TextParagraph, TextSpan};

/// Header field offsets within the 12-byte header.
const HEADER_OFFSET_VERSION: usize = 4;
const HEADER_OFFSET_COUNT: usize = 6;
const HEADER_OFFSET_FLAGS: usize = 10;

/// Reader error — every way a delta buffer can fail validation.
///
/// FFI STATUS-CODE CONTRACT (render-core-audit P0 #19): `RenderState::apply_deltas`
/// (and the `apply_deltas` wasm export it backs) surfaces this enum across the FFI
/// boundary as a plain `i32` — `0` on success, a NEGATIVE code identifying the
/// variant on failure. The mapping is FIXED (never renumber an existing variant;
/// append new variants at the end with the next negative number) because the TS
/// side (`packages/renderer/src/render-core/`) hand-mirrors it for logging:
///
/// | Variant                | Code |
/// |-------------------------|------|
/// | `Magic`                 |  -1  |
/// | `Version(u16)`          |  -2  |
/// | `UnknownOp(u8)`         |  -3  |
/// | `UnknownKind(u8)`       |  -4  |
/// | `Truncated`             |  -5  |
/// | `BadReorder`            |  -6  |
/// | `BodyLenMismatch`       |  -7  |
/// | `ParentCycle`           |  -8  |
///
/// See `DeltaError::code()` below for the canonical (only) place this mapping is
/// materialized in Rust, and `wasm_api::apply_deltas`'s doc comment for the wire
/// contract (incl. the reserved uninitialized-core sentinel).
///
/// PARTIAL-APPLY CONTRACT: a body-level failure (any variant except `Magic` /
/// `Version`, which fail before touching the pool) can leave the buffer's
/// records BEFORE the failing one already applied to the `ShapesPool` — see
/// `apply_delta_v2`'s doc comment. `RenderState::apply_deltas_inner` does NOT
/// re-index the tile grid in that case (the early-return keeps the grid at its
/// pre-call state), so the pool and the grid can disagree. **The only legal next
/// delta after a negative status is a BULK buffer** (`serializeBulk` on the TS
/// side) — it unconditionally clears + rebuilds both the pool and the grid from
/// scratch, so a partial apply is never something callers need to reconcile
/// field-by-field. This crate does not attempt transactional (all-or-nothing)
/// apply — see the audit doc's reframe for why a resync-on-error protocol was
/// chosen instead.
#[derive(Debug, PartialEq)]
pub enum DeltaError {
    /// Magic bytes did not match `DELTA_MAGIC_LE`.
    Magic,
    /// Version field did not match `DELTA_V2_VERSION` — a stale or foreign
    /// buffer fails fast instead of being misparsed.
    Version(u16),
    /// Record tag carried an op byte outside {UPSERT, REMOVE, REORDER}.
    UnknownOp(u8),
    /// A body carried an enum byte outside the known set (node kind, paint
    /// type, effect type, blend mode, stroke position, arrowhead, vertex
    /// type, fill rule, image fit, or any TEXT sub-enum) — fail-fast on drift.
    UnknownKind(u8),
    /// The buffer was shorter than the header, a record's declared body, or a
    /// section claimed more bytes than its record body has left.
    Truncated,
    /// A REORDER's id list was not set-equal to the parent's current children.
    BadReorder,
    /// A record's declared `bodyLen` disagreed with the actually-parsed length.
    BodyLenMismatch,
    /// An UPSERT's `parent` would close a parent-link cycle (self-parent, or a
    /// multi-hop loop back to the shape's own id) against the pool's CURRENT
    /// state — checked at the wire boundary (P0 #13) so a malformed/adversarial
    /// buffer can never construct a cycle in the first place. The tree-walking
    /// consumers downstream (`ShapesPool::remove`, the tile re-indexer, the
    /// paint walk, …) keep their own hop-cap/visited-set guards as
    /// defense-in-depth, but THIS check is the primary line of defense.
    ParentCycle,
}

impl DeltaError {
    /// The stable negative FFI status code for this variant — see the mapping
    /// table on the enum's doc comment. `0` is reserved for success (never
    /// returned here); every variant maps to a NEGATIVE `i32`, one-to-one, and
    /// the mapping never changes for an existing variant once shipped (the wasm
    /// ABI + the TS mirror both pin these numbers).
    pub fn code(&self) -> i32 {
        match self {
            DeltaError::Magic => -1,
            DeltaError::Version(_) => -2,
            DeltaError::UnknownOp(_) => -3,
            DeltaError::UnknownKind(_) => -4,
            DeltaError::Truncated => -5,
            DeltaError::BadReorder => -6,
            DeltaError::BodyLenMismatch => -7,
            DeltaError::ParentCycle => -8,
        }
    }

    /// Stable lowercase-free variant name for the one-shot Rust-side diagnostic
    /// log (`RenderState::apply_deltas`) — mirrors `Debug` for the no-payload
    /// variants and folds in the payload for the two that carry one, so the log
    /// line is self-contained without needing `{:?}` on the whole enum.
    pub fn name(&self) -> String {
        match self {
            DeltaError::Magic => "Magic".to_string(),
            DeltaError::Version(v) => format!("Version({v})"),
            DeltaError::UnknownOp(b) => format!("UnknownOp({b})"),
            DeltaError::UnknownKind(b) => format!("UnknownKind({b})"),
            DeltaError::Truncated => "Truncated".to_string(),
            DeltaError::BadReorder => "BadReorder".to_string(),
            DeltaError::BodyLenMismatch => "BodyLenMismatch".to_string(),
            DeltaError::ParentCycle => "ParentCycle".to_string(),
        }
    }
}

/// What a successfully applied delta touched.
#[derive(Debug, Default, PartialEq)]
pub struct AppliedDelta {
    /// The buffer carried the BULK flag — the pool was fully reset.
    pub bulk: bool,
    /// Ids UPSERTed by this buffer (inserted or updated), in record order.
    pub upserted: Vec<u32>,
    /// Ids removed by this buffer — each REMOVE record's id PLUS the cascaded
    /// descendants the pool dropped with it.
    pub removed: Vec<u32>,
    /// Ids whose POSITION shifted in a REORDER record's child list (old index ≠
    /// new index), across every REORDER in this buffer. A REORDER is paint-order
    /// only — geometry/tile-membership is untouched — so only these ids' subtrees
    /// need re-rasterizing for the new z-order, NOT the parent's whole child list.
    /// A full-list root REORDER that bumps one node thus re-tiles O(moved), not
    /// O(roots) (9b.2: the bounded-root-reorder fix).
    pub reordered_moved: Vec<u32>,
    /// Variant roots made stale by a REMOVE in this buffer (#3). A removed subtree's
    /// parent links vanish with it, so the engine can't walk up to the owning
    /// variant AFTER the fact — we capture `owning_variants_of(id)` HERE, BEFORE
    /// `remove(id)`, while the chain is intact. The engine drops these variants'
    /// snapshots and repaints their instances (the upserted side walks up live).
    pub dirty_variants: Vec<u32>,
}

/// Bounds-checked sequential reader over one record body. Every primitive read
/// goes through `take`, so an overrun is always `Err(Truncated)`, never a
/// panic. Multi-byte values are read via `from_le_bytes` on byte slices (the
/// buffer has no alignment guarantees — never transmute/cast).
///
/// `pub(crate)` so the chrome channel decoder (`scene::chrome_state`) reuses the
/// same bounds-checked reader instead of duplicating it.
pub(crate) struct Cursor<'a> {
    buf: &'a [u8],
    pos: usize,
    end: usize,
}

impl<'a> Cursor<'a> {
    pub(crate) fn new(buf: &'a [u8], pos: usize, end: usize) -> Self {
        Self { buf, pos, end }
    }

    pub(crate) fn take(&mut self, n: usize) -> Result<&'a [u8], DeltaError> {
        if self.end - self.pos < n {
            return Err(DeltaError::Truncated);
        }
        let slice = &self.buf[self.pos..self.pos + n];
        self.pos += n;
        Ok(slice)
    }

    pub(crate) fn u8(&mut self) -> Result<u8, DeltaError> {
        Ok(self.take(1)?[0])
    }

    pub(crate) fn u16(&mut self) -> Result<u16, DeltaError> {
        let b = self.take(2)?;
        Ok(u16::from_le_bytes([b[0], b[1]]))
    }

    pub(crate) fn u32(&mut self) -> Result<u32, DeltaError> {
        let b = self.take(4)?;
        Ok(u32::from_le_bytes([b[0], b[1], b[2], b[3]]))
    }

    pub(crate) fn f32(&mut self) -> Result<f32, DeltaError> {
        let b = self.take(4)?;
        Ok(f32::from_le_bytes([b[0], b[1], b[2], b[3]]))
    }

    pub(crate) fn skip(&mut self, n: usize) -> Result<(), DeltaError> {
        self.take(n).map(|_| ())
    }

    pub(crate) fn remaining(&self) -> usize {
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

fn i32_at(core: &[u8], off: usize) -> i32 {
    i32::from_le_bytes([core[off], core[off + 1], core[off + 2], core[off + 3]])
}

fn f32_at(core: &[u8], off: usize) -> f32 {
    f32::from_le_bytes([core[off], core[off + 1], core[off + 2], core[off + 3]])
}

fn blend_mode(byte: u8) -> Result<BlendMode, DeltaError> {
    BlendMode::from_byte(byte).ok_or(DeltaError::UnknownKind(byte))
}

/// Parse the TRAILING gradient-transform gate: a `hasTransform u8` flag and,
/// when set, the 2×3 affine as `f32×6`. A `0` flag → `None` (axis-aligned,
/// byte-for-byte the pre-transform behavior); a `1` flag → `Some([f32; 6])`.
/// Every read is `Cursor`-bounds-checked, so a truncated buffer surfaces as
/// `Truncated`, never a panic.
fn parse_gradient_transform(c: &mut Cursor) -> Result<Option<[f32; 6]>, DeltaError> {
    if c.u8()? == 0 {
        return Ok(None);
    }
    Ok(Some([
        c.f32()?,
        c.f32()?,
        c.f32()?,
        c.f32()?,
        c.f32()?,
        c.f32()?,
    ]))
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
    // Per-kind geometry, then the shared trailing transform gate (same order the
    // TS writer emits: geometry FIRST, `hasTransform` flag LAST).
    match paint_type {
        PAINT_LINEAR => {
            let angle = c.f32()?;
            let transform = parse_gradient_transform(c)?;
            Ok(Paint::Linear {
                stops,
                angle,
                transform,
            })
        }
        PAINT_RADIAL => {
            let center = (c.f32()?, c.f32()?);
            let radius = (c.f32()?, c.f32()?);
            let transform = parse_gradient_transform(c)?;
            Ok(Paint::Radial {
                stops,
                center,
                radius,
                transform,
            })
        }
        PAINT_ANGULAR => {
            let center = (c.f32()?, c.f32()?);
            let angle = c.f32()?;
            let transform = parse_gradient_transform(c)?;
            Ok(Paint::Angular {
                stops,
                center,
                angle,
                transform,
            })
        }
        PAINT_DIAMOND => {
            let center = (c.f32()?, c.f32()?);
            let radius = (c.f32()?, c.f32()?);
            let transform = parse_gradient_transform(c)?;
            Ok(Paint::Diamond {
                stops,
                center,
                radius,
                transform,
            })
        }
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

/// STROKE: visible u8 + blendMode u8 + position u8 + cap u8 + opacity f32 +
/// width f32 + phase f32 + dashCount u16 + perSideFlag u8 + pad u8 +
/// dashCount×f32 intervals + PAINT + [PATH section when perSideFlag == 1].
///
/// The per-side flag @18 (the former `_pad` byte) is 0 for a UNIFORM stroke —
/// no trailing block, byte-identical to before. When it is 1 a PER-SIDE
/// rectangle stroke follows its paint with a PATH-section-encoded even-odd
/// `[outer, inner]` border contour (the engine's `borderRegion` output), decoded
/// by REUSING `parse_path` — the exact same layout a path node writes — into
/// `Stroke::border_contour` for the render pass to FILL (task 4.7).
fn parse_strokes(c: &mut Cursor) -> Result<Vec<Stroke>, DeltaError> {
    let count = c.u16()? as usize;
    let mut strokes = Vec::with_capacity(count.min(c.remaining() / 20));
    for _ in 0..count {
        let visible = c.u8()? != 0;
        let blend = blend_mode(c.u8()?)?;
        let position_byte = c.u8()?;
        let position =
            StrokePosition::from_byte(position_byte).ok_or(DeltaError::UnknownKind(position_byte))?;
        let cap_byte = c.u8()?;
        let cap = StrokeCap::from_byte(cap_byte).ok_or(DeltaError::UnknownKind(cap_byte))?;
        let opacity = c.f32()?;
        let width = c.f32()?;
        let dash_phase = c.f32()?;
        let dash_count = c.u16()? as usize;
        let per_side_flag = c.u8()?; // @18 — 0 uniform, 1 per-side (border follows the paint)
        c.skip(1)?; // pad @19
        let mut dash = Vec::with_capacity(dash_count.min(c.remaining() / 4));
        for _ in 0..dash_count {
            dash.push(c.f32()?);
        }
        let paint = parse_paint(c)?;
        // A per-side stroke carries its `[outer, inner]` even-odd border contour
        // AFTER the paint, encoded as a PATH section — decode it by reusing the
        // exact path/sub-path reader (no geometry twin).
        let border_contour = if per_side_flag != 0 {
            Some(parse_path(c)?)
        } else {
            None
        };
        strokes.push(Stroke {
            visible,
            blend_mode: blend,
            position,
            cap,
            opacity,
            width,
            dash,
            dash_phase,
            paint,
            border_contour,
        });
    }
    Ok(strokes)
}

/// EFFECT (24 B): type u8 + visible u8 + blendMode u8 + pad u8 + rgba u32 +
/// offsetX f32 + offsetY f32 + radius f32 + spread f32.
fn parse_effects(c: &mut Cursor) -> Result<Vec<Effect>, DeltaError> {
    let count = c.u16()? as usize;
    let mut effects = Vec::with_capacity(count.min(c.remaining() / 24));
    for _ in 0..count {
        let kind_byte = c.u8()?;
        let kind = EffectKind::from_byte(kind_byte).ok_or(DeltaError::UnknownKind(kind_byte))?;
        let visible = c.u8()? != 0;
        let blend = blend_mode(c.u8()?)?;
        c.skip(1)?; // pad
        effects.push(Effect {
            kind,
            visible,
            blend_mode: blend,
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
        sub_paths.push(SubPath::new(closed, vertices));
    }

    // 8c.3 — GEOMETRY LOD: compute the per-vertex Visvalingam-Whyatt effective
    // areas ONCE here, on geometry change (a delta carries the new path → this
    // recomputes). Gated on the TOTAL vertex count across sub-paths: below
    // `SIMPLIFY_MIN_VERTICES` the overhead isn't worth it, so the weights stay
    // EMPTY (the paint filter then uses the full vertex list — byte-identical).
    // Computed in the mirror, never crossing back into the engine; the stored
    // vertices are untouched (simplification is a draw-time filter only).
    let total_vertices: usize = sub_paths.iter().map(|sp| sp.vertices.len()).sum();
    if total_vertices > SIMPLIFY_MIN_VERTICES {
        for sp in &mut sub_paths {
            sp.effective_areas = compute_effective_areas(&sp.vertices, sp.closed);
        }
    }

    Ok(PathData {
        fill_rule,
        sub_paths,
    })
}

// IMAGE flags-byte bits — gate the OPTIONAL tone / crop / tile blocks. Mirror
// the TS writer's `imageRefFlags` (encodeSections.ts).
const IMAGE_FLAG_ADJUST: u8 = 1;
const IMAGE_FLAG_CROP: u8 = 2;
const IMAGE_FLAG_TILE: u8 = 4;

/// IMAGE (VARIABLE, flags-gated — 8..64 B):
///   base 8 B : assetId u32 + fit u8 + flags u8 + _pad u16
///   [ADJUST] 28 B : f32×7 (exposure … shadows)
///   [CROP]   24 B : f32×6 (2×3 affine [a, b, tx, c, d, ty])
///   [TILE]    4 B : f32   (tileScale)
/// Every read is cursor-bounds-checked; the whole record must still land on
/// `body_end` (checked by the caller → `BodyLenMismatch`).
fn parse_image(c: &mut Cursor) -> Result<ImageRef, DeltaError> {
    let asset_id = c.u32()?;
    let fit_byte = c.u8()?;
    let fit = ImageFit::from_byte(fit_byte).ok_or(DeltaError::UnknownKind(fit_byte))?;
    let flags = c.u8()?;
    c.skip(2)?; // _pad u16

    let adjust = if flags & IMAGE_FLAG_ADJUST != 0 {
        let mut a = [0.0f32; 7];
        for slot in a.iter_mut() {
            *slot = c.f32()?;
        }
        Some(a)
    } else {
        None
    };
    let crop = if flags & IMAGE_FLAG_CROP != 0 {
        let mut m = [0.0f32; 6];
        for slot in m.iter_mut() {
            *slot = c.f32()?;
        }
        Some(m)
    } else {
        None
    };
    let tile_scale = if flags & IMAGE_FLAG_TILE != 0 {
        Some(c.f32()?)
    } else {
        None
    };

    Ok(ImageRef {
        asset_id,
        fit,
        adjust,
        crop,
        tile_scale,
    })
}

/// The font alias the FontStore is keyed by: `{font_id}-{weight}-{style}`,
/// style = "italic"/"normal". MUST match A.4's `font_alias` in wasm_api.rs and
/// the TS `fontAlias` — derived here from the span's `fontId`/`fontWeight`/
/// `fontStyle` (the wire doesn't carry the resolved alias).
fn font_alias(font_id: u32, font_weight: i32, font_style: u8) -> String {
    let style = if font_style == 1 { "italic" } else { "normal" };
    format!("{font_id}-{font_weight}-{style}")
}

/// Parse the TEXT section: a 12 B container header, then `paragraphCount`
/// paragraphs (each a 16 B header + `spanCount` 52 B span records), then ONE
/// trailing UTF-8 blob the spans index into by accumulating `byteLen` in span
/// order. The spans PRECEDE the blob, so we read records off `buf` at the
/// section's fixed offsets, then slice the blob; `c` is advanced past the whole
/// section. Every read is bounds-checked against the cursor's `end` so a
/// malformed section returns `Truncated`, never a panic. Unknown enum bytes are
/// `UnknownKind` (fail-fast, like every other section).
fn parse_text(c: &mut Cursor) -> Result<TextData, DeltaError> {
    let base = c.pos;
    let end = c.end;

    // Bounds-checked unaligned LE reads relative to the section, validated
    // against the cursor's `end`. A read past `end` is `Truncated` — and so is
    // an `off + n` that would OVERFLOW `usize` (P0 #12): on wasm32 (32-bit
    // `usize`) a malformed/adversarial `byteLen` near `u32::MAX` can wrap
    // `off + n` around to a small value, defeating a plain `>` comparison and
    // driving a later raw slice (`&buf[blob_off..blob_off + len]`) to a
    // `start > end` panic that aborts the whole WASM module instead of
    // returning `Err`. `checked_add` makes an overflow itself `Truncated`,
    // matching the same fail-fast contract `Cursor::take` gets for free from
    // its subtraction-first check (`end - pos < n`).
    let need = |off: usize, n: usize| -> Result<(), DeltaError> {
        match off.checked_add(n) {
            Some(sum) if sum <= end => Ok(()),
            _ => Err(DeltaError::Truncated),
        }
    };

    // -- container header --------------------------------------------------
    need(base, TEXT_CONTAINER_HEADER_SIZE)?;
    let buf = c.buf;
    let auto_byte = buf[base + TEXT_CONTAINER_OFFSET_AUTORESIZE];
    let auto_resize = AutoResize::from_byte(auto_byte).ok_or(DeltaError::UnknownKind(auto_byte))?;
    let va_byte = buf[base + TEXT_CONTAINER_OFFSET_VERTICALALIGN];
    let vertical_align =
        VerticalAlign::from_byte(va_byte).ok_or(DeltaError::UnknownKind(va_byte))?;
    let tr_byte = buf[base + TEXT_CONTAINER_OFFSET_TEXTTRUNCATION];
    let truncation =
        TextTruncation::from_byte(tr_byte).ok_or(DeltaError::UnknownKind(tr_byte))?;
    // _pad u8 @3.
    let max_lines_raw = i32_at(buf, base + TEXT_CONTAINER_OFFSET_MAXLINES);
    let max_lines = if max_lines_raw < 0 {
        None
    } else {
        Some(max_lines_raw as u32)
    };
    let paragraph_count = u16_at(buf, base + TEXT_CONTAINER_OFFSET_PARAGRAPHCOUNT) as usize;
    // _pad2 u16 @10.

    let mut off = base + TEXT_CONTAINER_HEADER_SIZE;

    // -- paragraph + span records (the blob follows them) ------------------
    let mut paragraphs: Vec<TextParagraph> = Vec::with_capacity(paragraph_count);
    // Per-span byte lengths in span order — used to slice the trailing blob.
    let mut span_byte_lens: Vec<usize> = Vec::new();
    for _ in 0..paragraph_count {
        need(off, TEXT_PARAGRAPH_HEADER_SIZE)?;
        let span_count = u16_at(buf, off + TEXT_PARAGRAPH_OFFSET_SPANCOUNT) as usize;
        let align_byte = buf[off + TEXT_PARAGRAPH_OFFSET_TEXTALIGN];
        let align = TextAlign::from_byte(align_byte).ok_or(DeltaError::UnknownKind(align_byte))?;
        let list_byte = buf[off + TEXT_PARAGRAPH_OFFSET_LISTSTYLE];
        let list_style = ListStyle::from_byte(list_byte).ok_or(DeltaError::UnknownKind(list_byte))?;
        let paragraph_spacing = f32_at(buf, off + TEXT_PARAGRAPH_OFFSET_PARAGRAPHSPACING);
        let paragraph_indent = f32_at(buf, off + TEXT_PARAGRAPH_OFFSET_PARAGRAPHINDENT);
        let list_level = u16_at(buf, off + TEXT_PARAGRAPH_OFFSET_LISTLEVEL);
        // _pad u16 @14.
        off += TEXT_PARAGRAPH_HEADER_SIZE;

        let mut spans: Vec<TextSpan> = Vec::with_capacity(span_count);
        for _ in 0..span_count {
            need(off, TEXT_SPAN_RECORD_SIZE)?;
            let font_id = u32_at(buf, off + TEXT_SPAN_OFFSET_FONTID);
            let pm_start = u32_at(buf, off + TEXT_SPAN_OFFSET_PMSTART);
            let byte_len = u32_at(buf, off + TEXT_SPAN_OFFSET_BYTELEN) as usize;
            let font_size = f32_at(buf, off + TEXT_SPAN_OFFSET_FONTSIZE);
            let font_weight = i32_at(buf, off + TEXT_SPAN_OFFSET_FONTWEIGHT);
            let color = u32_at(buf, off + TEXT_SPAN_OFFSET_COLOR);
            let letter_spacing = f32_at(buf, off + TEXT_SPAN_OFFSET_LETTERSPACING);
            let line_height = f32_at(buf, off + TEXT_SPAN_OFFSET_LINEHEIGHT);
            let lh_byte = buf[off + TEXT_SPAN_OFFSET_LINEHEIGHTUNIT];
            let line_height_unit =
                LineHeightUnit::from_byte(lh_byte).ok_or(DeltaError::UnknownKind(lh_byte))?;
            let ls_byte = buf[off + TEXT_SPAN_OFFSET_LETTERSPACINGUNIT];
            let letter_spacing_unit =
                LetterSpacingUnit::from_byte(ls_byte).ok_or(DeltaError::UnknownKind(ls_byte))?;
            let font_style = buf[off + TEXT_SPAN_OFFSET_FONTSTYLE];
            let tc_byte = buf[off + TEXT_SPAN_OFFSET_TEXTCASE];
            let text_case = TextCase::from_byte(tc_byte).ok_or(DeltaError::UnknownKind(tc_byte))?;
            let td_byte = buf[off + TEXT_SPAN_OFFSET_TEXTDECORATION];
            let decoration =
                TextDecoration::from_byte(td_byte).ok_or(DeltaError::UnknownKind(td_byte))?;
            let decoration_style = buf[off + TEXT_SPAN_OFFSET_DECORATIONSTYLE];
            // _pad u16 @38.
            let decoration_color = u32_at(buf, off + TEXT_SPAN_OFFSET_DECORATIONCOLOR);
            let decoration_thickness = f32_at(buf, off + TEXT_SPAN_OFFSET_DECORATIONTHICKNESS);
            let decoration_offset = f32_at(buf, off + TEXT_SPAN_OFFSET_DECORATIONOFFSET);
            off += TEXT_SPAN_RECORD_SIZE;

            span_byte_lens.push(byte_len);
            spans.push(TextSpan {
                font_id,
                font_alias: font_alias(font_id, font_weight, font_style),
                pm_start,
                text: String::new(), // filled from the blob below
                font_size,
                font_weight,
                color,
                letter_spacing,
                letter_spacing_unit,
                line_height,
                line_height_unit,
                italic: font_style == 1,
                text_case,
                decoration,
                decoration_style,
                decoration_color,
                decoration_thickness,
                decoration_offset,
            });
        }
        paragraphs.push(TextParagraph {
            align,
            list_style,
            paragraph_spacing,
            paragraph_indent,
            list_level,
            spans,
        });
    }

    // -- trailing UTF-8 blob: slice each span's text in span order ---------
    let mut blob_off = off;
    let mut flat_index = 0usize;
    for paragraph in &mut paragraphs {
        for span in &mut paragraph.spans {
            let len = span_byte_lens[flat_index];
            flat_index += 1;
            need(blob_off, len)?;
            let slice = &buf[blob_off..blob_off + len];
            // Invalid UTF-8 in the blob is a malformed section — fail fast.
            let text = std::str::from_utf8(slice).map_err(|_| DeltaError::Truncated)?;
            span.text = text.to_owned();
            blob_off += len;
        }
    }

    // Advance the section cursor past the header + records + blob.
    c.skip(blob_off - base)?;

    Ok(TextData {
        auto_resize,
        vertical_align,
        truncation,
        max_lines,
        paragraphs,
    })
}

/// Wire byte for a componentProps VALUE's kind (INSTANCE side). `Bool` is the
/// only one the paint walk resolves in B.1a; `Text` / `Ref` round-trip for
/// CP-D / CP-E. Kept local — these never appear in the shared schema (the
/// section is hand-walked like TEXT).
const PROP_VALUE_BOOL: u8 = 0;
const PROP_VALUE_TEXT: u8 = 1;
const PROP_VALUE_REF: u8 = 2;

/// Parse the COMPONENT-PROPS section (B.1a + CP-E), dispatched on the node's `kind`.
///
/// Both roles LEAD with three interned ref def-ids `[visible, characters,
/// mainComponent] u32×3` (`0` = unbound) — a node's `componentPropertyReferences`.
/// CP-E: the `mainComponent` ref is what a nested instance binds to an outer's
/// INSTANCE_SWAP def; a top-level/outer instance carries `0, 0, 0`.
///
/// * `Kind::Instance` → the refs prefix THEN its `componentProperties` VALUES
///   (`count u16`, then per value `defId u32 + kind u8 + payload`; bool → `u8`,
///   text → `len u32 + UTF-8`, ref → `target u32`). An instance may be BOTH a
///   nested instance controlled by an outer swap AND an outer instance holding its
///   own values, so it carries both — refs on `component_prop_refs`, values on
///   `component_props`.
/// * any other kind (a variant-CHILD) → the refs prefix ONLY, on
///   `component_prop_refs`.
///
/// Refs decode to `None` when all three are unbound.
///
/// Unknown value-kind bytes are `UnknownKind` (fail-fast, like every section);
/// every read is bounds-checked via the `Cursor`, so a malformed section is
/// `Truncated`, never a panic.
#[allow(clippy::type_complexity)]
fn parse_component_props(
    c: &mut Cursor,
    kind: &Kind,
) -> Result<(Option<[Option<u32>; 3]>, Option<Vec<(u32, PropValue)>>), DeltaError> {
    // Both roles lead with the three ref def-ids; an instance additionally
    // carries its values after them (a variant-child carries only the refs).
    let visible = c.u32()?;
    let characters = c.u32()?;
    let main_component = c.u32()?;
    let refs = [
        (visible != 0).then_some(visible),
        (characters != 0).then_some(characters),
        (main_component != 0).then_some(main_component),
    ];
    // All-zero → the node carries no refs: decode to None (a top-level instance
    // with only values lands here; a variant-child would not have emitted the
    // section at all if fully unbound, but tolerate it).
    let refs = refs.iter().any(|r| r.is_some()).then_some(refs);

    if matches!(kind, Kind::Instance) {
        let count = c.u16()? as usize;
        // Each value is at least defId(4) + kind(1) = 5 B; cap the reserve.
        let mut values = Vec::with_capacity(count.min(c.remaining() / 5));
        for _ in 0..count {
            let def_id = c.u32()?;
            let kind_byte = c.u8()?;
            let value = match kind_byte {
                PROP_VALUE_BOOL => PropValue::Bool(c.u8()? != 0),
                PROP_VALUE_REF => PropValue::Ref(c.u32()?),
                PROP_VALUE_TEXT => {
                    let len = c.u32()? as usize;
                    let bytes = c.take(len)?;
                    let text = std::str::from_utf8(bytes).map_err(|_| DeltaError::Truncated)?;
                    PropValue::Text(text.to_owned())
                }
                other => return Err(DeltaError::UnknownKind(other)),
            };
            values.push((def_id, value));
        }
        Ok((refs, Some(values)))
    } else {
        Ok((refs, None))
    }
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
    let text = if section_mask & SECTION_BIT_TEXT != 0 {
        Some(parse_text(&mut c)?)
    } else {
        None
    };
    // B.1a — COMPONENT-PROPS section (bit 128), dispatched on `kind`: an instance
    // carries its `componentProperties` values, a variant-child carries its 3
    // `componentPropertyReferences` def-ids. Parsed AFTER text (fixed wire order).
    let (component_prop_refs, component_props) = if section_mask & SECTION_BIT_COMPONENT_PROPS != 0 {
        parse_component_props(&mut c, &kind)?
    } else {
        (None, None)
    };

    // The parsed length must agree exactly with the record's declared bodyLen.
    if c.pos != body_end {
        return Err(DeltaError::BodyLenMismatch);
    }

    // C.7 — an instance node's interned variant id rides in CORE `_reserved`
    // (0 = no live/serializable variant → snapshot nothing). Only `Kind::Instance`
    // carries it; every other kind leaves `_reserved` at 0, so reading it here
    // would always be `None` anyway, but we gate on kind to keep the field's
    // meaning unambiguous.
    let instance_variant = if matches!(kind, Kind::Instance) {
        match u32_at(core, OFFSET__RESERVED) {
            0 => None,
            variant => Some(variant),
        }
    } else {
        None
    };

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
        text,
        instance_variant,
        component_prop_refs,
        component_props,
    })
}

/// Validate the header, then apply every record to `pool`. A BULK header
/// clears the pool first (full reset). Header-level failures (magic/version)
/// return `Err` before any mutation; a RECORD-level failure mid-buffer leaves
/// the records before it applied — fail-fast callers re-bulk after an error.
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
                // WIRE-BOUNDARY CYCLE GUARD (P0 #13, primary defense): reject a
                // parent link that would close a cycle — self-parent, or a
                // multi-hop loop — BEFORE it ever lands in the pool. Checked
                // against the pool's state as it stands right now, which is why
                // this also catches a cycle assembled across TWO buffers (buffer
                // 1 upserts A→B as a forward reference, buffer 2 later upserts
                // B→A: by the time B's UPSERT is validated, A is already in the
                // pool with parent B, so walking up from B reaches A's id).
                if shape.parent != ROOT_PARENT && pool.would_create_parent_cycle(shape.id, shape.parent) {
                    return Err(DeltaError::ParentCycle);
                }
                applied.upserted.push(shape.id);
                pool.upsert(shape);
            }
            OP_REMOVE => {
                if body_len != REMOVE_SIZE {
                    return Err(DeltaError::BodyLenMismatch);
                }
                let id = u32_at(buf, body_off);
                // #3: capture the owning variant root(s) BEFORE the subtree's parent
                // links are torn down by `remove` — a post-removal walk-up can't reach
                // them. The engine invalidates these snapshots + repaints instances.
                applied.dirty_variants.extend(pool.owning_variants_of(id));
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
                let Some(moved) = pool.reorder_children(parent, &ids) else {
                    return Err(DeltaError::BadReorder);
                };
                applied.reordered_moved.extend(moved);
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
        ARROWHEAD_ARROW, ARROWHEAD_NONE, BLEND_LINEAR_DODGE, BLEND_MULTIPLY, BLEND_NORMAL,
        DELTA_MAGIC_BYTES,
        EFFECT_DROP_SHADOW, FILL_RULE_EVENODD, IMAGE_FIT_COVER, KIND_ELLIPSE, KIND_FRAME,
        KIND_GROUP, KIND_IMAGE, KIND_INSTANCE, KIND_LINE, KIND_PATH, KIND_RECT, KIND_TEXT,
        SECTION_BIT_COMPONENT_PROPS, STROKE_POSITION_INSIDE, VERTEX_MIRRORED, VERTEX_STRAIGHT,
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
        b.push(0); // hasTransform = 0 (axis-aligned)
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
        b.push(STROKE_POSITION_INSIDE);
        b.push(0); // cap (butt)
        b.extend_from_slice(&opacity.to_le_bytes());
        b.extend_from_slice(&width.to_le_bytes());
        b.extend_from_slice(&0f32.to_le_bytes()); // dash phase
        b.extend_from_slice(&0u16.to_le_bytes()); // dashCount 0 → solid
        b.extend_from_slice(&0u16.to_le_bytes()); // pad
        b.push(PAINT_SOLID);
        b.extend_from_slice(&rgba.to_le_bytes());
        b
    }

    /// A whole EFFECTS section with one drop shadow carrying `blend`.
    fn effects_section_one_shadow(
        rgba: u32,
        ox: f32,
        oy: f32,
        radius: f32,
        spread: f32,
        blend: u8,
    ) -> Vec<u8> {
        let mut b = Vec::new();
        b.extend_from_slice(&1u16.to_le_bytes());
        b.push(EFFECT_DROP_SHADOW);
        b.push(1); // visible
        b.push(blend); // blendMode @2
        b.push(0); // pad @3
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

    // -- COMPONENT PROPS section builders (mirror encodeSections.ts) ---------

    /// The VALUES portion of an INSTANCE componentProps section: count u16 + per
    /// value `defId u32 + kind u8 + payload`. On the wire it follows the refs
    /// prefix (see `instance_component_props`). `values` are pre-flattened `(defId,
    /// kind, payload-bytes)` tuples so a test can drive bool / text / ref directly.
    fn component_props_values(values: &[(u32, u8, Vec<u8>)]) -> Vec<u8> {
        let mut b = Vec::new();
        b.extend_from_slice(&(values.len() as u16).to_le_bytes());
        for (def_id, kind, payload) in values {
            b.extend_from_slice(&def_id.to_le_bytes());
            b.push(*kind);
            b.extend_from_slice(payload);
        }
        b
    }

    /// A componentPropertyRefs block: visible / characters / mainComponent
    /// interned def-ids (u32×3, 0 = unbound). This is the WHOLE section for a
    /// variant-CHILD, and the PREFIX of an instance's section.
    fn component_prop_refs(visible: u32, characters: u32, main_component: u32) -> Vec<u8> {
        let mut b = Vec::new();
        b.extend_from_slice(&visible.to_le_bytes());
        b.extend_from_slice(&characters.to_le_bytes());
        b.extend_from_slice(&main_component.to_le_bytes());
        b
    }

    /// A full INSTANCE componentProps section (CP-E): the refs prefix (u32×3, a
    /// nested instance's `mainComponent` binding — `0,0,0` for an outer instance)
    /// followed by the values portion.
    fn instance_component_props(
        refs: (u32, u32, u32),
        values: &[(u32, u8, Vec<u8>)],
    ) -> Vec<u8> {
        let mut b = component_prop_refs(refs.0, refs.1, refs.2);
        b.extend_from_slice(&component_props_values(values));
        b
    }

    /// A bool value payload (1 B).
    fn prop_bool(v: bool) -> (u8, Vec<u8>) {
        (PROP_VALUE_BOOL, vec![u8::from(v)])
    }
    /// A text value payload (len u32 + UTF-8 bytes).
    fn prop_text(s: &str) -> (u8, Vec<u8>) {
        let mut p = Vec::new();
        p.extend_from_slice(&(s.len() as u32).to_le_bytes());
        p.extend_from_slice(s.as_bytes());
        (PROP_VALUE_TEXT, p)
    }
    /// A ref value payload (target u32).
    fn prop_ref(target: u32) -> (u8, Vec<u8>) {
        (PROP_VALUE_REF, target.to_le_bytes().to_vec())
    }

    #[test]
    fn instance_component_props_values_round_trip() {
        // An instance (kind=instance) carrying THREE componentProperties values —
        // one of each wire kind — round-trips onto `component_props`. Only Bool is
        // read by paint (B.1a), but Text + Ref decode so CP-D / CP-E ride the same
        // wire without a re-bump.
        let mut buf = Vec::new();
        write_header(&mut buf, 1, true);
        let mut spec = CoreSpec::new(1, 0, KIND_INSTANCE);
        spec.section_mask = SECTION_BIT_COMPONENT_PROPS;
        let (kb, pb) = prop_bool(false);
        let (kt, pt) = prop_text("Hi");
        let (kr, pr) = prop_ref(99);
        // Outer instance: refs prefix all-unbound (0,0,0) + its three values.
        let section = instance_component_props((0, 0, 0), &[(7, kb, pb), (8, kt, pt), (9, kr, pr)]);
        write_upsert(&mut buf, &spec, &section);

        let mut pool = ShapesPool::new();
        apply_delta_v2(&mut pool, &buf).unwrap();
        let shape = pool.get(1).unwrap();
        assert_eq!(shape.kind, Kind::Instance);
        assert!(
            shape.component_prop_refs.is_none(),
            "outer instance carries values, no refs (all-unbound prefix)"
        );
        let props = shape.component_props.as_ref().expect("instance has values");
        assert_eq!(
            props,
            &vec![
                (7u32, PropValue::Bool(false)),
                (8u32, PropValue::Text("Hi".to_string())),
                (9u32, PropValue::Ref(99)),
            ],
        );
    }

    #[test]
    fn nested_instance_carries_both_main_component_ref_and_values() {
        // CP-E — a NESTED instance is BOTH swap-controlled (a `mainComponent` ref,
        // slot 2) AND an instance with its own values. Both decode: the refs land on
        // `component_prop_refs` (slots 0/1 unbound), the values on `component_props`.
        let mut buf = Vec::new();
        write_header(&mut buf, 1, true);
        let mut spec = CoreSpec::new(1, 0, KIND_INSTANCE);
        spec.section_mask = SECTION_BIT_COMPONENT_PROPS;
        let (kb, pb) = prop_bool(true);
        // mainComponent bound to def 5; one own value (def 6 = true).
        let section = instance_component_props((0, 0, 5), &[(6, kb, pb)]);
        write_upsert(&mut buf, &spec, &section);

        let mut pool = ShapesPool::new();
        apply_delta_v2(&mut pool, &buf).unwrap();
        let shape = pool.get(1).unwrap();
        assert_eq!(
            shape.component_prop_refs,
            Some([None, None, Some(5)]),
            "the nested instance's mainComponent binds to def 5 (slot 2)",
        );
        assert_eq!(
            shape.component_props.as_ref().unwrap(),
            &vec![(6u32, PropValue::Bool(true))],
            "its own values decode alongside the refs prefix",
        );
    }

    #[test]
    fn variant_child_component_prop_refs_round_trip() {
        // A NON-instance variant-child carrying a `visible` ref (slot 0) round-trips
        // onto `component_prop_refs`; an unbound slot decodes to None.
        let mut buf = Vec::new();
        write_header(&mut buf, 1, true);
        let mut spec = CoreSpec::new(1, 0, KIND_RECT);
        spec.section_mask = SECTION_BIT_COMPONENT_PROPS;
        // visible = def 42, characters unbound, mainComponent unbound.
        let section = component_prop_refs(42, 0, 0);
        write_upsert(&mut buf, &spec, &section);

        let mut pool = ShapesPool::new();
        apply_delta_v2(&mut pool, &buf).unwrap();
        let shape = pool.get(1).unwrap();
        assert!(shape.component_props.is_none(), "a child carries refs, not values");
        assert_eq!(
            shape.component_prop_refs,
            Some([Some(42), None, None]),
            "visible ref decodes into slot 0; unbound slots are None",
        );
    }

    #[test]
    fn all_unbound_child_refs_decode_to_none() {
        // An all-zero refs block (no slot bound) decodes to None (not Some of all-None).
        let mut buf = Vec::new();
        write_header(&mut buf, 1, true);
        let mut spec = CoreSpec::new(1, 0, KIND_FRAME);
        spec.section_mask = SECTION_BIT_COMPONENT_PROPS;
        write_upsert(&mut buf, &spec, &component_prop_refs(0, 0, 0));

        let mut pool = ShapesPool::new();
        apply_delta_v2(&mut pool, &buf).unwrap();
        assert!(pool.get(1).unwrap().component_prop_refs.is_none());
    }

    #[test]
    fn component_props_section_follows_text_in_wire_order() {
        // The componentProps section (bit 128) is parsed AFTER text (bit 64): an
        // instance carrying BOTH decodes both without a BodyLenMismatch. (Instances
        // don't normally carry text, but this pins the fixed section ORDER.)
        let mut buf = Vec::new();
        write_header(&mut buf, 1, true);
        let mut spec = CoreSpec::new(1, 0, KIND_INSTANCE);
        spec.section_mask = SECTION_BIT_COMPONENT_PROPS;
        let (kb, pb) = prop_bool(true);
        write_upsert(&mut buf, &spec, &instance_component_props((0, 0, 0), &[(5, kb, pb)]));

        let mut pool = ShapesPool::new();
        apply_delta_v2(&mut pool, &buf).unwrap();
        assert_eq!(
            pool.get(1).unwrap().component_props.as_ref().unwrap(),
            &vec![(5u32, PropValue::Bool(true))],
        );
    }

    #[test]
    fn unknown_component_prop_value_kind_is_unknown_kind() {
        // A value kind byte outside {0,1,2} fails fast as UnknownKind (like every
        // other section's enum-drift guard), not a misleading Truncated.
        let mut buf = Vec::new();
        write_header(&mut buf, 1, true);
        let mut spec = CoreSpec::new(1, 0, KIND_INSTANCE);
        spec.section_mask = SECTION_BIT_COMPONENT_PROPS;
        // refs prefix (all-unbound) + count 1, defId 3, kind 7 (invalid), stray byte.
        let mut section = component_prop_refs(0, 0, 0);
        section.extend_from_slice(&1u16.to_le_bytes());
        section.extend_from_slice(&3u32.to_le_bytes());
        section.push(7); // invalid kind
        section.push(0); // stray payload byte so bodyLen has content
        write_upsert(&mut buf, &spec, &section);

        let mut pool = ShapesPool::new();
        assert_eq!(
            apply_delta_v2(&mut pool, &buf),
            Err(DeltaError::UnknownKind(7)),
        );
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

    #[test]
    fn group_decodes_as_body_less_container_with_effect_and_children() {
        // A `group` is a BODY-LESS pass-through container: no fills/strokes/clip
        // on the wire, but it MAY carry an `effects` section (1:1 the mainstream
        // tool — the engine seeds an effects bag). It decodes to `Kind::Group`,
        // its effect round-trips, and its children attach under it (the container
        // is structure-driven via parent links, not per-kind).
        let mut buf = Vec::new();
        write_header(&mut buf, 3, true);

        // Group id=1 at root, one drop shadow, NO fills/strokes/clip.
        let mut group = CoreSpec::new(1, 0, KIND_GROUP);
        group.w = 200.0;
        group.h = 120.0;
        group.opacity = 0.5; // group opacity applies as a composition layer
        group.section_mask = SECTION_BIT_EFFECTS;
        let sections =
            effects_section_one_shadow(0x00000080, 2.0, 3.0, 6.0, 0.0, BLEND_NORMAL);
        write_upsert(&mut buf, &group, &sections);

        // Two rect children paint THROUGH the group.
        write_upsert(&mut buf, &CoreSpec::new(2, 1, KIND_RECT), &[]);
        write_upsert(&mut buf, &CoreSpec::new(3, 1, KIND_RECT), &[]);

        let mut pool = ShapesPool::new();
        apply_delta_v2(&mut pool, &buf).unwrap();

        let g = pool.get(1).unwrap();
        assert_eq!(g.kind, Kind::Group);
        // Body-less: no fills, no strokes, no clip; not an instance.
        assert!(g.fills.is_empty());
        assert!(g.strokes.is_empty());
        assert!(!g.clip_content);
        assert_eq!(g.instance_variant, None);
        assert_eq!(g.opacity, 0.5);
        // The group's own effect round-trips.
        assert_eq!(g.effects.len(), 1);
        let effect = &g.effects[0];
        assert_eq!(effect.kind, EffectKind::DropShadow);
        assert!(effect.visible);
        assert_eq!(effect.rgba, 0x00000080);
        assert_eq!(effect.offset, (2.0, 3.0));
        assert_eq!((effect.radius, effect.spread), (6.0, 0.0));
        // Children attach under the group (pass-through container).
        assert_eq!(pool.children_of(1), &[2, 3]);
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
    fn mixed_fill_list_round_trips_invisible_and_gradient_fills() {
        let mut buf = Vec::new();
        write_header(&mut buf, 1, true);
        let mut spec = CoreSpec::new(1, 0, KIND_RECT);
        spec.section_mask = SECTION_BIT_FILLS;
        let sections = fills_section(&[
            fill_solid_bytes(false, BLEND_NORMAL, 1.0, 0x112233FF), // invisible
            fill_linear_bytes(1.0, &[(0.0, 0xFF0000FF), (1.0, 0x0000FFFF)], 90.0), // gradient
            fill_solid_bytes(true, BLEND_NORMAL, 1.0, 0x00FF00FF),
        ]);
        write_upsert(&mut buf, &spec, &sections);

        let mut pool = ShapesPool::new();
        apply_delta_v2(&mut pool, &buf).unwrap();
        let shape = pool.get(1).unwrap();
        assert_eq!(shape.fills.len(), 3);
        assert!(!shape.fills[0].visible);
        assert_eq!(shape.fills[2].paint, Paint::Solid { rgba: 0x00FF00FF });
        // The gradient itself round-tripped.
        assert_eq!(
            shape.fills[1].paint,
            Paint::Linear {
                stops: vec![
                    GradientStop { position: 0.0, rgba: 0xFF0000FF },
                    GradientStop { position: 1.0, rgba: 0x0000FFFF },
                ],
                angle: 90.0,
                transform: None,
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
        // [2,3,4] → [4,2,3] bumps id 4 to the front; 2 and 3 keep their relative
        // order, so the MINIMAL moved set the apply reports is just {4}.
        assert_eq!(applied.reordered_moved, vec![4]);
    }

    #[test]
    fn reorder_reports_only_the_moved_ids() {
        let mut pool = ShapesPool::new();
        apply_delta_v2(&mut pool, &buffer_frame_three_children()).unwrap();
        assert_eq!(pool.children_of(1), &[2, 3, 4]);

        // [2,3,4] → [2,4,3]: the wire still carries the full child list, but the
        // apply reports only the single id that crossed (the LIS-complement).
        let mut buf = Vec::new();
        write_header(&mut buf, 1, false);
        write_reorder(&mut buf, 1, &[2, 4, 3]);
        let applied = apply_delta_v2(&mut pool, &buf).unwrap();
        assert_eq!(pool.children_of(1), &[2, 4, 3]);
        assert_eq!(applied.reordered_moved, vec![4]);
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
    fn foreign_version_is_rejected() {
        let mut buf = Vec::new();
        buf.extend_from_slice(&DELTA_MAGIC_BYTES);
        buf.extend_from_slice(&1u16.to_le_bytes()); // not DELTA_V2_VERSION
        buf.extend_from_slice(&0u32.to_le_bytes());
        buf.extend_from_slice(&0u16.to_le_bytes());
        assert_eq!(
            apply_delta_v2(&mut ShapesPool::new(), &buf),
            Err(DeltaError::Version(1))
        );
    }

    #[test]
    fn kind_text_constructs_a_text_shape() {
        // A text node with no TEXT section (empty mask) is a valid bare text
        // shape — kind=10 is now mapped, and `text` stays `None`.
        let mut buf = Vec::new();
        write_header(&mut buf, 1, true);
        write_upsert(&mut buf, &CoreSpec::new(1, 0, KIND_TEXT), &[]);
        let mut pool = ShapesPool::new();
        apply_delta_v2(&mut pool, &buf).unwrap();
        let s = pool.get(1).unwrap();
        assert_eq!(s.kind, Kind::Text);
        assert!(s.text.is_none());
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
    fn self_parent_upsert_is_rejected_as_parent_cycle() {
        // P0 #13 wire guard: an UPSERT whose parent == its own id closes a
        // one-hop cycle and must fail fast as ParentCycle (never land in the
        // pool). Derived from the guard's `new_parent_id == child_id` rule.
        let mut buf = Vec::new();
        write_header(&mut buf, 1, true);
        write_upsert(&mut buf, &CoreSpec::new(1, 1, KIND_FRAME), &[]); // parent == id
        let mut pool = ShapesPool::new();
        assert_eq!(apply_delta_v2(&mut pool, &buf), Err(DeltaError::ParentCycle));
        assert!(pool.is_empty(), "a rejected cycle must not land in the pool");
    }

    #[test]
    fn two_buffer_cycle_is_rejected_at_the_closing_upsert() {
        // Buffer 1 establishes 1←2 (2 under 1). Buffer 2 tries to reparent 1
        // under 2 — closing 1→2→1. The guard walks 2's EXISTING chain (2→1),
        // reaches child id 1, and rejects. Pins the cross-buffer case the
        // doc comment claims but no test exercised.
        let mut b1 = Vec::new();
        write_header(&mut b1, 2, true);
        write_upsert(&mut b1, &CoreSpec::new(1, 0, KIND_FRAME), &[]);
        write_upsert(&mut b1, &CoreSpec::new(2, 1, KIND_FRAME), &[]);
        let mut pool = ShapesPool::new();
        apply_delta_v2(&mut pool, &b1).unwrap();
        assert_eq!(pool.children_of(1), &[2]);

        let mut b2 = Vec::new();
        write_header(&mut b2, 1, false);
        write_upsert(&mut b2, &CoreSpec::new(1, 2, KIND_FRAME), &[]); // 1 under 2 → cycle
        assert_eq!(apply_delta_v2(&mut pool, &b2), Err(DeltaError::ParentCycle));
        // The pool's structure is untouched (the rejected upsert never applied).
        assert_eq!(pool.children_of(1), &[2]);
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
        sections.extend_from_slice(&effects_section_one_shadow(
            0x00000080,
            3.0,
            4.0,
            8.0,
            1.0,
            BLEND_LINEAR_DODGE,
        ));
        sections.extend_from_slice(&points_section(
            &[(0.0, 0.0), (100.0, 50.0)],
            ARROWHEAD_NONE,
            ARROWHEAD_ARROW,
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
        // Q6/Q7: the per-effect blend byte @2 decodes into blend_mode.
        assert_eq!(effect.blend_mode, BlendMode::LinearDodge);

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
            FILL_RULE_EVENODD,
            true,
            &[
                vertex_bytes(
                    10.0,
                    20.0,
                    (7.0, 8.0),
                    (1.0, 2.0),
                    VERTEX_MIRRORED,
                    HANDLE_FLAG_OUT,
                ),
                vertex_bytes(30.0, 40.0, (0.0, 0.0), (0.0, 0.0), VERTEX_STRAIGHT, 0),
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

        // 8c.3 GATE: a small path (2 vertices, well below SIMPLIFY_MIN_VERTICES)
        // gets NO effective-area weights — the "use the full path" sentinel.
        assert!(path.sub_paths[0].effective_areas.is_empty());
    }

    #[test]
    fn high_vertex_path_gets_effective_area_weights_small_one_does_not() {
        use crate::delta::generated_layout_v2::FILL_RULE_NONZERO;
        use crate::scene::path_simplify::SIMPLIFY_MIN_VERTICES;

        let build = |n: usize| -> ShapesPool {
            let mut buf = Vec::new();
            write_header(&mut buf, 1, true);
            let mut spec = CoreSpec::new(1, 0, KIND_PATH);
            spec.section_mask = SECTION_BIT_PATH;
            // An open ripple of `n` straight vertices (no handles).
            let verts: Vec<Vec<u8>> = (0..n)
                .map(|i| {
                    let t = i as f32;
                    vertex_bytes(t, (t * 0.3).sin() * 5.0, (0.0, 0.0), (0.0, 0.0), VERTEX_STRAIGHT, 0)
                })
                .collect();
            let sections = path_section(FILL_RULE_NONZERO, false, &verts);
            write_upsert(&mut buf, &spec, &sections);
            let mut pool = ShapesPool::new();
            apply_delta_v2(&mut pool, &buf).unwrap();
            pool
        };

        // Above the gate → weights computed, one per vertex.
        let big_n = SIMPLIFY_MIN_VERTICES + 50;
        let big = build(big_n);
        let big_path = big.get(1).unwrap().path.as_ref().unwrap();
        assert_eq!(big_path.sub_paths[0].effective_areas.len(), big_n);
        // Endpoints pinned to INFINITY (never dropped).
        assert_eq!(big_path.sub_paths[0].effective_areas[0], f32::INFINITY);
        assert_eq!(
            big_path.sub_paths[0].effective_areas[big_n - 1],
            f32::INFINITY
        );

        // At/below the gate → no weights (the overhead isn't worth it).
        let small = build(SIMPLIFY_MIN_VERTICES);
        let small_path = small.get(1).unwrap().path.as_ref().unwrap();
        assert!(small_path.sub_paths[0].effective_areas.is_empty());
    }

    #[test]
    fn image_section_round_trips() {
        let mut buf = Vec::new();
        write_header(&mut buf, 1, true);
        let mut spec = CoreSpec::new(1, 0, KIND_IMAGE);
        spec.section_mask = SECTION_BIT_IMAGE;
        write_upsert(&mut buf, &spec, &image_section(42, IMAGE_FIT_COVER));

        let mut pool = ShapesPool::new();
        apply_delta_v2(&mut pool, &buf).unwrap();
        let s = pool.get(1).unwrap();
        assert_eq!(s.kind, Kind::Image);
        assert_eq!(
            s.image,
            Some(ImageRef {
                asset_id: 42,
                fit: ImageFit::Cover,
                ..Default::default()
            })
        );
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
