use super::*;
use crate::delta::generated_layout_v2 as wire;
use crate::render::background::paint_background;
use crate::render::images::EmptyImageProvider;
use crate::render::instances::EmptyInstanceProvider;
use crate::render::paint::{paint_viewport_oracle, ViewportPaintPlan};
use crate::render::programs::NoPrograms;
use crate::render::InstantClock;
use crate::scene::paint_data::{BlendMode, Fill};
use skia_safe::{AlphaType, ColorType, ImageInfo};

const SIZE: (i32, i32) = (160, 112);

fn shape(id: u32, x: f32, y: f32, w: f32, h: f32, rgba: u32) -> Shape {
    Shape {
        id,
        x,
        y,
        w,
        h,
        fills: vec![Fill {
            visible: true,
            blend_mode: BlendMode::Normal,
            opacity: 1.,
            paint: Paint::Solid { rgba },
        }],
        ..Shape::default()
    }
}

fn fixture(dpr: f32) -> RenderState {
    let mut metal = crate::platform::metal::make_context().expect("a Metal device is required");
    let screen =
        crate::platform::metal::layer_screen_surface(&mut metal.skia, SIZE.0, SIZE.1).unwrap();
    let mut state = RenderState::new(
        metal.skia,
        screen,
        Viewport {
            surface_w: SIZE.0 as f32,
            surface_h: SIZE.1 as f32,
            dpr,
            tx: -0.25,
            ty: 0.375,
            ..Default::default()
        },
    );
    state.set_background(0x315066, 0, 1);
    state.set_fast_mode(false);
    state
        .pool
        .upsert(shape(1, 3.25, 7.75, 80.25, 6.75, 0xAA1188BF));
    state
        .pool
        .upsert(shape(2, 4.5, 5.25, 14.75, 18.5, 0xAADA4080));
    state
        .pool
        .upsert(shape(3, 34.5, 8.75, 6.25, 44., 0x4411CCB0));
    state.pool.upsert(shape(4, 90.5, 5., 5., 45.5, 0x4499AACC));
    super::super::tiles::reindex_grid(&mut state);
    state.set_modifier_group(&[2], 0., 0.);
    state
}

fn render(state: &mut RenderState) {
    state.render(1000., &InstantClock::new());
}

/// Fresh native BGRA target, all authored nodes, unretained ordered walk,
/// isolated over the same background. Never reads candidate pixels or its plan.
fn full_redraw(state: &mut RenderState) -> Vec<u8> {
    let vp = state.viewport;
    let size = (vp.surface_w as i32, vp.surface_h as i32);
    let mut surface =
        crate::platform::metal::layer_screen_surface(&mut state.ctx, size.0, size.1).unwrap();
    let canvas = surface.canvas();
    paint_background(canvas, state.background.get().unwrap(), &vp);
    let all = state.pool.ids().collect();
    let margin =
        super::super::compose::tile_bleed_bucket(&state.pool, &all, vp.factor(), &state.modifiers);
    let mut plan = ViewportPaintPlan::new(&all, &state.pool);
    plan.sampling_outset = margin as f32 / vp.factor();
    let mut overscan = (margin > 0).then(|| {
        alloc_render_target(&mut state.ctx, size.0 + 2 * margin, size.1 + 2 * margin).unwrap()
    });
    let scene = if let Some(scratch) = &mut overscan {
        let scene = scratch.canvas();
        scene.clear(Color::TRANSPARENT);
        scene.translate((margin as f32, margin as f32));
        scene
    } else {
        canvas.save_layer(&skia_safe::canvas::SaveLayerRec::default());
        canvas
    };
    paint_viewport_oracle(
        scene,
        &state.pool,
        &state.modifiers,
        &vp,
        &EmptyImageProvider,
        &EmptyInstanceProvider,
        &state.text_layouts(),
        &NoPrograms,
        state.lod_flags,
        state.fast_mode_active_for_test(),
        &plan,
        None,
    );
    if let Some(scratch) = &mut overscan {
        canvas.draw_image(
            scratch.image_snapshot(),
            (-margin as f32, -margin as f32),
            None,
        );
    } else {
        canvas.restore();
    }
    let info = ImageInfo::new(size, ColorType::RGBA8888, AlphaType::Unpremul, None);
    let mut bytes = vec![0; info.compute_min_byte_size()];
    assert!(surface.read_pixels(&info, &mut bytes, info.min_row_bytes(), (0, 0)));
    bytes
}

fn compare(state: &mut RenderState) {
    let actual = state.read_screen_rgba_for_test();
    let expected = full_redraw(state);
    assert_eq!(actual.len(), expected.len());
    if let Some(i) = expected.iter().zip(&actual).position(|(a, b)| a != b) {
        panic!(
            "pixel ({}, {}) differs: actual {:?}, full {:?}",
            (i / 4) % state.viewport.surface_w as usize,
            (i / 4) / state.viewport.surface_w as usize,
            &actual[i / 4 * 4..i / 4 * 4 + 4],
            &expected[i / 4 * 4..i / 4 * 4 + 4]
        );
    }
}

fn partial_count(state: &RenderState) -> usize {
    state.translation_layer.as_ref().unwrap().partial_frames
}

proptest::proptest! {
    #![proptest_config(proptest::test_runner::Config::with_cases(24))]
    #[test]
    fn every_gesture_frame_matches_a_fresh_metal_redraw(
        density in 3u8..=8,
        moves in proptest::collection::vec((-180i16..600, -140i16..440, proptest::bool::ANY), 2..15)
    ) {
        let mut state = fixture(f32::from(density) / 4.);
        render(&mut state);
        compare(&mut state);
        for (x, y, fast) in moves {
            state.update_modifier_group(f32::from(x) / 4., f32::from(y) / 4.);
            state.set_fast_mode(fast);
            render(&mut state);
            compare(&mut state);
        }
        // Deterministically hit a small dirty region after a possibly offscreen
        // final pose and any sequence of fast/full-quality transitions.
        for x in [5., 6., 7.] {
            state.update_modifier_group(x, 9.25);
            render(&mut state);
            compare(&mut state);
        }
        proptest::prop_assert!(partial_count(&state) > 0);
    }
}

// Reuse the encoder fixture's one solid rect body; vary the actual authored
// inputs, leaving all header lengths and the fill section layout intact.
fn upsert(id: u32, x: f32, rgba: u32) -> Vec<u8> {
    let (mut bytes, _) = crate::testing::tiny_scene_delta_v2();
    bytes[wire::HEADER_SIZE - 2..wire::HEADER_SIZE].copy_from_slice(&0u16.to_le_bytes());
    let core = wire::HEADER_SIZE + wire::RECORD_TAG_V2_SIZE;
    for (offset, word) in [
        (wire::OFFSET_ID, id),
        (wire::OFFSET_X, x.to_bits()),
        (wire::OFFSET_W, 12.5f32.to_bits()),
        (wire::OFFSET_H, 20.25f32.to_bits()),
    ] {
        bytes[core + offset..core + offset + 4].copy_from_slice(&word.to_le_bytes());
    }
    let end = bytes.len();
    bytes[end - 4..].copy_from_slice(&rgba.to_le_bytes());
    bytes
}

fn packet(op: u8, words: &[u32]) -> Vec<u8> {
    let mut bytes = wire::DELTA_MAGIC_BYTES.to_vec();
    bytes.extend_from_slice(&wire::DELTA_V2_VERSION.to_le_bytes());
    bytes.extend_from_slice(&1u32.to_le_bytes());
    bytes.extend_from_slice(&0u16.to_le_bytes());
    bytes.extend_from_slice(&[op, 0, 0, 0]);
    bytes.extend_from_slice(&(words.len() as u32 * 4).to_le_bytes());
    for v in words {
        bytes.extend_from_slice(&v.to_le_bytes());
    }
    bytes
}

fn position(id: u32, x: f32, y: f32) -> Vec<u8> {
    packet(wire::OP_POSITION, &[id, x.to_bits(), y.to_bits()])
}

#[test]
fn accepted_edits_between_pointer_frames_repair_old_and_new_ink() {
    let mut state = fixture(1.);
    render(&mut state);
    for i in 0..20 {
        // Insertion, then actual fill-only changes on the stationary sibling.
        let before = partial_count(&state);
        assert_eq!(
            state.apply_deltas(&upsert(7, 48.25, 0x121500AF + (i << 8))),
            0
        );
        state.update_modifier_group(i as f32 + 0.375, 2.);
        render(&mut state);
        compare(&mut state);
        assert_eq!(partial_count(&state), before + 1);
    }
    // Position twice between physical frames. Only the last pose is presented.
    let before = partial_count(&state);
    assert_eq!(state.apply_deltas(&position(7, 82.25, 64.)), 0);
    assert_eq!(state.apply_deltas(&position(7, 56.75, 40.)), 0);
    render(&mut state);
    compare(&mut state);
    assert_eq!(partial_count(&state), before + 1);
    // Remove an overlapping stationary node. Also edit the moving rect's
    // paint without any pointer movement or change to its enclosing bounds.
    for change in [
        packet(wire::OP_REMOVE, &[7]),
        upsert(2, 8., 0x22ff779f),
        upsert(2, 8., 0x22ff429f),
    ] {
        let before = partial_count(&state);
        assert_eq!(state.apply_deltas(&change), 0);
        render(&mut state);
        compare(&mut state);
        assert_eq!(partial_count(&state), before + 1);
    }
    assert_eq!(
        state.apply_deltas(&packet(wire::OP_REORDER, &[0, 4, 4, 3, 2, 1])),
        0
    );
    render(&mut state);
    compare(&mut state);
    assert_eq!(
        partial_count(&state),
        0,
        "paint order invalidates the layer"
    );
    state.update_modifier_group(1.75, 4.);
    render(&mut state);
    compare(&mut state);
    assert_eq!(partial_count(&state), 1);
    state.clean_modifiers();
    assert!(state.translation_layer.is_none());
}

proptest::proptest! {
    #![proptest_config(proptest::test_runner::Config::with_cases(24))]
    #[test]
    fn generated_edit_and_drag_sequences_match_full_metal_frames(
        steps in proptest::collection::vec((0u8..6, -24i16..220, 0u8..=255, proptest::bool::ANY), 3..24)
    ) {
        let mut state = fixture(1.25);
        render(&mut state);
        for (kind, offset, alpha, present) in steps {
            let x = f32::from(offset) * 0.75;
            let delta = match kind {
                0 => upsert(7, x, 0x7f33ee00 | u32::from(alpha)),
                1 if state.pool.get(7).is_some() => position(7, x, 43.25),
                2 => packet(wire::OP_REMOVE, &[7]),
                3 => upsert(2, x, 0xdc123300 | u32::from(alpha)),
                4 => position(1, x, 8.25),
                _ => {
                    state.update_modifier_group(x, -x / 4.);
                    if present { render(&mut state); compare(&mut state); }
                    continue
                }
            };
            proptest::prop_assert_eq!(state.apply_deltas(&delta), 0);
            if present {
                render(&mut state);
                compare(&mut state);
            }
        }
        render(&mut state);
        compare(&mut state);
    }
}

#[test]
fn blur_backdrop_and_progressive_text_render_on_the_full_path() {
    use crate::render::test_fixtures::single_text;
    use crate::scene::paint_data::{Effect, EffectKind};

    let mut state = fixture(1.);
    render(&mut state);
    for kind in [EffectKind::Blur, EffectKind::BackgroundBlur] {
        let mut glass = shape(7, 6.25, 12.75, 80., 60., 0x3366ff55);
        glass.effects.push(Effect {
            kind,
            visible: true,
            blend_mode: BlendMode::Normal,
            rgba: 0,
            offset: (0., 0.),
            radius: 8.,
            spread: 0.,
            program: None,
        });
        state.pool.upsert(glass);
        super::super::tiles::reindex_grid(&mut state);
        render(&mut state);
        assert!(state.translation_layer.is_none());
        compare(&mut state);
    }
    let mut text = shape(7, 7., 34., 134., 30., 0x3355ddff);
    text.kind = Kind::Text;
    text.text = Some(single_text(
        "Catch-up glyphs",
        1,
        "inter-400-normal",
        14.,
        0x00aaffff,
    ));
    state.pool.upsert(text);
    super::super::tiles::reindex_grid(&mut state);
    for _ in 0..3 {
        state.render(0., &InstantClock::new());
        assert!(state.translation_layer.is_none());
        compare(&mut state);
    }
    render(&mut state);
    compare(&mut state);
    assert!(state.text_layout.contains_key(&7));
    assert_eq!(state.apply_deltas(&packet(wire::OP_REMOVE, &[7])), 0);
    render(&mut state);
    compare(&mut state);
    assert_eq!(partial_count(&state), 0);
    state.update_modifier_group(2., 2.);
    render(&mut state);
    compare(&mut state);
    assert_eq!(partial_count(&state), 1);
}

#[test]
fn camera_budget_and_rejected_delta_invalidate_the_correct_surface() {
    let mut state = fixture(1.);
    render(&mut state);
    state.update_modifier_group(2., 9.);
    render(&mut state);
    assert_eq!(partial_count(&state), 1);
    state.set_viewport(0.5, 2.25, 1.375, SIZE.0 as f32, SIZE.1 as f32, 1.);
    render(&mut state);
    compare(&mut state);
    assert_eq!(partial_count(&state), 0);
    let mut fresh =
        crate::platform::metal::layer_screen_surface(&mut state.ctx, SIZE.0, SIZE.1).unwrap();
    fresh.canvas().clear(Color::MAGENTA);
    state.swap_screen(fresh);
    state.update_modifier_group(5., 9.);
    render(&mut state);
    compare(&mut state);
    assert_eq!(partial_count(&state), 1);
    // The real quota owner must release the allocated layer immediately.
    state.set_resource_budget(VramBudget::with_cap_bytes(4096));
    assert!(state.translation_layer.is_none());
    assert_eq!(state.apply_deltas(&position(3, 32., 7.)), 0);
    render(&mut state);
    compare(&mut state);
    assert!(
        state.translation_layer.is_none(),
        "allocation refusal must fall back to full paint"
    );
    state.set_resource_budget(VramBudget::desktop());
    assert_eq!(state.apply_deltas(&position(3, 31., 7.)), 0);
    render(&mut state);
    assert!(state.translation_layer.is_some());
    assert_ne!(state.apply_deltas(&packet(0xff, &[8])), 0);
    assert!(
        state.translation_layer.is_none(),
        "a failed delta may be partially applied"
    );
    assert_eq!(
        state.apply_deltas(&crate::testing::tiny_scene_delta_v2().0),
        0
    );
    assert!(
        state.translation_layer.is_none(),
        "bulk replacement changes the id namespace"
    );
}

#[test]
fn a_small_drag_submits_only_intersecting_rectangle_bodies() {
    let mut state = fixture(1.);
    for _ in 0..4 {
        render(&mut state);
    }
    state.update_modifier_group(2.25, -0.75);
    render(&mut state);
    let partial = crate::metrics::frame_metrics().paint.rect;
    let pixels = state.read_screen_rgba_for_test();
    // Same pose, quality, command plan and backing device as the candidate;
    // bypass only the persistent damage layer and repeat the complete draw.
    state.translation_layer = None;
    render(&mut state);
    let full = crate::metrics::frame_metrics().paint.rect;
    assert_eq!((partial, full), (2, 4));
    assert!(pixels == state.read_screen_rgba_for_test());
}
