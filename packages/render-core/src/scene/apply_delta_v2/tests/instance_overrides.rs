use super::*;
use crate::delta::generated_layout_v2::{
    BLEND_MULTIPLY, INSTANCE_OVERRIDE_CORE_FLAG_BLEND_MODE,
    INSTANCE_OVERRIDE_CORE_FLAG_CLIP_CONTENT, INSTANCE_OVERRIDE_CORE_FLAG_CORNER_RADIUS,
    INSTANCE_OVERRIDE_CORE_FLAG_CORNER_SMOOTHING, INSTANCE_OVERRIDE_CORE_FLAG_HEIGHT,
    INSTANCE_OVERRIDE_CORE_FLAG_INSTANCE_VARIANT, INSTANCE_OVERRIDE_CORE_FLAG_OPACITY,
    INSTANCE_OVERRIDE_CORE_FLAG_VISIBLE, INSTANCE_OVERRIDE_CORE_FLAG_WIDTH,
    INSTANCE_OVERRIDE_CORE_FLAG_X, INSTANCE_OVERRIDE_CORE_FLAG_Y, KIND_INSTANCE, SECTION_BIT_FILLS,
    SECTION_BIT_INSTANCE_OVERRIDES,
};
use crate::scene::apply_delta_v2::apply_delta_v2;
use crate::scene::shapes_pool::ShapesPool;

fn normalized_override_section() -> Vec<u8> {
    let mut bytes = Vec::new();
    bytes.extend_from_slice(&0x1122_3344u32.to_le_bytes());
    bytes.extend_from_slice(&0x5566_7788u32.to_le_bytes());
    bytes.extend_from_slice(&1u16.to_le_bytes());

    bytes.extend_from_slice(&42u32.to_le_bytes());
    let core_mask = INSTANCE_OVERRIDE_CORE_FLAG_OPACITY
        | INSTANCE_OVERRIDE_CORE_FLAG_VISIBLE
        | INSTANCE_OVERRIDE_CORE_FLAG_CLIP_CONTENT
        | INSTANCE_OVERRIDE_CORE_FLAG_BLEND_MODE
        | INSTANCE_OVERRIDE_CORE_FLAG_INSTANCE_VARIANT
        | INSTANCE_OVERRIDE_CORE_FLAG_CORNER_RADIUS
        | INSTANCE_OVERRIDE_CORE_FLAG_CORNER_SMOOTHING
        | INSTANCE_OVERRIDE_CORE_FLAG_WIDTH
        | INSTANCE_OVERRIDE_CORE_FLAG_HEIGHT
        | INSTANCE_OVERRIDE_CORE_FLAG_X
        | INSTANCE_OVERRIDE_CORE_FLAG_Y;
    bytes.extend_from_slice(&core_mask.to_le_bytes());
    bytes.extend_from_slice(&SECTION_BIT_FILLS.to_le_bytes());
    bytes.extend_from_slice(&1u16.to_le_bytes());
    bytes.extend_from_slice(&0u16.to_le_bytes());
    bytes.extend_from_slice(&0.4f32.to_le_bytes());
    bytes.push(0);
    bytes.push(1);
    bytes.push(BLEND_MULTIPLY);
    bytes.push(0);
    bytes.extend_from_slice(&99u32.to_le_bytes());
    for radius in [1.0f32, 2.0, 3.0, 4.0] {
        bytes.extend_from_slice(&radius.to_le_bytes());
    }
    bytes.extend_from_slice(&0.75f32.to_le_bytes());
    bytes.extend_from_slice(&240.0f32.to_le_bytes());
    bytes.extend_from_slice(&120.0f32.to_le_bytes());
    bytes.extend_from_slice(&12.0f32.to_le_bytes());
    bytes.extend_from_slice(&18.0f32.to_le_bytes());
    bytes.extend_from_slice(&77u32.to_le_bytes());
    bytes.extend_from_slice(&fills_section(&[fill_solid_bytes(
        true,
        BLEND_MULTIPLY,
        0.5,
        0xFF0000FF,
    )]));
    bytes
}

#[test]
fn normalized_instance_overrides_round_trip_descendant_core_values() {
    let mut buffer = Vec::new();
    write_header(&mut buffer, 1, true);
    let mut spec = CoreSpec::new(7, 0, KIND_INSTANCE);
    spec.section_mask = SECTION_BIT_INSTANCE_OVERRIDES;
    write_upsert(&mut buffer, &spec, &normalized_override_section());

    let mut pool = ShapesPool::new();
    apply_delta_v2(&mut pool, &buffer).expect("valid normalized override section");

    let overrides = pool
        .get(7)
        .and_then(|shape| shape.instance_overrides.as_ref())
        .expect("instance carries normalized overrides");
    assert_eq!(overrides.hash, 0x1122_3344_5566_7788);
    assert_eq!(overrides.records.len(), 1);
    let record = &overrides.records[0];
    assert_eq!(record.source_id, 42);
    assert_eq!(record.scope, vec![77]);
    assert_ne!(record.core_mask, 0);
    assert_eq!(record.section_mask, SECTION_BIT_FILLS);
    assert_eq!(record.opacity, 0.4);
    assert!(!record.visible);
    assert!(record.clip_content);
    assert_eq!(
        record.blend_mode,
        crate::scene::paint_data::BlendMode::Multiply
    );
    assert_eq!(record.instance_variant, Some(99));
    assert_eq!(record.corner_radius, [1.0, 2.0, 3.0, 4.0]);
    assert_eq!(record.corner_smoothing, 0.75);
    assert_eq!(record.width, 240.0);
    assert_eq!(record.height, 120.0);
    assert_eq!(record.x, 12.0);
    assert_eq!(record.y, 18.0);
    assert_eq!(record.fills.len(), 1);
    assert_eq!(record.fills[0].opacity, 0.5);
}
