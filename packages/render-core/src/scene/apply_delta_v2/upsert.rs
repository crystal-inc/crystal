// One UPSERT body → a `Shape`: the fixed `UPSERT_CORE_SIZE` CORE block, then the mask-gated
// sections in FIXED wire order (fills → strokes → effects → points → path →
// image → text → component-props → radial). The parsed length must land exactly on the
// declared `body_end` or it's `BodyLenMismatch`.

use super::component_props::parse_component_props;
use super::error::DeltaError;
use super::instance_overrides::parse_instance_overrides;
use super::reader::Cursor;
#[cfg(not(feature = "blood"))]
use super::reader::{blend_mode, f32_at, u16_at, u32_at};
use super::sections::{
    parse_effects, parse_fills, parse_image, parse_path, parse_points, parse_radial, parse_strokes,
};
use super::text::parse_text;
#[cfg(not(feature = "blood"))]
use crate::delta::generated_layout_v2::{
    CORE_FLAG_CLIP_CONTENT, CORE_FLAG_COMPONENT_SET, CORE_FLAG_COMPONENT_VARIANT,
    CORE_FLAG_FLIP_HORIZONTAL, CORE_FLAG_VISIBLE, OFFSET_BLENDMODE, OFFSET_CORNERRADIUS,
    OFFSET_CORNERSMOOTHING, OFFSET_FLAGS, OFFSET_H, OFFSET_ID, OFFSET_KIND, OFFSET_OPACITY,
    OFFSET_PARENT, OFFSET_ROTATION, OFFSET_SECTIONMASK, OFFSET_SKEW, OFFSET_W, OFFSET_X, OFFSET_Y,
    OFFSET__RESERVED,
};
use crate::delta::generated_layout_v2::{
    SECTION_BIT_COMPONENT_PROPS, SECTION_BIT_EFFECTS, SECTION_BIT_FILLS, SECTION_BIT_IMAGE,
    SECTION_BIT_INSTANCE_OVERRIDES, SECTION_BIT_PATH, SECTION_BIT_POINTS, SECTION_BIT_RADIAL,
    SECTION_BIT_STROKES, SECTION_BIT_TEXT, UPSERT_CORE_SIZE,
};
use crate::scene::paint_data::BlendMode;
use crate::scene::shape::{Kind, Shape};

#[derive(Default)]
#[repr(C)]
struct UpsertCore {
    id: u32,
    parent: u32,
    x: f32,
    y: f32,
    w: f32,
    h: f32,
    rotation: f32,
    skew: f32,
    opacity: f32,
    corner_radius: [f32; 4],
    corner_smoothing: f32,
    instance_variant: u32,
    section_mask: u16,
    instance_appearance_overrides: u16,
    kind: u8,
    blend: u8,
    visible: bool,
    clip_content: bool,
    flip_horizontal: bool,
    component_set: bool,
    component_variant: bool,
}

#[cfg(feature = "blood")]
unsafe extern "C" {
    fn crystal_scene_upsert_core(bytes: *const u8, len: usize, out: *mut UpsertCore) -> u32;
    fn crystal_scene_radial_matches_kind(
        kind: u8,
        has_path: bool,
        has_radial: bool,
        has_inner_ratio: bool,
    ) -> bool;
}

#[cfg(feature = "blood")]
fn decode_core(body: &[u8]) -> Result<UpsertCore, DeltaError> {
    let mut core = UpsertCore::default();
    // SAFETY: the initialized core is disjoint from the borrowed body.
    let status = crate::blood::checked(|| unsafe {
        crystal_scene_upsert_core(body.as_ptr(), body.len(), &mut core)
    });
    DeltaError::from_blood_status(status)?;
    Ok(core)
}

#[cfg(not(feature = "blood"))]
fn decode_core(body: &[u8]) -> Result<UpsertCore, DeltaError> {
    if body.len() < UPSERT_CORE_SIZE {
        return Err(DeltaError::Truncated);
    }
    let kind = body[OFFSET_KIND];
    let instance = matches!(
        Kind::from_byte(kind).ok_or(DeltaError::UnknownKind(kind))?,
        Kind::Instance,
    );
    let blend = body[OFFSET_BLENDMODE];
    blend_mode(blend)?;
    let flags = body[OFFSET_FLAGS];
    let section_mask = u16_at(body, OFFSET_SECTIONMASK);
    Ok(UpsertCore {
        id: u32_at(body, OFFSET_ID),
        parent: u32_at(body, OFFSET_PARENT),
        x: f32_at(body, OFFSET_X),
        y: f32_at(body, OFFSET_Y),
        w: f32_at(body, OFFSET_W),
        h: f32_at(body, OFFSET_H),
        rotation: f32_at(body, OFFSET_ROTATION),
        skew: f32_at(body, OFFSET_SKEW),
        opacity: f32_at(body, OFFSET_OPACITY),
        corner_radius: [
            f32_at(body, OFFSET_CORNERRADIUS),
            f32_at(body, OFFSET_CORNERRADIUS + 4),
            f32_at(body, OFFSET_CORNERRADIUS + 8),
            f32_at(body, OFFSET_CORNERRADIUS + 12),
        ],
        corner_smoothing: f32_at(body, OFFSET_CORNERSMOOTHING),
        instance_variant: if instance {
            u32_at(body, OFFSET__RESERVED)
        } else {
            0
        },
        section_mask,
        instance_appearance_overrides: if instance {
            section_mask & (SECTION_BIT_FILLS | SECTION_BIT_STROKES | SECTION_BIT_EFFECTS)
        } else {
            0
        },
        kind,
        blend,
        visible: flags & CORE_FLAG_VISIBLE != 0,
        clip_content: flags & CORE_FLAG_CLIP_CONTENT != 0,
        flip_horizontal: flags & CORE_FLAG_FLIP_HORIZONTAL != 0,
        component_set: flags & CORE_FLAG_COMPONENT_SET != 0,
        component_variant: flags & CORE_FLAG_COMPONENT_VARIANT != 0,
    })
}

/// Parse one UPSERT body (CORE + mask-gated sections) into a `Shape`.
pub(super) fn parse_upsert(
    buf: &[u8],
    body_off: usize,
    body_end: usize,
) -> Result<Shape, DeltaError> {
    let core = decode_core(&buf[body_off..body_end])?;
    let kind = Kind::from_byte(core.kind).expect("validated UPSERT node kind");
    let section_mask = core.section_mask;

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

    #[cfg(feature = "blood")]
    // SAFETY: the call passes only primitive values.
    let valid_geometry = crate::blood::checked(|| unsafe {
        crystal_scene_radial_matches_kind(
            core.kind,
            path.is_some(),
            radial.is_some(),
            radial
                .as_ref()
                .is_some_and(|data| data.inner_ratio.is_some()),
        )
    });
    #[cfg(not(feature = "blood"))]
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
        id: core.id,
        parent: core.parent,
        kind,
        x: core.x,
        y: core.y,
        w: core.w,
        h: core.h,
        rotation: core.rotation,
        skew: core.skew,
        opacity: core.opacity,
        visible: core.visible,
        clip_content: core.clip_content,
        flip_horizontal: core.flip_horizontal,
        component_set: core.component_set,
        component_variant: core.component_variant,
        blend_mode: BlendMode::from_byte(core.blend).expect("validated UPSERT blend mode"),
        corner_radius: core.corner_radius,
        corner_smoothing: core.corner_smoothing,
        fills,
        strokes,
        effects,
        instance_appearance_overrides: core.instance_appearance_overrides,
        points,
        path,
        radial,
        image,
        text,
        instance_variant: (core.instance_variant != 0).then_some(core.instance_variant),
        component_prop_refs,
        component_props,
        instance_overrides,
    })
}
