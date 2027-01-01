use super::*;
use crate::render::{FrameType, InstantClock};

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
fn budgeted_text_batches_group_visible_tiles_including_their_instance_text() {
    use crate::scene::shape::{Kind, Shape};
    use crate::scene::shapes_pool::ROOT_PARENT;
    let mut state = fresh();
    state.set_viewport(0., 0., 1., 256., 128., 1.);
    let (source, _) = super::text_nodes::testing::five_text_nodes();
    for id in 1..=24 {
        let mut node = source.get(1).unwrap().clone();
        node.id = id;
        node.x = if id % 2 == 0 { 20. } else { 850. };
        state.pool.upsert(node);
    }
    state.pool.upsert(Shape {
        id: 30,
        parent: ROOT_PARENT,
        kind: Kind::Frame,
        x: 8192.,
        w: 100.,
        h: 50.,
        ..Default::default()
    });
    let mut caption = source.get(1).unwrap().clone();
    caption.id = 31;
    caption.parent = 30;
    state.pool.upsert(caption);
    state.pool.upsert(Shape {
        id: 32,
        parent: ROOT_PARENT,
        kind: Kind::Instance,
        w: 100.,
        h: 50.,
        instance_variant: Some(30),
        ..Default::default()
    });
    tiles::reindex_grid(&mut state);
    resource_needs::prepare_resource_needs(&mut state, &InstantClock::new(), f64::MAX);
    // Stop at the progress floor so the ranked batch is still pending.
    text_nodes::layout_text_nodes(&mut state, 0., || 0.);
    let resource_needs::BaseTextPlan::Candidates(pending) = &state.resource_needs.base_text else {
        panic!("a partial batch must keep its order");
    };
    let ordered = &pending.ordered;
    let first_ring: std::collections::HashSet<_> = ordered[..13].iter().copied().collect();
    assert_eq!(first_ring, (2..=24).step_by(2).chain([31]).collect());
    assert_eq!(ordered.len(), 25);
}

#[test]
fn aligned_auto_width_text_keeps_live_hover_drag_and_zoom_after_page_reset() {
    use crate::scene::paint_data::{AutoResize, TextAlign};
    let mut state = fresh();
    state.set_background(0x00ffffff, 0, 1);
    state.set_fast_mode(false);
    let (pool, fonts) = super::text_nodes::testing::five_text_nodes();
    for align in [TextAlign::Center, TextAlign::Right] {
        let mut shape = pool.get(1).unwrap().clone();
        shape.x = 100.;
        shape.y = 100.;
        shape.rotation = 30.;
        let text = shape.text.as_mut().unwrap();
        text.auto_resize = AutoResize::AutoBoth;
        text.paragraphs[0].align = align;
        // Fail before indexing if the old sentinel-alignment bug returns, rather
        // than letting a regression test allocate billions of spatial cells.
        let cached = crate::render::text::layout_text(&fonts, text, f32::MAX, shape.h, 1, None);
        let extent =
            crate::render::text::text_paint_extent(Some(text), shape.w, shape.h, Some(&cached));
        assert!(extent.iter().all(|v| v.abs() < 1000.), "{extent:?}");

        state.pool.clear();
        state.text_layout.clear();
        state.pool.upsert(shape);
        state.set_viewport(0., 0., 1., 2400., 1600., 2.);
        tiles::reindex_grid(&mut state);
        settle(&mut state);
        let read = |s: &mut RenderState| s.sample_pixels(0, 0, 1000, 800);
        let initial = read(&mut state);
        assert!(
            initial.chunks_exact(4).any(|p| p[0] < 100),
            "text must paint"
        );

        state.chrome.hover = crate::testing::hover_box_contour(100., 100., 200., 100., 30.);
        state.chrome.selection_color = 0x0D99FFFF;
        state.render(16., &InstantClock::new());
        assert_ne!(
            read(&mut state),
            initial,
            "hover must appear in the next frame"
        );
        state.chrome.hover.clear();
        state.set_modifier_group(&[1], 20., 0.);
        state.render(16., &InstantClock::new());
        let dragged = read(&mut state);
        assert_ne!(dragged, initial, "drag must paint before pointerup");
        state.update_modifier_group(40., 0.);
        state.render(16., &InstantClock::new());
        let next_drag = read(&mut state);
        assert_ne!(next_drag, dragged, "each drag update must paint");
        state.set_viewport(0., 0., 0.8, 2400., 1600., 2.);
        state.render(16., &InstantClock::new());
        assert_ne!(
            read(&mut state),
            next_drag,
            "zoom must paint in the next frame"
        );
        state.clean_modifiers();
    }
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
fn text_reads_reuse_layouts_until_layout_inputs_change() {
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
        let mut s = fresh();
        let (pool, _) = super::text_nodes::testing::five_text_nodes();
        let mut original = pool.get(1).unwrap().clone();
        original.w = 800.;
        original.text.as_mut().unwrap().paragraphs[0].spans[0].text = "word ".repeat(200);
        for id in 1..=5 {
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
                for id in 1..=5 {
                    s.set_modifier(id, 20., 30.);
                }
            }
            "unchanged" => {}
            _ => {
                for id in 1..=5 {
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
        let mut computed = 0;
        for id in 1..=5 {
            computed += usize::from(s.prepare_text_read(id));
        }
        let unchanged = before == s.text_layout_snapshot(1);
        let expect_rebuild = matches!(case, "text-upsert" | "width-upsert");
        assert_eq!(computed, if expect_rebuild { 5 } else { 0 }, "case: {case}");
        if !expect_rebuild {
            assert!(unchanged, "case: {case}");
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
        assert!(
            !state.prepare_text_read(1),
            "identical input reuses the paragraph"
        );
        assert_eq!(state.text_layout[&1].version, stamp);
        let snapshot = state.text_layout_snapshot(1);
        assert_eq!(
            u64::from_le_bytes(snapshot[1..9].try_into().unwrap()),
            revision
        );
        assert_eq!(
            &snapshot[9..],
            &initial[9..],
            "all glyph geometry stays identical"
        );
    }
}

#[test]
fn replacing_a_secondary_fallback_face_invalidates_other_authored_families() {
    let mut state = fresh();
    let (pool, _) = super::text_nodes::testing::five_text_nodes();
    for id in 1..=5 {
        state.pool.upsert(pool.get(id).unwrap().clone());
    }
    state.register_font(
        99,
        99,
        include_bytes!("../../text/text_fonts/Inter-Regular.ttf"),
        400,
        0,
        1,
    );
    state.register_font(
        99,
        100,
        include_bytes!("../../text/text_fonts/Inter-Regular.ttf"),
        400,
        0,
        0,
    );
    for id in 1..=5 {
        assert!(state.prepare_text_read(id));
    }
    assert_eq!(state.text_layout.len(), 5);
    state.register_font(
        99,
        100,
        include_bytes!("../../../../../testing/e2e/fixtures/fonts/lobster-latin-400-normal.ttf"),
        400,
        0,
        0,
    );
    assert!(
        state.text_layout.is_empty(),
        "a fallback face change affects every authored family"
    );
    for id in 1..=5 {
        assert!(
            state.prepare_text_read(id),
            "the old fallback paragraph must be rebuilt"
        );
    }
}
