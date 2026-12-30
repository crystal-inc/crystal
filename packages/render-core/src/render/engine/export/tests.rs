use super::*;

use super::encoded::{admit_resource_id, encode_export};
use crate::export::pdf::effect_island_geometry;
use crate::render::effects::painted_outset_per_side;
use crate::render::paint::{paint_export_roots, paint_export_subtree, try_paint_export_roots};
use skia_safe::{surfaces, Surface};
use skia_safe::{Color, Image};

use crate::render::images::EmptyImageProvider;
use crate::render::instances::EmptyInstanceProvider;
use crate::render::text::EmptyTextLayoutProvider;
use crate::scene::paint_data::{BlendMode, Effect, EffectKind, Fill, Paint as PaintData};
use crate::scene::shape::{Kind, Shape};
use crate::scene::shapes_pool::ShapesPool;

use super::queue::ExportQueue;
use super::request::{AcceptedExport, NodeExportRequest};
use crate::scene::versioned::PinRegistry;

fn accepted_node(registry: &PinRegistry, node_id: u32) -> AcceptedExport {
    AcceptedExport::new(
        ExportRequest::from(NodeExportRequest {
            node_id,
            scale: 1.0,
            format: EXPORT_FORMAT_PNG,
            quality: 100,
            contents_only: true,
            time_s: 0.0,
        }),
        registry.pin(),
        Modifiers::new(),
    )
}

#[test]
fn reverse_order_resource_discovery_is_append_only_and_bounded() {
    const IDS: usize = 100_000;
    let mut ordered = Vec::new();
    let mut seen = std::collections::HashSet::new();
    let mut remaining = IDS * 128;
    for id in (0..u32::try_from(IDS).unwrap()).rev() {
        assert!(admit_resource_id(
            id,
            &mut ordered,
            &mut seen,
            &mut remaining
        ));
    }
    assert_eq!(remaining, 0);
    assert_eq!((ordered.first(), ordered.last()), (Some(&99_999), Some(&0)));
    assert_eq!(seen.len(), IDS);
    assert!(admit_resource_id(
        42,
        &mut ordered,
        &mut seen,
        &mut remaining
    ));
    assert_eq!(ordered.len(), IDS, "duplicates must not spend capacity");
    ordered.sort_unstable();
    assert_eq!((ordered.first(), ordered.last()), (Some(&0), Some(&99_999)));
}

#[test]
fn request_ids_survive_wrap_without_colliding_with_live_or_unconsumed_ids() {
    let registry = PinRegistry::new();
    let mut queue = ExportQueue::<()>::with_next_id_for_test(u32::MAX);
    let max = queue.accept(accepted_node(&registry, 1));
    let zero = queue.accept(accepted_node(&registry, 2));
    assert_eq!((max, zero), (u32::MAX, 0));

    let first = queue.pop_queued().expect("first queued request");
    queue.activate(first.id, ());
    queue.terminalize_active(ExportOutcome::Failed);
    let one = queue.accept(accepted_node(&registry, 3));
    assert_eq!(one, 1, "the allocator must skip every still-addressable id");
    assert_eq!(queue.status(max), ExportStatus::Failed);
}

#[test]
fn statuses_and_outcomes_are_id_addressed_and_consumed_once() {
    let registry = PinRegistry::new();
    let mut queue = ExportQueue::<()>::new();
    let first_id = queue.accept(accepted_node(&registry, 1));
    let second_id = queue.accept(accepted_node(&registry, 2));
    assert_eq!(queue.status(9000), ExportStatus::Unknown);
    assert_eq!(queue.status(first_id), ExportStatus::Queued);
    assert_eq!(queue.status(second_id), ExportStatus::Queued);

    let first = queue.pop_queued().expect("first request");
    queue.activate(first.id, ());
    assert_eq!(queue.status(first_id), ExportStatus::Active);
    queue.terminalize_active(ExportOutcome::Completed(super::RasterExportArtifact {
        bytes: vec![1, 2, 3],
        node_geometry: None,
        effects_omitted: Vec::new(),
        images_omitted: Vec::new(),
    }));
    assert_eq!(queue.status(first_id), ExportStatus::Completed);

    let second = queue.pop_queued().expect("second request");
    queue.activate(second.id, ());
    queue.terminalize_active(ExportOutcome::Rejected);
    assert_eq!(queue.status(second_id), ExportStatus::Rejected);
    assert_eq!(
        queue.take_outcome(second_id),
        Some(ExportOutcome::Rejected),
        "a later id may be taken before an earlier one",
    );
    assert_eq!(
        queue.take_outcome(first_id),
        Some(ExportOutcome::Completed(super::RasterExportArtifact {
            bytes: vec![1, 2, 3],
            node_geometry: None,
            effects_omitted: Vec::new(),
            images_omitted: Vec::new()
        })),
    );
    assert_eq!(queue.take_outcome(first_id), None);
    assert_eq!(queue.take_outcome(second_id), None);
    assert_eq!(queue.take_outcome(9000), None);
}

#[test]
fn resource_failures_keep_their_typed_terminal_status_and_never_carry_bytes() {
    let registry = PinRegistry::new();
    let mut queue = ExportQueue::<()>::new();
    let limited = queue.accept(accepted_node(&registry, 1));
    let cycle = queue.accept(accepted_node(&registry, 2));
    let bytes = queue.accept(accepted_node(&registry, 3));

    let request = queue.pop_queued().unwrap();
    queue.activate(request.id, ());
    queue.terminalize_active(ExportOutcome::ResourceLimit);
    let request = queue.pop_queued().unwrap();
    queue.activate(request.id, ());
    queue.terminalize_active(ExportOutcome::SceneCycle);
    let request = queue.pop_queued().unwrap();
    queue.activate(request.id, ());
    queue.terminalize_active(ExportOutcome::ResourceBytes);

    assert_eq!(queue.status(limited), ExportStatus::ResourceLimit);
    assert_eq!(queue.status(cycle), ExportStatus::SceneCycle);
    assert_eq!(queue.status(bytes), ExportStatus::ResourceBytes);
    assert_eq!(
        queue.take_outcome(limited),
        Some(ExportOutcome::ResourceLimit)
    );
    assert_eq!(queue.take_outcome(cycle), Some(ExportOutcome::SceneCycle));
    assert_eq!(
        queue.take_outcome(bytes),
        Some(ExportOutcome::ResourceBytes)
    );
}

#[test]
fn cancelling_a_queued_or_active_id_never_removes_another_request() {
    let registry = PinRegistry::new();
    let mut queue = ExportQueue::<()>::new();
    let first_id = queue.accept(accepted_node(&registry, 1));
    let middle_id = queue.accept(accepted_node(&registry, 2));
    let last_id = queue.accept(accepted_node(&registry, 3));

    let first = queue.pop_queued().expect("active request");
    queue.activate(first.id, ());
    assert!(queue.cancel(last_id));
    assert_eq!(queue.status(first_id), ExportStatus::Active);
    assert_eq!(queue.status(middle_id), ExportStatus::Queued);
    assert_eq!(queue.status(last_id), ExportStatus::Cancelled);
    assert_eq!(queue.take_outcome(last_id), Some(ExportOutcome::Cancelled));

    assert!(queue.cancel(first_id));
    assert_eq!(queue.take_outcome(first_id), Some(ExportOutcome::Cancelled));
    assert_eq!(queue.pop_queued().expect("middle request").id, middle_id);
    assert!(!queue.cancel(first_id));
    assert!(!queue.cancel(42_424));
}

fn solid_rect(id: u32, x: f32, y: f32, w: f32, h: f32, rgba: u32) -> Shape {
    Shape {
        id,
        parent: ROOT_PARENT,
        kind: Kind::Rect,
        x,
        y,
        w,
        h,
        fills: vec![Fill {
            visible: true,
            blend_mode: BlendMode::Normal,
            opacity: 1.0,
            paint: PaintData::Solid { rgba },
        }],
        ..Shape::default()
    }
}

fn read_px(surface: &mut Surface, x: i32, y: i32) -> [u8; 4] {
    let image = surface.image_snapshot();
    read_image_px(&image, x, y)
}

fn read_image_px(image: &Image, x: i32, y: i32) -> [u8; 4] {
    let info = skia_safe::ImageInfo::new(
        (1, 1),
        skia_safe::ColorType::RGBA8888,
        skia_safe::AlphaType::Unpremul,
        None,
    );
    let mut px = [0u8; 4];
    assert!(image.read_pixels(
        &info,
        &mut px,
        4,
        (x, y),
        skia_safe::image::CachingHint::Allow
    ));
    px
}

fn decoded_slice_asset(
    pool: &ShapesPool,
    slice_id: u32,
    width: i32,
    height: i32,
    format: u32,
) -> Image {
    let modifiers = Modifiers::new();
    let mut surface = surfaces::raster_n32_premul((width, height)).expect("raster surface");
    let base = slice_region_base(pool, &modifiers, slice_id, 1.0).expect("slice crop");
    let clear = if format == EXPORT_FORMAT_JPEG {
        Color::WHITE
    } else {
        Color::TRANSPARENT
    };
    paint_export_roots(
        surface.canvas(),
        pool,
        &modifiers,
        &EmptyImageProvider,
        &EmptyInstanceProvider,
        &EmptyTextLayoutProvider,
        &crate::render::programs::NoPrograms,
        pool.roots(),
        &base,
        1.0,
        clear,
    );
    let bytes = encode_export(&surface.image_snapshot(), None, format, 100).expect("asset bytes");
    Image::from_encoded(skia_safe::Data::new_copy(&bytes)).expect("decode Slice asset")
}

/// The ctx-agnostic export paint core + PNG/JPEG encode, exercised on a CPU
/// raster surface (no GPU context in `cargo test`). Pins: the encoded bytes are
/// a valid PNG whose dimensions are exactly `bounds × scale`, the interior is
/// the fill color, and a JPEG variant carries the JPEG magic. This is the DoD
/// golden/decode assertion for X2 (the GPU `RenderState::export_node` wraps this
/// same core + surface alloc + encode).
#[test]
fn export_paint_produces_png_and_jpeg_of_the_right_size() {
    let mut pool = ShapesPool::new();
    // Opaque red rect, no stroke/effect → painted_outset 0 → bounds == box.
    pool.upsert(solid_rect(1, 10.0, 20.0, 40.0, 30.0, 0xFF0000FF));
    let modifiers = Modifiers::new();

    let (ox, oy, w, h) =
        export_bounds(&pool, &modifiers, &EmptyTextLayoutProvider, 1, true).expect("bounds");
    assert_eq!((w, h), (40.0, 30.0));
    let scale = 2.0;
    let (dw, dh) = export_device_size(w, h, scale).expect("device size");
    assert_eq!((dw, dh), (80, 60));

    let mut surface = surfaces::raster_n32_premul((dw, dh)).expect("raster surface");
    let base = Matrix::scale((scale, scale))
        * Matrix::translate((-ox, -oy))
        * parent_world_matrix(&pool, &modifiers, 1);
    paint_export_subtree(
        surface.canvas(),
        &pool,
        &modifiers,
        &EmptyImageProvider,
        &EmptyInstanceProvider,
        &EmptyTextLayoutProvider,
        &crate::render::programs::NoPrograms,
        1,
        &base,
        scale,
        Color::TRANSPARENT,
    );

    let image = surface.image_snapshot();
    assert_eq!((image.width(), image.height()), (80, 60));
    // Interior pixel is the red fill (center of the 80×60 surface).
    let px = read_px(&mut surface, 40, 30);
    assert_eq!(&px[0..3], &[255, 0, 0], "interior is the red fill");

    // PNG magic + right size via the encode helper (format 0).
    let png = encode_export(&image, None, EXPORT_FORMAT_PNG, 100).expect("png bytes");
    assert_eq!(&png[1..4], b"PNG");
    let decoded = Image::from_encoded(skia_safe::Data::new_copy(&png)).expect("decode png");
    assert_eq!((decoded.width(), decoded.height()), (80, 60));

    // JPEG magic (format 1). Alpha is flattened at bake time via the clear color.
    let jpg = encode_export(&image, None, EXPORT_FORMAT_JPEG, 90).expect("jpeg bytes");
    assert_eq!(&jpg[0..2], &[0xFF, 0xD8], "jpeg SOI magic");
}

#[test]
fn raster_export_paint_rejects_a_cycle_instead_of_encoding_partial_pixels() {
    let mut pool = ShapesPool::new();
    pool.upsert(Shape {
        id: 1,
        parent: 2,
        kind: Kind::Frame,
        visible: true,
        w: 20.0,
        h: 20.0,
        ..Shape::default()
    });
    pool.upsert(Shape {
        id: 2,
        parent: 1,
        kind: Kind::Frame,
        visible: true,
        w: 20.0,
        h: 20.0,
        ..Shape::default()
    });
    let mut surface = surfaces::raster_n32_premul((20, 20)).expect("raster surface");

    let result = try_paint_export_roots(
        surface.canvas(),
        &pool,
        &Modifiers::new(),
        &EmptyImageProvider,
        &EmptyInstanceProvider,
        &EmptyTextLayoutProvider,
        &crate::render::programs::NoPrograms,
        &[1],
        &Matrix::new_identity(),
        1.0,
        Color::TRANSPARENT,
    );

    assert_eq!(result, Err(crate::render::paint::PaintWalkError::Cycle));
}

#[test]
fn region_roots_share_one_clear_and_empty_regions_encode_their_own_background() {
    let mut pool = ShapesPool::new();
    // Ordered roots must both remain visible; a clear per root would erase red.
    pool.upsert(solid_rect(1, 0.0, 0.0, 10.0, 10.0, 0xFF0000FF));
    pool.upsert(solid_rect(2, 20.0, 0.0, 10.0, 10.0, 0x0000FFFF));
    let modifiers = Modifiers::new();
    let mut surface = surfaces::raster_n32_premul((40, 20)).expect("raster surface");
    let base = Matrix::translate((5.0, 3.0)) * Matrix::scale((1.0, 1.0));
    paint_export_roots(
        surface.canvas(),
        &pool,
        &modifiers,
        &EmptyImageProvider,
        &EmptyInstanceProvider,
        &EmptyTextLayoutProvider,
        &crate::render::programs::NoPrograms,
        pool.roots(),
        &base,
        1.0,
        Color::from_rgb(12, 34, 56),
    );
    assert_eq!(&read_px(&mut surface, 10, 8)[0..3], &[255, 0, 0]);
    assert_eq!(&read_px(&mut surface, 30, 8)[0..3], &[0, 0, 255]);
    assert_eq!(&read_px(&mut surface, 0, 0)[0..3], &[12, 34, 56]);

    pool.clear();
    assert!(pool.roots().is_empty());
    paint_export_roots(
        surface.canvas(),
        &pool,
        &modifiers,
        &EmptyImageProvider,
        &EmptyInstanceProvider,
        &EmptyTextLayoutProvider,
        &crate::render::programs::NoPrograms,
        pool.roots(),
        &Matrix::default(),
        1.0,
        Color::from_rgb(7, 8, 9),
    );
    let png =
        encode_export(&surface.image_snapshot(), None, EXPORT_FORMAT_PNG, 100).expect("png bytes");
    assert_eq!(&png[1..4], b"PNG");
    for (x, y) in [(4, 3), (10, 8), (30, 8)] {
        assert_eq!(&read_px(&mut surface, x, y)[0..3], &[7, 8, 9]);
    }
}

#[test]
fn slice_region_composes_the_scene_then_crops_without_painting_its_guide() {
    let mut pool = ShapesPool::new();
    // Root order: red below the Slice, blue above it. Both content nodes are
    // unrelated to the Slice and must contribute in ordinary document order.
    pool.upsert(solid_rect(1, 15.0, 5.0, 10.0, 20.0, 0xFF0000FF));
    let mut slice = Shape {
        id: 2,
        parent: ROOT_PARENT,
        kind: Kind::Slice,
        x: 10.0,
        y: 10.0,
        w: 20.0,
        h: 10.0,
        rotation: 90.0,
        ..Shape::default()
    };
    // Defend against malformed paint data: a Slice guide still owns no pixels.
    slice.fills = vec![Fill {
        visible: true,
        blend_mode: BlendMode::Normal,
        opacity: 1.0,
        paint: PaintData::Solid { rgba: 0x00FF00FF },
    }];
    pool.upsert(slice);
    pool.upsert(solid_rect(3, 15.0, 15.0, 10.0, 10.0, 0x0000FFFF));

    let modifiers = Modifiers::new();
    let mut surface = surfaces::raster_n32_premul((20, 10)).expect("raster surface");
    let base = slice_region_base(&pool, &modifiers, 2, 1.0).expect("slice crop");
    paint_export_roots(
        surface.canvas(),
        &pool,
        &modifiers,
        &EmptyImageProvider,
        &EmptyInstanceProvider,
        &EmptyTextLayoutProvider,
        &crate::render::programs::NoPrograms,
        pool.roots(),
        &base,
        1.0,
        Color::TRANSPARENT,
    );

    let png =
        encode_export(&surface.image_snapshot(), None, EXPORT_FORMAT_PNG, 100).expect("png bytes");
    let decoded = Image::from_encoded(skia_safe::Data::new_copy(&png)).expect("decode png");
    assert_eq!((decoded.width(), decoded.height()), (20, 10));
    assert_eq!(&read_image_px(&decoded, 10, 5)[0..3], &[0, 0, 255]);
    assert_eq!(
        &read_image_px(&decoded, 1, 5)[0..3],
        &[255, 0, 0],
        "content outside the blue node remains the lower red root, never the green Slice guide",
    );
}

#[test]
fn decoded_slice_png_preserves_nested_transforms_hidden_ancestors_and_frame_clipping() {
    let mut pool = ShapesPool::new();
    pool.upsert(Shape {
        id: 1,
        parent: ROOT_PARENT,
        kind: Kind::Frame,
        x: 10.0,
        y: 5.0,
        w: 20.0,
        h: 20.0,
        rotation: 90.0,
        clip_content: true,
        ..Shape::default()
    });
    let mut transformed = solid_rect(2, 0.0, 0.0, 10.0, 10.0, 0xFF0000FF);
    transformed.parent = 1;
    pool.upsert(transformed);
    let mut clipped = solid_rect(3, 15.0, 0.0, 10.0, 10.0, 0x00FF00FF);
    clipped.parent = 1;
    pool.upsert(clipped);
    pool.upsert(Shape {
        id: 4,
        parent: ROOT_PARENT,
        kind: Kind::Frame,
        x: 0.0,
        y: 0.0,
        w: 10.0,
        h: 10.0,
        visible: false,
        ..Shape::default()
    });
    let mut hidden = solid_rect(5, 0.0, 0.0, 10.0, 10.0, 0x0000FFFF);
    hidden.parent = 4;
    pool.upsert(hidden);
    pool.upsert(Shape {
        id: 9,
        parent: ROOT_PARENT,
        kind: Kind::Slice,
        w: 40.0,
        h: 30.0,
        ..Shape::default()
    });

    let image = decoded_slice_asset(&pool, 9, 40, 30, EXPORT_FORMAT_PNG);
    assert_eq!(&read_image_px(&image, 25, 10)[0..3], &[255, 0, 0]);
    assert_eq!(&read_image_px(&image, 25, 22)[0..3], &[0, 255, 0]);
    assert_eq!(
        read_image_px(&image, 25, 27)[3],
        0,
        "rotated frame clips overflow"
    );
    assert_eq!(
        read_image_px(&image, 2, 2)[3],
        0,
        "hidden ancestor hides its subtree"
    );
}

#[test]
fn decoded_slice_png_and_jpg_preserve_ancestor_opacity_and_blending() {
    let mut pool = ShapesPool::new();
    pool.upsert(solid_rect(1, 0.0, 0.0, 30.0, 10.0, 0xFF0000FF));
    pool.upsert(Shape {
        id: 2,
        parent: ROOT_PARENT,
        kind: Kind::Frame,
        w: 10.0,
        h: 10.0,
        opacity: 0.5,
        blend_mode: BlendMode::PassThrough,
        ..Shape::default()
    });
    let mut faded = solid_rect(3, 0.0, 0.0, 10.0, 10.0, 0x0000FFFF);
    faded.parent = 2;
    pool.upsert(faded);
    pool.upsert(Shape {
        id: 4,
        parent: ROOT_PARENT,
        kind: Kind::Frame,
        x: 10.0,
        w: 10.0,
        h: 10.0,
        blend_mode: BlendMode::Multiply,
        ..Shape::default()
    });
    let mut multiplied = solid_rect(5, 0.0, 0.0, 10.0, 10.0, 0x00FF00FF);
    multiplied.parent = 4;
    pool.upsert(multiplied);
    pool.upsert(Shape {
        id: 9,
        parent: ROOT_PARENT,
        kind: Kind::Slice,
        w: 30.0,
        h: 10.0,
        ..Shape::default()
    });

    for format in [EXPORT_FORMAT_PNG, EXPORT_FORMAT_JPEG] {
        let image = decoded_slice_asset(&pool, 9, 30, 10, format);
        let faded = read_image_px(&image, 5, 5);
        assert!(
            (90..=165).contains(&faded[0]) && (90..=165).contains(&faded[2]),
            "half-opacity blue over red stays purple after decode: {faded:?}"
        );
        let multiplied = read_image_px(&image, 15, 5);
        assert!(
            multiplied[0] < 35 && multiplied[1] < 35 && multiplied[2] < 35,
            "green multiplied over red stays black after decode: {multiplied:?}"
        );
    }
}

#[test]
fn decoded_slice_png_resolves_instances_inline_in_the_region() {
    let mut pool = ShapesPool::new();
    let mut variant = solid_rect(10, 1000.0, 1000.0, 12.0, 8.0, 0x00FF00FF);
    variant.kind = Kind::Frame;
    pool.upsert(variant);
    pool.upsert(Shape {
        id: 11,
        parent: ROOT_PARENT,
        kind: Kind::Instance,
        x: 5.0,
        y: 6.0,
        w: 12.0,
        h: 8.0,
        instance_variant: Some(10),
        ..Shape::default()
    });
    pool.upsert(Shape {
        id: 19,
        parent: ROOT_PARENT,
        kind: Kind::Slice,
        w: 24.0,
        h: 20.0,
        ..Shape::default()
    });

    let image = decoded_slice_asset(&pool, 19, 24, 20, EXPORT_FORMAT_PNG);
    assert_eq!(&read_image_px(&image, 11, 10)[0..3], &[0, 255, 0]);
}

#[test]
fn decoded_slice_png_keeps_an_outside_sources_shadow_then_crops_its_exit() {
    let mut pool = ShapesPool::new();
    let mut outside = solid_rect(1, -20.0, 4.0, 10.0, 12.0, 0xFF0000FF);
    outside.effects = vec![Effect {
        program: None,
        kind: EffectKind::DropShadow,
        visible: true,
        blend_mode: BlendMode::Normal,
        rgba: 0x000000FF,
        offset: (22.0, 0.0),
        radius: 4.0,
        spread: 4.0,
    }];
    pool.upsert(outside);
    pool.upsert(Shape {
        id: 9,
        parent: ROOT_PARENT,
        kind: Kind::Slice,
        w: 16.0,
        h: 20.0,
        ..Shape::default()
    });

    let image = decoded_slice_asset(&pool, 9, 16, 20, EXPORT_FORMAT_PNG);
    assert_eq!(
        (image.width(), image.height()),
        (16, 20),
        "surface is the final crop"
    );
    let entering_shadow = read_image_px(&image, 4, 10);
    assert!(
        entering_shadow[3] > 0,
        "outside source shadow enters the Slice: {entering_shadow:?}"
    );
    let exiting_shadow = read_image_px(&image, 15, 0);
    assert!(
        exiting_shadow[3] > 0,
        "the shadow reaches the final crop edge before pixels beyond it are discarded: {exiting_shadow:?}"
    );
}

#[test]
fn unknown_format_code_encodes_to_none() {
    assert!(export_encoded_format(EXPORT_FORMAT_PNG).is_some());
    assert!(export_encoded_format(EXPORT_FORMAT_JPEG).is_some());
    assert!(
        export_encoded_format(EXPORT_FORMAT_RGBA).is_none(),
        "raw RGBA has no encoder"
    );
    assert!(
        export_encoded_format(99).is_none(),
        "unknown format → None (never-silent)"
    );
    assert!(raster_export_format_supported(EXPORT_FORMAT_RGBA));
    assert!(!raster_export_format_supported(3));
    assert!(!raster_export_format_supported(99));
}

#[test]
fn over_cap_and_degenerate_sizes_are_rejected() {
    // 100×50 at scale 100 → 10000×5000 device, over the 4096 cap → None.
    assert!(export_device_size(100.0, 50.0, 100.0).is_none());
    // Non-positive scale collapses to 0 device px → None.
    assert!(export_device_size(100.0, 50.0, 0.0).is_none());
    // A right-at-cap size is accepted; one past it is not.
    assert!(export_device_size(4096.0, 10.0, 1.0).is_some());
    assert!(export_device_size(4097.0, 10.0, 1.0).is_none());
}

#[test]
fn region_geometry_rejects_finite_values_that_overflow_the_device_transform() {
    let valid = RegionExportRequest {
        viewport_x: 2.0,
        viewport_y: 3.0,
        scale: 1.5,
        width: 20.0,
        height: 10.0,
        dpr: 2.0,
        background_rgb: 0x00fa_fafa,
    };
    assert!(region_export_geometry(valid).is_some());

    for request in [
        RegionExportRequest {
            scale: f32::MAX,
            ..valid
        },
        RegionExportRequest {
            viewport_x: f32::MAX,
            ..valid
        },
        RegionExportRequest {
            viewport_y: f32::MAX,
            ..valid
        },
        RegionExportRequest {
            width: f32::MAX,
            ..valid
        },
        RegionExportRequest {
            height: f32::MAX,
            ..valid
        },
    ] {
        assert!(region_export_geometry(request).is_none());
    }
}

/// Task 5.5: the effect-island BAKE core (CPU, no GPU/metal). A drop-shadow
/// rect's isolated subtree, baked through the SAME `paint_export_subtree` +
/// `effect_island_geometry` recipe `bake_effect_islands` uses, must carry BOTH
/// the fill AND the baked shadow, proving effects bake IN (reused, not
/// reimplemented), over the MINIMAL box+outset region.
#[test]
fn effect_island_bakes_the_drop_shadow_into_an_isolated_raster() {
    let mut pool = ShapesPool::new();
    let mut rect = solid_rect(1, 100.0, 100.0, 40.0, 40.0, 0xFF0000FF);
    rect.effects = vec![Effect {
        program: None,
        kind: EffectKind::DropShadow,
        visible: true,
        blend_mode: BlendMode::Normal,
        rgba: 0x000000FF,
        offset: (0.0, 0.0),
        radius: 20.0,
        spread: 6.0,
    }];
    pool.upsert(rect);
    let modifiers = Modifiers::new();

    let shape = pool.get(1).unwrap();
    let eff = modifiers.effective_local(shape);
    let reach = painted_outset_per_side(shape);
    let local = local_matrix(&eff);
    let scale = 2.0;
    let geo = effect_island_geometry(eff.w, eff.h, reach, &local, scale).expect("island geometry");
    // MINIMAL region: box (40) + per-side reach, not the whole scene.
    assert!((geo.local_rect.2 - (40.0 + reach[0] + reach[2])).abs() < 1e-3);

    let mut surface = surfaces::raster_n32_premul((geo.dev_w, geo.dev_h)).expect("raster surface");
    paint_export_subtree(
        surface.canvas(),
        &pool,
        &modifiers,
        &EmptyImageProvider,
        &EmptyInstanceProvider,
        &EmptyTextLayoutProvider,
        &crate::render::programs::NoPrograms,
        1,
        &geo.base,
        scale,
        Color::TRANSPARENT,
    );

    // Center of the island = the rect fill.
    let center = read_px(&mut surface, geo.dev_w / 2, geo.dev_h / 2);
    assert_eq!(
        &center[0..3],
        &[255, 0, 0],
        "island center is the rect fill"
    );
    assert_eq!(center[3], 255, "fill is opaque");

    // A pixel just OUTSIDE the rect box (the top-left reach margin), still INSIDE
    // the island, carries the baked drop shadow: the effect is IN the island, not
    // dropped. The box's device left/top edge is `reach × scale`; sample a few px
    // inside that margin where the (spread-dilated) shadow is strong.
    let margin = ((reach[0].min(reach[1]) * scale) as i32 - 4).max(1);
    let shadow = read_px(&mut surface, margin, margin);
    assert!(
        shadow[3] > 0,
        "the reach margin carries the baked drop shadow (alpha > 0), got {shadow:?}"
    );
}

#[test]
fn bounds_none_for_unknown_id_and_degenerate_box() {
    let mut pool = ShapesPool::new();
    pool.upsert(solid_rect(1, 0.0, 0.0, 0.0, 0.0, 0xFF0000FF)); // zero-size
    let modifiers = Modifiers::new();
    assert!(
        export_bounds(&pool, &modifiers, &EmptyTextLayoutProvider, 1, true).is_none(),
        "degenerate box → None"
    );
    assert!(
        export_bounds(&pool, &modifiers, &EmptyTextLayoutProvider, 999, true).is_none(),
        "unknown id → None"
    );
}

#[test]
fn contents_only_false_expands_to_the_subtree_visual_union() {
    let mut pool = ShapesPool::new();
    let mut root = solid_rect(1, 10.0, 20.0, 40.0, 30.0, 0xFF0000FF);
    root.kind = Kind::Frame;
    pool.upsert(root);
    let mut child = solid_rect(2, 35.0, 5.0, 30.0, 10.0, 0x00FF00FF);
    child.parent = 1;
    pool.upsert(child);
    let modifiers = Modifiers::new();

    assert_eq!(
        export_bounds(&pool, &modifiers, &EmptyTextLayoutProvider, 1, true),
        Some((10.0, 20.0, 40.0, 30.0))
    );
    assert_eq!(
        export_bounds(&pool, &modifiers, &EmptyTextLayoutProvider, 1, false),
        Some((10.0, 20.0, 65.0, 30.0))
    );
}

#[test]
fn overflow_export_prunes_hidden_subtrees_and_keeps_the_requested_root_box() {
    let mut pool = ShapesPool::new();
    let mut root = solid_rect(1, 0., 0., 100., 100., 0xffffffff);
    root.kind = Kind::Frame;
    pool.upsert(root);
    let mut hidden = solid_rect(2, 25000., 0., 30., 10., 0xff0000ff);
    hidden.parent = 1;
    hidden.kind = Kind::Frame;
    hidden.visible = false;
    pool.upsert(hidden);
    let mut leaf = solid_rect(3, 1000., 0., 30., 10., 0x00ff00ff);
    leaf.parent = 2;
    pool.upsert(leaf);

    let geometry = |id, contents_only| {
        compute_node_export_geometry(
            &pool,
            &Modifiers::new(),
            &EmptyTextLayoutProvider,
            id,
            1.,
            contents_only,
        )
    };
    for contents_only in [true, false] {
        assert_eq!(geometry(1, contents_only), Some((0, 0, 100, 100)));
        // A direct raster export of a hidden root still has a transparent canvas.
        assert_eq!(geometry(2, contents_only), Some((25000, 0, 30, 10)));
    }
}

#[test]
fn directional_export_keeps_instance_overflow_inside_a_wide_frame() {
    let mut pool = ShapesPool::new();
    let mut frame = solid_rect(1, 0., 0., 3000., 100., 0xFFFFFFFF);
    frame.kind = Kind::Frame;
    pool.upsert(frame);
    let mut variant = solid_rect(2, 500., 300., 100., 100., 0xFFFFFFFF);
    variant.kind = Kind::Frame;
    pool.upsert(variant);
    let mut child = solid_rect(3, 2500., 0., 100., 100., 0xFFFFFFFF);
    child.parent = 2;
    pool.upsert(child);
    pool.upsert(Shape {
        id: 4,
        parent: 1,
        kind: Kind::Instance,
        instance_variant: Some(2),
        w: 100.,
        h: 100.,
        ..Default::default()
    });

    let bounds = |id, contents_only| {
        compute_node_export_geometry(
            &pool,
            &Modifiers::new(),
            &EmptyTextLayoutProvider,
            id,
            1.,
            contents_only,
        )
    };
    assert_eq!(bounds(1, false), Some((0, 0, 3000, 100)));
    assert_eq!(bounds(4, false), Some((0, 0, 2600, 100)));
    assert_eq!(bounds(4, true), Some((0, 0, 100, 100)));

    // Resizing the occurrence changes its own box, while its variant still
    // paints at natural size. The footprint must use the same effective box.
    let mut resized = Modifiers::new();
    resized.set_box(4, 0., 0., 50., 50., 0., 0., false);
    assert_eq!(
        compute_node_export_geometry(&pool, &resized, &EmptyTextLayoutProvider, 4, 1., false),
        Some((0, 0, 2600, 100))
    );
}

#[test]
fn directional_export_rotates_instance_overflow_and_its_child_shadow() {
    let mut pool = ShapesPool::new();
    let mut variant = solid_rect(1, 500., 300., 100., 100., 0xFFFFFFFF);
    variant.kind = Kind::Frame;
    pool.upsert(variant);
    let mut child = solid_rect(2, 150., 30., 20., 20., 0xFFFFFFFF);
    child.parent = 1;
    child.effects.push(Effect {
        kind: EffectKind::DropShadow,
        offset: (50., 0.),
        radius: 0.,
        spread: 0.,
        visible: true,
        rgba: 0x000000FF,
        blend_mode: BlendMode::Normal,
        program: None,
    });
    pool.upsert(child);
    pool.upsert(Shape {
        id: 3,
        parent: ROOT_PARENT,
        kind: Kind::Instance,
        instance_variant: Some(1),
        x: 200.,
        y: 300.,
        w: 100.,
        h: 100.,
        rotation: 90.,
        ..Default::default()
    });

    // Local [0, 220] × [0, 100] rotates clockwise about the instance center.
    let bounds =
        export_bounds(&pool, &Modifiers::new(), &EmptyTextLayoutProvider, 3, false).unwrap();
    for (actual, expected) in [bounds.0, bounds.1, bounds.2, bounds.3]
        .into_iter()
        .zip([200., 300., 100., 220.])
    {
        assert!(
            (actual - expected).abs() < 0.001,
            "unexpected bounds {bounds:?}"
        );
    }
}

fn rotated_stroked_rect(x: f32) -> Shape {
    use crate::scene::paint_data::{Stroke, StrokeCap, StrokePosition};

    let mut rect = solid_rect(1, x, 100., 100., 100., 0xFF0000FF);
    rect.rotation = 45.;
    rect.strokes.push(Stroke {
        visible: true,
        blend_mode: BlendMode::Normal,
        position: StrokePosition::Outside,
        cap: StrokeCap::Butt,
        opacity: 1.,
        width: 20.,
        dash: vec![],
        dash_phase: 0.,
        paint: PaintData::Solid { rgba: 0x0000FFFF },
        border_contour: None,
    });
    rect
}

#[test]
fn export_framing_contains_the_painted_corners_of_a_rotated_outside_stroke() {
    let mut pool = ShapesPool::new();
    pool.upsert(rotated_stroked_rect(100.));
    let modifiers = Modifiers::new();
    // The full painter, on a roomy surface, is the independent reference.
    let mut reference = surfaces::raster_n32_premul((300, 300)).unwrap();
    paint_export_subtree(
        reference.canvas(),
        &pool,
        &modifiers,
        &EmptyImageProvider,
        &EmptyInstanceProvider,
        &EmptyTextLayoutProvider,
        &crate::render::programs::NoPrograms,
        1,
        &Matrix::default(),
        1.,
        Color::TRANSPARENT,
    );
    let tips = [(54, 150), (245, 150), (150, 54), (150, 245)];
    for (x, y) in tips {
        assert_eq!(read_px(&mut reference, x, y), [0, 0, 255, 255]);
    }
    for contents_only in [true, false] {
        let (left, top, width, height) = compute_node_export_geometry(
            &pool,
            &modifiers,
            &EmptyTextLayoutProvider,
            1,
            1.,
            contents_only,
        )
        .unwrap();
        for (x, y) in tips {
            assert!(
                (left..left + width).contains(&x) && (top..top + height).contains(&y),
                "painted pixel ({x}, {y}) outside export ({left}, {top}, {width}, {height})",
            );
        }
    }
}

#[test]
fn visible_resource_priority_includes_the_tile_touched_by_a_rotated_stroke() {
    use crate::scene::paint_data::{ImageFit, ImageRef};

    // Move the blue tip from x=54 to x=508. The visible-resource pass must still admit
    // the node for tile 0, even though its unstroked body begins on tile 1.
    let mut pool = ShapesPool::new();
    let mut image_stroke = rotated_stroked_rect(554.);
    image_stroke.strokes[0].paint = PaintData::Image {
        image: ImageRef {
            asset_id: 7,
            fit: ImageFit::Fill,
            adjust: None,
            crop: None,
            tile_scale: None,
            pixelated: false,
        },
    };
    pool.upsert(image_stroke);
    let tile = crate::tiles::grid::TileRange {
        min_col: 0,
        max_col: 0,
        min_row: 0,
        max_row: 0,
    };
    assert!(super::super::snapshot_variants::node_overlaps_range(
        &pool,
        &Modifiers::new(),
        1,
        tile,
        &EmptyTextLayoutProvider,
        1.,
        1.,
    ));
}

/// GAP 2: variant snapshot base matrix (export). An instance renders its
/// variant; export paints it INLINE (no viewport snapshots: empty instance
/// provider), so the inline fallback's base matrix MUST cancel the variant's
/// stored `(x, y)` and land it at the instance's SCALED origin. A wrong base
/// matrix paints the far-away variant off the export surface → a blank center.
/// Headless (raster surface, solid-fill variant frame: no GPU/text needed).
/// Fixed by `82c3df10` (export → inline variant painting); this locks the
/// variant-position invariant against regression at a non-1 scale + offset.
#[test]
fn export_paints_instance_variant_at_scaled_origin_via_inline_base_matrix() {
    let mut pool = ShapesPool::new();
    // Variant frame FAR from the origin, opaque green fill.
    let mut variant = solid_rect(10, 1000.0, 1000.0, 300.0, 40.0, 0x00FF00FF);
    variant.kind = Kind::Frame;
    pool.upsert(variant);
    // Instance at a non-origin position pointing at the variant.
    pool.upsert(Shape {
        id: 20,
        parent: ROOT_PARENT,
        kind: Kind::Instance,
        x: 400.0,
        y: 250.0,
        w: 300.0,
        h: 40.0,
        instance_variant: Some(10),
        ..Shape::default()
    });
    let modifiers = Modifiers::new();

    // Export bounds = the instance's OWN world box (contents-only), never the
    // variant's far-away box.
    let (ox, oy, w, h) =
        export_bounds(&pool, &modifiers, &EmptyTextLayoutProvider, 20, true).expect("bounds");
    assert_eq!((ox, oy, w, h), (400.0, 250.0, 300.0, 40.0));
    let scale = 2.0;
    let (dw, dh) = export_device_size(w, h, scale).expect("device size");
    assert_eq!((dw, dh), (600, 80));

    let mut surface = surfaces::raster_n32_premul((dw, dh)).expect("raster surface");
    let base = Matrix::scale((scale, scale))
        * Matrix::translate((-ox, -oy))
        * parent_world_matrix(&pool, &modifiers, 20);
    paint_export_subtree(
        surface.canvas(),
        &pool,
        &modifiers,
        &EmptyImageProvider,
        // Empty instance provider ⇒ the walk takes the INLINE fallback (no
        // snapshot), exercising the inline base matrix: the export path.
        &EmptyInstanceProvider,
        &EmptyTextLayoutProvider,
        &crate::render::programs::NoPrograms,
        20,
        &base,
        scale,
        Color::TRANSPARENT,
    );

    // The variant's green fill lands at the scaled instance origin (center of
    // the 600×80 surface). A wrong base matrix → the far variant paints
    // off-surface → a transparent center (the regression this guards).
    let px = read_px(&mut surface, 300, 40);
    assert_eq!(
        &px[0..3],
        &[0, 255, 0],
        "inline variant fill lands at the instance's scaled export origin"
    );
}

/// GAP 4: `contents_only = false` must union the WHOLE subtree's VISUAL
/// bounds, so a child whose DROP SHADOW (an EFFECT, not geometry) reaches past
/// the parent frame's own box isn't clipped away. The existing
/// `contents_only_false_expands_to_the_subtree_visual_union` covers a
/// geometrically-overflowing child; this pins the EFFECT-reach case. Fixed in
/// `82c3df10` (per-node `world_aabb.outset(painted_outset)` union); the union
/// is computed here from the same primitives (no hardcoded blur-reach magic).
#[test]
fn contents_only_false_unions_a_child_drop_shadow_reaching_past_the_frame() {
    let mut pool = ShapesPool::new();
    // Root frame, no effects → its own painted reach is 0.
    let mut frame = solid_rect(1, 0.0, 0.0, 100.0, 100.0, 0xFF0000FF);
    frame.kind = Kind::Frame;
    pool.upsert(frame);
    // Child fully INSIDE the frame box, but with a big drop shadow whose
    // spread alone (60) guarantees its reach spills past the frame on every
    // side: independent of the exact blur-write-reach formula.
    pool.upsert(Shape {
        id: 2,
        parent: 1,
        kind: Kind::Rect,
        x: 30.0,
        y: 40.0,
        w: 20.0,
        h: 20.0,
        effects: vec![Effect {
            program: None,
            kind: EffectKind::DropShadow,
            visible: true,
            blend_mode: BlendMode::Normal,
            rgba: 0x000000FF,
            offset: (0.0, 0.0),
            radius: 40.0,
            spread: 60.0,
        }],
        ..Shape::default()
    });
    let modifiers = Modifiers::new();

    // contents-only clips to the frame's OWN box: the child's shadow is out.
    assert_eq!(
        export_bounds(&pool, &modifiers, &EmptyTextLayoutProvider, 1, true),
        Some((0.0, 0.0, 100.0, 100.0))
    );

    // The child's VISUAL bounds = its world AABB inflated by its painted reach
    // (drop-shadow spread + blur), computed with the SAME helper export uses.
    let frame_box = pool.world_aabb(1, &modifiers).expect("frame aabb");
    let child_reach = crate::render::effects::painted_outset(pool.get(2).expect("child"));
    let child_visual = pool
        .world_aabb(2, &modifiers)
        .expect("child aabb")
        .outset(child_reach);

    let exp_l = frame_box.x.min(child_visual.x);
    let exp_t = frame_box.y.min(child_visual.y);
    let exp_r = (frame_box.x + frame_box.w).max(child_visual.x + child_visual.w);
    let exp_b = (frame_box.y + frame_box.h).max(child_visual.y + child_visual.h);

    // The union equals frame ∪ child-visual: the shadow reach is included.
    assert_eq!(
        export_bounds(&pool, &modifiers, &EmptyTextLayoutProvider, 1, false),
        Some((exp_l, exp_t, exp_r - exp_l, exp_b - exp_t))
    );

    // …and it strictly expands past the frame on every side because of the
    // EFFECT reach (not geometry): the clip this gap forbids would drop it.
    assert!(
        exp_l < frame_box.x,
        "shadow expands the union left past the frame"
    );
    assert!(
        exp_t < frame_box.y,
        "shadow expands the union top past the frame"
    );
    assert!(
        exp_r > frame_box.x + frame_box.w,
        "shadow expands the union right past the frame"
    );
    assert!(
        exp_b > frame_box.y + frame_box.h,
        "shadow expands the union bottom past the frame"
    );
}

/// GAP 3: native WIDTH/HEIGHT constraints. The wasm host
/// (`wasm_api::export_node`) and the native host (`native_api` `Msg::ExportNode`)
/// BOTH route through `RenderState::export_node` → this ONE `export_device_size`,
/// so the device dimensions, the `MAX_EXPORT_PX` cap, the `ceil` rounding, and
/// the `scale`/DPR multiplier can never diverge between hosts. Already
/// single-sourced (native `contents_only` threaded in `82c3df10`); this pins
/// the size contract, keying the cap on the CONSTANT NAME so a retune of the
/// texture limit doesn't force a test edit.
#[test]
fn export_device_size_is_the_single_capped_source_for_both_hosts() {
    let cap = MAX_EXPORT_PX as f32;
    // Right at the cap is accepted; one past it is rejected (never truncated).
    assert_eq!(
        export_device_size(cap, 10.0, 1.0),
        Some((MAX_EXPORT_PX, 10))
    );
    assert!(
        export_device_size(cap + 1.0, 10.0, 1.0).is_none(),
        "one past MAX_EXPORT_PX → rejected (empty export, never downscaled)"
    );
    // A fractional device size rounds UP (ceil), never a partial-pixel cut.
    assert_eq!(export_device_size(10.4, 10.6, 1.0), Some((11, 11)));
    // scale is the DPR/scale multiplier applied identically on both hosts.
    assert_eq!(export_device_size(100.0, 50.0, 2.0), Some((200, 100)));
    // A non-positive scale collapses to 0 device px → rejected on both hosts.
    assert!(export_device_size(100.0, 50.0, 0.0).is_none());
}

#[test]
fn export_bounds_read_the_retained_shape_after_live_removal() {
    let mut pool = ShapesPool::new();
    pool.upsert(solid_rect(1, 10.0, 20.0, 40.0, 30.0, 0xFF0000FF));
    let pin = pool.pin();
    pool.remove(1);
    assert!(pool.get(1).is_none(), "fixture must remove the live shape");
    assert_eq!(
        export_bounds(
            &pool.pinned(&pin),
            &Modifiers::new(),
            &EmptyTextLayoutProvider,
            1,
            true
        ),
        Some((10.0, 20.0, 40.0, 30.0)),
    );
}

#[test]
fn export_text_budget_defaults_on_zero_and_clamps_to_its_ceiling() {
    use super::request::{
        export_text_working_bytes, DEFAULT_EXPORT_TEXT_WORKING_BYTES, MAX_EXPORT_TEXT_WORKING_BYTES,
    };
    assert_eq!(
        export_text_working_bytes(0),
        DEFAULT_EXPORT_TEXT_WORKING_BYTES
    );
    assert_eq!(export_text_working_bytes(1), 1024 * 1024);
    assert_eq!(
        export_text_working_bytes(96 * 1024 * 1024),
        96 * 1024 * 1024
    );
    assert_eq!(
        export_text_working_bytes(usize::MAX),
        MAX_EXPORT_TEXT_WORKING_BYTES
    );
    let registry = PinRegistry::new();
    assert_eq!(
        accepted_node(&registry, 1).text_working_bytes,
        DEFAULT_EXPORT_TEXT_WORKING_BYTES,
        "an export that does not ask keeps the default budget",
    );
}

#[test]
fn selection_export_bounds_validate_roots_and_union_fractional_world_context() {
    let mut pool = ShapesPool::new();
    pool.upsert(solid_rect(10, 100.0, 200.0, 100.0, 200.0, 0));
    let mut a = solid_rect(1, 0.0, 0.0, 100.0, 923.44, 0xff0000ff);
    a.parent = 10;
    pool.upsert(a);
    let mut b = solid_rect(2, 0.0, 923.44, 100.0, 973.16, 0x0000ffff);
    b.parent = 10;
    pool.upsert(b);
    let modifiers = Modifiers::new();
    let bounds =
        selection_export_bounds(&pool, &modifiers, &EmptyTextLayoutProvider, &[1, 2], false)
            .unwrap();
    assert_eq!((bounds.0, bounds.1, bounds.2), (100.0, 200.0, 100.0));
    assert!((bounds.3 - 1896.6).abs() < 0.001);
    for ids in [vec![], vec![1, 1], vec![10, 1], vec![999], vec![1; 33]] {
        assert!(
            selection_export_bounds(&pool, &modifiers, &EmptyTextLayoutProvider, &ids, false)
                .is_none(),
            "invalid roots {ids:?}"
        );
    }
}
