//! Slice-region PDF emitter regressions. These drive real serialized PDF bytes
//! through the public emitter seam: a Slice is the page/crop, while ordered
//! document roots are the artwork.

use std::collections::HashMap;
use std::sync::Arc;

use hayro::hayro_interpret::hayro_syntax::Pdf;
use hayro::hayro_interpret::InterpreterSettings;
use hayro::vello_cpu::color::{AlphaColor, Srgb};
use hayro::{render, RenderCache, RenderSettings};
use skia_safe::{
    surfaces, AlphaType, Color, ColorType, Data, EncodedImageFormat, Image, ImageInfo, Matrix,
};

use crate::export::pdf::{
    emit_projected_region_pdf_with_resource_limits, emit_slice_region_pdf, DegradationCode,
    DegradationStatus, EffectSubtreeProjection, NoEffects, NoImages, RasterIsland,
    SkiaTypefaceEmbedder,
};
use crate::render::images::EmptyImageProvider;
use crate::render::instances::EmptyInstanceProvider;
use crate::render::paint::paint_export_roots;
use crate::render::text::EmptyTextLayoutProvider;
use crate::scene::modifiers::Modifiers;
use crate::scene::paint_data::{BlendMode, Effect, EffectKind};
use crate::scene::shape::Kind;
use crate::scene::shapes_pool::{ShapeSource, ShapesPool};

use super::{base_shape, contains, is_pdf, media_box, solid_fill, BLUE, RED};

fn emit_region(
    pool: &ShapesPool,
    slice_id: u32,
    effects: &HashMap<u32, RasterIsland>,
) -> (Vec<u8>, crate::export::pdf::ExportReport) {
    emit_slice_region_pdf(
        pool,
        &Modifiers::new(),
        slice_id,
        &Matrix::default(),
        &NoImages,
        effects,
        &mut HashMap::new(),
        &mut SkiaTypefaceEmbedder::new(),
    )
    .expect("emit Slice region")
}

fn decode_png(png: &[u8]) -> (u32, u32, Vec<u8>) {
    let image = Image::from_encoded(Data::new_copy(png)).expect("decode PNG");
    let (width, height) = (image.width(), image.height());
    let info = ImageInfo::new(
        (width, height),
        ColorType::RGBA8888,
        AlphaType::Unpremul,
        None,
    );
    let mut rgba = vec![0; (width * height * 4) as usize];
    assert!(image.read_pixels(
        &info,
        &mut rgba,
        (width * 4) as usize,
        (0, 0),
        skia_safe::image::CachingHint::Allow,
    ));
    (width as u32, height as u32, rgba)
}

#[test]
fn projected_region_keeps_instance_descendant_blends_at_authored_boundaries() {
    const GREEN: u32 = 0x00CC00FF;
    let mut pool = ShapesPool::new();
    let mut backdrop = base_shape(90, Kind::Rect, 0.0, 0.0, 150.0, 40.0);
    backdrop.fills = vec![solid_fill(0x6699CCFF)];
    pool.upsert(backdrop);

    let mut screen_variant = base_shape(10, Kind::Frame, 500.0, 500.0, 40.0, 40.0);
    screen_variant.blend_mode = BlendMode::PassThrough;
    pool.upsert(screen_variant);
    let mut normal_sibling = base_shape(12, Kind::Rect, 0.0, 0.0, 20.0, 40.0);
    normal_sibling.parent = 10;
    normal_sibling.fills = vec![solid_fill(GREEN)];
    pool.upsert(normal_sibling);
    let mut screen_child = base_shape(11, Kind::Rect, 20.0, 0.0, 20.0, 40.0);
    screen_child.parent = 10;
    screen_child.blend_mode = BlendMode::Screen;
    screen_child.fills = vec![solid_fill(RED)];
    pool.upsert(screen_child);
    let mut screen_instance = base_shape(1, Kind::Instance, 0.0, 0.0, 40.0, 40.0);
    screen_instance.instance_variant = Some(10);
    pool.upsert(screen_instance);

    let mut outer_variant = base_shape(20, Kind::Frame, 600.0, 500.0, 40.0, 40.0);
    outer_variant.blend_mode = BlendMode::PassThrough;
    pool.upsert(outer_variant);
    let mut nested_instance = base_shape(21, Kind::Instance, 0.0, 0.0, 40.0, 40.0);
    nested_instance.parent = 20;
    nested_instance.instance_variant = Some(30);
    pool.upsert(nested_instance);
    let mut nested_variant = base_shape(30, Kind::Frame, 700.0, 500.0, 40.0, 40.0);
    nested_variant.blend_mode = BlendMode::PassThrough;
    pool.upsert(nested_variant);
    let mut multiply_child = base_shape(31, Kind::Rect, 0.0, 0.0, 40.0, 40.0);
    multiply_child.parent = 30;
    multiply_child.blend_mode = BlendMode::Multiply;
    multiply_child.fills = vec![solid_fill(GREEN)];
    pool.upsert(multiply_child);
    let mut outer_instance = base_shape(2, Kind::Instance, 50.0, 0.0, 40.0, 40.0);
    outer_instance.instance_variant = Some(20);
    pool.upsert(outer_instance);

    let mut composed_variant = base_shape(40, Kind::Frame, 800.0, 500.0, 40.0, 40.0);
    composed_variant.blend_mode = BlendMode::PassThrough;
    pool.upsert(composed_variant);
    let mut composed_child = base_shape(41, Kind::Rect, 0.0, 0.0, 40.0, 40.0);
    composed_child.parent = 40;
    composed_child.blend_mode = BlendMode::Screen;
    composed_child.fills = vec![solid_fill(RED)];
    pool.upsert(composed_child);
    let mut composed_instance = base_shape(3, Kind::Instance, 100.0, 0.0, 40.0, 40.0);
    composed_instance.opacity = 0.5;
    composed_instance.blend_mode = BlendMode::Multiply;
    composed_instance.instance_variant = Some(40);
    pool.upsert(composed_instance);

    pool.upsert(base_shape(99, Kind::Slice, 0.0, 0.0, 150.0, 40.0));
    let modifiers = Modifiers::new();
    let mut projection =
        EffectSubtreeProjection::build(&pool, &modifiers, pool.roots(), &EmptyTextLayoutProvider)
            .expect("project effective occurrences");
    projection
        .prepare_vector_pdf()
        .expect("link projected variants");
    let (bytes, report) = emit_projected_region_pdf_with_resource_limits(
        &projection,
        projection.roots(),
        150.0,
        40.0,
        &Matrix::default(),
        &NoImages,
        &NoEffects,
        &mut HashMap::new(),
        &projection,
        &mut SkiaTypefaceEmbedder::new(),
        crate::scene::shapes_pool::SCENE_WALK_VISIT_LIMIT,
        usize::MAX,
    )
    .expect("emit projected region");
    assert!(!report.has(DegradationCode::InstanceRasterized));
    assert!(!report.has(DegradationCode::InstanceNotVectorized));

    let pdf = Pdf::new(Arc::new(bytes)).expect("parse projected PDF");
    let pdf_png = render(
        &pdf.pages()[0],
        &RenderCache::new(),
        &InterpreterSettings::default(),
        &RenderSettings {
            x_scale: 3.0,
            y_scale: 3.0,
            width: None,
            height: None,
            bg_color: AlphaColor::<Srgb>::new([1.0, 1.0, 1.0, 1.0]),
        },
    )
    .into_png()
    .expect("render projected PDF");
    let mut surface = surfaces::raster_n32_premul((450, 120)).expect("reference surface");
    paint_export_roots(
        surface.canvas(),
        &pool,
        &modifiers,
        &EmptyImageProvider,
        &EmptyInstanceProvider,
        &EmptyTextLayoutProvider,
        &crate::render::programs::NoPrograms,
        pool.roots(),
        &Matrix::scale((3.0, 3.0)),
        3.0,
        Color::WHITE,
    );
    let reference_png = surface
        .image_snapshot()
        .encode(None, EncodedImageFormat::PNG, Some(100))
        .expect("encode reference")
        .as_bytes()
        .to_vec();
    let (_, _, pdf_rgba) = decode_png(&pdf_png);
    let (_, _, reference_rgba) = decode_png(&reference_png);
    for (label, x) in [
        ("normal sibling", 30),
        ("direct descendant", 90),
        ("nested descendant", 210),
        ("physical composition", 360),
    ] {
        let center = ((60 * 450 + x) * 4) as usize;
        for channel in 0..4 {
            assert!(
                pdf_rgba[center + channel].abs_diff(reference_rgba[center + channel]) <= 4,
                "{label} channel {channel}: PDF={}, raster={}",
                pdf_rgba[center + channel],
                reference_rgba[center + channel],
            );
        }
    }
}

#[test]
fn empty_slice_region_is_a_valid_exact_size_page_without_guide_artwork() {
    let mut pool = ShapesPool::new();
    let mut slice = base_shape(9, Kind::Slice, 0.0, 0.0, 64.0, 37.0);
    // A malformed paint bag makes the guide omission observable: Slice kind,
    // rather than the usual empty bag, must be what excludes it.
    slice.fills = vec![solid_fill(RED)];
    pool.upsert(slice);

    let (bytes, report) = emit_region(&pool, 9, &HashMap::new());
    assert!(is_pdf(&bytes));
    assert!(report.degradations.is_empty());
    let bounds = media_box(&bytes).expect("MediaBox");
    assert!((bounds[2] - bounds[0] - 64.0).abs() < 0.01, "{bounds:?}");
    assert!((bounds[3] - bounds[1] - 37.0).abs() < 0.01, "{bounds:?}");
    assert!(
        !contains(&bytes, b" re\n") && !contains(&bytes, b" m\n"),
        "an empty Slice page must have no guide path in its content stream",
    );
}

#[test]
fn region_walks_all_non_slice_roots_in_scene_order_and_keeps_limitations_reported() {
    let mut pool = ShapesPool::new();
    let mut back = base_shape(1, Kind::Rect, 0.0, 0.0, 80.0, 60.0);
    back.fills = vec![solid_fill(RED)];
    pool.upsert(back);

    let mut effect = base_shape(2, Kind::Rect, 10.0, 10.0, 40.0, 30.0);
    effect.fills = vec![solid_fill(BLUE)];
    effect.effects = vec![Effect {
        program: None,
        kind: EffectKind::DropShadow,
        visible: true,
        blend_mode: BlendMode::Normal,
        rgba: 0x00000080,
        offset: (8.0, 0.0),
        radius: 4.0,
        spread: 0.0,
    }];
    pool.upsert(effect);

    let mut other_guide = base_shape(3, Kind::Slice, 0.0, 0.0, 80.0, 60.0);
    other_guide.fills = vec![solid_fill(BLUE)];
    pool.upsert(other_guide);
    pool.upsert(base_shape(4, Kind::Slice, 0.0, 0.0, 80.0, 60.0));

    let mut islands = HashMap::new();
    islands.insert(
        2,
        RasterIsland {
            rgba: [0u8, 0, 255, 255].repeat(4).into(),
            px_w: 2,
            px_h: 2,
            local_rect: (0.0, 0.0, 40.0, 30.0),
            inner_blend: None,
            limitations: Default::default(),
        },
    );
    let (bytes, report) = emit_region(&pool, 4, &islands);

    assert!(is_pdf(&bytes));
    assert!(contains(&bytes, b"/XObject"), "effect island is emitted");
    assert!(report.has(DegradationCode::EffectRasterized));
    assert_eq!(
        report
            .degradations
            .iter()
            .find(|d| d.code == DegradationCode::EffectRasterized)
            .map(|d| d.node),
        Some(2),
    );
}

#[test]
fn region_keeps_instances_visible_as_reported_raster_islands() {
    let mut pool = ShapesPool::new();
    let mut variant = base_shape(1, Kind::Frame, 200.0, 200.0, 20.0, 20.0);
    variant.fills = vec![solid_fill(RED)];
    pool.upsert(variant);
    let mut instance = base_shape(2, Kind::Instance, 5.0, 5.0, 20.0, 20.0);
    instance.instance_variant = Some(1);
    pool.upsert(instance);
    pool.upsert(base_shape(3, Kind::Slice, 0.0, 0.0, 30.0, 30.0));

    let mut islands = HashMap::new();
    islands.insert(
        2,
        RasterIsland {
            rgba: [255u8, 0, 0, 255].repeat(4).into(),
            px_w: 2,
            px_h: 2,
            local_rect: (0.0, 0.0, 20.0, 20.0),
            inner_blend: None,
            limitations: Default::default(),
        },
    );
    let (bytes, report) = emit_region(&pool, 3, &islands);
    assert!(contains(&bytes, b"/XObject"));
    let outcome = report
        .degradations
        .iter()
        .find(|degradation| degradation.code == DegradationCode::InstanceRasterized)
        .expect("successful instance island is reported as rasterized");
    assert_eq!(outcome.code.status(), DegradationStatus::Rasterized);
    assert!(!report.has(DegradationCode::InstanceNotVectorized));
}
