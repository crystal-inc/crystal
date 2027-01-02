use super::*;

#[test]
fn nested_button_label_paints_past_the_tile_edge_on_open() {
    use crate::render::Viewport;
    use crate::scene::paint_data::AutoResize;

    const LABEL: &str = "Continue to the payment and delivery details";
    let make_state = || {
        let (ctx, screen) = crate::platform::metal::offscreen_pair(768, 256).unwrap();
        let mut state = RenderState::new(
            ctx,
            screen,
            Viewport {
                surface_w: 768.,
                surface_h: 256.,
                ..Default::default()
            },
        );
        state.set_background(0xffffffff, 0, 0);
        state
    };
    let label = |id, parent, x, y, value| {
        let mut text = text_data(value);
        text.auto_resize = AutoResize::AutoBoth;
        Shape {
            id,
            parent,
            kind: Kind::Text,
            x,
            y,
            w: 60.,
            h: 20.,
            text: Some(text),
            ..Default::default()
        }
    };
    let instance = |id, parent, variant, x, y| Shape {
        id,
        parent,
        kind: Kind::Instance,
        instance_variant: Some(variant),
        x,
        y,
        w: 120.,
        h: 30.,
        ..Default::default()
    };
    let settled_tail = |mut state: RenderState| {
        tiles::reindex_grid(&mut state);
        let clock = InstantClock::new();
        let mut quiet = 0;
        for _ in 0..500 {
            if state.render(16., &clock) == FrameType::Full
                && all_required_ready(&state)
                && crate::metrics::frame_metrics().tiles_pending_remaining == 0
            {
                quiet += 1;
                if quiet == 5 {
                    return state.sample_pixels(512, 70, 180, 34);
                }
            } else {
                quiet = 0;
            }
        }
        panic!("nested text fixture did not settle");
    };

    let mut flat = make_state();
    flat.pool.upsert(label(1, ROOT_PARENT, 314., 74., LABEL));
    let expected = settled_tail(flat);
    assert!(expected.chunks_exact(4).any(|p| p[0] < 128));

    for (depth, with_peer) in [(2, true), (2, false), (1, true), (1, false), (6, true)] {
        let mut state = make_state();
        state.pool.upsert(Shape {
            id: 30,
            parent: ROOT_PARENT,
            kind: Kind::Frame,
            x: 31000.,
            w: 120.,
            h: 30.,
            ..Default::default()
        });
        let mut source = label(31, 30, 4., 4., "Button");
        source.component_prop_refs = Some([None, Some(7), None]);
        state.pool.upsert(source);
        for level in 0..depth {
            let id = 110 + 10 * level;
            state.pool.upsert(Shape {
                id,
                parent: ROOT_PARENT,
                kind: Kind::Frame,
                x: 33000. + 1000. * level as f32,
                w: 160.,
                h: 90.,
                ..Default::default()
            });
            if level > 0 {
                state.pool.upsert(instance(id + 2, id, id - 10, 0., 0.));
            }
        }
        let mut nested = instance(112, 110, 30, 10., 50.);
        nested.component_props = Some(vec![(7, PropValue::Text(LABEL.into()))]);
        state.pool.upsert(nested);
        state
            .pool
            .upsert(instance(1000, ROOT_PARENT, 100 + 10 * depth, 300., 20.));
        if with_peer {
            let mut peer = instance(1001, ROOT_PARENT, 30, 20., 180.);
            peer.component_props = Some(vec![(7, PropValue::Text("Own 0".into()))]);
            state.pool.upsert(peer);
        }
        let actual = settled_tail(state);
        let wrong = actual
            .chunks_exact(4)
            .zip(expected.chunks_exact(4))
            .filter(|(got, want)| got != want)
            .count();
        assert_eq!(actual.len(), expected.len());
        assert_eq!(
            wrong, 0,
            "nested label tail at depth {depth} with standalone peer {with_peer}"
        );
    }
}

#[test]
fn inline_arrival_repaints_already_painted_fallback_without_new_input() {
    let mut state = fixture(1);
    resource_text::with_test_layout_limit(0, || {
        for _ in 0..8 {
            assert_eq!(
                state.render(1000.0, &InstantClock::new()),
                FrameType::Partial
            );
        }
    });
    assert!(state.resource_needs.complete);
    assert!(state.resource_needs.text.pending());
    assert!(state.text_override_layout.is_empty());
    let before = state.sample_pixels(0, 0, 128, 128);
    let revision = state.pool.scene_revision();
    settle(&mut state);
    assert!(all_required_ready(&state));
    assert_eq!(
        state.pool.scene_revision(),
        revision,
        "arrival must not depend on another edit"
    );
    let after = state.sample_pixels(0, 0, 128, 128);
    assert_ne!(
        after, before,
        "the earlier base fallback tile must be repainted"
    );
    let mut fresh = fixture(1);
    settle(&mut fresh);
    assert_eq!(after, fresh.sample_pixels(0, 0, 128, 128));
}

#[test]
fn offscreen_selected_representative_cannot_bake_before_text_ready() {
    let mut state = fixture(3);
    let candidates = std::collections::HashSet::from([20, 21, 22]);
    let owner = snapshot_variants::selected_resource_representatives(&mut state, &candidates)[0];
    let mut shape = state.pool.get(owner).unwrap().clone();
    shape.x = 10000.0;
    state.pool.upsert(shape);
    tiles::reindex_grid(&mut state);
    resource_text::with_test_layout_limit(0, || {
        for _ in 0..8 {
            state.render(1000.0, &InstantClock::new());
        }
    });
    assert!(!state.resource_needs.candidates.contains(&owner));
    assert!(state.resource_needs.text.required.contains_key(&owner));
    assert!(!state
        .resource_needs
        .text
        .root_ready(owner, &state.text_override_layout));
    let (_, hashes) = snapshot_variants::snapshot_referenced_variants(&mut state, || true);
    let key = crate::render::snapshot_cache::SnapshotKey::ResolvedInstance {
        variant_id: 10,
        props_hash: hashes[&owner],
    };
    assert!(!state
        .snapshot_pool
        .is_valid(key, snapshot_variants::band_snapshot_step(&state), 0));
    settle(&mut state);
    assert!(all_required_ready(&state));
    assert!(state
        .snapshot_pool
        .is_valid(key, snapshot_variants::band_snapshot_step(&state), 0));
}

#[test]
fn new_scene_generation_cancels_discovery_and_queued_old_text() {
    let mut state = fixture(64);
    for id in 20..84 {
        let mut shape = state.pool.get(id).unwrap().clone();
        shape.x = 0.0;
        state.pool.upsert(shape);
    }
    tiles::reindex_grid(&mut state);
    let clock = ExpiredClock(Cell::new(0.0));
    resource_needs::prepare_resource_needs(&mut state, &clock, 0.0);
    assert!(!state.resource_needs.complete);
    replace_value(&mut state, "Replacement during discovery");
    resource_text::with_test_layout_limit(0, || {
        for _ in 0..16 {
            state.render(1000.0, &InstantClock::new());
        }
    });
    assert!(state.resource_needs.complete && state.resource_needs.text.pending());
    replace_value(&mut state, "Replacement during queued layout");
    settle(&mut state);
    assert!(all_required_ready(&state));
    assert!(state
        .text_override_layout
        .keys()
        .all(|(id, key)| key.inputs_current(&state.pool, *id)));
}

#[test]
fn normalized_own_text_without_base_materializes_and_replacement_restarts() {
    use crate::scene::shape::{InstanceNodeOverride, InstanceOverrides};
    let mut state = fixture(1);
    let mut source = state.pool.get(11).unwrap().clone();
    let owned_text = source.text.take().unwrap();
    state.pool.upsert(source);
    let mut instance = state.pool.get(20).unwrap().clone();
    instance.instance_overrides = Some(InstanceOverrides {
        hash: 201,
        records: vec![InstanceNodeOverride {
            source_id: 11,
            section_mask: crate::delta::generated_layout_v2::SECTION_BIT_TEXT,
            text: Some(owned_text),
            ..Default::default()
        }],
    });
    state.pool.upsert(instance);
    tiles::reindex_grid(&mut state);
    resource_text::with_test_layout_limit(0, || {
        for _ in 0..8 {
            state.render(1000.0, &InstantClock::new());
        }
    });
    assert!(state.resource_needs.text.pending());
    let mut instance = state.pool.get(20).unwrap().clone();
    let overrides = instance.instance_overrides.as_mut().unwrap();
    overrides.hash = 202;
    overrides.records[0].text.as_mut().unwrap().paragraphs[0].spans[0].text =
        "New normalized payload".into();
    state.pool.upsert(instance);
    tiles::reindex_grid(&mut state);
    settle(&mut state);
    assert!(all_required_ready(&state));
    assert!(state.text_override_layout.keys().any(|(_, key)| matches!(
        key.source,
        crate::render::text::OccurrenceTextSource::Normalized {
            owner: 20,
            record: 0
        }
    )));
    assert!(state.resource_needs.text.failed_keys.is_empty());
}

#[test]
fn font_registration_restarts_queued_generation_and_invalidates_ready_text() {
    let mut state = fixture(1);
    resource_text::with_test_layout_limit(0, || {
        for _ in 0..8 {
            state.render(1000.0, &InstantClock::new());
        }
    });
    let revision = state.pool.scene_revision();
    state.register_font(
        0,
        12345,
        include_bytes!("../../../text/text_fonts/Inter-Regular.ttf"),
        400,
        0,
        1,
    );
    assert_ne!(state.pool.scene_revision(), revision);
    settle(&mut state);
    assert!(all_required_ready(&state));
    assert!(state
        .text_override_layout
        .keys()
        .all(|(id, key)| key.inputs_current(&state.pool, *id)));
}

#[test]
fn failed_component_is_terminal_fallback_and_new_revision_retries() {
    let mut state = fixture(3);
    let saved = state.pool.get(11).unwrap().clone();
    let mut source = saved.clone();
    source.text = Some(Default::default());
    state.pool.upsert(source);
    tiles::reindex_grid(&mut state);
    settle(&mut state);
    assert!(state.resource_needs.complete);
    assert!(!state.resource_needs.text.failed_keys.is_empty());
    assert!(!all_required_ready(&state));
    assert!(state.text_override_layout.is_empty());
    let failed = state.resource_needs.text.failed_keys.clone();
    let (_, hashes) = snapshot_variants::snapshot_referenced_variants(&mut state, || true);
    let key = crate::render::snapshot_cache::SnapshotKey::ResolvedInstance {
        variant_id: 10,
        props_hash: hashes[&20],
    };
    assert!(!state
        .snapshot_pool
        .is_valid(key, snapshot_variants::band_snapshot_step(&state), 0));
    let attempts = resource_text::test_work_counts().0;
    for _ in 0..4 {
        assert_eq!(state.render(1000.0, &InstantClock::new()), FrameType::Full);
        assert_eq!(state.resource_needs.text.failed_keys, failed);
        assert!(!state.resource_needs.text.pending());
    }
    assert_eq!(
        resource_text::test_work_counts().0,
        attempts,
        "failed jobs must not be retried by quiet frames"
    );
    state.pool.upsert(saved);
    tiles::reindex_grid(&mut state);
    settle(&mut state);
    assert!(state.resource_needs.text.failed_keys.is_empty());
    assert!(all_required_ready(&state));
}

#[test]
fn scoped_stroke_and_modifier_box_match_actual_paint_key() {
    use crate::scene::paint_data::{BlendMode, Paint, Stroke, StrokeCap, StrokePosition};
    use crate::scene::shape::{InstanceNodeOverride, InstanceOverrides};
    let mut state = fixture(1);
    let mut instance = state.pool.get(20).unwrap().clone();
    instance.instance_overrides = Some(InstanceOverrides {
        hash: 303,
        records: vec![InstanceNodeOverride {
            source_id: 11,
            section_mask: crate::delta::generated_layout_v2::SECTION_BIT_STROKES,
            strokes: vec![Stroke {
                visible: true,
                blend_mode: BlendMode::Normal,
                position: StrokePosition::Outside,
                cap: StrokeCap::Butt,
                opacity: 1.0,
                width: 4.0,
                dash: Vec::new(),
                dash_phase: 0.0,
                paint: Paint::Solid { rgba: 0x20ff40ff },
                border_contour: None,
            }],
            ..Default::default()
        }],
    });
    state.pool.upsert(instance);
    state.set_modifier_box(11, 0.0, 0.0, 35.0, 30.0, 0.0, 0.0, false);
    tiles::reindex_grid(&mut state);
    settle(&mut state);
    assert!(all_required_ready(&state));
    assert!(state
        .text_override_layout
        .keys()
        .any(|(_, key)| key.box_w == 35.0f32.to_bits()
            && key
                .stroke
                .is_some_and(|stroke| stroke.0 == 4.0f32.to_bits() && stroke.1 == 0x20ff40ff)));
    assert_required_paint_keys(&state);
}

#[test]
fn quiet_generation_does_not_repeat_materialization_or_payload_work() {
    let mut state = fixture(3);
    settle(&mut state);
    assert!(all_required_ready(&state));
    text_overrides::reset_export_override_job_touches_for_test();
    let revision = state.pool.scene_revision();
    let work = resource_text::test_work_counts();
    for _ in 0..8 {
        assert_eq!(state.render(1000.0, &InstantClock::new()), FrameType::Full);
    }
    assert_eq!(state.pool.scene_revision(), revision);
    assert_eq!(resource_text::test_work_counts(), work);
    assert_eq!(
        text_overrides::export_override_job_touches_for_test(),
        (0, 0)
    );
}

#[test]
fn ready_normalized_only_font_arrival_repaints_without_reindex() {
    let mut state = normalized_font_fixture(false);
    settle(&mut state);
    assert!(all_required_ready(&state));
    assert!(state.pool.get(11).unwrap().text.is_none());
    let before = state.sample_pixels(0, 0, 128, 128);
    let scene_revision = state.pool.scene_revision();
    let grid_revision = state.grid.membership_revision();
    let attempts = resource_text::test_work_counts().0;
    register_normalized_font(&mut state);
    assert!(
        state.pool.scene_revision() > scene_revision,
        "successful FontResourceStore registration advances the shared PinRegistry"
    );
    assert_eq!(
        state.grid.membership_revision(),
        grid_revision,
        "normalized-only font readiness must not rely on geometry change"
    );
    // No reindex, edit, or manual invalidation after the public registration.
    settle(&mut state);
    assert!(all_required_ready(&state));
    assert!(resource_text::test_work_counts().0 > attempts);
    let after = state.sample_pixels(0, 0, 128, 128);
    assert_ne!(
        after, before,
        "Lobster must replace the previously cached fallback pixels"
    );
    let mut fresh = normalized_font_fixture(true);
    settle(&mut fresh);
    assert_eq!(after, fresh.sample_pixels(0, 0, 128, 128));
}

#[test]
fn authored_text_without_effective_payload_does_not_create_failed_job() {
    let mut state = fixture(3);
    let mut text = state.pool.get(11).unwrap().clone();
    text.text = None;
    text.component_prop_refs = None;
    state.pool.upsert(text);
    tiles::reindex_grid(&mut state);
    settle(&mut state);
    assert!(state.resource_needs.text.required.is_empty());
    assert!(state.resource_needs.text.failed_keys.is_empty());
    assert!(state.resource_needs.text.failed_roots.is_empty());
    let (_, hashes) = snapshot_variants::snapshot_referenced_variants(&mut state, || true);
    let key = crate::render::snapshot_cache::SnapshotKey::ResolvedInstance {
        variant_id: 10,
        props_hash: hashes[&20],
    };
    assert!(state
        .snapshot_pool
        .is_valid(key, snapshot_variants::band_snapshot_step(&state), 0));
}

#[test]
fn effective_text_tracks_edits_visibility_removal_and_scene_clear() {
    let mut state = fixture(1);
    replace_value(&mut state, "A");
    settle(&mut state);
    let width = state
        .text_override_layout
        .values()
        .next()
        .unwrap()
        .content_width;
    replace_value(&mut state, "AAAA");
    settle(&mut state);
    assert_eq!(state.text_override_layout.len(), 1);
    assert!(
        state
            .text_override_layout
            .values()
            .next()
            .unwrap()
            .content_width
            > width
    );
    let mut text = state.pool.get(11).unwrap().clone();
    text.w = 60.0;
    state.pool.upsert(text);
    tiles::reindex_grid(&mut state);
    settle(&mut state);
    assert_eq!(
        state.text_override_layout.values().next().unwrap().box_w,
        60.0
    );
    let mut variant = state.pool.get(10).unwrap().clone();
    variant.visible = false;
    state.pool.upsert(variant.clone());
    tiles::reindex_grid(&mut state);
    settle(&mut state);
    assert!(state.text_override_layout.is_empty());
    variant.visible = true;
    state.pool.upsert(variant);
    tiles::reindex_grid(&mut state);
    settle(&mut state);
    assert_eq!(state.text_override_layout.len(), 1);
    let instance = state.pool.get(20).unwrap().clone();
    state.pool.remove(20);
    tiles::reindex_grid(&mut state);
    settle(&mut state);
    assert!(state.text_override_layout.is_empty());
    state.pool.upsert(instance);
    tiles::reindex_grid(&mut state);
    settle(&mut state);
    assert_eq!(state.text_override_layout.len(), 1);
    state.pool.clear();
    tiles::reindex_grid(&mut state);
    settle(&mut state);
    assert!(state.text_override_layout.is_empty());
}

#[test]
fn failed_discovery_is_not_ready_and_new_scene_revision_retries() {
    let mut state = fixture(1);
    let saved = state.pool.get(10).unwrap().clone();
    let mut variant = saved.clone();
    variant.parent = 10;
    state.pool.upsert(variant);
    tiles::reindex_grid(&mut state);
    for _ in 0..8 {
        state.render(1000.0, &InstantClock::new());
    }
    assert!(state.resource_needs.failed);
    assert!(!all_required_ready(&state));
    let attempts = resource_text::test_work_counts();
    for _ in 0..4 {
        state.render(1000.0, &InstantClock::new());
    }
    assert!(state.resource_needs.failed);
    assert_eq!(
        resource_text::test_work_counts(),
        attempts,
        "terminal failed generation must not repeat discovery or layout"
    );
    state.pool.upsert(saved);
    tiles::reindex_grid(&mut state);
    settle(&mut state);
    assert!(all_required_ready(&state));
    assert!(!state.text_override_layout.is_empty());
}

#[test]
fn cold_layout_is_reused_across_warm_frames_and_unrelated_scene_changes() {
    let mut state = fixture(1);
    let before = resource_text::test_work_counts().0;
    settle(&mut state);
    assert_eq!(resource_text::test_work_counts().0, before + 1);
    assert_eq!(state.text_override_layout.len(), 1);
    let ready = resource_text::test_work_counts();
    settle(&mut state);
    assert_eq!(resource_text::test_work_counts(), ready);
    state.pool.upsert(Shape {
        id: 99,
        parent: ROOT_PARENT,
        kind: Kind::Rect,
        x: 20000.0,
        ..Shape::default()
    });
    tiles::reindex_grid(&mut state);
    settle(&mut state);
    assert_eq!(resource_text::test_work_counts().0, ready.0);
    assert_eq!(state.text_override_layout.len(), 1);
    assert!(state
        .text_override_layout
        .keys()
        .all(|(id, key)| key.inputs_current(&state.pool, *id)));
}

#[cfg(debug_assertions)]
#[test]
fn effective_layout_diagnostics_are_scoped_to_overrides_and_restore_the_caller() {
    let mut state = fixture(1);
    resource_text::with_test_layout_limit(0, || {
        for _ in 0..8 {
            state.render(1000.0, &InstantClock::new());
        }
    });
    assert!(state.resource_needs.complete && state.resource_needs.text.pending());
    struct ResetDiagnostics;
    impl Drop for ResetDiagnostics {
        fn drop(&mut self) {
            crate::diagnostics::set_enabled(false);
            crate::diagnostics::reset();
        }
    }
    let _reset = ResetDiagnostics;
    crate::diagnostics::set_enabled(true);
    crate::diagnostics::reset();
    {
        let _caller = crate::diagnostics::PassGuard::begin(crate::diagnostics::Pass::Base);
        resource_needs::layout_resource_text(&mut state, &InstantClock::new(), f64::INFINITY);
        crate::diagnostics::record(|d| d.deferred += 1);
    }
    let sample = crate::diagnostics::snapshot();
    assert_eq!(
        sample.overrides.layouts, 1,
        "effective job belongs to the override pass"
    );
    assert_eq!(
        sample.base.layouts, 0,
        "effective layout must not leak into its caller's Base pass"
    );
    assert_eq!(
        sample.base.deferred, 1,
        "drain restores its caller's previous diagnostics scope"
    );
    assert_eq!(sample.overrides.deferred, 0);
    assert!(!state.resource_needs.text.pending());
}

#[test]
fn unrelated_shape_edit_preserves_ready_instance_paragraphs() {
    let mut state = fixture(100);
    for n in 0..100 {
        let mut instance = state.pool.get(20 + n).unwrap().clone();
        instance.x = 10. + (n % 10) as f32 * 8.;
        instance.y = 10. + (n / 10) as f32 * 8.;
        state.pool.upsert(instance);
    }
    tiles::reindex_grid(&mut state);
    settle(&mut state);
    let before = resource_text::test_work_counts();
    let pixels = state.sample_pixels(0, 0, 128, 128);
    state.pool.upsert(Shape {
        id: 99999,
        parent: ROOT_PARENT,
        kind: Kind::Rect,
        x: 100000.,
        w: 10.,
        h: 10.,
        ..Shape::default()
    });
    tiles::update_subtree_tiles(&mut state, 99999);
    settle(&mut state);
    assert_eq!(
        resource_text::test_work_counts().0,
        before.0,
        "an unrelated edit cannot materialize unchanged text"
    );
    assert_eq!(pixels, state.sample_pixels(0, 0, 128, 128));
}

#[test]
fn effective_text_arrival_releases_pending_gesture_commands() {
    use crate::delta::generated_layout_v2::{
        DELTA_MAGIC_BYTES, DELTA_V2_VERSION, OP_POSITION, POSITION_RECORD_SIZE,
    };
    let mut state = fixture(3);
    resource_text::with_test_layout_limit(0, || {
        for _ in 0..8 {
            state.render(1000., &InstantClock::new());
        }
        assert!(state.resource_needs.text.pending());
        state.set_modifier_group(&[20, 21, 22], 32., 0.);
        state.render(1000., &InstantClock::new());
        let mut bytes = DELTA_MAGIC_BYTES.to_vec();
        bytes.extend_from_slice(&DELTA_V2_VERSION.to_le_bytes());
        bytes.extend_from_slice(&3u32.to_le_bytes());
        bytes.extend_from_slice(&0u16.to_le_bytes());
        for id in 20..23u32 {
            let shape = state.pool.get(id).unwrap();
            bytes.extend_from_slice(&[OP_POSITION, 0, 0, 0]);
            bytes.extend_from_slice(&(POSITION_RECORD_SIZE as u32).to_le_bytes());
            bytes.extend_from_slice(&id.to_le_bytes());
            bytes.extend_from_slice(&(shape.x + 32.).to_le_bytes());
            bytes.extend_from_slice(&shape.y.to_le_bytes());
        }
        assert_eq!(state.apply_deltas(&bytes), 0);
        state.clean_modifiers();
        state.render(0., &ExpiredClock(Cell::new(0.)));
    });
    assert!(state.scene_presentation.has_picture());
    let before = state.sample_pixels(0, 0, 128, 128);
    resource_text::with_test_layout_limit(1, || {
        resource_needs::layout_resource_text(&mut state, &InstantClock::new(), f64::MAX);
    });
    assert!(
        !state.scene_presentation.has_picture(),
        "arriving instance paragraphs must release captured fallback glyphs"
    );
    resource_text::with_test_layout_limit(0, || {
        state.render(0., &ExpiredClock(Cell::new(0.)));
    });
    assert!(
        state.sample_pixels(0, 0, 128, 128) != before,
        "the ready override must appear while tiles are still pending"
    );
    settle(&mut state);
    assert!(!state.scene_presentation.is_pending());
}

#[test]
fn text_image_replacement_releases_cached_paints_and_repaints_instances() {
    use crate::render::text::text_paints_need_refresh;
    use crate::scene::paint_data::{BlendMode, Fill, ImageRef, Paint};
    let mut state = fixture(1);
    let mut source = state.pool.get(11).unwrap().clone();
    source.text.as_mut().unwrap().paragraphs[0].spans[0].fills = vec![Fill {
        visible: true,
        opacity: 1.0,
        blend_mode: BlendMode::Normal,
        paint: Paint::Image {
            image: ImageRef {
                asset_id: 707,
                ..Default::default()
            },
        },
    }];
    state.pool.upsert(source);
    state.register_asset_rgba(707, vec![255, 0, 0, 255], 1, 1);
    tiles::reindex_grid(&mut state);
    settle(&mut state);
    state.prepare_text_read(11);
    assert!(!state.text_override_layout.is_empty());
    let before = state.sample_pixels(0, 0, 128, 128);
    let height = state.text_layout[&11].paragraphs[0].height();

    state.register_asset_rgba(707, vec![0, 0, 255, 255], 1, 1);
    let images = super::super::providers::DecodedAssets(&state.assets);
    assert!(text_paints_need_refresh(
        &state.text_layout[&11],
        &images,
        120.0,
        30.0
    ));
    assert!(state
        .text_override_layout
        .iter()
        .all(|((_, key), cached)| text_paints_need_refresh(
            cached,
            &images,
            f32::from_bits(key.paint_box_w),
            f32::from_bits(key.paint_box_h)
        )));
    settle(&mut state);
    let after = state.sample_pixels(0, 0, 128, 128);
    assert_ne!(
        before, after,
        "replacement must refresh instance text without editing its content"
    );
    assert_eq!(state.text_layout[&11].paragraphs[0].height(), height);

    let cached = state.text_layout.remove(&11).unwrap();
    state.retained_text_layout.insert(11, cached, 1);
    let retained = state.retained_text_layout.get(11).unwrap();
    assert_eq!(retained.paragraphs[0].height(), height);
    assert!(
        text_paints_need_refresh(
            retained,
            &super::super::providers::DecodedAssets(&state.assets),
            120.0,
            30.0
        ),
        "cold text must retain shaping without retaining image paint handles"
    );
}

#[test]
fn an_expired_copy_budget_preserves_pixels_and_valid_hits() {
    let mut state = fixture(3);
    settle(&mut state);
    assert_eq!(state.snapshot_pool.variant_count(), 1);
    let before = state.sample_pixels(0, 0, 128, 128);
    let (hits, _) = snapshot_variants::snapshot_referenced_variants(&mut state, || false);
    assert_eq!(hits.len(), 1);
    state.snapshot_pool.invalidate_variant(10);
    let (misses, _) = snapshot_variants::snapshot_referenced_variants(&mut state, || false);
    assert!(misses.is_empty());
    assert!(state.deferred_bake_ids.is_empty());
    assert_eq!(state.snapshot_pool.variant_count(), 0);
    assert_eq!(state.sample_pixels(0, 0, 128, 128), before);
}

/// A component an instance shows only through a swap may stand on no part of the
/// page: its texts are laid out for the instance that shows them.
#[test]
fn the_text_of_a_component_shown_only_by_a_swap_is_drawn() {
    let swapped = |nested: bool| {
        let mut state = fixture_state(1, false);
        // The instance 12 inside the component shows 50, which has no text, and
        // the swap puts 30 there.
        for (id, parent, kind, variant) in [
            (30, ROOT_PARENT, Kind::Frame, None),
            (50, ROOT_PARENT, Kind::Frame, None),
            (12, 10, Kind::Instance, Some(50)),
        ] {
            state.pool.upsert(Shape {
                id,
                parent,
                kind,
                instance_variant: variant,
                x: if variant.is_some() { 0. } else { 10000. },
                w: 120.,
                h: 40.,
                ..Shape::default()
            });
        }
        let mut text = state.pool.get(11).unwrap().clone();
        text.id = 31;
        text.parent = 30;
        state.pool.upsert(text);
        state.pool.remove(11);
        let mut instance = state.pool.get(20).unwrap().clone();
        if nested {
            instance.instance_overrides = Some(InstanceOverrides {
                hash: 1,
                records: vec![InstanceNodeOverride {
                    source_id: 12,
                    core_mask: crate::delta::generated_layout_v2::INSTANCE_OVERRIDE_CORE_FLAG_INSTANCE_VARIANT,
                    instance_variant: Some(30),
                    ..InstanceNodeOverride::default()
                }],
            });
        } else {
            let mut slot = state.pool.get(12).unwrap().clone();
            slot.component_prop_refs = Some([None, None, Some(8)]);
            state.pool.upsert(slot);
            instance.component_props = Some(vec![(8, PropValue::Ref(30))]);
        }
        state.pool.upsert(instance);
        tiles::reindex_grid(&mut state);
        settle(&mut state);
        state
    };
    for nested in [false, true] {
        let mut state = swapped(nested);
        assert!(state.text_layout.contains_key(&31), "nested: {nested}");
        let pixels = state.sample_pixels(0, 0, 128, 128);
        assert!(
            pixels.chunks_exact(4).any(|p| p[3] != 0 && p[0] < 64),
            "no glyph is drawn, nested: {nested}"
        );
    }
}

#[test]
fn growing_override_ink_keeps_pending_work_for_the_same_visible_instances() {
    fn scene() -> RenderState {
        let mut state = fixture(2);
        let mut label = state.pool.get(11).unwrap().clone();
        label.text.as_mut().unwrap().auto_resize = crate::scene::paint_data::AutoResize::AutoBoth;
        state.pool.upsert(label);
        replace_value(&mut state, &"A long label ".repeat(12));
        state
    }

    for finish_walk in [false, true] {
        let mut state = scene();
        let clock = InstantClock::new();
        resource_text::with_test_discovery_limit(1, || {
            for _ in 0..512 {
                resource_needs::prepare_resource_needs(&mut state, &clock, f64::MAX);
                if state.resource_needs.complete
                    || (!finish_walk && state.resource_needs.text.jobs.len() == 2)
                {
                    break;
                }
            }
            assert_eq!(state.resource_needs.complete, finish_walk);
            assert_eq!(state.resource_needs.text.jobs.len(), 2);

            // Measuring the first label extends its ink into another tile.
            let grid = state.grid.membership_revision();
            resource_text::with_test_layout_limit(1, || {
                resource_needs::layout_resource_text(&mut state, &clock, f64::MAX);
            });
            assert_ne!(state.grid.membership_revision(), grid);
            assert_eq!(state.resource_needs.text.jobs.len(), 1);
            resource_needs::prepare_resource_needs(&mut state, &clock, f64::MAX);
            assert_eq!(state.resource_needs.text.jobs.len(), 1);
            assert!(state.resource_needs.text.required.contains_key(&20));
        });

        let mut fresh = scene();
        for x in [0., -512.] {
            for view in [&mut state, &mut fresh] {
                view.set_viewport(x, 0., 1., 128., 128., 1.);
                settle(view);
                assert!(all_required_ready(view));
            }
            assert_eq!(
                state.sample_pixels(0, 0, 128, 128),
                fresh.sample_pixels(0, 0, 128, 128)
            );
        }
    }
}

#[test]
fn arriving_instance_owned_text_keeps_an_unrelated_occurrence_clean() {
    fn scene() -> RenderState {
        let mut state = fixture_state(2, false);
        let mut label = state.pool.get(11).unwrap().clone();
        let label_text = label.text.as_mut().unwrap();
        label_text.auto_resize = crate::scene::paint_data::AutoResize::AutoBoth;
        let label_text = label_text.clone();
        state.pool.upsert(label);

        for (id, x, value) in [
            (
                20,
                350.,
                "This instance has a caption that grows into the next tile",
            ),
            (21, 1536., "Independent caption"),
        ] {
            let mut instance = state.pool.get(id).unwrap().clone();
            instance.x = x;
            let mut text = label_text.clone();
            text.paragraphs[0].spans[0].text = value.into();
            instance.instance_overrides = Some(InstanceOverrides {
                hash: u64::from(id),
                records: vec![InstanceNodeOverride {
                    source_id: 11,
                    section_mask: crate::delta::generated_layout_v2::SECTION_BIT_TEXT,
                    text: Some(text),
                    ..Default::default()
                }],
            });
            state.pool.upsert(instance);
        }
        tiles::reindex_grid(&mut state);
        state
    }

    let mut state = scene();
    let clock = InstantClock::new();
    state.set_viewport(0., 0., 1., 2048., 128., 1.);
    resource_needs::prepare_resource_needs(&mut state, &clock, f64::MAX);
    assert!(state.resource_needs.complete);
    assert_eq!(state.resource_needs.text.jobs.len(), 2);

    // Pay the first observation of both owners, then finish only the first job.
    resource_text::with_test_layout_limit(0, || {
        resource_needs::layout_resource_text(&mut state, &clock, f64::MAX);
    });
    state.grid.take_dirty();
    let initial = state.grid.tiles_of(20).unwrap();
    let independent = state.grid.tiles_of(21).unwrap();
    resource_text::with_test_layout_limit(1, || {
        resource_needs::layout_resource_text(&mut state, &clock, f64::MAX);
    });
    assert_eq!(state.resource_needs.text.jobs.len(), 1);
    let extended = state.grid.tiles_of(20).unwrap();
    assert!(extended.max_col > initial.max_col);
    let dirtied = state.grid.take_dirty();
    assert!(dirtied
        .iter()
        .any(|&tile| extended.contains(tile) && !initial.contains(tile)));
    assert!(dirtied.iter().all(|&tile| !independent.contains(tile)));
    for tile in dirtied {
        state.grid.mark_tile_dirty(tile);
    }

    let mut fresh = scene();
    for x in [-350., -512., -1536.] {
        for view in [&mut state, &mut fresh] {
            view.set_viewport(x, 0., 1., 128., 128., 1.);
            settle(view);
        }
        let pixels = state.sample_pixels(0, 0, 128, 128);
        assert!(pixels.chunks_exact(4).any(|pixel| pixel != &pixels[..4]));
        assert_eq!(pixels, fresh.sample_pixels(0, 0, 128, 128));
    }
}

#[test]
fn newly_indexed_grid_restarts_even_with_the_same_queued_text_roots() {
    let mut state = fixture(2);
    let clock = InstantClock::new();
    resource_needs::prepare_resource_needs(&mut state, &clock, f64::MAX);
    assert!(state.resource_needs.complete);
    assert_eq!(state.resource_needs.text.jobs.len(), 2);

    let old_grid = state.grid.membership_revision();
    state.grid = crate::tiles::grid::TileGrid::new();
    tiles::reindex_grid(&mut state);
    assert!(state.grid.membership_changes_since(old_grid).is_none());
    resource_text::with_test_discovery_limit(1, || {
        resource_needs::prepare_resource_needs(&mut state, &clock, f64::MAX);
    });
    assert!(!state.resource_needs.complete);
    assert!(state.resource_needs.text.jobs.is_empty());
    settle(&mut state);
    assert!(all_required_ready(&state));
}
