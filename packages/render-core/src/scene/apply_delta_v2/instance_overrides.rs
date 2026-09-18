use super::component_props::parse_component_props;
use super::error::DeltaError;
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
use crate::scene::shape::{InstanceNodeOverride, InstanceOverrides, Kind};

pub(super) fn parse_instance_overrides(
    cursor: &mut Cursor,
) -> Result<InstanceOverrides, DeltaError> {
    let hash_high = cursor.u32()?;
    let hash_low = cursor.u32()?;
    let count = cursor.u16()? as usize;
    let mut records = Vec::with_capacity(count);

    for _ in 0..count {
        let source_id = cursor.u32()?;
        let core_mask = cursor.u16()?;
        let section_mask = cursor.u16()?;
        let scope_count = cursor.u16()? as usize;
        cursor.skip(2)?;
        let opacity = cursor.f32()?;
        let visible = cursor.u8()? != 0;
        let clip_content = cursor.u8()? != 0;
        let blend_mode = blend_mode(cursor.u8()?)?;
        cursor.skip(1)?;
        let instance_variant = match cursor.u32()? {
            0 => None,
            id => Some(id),
        };
        let corner_radius = [cursor.f32()?, cursor.f32()?, cursor.f32()?, cursor.f32()?];
        let corner_smoothing = cursor.f32()?;
        let width = cursor.f32()?;
        let height = cursor.f32()?;
        let x = cursor.f32()?;
        let y = cursor.f32()?;
        let mut scope = Vec::with_capacity(scope_count);
        for _ in 0..scope_count {
            scope.push(cursor.u32()?);
        }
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
            source_id,
            scope,
            core_mask,
            section_mask,
            opacity,
            visible,
            clip_content,
            blend_mode,
            instance_variant,
            corner_radius,
            corner_smoothing,
            width,
            height,
            x,
            y,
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
        hash: (u64::from(hash_high) << 32) | u64::from(hash_low),
        records,
    })
}
