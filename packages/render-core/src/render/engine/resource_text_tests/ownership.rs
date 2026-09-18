use super::*;

#[test]
fn camera_departure_retains_current_revision_paragraph_and_reentry_reuses() {
    let mut state = fixture(1);
    settle(&mut state);
    let initial: std::collections::HashSet<_> =
        state.text_override_layout.keys().copied().collect();
    assert!(!initial.is_empty());
    text_overrides::reset_export_override_job_touches_for_test();
    state.set_viewport(-20000.0, -20000.0, 1.0, 128.0, 128.0, 1.0);
    settle(&mut state);
    assert!(initial
        .iter()
        .all(|key| state.text_override_layout.contains_key(key)));
    state.set_viewport(0.0, 0.0, 1.0, 128.0, 128.0, 1.0);
    settle(&mut state);
    assert!(all_required_ready(&state));
    assert_eq!(
        text_overrides::export_override_job_touches_for_test().1,
        0,
        "camera reentry must reuse paragraphs"
    );
}

#[test]
fn late_shared_key_owner_in_different_outer_variant_repaints_cached_fallback() {
    let mut state = shared_inner_fixture();
    // Paint both independent tiles while occurrence discovery advances one step.
    resource_text::with_test_discovery_limit(1, || {
        resource_text::with_test_layout_limit(0, || {
            for _ in 0..4 {
                state.render(1000.0, &InstantClock::new());
            }
        });
    });
    let fallback = state.sample_pixels(2048, 0, 180, 80);
    resource_text::with_test_discovery_limit(1, || {
        for _ in 0..256 {
            state.render(1000.0, &InstantClock::new());
            if !state.text_override_layout.is_empty() {
                return;
            }
        }
        panic!("early outer never admitted the shared paragraph");
    });
    assert!(state.resource_needs.text.required.contains_key(&1000));
    assert!(
        !state.resource_needs.text.required.contains_key(&2000),
        "late outer must still be undiscovered"
    );
    assert_eq!(
        state.sample_pixels(2048, 0, 180, 80),
        fallback,
        "early outer invalidation must not mask the late-owner path"
    );
    let attempts = resource_text::test_work_counts().0;
    settle(&mut state);
    assert_eq!(
        state.resource_needs.text.required[&1000],
        state.resource_needs.text.required[&2000]
    );
    assert_eq!(
        resource_text::test_work_counts().0,
        attempts,
        "late owner should use the existing paragraph"
    );
    let repaired = state.sample_pixels(2048, 0, 180, 80);
    assert_ne!(repaired, fallback);
    let mut fresh = shared_inner_fixture();
    settle(&mut fresh);
    assert_eq!(repaired, fresh.sample_pixels(2048, 0, 180, 80));
}

#[test]
fn cached_camera_reentry_does_not_rescan_full_text_payload() {
    let mut state = fixture(1);
    let mut text = state.pool.get(11).unwrap().clone();
    let paragraph = text.text.as_ref().unwrap().paragraphs[0].clone();
    text.text.as_mut().unwrap().paragraphs = vec![paragraph; 512];
    state.pool.upsert(text);
    tiles::reindex_grid(&mut state);
    settle(&mut state);
    let before = resource_text::test_work_counts();
    state.set_viewport(-20000.0, -20000.0, 1.0, 128.0, 128.0, 1.0);
    settle(&mut state);
    state.set_viewport(0.0, 0.0, 1.0, 128.0, 128.0, 1.0);
    settle(&mut state);
    let after = resource_text::test_work_counts();
    assert_eq!(after.0, before.0);
    assert!(
        after.1 - before.1 <= 4,
        "cached identity may inspect one bounded paragraph item, never all 512 paragraphs"
    );
}

#[test]
fn cancelled_offscreen_consumer_is_invalidated_when_shared_text_arrives_elsewhere() {
    let mut state = shared_inner_fixture();
    state.set_viewport(0.0, 0.0, 1.0, 400.0, 128.0, 1.0);
    resource_text::with_test_layout_limit(0, || {
        for _ in 0..8 {
            state.render(1000.0, &InstantClock::new());
        }
    });
    assert!(state.resource_needs.text.required.contains_key(&1000));
    assert!(!state.resource_needs.text.required.contains_key(&2000));
    assert!(state.resource_needs.text.pending());
    let old_key = *state.resource_needs.text.required[&1000]
        .iter()
        .next()
        .unwrap();
    assert!(!state.text_override_layout.contains_key(&old_key));
    let fallback = state.sample_pixels(0, 0, 180, 80);
    let generation = state
        .textures
        .get_mut((0, 0))
        .expect("fallback tile retained")
        .generation_id();
    state.set_viewport(-2048.0, 0.0, 1.0, 400.0, 128.0, 1.0);
    resource_text::with_test_layout_limit(0, || {
        for _ in 0..8 {
            state.render(1000.0, &InstantClock::new());
        }
    });
    assert!(!state.resource_needs.text.required.contains_key(&1000));
    assert!(state.resource_needs.text.required[&2000].contains(&old_key));
    assert_eq!(
        state
            .textures
            .get_mut((0, 0))
            .expect("departure must not evict fallback tile")
            .generation_id(),
        generation,
        "camera/fast-mode repaint must not mask retained-user invalidation"
    );
    settle(&mut state);
    assert!(state.text_override_layout.contains_key(&old_key));
    let attempts = resource_text::test_work_counts().0;
    state.set_viewport(0.0, 0.0, 1.0, 400.0, 128.0, 1.0);
    settle(&mut state);
    assert_eq!(resource_text::test_work_counts().0, attempts);
    let repaired = state.sample_pixels(0, 0, 180, 80);
    assert_ne!(repaired, fallback);
    let mut fresh = shared_inner_fixture();
    fresh.set_viewport(0.0, 0.0, 1.0, 400.0, 128.0, 1.0);
    settle(&mut fresh);
    assert_eq!(repaired, fresh.sample_pixels(0, 0, 180, 80));
}

#[test]
fn retirement_shared_modifier_clear_keeps_valid_outer_and_rebuilds_other() {
    fn different_boxes() -> RenderState {
        let mut state = shared_inner_fixture();
        for (nested, width) in [(101, 80.0), (201, 120.0)] {
            let mut shape = state.pool.get(nested).unwrap().clone();
            let record = &mut shape.instance_overrides.as_mut().unwrap().records[0];
            record.width = width;
            // A scoped stroke keeps these paragraphs distinct from the real
            // modified Base layout while both auxiliary keys share its bits.
            record.section_mask |= crate::delta::generated_layout_v2::SECTION_BIT_STROKES;
            record.strokes = vec![crate::scene::paint_data::Stroke {
                visible: true,
                blend_mode: crate::scene::paint_data::BlendMode::Normal,
                position: crate::scene::paint_data::StrokePosition::Outside,
                cap: crate::scene::paint_data::StrokeCap::Butt,
                opacity: 1.0,
                width: 2.0,
                dash: Vec::new(),
                dash_phase: 0.0,
                paint: crate::scene::paint_data::Paint::Solid { rgba: 0x20ff40ff },
                border_contour: None,
            }];
            state.pool.upsert(shape);
        }
        tiles::reindex_grid(&mut state);
        state
    }
    let mut state = different_boxes();
    let height = state.pool.get(11).unwrap().h;
    state.set_modifier_box(11, 0.0, 0.0, 80.0, height, 0.0, 0.0, false);
    settle(&mut state);
    let a = state.resource_needs.text.required[&1000].clone();
    assert_eq!(a, state.resource_needs.text.required[&2000]);
    assert_eq!(a.len(), 1);
    let shared_key = *a.iter().next().unwrap();
    assert_eq!(shared_key.1.box_w, 80.0_f32.to_bits());
    assert!(state.text_override_layout.contains_key(&shared_key));
    let before = resource_text::test_work_counts().0;
    assert!(state.clean_modifiers());
    resource_text::with_test_layout_limit(0, || {
        for _ in 0..8 {
            state.render(1000.0, &InstantClock::new());
        }
    });
    assert!(state.resource_needs.complete);
    assert!(
        state.text_override_layout.contains_key(&shared_key),
        "valid outer keeps shared paragraph during clear"
    );
    assert_eq!(resource_text::test_work_counts().0, before);
    assert_eq!(
        state.resource_needs.text.jobs.len(),
        1,
        "only the120px paragraph needs a new layout"
    );
    settle(&mut state);
    assert_eq!(resource_text::test_work_counts().0, before + 1);
    assert_eq!(state.resource_needs.text.required[&1000], a);
    assert!(state.resource_needs.text.required[&2000]
        .iter()
        .all(|key| key.1.box_w == 120.0_f32.to_bits()));
    let pixels = state.sample_pixels(0, 0, 2400, 128);
    let mut fresh = different_boxes();
    settle(&mut fresh);
    assert_eq!(pixels, fresh.sample_pixels(0, 0, 2400, 128));
}
