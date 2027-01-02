//! Exercise paragraph lifetime at the wire mutation boundary, including readbacks
//! between apply and the next rendered frame.
use super::*;
use crate::delta::generated_layout_v2::{DELTA_MAGIC_LE, DELTA_V2_VERSION, OP_POSITION, OP_REMOVE};

fn fresh() -> RenderState {
    let (ctx, surface) = crate::platform::metal::offscreen_pair(256, 128)
        .expect("Metal required; skipping is not a result");
    let mut state = RenderState::new(
        ctx,
        surface,
        Viewport {
            scale: 1.,
            dpr: 1.,
            surface_w: 256.,
            surface_h: 128.,
            ..Default::default()
        },
    );
    crate::testing::configure_test_background(&mut state);
    let (pool, _) = text_nodes::testing::five_text_nodes();
    state.pool.upsert(pool.get(1).unwrap().clone());
    tiles::reindex_grid(&mut state);
    assert!(state.prepare_text_read(1));
    state
}

fn packet(op: u8, body: &[u8], bulk: bool) -> Vec<u8> {
    let mut bytes = Vec::new();
    bytes.extend_from_slice(&DELTA_MAGIC_LE.to_le_bytes());
    bytes.extend_from_slice(&DELTA_V2_VERSION.to_le_bytes());
    bytes.extend_from_slice(&(if body.is_empty() { 0u32 } else { 1u32 }).to_le_bytes());
    bytes.extend_from_slice(&u16::from(bulk).to_le_bytes());
    if !body.is_empty() {
        bytes.extend_from_slice(&[op, 0, 0, 0]);
        bytes.extend_from_slice(&(body.len() as u32).to_le_bytes());
        bytes.extend_from_slice(body);
    }
    bytes
}

fn position(state: &mut RenderState) {
    let shape = state.pool.get(1).unwrap();
    let mut body = 1u32.to_le_bytes().to_vec();
    body.extend_from_slice(&(shape.x + 13.375).to_le_bytes());
    body.extend_from_slice(&(shape.y + 17.625).to_le_bytes());
    assert_eq!(state.apply_deltas(&packet(OP_POSITION, &body, false)), 0);
}

fn populate_cold(state: &mut RenderState, stale: bool) {
    let mut cached = state.text_layout.remove(&1).unwrap();
    if stale {
        cached.version = cached.version.wrapping_add(1);
    }
    state.retained_text_layout.insert(1, cached, 1024);
}

#[test]
fn settled_simple_text_skips_scans_until_the_plan_or_layouts_change() {
    fn scan(state: &mut RenderState) -> u32 {
        crate::metrics::set_text_scanned(0);
        resource_needs::prepare_resource_needs(
            state,
            &crate::render::InstantClock::new(),
            f64::MAX,
        );
        text_nodes::layout_text_nodes(state, f64::MAX, || 0.);
        crate::metrics::frame_metrics().text_nodes_scanned
    }

    let mut state = fresh();
    let mut other = state.pool.get(1).unwrap().clone();
    other.id = 2;
    other.x = 100_000.;
    state.pool.upsert(other);
    tiles::reindex_grid(&mut state);
    assert_eq!(scan(&mut state), 1);
    assert_eq!(scan(&mut state), 0);
    assert!(state.valid_cached_text(1).is_some());

    // Cross a tile boundary and zoom without changing the visible text.
    assert!(state.set_viewport(16., 0., 2., 256., 128., 1.));
    assert_eq!(scan(&mut state), 0);

    // A new viewport can see a different paragraph without changing
    // the total count or the scene revision.
    state.set_viewport(-100_000., 0., 1., 256., 128., 1.);
    assert_eq!(scan(&mut state), 1);
    assert!(state.text_layout.contains_key(&2));
    assert!(!state.text_layout.contains_key(&1));
    state.set_viewport(0., 0., 1., 256., 128., 1.);
    assert_eq!(scan(&mut state), 1);
    assert!(state.text_layout.contains_key(&1));
    assert_eq!(scan(&mut state), 0);

    // A font eviction followed by an offscreen read restores the count, but
    // the paragraph the view needs is no longer present.
    state.register_font(
        99,
        1,
        include_bytes!("../../text/text_fonts/Inter-Regular.ttf"),
        400,
        0,
        1,
    );
    assert!(!state.text_layout.contains_key(&1));
    assert!(state.prepare_text_read(2));
    assert_eq!(state.text_layout.len(), 1);
    assert_eq!(scan(&mut state), 1);
    assert!(state.valid_cached_text(1).is_some());
    assert_eq!(scan(&mut state), 0);

    assert!(state.set_modifier_box(1, 0., 0., 47., 17., 0., 0., false));
    assert_eq!(scan(&mut state), 1);
    assert!(state.valid_cached_text(1).is_some());
    assert_eq!(scan(&mut state), 0);
}

#[test]
fn a_drag_leaves_settled_text_alone_and_a_resize_lays_it_out() {
    let mut state = fresh();
    let mut still = state.pool.get(1).unwrap().clone();
    still.id = 2;
    still.y += 40.;
    state.pool.upsert(still);
    tiles::reindex_grid(&mut state);
    let clock = crate::render::InstantClock::new();
    for _ in 0..4 {
        state.render(1000., &clock);
    }
    let scanned = || crate::metrics::frame_metrics().text_nodes_scanned;
    assert_eq!(scanned(), 0);

    assert!(state.set_modifier_group(&[1], 1., 1.));
    state.render(1000., &clock);
    for step in 2..6 {
        assert!(state.update_modifier_group(step as f32, step as f32));
        state.render(1000., &clock);
        assert_eq!(scanned(), 0, "step {step}");
    }

    assert!(state.set_modifier_box(1, 0., 0., 47., 17., 0., 0., false));
    state.render(1000., &clock);
    assert!(scanned() > 0);
    assert!(state.valid_cached_text(1).is_some());
}

#[test]
fn replacing_a_solid_text_fill_with_a_pending_image_resumes_paint_checks() {
    use crate::scene::paint_data::{ImageRef, Paint};

    let has_red_ink = |state: &mut RenderState| {
        let pixels = state.sample_pixels(0, 0, 256, 128);
        assert_eq!(pixels.len(), 256 * 128 * 4);
        pixels
            .chunks_exact(4)
            .any(|p| p[0] > 200 && p[1] < 40 && p[2] < 40 && p[3] > 200)
    };
    let mut state = fresh();
    let clock = crate::render::InstantClock::new();
    state.render(1000., &clock);
    state.render(1000., &clock);
    assert_eq!(crate::metrics::frame_metrics().text_nodes_scanned, 0);

    let mut label = state.pool.get(1).unwrap().clone();
    label.text.as_mut().unwrap().paragraphs[0].spans[0].fills[0].paint = Paint::Image {
        image: ImageRef {
            asset_id: 707,
            ..Default::default()
        },
    };
    state.pool.upsert(label);
    tiles::reindex_grid(&mut state);
    state.render(1000., &clock);
    assert!(!has_red_ink(&mut state));

    state.register_asset_rgba(707, vec![255, 0, 0, 255], 1, 1);
    state.render(1000., &clock);
    assert!(has_red_ink(&mut state));
}

#[test]
fn an_instance_source_with_a_nan_constraint_still_needs_layout() {
    use crate::scene::shape::{Kind, Shape};

    for (w, h) in [(200., f32::NAN), (f32::NAN, 100.)] {
        let mut state = fresh();
        let mut label = state.pool.get(1).unwrap().clone();
        let variant = Shape {
            id: 10,
            parent: label.parent,
            kind: Kind::Frame,
            x: 100_000.,
            w: 200.,
            h: 100.,
            visible: true,
            opacity: 1.,
            ..Shape::default()
        };
        label.parent = variant.id;
        label.w = w;
        label.h = h;
        state.pool.upsert(variant.clone());
        state.pool.upsert(label);
        state.pool.upsert(Shape {
            id: 20,
            kind: Kind::Instance,
            x: 0.,
            instance_variant: Some(variant.id),
            ..variant
        });
        tiles::reindex_grid(&mut state);
        for _ in 0..2 {
            resource_needs::prepare_resource_needs(
                &mut state,
                &crate::render::InstantClock::new(),
                f64::MAX,
            );
            let before = crate::metrics::frame_metrics().text_nodes_laid_out;
            text_nodes::layout_text_nodes(&mut state, f64::MAX, || 0.);
            assert_eq!(
                crate::metrics::frame_metrics().text_nodes_laid_out,
                before + 1
            );
            assert!(state.valid_cached_text(1).is_none());
        }
    }
}

#[test]
fn position_preserves_layout_with_fresh_readback_revision() {
    for cold in [false, true] {
        let mut state = fresh();
        let before = state.text_layout_snapshot(1);
        let caret = state.caret_rect_for(1, 2);
        let selection = state.selection_rects_for(1, 0, 5);
        let point = state.pm_pos_at_point(1, 20., 20.);
        if cold {
            populate_cold(&mut state, false);
        }
        position(&mut state);
        assert!(
            !state.prepare_text_read(1),
            "position must not reshape text"
        );
        assert_eq!(state.text_layout.contains_key(&1), !cold);
        assert_eq!(state.retained_text_layout.get(1).is_some(), cold);
        let after = state.text_layout_snapshot(1);
        assert_ne!(&after[1..9], &before[1..9], "source revision must advance");
        assert_eq!(
            u64::from_le_bytes(after[1..9].try_into().unwrap()),
            state.pool.text_readback_revision(1)
        );
        assert_eq!(after[0], before[0]);
        assert_eq!(
            &after[9..],
            &before[9..],
            "local geometry must stay the same"
        );
        assert_eq!(state.caret_rect_for(1, 2), caret);
        assert_eq!(state.selection_rects_for(1, 0, 5), selection);
        assert_eq!(state.pm_pos_at_point(1, 20., 20.), point);
    }
}

#[cfg(target_os = "macos")]
#[test]
fn panning_text_out_and_back_preserves_completed_scene_pixels_until_an_edit() {
    let mut state = fresh();
    let device = objc2_metal::MTLCreateSystemDefaultDevice().expect("Metal device");
    let clock = crate::render::test_fixtures::FakeClock::new(0.1);
    for _ in 0..32 {
        state.render(16., &clock);
    }
    state.prepare_idle_zoom_overview(&device);
    let original = state.zoom_overview().expect("complete view with text");

    for (x, visible) in [(-100_000., false), (0., true)] {
        state.set_viewport(x, 0., 1., 256., 128., 1.);
        for _ in 0..32 {
            state.render(16., &clock);
        }
        assert_eq!(state.text_layout.contains_key(&1), visible);
        assert_eq!(state.retained_text_layout.get(1).is_some(), !visible);
        assert!(
            state
                .zoom_overview()
                .is_some_and(|view| std::sync::Arc::ptr_eq(&view, &original)),
            "moving the camera to {x} must preserve already rendered text"
        );
    }

    position(&mut state);
    assert!(
        state.zoom_overview().is_none(),
        "moving the text changes its pixels"
    );

    for _ in 0..32 {
        state.render(16., &clock);
    }
    state.prepare_idle_zoom_overview(&device);
    assert!(
        state.zoom_overview().is_some(),
        "the edited view can be captured again"
    );
    assert_eq!(
        state.apply_deltas(&packet(OP_REMOVE, &1u32.to_le_bytes(), false)),
        0
    );
    assert!(
        state.zoom_overview().is_none(),
        "deleted text must disappear from the preview"
    );
}

#[test]
fn hot_and_cold_validity_are_independent() {
    for stale_hot in [false, true] {
        let mut state = fresh();
        let hot = state.text_layout.remove(&1).unwrap();
        assert!(state.prepare_text_read(1));
        populate_cold(&mut state, !stale_hot);
        state.text_layout.insert(1, hot);
        if stale_hot {
            state.text_layout.get_mut(&1).unwrap().version += 1;
        }
        position(&mut state);
        assert_eq!(state.text_layout.contains_key(&1), !stale_hot);
        assert_eq!(state.retained_text_layout.get(1).is_some(), stale_hot);
        assert!(!state.prepare_text_read(1));
    }
}

#[test]
fn layout_changes_still_rebuild_hot_and_cold_text() {
    for cold in [false, true] {
        for change in ["width", "height", "text", "stroke", "modifier", "no-text"] {
            let mut state = fresh();
            if cold {
                populate_cold(&mut state, false);
            }
            let mut shape = state.pool.get(1).unwrap().clone();
            match change {
                "width" => shape.w = 47.,
                "height" => shape.h = 17.,
                "text" => {
                    shape.text.as_mut().unwrap().paragraphs[0].spans[0].text =
                        "Different wrapping words".into()
                }
                "stroke" => shape.strokes.push(crate::scene::paint_data::Stroke {
                    width: 2.,
                    visible: true,
                    blend_mode: crate::scene::paint_data::BlendMode::Normal,
                    position: crate::scene::paint_data::StrokePosition::Center,
                    cap: crate::scene::paint_data::StrokeCap::Butt,
                    opacity: 1.,
                    dash: Vec::new(),
                    dash_phase: 0.,
                    paint: crate::scene::paint_data::Paint::Solid { rgba: 0x000000ff },
                    border_contour: None,
                }),
                "modifier" => {
                    state.set_modifier_box(1, 0., 0., 47., 17., 0., 0., false);
                }
                "no-text" => shape.text = None,
                _ => unreachable!(),
            }
            state.pool.upsert(shape);
            position(&mut state);
            assert!(!state.text_layout.contains_key(&1), "hot {change}");
            assert!(state.retained_text_layout.get(1).is_none(), "cold {change}");
            assert_eq!(
                state.prepare_text_read(1),
                change != "no-text",
                "rebuild {change}"
            );
        }
    }
}

#[test]
fn removal_bulk_and_rejected_delta_release_paragraphs() {
    for cold in [false, true] {
        for operation in ["remove", "bulk", "reject"] {
            let mut state = fresh();
            if cold {
                populate_cold(&mut state, false);
            }
            match operation {
                "remove" => assert_eq!(
                    state.apply_deltas(&packet(OP_REMOVE, &1u32.to_le_bytes(), false)),
                    0
                ),
                "bulk" => assert_eq!(state.apply_deltas(&packet(OP_POSITION, &[], true)), 0),
                "reject" => assert_ne!(
                    state.apply_deltas(&packet(255, &1u32.to_le_bytes(), false)),
                    0
                ),
                _ => unreachable!(),
            }
            assert!(!state.text_layout.contains_key(&1), "{operation}");
            assert!(state.retained_text_layout.get(1).is_none(), "{operation}");
            if operation == "remove" {
                let (pool, _) = text_nodes::testing::five_text_nodes();
                state.pool.upsert(pool.get(1).unwrap().clone());
                assert!(
                    state.prepare_text_read(1),
                    "reused id needs a new paragraph"
                );
            }
        }
    }
}

#[test]
fn fallback_font_registration_still_invalidates_both_owners() {
    for cold in [false, true] {
        let mut state = fresh();
        if cold {
            populate_cold(&mut state, false);
        }
        state.register_font(
            99,
            1,
            include_bytes!("../../text/text_fonts/Inter-Regular.ttf"),
            400,
            0,
            1,
        );
        assert!(!state.text_layout.contains_key(&1));
        assert!(state.retained_text_layout.get(1).is_none());
        assert!(state.prepare_text_read(1));
    }
}

#[test]
fn font_arrival_evicts_the_tile_touched_by_a_rotated_text_shadow() {
    use crate::scene::paint_data::{BlendMode, Effect, EffectKind};

    let mut state = fresh();
    let mut text = state.pool.get(1).unwrap().clone();
    text.x = 554.;
    text.y = 100.;
    text.w = 100.;
    text.h = 100.;
    text.rotation = 45.;
    // The shadow moves left by sqrt(2) * 20 after rotation. Its footprint
    // reaches tile 0, while the text's rotated box begins on tile 1.
    text.effects.push(Effect {
        kind: EffectKind::DropShadow,
        visible: true,
        blend_mode: BlendMode::Normal,
        rgba: 0x000000FF,
        offset: (-20., 20.),
        radius: 0.,
        spread: 0.,
        program: None,
    });
    state.pool.upsert(text);
    assert!(state.prepare_text_read(1));
    state.bake_factors.insert((0, 0), 1.);
    state.bake_factors.insert((-1, 0), 1.);
    state.register_font(
        99,
        1,
        include_bytes!("../../text/text_fonts/Inter-Regular.ttf"),
        400,
        0,
        1,
    );
    assert!(
        !state.bake_factors.contains_key(&(0, 0)),
        "old shadow tile survived the font change"
    );
    assert!(
        state.bake_factors.contains_key(&(-1, 0)),
        "unrelated tile was evicted"
    );
}

#[test]
fn translated_text_pixels_match_forced_fresh_layout() {
    fn settle(state: &mut RenderState) {
        let clock = crate::render::InstantClock::new();
        let mut quiet = 0;
        for _ in 0..300 {
            quiet = if state.render(1000., &clock) == crate::render::FrameType::Full {
                quiet + 1
            } else {
                0
            };
            if quiet == 6 {
                return;
            }
        }
        panic!("text rendering did not settle");
    }
    let mut retained = fresh();
    let mut reference = fresh();
    settle(&mut retained);
    settle(&mut reference);
    position(&mut retained);
    position(&mut reference);
    reference.text_layout.remove(&1);
    reference.retained_text_layout.take(1);
    assert!(reference.prepare_text_read(1));
    assert!(!retained.prepare_text_read(1));
    settle(&mut retained);
    settle(&mut reference);
    retained
        .ctx
        .flush_submit_and_sync_cpu()
        .expect("Skia flush");
    reference
        .ctx
        .flush_submit_and_sync_cpu()
        .expect("Skia flush");
    let actual = retained.read_screen_rgba_for_test();
    assert!(
        actual.chunks_exact(4).any(|pixel| pixel != &actual[..4]),
        "oracle must contain visible text"
    );
    assert_eq!(actual, reference.read_screen_rgba_for_test());
}
