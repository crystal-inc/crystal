//! Slice-region PDF emitter regressions. These drive real serialized PDF bytes
//! through the public emitter seam: a Slice is the page/crop, while ordered
//! document roots are the artwork.

use std::collections::HashMap;

use skia_safe::Matrix;

use crate::export::pdf::{
    emit_slice_region_pdf, DegradationCode, DegradationStatus, NoImages, RasterIsland,
    SkiaTypefaceEmbedder,
};
use crate::scene::modifiers::Modifiers;
use crate::scene::paint_data::{BlendMode, Effect, EffectKind};
use crate::scene::shape::Kind;
use crate::scene::shapes_pool::ShapesPool;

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
