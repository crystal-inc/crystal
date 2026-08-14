//! Fill / stroke / gradient / clip / image / geometry emit tests + the root-level
//! hard-error and determinism guards.

use std::collections::HashMap;

use skia_safe::Matrix;

use crate::export::pdf::{
    emit_pdf, DegradationCode, NoEffects, NoImages, PdfExportError, PdfImageResolver,
    SkiaTypefaceEmbedder,
};
use crate::scene::modifiers::Modifiers;
use crate::scene::paint_data::{
    BlendMode, Fill, FillRule as SceneFillRule, GradientStop, Paint as ScenePaint, PathData,
    StrokeCap, StrokePosition, SubPath,
};
use crate::scene::shape::Kind;
use crate::scene::shapes_pool::ShapesPool;

use super::{base_shape, contains, emit, is_pdf, media_box, page_and_base, solid_fill, BLUE, RED};

/// A static one-color image resolver for image-node tests.
struct SolidImage {
    rgba: [u8; 4],
    w: u32,
    h: u32,
}
impl PdfImageResolver for SolidImage {
    fn resolve(&self, _asset_id: u32) -> Option<(std::sync::Arc<[u8]>, u32, u32)> {
        Some((
            self.rgba.repeat((self.w * self.h) as usize).into(),
            self.w,
            self.h,
        ))
    }
}

#[test]
fn filled_rect_emits_valid_single_page_pdf_of_the_right_size() {
    let mut pool = ShapesPool::new();
    let mut rect = base_shape(1, Kind::Rect, 10.0, 20.0, 40.0, 30.0);
    rect.fills = vec![solid_fill(RED)];
    pool.upsert(rect);

    let (bytes, report) = emit(&pool, 1).expect("emit");
    assert!(is_pdf(&bytes), "real PDF with %PDF- magic + %%EOF");
    assert!(report.degradations.is_empty(), "solid rect is lossless");

    // Exactly one page, sized to the node box (40 × 30).
    let mb = media_box(&bytes).expect("media box");
    assert!((mb[2] - mb[0] - 40.0).abs() < 0.01, "page width 40, got {mb:?}");
    assert!((mb[3] - mb[1] - 30.0).abs() < 0.01, "page height 30, got {mb:?}");
    // One MediaBox == one page.
    let media_boxes = bytes
        .windows(b"MediaBox".len())
        .filter(|w| *w == b"MediaBox")
        .count();
    assert_eq!(media_boxes, 1, "single page");
}

#[test]
fn linear_gradient_node_emits_a_shading() {
    let mut pool = ShapesPool::new();
    let mut rect = base_shape(1, Kind::Rect, 0.0, 0.0, 100.0, 100.0);
    rect.fills = vec![Fill {
        visible: true,
        blend_mode: BlendMode::Normal,
        opacity: 1.0,
        paint: ScenePaint::Linear {
            stops: vec![
                GradientStop { position: 0.0, rgba: RED },
                GradientStop { position: 1.0, rgba: BLUE },
            ],
            angle: 0.0,
            transform: None,
        },
    }];
    pool.upsert(rect);

    let (bytes, report) = emit(&pool, 1).expect("emit");
    assert!(is_pdf(&bytes));
    assert!(report.degradations.is_empty(), "linear gradient is lossless");
    // A linear gradient serializes as a PDF axial shading (ShadingType 2).
    assert!(
        contains(&bytes, b"Shading"),
        "linear gradient must emit a PDF shading object"
    );
}

#[test]
fn radial_gradient_node_emits_a_shading() {
    let mut pool = ShapesPool::new();
    let mut rect = base_shape(1, Kind::Rect, 0.0, 0.0, 100.0, 100.0);
    rect.fills = vec![Fill {
        visible: true,
        blend_mode: BlendMode::Normal,
        opacity: 1.0,
        paint: ScenePaint::Radial {
            stops: vec![
                GradientStop { position: 0.0, rgba: RED },
                GradientStop { position: 1.0, rgba: BLUE },
            ],
            center: (0.5, 0.5),
            radius: (0.5, 0.5),
            transform: None,
        },
    }];
    pool.upsert(rect);

    let (bytes, _report) = emit(&pool, 1).expect("emit");
    assert!(is_pdf(&bytes));
    assert!(contains(&bytes, b"Shading"), "radial gradient emits a shading");
}

#[test]
fn angular_gradient_flattens_to_solid_and_records_a_degradation() {
    let mut pool = ShapesPool::new();
    let mut rect = base_shape(1, Kind::Rect, 0.0, 0.0, 100.0, 100.0);
    rect.fills = vec![Fill {
        visible: true,
        blend_mode: BlendMode::Normal,
        opacity: 1.0,
        paint: ScenePaint::Angular {
            stops: vec![
                GradientStop { position: 0.0, rgba: RED },
                GradientStop { position: 1.0, rgba: BLUE },
            ],
            center: (0.5, 0.5),
            angle: 0.0,
            transform: None,
        },
    }];
    pool.upsert(rect);

    let (bytes, report) = emit(&pool, 1).expect("emit");
    // Still a valid PDF...
    assert!(is_pdf(&bytes));
    // ...flattened to a solid (no shading emitted)...
    assert!(
        !contains(&bytes, b"Shading"),
        "angular gradient must flatten to a solid, not emit a shading"
    );
    // ...and the degradation is recorded with the stable code, never silent.
    assert!(report.has(DegradationCode::AngularGradientFlattened));
    assert_eq!(
        report.degradations[0].code.code(),
        "angular-gradient-flattened"
    );
    assert_eq!(report.degradations[0].node, 1);
}

#[test]
fn diamond_gradient_flattens_to_solid_and_records_a_degradation() {
    let mut pool = ShapesPool::new();
    let mut rect = base_shape(1, Kind::Rect, 0.0, 0.0, 100.0, 100.0);
    rect.fills = vec![Fill {
        visible: true,
        blend_mode: BlendMode::Normal,
        opacity: 1.0,
        paint: ScenePaint::Diamond {
            stops: vec![
                GradientStop { position: 0.0, rgba: RED },
                GradientStop { position: 1.0, rgba: BLUE },
            ],
            center: (0.5, 0.5),
            radius: (0.5, 0.5),
            transform: None,
        },
    }];
    pool.upsert(rect);

    let (bytes, report) = emit(&pool, 1).expect("emit");
    assert!(is_pdf(&bytes));
    assert!(!contains(&bytes, b"Shading"));
    assert!(report.has(DegradationCode::DiamondGradientFlattened));
    assert_eq!(
        report.degradations[0].code.code(),
        "diamond-gradient-flattened"
    );
}

#[test]
fn clipped_subtree_emits_a_clip_absent_from_the_unclipped_twin() {
    // A clipping frame with a child that overflows it. The clip operator (`W`)
    // appears ONLY in the clipped variant's (uncompressed) content stream —
    // a text-free vector PDF has no other `W`, so its presence/absence is a
    // clean discriminator.
    fn scene(clip: bool) -> ShapesPool {
        let mut pool = ShapesPool::new();
        let mut frame = base_shape(1, Kind::Frame, 0.0, 0.0, 50.0, 50.0);
        frame.clip_content = clip;
        frame.fills = vec![solid_fill(RED)];
        pool.upsert(frame);
        let mut child = base_shape(2, Kind::Rect, 20.0, 20.0, 80.0, 80.0);
        child.parent = 1;
        child.fills = vec![solid_fill(BLUE)];
        pool.upsert(child);
        pool
    }

    let clipped = scene(true);
    let unclipped = scene(false);
    let (clip_bytes, _) = emit(&clipped, 1).expect("clip emit");
    let (plain_bytes, _) = emit(&unclipped, 1).expect("plain emit");

    assert!(is_pdf(&clip_bytes) && is_pdf(&plain_bytes));
    assert!(
        contains(&clip_bytes, b"W"),
        "clip_content must emit a PDF clip operator (W)"
    );
    assert!(
        !contains(&plain_bytes, b"W"),
        "the unclipped twin must NOT emit a clip operator"
    );
}

#[test]
fn ellipse_and_path_nodes_emit_valid_pdfs() {
    // Exercises conic (ellipse) + explicit bezier (path) → krilla conversion.
    let mut pool = ShapesPool::new();
    let mut ellipse = base_shape(1, Kind::Ellipse, 0.0, 0.0, 60.0, 40.0);
    ellipse.fills = vec![solid_fill(RED)];
    pool.upsert(ellipse);
    let (bytes, report) = emit(&pool, 1).expect("ellipse emit");
    assert!(is_pdf(&bytes) && report.degradations.is_empty());

    let mut pool = ShapesPool::new();
    let mut path = base_shape(2, Kind::Path, 0.0, 0.0, 50.0, 50.0);
    path.fills = vec![solid_fill(BLUE)];
    path.path = Some(PathData {
        fill_rule: SceneFillRule::EvenOdd,
        sub_paths: vec![SubPath::new(
            true,
            vec![
                crate::scene::paint_data::PathVertex {
                    x: 0.0,
                    y: 0.0,
                    handle_in: None,
                    handle_out: None,
                    vertex_type: crate::scene::paint_data::VertexType::Straight,
                },
                crate::scene::paint_data::PathVertex {
                    x: 50.0,
                    y: 0.0,
                    handle_in: None,
                    handle_out: None,
                    vertex_type: crate::scene::paint_data::VertexType::Straight,
                },
                crate::scene::paint_data::PathVertex {
                    x: 25.0,
                    y: 50.0,
                    handle_in: None,
                    handle_out: None,
                    vertex_type: crate::scene::paint_data::VertexType::Straight,
                },
            ],
        )],
    });
    pool.upsert(path);
    let (bytes, report) = emit(&pool, 2).expect("path emit");
    assert!(is_pdf(&bytes) && report.degradations.is_empty());
}

#[test]
fn stroke_inside_position_is_approximated_and_recorded() {
    let mut pool = ShapesPool::new();
    let mut rect = base_shape(1, Kind::Rect, 0.0, 0.0, 40.0, 40.0);
    rect.strokes = vec![crate::scene::paint_data::Stroke {
        visible: true,
        blend_mode: BlendMode::Normal,
        position: StrokePosition::Inside,
        cap: StrokeCap::Butt,
        opacity: 1.0,
        width: 4.0,
        dash: vec![],
        dash_phase: 0.0,
        paint: ScenePaint::Solid { rgba: RED },
        border_contour: None,
    }];
    pool.upsert(rect);
    let (bytes, report) = emit(&pool, 1).expect("emit");
    assert!(is_pdf(&bytes));
    assert!(report.has(DegradationCode::StrokeAlignmentApproximated));
}

#[test]
fn image_node_emits_an_image_and_no_degradation_when_resolved() {
    let mut pool = ShapesPool::new();
    let mut img = base_shape(1, Kind::Image, 0.0, 0.0, 20.0, 20.0);
    img.image = Some(crate::scene::paint_data::ImageRef {
        asset_id: 7,
        ..Default::default()
    });
    pool.upsert(img);

    let m = Modifiers::new();
    let (w, h, base) = page_and_base(&pool, 1);
    let resolver = SolidImage {
        rgba: [255, 0, 0, 255],
        w: 2,
        h: 2,
    };
    let (bytes, report) = emit_pdf(
        &pool,
        &m,
        1,
        w,
        h,
        &base,
        &resolver,
        &NoEffects,
        &mut HashMap::new(),
        &mut SkiaTypefaceEmbedder::new(),
    )
    .expect("emit");
    assert!(is_pdf(&bytes));
    assert!(report.degradations.is_empty(), "resolved image is lossless");
    assert!(contains(&bytes, b"Image"), "an image XObject is emitted");
}

#[test]
fn missing_image_asset_records_a_degradation_and_still_emits() {
    let mut pool = ShapesPool::new();
    let mut img = base_shape(1, Kind::Image, 0.0, 0.0, 20.0, 20.0);
    img.image = Some(crate::scene::paint_data::ImageRef {
        asset_id: 7,
        ..Default::default()
    });
    pool.upsert(img);
    let (bytes, report) = emit(&pool, 1).expect("emit");
    assert!(is_pdf(&bytes));
    assert!(report.has(DegradationCode::ImageAssetMissing));
}

#[test]
fn hidden_root_is_a_typed_hard_error() {
    let mut pool = ShapesPool::new();
    let mut rect = base_shape(1, Kind::Rect, 0.0, 0.0, 40.0, 30.0);
    rect.visible = false;
    rect.fills = vec![solid_fill(RED)];
    pool.upsert(rect);
    assert_eq!(emit(&pool, 1), Err(PdfExportError::HiddenRoot));
}

#[test]
fn unknown_root_is_a_typed_hard_error() {
    let pool = ShapesPool::new();
    let m = Modifiers::new();
    assert_eq!(
        emit_pdf(
            &pool,
            &m,
            999,
            10.0,
            10.0,
            &Matrix::default(),
            &NoImages,
            &NoEffects,
            &mut HashMap::new(),
            &mut SkiaTypefaceEmbedder::new(),
        ),
        Err(PdfExportError::UnknownNode)
    );
}

#[test]
fn same_scene_emits_deterministic_bytes() {
    let mut pool = ShapesPool::new();
    let mut frame = base_shape(1, Kind::Frame, 5.0, 5.0, 80.0, 60.0);
    frame.clip_content = true;
    frame.fills = vec![solid_fill(RED)];
    pool.upsert(frame);
    let mut child = base_shape(2, Kind::Ellipse, 10.0, 10.0, 40.0, 30.0);
    child.parent = 1;
    child.fills = vec![Fill {
        visible: true,
        blend_mode: BlendMode::Normal,
        opacity: 1.0,
        paint: ScenePaint::Linear {
            stops: vec![
                GradientStop { position: 0.0, rgba: RED },
                GradientStop { position: 1.0, rgba: BLUE },
            ],
            angle: 45.0,
            transform: None,
        },
    }];
    pool.upsert(child);

    let (a, _) = emit(&pool, 1).expect("emit a");
    let (b, _) = emit(&pool, 1).expect("emit b");
    assert_eq!(a, b, "the same scene must emit byte-identical PDFs");
}
