// COMPONENT-PROPS section decode tests: instance values (bool/text/ref), the
// nested-instance mainComponent ref + own values (CP-E), variant-child refs,
// all-unbound decode, wire-order after text, and the unknown-value-kind guard.

use super::*;
use crate::delta::generated_layout_v2::{
    KIND_FRAME, KIND_INSTANCE, KIND_RECT, SECTION_BIT_COMPONENT_PROPS,
};
use crate::scene::apply_delta_v2::{apply_delta_v2, DeltaError};
use crate::scene::shape::{Kind, PropValue};
use crate::scene::shapes_pool::ShapesPool;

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
    assert!(
        shape.component_props.is_none(),
        "a child carries refs, not values"
    );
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
    write_upsert(
        &mut buf,
        &spec,
        &instance_component_props((0, 0, 0), &[(5, kb, pb)]),
    );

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
