#[cfg(feature = "blood")]
use super::blood_sections::{read_record, u32_values};
use super::component_props::parse_component_props;
use super::error::DeltaError;
#[cfg(not(feature = "blood"))]
use super::reader::blend_mode;
use super::reader::Cursor;
use super::sections::{
    parse_effects, parse_fills, parse_image, parse_path, parse_points, parse_radial, parse_strokes,
};
use super::text::parse_text;
use crate::delta::generated_layout_v2::{
    SECTION_BIT_COMPONENT_PROPS, SECTION_BIT_EFFECTS, SECTION_BIT_FILLS, SECTION_BIT_IMAGE,
    SECTION_BIT_PATH, SECTION_BIT_POINTS, SECTION_BIT_RADIAL, SECTION_BIT_STROKES,
    SECTION_BIT_TEXT,
};
use crate::scene::paint_data::BlendMode;
use crate::scene::shape::{InstanceNodeOverride, InstanceOverrides, Kind};

#[derive(Default)]
#[repr(C)]
struct WireOverrideHeader {
    hash: u64,
    count: u16,
}

#[derive(Default)]
#[repr(C)]
struct WireOverrideCore {
    source_id: u32,
    instance_variant: u32,
    opacity: f32,
    corner_radius: [f32; 4],
    corner_smoothing: f32,
    width: f32,
    height: f32,
    x: f32,
    y: f32,
    core_mask: u16,
    section_mask: u16,
    scope_count: u16,
    blend: u8,
    visible: bool,
    clip_content: bool,
}

#[cfg(feature = "blood")]
unsafe extern "C" {
    fn crystal_scene_override_header(
        bytes: *const u8,
        len: usize,
        out: *mut WireOverrideHeader,
    ) -> u32;
    fn crystal_scene_override_core(bytes: *const u8, len: usize, out: *mut WireOverrideCore)
        -> u32;
}

#[cfg(feature = "blood")]
fn decode_header(cursor: &mut Cursor) -> Result<WireOverrideHeader, DeltaError> {
    let header = read_record(cursor, crystal_scene_override_header)?;
    cursor.skip(crate::delta::generated_layout_v2::INSTANCE_OVERRIDE_HEADER_SIZE)?;
    Ok(header)
}

#[cfg(not(feature = "blood"))]
fn decode_header(cursor: &mut Cursor) -> Result<WireOverrideHeader, DeltaError> {
    let hash_high = cursor.u32()?;
    let hash_low = cursor.u32()?;
    Ok(WireOverrideHeader {
        hash: (u64::from(hash_high) << 32) | u64::from(hash_low),
        count: cursor.u16()?,
    })
}

#[cfg(feature = "blood")]
fn decode_core(cursor: &mut Cursor) -> Result<(WireOverrideCore, Vec<u32>), DeltaError> {
    let core: WireOverrideCore = read_record(cursor, crystal_scene_override_core)?;
    cursor.skip(crate::delta::generated_layout_v2::INSTANCE_OVERRIDE_RECORD_SIZE)?;
    let count = core.scope_count as usize;
    let scope = u32_values(cursor.take(count * 4)?, count);
    Ok((core, scope))
}

#[cfg(not(feature = "blood"))]
fn decode_core(cursor: &mut Cursor) -> Result<(WireOverrideCore, Vec<u32>), DeltaError> {
    let source_id = cursor.u32()?;
    let core_mask = cursor.u16()?;
    let section_mask = cursor.u16()?;
    let scope_count = cursor.u16()?;
    cursor.skip(2)?;
    let opacity = cursor.f32()?;
    let visible = cursor.u8()? != 0;
    let clip_content = cursor.u8()? != 0;
    let blend = cursor.u8()?;
    blend_mode(blend)?;
    cursor.skip(1)?;
    let core = WireOverrideCore {
        source_id,
        core_mask,
        section_mask,
        scope_count,
        opacity,
        visible,
        clip_content,
        blend,
        instance_variant: cursor.u32()?,
        corner_radius: [cursor.f32()?, cursor.f32()?, cursor.f32()?, cursor.f32()?],
        corner_smoothing: cursor.f32()?,
        width: cursor.f32()?,
        height: cursor.f32()?,
        x: cursor.f32()?,
        y: cursor.f32()?,
    };
    let mut scope = Vec::with_capacity(scope_count as usize);
    for _ in 0..scope_count {
        scope.push(cursor.u32()?);
    }
    Ok((core, scope))
}

pub(super) fn parse_instance_overrides(
    cursor: &mut Cursor,
) -> Result<InstanceOverrides, DeltaError> {
    let header = decode_header(cursor)?;
    let mut records = Vec::with_capacity(header.count as usize);

    for _ in 0..header.count {
        let (core, scope) = decode_core(cursor)?;
        let section_mask = core.section_mask;
        let fills = if section_mask & SECTION_BIT_FILLS != 0 {
            parse_fills(cursor)?
        } else {
            Vec::new()
        };
        let strokes = if section_mask & SECTION_BIT_STROKES != 0 {
            parse_strokes(cursor)?
        } else {
            Vec::new()
        };
        let effects = if section_mask & SECTION_BIT_EFFECTS != 0 {
            parse_effects(cursor)?
        } else {
            Vec::new()
        };
        let points = if section_mask & SECTION_BIT_POINTS != 0 {
            Some(parse_points(cursor)?)
        } else {
            None
        };
        let path = if section_mask & SECTION_BIT_PATH != 0 {
            Some(parse_path(cursor)?)
        } else {
            None
        };
        let image = if section_mask & SECTION_BIT_IMAGE != 0 {
            Some(parse_image(cursor)?)
        } else {
            None
        };
        let text = if section_mask & SECTION_BIT_TEXT != 0 {
            Some(parse_text(cursor)?)
        } else {
            None
        };
        let (component_prop_refs, component_props) =
            if section_mask & SECTION_BIT_COMPONENT_PROPS != 0 {
                parse_component_props(cursor, &Kind::Instance)?
            } else {
                (None, None)
            };
        let radial = if section_mask & SECTION_BIT_RADIAL != 0 {
            Some(parse_radial(cursor)?)
        } else {
            None
        };
        records.push(InstanceNodeOverride {
            source_id: core.source_id,
            scope,
            core_mask: core.core_mask,
            section_mask,
            opacity: core.opacity,
            visible: core.visible,
            clip_content: core.clip_content,
            blend_mode: BlendMode::from_byte(core.blend).expect("validated override blend mode"),
            instance_variant: (core.instance_variant != 0).then_some(core.instance_variant),
            corner_radius: core.corner_radius,
            corner_smoothing: core.corner_smoothing,
            width: core.width,
            height: core.height,
            x: core.x,
            y: core.y,
            fills,
            strokes,
            effects,
            points,
            path,
            radial,
            image,
            text,
            component_prop_refs,
            component_props,
        });
    }

    Ok(InstanceOverrides {
        hash: header.hash,
        records,
    })
}
