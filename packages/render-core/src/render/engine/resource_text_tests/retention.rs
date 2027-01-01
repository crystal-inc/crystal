use super::*;

fn retention_fixture(single_root: bool) -> (RenderState, Vec<u32>) {
    let mut state = fixture_state(if single_root { 1 } else { 64 }, true);
    state.set_fast_mode(false);
    let mut text_sources = vec![11];
    if single_root {
        let template = state.pool.get(11).unwrap().clone();
        for id in 100..163 {
            let mut text = template.clone();
            text.id = id;
            state.pool.upsert(text);
            text_sources.push(id);
        }
    } else {
        for id in 20..84 {
            let mut shape = state.pool.get(id).unwrap().clone();
            shape.x = 0.0;
            state.pool.upsert(shape);
        }
    }
    state.pool.upsert(Shape {
        id: 9000,
        parent: ROOT_PARENT,
        kind: Kind::Rect,
        x: 20_000.0,
        w: 10.0,
        h: 10.0,
        ..Shape::default()
    });
    tiles::reindex_grid(&mut state);
    for _ in 0..32 {
        state.render(1000.0, &InstantClock::new());
    }
    assert!(state.resource_needs.complete && !state.resource_needs.text.pending());
    assert_eq!(
        state.text_override_layout.len(),
        64,
        "both shapes warm 64 distinct paragraphs"
    );
    (state, text_sources)
}

fn apply_input(state: &mut RenderState, text_sources: &[u32], mode: &str, frame: usize) {
    match mode {
        "camera" => {
            state.set_viewport(
                if frame.is_multiple_of(2) { 1.0 } else { 0.0 },
                0.0,
                1.0,
                128.0,
                128.0,
                1.0,
            );
        }
        "scene" => {
            let mut instance = state.pool.get(20).unwrap().clone();
            instance.component_props = Some(vec![(
                7,
                crate::scene::shape::PropValue::Text(format!("frame {frame}")),
            )]);
            state.pool.upsert(instance);
        }
        "modifier" => {
            for id in text_sources {
                state.set_modifier_box(
                    *id,
                    0.0,
                    0.0,
                    24.0 + frame as f32 * 0.25,
                    30.0,
                    0.0,
                    0.0,
                    false,
                );
            }
        }
        "translation" => {
            state.set_modifier(11, frame as f32 + 1.0, 0.0);
        }
        "unrelated" => {
            state.set_modifier_box(
                9000,
                20_000.0,
                0.0,
                24.0 + frame as f32,
                30.0,
                0.0,
                0.0,
                false,
            );
        }
        _ => unreachable!(),
    }
}

fn interrupted_retention_remains_bounded(single_root: bool) {
    for mode in ["scene", "modifier", "camera", "translation", "unrelated"] {
        let (mut state, sources) = retention_fixture(single_root);
        for frame in 0..16 {
            apply_input(&mut state, &sources, mode, frame);
            let layouts = text_overrides::export_override_job_touches_for_test().1;
            resource_text::with_test_discovery_limit(96, || {
                state.render(1000.0, &InstantClock::new());
            });
            assert_eq!(
                state.resource_needs.complete,
                mode == "camera",
                "only the camera preserves this already-warm root set: {mode} {frame}"
            );
            assert!(!state.resource_needs.failed);
            if single_root {
                assert_eq!(
                    state.resource_needs.text.required.len(),
                    1,
                    "the single root must remain unfinished"
                );
            }
            let (_, observed) = state.resource_needs.text.test_retention_edges();
            assert!(
                state.text_override_layout.len() <= 64,
                "obsolete generation paragraphs accumulated: {mode} {frame}"
            );
            assert!(
                observed <= 64,
                "obsolete consumer edges accumulated: {mode} {frame}"
            );
            if matches!(mode, "camera" | "translation" | "unrelated") {
                assert_eq!(
                    text_overrides::export_override_job_touches_for_test().1,
                    layouts,
                    "irrelevant inputs must reuse warmed paragraphs"
                );
                assert_eq!(state.text_override_layout.len(), 64);
                assert_eq!(observed, 64);
            }
        }
        settle(&mut state);
        let pixels = state.sample_pixels(0, 0, 128, 128);
        let (mut fresh, fresh_sources) = retention_fixture(single_root);
        apply_input(&mut fresh, &fresh_sources, mode, 15);
        settle(&mut fresh);
        assert_eq!(
            pixels,
            fresh.sample_pixels(0, 0, 128, 128),
            "interrupted owner must match fresh final inputs: {single_root} {mode}"
        );
    }
}

#[test]
fn interrupted_independent_roots_keep_bounded_text_and_reuse_irrelevant_inputs() {
    interrupted_retention_remains_bounded(false);
}

#[test]
fn interrupted_single_large_root_keeps_bounded_text_and_reuses_irrelevant_inputs() {
    interrupted_retention_remains_bounded(true);
}

#[test]
fn bulk_replacement_drops_previous_scene_text_overrides() {
    let (mut state, _) = retention_fixture(false);
    let empty_scene = crate::testing::delta::bulk_header(0);
    assert_eq!(state.apply_deltas(&empty_scene), 0);
    assert_eq!(state.text_override_layout.len(), 0);
}
