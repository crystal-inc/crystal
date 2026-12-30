//! Actual renderer-owned resource transitions, with the ordinary walk oracle.
use super::*;
use crate::render::{
    instances::EmptyInstanceProvider,
    paint::{paint_viewport_oracle, ViewportPaintPlan},
    test_fixtures::single_text,
    InstantClock,
};
use crate::scene::{
    paint_data::{BlendMode, Fill, ImageRef, Paint as UserPaint},
    shape::{Kind, Shape},
};
fn shape(id: u32, kind: Kind, x: f32, y: f32, w: f32, h: f32, color: u32) -> Shape {
    Shape {
        id,
        kind,
        x,
        y,
        w,
        h,
        fills: vec![Fill {
            visible: true,
            blend_mode: BlendMode::Normal,
            opacity: 1.,
            paint: UserPaint::Solid { rgba: color },
        }],
        ..Default::default()
    }
}
fn fixture() -> RenderState {
    let (ctx, screen) = crate::platform::metal::offscreen_pair(192, 192).unwrap();
    let mut state = RenderState::new(
        ctx,
        screen,
        Viewport {
            scale: 1.,
            dpr: 1.,
            surface_w: 192.,
            surface_h: 192.,
            ..Default::default()
        },
    );
    crate::testing::configure_test_background(&mut state);
    state
        .pool
        .upsert(shape(1, Kind::Rect, 0., 0., 180., 180., 0xaaccddff));
    let mut image = shape(2, Kind::Image, 15.375, 17.625, 68., 58., 0);
    image.fills.clear();
    image.image = Some(ImageRef {
        asset_id: 77,
        ..Default::default()
    });
    state.pool.upsert(image);
    let mut text = shape(3, Kind::Text, 17.125, 93.375, 140., 43., 0);
    text.fills.clear();
    text.text = Some(single_text(
        "Actual glyphs",
        11,
        "11-400-normal",
        17.,
        0x223344ff,
    ));
    state.pool.upsert(text);
    super::tiles::reindex_grid(&mut state);
    state
}
fn paint(state: &mut RenderState) -> Vec<u8> {
    let clock = InstantClock::new();
    for _ in 0..4 {
        state.render(1000., &clock);
        // Image preparation runs off the render thread; let the next frame find it.
        crate::testing::await_image_preparation(state);
    }
    state.ctx.flush_submit_and_sync_cpu().expect("Skia flush");
    assert!(
        state
            .direct_paint_plan
            .as_ref()
            .is_some_and(|p| p.retained_bytes_for_test() > 0),
        "exercise compiled owner"
    );
    state.read_screen_rgba_for_test()
}
fn oracle(state: &mut RenderState) -> Vec<u8> {
    let mut target = crate::platform::metal::offscreen_surface(&mut state.ctx, 192, 192).unwrap();
    let canvas = target.canvas();
    crate::render::background::paint_background(
        canvas,
        state.background.get().unwrap(),
        &state.viewport,
    );
    let plan = ViewportPaintPlan::new(
        &state.pool.roots().iter().copied().chain([2, 3]).collect(),
        &state.pool,
    );
    paint_viewport_oracle(
        canvas,
        &state.pool,
        &state.modifiers,
        &state.viewport,
        &super::providers::DecodedAssets(&state.assets),
        &EmptyInstanceProvider,
        &state.text_layouts(),
        &crate::render::programs::NoPrograms,
        state.lod_flags,
        false,
        &plan,
        None,
    );
    state.ctx.flush_submit_and_sync_cpu().expect("Skia flush");
    let info = skia_safe::ImageInfo::new(
        (192, 192),
        skia_safe::ColorType::RGBA8888,
        skia_safe::AlphaType::Unpremul,
        None,
    );
    let mut out = vec![0; 192 * 192 * 4];
    assert!(target.read_pixels(&info, &mut out, 192 * 4, (0, 0)));
    out
}
fn equal(actual: &[u8], expected: &[u8], case: &str) {
    assert_eq!(
        actual.iter().zip(expected).filter(|(a, b)| a != b).count(),
        0,
        "{case}"
    );
}
#[test]
fn retained_owner_image_registration_replacement_removal_and_font_readiness() {
    let mut state = fixture();
    assert!(state.set_modifier_group(&[2, 3], 0.375, 0.625));
    let placeholder = paint(&mut state);
    equal(&placeholder, &oracle(&mut state), "placeholder oracle");
    state.register_asset_rgba(77, vec![210, 20, 100, 255], 1, 1);
    assert!(state.direct_paint_plan.is_none());
    let image = paint(&mut state);
    assert!(image != placeholder, "placeholder actually upgraded");
    equal(&image, &oracle(&mut state), "uploaded image oracle");
    state.register_asset_rgba(77, vec![20, 190, 50, 255], 1, 1);
    assert!(state.direct_paint_plan.is_none());
    let replaced = paint(&mut state);
    assert!(replaced != image);
    equal(&replaced, &oracle(&mut state), "replaced image oracle");
    state.unregister_asset(77);
    assert!(state.direct_paint_plan.is_none());
    let removed = paint(&mut state);
    equal(&removed, &oracle(&mut state), "removed image oracle");
    state.register_font(
        11,
        11,
        include_bytes!(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/src/text/text_fonts/Inter-Regular.ttf"
        )),
        400,
        0,
        0,
    );
    assert!(state.direct_paint_plan.is_none());
    assert!(!state.text_layout.contains_key(&3));
    let font_ready = paint(&mut state);
    assert!(state.text_layout.contains_key(&3));
    equal(&font_ready, &oracle(&mut state), "late font oracle");
    assert!(state.clean_modifiers());
    assert!(state.direct_paint_plan.is_none());
}
#[test]
fn retained_owner_deferred_decode_and_text_publication_drop_old_bodies() {
    let mut state = fixture();
    state.set_modifier_group(&[2, 3], 0.375, 0.625);
    paint(&mut state);
    // Mimic a budget-deferred glyph layout while the same intrinsic body owner is
    // alive, then publish through the actual text preparation seam.
    state.text_layout.remove(&3);
    state.deferred_text_ids.insert(3);
    assert!(state.prepare_text_read(3));
    // New glyphs change what node 3 draws, not where it sits in the scene: the
    // traversal plan stands and only that body is recorded again.
    assert!(state.direct_paint_plan.is_some());
    let actual = paint(&mut state);
    equal(
        &actual,
        &oracle(&mut state),
        "late glyph publication oracle",
    );
    // Encoded registration starts without CPU source and uses the normal deferred
    // decode/upload pathway rather than the RGBA registration shortcut.
    let mut src = skia_safe::surfaces::raster_n32_premul((2, 2)).unwrap();
    src.canvas().clear(skia_safe::Color::from_rgb(60, 70, 230));
    let data = src
        .image_snapshot()
        .encode(None, skia_safe::EncodedImageFormat::PNG, 100)
        .unwrap();
    state.register_asset(77, data.as_bytes().to_vec());
    assert!(state.direct_paint_plan.is_none());
    let actual = paint(&mut state);
    assert!(state.assets.get(&77).unwrap().gpu_texture.is_some());
    equal(&actual, &oracle(&mut state), "deferred decode oracle");
}
/// A held picture is drawn from the texture and with the filter it has at rest, however
/// large the view shows it, and nothing finer than that is prepared for the drag.
#[test]
fn a_held_picture_is_sampled_as_at_rest() {
    const EDGE: u32 = 256;
    let lines = (0..EDGE * EDGE).flat_map(|i| {
        let v = if ((i % EDGE * 7) ^ (i / EDGE * 3)) & 8 == 0 {
            20
        } else {
            235
        };
        [v, 255 - v, v, 255]
    });
    for scale in [0.25, 0.7, 1.5] {
        let mut state = fixture();
        state.set_settle_quiet_ms(0.);
        state.set_viewport(0., 0., scale, 192., 192., 1.);
        state.register_asset_rgba(77, lines.clone().collect(), EDGE, EDGE);
        for _ in 0..8 {
            state.render(1000., &InstantClock::new());
            crate::testing::await_image_preparation(&mut state);
        }
        let finer = |state: &RenderState| state.assets.get(&77).unwrap().detail.is_some();
        let at_rest = finer(&state);
        assert!(state.set_modifier_group(&[2, 3], 0.375, 0.625));
        let held = paint(&mut state);
        equal(&held, &oracle(&mut state), &format!("scale {scale}"));
        assert_eq!(finer(&state), at_rest, "a finer copy at scale {scale}");
    }
}
