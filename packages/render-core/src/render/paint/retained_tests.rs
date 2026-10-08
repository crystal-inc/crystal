use super::entry::{paint_viewport, paint_viewport_oracle, ViewportPaintPlan};
use crate::render::{
    images::EmptyImageProvider, instances::EmptyInstanceProvider, lod::LodFlags,
    text::EmptyTextLayoutProvider, viewport::Viewport,
};
use crate::scene::{
    modifiers::Modifiers,
    paint_data::{BlendMode, Fill, Paint as UserPaint},
    shape::{Kind, Shape},
    shapes_pool::ShapesPool,
};
use skia_safe::{surfaces, AlphaType, Color, ColorType, ImageInfo};
fn rect(id: u32, parent: u32, x: f32, y: f32, w: f32, h: f32, color: u32) -> Shape {
    Shape {
        id,
        parent,
        x,
        y,
        w,
        h,
        kind: Kind::Rect,
        fills: vec![Fill {
            visible: true,
            blend_mode: BlendMode::Normal,
            opacity: 1.,
            paint: UserPaint::Solid { rgba: color },
        }],
        ..Shape::default()
    }
}
fn pixels(
    pool: &ShapesPool,
    mods: &Modifiers,
    vp: &Viewport,
    plan: &ViewportPaintPlan,
    oracle: bool,
) -> Vec<u8> {
    pixels_with(
        pool,
        mods,
        vp,
        plan,
        oracle,
        &EmptyImageProvider,
        &EmptyTextLayoutProvider,
    )
}
fn pixels_with(
    pool: &ShapesPool,
    mods: &Modifiers,
    vp: &Viewport,
    plan: &ViewportPaintPlan,
    oracle: bool,
    images: &dyn crate::render::images::ImageProvider,
    text: &dyn crate::render::text::TextLayoutProvider,
) -> Vec<u8> {
    let info = ImageInfo::new((192, 192), ColorType::RGBA8888, AlphaType::Premul, None);
    let mut surface = surfaces::raster(&info, None, None).unwrap();
    surface.canvas().clear(Color::WHITE);
    let painter = if oracle {
        paint_viewport_oracle
    } else {
        paint_viewport
    };
    painter(
        surface.canvas(),
        pool,
        mods,
        vp,
        images,
        &EmptyInstanceProvider,
        text,
        LodFlags::default(),
        false,
        plan,
    );
    let mut out = vec![0; 192 * 192 * 4];
    assert!(surface.read_pixels(&info, &mut out, 192 * 4, (0, 0)));
    out
}
#[test]
fn retained_program_preserves_order_clips_nested_axes_and_child_selection() {
    let mut pool = ShapesPool::new();
    pool.upsert(rect(1, 0, -20., -20., 160., 160., 0xbbaaffff));
    let mut frame = rect(2, 0, 23.125, 17.375, 104., 97., 0x884411ff);
    frame.kind = Kind::Frame;
    frame.rotation = 17.;
    frame.skew = 11.;
    frame.clip_content = true;
    frame.corner_radius = [11.; 4];
    frame.opacity = 0.62;
    frame.blend_mode = BlendMode::Multiply;
    pool.upsert(frame);
    pool.upsert(rect(3, 2, 4., 6., 61., 67., 0x44dd66ad));
    let mut child = rect(4, 2, 29.625, 26.375, 77., 42., 0x7733ffaa);
    child.rotation = -31.;
    child.skew = -9.;
    child.flip_horizontal = true;
    pool.upsert(child);
    pool.upsert(rect(5, 0, 55., 48., 57., 76., 0xff3311b0));
    let ids = [1, 2, 3, 4, 5].into_iter().collect();
    let plan = ViewportPaintPlan::new(&ids, &pool);
    let vp = Viewport {
        scale: 1.075,
        dpr: 1.,
        surface_w: 192.,
        surface_h: 192.,
        tx: 7.25,
        ty: 2.375,
        ..Default::default()
    };
    let mut mods = Modifiers::new();
    for selected in [&[2][..], &[3][..], &[1, 4][..], &[3, 4][..]] {
        assert!(mods.set_translation_group(selected, 0., 0.));
        for (dx, dy) in [
            (0., 0.),
            (0.375, 0.625),
            (2.125, -1.375),
            (3., 2.),
            (190., -170.),
        ] {
            mods.update_translation_group(dx, dy);
            let actual = pixels(&pool, &mods, &vp, &plan, false);
            let expected = pixels(&pool, &mods, &vp, &plan, true);
            let different = actual.iter().zip(&expected).filter(|(a, b)| a != b).count();
            assert_eq!(different, 0, "selection {selected:?}, delta {dx}/{dy}");
        }
    }
    assert!(
        plan.retained_bytes_for_test() > 0,
        "regression must exercise retained owner"
    );
}
#[test]
fn retained_program_reuses_scalar_pose_but_invalidates_scene_and_membership() {
    let mut pool = ShapesPool::new();
    pool.upsert(rect(1, 0, 12., 14., 32., 38., 0x4477ffff));
    pool.upsert(rect(2, 0, 28., 31., 44., 24., 0xffaa22aa));
    let ids = [1, 2].into_iter().collect();
    let plan = ViewportPaintPlan::new(&ids, &pool);
    let vp = Viewport {
        surface_w: 192.,
        surface_h: 192.,
        ..Default::default()
    };
    let mut mods = Modifiers::new();
    mods.set_translation_group(&[1], 0.375, 0.625);
    pixels(&pool, &mods, &vp, &plan, false);
    let builds = plan.retained_builds_for_test();
    mods.update_translation_group(1.125, -2.375);
    assert_eq!(
        pixels(&pool, &mods, &vp, &plan, false),
        pixels(&pool, &mods, &vp, &plan, true)
    );
    assert_eq!(builds, plan.retained_builds_for_test());
    mods.set_translation_group(&[2], 3., 2.);
    assert_eq!(
        pixels(&pool, &mods, &vp, &plan, false),
        pixels(&pool, &mods, &vp, &plan, true)
    );
    assert!(plan.retained_builds_for_test() > builds);
    let mut changed = pool.get(1).unwrap().clone();
    changed.fills[0].paint = UserPaint::Solid { rgba: 0x00cc11ff };
    pool.upsert(changed);
    assert_eq!(
        pixels(&pool, &mods, &vp, &plan, false),
        pixels(&pool, &mods, &vp, &plan, true)
    );
}

fn equal_pixels(actual: Vec<u8>, expected: Vec<u8>, case: &str) {
    let diff = actual.iter().zip(&expected).filter(|(a, b)| a != b).count();
    assert_eq!(diff, 0, "{case}");
}
#[test]
fn retained_program_keeps_live_effects_and_unclipped_overflow_children() {
    use crate::scene::paint_data::{Effect, EffectKind};
    for kind in [
        EffectKind::DropShadow,
        EffectKind::InnerShadow,
        EffectKind::Blur,
        EffectKind::BackgroundBlur,
    ] {
        let mut pool = ShapesPool::new();
        pool.upsert(rect(1, 0, 0., 0., 170., 170., 0x557799ff));
        let mut node = rect(2, 0, 36.375, 38.625, 83., 62., 0xeeaa7770);
        node.rotation = 13.;
        node.skew = -7.;
        node.effects = vec![Effect {
            kind,
            visible: true,
            blend_mode: BlendMode::Normal,
            rgba: 0x331166a0,
            offset: (4.25, -3.5),
            radius: 3.25,
            spread: 1.5,
        }];
        pool.upsert(node);
        pool.upsert(rect(3, 2, 8., 9., 49., 58., 0x7722cc9d));
        pool.upsert(rect(4, 2, 28., 21., 47., 39., 0x229944a0));
        pool.upsert(rect(5, 0, 59., 72., 44., 31., 0xff55448d));
        let plan = ViewportPaintPlan::new(&[1, 2, 3, 4, 5].into_iter().collect(), &pool);
        let vp = Viewport {
            scale: 0.923,
            dpr: 1.5,
            surface_w: 192.,
            surface_h: 192.,
            tx: 3.125,
            ty: -2.375,
            ..Default::default()
        };
        let mut mods = Modifiers::new();
        mods.set_translation_group(&[2], 0., 0.);
        for delta in [(0., 0.), (0.375, 0.625), (2.125, -1.375), (3., 2.)] {
            mods.update_translation_group(delta.0, delta.1);
            equal_pixels(
                pixels(&pool, &mods, &vp, &plan, false),
                pixels(&pool, &mods, &vp, &plan, true),
                "live effect scope",
            );
        }
        assert!(plan.retained_bytes_for_test() > 0);
    }
    let mut pool = ShapesPool::new();
    let mut frame = rect(1, 0, -240., -240., 20., 20., 0xff0000ff);
    frame.kind = Kind::Frame;
    frame.clip_content = false;
    pool.upsert(frame);
    pool.upsert(rect(2, 1, 268., 262., 56., 64., 0x44aa99ff));
    pool.upsert(rect(3, 0, 50., 48., 57., 76., 0xff3311b0));
    let plan = ViewportPaintPlan::new(&[1, 2, 3].into_iter().collect(), &pool);
    let vp = Viewport {
        surface_w: 192.,
        surface_h: 192.,
        ..Default::default()
    };
    let mut mods = Modifiers::new();
    mods.set_translation_group(&[1], 0.375, 0.625);
    equal_pixels(
        pixels(&pool, &mods, &vp, &plan, false),
        pixels(&pool, &mods, &vp, &plan, true),
        "body miss cannot prune unclipped descendants",
    );
}
#[test]
fn retained_program_keeps_local_image_and_text_commands_under_exact_axes() {
    use crate::render::{
        images::ImageProvider,
        text::{layout_text, CachedText, TextLayoutProvider},
    };
    use crate::scene::paint_data::{ImageFit, ImageRef};
    use crate::text::{
        doc::{TextData, TextParagraph, TextSpan},
        fonts::FontStore,
    };
    struct Assets(skia_safe::Image);
    impl ImageProvider for Assets {
        fn image(&self, id: u32) -> Option<(&skia_safe::Image, bool, (u32, u32))> {
            (id == 77).then_some((&self.0, false, (16, 16)))
        }
    }
    struct Text(CachedText);
    impl TextLayoutProvider for Text {
        fn layout(&self, id: u32) -> Option<&CachedText> {
            (id == 4).then_some(&self.0)
        }
    }
    let mut src = surfaces::raster_n32_premul((16, 16)).unwrap();
    src.canvas().clear(Color::from_argb(255, 37, 190, 80));
    src.canvas().draw_rect(
        skia_safe::Rect::from_xywh(0., 0., 7., 8.),
        &skia_safe::Paint::new(
            skia_safe::Color4f::from(Color::from_argb(255, 220, 40, 150)),
            None,
        ),
    );
    let images = Assets(src.image_snapshot());
    let fonts = FontStore::with_bundled();
    let span = TextSpan {
        font_id: 0,
        font_alias: "inter-400-normal".into(),
        pm_start: 0,
        text: "Drag ffi Ág".into(),
        font_size: 17.5,
        font_weight: 400,
        color: 0x223399ff,
        letter_spacing: 0.,
        letter_spacing_unit: Default::default(),
        line_height: 0.,
        line_height_unit: Default::default(),
        italic: false,
        text_case: Default::default(),
        decoration: Default::default(),
        decoration_style: 0,
        decoration_color: 0,
        decoration_thickness: 0.,
        decoration_offset: 0.,
    };
    let doc = TextData {
        paragraphs: vec![TextParagraph {
            align: Default::default(),
            list_style: Default::default(),
            paragraph_spacing: 0.,
            paragraph_indent: 0.,
            list_level: 0,
            spans: vec![span],
        }],
        ..Default::default()
    };
    let text = Text(layout_text(&fonts, &doc, 119., 48., 1, None));
    let mut pool = ShapesPool::new();
    pool.upsert(rect(1, 0, 0., 0., 180., 180., 0xaaccddff));
    let mut frame = rect(2, 0, 24.375, 21.625, 130., 139., 0x88992270);
    frame.kind = Kind::Frame;
    frame.rotation = 11.;
    frame.skew = 8.;
    frame.clip_content = true;
    frame.corner_radius = [9.; 4];
    pool.upsert(frame);
    let mut image = rect(3, 2, 3.125, 5.375, 61., 71., 0x3377dd50);
    image.kind = Kind::Image;
    image.rotation = -19.;
    image.image = Some(ImageRef {
        asset_id: 77,
        fit: ImageFit::Cover,
        ..Default::default()
    });
    pool.upsert(image);
    let mut node = rect(4, 2, 2.125, 78.375, 119., 48., 0xeeee4440);
    node.kind = Kind::Text;
    node.text = Some(doc);
    pool.upsert(node);
    let plan = ViewportPaintPlan::new(&[1, 2, 3, 4].into_iter().collect(), &pool);
    let vp = Viewport {
        scale: 1.125,
        dpr: 1.,
        surface_w: 192.,
        surface_h: 192.,
        tx: 2.25,
        ty: 1.125,
        ..Default::default()
    };
    let mut mods = Modifiers::new();
    for selection in [&[2][..], &[3][..], &[4][..], &[3, 4][..]] {
        mods.set_translation_group(selection, 0., 0.);
        for delta in [(0., 0.), (0.375, 0.625), (2.125, -1.375), (3., 2.)] {
            mods.update_translation_group(delta.0, delta.1);
            equal_pixels(
                pixels_with(&pool, &mods, &vp, &plan, false, &images, &text),
                pixels_with(&pool, &mods, &vp, &plan, true, &images, &text),
                "image/text local body",
            );
        }
    }
    assert!(plan.retained_bytes_for_test() > 0);
}

#[test]
fn retained_program_byte_cap_rejects_once_and_preserves_ordinary_rendering() {
    let mut pool = ShapesPool::new();
    pool.upsert(rect(1, 0, 11.375, 16.625, 62., 48., 0x779922dd));
    pool.upsert(rect(2, 0, 39., 30., 63., 51., 0xaa44ccff));
    let plan = ViewportPaintPlan::new(&[1, 2].into_iter().collect(), &pool);
    plan.retained_limit_for_test(1);
    let vp = Viewport {
        surface_w: 192.,
        surface_h: 192.,
        ..Default::default()
    };
    let mut mods = Modifiers::new();
    mods.set_translation_group(&[1], 0.375, 0.625);
    equal_pixels(
        pixels(&pool, &mods, &vp, &plan, false),
        pixels(&pool, &mods, &vp, &plan, true),
        "command byte cap fallback",
    );
    assert_eq!(plan.retained_bytes_for_test(), 0);
    let builds = plan.retained_builds_for_test();
    mods.update_translation_group(2.125, -1.375);
    equal_pixels(
        pixels(&pool, &mods, &vp, &plan, false),
        pixels(&pool, &mods, &vp, &plan, true),
        "rejected plan remains ordinary",
    );
    assert_eq!(plan.retained_builds_for_test(), builds);
}
