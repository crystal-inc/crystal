//! Direct presentation of a partial translation: every gesture frame, edit and
//! retained-plan reuse matches a fresh unretained Metal redraw.
use super::*;
use crate::delta::generated_layout_v2 as wire;
use crate::render::background::paint_background;
use crate::render::images::EmptyImageProvider;
use crate::render::instances::EmptyInstanceProvider;
use crate::render::paint::{paint_viewport_oracle, ViewportPaintPlan};
use crate::render::programs::NoPrograms;
use crate::render::{InstantClock, Viewport};
use crate::scene::paint_data::{BlendMode, Fill, Paint};
use crate::scene::shape::{Kind, Shape};
use skia_safe::{AlphaType, Color, ColorType, ImageInfo};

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
    super::tiles::reindex_grid(&mut state);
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
        super::compose::tile_bleed_bucket(&state.pool, &all, vp.factor(), &state.modifiers);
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
fn accepted_edits_between_pointer_frames_match_the_full_redraw() {
    let mut state = fixture(1.);
    render(&mut state);
    for i in 0..20 {
        // Insertion, then actual fill-only changes on the stationary sibling.
        assert_eq!(
            state.apply_deltas(&upsert(7, 48.25, 0x121500AF + (i << 8))),
            0
        );
        state.update_modifier_group(i as f32 + 0.375, 2.);
        render(&mut state);
        compare(&mut state);
    }
    // Position twice between physical frames. Only the last pose is presented.
    assert_eq!(state.apply_deltas(&position(7, 82.25, 64.)), 0);
    assert_eq!(state.apply_deltas(&position(7, 56.75, 40.)), 0);
    render(&mut state);
    compare(&mut state);
    // Remove an overlapping stationary node. Also edit the moving rect's
    // paint without any pointer movement or change to its enclosing bounds.
    for change in [
        packet(wire::OP_REMOVE, &[7]),
        upsert(2, 8., 0x22ff779f),
        upsert(2, 8., 0x22ff429f),
    ] {
        assert_eq!(state.apply_deltas(&change), 0);
        render(&mut state);
        compare(&mut state);
    }
    assert_eq!(
        state.apply_deltas(&packet(wire::OP_REORDER, &[0, 4, 4, 3, 2, 1])),
        0
    );
    render(&mut state);
    compare(&mut state);
    state.update_modifier_group(1.75, 4.);
    render(&mut state);
    compare(&mut state);
    state.clean_modifiers();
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
        super::tiles::reindex_grid(&mut state);
        render(&mut state);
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
    super::tiles::reindex_grid(&mut state);
    for _ in 0..3 {
        state.render(0., &InstantClock::new());
        compare(&mut state);
    }
    render(&mut state);
    compare(&mut state);
    assert!(state.text_layout.contains_key(&7));
    assert_eq!(state.apply_deltas(&packet(wire::OP_REMOVE, &[7])), 0);
    render(&mut state);
    compare(&mut state);
    state.update_modifier_group(2., 2.);
    render(&mut state);
    compare(&mut state);
}

fn child_upsert(parent: u32, id: u32, x: f32, color: u32) -> Vec<u8> {
    let mut bytes = upsert(id, x, color);
    let offset = wire::HEADER_SIZE + wire::RECORD_TAG_V2_SIZE + wire::OFFSET_PARENT;
    bytes[offset..offset + 4].copy_from_slice(&parent.to_le_bytes());
    bytes
}

type ShapeEdit = fn(&mut Shape);
type StateEdit = Box<dyn Fn(&mut RenderState)>;

/// (plan builds, bodies recorded, bodies reused) by one rendered frame.
fn counted_frame(state: &mut RenderState) -> (u32, usize, usize) {
    let (builds, counts) = compiled_frame(state);
    (builds, counts.recorded, counts.reused)
}

/// Plan builds and retained work (including program compiles) of one frame.
fn compiled_frame(state: &mut RenderState) -> (u32, crate::render::paint::RetainedCounts) {
    let before = crate::render::paint::retained_counts_for_test();
    render(state);
    let after = crate::render::paint::retained_counts_for_test();
    let counts = crate::render::paint::RetainedCounts {
        recorded: after.recorded - before.recorded,
        reused: after.reused - before.reused,
        compiles: after.compiles - before.compiles,
    };
    (crate::metrics::frame_metrics().direct_plan_builds, counts)
}

fn edited(state: &RenderState, id: u32, edit: impl FnOnce(&mut Shape)) -> Vec<Shape> {
    let mut shape = state.pool.get(id).expect("an existing node").clone();
    edit(&mut shape);
    vec![shape]
}

fn roots_reversed(state: &RenderState) -> Vec<u8> {
    let roots = state.pool.roots();
    let words: Vec<u32> = [0, roots.len() as u32]
        .into_iter()
        .chain(roots.iter().rev().copied())
        .collect();
    packet(wire::OP_REORDER, &words)
}

/// The fixture plus a body-less group with one child (its opacity reaches the
/// child's body), a stroked rect and a text node, settled and presented.
fn content_fixture() -> RenderState {
    use crate::render::test_fixtures::single_text;
    use crate::scene::paint_data::{Stroke, StrokeCap, StrokePosition};
    let mut state = fixture(1.);
    let mut group = shape(8, 100., 56., 40., 40., 0);
    group.kind = Kind::Group;
    group.fills.clear();
    state.pool.upsert(group);
    state.pool.upsert(Shape {
        parent: 8,
        ..shape(9, 4., 4., 20., 20., 0x22aa44ff)
    });
    let mut stroked = shape(10, 56.5, 64.25, 24., 20., 0x8844ccff);
    stroked.strokes = vec![Stroke {
        visible: true,
        blend_mode: BlendMode::Normal,
        position: StrokePosition::Center,
        cap: StrokeCap::Butt,
        opacity: 1.,
        width: 2.,
        dash: Vec::new(),
        dash_phase: 0.,
        paint: Paint::Solid { rgba: 0x101010ff },
        border_contour: None,
    }];
    state.pool.upsert(stroked);
    let mut text = shape(11, 6., 86., 140., 20., 0);
    text.kind = Kind::Text;
    text.fills.clear();
    text.text = Some(single_text(
        "Body text",
        1,
        "inter-400-normal",
        12.,
        0x112266ff,
    ));
    state.pool.upsert(text);
    super::tiles::reindex_grid(&mut state);
    for _ in 0..4 {
        render(&mut state);
    }
    assert!(state.text_layout.contains_key(&11));
    compare(&mut state);
    state
}

#[test]
fn content_edits_keep_the_plan_and_record_only_the_bodies_they_change() {
    let mut state = content_fixture();
    assert!(state.direct_paint_plan.is_some());
    let edits: [(u32, ShapeEdit); 4] = [
        (3, |s| s.fills[0].paint = Paint::Solid { rgba: 0x1215aaff }),
        (2, |s| s.fills[0].paint = Paint::Solid { rgba: 0xe2340080 }),
        (10, |s| s.strokes[0].width = 5.),
        (11, |s| {
            let span = &mut s.text.as_mut().unwrap().paragraphs[0].spans[0];
            span.fills[0].paint = Paint::Solid { rgba: 0xcc2200ff };
        }),
    ];
    for (id, edit) in edits {
        let shapes = edited(&state, id, edit);
        state.apply_shapes_for_test(shapes);
        assert!(
            state.direct_paint_plan.is_some(),
            "edit of {id} kept the plan"
        );
        let (builds, counts) = compiled_frame(&mut state);
        assert_eq!(
            (builds, counts.recorded, counts.compiles),
            (0, 1, 0),
            "edit of {id} in place"
        );
        for _ in 0..3 {
            render(&mut state);
        }
        compare(&mut state);
    }

    // Opacity on a container reaches its child's body, and nothing else.
    state.apply_shapes_for_test(edited(&state, 8, |s| s.opacity = 0.5));
    let (builds, counts) = compiled_frame(&mut state);
    assert_eq!(
        (builds, counts.recorded),
        (0, 1),
        "the group has no body; its child has"
    );
    assert_eq!(counts.compiles, 1, "the opacity it hands down changed");
    compare(&mut state);
    // A leaf's own scope is refreshed in place.
    for edit in [
        |s: &mut Shape| s.opacity = 0.4,
        |s: &mut Shape| s.corner_radius = [2.; 4],
    ] {
        state.apply_shapes_for_test(edited(&state, 3, edit));
        let (builds, counts) = compiled_frame(&mut state);
        assert_eq!(
            (builds, counts.recorded, counts.compiles),
            (0, 1, 0),
            "leaf scope"
        );
        compare(&mut state);
    }
    // A second drawable under the translucent group gives it an alpha layer,
    // which changes the opacity it hands down: the program compiles.
    let mut stroked = state.pool.get(10).unwrap().strokes.clone();
    stroked[0].width = 1.;
    state.apply_shapes_for_test(edited(&state, 9, |s| s.strokes = stroked));
    let (builds, counts) = compiled_frame(&mut state);
    assert_eq!((builds, counts.compiles), (0, 1), "ancestor alpha layer");
    compare(&mut state);

    // The wire decoder classifies the same way: an insertion rebuilds the
    // traversal and records only the newcomer; its recolour keeps the plan.
    assert_eq!(state.apply_deltas(&upsert(7, 48.25, 0x121500af)), 0);
    let (builds, recorded, _) = counted_frame(&mut state);
    assert_eq!((builds, recorded), (1, 1), "insertion");
    compare(&mut state);
    assert_eq!(state.apply_deltas(&upsert(7, 48.25, 0x99bb22af)), 0);
    let (builds, counts) = compiled_frame(&mut state);
    assert_eq!(
        (builds, counts.recorded, counts.compiles),
        (0, 1, 0),
        "recolour"
    );
    compare(&mut state);
    // A move within the same tiles changes no body.
    assert_eq!(state.apply_deltas(&position(10, 57.25, 64.75)), 0);
    let (builds, counts) = compiled_frame(&mut state);
    assert_eq!(
        (builds, counts.recorded, counts.compiles),
        (0, 0, 0),
        "placement"
    );
    compare(&mut state);

    // Structure changes rebuild the traversal but record nothing new.
    let hide = edited(&state, 10, |s| s.visible = false);
    let structural: [(&str, StateEdit); 3] = [
        (
            "removal",
            Box::new(|s| assert_eq!(s.apply_deltas(&packet(wire::OP_REMOVE, &[7])), 0)),
        ),
        (
            "reorder",
            Box::new(|s| assert_eq!(s.apply_deltas(&roots_reversed(s)), 0)),
        ),
        (
            "hide",
            Box::new(move |s| s.apply_shapes_for_test(hide.clone())),
        ),
    ];
    for (case, apply) in structural {
        apply(&mut state);
        let (builds, recorded, reused) = counted_frame(&mut state);
        assert_eq!((builds, recorded), (1, 0), "{case}");
        assert!(reused > 0, "{case}");
        compare(&mut state);
    }
    state.update_modifier_group(3.5, -1.25);
    let (builds, recorded, _) = counted_frame(&mut state);
    assert_eq!((builds, recorded), (0, 0), "a drag move records nothing");
    compare(&mut state);

    // A rejected buffer leaves no trusted state: the next frame records afresh.
    let mut rejected = upsert(4, 90.5, 0x4499aacc);
    rejected[6..10].copy_from_slice(&2u32.to_le_bytes());
    assert!(state.apply_deltas(&rejected) < 0);
    assert!(state.direct_paint_plan.is_none());
    let (builds, recorded, reused) = counted_frame(&mut state);
    assert_eq!((builds, reused), (1, 0), "rejected");
    assert!(recorded > 1);
    compare(&mut state);
    assert_eq!(
        state.apply_deltas(&crate::testing::tiny_scene_delta_v2().0),
        0
    );
    assert!(state.direct_paint_plan.is_none(), "bulk");
}

/// One edit of every class the plan distinguishes, on static and moving nodes.
fn apply_generated_edit(state: &mut RenderState, kind: u8, target: u8, value: i16) {
    use crate::scene::paint_data::{Effect, EffectKind};
    let ids = [1, 2, 3, 4, 9, 10, 11];
    let id = ids[usize::from(target) % ids.len()];
    let v = f32::from(value);
    let shapes = match kind {
        0 => edited(state, id, |s| {
            let rgba = ((value as u32 & 0xff_ffff) << 8) | 0xc0;
            let text = s.text.as_mut().map(|t| &mut t.paragraphs[0].spans[0].fills);
            text.unwrap_or(&mut s.fills)[0].paint = Paint::Solid { rgba };
        }),
        1 => edited(state, 10, |s| s.strokes[0].width = (v / 40.).abs() + 0.5),
        2 => edited(state, if target.is_multiple_of(2) { 8 } else { 2 }, |s| {
            s.opacity = (v.abs() % 100.) / 100.
        }),
        3 => edited(state, id, |s| s.corner_radius = [(v.abs() % 9.); 4]),
        4 => edited(state, id, |s| s.x += v / 16.),
        5 => edited(state, id, |s| s.w = (s.w + v / 8.).max(1.)),
        6 => edited(state, id, |s| s.visible = !s.visible),
        7 => edited(state, id, |s| s.rotation = v / 8.),
        8 => edited(state, 4, |s| {
            if s.effects.is_empty() {
                s.effects.push(Effect {
                    kind: EffectKind::Blur,
                    visible: true,
                    blend_mode: BlendMode::Normal,
                    rgba: 0,
                    offset: (0., 0.),
                    radius: 3.,
                    spread: 0.,
                    program: None,
                });
            } else {
                s.effects.clear();
            }
        }),
        9 => {
            let delta = if state.pool.get(7).is_some() {
                packet(wire::OP_REMOVE, &[7])
            } else {
                upsert(7, v / 4., 0x7f33eeaf)
            };
            assert_eq!(state.apply_deltas(&delta), 0);
            return;
        }
        10 => {
            assert_eq!(state.apply_deltas(&roots_reversed(state)), 0);
            return;
        }
        _ => {
            assert_eq!(state.apply_deltas(&position(id, v / 4., 40.25)), 0);
            return;
        }
    };
    state.apply_shapes_for_test(shapes);
}

proptest::proptest! {
    #![proptest_config(proptest::test_runner::Config::with_cases(32))]
    #[test]
    fn every_edit_class_between_drag_frames_matches_full_metal_frames(
        steps in proptest::collection::vec(
            (0u8..14, proptest::prelude::any::<u8>(), -320i16..320, proptest::bool::ANY),
            4..28,
        )
    ) {
        let mut state = content_fixture();
        for (kind, target, value, present) in steps {
            if kind >= 12 {
                state.update_modifier_group(f32::from(value) / 8., f32::from(target) / 16.);
            } else {
                apply_generated_edit(&mut state, kind, target, value);
            }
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
fn effect_and_kind_edits_rebuild_the_traversal_but_reuse_other_bodies() {
    use crate::scene::paint_data::{Effect, EffectKind};
    let mut state = content_fixture();
    let blur = edited(&state, 4, |s| {
        s.effects.push(Effect {
            kind: EffectKind::Blur,
            visible: true,
            blend_mode: BlendMode::Normal,
            rgba: 0,
            offset: (0., 0.),
            radius: 4.,
            spread: 0.,
            program: None,
        })
    });
    state.apply_shapes_for_test(blur);
    super::tiles::reindex_grid(&mut state);
    let (builds, recorded, reused) = counted_frame(&mut state);
    assert_eq!((builds, recorded), (1, 0), "the blurred node is drawn live");
    assert!(reused > 0);
    compare(&mut state);
    // With effects in the scene, a move is not proven to keep the bleed bucket.
    assert_eq!(state.apply_deltas(&position(3, 35.5, 8.75)), 0);
    let (builds, recorded, _) = counted_frame(&mut state);
    assert_eq!((builds, recorded), (1, 0), "moved under effects");
    compare(&mut state);
    state.apply_shapes_for_test(edited(&state, 3, |s| s.kind = Kind::Ellipse));
    let (builds, recorded, _) = counted_frame(&mut state);
    assert_eq!((builds, recorded), (1, 1), "a new kind is a new body");
    compare(&mut state);
}
#[test]
fn solid_rgb_edits_under_dependent_outputs_rebuild_the_plan() {
    use crate::scene::paint_data::{Effect, EffectKind, ProgramUse};

    for is_variant in [true, false] {
        let mut state = fixture(1.);
        let mut parent = shape(5, 8., 8., 60., 60., 0x333355ff);
        parent.kind = Kind::Frame;
        if is_variant {
            let mut consumer = shape(8, 80., 20., 60., 60., 0x558899ff);
            consumer.kind = Kind::Instance;
            consumer.instance_variant = Some(5);
            state.pool.upsert(consumer);
        } else {
            parent.effects.push(Effect {
                kind: EffectKind::Program,
                visible: true,
                blend_mode: BlendMode::Normal,
                rgba: 0,
                offset: (0., 0.),
                radius: 0.,
                spread: 0.,
                program: Some(ProgramUse {
                    wire_id: 1,
                    knobs: Box::new([]),
                    bleed: 0.,
                }),
            });
            state.program_users.index_node(&parent);
        }
        state.pool.upsert(parent);
        assert_eq!(state.apply_deltas(&child_upsert(5, 6, 14., 0x116633ff)), 0);
        super::tiles::reindex_grid(&mut state);
        state.set_modifier_group(&[2], 1., 1.);
        render(&mut state);
        assert!(state.direct_paint_plan.is_some());
        assert_eq!(state.apply_deltas(&child_upsert(5, 6, 14., 0xee4422ff)), 0);
        assert!(
            state.direct_paint_plan.is_none(),
            "is_variant = {is_variant}"
        );
        render(&mut state);
        assert_eq!(crate::metrics::frame_metrics().direct_plan_builds, 1);
    }
}

#[test]
fn fractional_edges_match_the_full_redraw_at_a_fractional_density() {
    let mut state = fixture(1.375);
    let factor = state.viewport.factor();
    // Place the moving translucent rectangle's edges close to an RGBA8
    // rounding boundary, crossing the stationary translucent rectangles.
    for step in 0..64 {
        let epsilon = [-0.00001, 0., 0.00001][step % 3];
        let edge = (step as f32 * 4. + 0.5) / 255. + epsilon;
        let x = ((step * 23) % 120) as f32 + edge;
        let y = ((step * 17) % 85) as f32 + 1. - edge;
        state.update_modifier_group(
            x / factor - 4.5 - state.viewport.tx,
            y / factor - 5.25 - state.viewport.ty,
        );
        render(&mut state);
        compare(&mut state);
    }
}

fn drop_shadow() -> crate::scene::paint_data::Effect {
    use crate::scene::paint_data::{Effect, EffectKind};
    Effect {
        kind: EffectKind::DropShadow,
        visible: true,
        blend_mode: BlendMode::Normal,
        rgba: 0x000000ff,
        offset: (6., 6.),
        radius: 0.,
        spread: 0.,
        program: None,
    }
}

/// A translucent group with one drawable in view (a red rect over its own
/// drop shadow, folded opacity) and a fill-less sibling far off the plan.
fn translucent_group_fixture() -> RenderState {
    let mut state = fixture(1.);
    let mut group = shape(20, 40., 50., 60., 40., 0);
    group.kind = Kind::Group;
    group.fills.clear();
    group.opacity = 0.5;
    state.pool.upsert(group);
    let mut red = Shape {
        parent: 20,
        ..shape(21, 4., 4., 30., 24., 0xdd2222ff)
    };
    red.effects.push(drop_shadow());
    state.pool.upsert(red);
    let mut far = Shape {
        parent: 20,
        ..shape(22, 3000., 3000., 10., 10., 0)
    };
    far.fills.clear();
    state.pool.upsert(far);
    super::tiles::reindex_grid(&mut state);
    state.update_modifier_group(1., 1.);
    for _ in 0..3 {
        render(&mut state);
    }
    compare(&mut state);
    state
}

#[test]
fn an_off_plan_child_edit_reaches_its_translucent_ancestor_alpha_layer() {
    let edits: [ShapeEdit; 2] = [
        |s| s.fills = shape(22, 0., 0., 1., 1., 0x00ff00ff).fills,
        |s| s.opacity = 0.5,
    ];
    for edit in edits {
        let mut state = translucent_group_fixture();
        state.apply_shapes_for_test(edited(&state, 22, edit));
        for step in 0..4 {
            state.update_modifier_group(1. + step as f32, 1.);
            render(&mut state);
            compare(&mut state);
        }
    }
}

#[test]
fn a_fallback_child_edit_reaches_its_translucent_ancestor_alpha_layer() {
    let mut state = translucent_group_fixture();
    let mut instance = Shape {
        parent: 20,
        ..shape(23, 40., 4., 10., 10., 0)
    };
    instance.fills.clear();
    instance.kind = Kind::Instance;
    state.pool.upsert(instance);
    super::tiles::reindex_grid(&mut state);
    state.update_modifier_group(1.5, 1.);
    for _ in 0..3 {
        render(&mut state);
    }
    compare(&mut state);
    state.apply_shapes_for_test(edited(&state, 23, |s| s.opacity = 0.5));
    render(&mut state);
    compare(&mut state);
}

/// Translucent groups and a clipping frame with children on and off the plan.
fn nested_translucency_fixture() -> RenderState {
    use crate::scene::paint_data::{Stroke, StrokeCap, StrokePosition};
    let mut state = translucent_group_fixture();
    let group = |id, x, y, opacity| {
        let mut g = shape(id, x, y, 60., 40., 0);
        g.kind = Kind::Group;
        g.fills.clear();
        g.opacity = opacity;
        g
    };
    let mut frame = shape(30, 100., 10., 50., 50., 0x22446688);
    frame.kind = Kind::Frame;
    frame.clip_content = true;
    frame.opacity = 0.7;
    state.pool.upsert(frame);
    let mut stroked = Shape {
        parent: 30,
        ..shape(31, 10., 10., 30., 50., 0x8844ccff)
    };
    stroked.strokes = vec![Stroke {
        visible: true,
        blend_mode: BlendMode::Normal,
        position: StrokePosition::Center,
        cap: StrokeCap::Butt,
        opacity: 1.,
        width: 3.,
        dash: Vec::new(),
        dash_phase: 0.,
        paint: Paint::Solid { rgba: 0x101010ff },
        border_contour: None,
    }];
    state.pool.upsert(stroked);
    state.pool.upsert(Shape {
        parent: 30,
        ..shape(32, 4000., 10., 10., 10., 0x00ff00ff)
    });
    state.pool.upsert(group(40, 10., 70., 1.));
    state.pool.upsert(Shape {
        parent: 40,
        ..group(41, 2., 2., 0.6)
    });
    let mut rounded = Shape {
        parent: 41,
        ..shape(42, 3., 3., 20., 20., 0x2299ffff)
    };
    rounded.corner_radius = [4.; 4];
    state.pool.upsert(rounded);
    state.pool.upsert(Shape {
        parent: 41,
        ..shape(43, 5000., 5000., 10., 10., 0xffff00ff)
    });
    super::tiles::reindex_grid(&mut state);
    for _ in 0..3 {
        render(&mut state);
    }
    compare(&mut state);
    state
}

fn nested_translucency_edit(state: &mut RenderState, kind: u8, target: u8, value: i16) {
    let ids = [1, 2, 3, 4, 20, 21, 22, 30, 31, 32, 40, 41, 42, 43];
    let id = ids[usize::from(target) % ids.len()];
    let v = f32::from(value);
    let shapes = match kind {
        0 => edited(state, id, |s| {
            let rgba = ((value as u32 & 0xff_ffff) << 8) | 0xc0;
            match s.fills.first_mut() {
                Some(fill) => fill.paint = Paint::Solid { rgba },
                None => s.fills = shape(0, 0., 0., 1., 1., rgba).fills,
            }
        }),
        1 => edited(state, id, |s| s.fills.clear()),
        2 => edited(state, id, |s| s.opacity = (v.abs() % 100.) / 100.),
        3 => edited(state, id, |s| s.corner_radius = [(v.abs() % 9.); 4]),
        4 => edited(state, id, |s| s.x += v / 64.),
        5 => edited(state, id, |s| s.w = (s.w + v / 32.).max(1.)),
        6 => edited(state, id, |s| {
            s.blend_mode = match s.blend_mode {
                BlendMode::Normal => BlendMode::Multiply,
                _ => BlendMode::Normal,
            }
        }),
        7 => edited(state, id, |s| s.rotation = v / 8.),
        8 => edited(state, id, |s| s.clip_content = !s.clip_content),
        9 => edited(state, id, |s| s.visible = !s.visible),
        10 => edited(state, id, |s| {
            s.strokes
                .iter_mut()
                .for_each(|st| st.width = (v / 40.).abs() + 0.5)
        }),
        11 => {
            let shape = state.pool.get(id).unwrap();
            let (x, y) = (shape.x + v / 64., shape.y);
            assert_eq!(state.apply_deltas(&position(id, x, y)), 0);
            return;
        }
        12 => {
            let vp = state.viewport;
            state.set_viewport(
                vp.tx + v / 40.,
                vp.ty,
                vp.scale,
                vp.surface_w,
                vp.surface_h,
                vp.dpr,
            );
            return;
        }
        13 => {
            let vp = state.viewport;
            let scale = [1., 0.5, 2., 1.25][usize::from(target) % 4];
            state.set_viewport(vp.tx, vp.ty, scale, vp.surface_w, vp.surface_h, vp.dpr);
            return;
        }
        14 => {
            let delta = if state.pool.get(24).is_some() {
                packet(wire::OP_REMOVE, &[24])
            } else {
                child_upsert(20, 24, v / 16., 0x33cc99a0)
            };
            assert_eq!(state.apply_deltas(&delta), 0);
            return;
        }
        _ => {
            state.update_modifier_group(v / 8., f32::from(target) / 16.);
            return;
        }
    };
    state.apply_shapes_for_test(shapes);
}

proptest::proptest! {
    #![proptest_config(proptest::test_runner::Config::with_cases(32))]
    #[test]
    fn edits_under_translucent_and_clipping_containers_match_full_metal_frames(
        steps in proptest::collection::vec(
            (0u8..17, proptest::prelude::any::<u8>(), -320i16..320, proptest::bool::ANY),
            2..24,
        )
    ) {
        let mut state = nested_translucency_fixture();
        for (kind, target, value, present) in steps {
            nested_translucency_edit(&mut state, kind, target, value);
            if present {
                render(&mut state);
                compare(&mut state);
            }
        }
        for _ in 0..3 {
            render(&mut state);
        }
        compare(&mut state);
    }
}

/// An UPSERT of root rect 7 with an optional inside stroke (Fills ↔ Picture).
fn upsert_stroked(x: f32, rgba: u32, stroke: bool) -> Vec<u8> {
    let mut bytes = upsert(7, x, rgba);
    if stroke {
        let core = wire::HEADER_SIZE + wire::RECORD_TAG_V2_SIZE;
        let mask = wire::SECTION_BIT_FILLS | wire::SECTION_BIT_STROKES;
        bytes[core + wire::OFFSET_SECTIONMASK..core + wire::OFFSET_SECTIONMASK + 2]
            .copy_from_slice(&mask.to_le_bytes());
        let mut section = 1u16.to_le_bytes().to_vec();
        section.extend_from_slice(&[1, wire::BLEND_NORMAL, wire::STROKE_POSITION_INSIDE, 0]);
        for value in [1f32, 1., 0.] {
            section.extend_from_slice(&value.to_le_bytes());
        }
        section.extend_from_slice(&[0; 4]);
        section.push(wire::PAINT_SOLID);
        section.extend_from_slice(&0x102030ffu32.to_le_bytes());
        bytes.extend_from_slice(&section);
        let tag = wire::HEADER_SIZE + 4;
        let len =
            u32::from_le_bytes(bytes[tag..tag + 4].try_into().unwrap()) + section.len() as u32;
        bytes[tag..tag + 4].copy_from_slice(&len.to_le_bytes());
    }
    bytes
}

#[test]
fn a_body_switching_between_fills_and_picture_keeps_retained_bytes_flat() {
    let mut state = fixture(1.);
    render(&mut state);
    assert_eq!(
        state.apply_deltas(&upsert_stroked(48.25, 0x121500af, false)),
        0
    );
    render(&mut state);
    let retained = |state: &RenderState| {
        state
            .direct_paint_plan
            .as_ref()
            .unwrap()
            .retained_bytes_for_test()
    };
    let mut by_state = [0; 2];
    for i in 0..400usize {
        assert_eq!(
            state.apply_deltas(&upsert_stroked(48.25, 0x121500af, i % 2 == 0)),
            0
        );
        state.update_modifier_group(0.5 + (i % 7) as f32, 0.);
        let (builds, counts) = compiled_frame(&mut state);
        assert_eq!((builds, counts.compiles), (0, 0), "refreshed in place");
        // Taken after one full cycle, which allocates the reusable slot list.
        if i < 4 {
            by_state[i % 2] = retained(&state);
        }
        assert_eq!(retained(&state), by_state[i % 2], "frame {i}");
    }
    compare(&mut state);
}

#[test]
fn a_viewport_change_rebuilds_the_plan_reusing_bodies_drawn_at_the_same_scale() {
    let mut state = content_fixture();
    let vp = state.viewport;
    state.set_viewport(
        vp.tx + 7.5,
        vp.ty - 3.25,
        vp.scale,
        vp.surface_w,
        vp.surface_h,
        vp.dpr,
    );
    let (builds, counts) = compiled_frame(&mut state);
    assert_eq!((builds, counts.recorded), (1, 0), "pan");
    assert!(counts.reused > 0);
    compare(&mut state);
    state.set_viewport(vp.tx, vp.ty, 1.5, vp.surface_w, vp.surface_h, vp.dpr);
    let (builds, counts) = compiled_frame(&mut state);
    assert_eq!(
        (builds, counts.reused),
        (1, 0),
        "a new scale reuses nothing"
    );
    assert!(counts.recorded > 0);
    for _ in 0..3 {
        render(&mut state);
    }
    compare(&mut state);
}

/// An instance (a fallback node) of a small variant at 0.4×, sized either
/// side of the sub-pixel cull.
fn small_instance_fixture(size: f32) -> RenderState {
    let mut state = fixture(1.);
    let vp = state.viewport;
    state.set_viewport(vp.tx, vp.ty, 0.4, vp.surface_w, vp.surface_h, vp.dpr);
    state
        .pool
        .upsert(shape(50, 300., 200., 1.9, 1.9, 0xff2020ff));
    let mut instance = shape(51, 20.5, 150.5, size, size, 0);
    instance.kind = Kind::Instance;
    instance.fills.clear();
    instance.instance_variant = Some(50);
    state.pool.upsert(instance);
    super::tiles::reindex_grid(&mut state);
    state.update_modifier_group(1., 1.);
    for _ in 0..3 {
        render(&mut state);
    }
    compare(&mut state);
    state
}

#[test]
fn resizing_an_instance_across_the_sub_pixel_cull_during_a_drag() {
    for (from, to) in [(1.9, 40.), (40., 1.9)] {
        let mut state = small_instance_fixture(from);
        state.apply_shapes_for_test(edited(&state, 51, |s| (s.w, s.h) = (to, to)));
        for step in 0..3 {
            state.update_modifier_group(1.5 + step as f32, 1.);
            render(&mut state);
            compare(&mut state);
        }
    }
}

/// Insert/remove churn of reused ids, Fills ↔ Picture bodies, recolours,
/// opacity, children of a translucent group, selection changes, pans, drags.
fn churn_action(state: &mut RenderState, kind: u8, target: u8, value: i16) {
    use crate::scene::paint_data::{Stroke, StrokeCap, StrokePosition};
    let id = 60 + u32::from(target % 12);
    let v = f32::from(value);
    let rgba = ((value as u32 & 0xff_ffff) << 8) | [0xff, 0xa0, 0x40][usize::from(target % 3)];
    let present = state.pool.get(id).is_some();
    match kind {
        0 | 1 => {
            let delta = if present && kind == 0 {
                packet(wire::OP_REMOVE, &[id])
            } else {
                upsert(id, 8. + f32::from(target % 12) * 11. + v / 64., rgba)
            };
            assert_eq!(state.apply_deltas(&delta), 0);
        }
        2 if present => {
            let shapes = edited(state, id, |s| {
                if s.strokes.is_empty() {
                    s.strokes = vec![Stroke {
                        visible: true,
                        blend_mode: BlendMode::Normal,
                        position: StrokePosition::Inside,
                        cap: StrokeCap::Butt,
                        opacity: 1.,
                        width: 2.,
                        dash: Vec::new(),
                        dash_phase: 0.,
                        paint: Paint::Solid { rgba: 0x102030ff },
                        border_contour: None,
                    }];
                } else {
                    s.strokes.clear();
                }
            });
            state.apply_shapes_for_test(shapes);
        }
        3 if present => {
            let shapes = edited(state, id, |s| {
                if let Some(fill) = s.fills.first_mut() {
                    fill.paint = Paint::Solid { rgba };
                }
            });
            state.apply_shapes_for_test(shapes);
        }
        4 if present => {
            let shapes = edited(state, id, |s| s.opacity = (v.abs() % 100.) / 100.);
            state.apply_shapes_for_test(shapes);
        }
        5 => {
            if state.pool.get(70).is_none() {
                let mut group = shape(70, 30., 40., 50., 50., 0);
                group.kind = Kind::Group;
                group.fills.clear();
                group.opacity = 0.6;
                state.pool.upsert(group);
                super::tiles::reindex_grid(state);
            }
            let child = 80 + u32::from(target % 4);
            let delta = if state.pool.get(child).is_some() {
                packet(wire::OP_REMOVE, &[child])
            } else {
                child_upsert(70, child, v / 32., rgba)
            };
            assert_eq!(state.apply_deltas(&delta), 0);
        }
        6 => {
            let live: Vec<u32> = (60..72)
                .chain(80..84)
                .filter(|i| state.pool.get(*i).is_some())
                .collect();
            let mut ids = vec![2];
            ids.extend(live.get(usize::from(target) % live.len().max(1)));
            state.set_modifier_group(&ids, v / 16., 0.5);
        }
        7 => {
            let vp = state.viewport;
            state.set_viewport(
                vp.tx + v / 64.,
                vp.ty,
                vp.scale,
                vp.surface_w,
                vp.surface_h,
                vp.dpr,
            );
        }
        _ => {
            state.update_modifier_group(v / 8., f32::from(target) / 16.);
        }
    }
}

proptest::proptest! {
    #![proptest_config(proptest::test_runner::Config::with_cases(32))]
    #[test]
    fn id_churn_and_body_kind_churn_match_full_metal_frames(
        steps in proptest::collection::vec(
            (0u8..10, proptest::prelude::any::<u8>(), -320i16..320, proptest::bool::ANY),
            4..40,
        )
    ) {
        let mut state = fixture(1.);
        state.update_modifier_group(1., 1.);
        render(&mut state);
        for (kind, target, value, present) in steps {
            churn_action(&mut state, kind, target, value);
            if present {
                render(&mut state);
                compare(&mut state);
            }
        }
        for _ in 0..3 {
            render(&mut state);
        }
        compare(&mut state);
    }
}
