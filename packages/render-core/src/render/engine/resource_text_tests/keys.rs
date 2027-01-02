use super::*;
use crate::delta::generated_layout_v2::{SECTION_BIT_COMPONENT_PROPS, SECTION_BIT_TEXT};

#[test]
fn ordinary_base_uses_no_auxiliary_job_or_payload_scan() {
    let mut state = fixture_state(1, false);
    let before = resource_text::test_work_counts();
    settle(&mut state);
    assert!(state.resource_needs.text.required.is_empty());
    assert!(state.text_override_layout.is_empty());
    assert_eq!(resource_text::test_work_counts(), before);
    assert!(
        state.text_layout.contains_key(&11),
        "base preparation still owns the paragraph"
    );
    let before = resource_text::test_work_counts();
    for _ in 0..4 {
        assert_eq!(state.render(1000.0, &InstantClock::new()), FrameType::Full);
    }
    assert_eq!(resource_text::test_work_counts(), before);
}

#[test]
fn inline_component_key_matches_actual_paint() {
    let mut state = fixture_state(1, true);
    settle(&mut state);
    assert_required_paint_keys(&state);
}

/// Places instance 12 in the fixture's variant. Its own variant 30 holds text
/// 31, bound to the same property as the fixture's text.
fn nest_instance(state: &mut RenderState, component_props: Option<Vec<(u32, PropValue)>>) {
    state.pool.upsert(Shape {
        id: 12,
        parent: 10,
        kind: Kind::Instance,
        instance_variant: Some(30),
        component_props,
        w: 120.,
        h: 40.,
        ..Shape::default()
    });
    state.pool.upsert(Shape {
        id: 30,
        parent: ROOT_PARENT,
        kind: Kind::Frame,
        x: 10000.,
        y: 200.,
        w: 120.,
        h: 40.,
        ..Shape::default()
    });
    let mut text = state.pool.get(11).unwrap().clone();
    text.id = 31;
    text.parent = 30;
    state.pool.upsert(text);
}

fn requires_nested_text_from(
    state: &RenderState,
    expected: crate::render::text::OccurrenceComponentValuesSource,
) -> bool {
    state
        .resource_needs
        .text
        .required
        .values()
        .flatten()
        .any(|(node, key)| {
            *node == 31
                && matches!(
                    key.source,
                    OccurrenceTextSource::Component { values, .. } if values == expected
                )
        })
}

#[test]
fn normalized_whole_values_source_matches_paint() {
    let mut state = fixture_state(1, true);
    nest_instance(
        &mut state,
        Some(vec![(7, PropValue::Text("Nested".into()))]),
    );
    let mut instance = state.pool.get(20).unwrap().clone();
    instance.instance_overrides = Some(InstanceOverrides {
        hash: 100,
        records: vec![InstanceNodeOverride {
            source_id: 12,
            section_mask: SECTION_BIT_COMPONENT_PROPS,
            component_props: Some(vec![(7, PropValue::Text("Record".into()))]),
            ..InstanceNodeOverride::default()
        }],
    });
    state.pool.upsert(instance);
    tiles::reindex_grid(&mut state);
    settle(&mut state);
    assert_required_paint_keys(&state);
    assert!(requires_nested_text_from(
        &state,
        crate::render::text::OccurrenceComponentValuesSource::Record {
            owner: 20,
            record: 0
        }
    ));
}

#[test]
fn normalized_text_key_matches_actual_paint() {
    let mut state = fixture_state(1, true);
    let mut text = state.pool.get(11).unwrap().text.clone().unwrap();
    text.paragraphs[0].spans[0].text = "Normalized".into();
    let mut instance = state.pool.get(20).unwrap().clone();
    instance.instance_overrides = Some(InstanceOverrides {
        hash: 101,
        records: vec![InstanceNodeOverride {
            source_id: 11,
            section_mask: SECTION_BIT_TEXT,
            text: Some(text),
            ..InstanceNodeOverride::default()
        }],
    });
    state.pool.upsert(instance);
    tiles::reindex_grid(&mut state);
    settle(&mut state);
    assert_required_paint_keys(&state);
    assert!(state
        .resource_needs
        .text
        .required
        .values()
        .flatten()
        .any(|(_, key)| matches!(
            key.source,
            OccurrenceTextSource::Normalized {
                owner: 20,
                record: 0
            }
        )));
}

#[test]
fn nested_values_source_matches_actual_paint() {
    let mut state = fixture_state(1, true);
    nest_instance(
        &mut state,
        Some(vec![(7, PropValue::Text("Nested".into()))]),
    );
    tiles::reindex_grid(&mut state);
    settle(&mut state);
    assert_required_paint_keys(&state);
    assert!(requires_nested_text_from(
        &state,
        crate::render::text::OccurrenceComponentValuesSource::Shape { owner: 12 }
    ));
}

#[test]
fn geometry_only_base_key_and_modifier_box_match_paint() {
    let mut state = fixture_state(1, false);
    let mut instance = state.pool.get(20).unwrap().clone();
    instance.instance_overrides = Some(InstanceOverrides {
        hash: 102,
        records: vec![InstanceNodeOverride {
            source_id: 11,
            core_mask: crate::delta::generated_layout_v2::INSTANCE_OVERRIDE_CORE_FLAG_WIDTH,
            width: 50.,
            ..InstanceNodeOverride::default()
        }],
    });
    state.pool.upsert(instance);
    tiles::reindex_grid(&mut state);
    settle(&mut state);
    let key = state
        .resource_needs
        .text
        .required
        .values()
        .flatten()
        .find(|(node, _)| *node == 11)
        .unwrap()
        .1;
    assert!(matches!(
        key.source,
        OccurrenceTextSource::Base { node: 11 }
    ));
    assert_eq!(key.box_w, 50f32.to_bits());
    assert_required_paint_keys(&state);
    // In a component case, modifier-aware box must still match exact paint.
    let mut state = fixture_state(1, true);
    state.set_modifier_box(11, 0., 0., 35., 30., 0., 0., false);
    settle(&mut state);
    assert_required_paint_keys(&state);
    assert!(state
        .resource_needs
        .text
        .required
        .values()
        .flatten()
        .any(|(node, key)| *node == 11 && key.box_w == 35f32.to_bits()));
}

#[test]
fn missing_variant_emits_no_invented_job() {
    let mut state = fixture_state(1, true);
    let mut instance = state.pool.get(20).unwrap().clone();
    instance.instance_variant = Some(99999);
    state.pool.upsert(instance);
    tiles::reindex_grid(&mut state);
    settle(&mut state);
    assert!(state.resource_needs.text.required.is_empty());
    assert!(state.text_override_layout.is_empty());
}

#[test]
fn a_pan_inside_the_queried_region_reuses_the_spatial_query() {
    let mut state = fixture_state(1, false);
    let vp = state.viewport;
    state.set_viewport(vp.tx, vp.ty, 1.0, 128.0, 128.0, 1.0);
    settle(&mut state);
    let range = |state: &RenderState| {
        super::super::tile_space::visible_interest_rects(&state.bake_viewport())
    };
    let before = (
        range(&state),
        super::super::resource_needs::test_spatial_queries(),
    );
    // One tile over: the visible and interest ranges move, the queried slack holds.
    state.set_viewport(vp.tx - 600.0, vp.ty, 1.0, 128.0, 128.0, 1.0);
    settle(&mut state);
    assert_ne!(range(&state), before.0, "the pan must move the tile ranges");
    assert_eq!(
        super::super::resource_needs::test_spatial_queries(),
        before.1
    );
    // Far away, the region was never queried.
    state.set_viewport(vp.tx - 50_000.0, vp.ty, 1.0, 128.0, 128.0, 1.0);
    settle(&mut state);
    assert!(super::super::resource_needs::test_spatial_queries() > before.1);
}
