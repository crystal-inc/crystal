use super::*;
use crate::render::{FrameType, InstantClock};
use std::time::Instant;

fn fresh() -> RenderState {
    let (ctx, screen) = crate::platform::metal::offscreen_pair(2400, 1600)
        .expect("Metal required; a skip is not a result");
    let mut s = RenderState::new(
        ctx,
        screen,
        Viewport {
            scale: 1.,
            dpr: 2.,
            surface_w: 2400.,
            surface_h: 1600.,
            ..Default::default()
        },
    );
    crate::testing::configure_test_background(&mut s);
    s
}
fn settle(s: &mut RenderState) {
    let clock = InstantClock::new();
    let mut quiet = 0;
    for _ in 0..300 {
        quiet = if s.render(1000., &clock) == FrameType::Full {
            quiet + 1
        } else {
            0
        };
        if quiet == 6 {
            return;
        }
    }
    panic!("did not settle");
}

#[test]
fn targeted_read_mutation_equivalence() {
    fn populate() -> RenderState {
        let mut s = fresh();
        let (pool, _) = super::text_nodes::testing::five_text_nodes();
        for id in 1..=5 {
            let mut shape = pool.get(id).unwrap().clone();
            shape.y = (id - 1) as f32 * 130.;
            s.pool.upsert(shape);
        }
        tiles::reindex_grid(&mut s);
        s
    }
    let mut targeted = populate();
    let mut reference = populate();
    for step in 0..8 {
        for s in [&mut targeted, &mut reference] {
            match step {
                1 => {
                    let mut shape = s.pool.get(1).unwrap().clone();
                    shape.text.as_mut().unwrap().paragraphs[0].spans[0].text =
                        "Different words with wrapping and punctuation!".into();
                    s.pool.upsert(shape);
                    tiles::update_subtree_tiles(s, 1);
                }
                2 => {
                    let mut shape = s.pool.get(1).unwrap().clone();
                    shape.w = 47.;
                    s.pool.upsert(shape);
                    tiles::update_subtree_tiles(s, 1);
                }
                3 => {
                    s.set_modifier_box(1, 0., 0., 95., 100., 0., 0., false);
                }
                4 => {
                    s.clean_modifiers();
                }
                5 => {
                    s.register_font(
                        99,
                        1,
                        include_bytes!("../../text/text_fonts/Inter-Regular.ttf"),
                        400,
                        0,
                        1,
                    );
                }
                6 => {
                    s.pool.remove(1);
                    tiles::reindex_grid(s);
                }
                7 => {
                    let (pool, _) = super::text_nodes::testing::five_text_nodes();
                    s.pool.upsert(pool.get(1).unwrap().clone());
                    tiles::reindex_grid(s);
                }
                _ => {}
            }
        }
        let before = targeted.text_layout.len();
        targeted.prepare_text_read(1);
        assert!(
            !targeted.prepare_text_read(1),
            "repeated read cannot recompute a current paragraph"
        );
        settle(&mut reference);
        assert_eq!(
            targeted.text_layout_snapshot(1),
            reference.text_layout_snapshot(1),
            "snapshot step {step}"
        );
        for pos in [0, 1, 3, 8, 20] {
            assert_eq!(
                targeted.caret_rect_for(1, pos),
                reference.caret_rect_for(1, pos),
                "caret step {step}"
            );
        }
        assert_eq!(
            targeted.selection_rects_for(1, 0, 8),
            reference.selection_rects_for(1, 0, 8)
        );
        for (x, y) in [(0., 0.), (20., 5.), (40., 30.)] {
            assert_eq!(
                targeted.pm_pos_at_point(1, x, y),
                reference.pm_pos_at_point(1, x, y)
            );
        }
        if step == 0 {
            assert_eq!(
                targeted.text_layout.len() - before,
                1,
                "one cold request must not prepare other scene text"
            );
        }
        settle(&mut targeted);
        assert_eq!(
            targeted.read_screen_rgba_for_test(),
            reference.read_screen_rgba_for_test(),
            "final pixels step {step}"
        );
    }
    // Offscreen cache miss: layout dependency exists even when no screen tile needs it.
    let mut s = populate();
    let mut text = s.pool.get(1).unwrap().clone();
    text.x = 100000.;
    s.pool.upsert(text);
    tiles::reindex_grid(&mut s);
    assert!(s.prepare_text_read(1));
    let offscreen = s.text_layout_snapshot(1);
    assert!(!offscreen.is_empty());
    s.set_viewport(-100000., 0., 1., 2400., 1600., 2.);
    settle(&mut s);
    assert_eq!(offscreen, s.text_layout_snapshot(1));
}

#[test]
#[ignore = "manual mixed-10k timing benchmark; requires Metal"]
fn host_readback_convergence_cost() {
    use crate::native_api::{
        BuiltTarget, FramePresentOutcome, FrameTarget, HostConfig, RenderDrivePolicy, RenderHost,
    };
    use std::sync::{
        atomic::{AtomicUsize, Ordering},
        Arc,
    };
    struct CountFrames(Arc<AtomicUsize>);
    impl FrameTarget for CountFrames {
        fn begin_frame(
            &mut self,
            _: &mut skia_safe::gpu::DirectContext,
            _: &mut RenderState,
        ) -> bool {
            self.0.fetch_add(1, Ordering::SeqCst);
            true
        }
        fn end_frame(&mut self, ctx: &mut skia_safe::gpu::DirectContext) -> FramePresentOutcome {
            ctx.flush_and_submit();
            FramePresentOutcome::Presented
        }
    }
    let fixture = std::fs::read(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/tests/fixtures/scenes/mixed-10k.delta.bin"
    ))
    .unwrap();
    let (hot_id, cold_id, cold_expected) = {
        let mut reference = fresh();
        reference.apply_deltas(&fixture);
        reference.set_viewport(0., 0., 0.25, 2400., 1600., 2.);
        settle(&mut reference);
        let hot: std::collections::HashSet<u32> = reference.text_layout.keys().copied().collect();
        let hot_id = *hot.iter().min().expect("initial view has text");
        reference.set_viewport(0., 0., 0.057, 2400., 1600., 2.);
        settle(&mut reference);
        let cold_id = *reference
            .text_layout
            .keys()
            .filter(|id| !hot.contains(id))
            .min()
            .expect("zoom exposes new text");
        (hot_id, cold_id, reference.text_layout_snapshot(cold_id))
    };
    for round in 0..3 {
        for budget in [0., 16.] {
            for mode in ["metrics", "absent-text", "cached-text", "cold-text"] {
                let count = Arc::new(AtomicUsize::new(0));
                let frames = Arc::clone(&count);
                let host = RenderHost::spawn(
                    move || {
                        let (ctx, screen) = crate::platform::metal::offscreen_pair(2400, 1600)?;
                        Some(BuiltTarget {
                            ctx,
                            screen,
                            target: Box::new(CountFrames(frames)),
                            resize: Box::new(crate::platform::metal::offscreen_surface),
                        })
                    },
                    HostConfig {
                        viewport: Viewport {
                            scale: 0.25,
                            dpr: 2.,
                            surface_w: 2400.,
                            surface_h: 1600.,
                            ..Default::default()
                        },
                        budget: None,
                        frame_budget_ms: budget,
                        render_drive: RenderDrivePolicy::Autonomous,
                    },
                )
                .expect("real Metal required");
                host.set_background(0xf6f7f8, 0xe0e0e0, 1).unwrap();
                host.apply_deltas(fixture.clone()).unwrap();
                host.sample_pixels(100, 100, 1, 1).unwrap();
                let warm = host.text_layout_snapshot(hot_id).unwrap();
                assert!(!warm.is_empty(), "known text already laid out before zoom");
                // Cold id is outside the initially prepared viewport and never read before timing.
                host.set_viewport(0., 0., 0.057, 2400., 1600., 2.).unwrap();
                let before = count.load(Ordering::SeqCst);
                let start = Instant::now();
                let response = if mode == "metrics" {
                    host.read_frame_metrics().unwrap()
                } else {
                    host.text_layout_snapshot(if mode == "cached-text" {
                        hot_id
                    } else if mode == "cold-text" {
                        cold_id
                    } else {
                        u32::MAX - 1
                    })
                    .unwrap()
                };
                if mode == "cold-text" {
                    assert_eq!(
                        response, cold_expected,
                        "cold response must match full-render reference bytes"
                    );
                }
                if mode == "cached-text" {
                    assert_eq!(
                        response, warm,
                        "camera-only change must not change the prepared paragraph"
                    );
                }
                eprintln!("HOST_READBACK round={round} budget={budget} mode={mode} us={} frames={} response_bytes={}",start.elapsed().as_micros(),count.load(Ordering::SeqCst)-before,response.len());
                host.shutdown();
            }
        }
    }
}

#[test]
#[ignore = "manual text input timing benchmark; requires Metal"]
fn text_input_invalidation_matrix() {
    for case in [
        "unchanged",
        "camera",
        "translation-modifier",
        "identical-upsert",
        "position-upsert",
        "rotation-upsert",
        "opacity-upsert",
        "text-upsert",
        "width-upsert",
    ] {
        for round in 0..3 {
            let mut s = fresh();
            let (pool, _) = super::text_nodes::testing::five_text_nodes();
            let mut original = pool.get(1).unwrap().clone();
            original.w = 800.;
            original.text.as_mut().unwrap().paragraphs[0].spans[0].text = "word ".repeat(200);
            for id in 1..=100 {
                let mut node = original.clone();
                node.id = id;
                s.pool.upsert(node);
                assert!(s.prepare_text_read(id));
            }
            let before = s.text_layout_snapshot(1);
            match case {
                "camera" => {
                    s.set_viewport(20., 30., 0.05, 2400., 1600., 2.);
                }
                "translation-modifier" => {
                    for id in 1..=100 {
                        s.set_modifier(id, 20., 30.);
                    }
                }
                "unchanged" => {}
                _ => {
                    for id in 1..=100 {
                        let mut node = s.pool.get(id).unwrap().clone();
                        match case {
                            "position-upsert" => {
                                node.x += 20.;
                                node.y += 30.;
                            }
                            "rotation-upsert" => node.rotation = 0.3,
                            "opacity-upsert" => node.opacity = 0.5,
                            "text-upsert" => node.text.as_mut().unwrap().paragraphs[0].spans[0]
                                .text
                                .push('x'),
                            "width-upsert" => node.w = 120.,
                            _ => {}
                        };
                        s.pool.upsert(node);
                    }
                }
            }
            let start = Instant::now();
            let mut computed = 0;
            for id in 1..=100 {
                computed += usize::from(s.prepare_text_read(id));
            }
            let cost = start.elapsed().as_micros();
            let unchanged = before == s.text_layout_snapshot(1);
            let expect_rebuild = matches!(case, "text-upsert" | "width-upsert");
            assert_eq!(computed, if expect_rebuild { 100 } else { 0 });
            if !matches!(case, "text-upsert" | "width-upsert") {
                assert!(unchanged);
            }
            eprintln!("TEXT_DEPENDENCY case={case} round={round} layouts={computed} us={cost} same_snapshot={unchanged}");
        }
    }
}

#[test]
fn wire_revision_advances_without_rebuilding_an_unchanged_paragraph() {
    use crate::testing::export_fixture::{scene, Flavor};
    let mut state = fresh();
    let mut delta = scene(Flavor::Amber);
    assert_eq!(state.apply_deltas(&delta), 0);
    assert!(state.prepare_text_read(1));
    let stamp = state.text_layout[&1].version;
    let initial = state.text_layout_snapshot(1);
    assert_eq!(u64::from_le_bytes(initial[1..9].try_into().unwrap()), 1);
    delta[10..12].copy_from_slice(&0u16.to_le_bytes()); // replay as incremental
    for revision in [2, 3] {
        assert_eq!(state.apply_deltas(&delta), 0);
        assert!(!state.prepare_text_read(1), "identical input reuses the paragraph");
        assert_eq!(state.text_layout[&1].version, stamp);
        let snapshot = state.text_layout_snapshot(1);
        assert_eq!(u64::from_le_bytes(snapshot[1..9].try_into().unwrap()), revision);
        assert_eq!(&snapshot[9..], &initial[9..], "all glyph geometry stays identical");
    }
}

#[test]
fn replacing_a_secondary_fallback_face_invalidates_other_authored_families() {
    let mut state = fresh();
    let (pool, _) = super::text_nodes::testing::five_text_nodes();
    for id in 1..=5 {
        state.pool.upsert(pool.get(id).unwrap().clone());
    }
    state.register_font(99, 99, include_bytes!("../../text/text_fonts/Inter-Regular.ttf"), 400, 0, 1);
    state.register_font(99, 100, include_bytes!("../../text/text_fonts/Inter-Regular.ttf"), 400, 0, 0);
    for id in 1..=5 {
        assert!(state.prepare_text_read(id));
    }
    assert_eq!(state.text_layout.len(), 5);
    state.register_font(
        99, 100,
        include_bytes!("../../../../../e2e/fixtures/fonts/lobster-latin-400-normal.ttf"),
        400, 0, 0,
    );
    assert!(state.text_layout.is_empty(), "a fallback face change affects every authored family");
    for id in 1..=5 {
        assert!(state.prepare_text_read(id), "the old fallback paragraph must be rebuilt");
    }
}
