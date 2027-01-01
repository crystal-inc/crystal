// The mask-gated sections that follow an UPSERT's CORE block, in the FIXED wire
// order fills → strokes → effects → points → path → image → text →
// component-props → radial. Each decoder reads through the bounds-checked
// `Cursor`, so a truncated/garbage section is `Err`, never a panic.

#[cfg(feature = "blood")]
pub(super) use super::blood_paints::{parse_effects, parse_fills, parse_strokes};
#[cfg(feature = "blood")]
pub(super) use super::blood_sections::{parse_image, parse_path, parse_points};
use super::error::DeltaError;
use super::reader::Cursor;
#[cfg(not(feature = "blood"))]
use super::reader::{blend_mode, f32_at, u16_at};
use crate::delta::generated_layout_v2::RADIAL_RECORD_SIZE;
#[cfg(not(feature = "blood"))]
use crate::delta::generated_layout_v2::{
    HANDLE_FLAG_IN, HANDLE_FLAG_OUT, RADIAL_FLAG_HAS_INNER_RATIO, RADIAL_OFFSET_FLAGS,
    RADIAL_OFFSET_INNER_RATIO, RADIAL_OFFSET_POINT_COUNT,
};
#[cfg(not(feature = "blood"))]
use crate::delta::generated_layout_v2::{
    PAINT_ANGULAR, PAINT_DIAMOND, PAINT_IMAGE, PAINT_LINEAR, PAINT_PROGRAM, PAINT_RADIAL,
    PAINT_SOLID,
};
#[cfg(not(feature = "blood"))]
use crate::scene::paint_data::{
    Effect, EffectKind, EndpointKind, Fill, GradientStop, ImageFit, ImageRef, Paint, PathVertex,
    PointsData, ProgramUse, Stroke, StrokeCap, StrokePosition, VertexType,
};
use crate::scene::paint_data::{FillRule, PathData, SubPath};
use crate::scene::path_simplify::populate_effective_areas;
use crate::scene::shape::RadialShapeData;

/// Parse the TRAILING gradient-transform gate: a `hasTransform u8` flag and,
/// when set, the 2×3 affine as `f32×6`. A `0` flag → `None` (axis-aligned,
/// byte-for-byte the pre-transform behavior); a `1` flag → `Some([f32; 6])`.
/// Every read is `Cursor`-bounds-checked, so a truncated buffer surfaces as
/// `Truncated`, never a panic.
#[cfg(not(feature = "blood"))]
pub(super) fn parse_gradient_transform(c: &mut Cursor) -> Result<Option<[f32; 6]>, DeltaError> {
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

/// Program payload (paint, and the effect's trailing section):
/// wireId u32 + floatCount u16 + pad u16 + floats f32[floatCount].
#[cfg(not(feature = "blood"))]
fn parse_program_payload(c: &mut Cursor) -> Result<(u32, Box<[f32]>), DeltaError> {
    let wire_id = c.u32()?;
    let float_count = c.u16()? as usize;
    c.skip(2)?; // pad
                // floatCount is attacker-controlled: never reserve more than the bytes left.
    let mut knobs = Vec::with_capacity(float_count.min(c.remaining() / 4));
    for _ in 0..float_count {
        knobs.push(c.f32()?);
    }
    Ok((wire_id, knobs.into_boxed_slice()))
}

/// Parse one PAINT block (shared by fills + strokes).
#[cfg(not(feature = "blood"))]
pub(super) fn parse_paint(c: &mut Cursor) -> Result<Paint, DeltaError> {
    let paint_type = c.u8()?;
    if paint_type == PAINT_SOLID {
        return Ok(Paint::Solid { rgba: c.u32()? });
    }
    if paint_type == PAINT_IMAGE {
        return Ok(Paint::Image {
            image: parse_image(c)?,
        });
    }
    if paint_type == PAINT_PROGRAM {
        let (wire_id, knobs) = parse_program_payload(c)?;
        return Ok(Paint::Program {
            wire_id,
            knobs: knobs.into_vec(),
        });
    }
    // Reject an unknown type byte BEFORE consuming the stop list; otherwise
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
#[cfg(not(feature = "blood"))]
pub(super) fn parse_fills(c: &mut Cursor) -> Result<Vec<Fill>, DeltaError> {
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
/// The per-side flag @18 (the former `_pad` byte) is 0 for a UNIFORM stroke:
/// no trailing block, byte-identical to before. When it is 1 a PER-SIDE
/// rectangle stroke follows its paint with a PATH-section-encoded even-odd
/// `[outer, inner]` border contour (the engine's `borderRegion` output), decoded
/// by REUSING `parse_path`, the exact same layout a path node writes, into
/// `Stroke::border_contour` for the render pass to FILL (task 4.7).
#[cfg(not(feature = "blood"))]
pub(super) fn parse_strokes(c: &mut Cursor) -> Result<Vec<Stroke>, DeltaError> {
    let count = c.u16()? as usize;
    let mut strokes = Vec::with_capacity(count.min(c.remaining() / 20));
    for _ in 0..count {
        let visible = c.u8()? != 0;
        let blend = blend_mode(c.u8()?)?;
        let position_byte = c.u8()?;
        let position = StrokePosition::from_byte(position_byte)
            .ok_or(DeltaError::UnknownKind(position_byte))?;
        let cap_byte = c.u8()?;
        let cap = StrokeCap::from_byte(cap_byte).ok_or(DeltaError::UnknownKind(cap_byte))?;
        let opacity = c.f32()?;
        let width = c.f32()?;
        let dash_phase = c.f32()?;
        let dash_count = c.u16()? as usize;
        let per_side_flag = c.u8()?; // @18: 0 uniform, 1 per-side (border follows the paint)
        c.skip(1)?; // pad @19
        let mut dash = Vec::with_capacity(dash_count.min(c.remaining() / 4));
        for _ in 0..dash_count {
            dash.push(c.f32()?);
        }
        let paint = parse_paint(c)?;
        // A per-side stroke carries its `[outer, inner]` even-odd border contour
        // AFTER the paint, encoded as a PATH section: decode it by reusing the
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

/// Fixed header of one effect; program effects only add to it.
#[cfg(not(feature = "blood"))]
const MIN_EFFECT_BYTES: usize = 24;

/// EFFECT (24 B): type u8 + visible u8 + blendMode u8 + pad u8 + rgba u32 +
/// offsetX f32 + offsetY f32 + radius f32 + spread f32. A program effect
/// (type 5) is followed by a variable payload: wireId u32 + floatCount u16 +
/// pad u16 + floats f32[floatCount].
#[cfg(not(feature = "blood"))]
pub(super) fn parse_effects(c: &mut Cursor) -> Result<Vec<Effect>, DeltaError> {
    let count = c.u16()? as usize;
    let mut effects = Vec::with_capacity(count.min(c.remaining() / MIN_EFFECT_BYTES));
    for _ in 0..count {
        let kind_byte = c.u8()?;
        let kind = EffectKind::from_byte(kind_byte).ok_or(DeltaError::UnknownKind(kind_byte))?;
        let visible = c.u8()? != 0;
        let blend = blend_mode(c.u8()?)?;
        c.skip(1)?; // pad
        let rgba = c.u32()?;
        let offset = (c.f32()?, c.f32()?);
        let radius = c.f32()?;
        let spread = c.f32()?;
        let program = if kind == EffectKind::Program {
            let (wire_id, knobs) = parse_program_payload(c)?;
            Some(ProgramUse {
                wire_id,
                knobs,
                bleed: 0.0,
            })
        } else {
            None
        };
        effects.push(Effect {
            kind,
            visible,
            blend_mode: blend,
            rgba,
            offset,
            radius,
            spread,
            program,
        });
    }
    Ok(effects)
}

/// POINTS: count u16 + startArrowhead u8 + endArrowhead u8 + (x, y) f32 pairs.
#[cfg(not(feature = "blood"))]
pub(super) fn parse_points(c: &mut Cursor) -> Result<PointsData, DeltaError> {
    let count_field = c.u16()?;
    let start_byte = c.u8()?;
    let end_byte = c.u8()?;
    let start_endpoint =
        EndpointKind::from_byte(start_byte).ok_or(DeltaError::UnknownKind(start_byte))?;
    let end_endpoint =
        EndpointKind::from_byte(end_byte).ok_or(DeltaError::UnknownKind(end_byte))?;
    let count = c.list_len(count_field)?;
    let mut points = Vec::with_capacity(count.min(c.remaining() / 8));
    for _ in 0..count {
        points.push((c.f32()?, c.f32()?));
    }
    Ok(PointsData {
        start_endpoint,
        end_endpoint,
        points,
    })
}

/// PATH: fillRule u8 + pad u8 + subPathCount u16; per sub-path closed u8 + pad
/// u8 + vertexCount u16 (either count may be a `LONG_COUNT`); per vertex 28 B
/// (x, y, hIn, hOut f32×6 + vertexType u8 + handleFlags u8 + pad u8×2). A handle
/// is `None` when its flag bit is cleared: the f32 slots are carried on the wire
/// but ignored.
#[cfg(not(feature = "blood"))]
pub(super) fn parse_path(c: &mut Cursor) -> Result<PathData, DeltaError> {
    let rule_byte = c.u8()?;
    let fill_rule = FillRule::from_byte(rule_byte).ok_or(DeltaError::UnknownKind(rule_byte))?;
    c.skip(1)?; // pad
    let sub_path_field = c.u16()?;
    let sub_path_count = c.list_len(sub_path_field)?;
    let mut sub_paths = Vec::with_capacity(sub_path_count.min(c.remaining() / 4));
    for _ in 0..sub_path_count {
        let closed = c.u8()? != 0;
        c.skip(1)?; // pad
        let vertex_field = c.u16()?;
        let vertex_count = c.list_len(vertex_field)?;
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

    Ok(finish_path(fill_rule, sub_paths))
}

pub(super) fn finish_path(fill_rule: FillRule, mut sub_paths: Vec<SubPath>) -> PathData {
    // 8c.3 (GEOMETRY LOD): compute the per-vertex Visvalingam-Whyatt effective
    // areas ONCE here, on geometry change (a delta carries the new path → this
    // recomputes). Gated on the TOTAL vertex count across sub-paths: below
    // `SIMPLIFY_MIN_VERTICES` the overhead isn't worth it, so the weights stay
    // EMPTY (the paint filter then uses the full vertex list: byte-identical).
    // A sub-path below `SIMPLIFY_MIN_SUB_PATH_VERTICES` keeps every vertex too,
    // so a compound path's small parts never collapse. Computed in the mirror, never crossing back into the engine; the stored
    // vertices are untouched (simplification is a draw-time filter only).
    populate_effective_areas(&mut sub_paths);

    PathData::new(fill_rule, sub_paths)
}

/// RADIAL (8 B): pointCount u16 + flags u8 + pad u8 + innerRatio f32.
/// Numeric and flag validity is established here before the caller may attach
/// the model to a Shape; kind-specific polygon/star semantics are checked once
/// all mask-gated sections have been parsed.
#[cfg(not(feature = "blood"))]
pub(super) fn parse_radial(c: &mut Cursor) -> Result<RadialShapeData, DeltaError> {
    let record = c.take(RADIAL_RECORD_SIZE)?;
    let point_count = u16_at(record, RADIAL_OFFSET_POINT_COUNT);
    let flags = record[RADIAL_OFFSET_FLAGS];
    let raw_inner_ratio = f32_at(record, RADIAL_OFFSET_INNER_RATIO);

    if flags & !RADIAL_FLAG_HAS_INNER_RATIO != 0
        || !(3..=60).contains(&point_count)
        || !raw_inner_ratio.is_finite()
    {
        return Err(DeltaError::InvalidGeometry);
    }
    let inner_ratio = if flags & RADIAL_FLAG_HAS_INNER_RATIO != 0 {
        if !(0.0..=1.0).contains(&raw_inner_ratio) {
            return Err(DeltaError::InvalidGeometry);
        }
        Some(raw_inner_ratio)
    } else {
        None
    };
    Ok(RadialShapeData {
        point_count,
        inner_ratio,
    })
}

#[cfg(feature = "blood")]
#[derive(Default)]
#[repr(C)]
struct RadialWireRecord {
    inner_ratio: f32,
    point_count: u16,
    has_inner_ratio: bool,
}

#[cfg(feature = "blood")]
unsafe extern "C" {
    fn crystal_scene_radial_record(bytes: *const u8, len: usize, out: *mut RadialWireRecord)
        -> u32;
}

#[cfg(feature = "blood")]
pub(super) fn parse_radial(c: &mut Cursor) -> Result<RadialShapeData, DeltaError> {
    let bytes = c.take(RADIAL_RECORD_SIZE)?;
    let mut record = RadialWireRecord::default();
    // SAFETY: bytes is a complete section and record is initialized and disjoint.
    let status = crate::blood::checked(|| unsafe {
        crystal_scene_radial_record(bytes.as_ptr(), bytes.len(), &mut record)
    });
    DeltaError::from_blood_status(status)?;
    Ok(RadialShapeData {
        point_count: record.point_count,
        inner_ratio: record.has_inner_ratio.then_some(record.inner_ratio),
    })
}

// IMAGE flags-byte bits: gate the OPTIONAL tone / crop / tile blocks. Mirror
// the TS writer's `imageRefFlags` (encodeSections.ts).
#[cfg(not(feature = "blood"))]
const IMAGE_FLAG_ADJUST: u8 = 1;
#[cfg(not(feature = "blood"))]
const IMAGE_FLAG_CROP: u8 = 2;
#[cfg(not(feature = "blood"))]
const IMAGE_FLAG_TILE: u8 = 4;
/// The bit is the whole value: no block follows.
#[cfg(not(feature = "blood"))]
const IMAGE_FLAG_PIXELATED: u8 = 8;

/// IMAGE (VARIABLE, flags-gated: 8..64 B):
///   base 8 B : assetId u32 + fit u8 + flags u8 + _pad u16
///   [ADJUST] 28 B : f32×7 (exposure … shadows)
///   [CROP]   24 B : f32×6 (2×3 affine [a, b, tx, c, d, ty])
///   [TILE]    4 B : f32   (tileScale)
///   PIXELATED     : a flag alone, no block
/// Every read is cursor-bounds-checked; the whole record must still land on
/// `body_end` (checked by the caller → `BodyLenMismatch`).
#[cfg(not(feature = "blood"))]
pub(super) fn parse_image(c: &mut Cursor) -> Result<ImageRef, DeltaError> {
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
        pixelated: flags & IMAGE_FLAG_PIXELATED != 0,
    })
}
