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
