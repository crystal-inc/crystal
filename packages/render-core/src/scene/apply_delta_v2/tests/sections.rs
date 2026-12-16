// Per-section decode round-trips: fills (straight alpha, gradient, invisible),
// the body-less group container, a full multi-section record, path vertex
// handle-flag gating + effective-area LOD, image, and the bare text shape.

use super::*;
use crate::delta::generated_layout_v2::{
    BLEND_LINEAR_DODGE, BLEND_MULTIPLY, BLEND_NORMAL, CORE_FLAG_CLIP_CONTENT,
    CORE_FLAG_COMPONENT_SET, CORE_FLAG_COMPONENT_VARIANT, CORE_FLAG_FLIP_HORIZONTAL,
    CORE_FLAG_VISIBLE, EFFECT_PROGRAM, ENDPOINT_ARROW, ENDPOINT_NONE, FILL_RULE_EVENODD,
    HANDLE_FLAG_OUT, IMAGE_FIT_COVER, KIND_FRAME, KIND_GROUP, KIND_IMAGE, KIND_INSTANCE, KIND_LINE,
    KIND_PATH, KIND_RECT, KIND_TEXT, PAINT_PROGRAM, SECTION_BIT_EFFECTS, SECTION_BIT_FILLS,
    SECTION_BIT_IMAGE, SECTION_BIT_PATH, SECTION_BIT_POINTS, SECTION_BIT_STROKES, VERTEX_MIRRORED,
    VERTEX_STRAIGHT,
};
use crate::scene::apply_delta_v2::{apply_delta_v2, DeltaError};
use crate::scene::paint_data::{
    BlendMode, EffectKind, EndpointKind, FillRule, GradientStop, ImageFit, ImageRef, Paint,
    ProgramUse, StrokePosition, VertexType,
};
use crate::scene::shape::Kind;
use crate::scene::shapes_pool::ShapesPool;

#[test]
fn component_variant_is_distinct_from_an_ordinary_child_of_a_set() {
    let mut buf = Vec::new();
    write_header(&mut buf, 3, true);
    let mut set = CoreSpec::new(1, 0, KIND_FRAME);
    set.flags |= CORE_FLAG_COMPONENT_SET;
    write_upsert(&mut buf, &set, &[]);
    let mut variant = CoreSpec::new(2, 1, KIND_FRAME);
    variant.flags |= CORE_FLAG_COMPONENT_VARIANT;
    write_upsert(&mut buf, &variant, &[]);
    write_upsert(&mut buf, &CoreSpec::new(3, 1, KIND_FRAME), &[]);

    let mut pool = ShapesPool::new();
    apply_delta_v2(&mut pool, &buf).unwrap();
    assert!(pool.get(1).unwrap().component_set);
    assert!(!pool.get(1).unwrap().component_variant);
    assert!(pool.get(2).unwrap().component_variant);
    assert!(!pool.get(2).unwrap().component_set);
    assert!(!pool.get(3).unwrap().component_variant);
}

#[test]
fn instance_retains_appearance_section_presence_even_when_empty() {
    let mut buf = Vec::new();
    write_header(&mut buf, 1, true);
    let mut spec = CoreSpec::new(1, 0, KIND_INSTANCE);
    spec.section_mask = SECTION_BIT_FILLS | SECTION_BIT_EFFECTS;

    let mut sections = fills_section(&[]);
    sections.extend_from_slice(&0u16.to_le_bytes());
    write_upsert(&mut buf, &spec, &sections);

    let mut pool = ShapesPool::new();
    apply_delta_v2(&mut pool, &buf).unwrap();
    let instance = pool.get(1).unwrap();

    assert_eq!(
        instance.instance_appearance_overrides,
        SECTION_BIT_FILLS | SECTION_BIT_EFFECTS,
    );
    assert!(instance.fills.is_empty());
    assert!(instance.effects.is_empty());
}

#[test]
fn group_decodes_as_body_less_container_with_effect_and_children() {
    // A `group` is a BODY-LESS pass-through container: no fills/strokes/clip
    // on the wire, but it MAY carry an `effects` section (1:1 the mainstream
    // tool: the engine seeds an effects bag). It decodes to `Kind::Group`,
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
    let sections = effects_section_one_shadow(0x00000080, 2.0, 3.0, 6.0, 0.0, BLEND_NORMAL);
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

#[test]
fn ellipse_with_two_fills_round_trips_straight_alpha() {
    let mut pool = ShapesPool::new();
    apply_delta_v2(&mut pool, &buffer_ellipse_two_fills()).unwrap();
    let shape = pool.get(1).unwrap();
    assert_eq!(shape.kind, Kind::Ellipse);
    assert_eq!(shape.fills.len(), 2);
    // Straight stop/color alpha preserved: the 0x80 alpha byte is NOT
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
                GradientStop {
                    position: 0.0,
                    rgba: 0xFF0000FF
                },
                GradientStop {
                    position: 1.0,
                    rgba: 0x0000FFFF
                },
            ],
            angle: 90.0,
            transform: None,
        }
    );
}

#[test]
fn image_fill_reuses_the_image_reference_payload() {
    let mut buf = Vec::new();
    write_header(&mut buf, 1, true);
    let mut spec = CoreSpec::new(1, 0, KIND_RECT);
    spec.section_mask = SECTION_BIT_FILLS;
    write_upsert(
        &mut buf,
        &spec,
        &fills_section(&[fill_image_bytes(42, IMAGE_FIT_COVER)]),
    );

    let mut pool = ShapesPool::new();
    apply_delta_v2(&mut pool, &buf).unwrap();
    assert_eq!(
        pool.get(1).unwrap().fills[0].paint,
        Paint::Image {
            image: ImageRef {
                asset_id: 42,
                fit: ImageFit::Cover,
                ..Default::default()
            },
        },
    );
}

#[test]
fn kind_text_constructs_a_text_shape() {
    // A text node with no TEXT section (empty mask) is a valid bare text
    // shape: kind=10 is now mapped, and `text` stays `None`.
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
fn full_section_record_round_trips_all_fields() {
    let mut buf = Vec::new();
    write_header(&mut buf, 1, true);
    let mut spec = CoreSpec::new(7, 0, KIND_LINE);
    spec.flags = CORE_FLAG_VISIBLE
        | CORE_FLAG_CLIP_CONTENT
        | CORE_FLAG_FLIP_HORIZONTAL
        | CORE_FLAG_COMPONENT_SET;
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
        ENDPOINT_NONE,
        ENDPOINT_ARROW,
    ));
    write_upsert(&mut buf, &spec, &sections);

    let mut pool = ShapesPool::new();
    apply_delta_v2(&mut pool, &buf).unwrap();
    let s = pool.get(7).unwrap();

    // CORE.
    assert_eq!(s.kind, Kind::Line);
    assert!(s.visible && s.clip_content && s.flip_horizontal && s.component_set);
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
    assert_eq!(points.start_endpoint, EndpointKind::None);
    assert_eq!(points.end_endpoint, EndpointKind::Arrow);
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
    // gets NO effective-area weights, the "use the full path" sentinel.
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
                vertex_bytes(
                    t,
                    (t * 0.3).sin() * 5.0,
                    (0.0, 0.0),
                    (0.0, 0.0),
                    VERTEX_STRAIGHT,
                    0,
                )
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

/// Program payload: wireId u32 + floatCount u16 + pad u16 + floats.
fn program_payload(wire_id: u32, declared_count: u16, floats: &[f32]) -> Vec<u8> {
    let mut b = Vec::new();
    b.extend_from_slice(&wire_id.to_le_bytes());
    b.extend_from_slice(&declared_count.to_le_bytes());
    b.extend_from_slice(&[0u8; 2]); // pad
    for f in floats {
        b.extend_from_slice(&f.to_le_bytes());
    }
    b
}

fn fill_program_bytes(payload: &[u8]) -> Vec<u8> {
    let mut b = Vec::new();
    b.push(1); // visible
    b.push(BLEND_NORMAL);
    b.extend_from_slice(&[0u8; 2]); // pad
    b.extend_from_slice(&1.0f32.to_le_bytes());
    b.push(PAINT_PROGRAM);
    b.extend_from_slice(payload);
    b
}

fn upsert_with_fills(fills: &[Vec<u8>]) -> Vec<u8> {
    let mut buf = Vec::new();
    write_header(&mut buf, 1, true);
    let mut spec = CoreSpec::new(1, 0, KIND_RECT);
    spec.section_mask = SECTION_BIT_FILLS;
    write_upsert(&mut buf, &spec, &fills_section(fills));
    buf
}

#[test]
fn parses_a_program_paint_with_3_knobs() {
    let buf = upsert_with_fills(&[fill_program_bytes(&program_payload(
        7,
        3,
        &[0.25, -1.5, 8.0],
    ))]);
    let mut pool = ShapesPool::new();
    apply_delta_v2(&mut pool, &buf).unwrap();
    assert_eq!(
        pool.get(1).unwrap().fills[0].paint,
        Paint::Program {
            wire_id: 7,
            knobs: vec![0.25, -1.5, 8.0],
        },
    );
}

#[test]
fn rejects_a_program_paint_whose_float_count_overruns_the_section() {
    // Declares 1000 floats, carries 2.
    let buf = upsert_with_fills(&[fill_program_bytes(&program_payload(7, 1000, &[1.0, 2.0]))]);
    let mut pool = ShapesPool::new();
    assert_eq!(apply_delta_v2(&mut pool, &buf), Err(DeltaError::Truncated));
}

#[test]
fn parses_a_program_effect_after_a_built_in_effect() {
    let mut buf = Vec::new();
    write_header(&mut buf, 1, true);
    let mut spec = CoreSpec::new(1, 0, KIND_RECT);
    spec.section_mask = SECTION_BIT_EFFECTS;
    // Section: count 2 = [drop shadow (24 B), program effect (24 B + payload)].
    let mut sections = effects_section_one_shadow(0x000000FF, 1.0, 2.0, 3.0, 4.0, BLEND_NORMAL);
    sections[0..2].copy_from_slice(&2u16.to_le_bytes());
    sections.push(EFFECT_PROGRAM);
    sections.push(1); // visible
    sections.push(BLEND_NORMAL);
    sections.push(0); // pad
    sections.extend_from_slice(&[0u8; 20]); // rgba, offset, radius, spread: unused
    sections.extend_from_slice(&program_payload(9, 2, &[0.5, 2.0]));
    write_upsert(&mut buf, &spec, &sections);

    let mut pool = ShapesPool::new();
    apply_delta_v2(&mut pool, &buf).unwrap();
    let effects = &pool.get(1).unwrap().effects;
    assert_eq!(effects.len(), 2);
    assert_eq!(effects[0].kind, EffectKind::DropShadow);
    assert_eq!(effects[0].program, None);
    assert_eq!(effects[0].spread, 4.0);
    assert_eq!(effects[1].kind, EffectKind::Program);
    assert_eq!(
        effects[1].program,
        Some(ProgramUse {
            wire_id: 9,
            knobs: vec![0.5, 2.0].into_boxed_slice(),
            bleed: 0.0,
        }),
    );
}

#[test]
fn rejects_a_program_effect_whose_payload_is_cut_short() {
    let mut buf = Vec::new();
    write_header(&mut buf, 1, true);
    let mut spec = CoreSpec::new(1, 0, KIND_RECT);
    spec.section_mask = SECTION_BIT_EFFECTS;
    let mut sections = 1u16.to_le_bytes().to_vec();
    sections.extend_from_slice(&[EFFECT_PROGRAM, 1, BLEND_NORMAL, 0]);
    sections.extend_from_slice(&[0u8; 20]);
    sections.extend_from_slice(&program_payload(9, 500, &[0.5]));
    write_upsert(&mut buf, &spec, &sections);
    let mut pool = ShapesPool::new();
    assert_eq!(apply_delta_v2(&mut pool, &buf), Err(DeltaError::Truncated));
}
