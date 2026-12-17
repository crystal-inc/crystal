// One UPSERT body → a `Shape`: the fixed `UPSERT_CORE_SIZE` CORE block, then the mask-gated
// sections in FIXED wire order (fills → strokes → effects → points → path →
// image → text → component-props → radial). The parsed length must land exactly on the
// declared `body_end` or it's `BodyLenMismatch`.

use super::component_props::parse_component_props;
use super::error::DeltaError;
use super::instance_overrides::parse_instance_overrides;
use super::reader::{blend_mode, f32_at, u16_at, u32_at, Cursor};
use super::sections::{
    parse_effects, parse_fills, parse_image, parse_path, parse_points, parse_radial, parse_strokes,
};
use super::text::parse_text;
use crate::delta::generated_layout_v2::{
    CORE_FLAG_CLIP_CONTENT, CORE_FLAG_COMPONENT_SET, CORE_FLAG_COMPONENT_VARIANT,
    CORE_FLAG_FLIP_HORIZONTAL, CORE_FLAG_VISIBLE, OFFSET_BLENDMODE, OFFSET_CORNERRADIUS,
    OFFSET_CORNERSMOOTHING, OFFSET_FLAGS, OFFSET_H, OFFSET_ID, OFFSET_KIND, OFFSET_OPACITY,
    OFFSET_PARENT, OFFSET_ROTATION, OFFSET_SECTIONMASK, OFFSET_SKEW, OFFSET_W, OFFSET_X, OFFSET_Y,
    OFFSET__RESERVED, SECTION_BIT_COMPONENT_PROPS, SECTION_BIT_EFFECTS, SECTION_BIT_FILLS,
    SECTION_BIT_IMAGE, SECTION_BIT_INSTANCE_OVERRIDES, SECTION_BIT_PATH, SECTION_BIT_POINTS,
    SECTION_BIT_RADIAL, SECTION_BIT_STROKES, SECTION_BIT_TEXT, UPSERT_CORE_SIZE,
};
use crate::scene::shape::{Kind, Shape};

/// Parse one UPSERT body (CORE + mask-gated sections) into a `Shape`.
pub(super) fn parse_upsert(
    buf: &[u8],
    body_off: usize,
    body_end: usize,
) -> Result<Shape, DeltaError> {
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
    // B.1a, COMPONENT-PROPS section (bit 128), dispatched on `kind`: an instance
    // carries its `componentProperties` values, a variant-child carries its 3
    // `componentPropertyReferences` def-ids. Parsed AFTER text (fixed wire order).
    let (component_prop_refs, component_props) = if section_mask & SECTION_BIT_COMPONENT_PROPS != 0
    {
        parse_component_props(&mut c, &kind)?
    } else {
        (None, None)
    };
    let radial = if section_mask & SECTION_BIT_RADIAL != 0 {
        Some(parse_radial(&mut c)?)
    } else {
        None
    };
    let instance_overrides = if section_mask & SECTION_BIT_INSTANCE_OVERRIDES != 0 {
        Some(parse_instance_overrides(&mut c)?)
    } else {
        None
    };

    // The parsed length must agree exactly with the record's declared bodyLen.
    if c.pos != body_end {
        return Err(DeltaError::BodyLenMismatch);
    }

    // C.7: an instance node's interned variant id rides in CORE `_reserved`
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
    let instance_appearance_overrides = if matches!(kind, Kind::Instance) {
        section_mask & (SECTION_BIT_FILLS | SECTION_BIT_STROKES | SECTION_BIT_EFFECTS)
    } else {
        0
    };

    let valid_geometry = match &kind {
        Kind::Polygon => {
            path.is_none()
                && radial
                    .as_ref()
                    .is_some_and(|data| data.inner_ratio.is_none())
        }
        Kind::Star => {
            path.is_none()
                && radial
                    .as_ref()
                    .is_some_and(|data| data.inner_ratio.is_some())
        }
        _ => radial.is_none(),
    };
    if !valid_geometry {
        return Err(DeltaError::InvalidGeometry);
    }

    Ok(Shape {
        id: u32_at(core, OFFSET_ID),
        parent: u32_at(core, OFFSET_PARENT),
        kind,
        x: f32_at(core, OFFSET_X),
        y: f32_at(core, OFFSET_Y),
        w: f32_at(core, OFFSET_W),
        h: f32_at(core, OFFSET_H),
        rotation: f32_at(core, OFFSET_ROTATION),
        skew: f32_at(core, OFFSET_SKEW),
        opacity: f32_at(core, OFFSET_OPACITY),
        visible: flags & CORE_FLAG_VISIBLE != 0,
        clip_content: flags & CORE_FLAG_CLIP_CONTENT != 0,
        flip_horizontal: flags & CORE_FLAG_FLIP_HORIZONTAL != 0,
        component_set: flags & CORE_FLAG_COMPONENT_SET != 0,
        component_variant: flags & CORE_FLAG_COMPONENT_VARIANT != 0,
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
        instance_appearance_overrides,
        points,
        path,
        radial,
        image,
        text,
        instance_variant,
        component_prop_refs,
        component_props,
        instance_overrides,
    })
}
