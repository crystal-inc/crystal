//! Unit + golden tests for the tile paint walk. White-box: poke `paint_tile` /
//! `relevant_ids_for_tile` / the save-layer telemetry + read pixels.

use super::*;
use std::collections::{HashMap, HashSet};
use std::path::PathBuf;

use skia_safe::{surfaces, EncodedImageFormat, Rect};

use crate::render::transform::local_matrix;
use crate::render::viewport::Viewport;
use crate::scene::modifiers::Modifiers;
use crate::scene::paint_data::{
    BlendMode, Effect, EffectKind, Fill, GradientStop, ImageFit, ImageRef, Paint as PaintData,
};
use crate::scene::shape::{
    InstanceNodeOverride, InstanceOverrides, Kind, PropValue, RadialShapeData, Shape,
};
use crate::scene::shapes_pool::{ShapesPool, ROOT_PARENT};
use crate::testing::{assert_image_close, golden_update_requested};
use crate::tiles::grid::TILE_SIZE;

struct TestImageProvider(HashMap<u32, skia_safe::Image>);

impl crate::render::images::ImageProvider for TestImageProvider {
    fn image(&self, asset_id: u32) -> Option<(&skia_safe::Image, bool, (u32, u32))> {
        self.0
            .get(&asset_id)
            .map(|image| (image, false, (image.width() as u32, image.height() as u32)))
    }
}

fn solid_image(color: skia_safe::Color) -> skia_safe::Image {
    let mut surface = surfaces::raster_n32_premul((2, 2)).expect("image surface");
    surface.canvas().clear(color);
    surface.image_snapshot()
}

/// One full-opacity solid fill, or no fill at all when `rgba == 0`
/// (the test scenes use 0 to mean "unfilled").
fn solid_fills(rgba: u32) -> Vec<Fill> {
    if rgba == 0 {
        return Vec::new();
    }
    vec![Fill {
        visible: true,
        blend_mode: BlendMode::Normal,
        opacity: 1.0,
        paint: PaintData::Solid { rgba },
    }]
}

fn rect(id: u32, parent: u32, x: f32, y: f32, w: f32, h: f32, fill: u32) -> Shape {
    Shape {
        id,
        parent,
        kind: Kind::Rect,
        x,
        y,
        w,
        h,
        fills: solid_fills(fill),
        ..Shape::default()
    }
}

fn frame(id: u32, parent: u32, x: f32, y: f32, w: f32, h: f32, fill: u32) -> Shape {
    Shape {
        id,
        parent,
        kind: Kind::Frame,
        x,
        y,
        w,
        h,
        fills: solid_fills(fill),
        ..Shape::default()
    }
}

/// A body-less group container: no fills/strokes/clip on the wire; its
/// children paint THROUGH it (container is structure-driven, not per-kind).
fn group(id: u32, parent: u32, x: f32, y: f32, w: f32, h: f32) -> Shape {
    Shape {
        id,
        parent,
        kind: Kind::Group,
        x,
        y,
        w,
        h,
        ..Shape::default()
    }
}

/// An unregistered image node (no `ImageProvider` entry → the opaque gray
/// placeholder, `#E8E8E8`): no fills/strokes, so this exercises the
/// image-specific drawable path in `effective_drawables`, not the
/// fill/stroke count.
fn image_node(id: u32, parent: u32, x: f32, y: f32, w: f32, h: f32) -> Shape {
    Shape {
        id,
        parent,
        kind: Kind::Image,
        x,
        y,
        w,
        h,
        image: Some(ImageRef {
            asset_id: 1,
            fit: ImageFit::Fill,
            ..Default::default()
        }),
        ..Shape::default()
    }
}

fn golden_path() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("golden")
        .join("tile_paint.png")
}

/// The default 512² tile-(0,0) viewport used by every test here.
fn test_viewport() -> Viewport {
    Viewport {
        tx: 0.0,
        ty: 0.0,
        scale: 1.0,
        dpr: 1.0,
        surface_w: 512.0,
        surface_h: 512.0,
    }
}

/// Build a small scene: a clipping frame with a colored body + 2 child rects
/// (one of which has a per-corner radius), plus a free-standing rounded red
/// rect. Child coordinates are LOCAL (parent-relative): their WORLD
/// positions (frame origin + local) are identical to the original golden
/// scene, so the committed golden image is unchanged by the local→world
/// accumulation. All within tile (0,0) at scale 1, dpr 1.
fn build_scene() -> (ShapesPool, Viewport) {
    let mut pool = ShapesPool::new();
    let vp = test_viewport();

    // Clipping frame (light gray body) at (40,40) 200×200.
    let mut f = frame(1, 0, 40.0, 40.0, 200.0, 200.0, 0xE8E8E8FF);
    f.clip_content = true;
    pool.upsert(f);

    // Child rect (solid blue), LOCAL (80,80) → WORLD (120,120); partly
    // outside the frame: clip trims it.
    pool.upsert(rect(2, 1, 80.0, 80.0, 200.0, 60.0, 0x0D99FFFF));

    // Child rect (solid green), LOCAL (20,20) → WORLD (60,60); fully inside
    // the frame, rounded corners.
    let mut g = rect(3, 1, 20.0, 20.0, 80.0, 80.0, 0x33CC66FF);
    g.corner_radius = [20.0, 0.0, 20.0, 0.0];
    pool.upsert(g);

    // Free-standing rounded red rect, half-opacity (node opacity 0.5).
    let mut r = rect(4, 0, 300.0, 300.0, 150.0, 120.0, 0xFF3344FF);
    r.corner_radius = [30.0; 4];
    r.opacity = 0.5;
    pool.upsert(r);

    (pool, vp)
}

use skia_safe::Surface;

/// Rasterize tile (0,0) of `pool` into a fresh 512² surface and return it.
fn paint_to_surface(pool: &ShapesPool, modifiers: &Modifiers, vp: &Viewport) -> Surface {
    paint_to_surface_with_options(pool, modifiers, vp, false, None)
}

/// Rasterize tile (0,0) with an explicit `fast_mode` flag (B1). At `true` the
/// tile raster skips drop/inner shadows, layer blur, and edge AA: the
/// interaction fast path.
fn paint_to_surface_fast(
    pool: &ShapesPool,
    modifiers: &Modifiers,
    vp: &Viewport,
    fast_mode: bool,
) -> Surface {
    paint_to_surface_with_options(pool, modifiers, vp, fast_mode, None)
}

fn paint_to_surface_with_options(
    pool: &ShapesPool,
    modifiers: &Modifiers,
    vp: &Viewport,
    fast_mode: bool,
    relevant: Option<&std::collections::HashSet<u32>>,
) -> Surface {
    let mut surface = surfaces::raster_n32_premul((512, 512)).expect("raster surface");
    paint_tile(
        surface.canvas(),
        (0, 0),
        0,
        pool,
        modifiers,
        vp,
        &crate::render::images::EmptyImageProvider,
        &crate::render::instances::EmptyInstanceProvider,
        &crate::render::text::EmptyTextLayoutProvider,
        &crate::render::programs::NoPrograms,
        crate::render::lod::lod_flags_for(vp.scale),
        fast_mode,
        relevant,
    );
    surface
}

/// Read one RGBA pixel (unpremultiplied) from the surface.
fn read_px(surface: &mut Surface, x: i32, y: i32) -> [u8; 4] {
    let image = surface.image_snapshot();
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

/// Per-channel closeness: blend/gradient composites are device-computed
/// (premul round-trips), so pixel pins carry a small tolerance.
fn assert_px_close(got: [u8; 4], want: [u8; 4], tol: i16, ctx: &str) {
    for (i, (&g, &w)) in got.iter().zip(want.iter()).enumerate() {
        let d = (g as i16 - w as i16).abs();
        assert!(
            d <= tol,
            "{ctx}: channel {i} differs by {d} (got {got:?}, want {want:?})"
        );
    }
}

fn paint_to_surface_with_images(
    pool: &ShapesPool,
    vp: &Viewport,
    images: &dyn crate::render::images::ImageProvider,
) -> Surface {
    let mut surface = surfaces::raster_n32_premul((512, 512)).expect("raster surface");
    paint_tile(
        surface.canvas(),
        (0, 0),
        0,
        pool,
        &Modifiers::new(),
        vp,
        images,
        &crate::render::instances::EmptyInstanceProvider,
        &crate::render::text::EmptyTextLayoutProvider,
        &crate::render::programs::NoPrograms,
        crate::render::lod::lod_flags_for(vp.scale),
        false,
        None,
    );
    surface
}

#[test]
fn image_fills_respect_layer_order_node_clip_and_opacity() {
    let mut pool = ShapesPool::new();
    let mut shape = rect(1, 0, 10.0, 10.0, 40.0, 40.0, 0);
    shape.fills = vec![
        Fill {
            visible: true,
            blend_mode: BlendMode::Normal,
            opacity: 1.0,
            paint: PaintData::Image {
                image: ImageRef {
                    asset_id: 7,
                    fit: ImageFit::Fill,
                    ..Default::default()
                },
            },
        },
        Fill {
            visible: true,
            blend_mode: BlendMode::Normal,
            opacity: 0.5,
            paint: PaintData::Solid { rgba: 0xFF0000FF },
        },
    ];
    pool.upsert(shape);

    let mut shape = rect(2, 0, 80.0, 10.0, 40.0, 40.0, 0);
    shape.kind = Kind::Ellipse;
    shape.fills = vec![Fill {
        visible: true,
        blend_mode: BlendMode::Normal,
        opacity: 0.5,
        paint: PaintData::Image {
            image: ImageRef {
                asset_id: 8,
                fit: ImageFit::Fill,
                ..Default::default()
            },
        },
    }];
    pool.upsert(shape);
    let provider = TestImageProvider(HashMap::from([
        (7, solid_image(skia_safe::Color::from_rgb(0, 255, 0))),
        (8, solid_image(skia_safe::Color::from_rgb(0, 0, 255))),
    ]));

    let mut surface = paint_to_surface_with_images(&pool, &test_viewport(), &provider);

    assert_px_close(
        read_px(&mut surface, 25, 25),
        [128, 127, 0, 255],
        2,
        "solid fill paints above image fill",
    );

    assert_px_close(
        read_px(&mut surface, 100, 30),
        [0, 0, 255, 128],
        2,
        "image fill opacity",
    );
    assert_px_close(
        read_px(&mut surface, 81, 11),
        [0, 0, 0, 0],
        2,
        "ellipse corner",
    );
}

#[test]
fn missing_image_fill_uses_the_existing_placeholder() {
    let mut pool = ShapesPool::new();
    let mut shape = rect(1, 0, 10.0, 10.0, 10.0, 10.0, 0);
    shape.fills = vec![Fill {
        visible: true,
        blend_mode: BlendMode::Normal,
        opacity: 1.0,
        paint: PaintData::Image {
            image: ImageRef {
                asset_id: 99,
                fit: ImageFit::Fill,
                ..Default::default()
            },
        },
    }];
    pool.upsert(shape);

    let mut surface = paint_to_surface_with_images(
        &pool,
        &test_viewport(),
        &crate::render::images::EmptyImageProvider,
    );

    assert_px_close(
        read_px(&mut surface, 15, 15),
        [232, 232, 232, 255],
        1,
        "missing image placeholder",
    );
}

fn render_to_png() -> Vec<u8> {
    let (pool, vp) = build_scene();
    // `paint_tile` clears the tile to transparent itself; the golden is the
    // tile's own (transparent-background) raster, exactly what the compose
    // step blits over the screen.
    let mut surface = paint_to_surface(&pool, &Modifiers::new(), &vp);

    let image = surface.image_snapshot();
    let data = image
        .encode(None, EncodedImageFormat::PNG, None)
        .expect("png");
    data.as_bytes().to_vec()
}

#[test]
fn paint_tile_matches_golden() {
    let png = render_to_png();
    let path = golden_path();
    if golden_update_requested() {
        std::fs::create_dir_all(path.parent().unwrap()).expect("create golden dir");
        std::fs::write(&path, &png).expect("write golden");
        eprintln!(
            "paint_tile_matches_golden: wrote baseline to {}",
            path.display()
        );
        return;
    }
    // A missing golden FAILS (it is committed); regenerate explicitly with
    // UPDATE_GOLDEN=1, never silently, so a deleted baseline can't pass.
    assert!(
        path.exists(),
        "missing golden {}: run with UPDATE_GOLDEN=1 to (re)generate",
        path.display()
    );
    let expected = std::fs::read(&path).expect("read golden");
    // Raster (no GPU) → near-exact; allow a tiny AA tolerance.
    assert_image_close(&png, &expected, 2, 0.01);
}

// ── 8c.2: sub-pixel leaf node skip (geometry LOD) ────────────────────

#[test]
fn subpixel_leaf_is_skipped_at_low_scale_and_paints_at_normal_scale() {
    // A 0.6×0.6 world-unit red rect at world (10,10): a tiny leaf. The
    // bench's flat-100k scene is thousands of these; zoomed far out each
    // maps to a fraction of a device pixel and contributes nothing visible.
    //
    // At the SETTLE scale 0.05 (dpr 1): device footprint = 0.6 × 0.05 =
    // 0.03 px < 1.0 → SKIPPED. The paint walk must never VISIT it
    // (paint_walk_nodes stays 0) and never DRAW it.
    let mut pool = ShapesPool::new();
    pool.upsert(rect(1, 0, 10.0, 10.0, 0.6, 0.6, 0xFF0000FF));

    let low = Viewport {
        scale: 0.05,
        ..test_viewport()
    };
    crate::metrics::reset_frame_metrics();
    let mut surface = surfaces::raster_n32_premul((512, 512)).expect("raster surface");
    paint_tile(
        surface.canvas(),
        (0, 0),
        0,
        &pool,
        &Modifiers::new(),
        &low,
        &crate::render::images::EmptyImageProvider,
        &crate::render::instances::EmptyInstanceProvider,
        &crate::render::text::EmptyTextLayoutProvider,
        &crate::render::programs::NoPrograms,
        crate::render::lod::lod_flags_for(low.scale),
        false, // fast_mode off: full fidelity
        None,
    );
    assert_eq!(
        crate::metrics::frame_metrics().paint_walk_nodes,
        0,
        "sub-pixel leaf must not be visited by the paint walk at low scale",
    );
    // Its device pixel (≈ (0.5, 0.5)) is empty. Nothing painted.
    assert_eq!(
        read_px(&mut surface, 0, 0),
        [0, 0, 0, 0],
        "sub-pixel leaf not drawn"
    );

    // SAME scene at normal scale 1: the rect now spans 0.6 device px; still
    // below 1 px, so this very small node is skipped at scale 1 too. Bump it
    // to a normal-sized node to prove the skip is reversible / scale-driven.
    let mut pool = ShapesPool::new();
    pool.upsert(rect(1, 0, 100.0, 100.0, 50.0, 50.0, 0xFF0000FF));
    crate::metrics::reset_frame_metrics();
    let mut surface = paint_to_surface(&pool, &Modifiers::new(), &test_viewport());
    assert_eq!(
        crate::metrics::frame_metrics().paint_walk_nodes,
        1,
        "a normal-sized leaf at scale 1 is visited + painted",
    );
    assert_eq!(
        read_px(&mut surface, 125, 125),
        [255, 0, 0, 255],
        "normal leaf drawn"
    );
}

/// Area coverage, on paper: a black box of 0.9 x 0.9 device px whose corner sits
/// on the pixel grid covers 81% of one pixel, a half-pixel one 25%.
#[test]
fn a_leaf_smaller_than_a_pixel_leaves_the_tone_it_covers() {
    for (size, expected) in [(0.9_f32, 207_u8), (0.5, 64)] {
        for kind in [Kind::Rect, Kind::Ellipse] {
            let round = matches!(kind, Kind::Ellipse);
            let mut pool = ShapesPool::new();
            pool.upsert(Shape {
                kind,
                ..rect(1, 0, 10.0, 10.0, size, size, 0x000000FF)
            });
            let mut surface = paint_to_surface(&pool, &Modifiers::new(), &test_viewport());
            let covered = if round {
                (f32::from(expected) * std::f32::consts::FRAC_PI_4) as u8
            } else {
                expected
            };
            let alpha = read_px(&mut surface, 10, 10)[3];
            // Skia's CPU rasteriser is itself up to 22 levels off on a box this
            // small, and 36 on a circle.
            assert!(
                alpha.abs_diff(covered) <= if round { 40 } else { 24 },
                "{size} px, round {round}: alpha {alpha}, covers {covered}"
            );
        }
    }
}

#[test]
fn a_shape_is_dropped_only_below_a_quarter_pixel() {
    let visited = |kind: Kind, size: f32| {
        let mut pool = ShapesPool::new();
        pool.upsert(Shape {
            kind,
            ..rect(1, 0, 10.0, 10.0, size, size, 0xFF0000FF)
        });
        crate::metrics::reset_frame_metrics();
        paint_to_surface(&pool, &Modifiers::new(), &test_viewport());
        crate::metrics::frame_metrics().paint_walk_nodes
    };
    for kind in [
        Kind::Path,
        Kind::Line,
        Kind::Arrow,
        Kind::Rect,
        Kind::Ellipse,
    ] {
        assert_eq!(
            visited(kind.clone(), 0.5),
            1,
            "{kind:?} half a pixel wide still paints"
        );
        assert_eq!(visited(kind, 0.2), 0, "below a quarter pixel it is dropped");
    }
    assert_eq!(visited(Kind::Rect, 1.0), 1);
}

#[test]
fn resizing_a_subpixel_leaf_paints_its_live_box() {
    for parent in [ROOT_PARENT, 1] {
        let mut pool = ShapesPool::new();
        if parent != ROOT_PARENT {
            pool.upsert(frame(parent, ROOT_PARENT, 0., 0., 200., 200., 0));
        }
        let leaf = rect(2, parent, 0., 0., 0.5, 0.5, 0xff0000ff);
        pool.upsert(leaf.clone());
        let mut modifiers = Modifiers::new();
        let sample = |pool: &ShapesPool, modifiers: &Modifiers| {
            read_px(
                &mut paint_to_surface(pool, modifiers, &test_viewport()),
                40,
                40,
            )
        };
        assert_eq!(sample(&pool, &modifiers), [0; 4]);
        modifiers.set_box(2, 0., 0., 80., 80., 0., 0., false);
        assert_eq!(sample(&pool, &modifiers), [255, 0, 0, 255]);
        modifiers.clean();
        assert_eq!(sample(&pool, &modifiers), [0; 4]);
        pool.upsert(Shape {
            w: 80.,
            h: 80.,
            ..leaf
        });
        assert_eq!(sample(&pool, &modifiers), [255, 0, 0, 255]);
    }
}

#[test]
fn subpixel_node_with_large_shadow_is_not_skipped() {
    // A 0.6×0.6 leaf at world (10,10), but with a drop shadow radius 100
    // (reach ≈ 100 world units). Its PAINTED footprint = 0.6 + 2·100 ≈ 200.6
    // world px → 200.6 × 0.05 ≈ 10 device px ≫ 1 → must NOT be skipped: the
    // shadow is visible even when the body is sub-pixel.
    let mut s = rect(1, 0, 10.0, 10.0, 0.6, 0.6, 0xFF0000FF);
    s.effects = vec![Effect {
        program: None,
        kind: EffectKind::DropShadow,
        blend_mode: BlendMode::Normal,
        visible: true,
        rgba: 0x000000FF,
        offset: (0.0, 0.0),
        radius: 100.0,
        spread: 0.0,
    }];
    let mut pool = ShapesPool::new();
    pool.upsert(s);

    let low = Viewport {
        scale: 0.05,
        ..test_viewport()
    };
    crate::metrics::reset_frame_metrics();
    let mut surface = surfaces::raster_n32_premul((512, 512)).expect("raster surface");
    paint_tile(
        surface.canvas(),
        (0, 0),
        0,
        &pool,
        &Modifiers::new(),
        &low,
        &crate::render::images::EmptyImageProvider,
        &crate::render::instances::EmptyInstanceProvider,
        &crate::render::text::EmptyTextLayoutProvider,
        &crate::render::programs::NoPrograms,
        crate::render::lod::lod_flags_for(low.scale),
        false, // fast_mode off: full fidelity
        None,
    );
    let _ = &mut surface;
    assert_eq!(
        crate::metrics::frame_metrics().paint_walk_nodes,
        1,
        "a tiny node with a large shadow is NOT sub-pixel (reach folds in)",
    );
}

#[test]
fn subpixel_container_with_large_child_is_not_skipped() {
    // CONTAINMENT-SAFETY pin: a 0.6×0.6 sub-pixel FRAME at world (10,10) with
    // a child rect LOCAL (0,0) 50×50 (world (10,10)-(60,60)), far larger than
    // the parent. The frame's own footprint is sub-pixel at scale 1, but it is
    // a CONTAINER, so it must NOT be skipped: the recursion proceeds and the
    // large child paints. (`is_subpixel_leaf` returns false for any node with
    // children.) The child itself is a normal-sized leaf → painted.
    let mut pool = ShapesPool::new();
    let mut f = frame(1, 0, 10.0, 10.0, 0.6, 0.6, 0);
    f.clip_content = false;
    pool.upsert(f);
    pool.upsert(rect(2, 1, 0.0, 0.0, 50.0, 50.0, 0x00FF00FF));

    crate::metrics::reset_frame_metrics();
    let mut surface = paint_to_surface(&pool, &Modifiers::new(), &test_viewport());
    // The frame (container) AND the child are both visited.
    assert_eq!(
        crate::metrics::frame_metrics().paint_walk_nodes,
        2,
        "a sub-pixel container is walked so its larger child still paints",
    );
    assert_eq!(
        read_px(&mut surface, 30, 30),
        [0, 255, 0, 255],
        "large child drawn"
    );
}

#[test]
fn frame_and_group_children_use_their_parent_translation_and_rotation() {
    let mut pool = ShapesPool::new();
    pool.upsert(frame(1, 0, 100.0, 100.0, 200.0, 200.0, 0));
    pool.upsert(rect(2, 1, 10.0, 10.0, 50.0, 50.0, 0xFF0000FF));

    pool.upsert(group(3, 0, 300.0, 100.0, 200.0, 200.0));
    pool.upsert(rect(4, 3, 10.0, 10.0, 50.0, 50.0, 0x00FF00FF));

    let mut rotated = frame(5, 0, 0.0, 260.0, 100.0, 100.0, 0);
    rotated.rotation = 90.0;
    pool.upsert(rotated);
    pool.upsert(rect(6, 5, 150.0, 0.0, 80.0, 20.0, 0x0000FFFF));

    let mut surface = paint_to_surface(&pool, &Modifiers::new(), &test_viewport());
    assert_eq!(read_px(&mut surface, 130, 130), [255, 0, 0, 255]);
    assert_eq!(read_px(&mut surface, 330, 130), [0, 255, 0, 255]);
    assert_eq!(
        read_px(&mut surface, 30, 30),
        [0, 0, 0, 0],
        "raw child position"
    );
    assert_eq!(
        read_px(&mut surface, 450, 250),
        [0, 0, 0, 0],
        "body-less group"
    );

    // The child's local center (190, 10) rotates about (50, 50), then translates.
    assert_eq!(read_px(&mut surface, 90, 450), [0, 0, 255, 255]);
    assert_eq!(
        read_px(&mut surface, 190, 300),
        [0, 0, 0, 0],
        "unrotated child position"
    );
}

#[test]
fn horizontal_flip_and_its_composition_with_rotation_preserve_rounded_geometry() {
    // The two isolated silhouettes fit in one tile at the original scale.
    let mut pool = ShapesPool::new();
    {
        // Rect at (100,100) 80×80 with ONLY the top-left corner rounded (r=40).
        // flip_horizontal mirrors about the vertical center line x=140, so the
        // rounded cut moves to the TOP-RIGHT: the original tl-cut pixel
        // (102,102) becomes painted, and its mirror (178,102) becomes empty.
        let mut r = rect(1, 0, 100.0, 100.0, 80.0, 80.0, 0xFF0000FF);
        r.corner_radius = [40.0, 0.0, 0.0, 0.0];
        r.flip_horizontal = true;
        pool.upsert(r);
    }
    {
        // BOTH rotation and flip on one shape: rect at (100,100) 80×80,
        // rotation 90°, flip_horizontal, ONLY the top-left corner rounded
        // (r=40). Local matrix (center c = (40,40)):
        //   T(140,140) · R(90°) · F(-1,1) · T(-40,-40)
        // A local point (px,py) maps step by step:
        //   T(-40,-40): (px-40, py-40)
        //   F(-1,1):    (40-px, py-40)
        //   R(90°), (u,v)→(-v,u): (40-py, 40-px)
        //   T(140,140): (180-py, 180-px)
        // So the rounded LOCAL top-left corner (0,0) lands at WORLD (180,180):
        // the cut shows at the world BOTTOM-RIGHT. Pixel (178,178) samples
        // local ≈ (1.5,1.5): outside the r=40 arc (distance from (40,40) ≈
        // 54 > 40) → EMPTY. With rotation ONLY (no flip) the same pixel maps
        // to local ≈ (78.5,1.5), painted, so this pins the flip×rotation
        // COMPOSITION, not either transform alone. The world bottom-left
        // (102,178) maps to local ≈ (1.5,77.5), an unrounded corner,
        // painted; the center stays painted.
        let mut r = rect(2, 0, 100.0, 220.0, 80.0, 80.0, 0xFF0000FF);
        r.rotation = 90.0;
        r.flip_horizontal = true;
        r.corner_radius = [40.0, 0.0, 0.0, 0.0];
        pool.upsert(r);
    }

    let mut surface = paint_to_surface(&pool, &Modifiers::new(), &test_viewport());

    assert_eq!(read_px(&mut surface, 102, 102), [255, 0, 0, 255]);
    assert_eq!(read_px(&mut surface, 178, 102), [0, 0, 0, 0]);

    // The local pixel coordinates below are offset by (0, 120).
    assert_eq!(read_px(&mut surface, 178, 298), [0, 0, 0, 0]);
    assert_eq!(read_px(&mut surface, 102, 298), [255, 0, 0, 255]);
    assert_eq!(read_px(&mut surface, 140, 260), [255, 0, 0, 255]);
}

#[test]
fn flip_under_rotated_parent_mirrors_gradient_in_local_space() {
    // B.7 golden (a): pins the R·F order of the A.4 local matrix on an
    // ASYMMETRIC fill, under a rotated parent; the full chain
    // `parent_R · T·R_child·F·T⁻¹` at once. Parent frame (100,150)
    // 200×200 rotated 30° (center (200,250)), unfilled; child rect LOCAL
    // (20,80) 160×40 with rotation 90°, flip_horizontal, and a linear 0°
    // red→blue gradient (t = local_x / w).
    //
    // Flip is INNERMOST after the centering translate (F right of R): the
    // gradient mirrors in the shape's OWN space FIRST, then the child's
    // 90° and the parent's 30° rotate the mirrored result. Child local
    // map: (px,py) →F→ (80−px, py−20) →R(90)→ (20−py, 80−px) →T→ parent
    // (120−py, 180−px). Parent map: R(30°) about (200,250), y-down
    // (positive = CW).
    //
    // Probe 1 (red end) device (162,314), center (162.5,314.5):
    //   → parent (99.774, 174.608) → child local (5.392, 20.226)
    //   → t = 0.0337 → [246, 0, 9].
    //   DISCRIMINATOR: an F·R-ordered local matrix (flip OUTSIDE the
    //   child rotation, T·F·R·T⁻¹) inverts to local x = 154.6 →
    //   t ≈ 0.966 → near-BLUE at this very pixel (ends swapped); a
    //   no-flip chain reads the same swapped t. Only R·F paints red.
    // Probe 2 (blue end) device (237,184), center (237.5,184.5):
    //   → parent (99.726, 24.527) → local (155.473, 20.274)
    //   → t = 0.9717 → [7, 0, 248].
    let mut pool = ShapesPool::new();
    let mut f = frame(1, 0, 100.0, 150.0, 200.0, 200.0, 0);
    f.rotation = 30.0;
    pool.upsert(f);
    let mut child = rect(2, 1, 20.0, 80.0, 160.0, 40.0, 0);
    child.rotation = 90.0;
    child.flip_horizontal = true;
    child.fills = vec![Fill {
        visible: true,
        blend_mode: BlendMode::Normal,
        opacity: 1.0,
        paint: PaintData::Linear {
            stops: vec![
                GradientStop {
                    position: 0.0,
                    rgba: 0xFF0000FF,
                },
                GradientStop {
                    position: 1.0,
                    rgba: 0x0000FFFF,
                },
            ],
            angle: 0.0,
            transform: None,
        },
    }];
    pool.upsert(child);

    let mut surface = paint_to_surface(&pool, &Modifiers::new(), &test_viewport());
    assert_px_close(
        read_px(&mut surface, 162, 314),
        [246, 0, 9, 255],
        3,
        "red end mirrored in local space before both rotations (R·F order)",
    );
    assert_px_close(
        read_px(&mut surface, 237, 184),
        [7, 0, 248, 255],
        3,
        "blue end on the opposite rotated side",
    );
}

#[test]
fn group_opacity_flattens_overlapping_children_d2() {
    // C.4 D2 (nested-layer opacity), REPLACING the B.7 per-child
    // multiply baseline: a container at opacity < 1 with >1 child composes
    // its subtree as ONE half-transparent sheet via `save_layer` with
    // alpha = s.opacity, so overlapping children do NOT show through each
    // other; the layer applies opacity ONCE on the flattened result.
    //
    // Frame (50,50) 100×100, green fill, opacity 0.5, NO clip; child rect
    // LOCAL (40,40) 100×40 red, opacity 1 → world (90,90)-(190,130),
    // sticking out past the frame's right edge (150).
    //
    // Overlap pixel (100,100): INSIDE the layer (transparent start) green
    // paints opaque, then red paints opaque OVER it → red. The layer then
    // composites at α 0.5 onto the transparent tile → red premul
    // (.5, 0, 0; a .5) → unpremul [255, 0, 0, 128]. The green NO LONGER
    // shows through (the discriminating pixel vs the old [170,85,0,191]
    // multiply baseline).
    let mut pool = ShapesPool::new();
    let mut f = frame(1, 0, 50.0, 50.0, 100.0, 100.0, 0x00FF00FF);
    f.opacity = 0.5;
    pool.upsert(f);
    pool.upsert(rect(2, 1, 40.0, 40.0, 100.0, 40.0, 0xFF0000FF));

    let mut surface = paint_to_surface(&pool, &Modifiers::new(), &test_viewport());
    assert_px_close(
        read_px(&mut surface, 100, 100),
        [255, 0, 0, 128],
        3,
        "overlap: opaque red over green INSIDE the layer, halved once (flatten)",
    );
    // Frame-fill-only pixel: green opaque inside the layer, halved once.
    assert_px_close(
        read_px(&mut surface, 70, 70),
        [0, 255, 0, 128],
        2,
        "frame fill at 0.5",
    );
    // Child-only pixel OUTSIDE the frame body (no clip): red opaque inside
    // the layer, halved once by the group layer; same 0.5 as the body.
    assert_px_close(
        read_px(&mut surface, 170, 110),
        [255, 0, 0, 128],
        2,
        "child outside the frame body flattened at the group opacity",
    );
}

#[test]
fn group_opacity_flattens_through_single_subgroup_child_bug5() {
    // BUG #5: the single-drawable opt counted DIRECT children, so a container with
    // ONE child that is itself a multi-drawable SUB-GROUP wrongly skipped the
    // isolation layer → the sub-group's overlapping children composited per-leaf
    // (the overlap doubled) instead of flatten-then-fade.
    //
    // Frame id=1 (50,50) 100×100, NO fill, opacity 0.5, exactly the old
    // `single_drawable_container` trap (1 direct child, no own drawable). Its one
    // child id=2 is a sub-group (no fill) of TWO OVERLAPPING opaque rects:
    //   green id=3 LOCAL (0,0) 80×80   → world (50..130)
    //   red   id=4 LOCAL (30,30) 80×80 → world (80..160)
    // The subtree therefore has 2 effective drawables → the frame MUST isolate.
    let mut pool = ShapesPool::new();
    let mut f = frame(1, 0, 50.0, 50.0, 100.0, 100.0, 0); // no fill
    f.opacity = 0.5;
    pool.upsert(f);
    pool.upsert(frame(2, 1, 0.0, 0.0, 100.0, 100.0, 0)); // sub-group, no fill
    pool.upsert(rect(3, 2, 0.0, 0.0, 80.0, 80.0, 0x00FF00FF));
    pool.upsert(rect(4, 2, 30.0, 30.0, 80.0, 80.0, 0xFF0000FF));

    let mut surface = paint_to_surface(&pool, &Modifiers::new(), &test_viewport());
    // OVERLAP world (100,100): inside the isolated layer green paints opaque then
    // red opaque OVER it → red; the layer composites ONCE at 0.5 → [255,0,0,128].
    // WITHOUT the fix (per-leaf double composite) this is [170,85,0,191].
    assert_px_close(
        read_px(&mut surface, 100, 100),
        [255, 0, 0, 128],
        3,
        "overlap flattened once (red over green inside the layer), not per-leaf doubled",
    );
    // Green-only (60,60) and red-only (150,150): each halved exactly once.
    assert_px_close(
        read_px(&mut surface, 60, 60),
        [0, 255, 0, 128],
        3,
        "green-only at 0.5",
    );
    assert_px_close(
        read_px(&mut surface, 150, 150),
        [255, 0, 0, 128],
        3,
        "red-only at 0.5",
    );
}

#[test]
fn nested_group_opacity_composes_without_overlap_bleed() {
    // NESTED isolation must COMPOSE (SVG/CSS isolation): an outer group at
    // opacity 0.5 holding a single inner group at opacity 0.5 (with two OVERLAPPING
    // rects) shows the overlap as the TOP shape at the accumulated 0.25; NO
    // bleed-through. The outer's opacity must reach the inner's FLATTENED result,
    // not fold per-leaf into the inner's overlapping children (which would
    // composite green-through-red at ~0.75 before the fade).
    //   green id=3 LOCAL (0,0) 80×80   → world (50..130)
    //   red   id=4 LOCAL (30,30) 80×80 → world (80..160)
    let mut pool = ShapesPool::new();
    let mut outer = frame(1, 0, 50.0, 50.0, 100.0, 100.0, 0); // no fill
    outer.opacity = 0.5;
    pool.upsert(outer);
    let mut inner = frame(2, 1, 0.0, 0.0, 100.0, 100.0, 0); // no fill
    inner.opacity = 0.5;
    pool.upsert(inner);
    pool.upsert(rect(3, 2, 0.0, 0.0, 80.0, 80.0, 0x00FF00FF));
    pool.upsert(rect(4, 2, 30.0, 30.0, 80.0, 80.0, 0xFF0000FF));

    let mut surface = paint_to_surface(&pool, &Modifiers::new(), &test_viewport());
    // Overlap (100,100): red over green flattened OPAQUE, faded ONCE by the
    // accumulated 0.5×0.5 = 0.25 → [255,0,0,64]. The leak (per-leaf fold of the
    // outer 0.5 into the inner's children) reads [170,85,0,~96] (green bleeds).
    assert_px_close(
        read_px(&mut surface, 100, 100),
        [255, 0, 0, 64],
        4,
        "nested overlap: top shape at the accumulated 0.25, no green bleed-through",
    );
    // Green-only (60,60) and red-only (150,150): each at the accumulated 0.25.
    assert_px_close(
        read_px(&mut surface, 60, 60),
        [0, 255, 0, 64],
        4,
        "green-only at 0.25",
    );
    assert_px_close(
        read_px(&mut surface, 150, 150),
        [255, 0, 0, 64],
        4,
        "red-only at 0.25",
    );
}

#[test]
fn single_child_opacity_optimization_matches_always_layer_d2() {
    // D2 single-drawable OPTIMIZATION (Flutter `Layer.alpha`): a container
    // with ONE child and NO own visible fill/stroke is a single drawable;
    // alpha propagates down the normal chain WITHOUT a layer, and the
    // result must be PIXEL-IDENTICAL to a (hypothetical) always-layer path.
    // We pin the equivalence by comparing against the SAME child painted
    // standalone at the product opacity (which is what both paths reduce to
    // for a lone drawable): frame opacity 0.5 over a red child opacity 1
    // → red at α 0.5 everywhere it paints.
    //
    // Frame (50,50) 100×100, NO fill, opacity 0.5; one child rect covering
    // the body, red, opacity 1.
    let mut opt_pool = ShapesPool::new();
    let mut f = frame(1, 0, 50.0, 50.0, 100.0, 100.0, 0); // no fill → single drawable
    f.opacity = 0.5;
    opt_pool.upsert(f);
    opt_pool.upsert(rect(2, 1, 0.0, 0.0, 100.0, 100.0, 0xFF0000FF));
    let mut opt = paint_to_surface(&opt_pool, &Modifiers::new(), &test_viewport());

    // Reference: the lone red child at the product opacity 0.5, no group.
    let mut ref_pool = ShapesPool::new();
    let mut r = rect(1, 0, 50.0, 50.0, 100.0, 100.0, 0xFF0000FF);
    r.opacity = 0.5;
    ref_pool.upsert(r);
    let mut reference = paint_to_surface(&ref_pool, &Modifiers::new(), &test_viewport());

    // Equivalence across body + interior + edge: the opt path used no
    // layer, the reference is the same single drawable at 0.5.
    for &(x, y) in &[(100, 100), (60, 60), (140, 140)] {
        let a = read_px(&mut opt, x, y);
        let b = read_px(&mut reference, x, y);
        assert_px_close(
            a,
            b,
            1,
            "single-drawable opt == lone child at product opacity",
        );
    }
    // The product alpha is exactly 0.5 (128): neither path double-applies.
    assert_px_close(
        read_px(&mut opt, 100, 100),
        [255, 0, 0, 128],
        2,
        "single child at 0.5",
    );
}

#[test]
fn group_opacity_isolates_overlapping_image_children() {
    // P0 AUDIT FIX #3: `effective_drawables` counted only fills/strokes, so
    // TWO overlapping IMAGE children (no fills/strokes of their own) always
    // summed to 0; the container's opacity<1 layer was wrongly elided, the
    // exact leak D2/bug#5 fixed for fills. Both images are unregistered (no
    // `ImageProvider` entry), so each paints the SAME opaque gray placeholder
    // `#E8E8E8`, without isolation the overlap double-composites (higher
    // alpha) than a single placeholder at the group's opacity.
    //
    // Frame id=1 (50,50) 100×100, NO fill, opacity 0.5. Two overlapping image
    // children (no fills/strokes):
    //   image id=2 LOCAL (0,0) 80×80   → world (50..130)
    //   image id=3 LOCAL (30,30) 80×80 → world (80..160)
    let mut pool = ShapesPool::new();
    let mut f = frame(1, 0, 50.0, 50.0, 100.0, 100.0, 0); // no fill
    f.opacity = 0.5;
    pool.upsert(f);
    pool.upsert(image_node(2, 1, 0.0, 0.0, 80.0, 80.0));
    pool.upsert(image_node(3, 1, 30.0, 30.0, 80.0, 80.0));

    let mut surface = paint_to_surface(&pool, &Modifiers::new(), &test_viewport());

    // Reference: a LONE placeholder at the group's product opacity (0.5);
    // what the overlap must read once isolation folds the group to one
    // flattened sheet before fading (same color both images share, so a
    // correct isolation reads IDENTICAL to a single placeholder at 0.5;
    // the leak instead double-composites to a HIGHER alpha).
    let mut ref_pool = ShapesPool::new();
    let mut single = image_node(1, 0, 80.0, 80.0, 80.0, 80.0);
    single.opacity = 0.5;
    ref_pool.upsert(single);
    let mut reference = paint_to_surface(&ref_pool, &Modifiers::new(), &test_viewport());

    // Overlap world (85,125): inside both images' overlap region (80..130,
    // 80..130) but well clear of the centered photo-icon glyph each
    // placeholder draws (icon geometry sits near each image's own center,
    // (90,90) and (120,120) respectively: (85,125) is >30px from both).
    assert_px_close(
            read_px(&mut surface, 85, 125),
            read_px(&mut reference, 85, 125),
            3,
            "overlapping image children must isolate: overlap == a single placeholder at 0.5, not a double composite",
        );
}

#[test]
fn pass_through_container_children_blend_against_backdrop_d4() {
    // C.4 D4 pass-through (the wire default for a "normal" frame/section):
    // NO isolation layer; a child's blend composites against the content
    // BENEATH the container, not an isolated group.
    //
    // Backdrop: opaque white rect covering the tile. Container: a frame
    // (50,50) 200×200, NO fill, blend_mode PassThrough (default). Child:
    // a red rect with fill blend MULTIPLY. multiply(red, white) = red: the
    // child blends directly with the white backdrop through the
    // pass-through frame (no isolation breaks the blend).
    let mut pool = ShapesPool::new();
    pool.upsert(rect(1, 0, 0.0, 0.0, 400.0, 400.0, 0xFFFFFFFF)); // white backdrop
    let mut f = frame(2, 0, 50.0, 50.0, 200.0, 200.0, 0);
    f.blend_mode = BlendMode::PassThrough; // default; explicit for the pin
    pool.upsert(f);
    let mut child = rect(3, 2, 0.0, 0.0, 100.0, 100.0, 0);
    child.fills = vec![Fill {
        visible: true,
        blend_mode: BlendMode::Multiply,
        opacity: 1.0,
        paint: PaintData::Solid { rgba: 0xFF0000FF },
    }];
    pool.upsert(child);
    let mut surface = paint_to_surface(&pool, &Modifiers::new(), &test_viewport());

    // Child over white via multiply through the pass-through frame → red.
    assert_px_close(
        read_px(&mut surface, 100, 100),
        [255, 0, 0, 255],
        2,
        "multiply vs backdrop",
    );
    // Backdrop outside the child stays white.
    assert_px_close(
        read_px(&mut surface, 300, 300),
        [255, 255, 255, 255],
        1,
        "backdrop",
    );
}

#[test]
fn container_blend_isolates_the_subtree_as_one_unit_d4() {
    // C.4 D4 real container blend: a frame with blend_mode MULTIPLY
    // composites its WHOLE subtree as ONE isolated unit, then multiplies
    // that unit against the backdrop.
    //
    // Backdrop: opaque mid-gray (128,128,128). Container: frame (50,50)
    // 200×200, NO fill, blend MULTIPLY. Child: opaque red rect covering the
    // container body. The subtree flattens to opaque red in its layer, then
    // multiply(red, gray): R = 255·128/255 = 128, G = 0, B = 0 → (128,0,0).
    let mut pool = ShapesPool::new();
    pool.upsert(rect(1, 0, 0.0, 0.0, 400.0, 400.0, 0x808080FF)); // gray backdrop
    let mut f = frame(2, 0, 50.0, 50.0, 200.0, 200.0, 0);
    f.blend_mode = BlendMode::Multiply;
    pool.upsert(f);
    pool.upsert(rect(3, 2, 0.0, 0.0, 200.0, 200.0, 0xFF0000FF)); // opaque red child
    let mut surface = paint_to_surface(&pool, &Modifiers::new(), &test_viewport());

    // Inside the container: multiply(red unit, gray) = (128, 0, 0).
    assert_px_close(
        read_px(&mut surface, 100, 100),
        [128, 0, 0, 255],
        3,
        "unit × backdrop",
    );
    // Outside the container the backdrop is untouched.
    assert_px_close(
        read_px(&mut surface, 300, 300),
        [128, 128, 128, 255],
        1,
        "backdrop",
    );
}

#[test]
fn container_blend_and_opacity_combine_in_one_layer_d2_d4() {
    // INTERACTION: opacity < 1 AND a real blend ⇒ ONE combined layer
    // carrying both. Frame blend MULTIPLY, opacity 0.5, two opaque children
    // over a white backdrop. The subtree flattens to opaque red in the
    // layer; the layer paint multiplies AND halves alpha:
    //   src = multiply(red, white) = red, premul × layer α 0.5 → (.5,0,0; .5)
    //   over white (1,1,1; 1): out = src + dst·(1−.5) =
    //   (.5+.5, 0+.5, 0+.5; 1) = (1, .5, .5; 1) → [255, 128, 128, 255].
    let mut pool = ShapesPool::new();
    pool.upsert(rect(1, 0, 0.0, 0.0, 400.0, 400.0, 0xFFFFFFFF)); // white backdrop
    let mut f = frame(2, 0, 50.0, 50.0, 200.0, 200.0, 0);
    f.blend_mode = BlendMode::Multiply;
    f.opacity = 0.5;
    pool.upsert(f);
    // Two overlapping opaque red children (forces the flatten path, >1 child).
    pool.upsert(rect(3, 2, 0.0, 0.0, 150.0, 150.0, 0xFF0000FF));
    pool.upsert(rect(4, 2, 20.0, 20.0, 150.0, 150.0, 0xFF0000FF));
    let mut surface = paint_to_surface(&pool, &Modifiers::new(), &test_viewport());

    // Overlap region: one combined multiply+0.5 layer over white → pink.
    assert_px_close(
        read_px(&mut surface, 100, 100),
        [255, 128, 128, 255],
        4,
        "combined layer",
    );
}

#[test]
fn save_layer_telemetry_counts_d2_d4_and_blur_layers() {
    use crate::scene::paint_data::{Effect, EffectKind};

    // Step 1b telemetry: the per-frame tally counts ONE layer per D2
    // flatten, ONE per D4 blend, and ONE per C.1 blur. This test owns the
    // counter for its scope (reset → paint → read): the thread_local is
    // process-global, so we reset immediately before painting.
    let mut pool = ShapesPool::new();
    // (a) D2 flatten: frame opacity 0.5 with TWO children (>1 → layer).
    let mut flatten = frame(1, 0, 0.0, 0.0, 100.0, 100.0, 0x00FF00FF);
    flatten.opacity = 0.5;
    pool.upsert(flatten);
    pool.upsert(rect(2, 1, 10.0, 10.0, 40.0, 40.0, 0xFF0000FF));
    pool.upsert(rect(3, 1, 20.0, 20.0, 40.0, 40.0, 0x0000FFFF));
    // (b) D4 blend: a multiply frame with one child (blend layer, no alpha).
    let mut blended = frame(4, 0, 150.0, 0.0, 100.0, 100.0, 0);
    blended.blend_mode = BlendMode::Multiply;
    pool.upsert(blended);
    pool.upsert(rect(5, 4, 0.0, 0.0, 80.0, 80.0, 0xFF0000FF));
    // (c) C.1 blur layer on a leaf, with a visible STROKE so the leaf-solid
    // fusion gate declines it (a fused solid leaf pushes NO layer by design;
    // the layered route remains for stroked/gradient/shadowed casters).
    let mut blurred = rect(6, 0, 300.0, 0.0, 80.0, 80.0, 0xFF0000FF);
    blurred.effects = vec![Effect {
        program: None,
        kind: EffectKind::Blur,
        blend_mode: BlendMode::Normal,
        visible: true,
        rgba: 0,
        offset: (0.0, 0.0),
        radius: 8.0,
        spread: 0.0,
    }];
    blurred.strokes = vec![crate::scene::paint_data::Stroke {
        paint: crate::scene::paint_data::Paint::Solid { rgba: 0x000000FF },
        width: 2.0,
        position: crate::scene::paint_data::StrokePosition::Center,
        cap: crate::scene::paint_data::StrokeCap::Butt,
        dash: Vec::new(),
        dash_phase: 0.0,
        visible: true,
        blend_mode: BlendMode::Normal,
        opacity: 1.0,
        border_contour: None,
    }];
    pool.upsert(blurred);
    // (d) FUSED blur: a solid stroke-less leaf; the mask-filter fusion
    // handles it with ZERO save_layers (backlog 19).
    let mut fused = rect(7, 0, 450.0, 0.0, 80.0, 80.0, 0x00FF00FF);
    fused.effects = vec![Effect {
        program: None,
        kind: EffectKind::Blur,
        blend_mode: BlendMode::Normal,
        visible: true,
        rgba: 0,
        offset: (0.0, 0.0),
        radius: 8.0,
        spread: 0.0,
    }];
    pool.upsert(fused);

    reset_save_layer_count();
    let _ = paint_to_surface(&pool, &Modifiers::new(), &test_viewport());
    // Exactly: 1 (D2 flatten) + 1 (D4 blend) + 1 (layered blur: stroked
    // leaf) = 3; the FUSED solid leaf adds none.
    assert_eq!(
        save_layer_count(),
        3,
        "one layer each for D2, D4, layered blur; the fused solid leaf pushes none"
    );

    // A second frame with NO group/blur layers resets to 0.
    let mut plain = ShapesPool::new();
    plain.upsert(rect(1, 0, 0.0, 0.0, 50.0, 50.0, 0xFF0000FF));
    reset_save_layer_count();
    let _ = paint_to_surface(&plain, &Modifiers::new(), &test_viewport());
    assert_eq!(save_layer_count(), 0, "plain scene pushes no layers");
}

#[test]
fn world_aabb_matches_skia_matrix_map_rect_parity() {
    // Structural parity: the pool's hand-rolled Affine chain
    // (`ShapesPool::world_aabb`, the tile-indexing side) must equal Skia's
    // `Matrix::map_rect` over the SAME local-matrix chain (the paint
    // side); same-code-output parity instead of hand-pinned numbers.
    // Both sides run f32 in the same order, so drift is identical and a
    // 1e-3 tolerance holds. Combos: rot 0/37/90 × skew 0/±(non-zero) ×
    // flip on/off on the parent, one nesting level, with the child itself
    // also cycling rot × skew × flip. The skew values are signed and
    // unequal so a twin that dropped the shear, mirrored it, or paired it
    // with the wrong axis moves the AABB rather than cancelling out; both
    // are well inside the engine's `|skew| < 90°` persistence bound.
    let rots = [0.0f32, 37.0, 90.0];
    let skews = [0.0f32, 25.0, -52.5];
    let flips = [false, true];
    for &p_rot in &rots {
        for &p_skew in &skews {
            for &p_flip in &flips {
                for &c_rot in &rots {
                    for &c_skew in &skews {
                        for &c_flip in &flips {
                            let mut parent = frame(1, 0, 12.5, 30.0, 200.0, 120.0, 0);
                            parent.rotation = p_rot;
                            parent.skew = p_skew;
                            parent.flip_horizontal = p_flip;
                            let mut child = rect(2, 1, 25.0, 10.0, 80.0, 40.0, 0);
                            child.rotation = c_rot;
                            child.skew = c_skew;
                            child.flip_horizontal = c_flip;

                            // Skia side: parent_local · child_local, map the
                            // child's local rect.
                            let no_mods = Modifiers::new();
                            let skia_world = local_matrix(&no_mods.effective_local(&parent))
                                * local_matrix(&no_mods.effective_local(&child));
                            let expected = skia_world.map_rect(Rect::from_wh(child.w, child.h)).0;

                            // Pool side: the same chain through the hand-rolled
                            // Affine composition.
                            let (cw, ch) = (child.w, child.h);
                            let mut pool = ShapesPool::new();
                            pool.upsert(parent);
                            pool.upsert(child);
                            let got = pool.world_aabb(2, &no_mods).unwrap();

                            let eps = 1e-3;
                            assert!(
                                (got.x - expected.left).abs() < eps
                                    && (got.y - expected.top).abs() < eps
                                    && (got.w - expected.width()).abs() < eps
                                    && (got.h - expected.height()).abs() < eps,
                                "rot ({p_rot}, {c_rot}) skew ({p_skew}, {c_skew}) \
                                     flip ({p_flip}, {c_flip}) size ({cw}, {ch}): \
                                     expected {expected:?}, got {got:?}"
                            );
                        }
                    }
                }
            }
        }
    }

    // Box-override case: a rotated box + translation overlay on the child
    // must produce the SAME AABB on the indexing (Affine) side as on the
    // painting (Skia) side, the paint↔indexing twin for gesture overlays.
    // The override REPLACES the shear and the mirror bit as well, and it is
    // given the OPPOSITE of each on purpose: the child is committed sheared
    // and mirrored, the override arrives sheared the other way and
    // unmirrored, so a twin that read either field off the shape instead of
    // off `EffectiveLocal` reports a different AABB here.
    let mut parent = frame(1, 0, 12.5, 30.0, 200.0, 120.0, 0);
    parent.rotation = 20.0;
    parent.skew = -15.0;
    let mut child = rect(2, 1, 25.0, 10.0, 80.0, 40.0, 0);
    child.skew = 30.0;
    child.flip_horizontal = true;

    let mut mods = Modifiers::new();
    mods.set_box(2, 40.0, -5.0, 160.0, 90.0, 33.0, -24.0, false);
    mods.set_modifier(2, 7.0, -3.0); // translation composes ON TOP of the box

    let eff_child = mods.effective_local(&child);
    assert_eq!(eff_child.skew, -24.0, "the override owns the shear");
    assert!(
        !eff_child.flip_horizontal,
        "the override owns the mirror bit"
    );
    let skia_world = local_matrix(&mods.effective_local(&parent)) * local_matrix(&eff_child);
    let expected = skia_world
        .map_rect(Rect::from_wh(eff_child.w, eff_child.h))
        .0;

    let mut pool = ShapesPool::new();
    pool.upsert(parent);
    pool.upsert(child);
    let got = pool.world_aabb(2, &mods).unwrap();

    let eps = 1e-3;
    assert!(
        (got.x - expected.left).abs() < eps
            && (got.y - expected.top).abs() < eps
            && (got.w - expected.width()).abs() < eps
            && (got.h - expected.height()).abs() < eps,
        "box-override parity: expected {expected:?}, got {got:?}"
    );
}

#[test]
fn local_matrix_axes_follow_the_skew_convention() {
    // Pins the SKIA builder straight against the model's convention
    // (`Shape::skew`), independently of its Affine twin: the mapped X edge
    // is `w · (cos θ, sin θ)` and the mapped Y edge is
    // `h · (cos(θ + 90° − s), sin(θ + 90° − s))`.
    //
    // Direction AND length are asserted separately. A CSS-style
    // `skewX`/`skewY` shear tilts an axis by STRETCHING it, so it would
    // satisfy a direction-only check while making `w`/`h` stop being the
    // parallelogram's side lengths; here both axes stay exactly `w`/`h`
    // long. The Affine twin carries the mirror of this test
    // (`local_affine_axes_follow_the_skew_convention`) and the parity test
    // above pins the two to each other.
    let wrap = |deg: f32| ((deg + 180.0).rem_euclid(360.0)) - 180.0;
    let (w, h) = (100.0f32, 50.0);
    for &rotation in &[0.0f32, 30.0, 90.0, -125.0] {
        for &skew in &[0.0f32, 25.0, -52.5, 80.0] {
            let mut s = rect(1, 0, 10.0, 20.0, w, h, 0);
            s.rotation = rotation;
            s.skew = skew;
            let m = local_matrix(&Modifiers::new().effective_local(&s));
            let origin = m.map_point((0.0, 0.0));
            let x_end = m.map_point((w, 0.0));
            let y_end = m.map_point((0.0, h));
            let x_axis = (x_end.x - origin.x, x_end.y - origin.y);
            let y_axis = (y_end.x - origin.x, y_end.y - origin.y);

            let x_deg = wrap(x_axis.1.atan2(x_axis.0).to_degrees());
            let y_deg = wrap(y_axis.1.atan2(y_axis.0).to_degrees());
            let ctx = format!("rotation {rotation}° skew {skew}°");
            assert!(
                wrap(x_deg - rotation).abs() < 1e-3,
                "{ctx}: X axis at {x_deg}°, want {rotation}°"
            );
            assert!(
                wrap(y_deg - (rotation + 90.0 - skew)).abs() < 1e-3,
                "{ctx}: Y axis at {y_deg}°, want {}°",
                wrap(rotation + 90.0 - skew)
            );
            let x_len = x_axis.0.hypot(x_axis.1);
            let y_len = y_axis.0.hypot(y_axis.1);
            assert!(
                (x_len - w).abs() < 1e-3 && (y_len - h).abs() < 1e-3,
                "{ctx}: side lengths must stay ({w}, {h}), got ({x_len}, {y_len})"
            );
        }
    }
}

#[test]
fn clipping_frame_outside_tile_skips_its_subtree() {
    // A clip_content frame fully outside tile (0,0) bounds everything it
    // contains, even a child whose raw geometry would land in the tile
    // (the clip trims it to nothing here, and the walk early-outs).
    let mut pool = ShapesPool::new();
    let mut f = frame(1, 0, 600.0, 600.0, 100.0, 100.0, 0xE8E8E8FF);
    f.clip_content = true;
    pool.upsert(f);
    // Child at LOCAL (-550,-550) → WORLD (50,50): inside tile (0,0) but
    // entirely clipped away by the parent frame.
    pool.upsert(rect(2, 1, -550.0, -550.0, 40.0, 40.0, 0xFF0000FF));

    let mut surface = paint_to_surface(&pool, &Modifiers::new(), &test_viewport());
    assert_eq!(read_px(&mut surface, 60, 60), [0, 0, 0, 0]);
}

#[test]
fn tile_paints_live_translation_size_corner_and_rotation_modifiers_at_their_own_nodes() {
    let mut pool = ShapesPool::new();
    pool.upsert(rect(1, 0, 10.0, 10.0, 50.0, 50.0, 0xFF0000FF));
    pool.upsert(frame(2, 0, 0.0, 100.0, 100.0, 100.0, 0));
    pool.upsert(rect(3, 2, 10.0, 10.0, 30.0, 30.0, 0x00FF00FF));
    pool.upsert(rect(4, 0, 10.0, 210.0, 50.0, 50.0, 0x0000FFFF));
    pool.upsert(rect(5, 0, 300.0, 100.0, 80.0, 80.0, 0xFF0000FF));
    pool.upsert(rect(6, 0, 300.0, 300.0, 100.0, 20.0, 0x00FF00FF));

    let mut mods = Modifiers::new();
    mods.set_modifier(1, 100.0, 0.0);
    mods.set_modifier(2, 200.0, 0.0);
    mods.set_box(4, 10.0, 210.0, 100.0, 100.0, 0.0, 0.0, false);
    mods.set_corner(5, [40.0, 0.0, 0.0, 0.0]);
    mods.set_box(6, 300.0, 300.0, 100.0, 20.0, 90.0, 0.0, false);

    let mut surface = paint_to_surface(&pool, &mods, &test_viewport());
    // Leaf and parent movement both leave their former pixels empty.
    assert_eq!(read_px(&mut surface, 120, 20), [255, 0, 0, 255]);
    assert_eq!(read_px(&mut surface, 20, 20), [0, 0, 0, 0]);
    assert_eq!(read_px(&mut surface, 225, 125), [0, 255, 0, 255]);
    assert_eq!(read_px(&mut surface, 25, 125), [0, 0, 0, 0]);

    // Resize adds pixels beyond the committed box, rounds only the selected
    // corner on a different node, and rotates the final box around its center.
    assert_eq!(read_px(&mut surface, 95, 295), [0, 0, 255, 255]);
    assert_eq!(read_px(&mut surface, 50, 250), [0, 0, 255, 255]);
    assert_eq!(read_px(&mut surface, 120, 320), [0, 0, 0, 0]);
    assert_eq!(read_px(&mut surface, 302, 102), [0, 0, 0, 0]);
    assert_eq!(read_px(&mut surface, 378, 102), [255, 0, 0, 255]);
    assert_eq!(read_px(&mut surface, 340, 140), [255, 0, 0, 255]);
    assert_eq!(read_px(&mut surface, 350, 270), [0, 255, 0, 255]);
    assert_eq!(read_px(&mut surface, 350, 350), [0, 255, 0, 255]);
    assert_eq!(read_px(&mut surface, 310, 310), [0, 0, 0, 0]);
}

// ── B.3 multi-fill pass ──────────────────────────────────────────────

#[test]
fn two_fills_paint_bottom_to_top_solid_then_gradient() {
    // fill[0] solid opaque red; fill[1] linear blue gradient whose alpha
    // ramps 0 → 1 left-to-right (angle 0 → start (0, h/2), end (w, h/2)).
    // Painted bottom-to-top: out = blue·t + red·(1−t) at gradient t
    // (straight-sRGB SrcOver; both stops pure blue, only alpha ramps).
    let mut pool = ShapesPool::new();
    let mut r = rect(1, 0, 0.0, 0.0, 200.0, 100.0, 0);
    r.fills = vec![
        Fill {
            visible: true,
            blend_mode: BlendMode::Normal,
            opacity: 1.0,
            paint: PaintData::Solid { rgba: 0xFF0000FF },
        },
        Fill {
            visible: true,
            blend_mode: BlendMode::Normal,
            opacity: 1.0,
            paint: PaintData::Linear {
                stops: vec![
                    GradientStop {
                        position: 0.0,
                        rgba: 0x0000FF00,
                    },
                    GradientStop {
                        position: 1.0,
                        rgba: 0x0000FFFF,
                    },
                ],
                angle: 0.0,
                transform: None,
            },
        },
    ];
    pool.upsert(r);
    let mut surface = paint_to_surface(&pool, &Modifiers::new(), &test_viewport());

    // (2,50): pixel center 2.5 → t = 0.0125 → r ≈ 252, b ≈ 3 (red shows).
    assert_px_close(
        read_px(&mut surface, 2, 50),
        [252, 0, 3, 255],
        3,
        "left: red below",
    );
    // (100,50): t = 0.5025 → the halfway composite.
    assert_px_close(
        read_px(&mut surface, 100, 50),
        [127, 0, 128, 255],
        3,
        "midpoint",
    );
    // (197,50): t = 0.9875 → blue covers.
    assert_px_close(
        read_px(&mut surface, 197, 50),
        [3, 0, 252, 255],
        3,
        "right: blue on top",
    );
}

#[test]
fn per_fill_blend_applies_in_array_order() {
    // Fills must paint in array order. Background: opaque white rect.
    // Top shape: fill[0] = multiply red, fill[1] = normal blue @ a=0x80.
    //   ARRAY order: multiply(red, white) = red, then SrcOver blue@128
    //     → (255·0.498, 0, 255·0.502) ≈ (127, 0, 128).
    //   Incorrect grouping (normal group first, multiply after): blue@128 over
    //     white = (128, 128, 255), then multiply by red → (128, 0, 0):
    //     the blue channel (128 vs 0) is the discriminator.
    let mut pool = ShapesPool::new();
    pool.upsert(rect(1, 0, 0.0, 0.0, 200.0, 200.0, 0xFFFFFFFF));
    let mut top = rect(2, 0, 0.0, 0.0, 100.0, 100.0, 0);
    top.fills = vec![
        Fill {
            visible: true,
            blend_mode: BlendMode::Multiply,
            opacity: 1.0,
            paint: PaintData::Solid { rgba: 0xFF0000FF },
        },
        Fill {
            visible: true,
            blend_mode: BlendMode::Normal,
            opacity: 1.0,
            paint: PaintData::Solid { rgba: 0x0000FF80 },
        },
    ];
    pool.upsert(top);
    let mut surface = paint_to_surface(&pool, &Modifiers::new(), &test_viewport());
    assert_px_close(
        read_px(&mut surface, 50, 50),
        [127, 0, 128, 255],
        3,
        "array-order blend composite",
    );
    // Outside the top shape the white background is untouched.
    assert_px_close(
        read_px(&mut surface, 150, 150),
        [255, 255, 255, 255],
        1,
        "bg",
    );
}

#[test]
fn opacity_chain_world_times_fill_times_color_alpha() {
    // Full chain pinned numerically: node opacity 0.5 × fill opacity 0.5
    // × packed color alpha 0x80 (128/255) → 0.5·0.5·0.50196 = 0.12549
    // → alpha byte ≈ 32.
    let mut pool = ShapesPool::new();
    let mut r = rect(1, 0, 0.0, 0.0, 100.0, 100.0, 0);
    r.opacity = 0.5;
    r.fills = vec![Fill {
        visible: true,
        blend_mode: BlendMode::Normal,
        opacity: 0.5,
        paint: PaintData::Solid { rgba: 0xFF000080 },
    }];
    pool.upsert(r);
    let mut surface = paint_to_surface(&pool, &Modifiers::new(), &test_viewport());
    assert_px_close(
        read_px(&mut surface, 50, 50),
        [255, 0, 0, 32],
        3,
        "world 0.5 × fill 0.5 × color 0x80",
    );
}

#[test]
fn invisible_fill_is_skipped_in_the_stack() {
    // [visible red, INVISIBLE green]: the green never paints; center red.
    let mut pool = ShapesPool::new();
    let mut r = rect(1, 0, 0.0, 0.0, 100.0, 100.0, 0);
    r.fills = vec![
        Fill {
            visible: true,
            blend_mode: BlendMode::Normal,
            opacity: 1.0,
            paint: PaintData::Solid { rgba: 0xFF0000FF },
        },
        Fill {
            visible: false,
            blend_mode: BlendMode::Normal,
            opacity: 1.0,
            paint: PaintData::Solid { rgba: 0x00FF00FF },
        },
    ];
    pool.upsert(r);
    let mut surface = paint_to_surface(&pool, &Modifiers::new(), &test_viewport());
    assert_eq!(read_px(&mut surface, 50, 50), [255, 0, 0, 255]);
}

// ── Gradient LOD: per-effect DEVICE-SIZE flatten (near-dot only) ─────────

/// One left→right red→blue linear-gradient fill on a 200×200 rect.
fn gradient_scene() -> ShapesPool {
    let mut pool = ShapesPool::new();
    let mut r = rect(1, 0, 0.0, 0.0, 200.0, 200.0, 0);
    r.fills = vec![Fill {
        visible: true,
        blend_mode: BlendMode::Normal,
        opacity: 1.0,
        paint: PaintData::Linear {
            stops: vec![
                GradientStop {
                    position: 0.0,
                    rgba: 0xFF0000FF,
                },
                GradientStop {
                    position: 1.0,
                    rgba: 0x0000FFFF,
                },
            ],
            angle: 0.0,
            transform: None,
        },
    }];
    pool.upsert(r);
    pool
}

#[test]
fn gradient_stays_live_until_its_shape_is_a_near_dot() {
    // PER-EFFECT DEVICE-SIZE flatten: a gradient flattens ONLY when the shape it
    // fills is a near-dot on screen. At scale 0.3 the 200×200 shape is 60 device
    // px, far above the ~4 px dot threshold, so the gradient renders LIVE. This
    // is the fix: the old zoom-only flatten wrongly solidified this at scale <
    // 0.35, even though a 60 px gradient is clearly visible. Probe near the RIGHT
    // edge: device (55,30) → world x ≈ 185 → t = 0.925 → mostly blue.
    let pool = gradient_scene();
    let vp = Viewport {
        scale: 0.3,
        ..test_viewport()
    };
    let mut surface = paint_to_surface(&pool, &Modifiers::new(), &vp);
    assert_px_close(
        read_px(&mut surface, 55, 30),
        [19, 0, 236, 255],
        4,
        "live, perceptible shape",
    );

    // At extreme zoom the 200×200 shape shrinks to a few device px (200 × 0.015 =
    // 3 px < the ~4 px threshold): the gradient flattens to its average, the
    // purple the live ramp has in its middle.
    let vp = Viewport {
        scale: 0.015,
        ..test_viewport()
    };
    let mut surface = paint_to_surface(&pool, &Modifiers::new(), &vp);
    assert_px_close(
        read_px(&mut surface, 1, 1),
        [128, 0, 128, 255],
        2,
        "average of the ramp",
    );
}

// ── B.4 stroke pass wiring ───────────────────────────────────────────

#[test]
fn strokes_paint_after_fills_in_the_tile_walk() {
    // Canonical paint order: fills first, then strokes; the
    // stroke's inner half must paint OVER the fill. Green-filled rect at
    // (50,50) 100×100 with a red w=8 center stroke (band x ∈ [46, 54] on
    // the left edge).
    use crate::scene::paint_data::{Stroke, StrokePosition};
    let mut pool = ShapesPool::new();
    let mut r = rect(1, 0, 50.0, 50.0, 100.0, 100.0, 0x33CC66FF);
    r.strokes = vec![Stroke {
        visible: true,
        blend_mode: BlendMode::Normal,
        position: StrokePosition::Center,
        cap: crate::scene::paint_data::StrokeCap::Butt,
        opacity: 1.0,
        width: 8.0,
        dash: Vec::new(),
        dash_phase: 0.0,
        paint: PaintData::Solid { rgba: 0xFF0000FF },
        border_contour: None,
    }];
    pool.upsert(r);
    let mut surface = paint_to_surface(&pool, &Modifiers::new(), &test_viewport());
    // Inside half of the band (52, 100): stroke covers the fill → red.
    assert_eq!(
        read_px(&mut surface, 52, 100),
        [255, 0, 0, 255],
        "stroke over fill"
    );
    // Outside half (47, 100): stroke over the transparent tile → red.
    assert_eq!(
        read_px(&mut surface, 47, 100),
        [255, 0, 0, 255],
        "outer half"
    );
    // Interior past the band stays the fill color.
    assert_eq!(
        read_px(&mut surface, 100, 100),
        [51, 204, 102, 255],
        "fill interior"
    );
}

// ── B.5 per-kind painting: ellipse / section / line / arrow ──────────

use crate::scene::paint_data::{EndpointKind, PointsData, Stroke, StrokePosition};

fn solid_stroke(rgba: u32, width: f32, position: StrokePosition) -> Stroke {
    Stroke {
        visible: true,
        blend_mode: BlendMode::Normal,
        position,
        cap: crate::scene::paint_data::StrokeCap::Butt,
        opacity: 1.0,
        width,
        dash: Vec::new(),
        dash_phase: 0.0,
        paint: PaintData::Solid { rgba },
        border_contour: None,
    }
}

/// Left→right red→blue linear gradient paint (angle 0 over the local box).
fn red_blue_gradient() -> PaintData {
    PaintData::Linear {
        stops: vec![
            GradientStop {
                position: 0.0,
                rgba: 0xFF0000FF,
            },
            GradientStop {
                position: 1.0,
                rgba: 0x0000FFFF,
            },
        ],
        angle: 0.0,
        transform: None,
    }
}

/// A line/arrow shape at world (x, y) with LOCAL polyline points and
/// per-end arrowheads. w/h = the points' bounding box (engine model: the
/// transform box of a line is its points' extent).
#[allow(clippy::too_many_arguments)]
fn polyline_shape(
    kind: Kind,
    x: f32,
    y: f32,
    w: f32,
    h: f32,
    points: Vec<(f32, f32)>,
    start: EndpointKind,
    end: EndpointKind,
) -> Shape {
    Shape {
        id: 1,
        kind,
        x,
        y,
        w,
        h,
        points: Some(PointsData {
            start_endpoint: start,
            end_endpoint: end,
            points,
        }),
        ..Shape::default()
    }
}

#[test]
fn ellipse_paints_fill_and_inside_stroke() {
    // 100×100 ellipse (= circle) at (50,50): center world (100,100), r=50.
    // Green fill + red w=8 INSIDE stroke → ring band dist ∈ [42, 50]
    // (uniform inset: EllipseShape.ts insets both radii by the same
    // amount; on a circle that equals the clip-route band exactly).
    let mut s = rect(1, 0, 50.0, 50.0, 100.0, 100.0, 0x33CC66FF);
    s.kind = Kind::Ellipse;
    s.strokes = vec![solid_stroke(0xFF0000FF, 8.0, StrokePosition::Inside)];
    let mut pool = ShapesPool::new();
    pool.upsert(s);
    let mut surface = paint_to_surface(&pool, &Modifiers::new(), &test_viewport());

    // (100,55): center (100.5,55.5) → dist ≈ 44.5 ∈ (42,50) → stroke
    // band covers the fill → red.
    assert_px_close(
        read_px(&mut surface, 100, 55),
        [255, 0, 0, 255],
        3,
        "inside ring",
    );
    // (100,70): dist ≈ 29.5 < 42 → interior past the band → green fill.
    assert_px_close(
        read_px(&mut surface, 100, 70),
        [51, 204, 102, 255],
        3,
        "fill interior",
    );
    // (100,46): dist ≈ 53.5 > 50 → outside the outline; an INSIDE stroke
    // never paints out here → exact empty.
    assert_eq!(
        read_px(&mut surface, 100, 46),
        [0, 0, 0, 0],
        "outside outline"
    );
    // Box corner (55,55): dist ≈ 62.9 > 50 → empty; pins that the
    // ellipse paints an oval, not its bounding rect.
    assert_eq!(read_px(&mut surface, 55, 55), [0, 0, 0, 0], "box corner");
}

#[test]
fn section_paints_fill_and_never_clips_children() {
    // Matrix §5: a section is a NON-clipping container; a child sticking
    // out past its bounds stays fully visible. The clip gate is keyed on
    // Kind::Frame, so even a (wire-contract-violating) clip_content flag
    // on a section must not clip (engine: sections always have
    // clipContent: false; SectionShape.ts draws a plain rect, no mask).
    let mut section = rect(1, 0, 50.0, 50.0, 100.0, 100.0, 0xE8E8E8FF);
    section.kind = Kind::Section;
    section.clip_content = true;
    let mut pool = ShapesPool::new();
    pool.upsert(section);
    // Child rect LOCAL (80,80) 60×40 → WORLD (130,130)-(190,170): sticks
    // out past the section's right/bottom edge (150).
    pool.upsert(rect(2, 1, 80.0, 80.0, 60.0, 40.0, 0x0000FFFF));
    let mut surface = paint_to_surface(&pool, &Modifiers::new(), &test_viewport());

    // Section body paints its fill.
    assert_px_close(
        read_px(&mut surface, 100, 100),
        [232, 232, 232, 255],
        1,
        "section fill",
    );
    // Child portion INSIDE the section paints over the fill.
    assert_eq!(
        read_px(&mut surface, 140, 140),
        [0, 0, 255, 255],
        "child inside"
    );
    // Child portion OUTSIDE the section bounds is fully visible: no clip.
    assert_eq!(
        read_px(&mut surface, 170, 150),
        [0, 0, 255, 255],
        "child sticks out"
    );
}

#[test]
fn line_and_arrow_suppress_fills_and_paint_gradient_strokes() {
    // Stroke-only kinds (B.5): a fill on a line/arrow must paint NOTHING;
    // Skia would otherwise implicitly close the open polyline and fill the
    // enclosed region. The gradient stroke resolves against the local box
    // (`eff.w/h`).
    for kind in [Kind::Line, Kind::Arrow] {
        // 3-point bent polyline at (50,50): local (0,0)→(50,50)→(100,0);
        // world vertices (50,50), (100,100), (150,50).
        let mut s = polyline_shape(
            kind.clone(),
            50.0,
            50.0,
            100.0,
            50.0,
            vec![(0.0, 0.0), (50.0, 50.0), (100.0, 0.0)],
            EndpointKind::None,
            EndpointKind::None,
        );
        s.fills = solid_fills(0xFF0000FF); // must be suppressed
        s.strokes = vec![Stroke {
            visible: true,
            blend_mode: BlendMode::Normal,
            position: StrokePosition::Center,
            cap: crate::scene::paint_data::StrokeCap::Butt,
            opacity: 1.0,
            width: 8.0,
            dash: Vec::new(),
            dash_phase: 0.0,
            paint: red_blue_gradient(),
            border_contour: None,
        }];
        let mut pool = ShapesPool::new();
        pool.upsert(s);
        let mut surface = paint_to_surface(&pool, &Modifiers::new(), &test_viewport());

        // Interior of the would-be closed triangle, ≥13px from any stroke
        // band → the fill MUST NOT paint here → exact empty.
        assert_eq!(
            read_px(&mut surface, 100, 80),
            [0, 0, 0, 0],
            "{kind:?}: fill suppressed in the closed-contour interior"
        );
        // (52,52): on the first segment (y=x), local x = 2.5 → t = 0.025
        // → near the red end of the gradient stroke.
        assert_px_close(
            read_px(&mut surface, 52, 52),
            [249, 0, 6, 255],
            3,
            "red end",
        );
        // (148,52): on the last segment (y = 200 − x), local x = 98.5 →
        // t = 0.985 → near the blue end.
        assert_px_close(
            read_px(&mut surface, 148, 52),
            [4, 0, 251, 255],
            3,
            "blue end",
        );
    }
}

#[test]
fn arrows_paint_only_the_authored_endpoint_shape_with_the_shaft_paint() {
    // Each endpoint variant has its own row in the same transparent tile.
    let mut pool = ShapesPool::new();
    {
        // Horizontal arrow at (50,50), local (0,0)→(100,0): shaft world
        // y=50, x ∈ [50,150], red center stroke w=4 → band y ∈ [48,52].
        // End head (ArrowShape.ts constants: length 10, angle π/6, head
        // stroke width 2): segment angle 0 → wings from tip (150,50) back to
        // (141.34, 45) and (141.34, 55).
        let mut s = polyline_shape(
            Kind::Arrow,
            50.0,
            50.0,
            100.0,
            0.0,
            vec![(0.0, 0.0), (100.0, 0.0)],
            EndpointKind::None,
            EndpointKind::Arrow,
        );
        s.strokes = vec![solid_stroke(0xFF0000FF, 4.0, StrokePosition::Center)];
        pool.upsert(s);
    }
    {
        // ArrowShape.ts start head: drawArrowhead(first, second) → segment
        // angle atan2(first − second) = π for a +x shaft, so the wings run
        // FORWARD from the start tip (50,50) to (58.66, 45) and (58.66, 55),
        // the head points outward (−x).
        let mut s = polyline_shape(
            Kind::Arrow,
            50.0,
            50.0,
            100.0,
            0.0,
            vec![(0.0, 0.0), (100.0, 0.0)],
            EndpointKind::Arrow,
            EndpointKind::None,
        );
        s.strokes = vec![solid_stroke(0xFF0000FF, 4.0, StrokePosition::Center)];
        s.id = 2;
        s.y += 100.0;
        pool.upsert(s);
    }
    {
        // Re-baseline (matrix §11 known-gap): TS never painted the `circle`
        // arrowhead. v2 paints it as a FILLED circle of radius
        // ARROWHEAD_LENGTH / 2 = 5 centered on the endpoint: the natural
        // reading ("round" arrowheads are filled dots).
        let mut s = polyline_shape(
            Kind::Arrow,
            50.0,
            50.0,
            100.0,
            0.0,
            vec![(0.0, 0.0), (100.0, 0.0)],
            EndpointKind::None,
            EndpointKind::Circle,
        );
        s.strokes = vec![solid_stroke(0xFF0000FF, 4.0, StrokePosition::Center)];
        s.id = 3;
        s.y += 200.0;
        pool.upsert(s);
    }
    {
        // Matrix §11 bonus: the TS solid-only arrow restriction is gone; an
        // arrow paints with ANY paint, and the heads use the SAME paint as
        // the stroke (the gradient resolves in the shape's local space, so a
        // wing pixel reads the gradient at ITS local x).
        let mut s = polyline_shape(
            Kind::Arrow,
            50.0,
            50.0,
            100.0,
            0.0,
            vec![(0.0, 0.0), (100.0, 0.0)],
            EndpointKind::None,
            EndpointKind::Arrow,
        );
        s.strokes = vec![Stroke {
            visible: true,
            blend_mode: BlendMode::Normal,
            position: StrokePosition::Center,
            cap: crate::scene::paint_data::StrokeCap::Butt,
            opacity: 1.0,
            width: 4.0,
            dash: Vec::new(),
            dash_phase: 0.0,
            paint: red_blue_gradient(),
            border_contour: None,
        }];
        s.id = 4;
        s.y += 300.0;
        pool.upsert(s);
    }

    let mut surface = paint_to_surface(&pool, &Modifiers::new(), &test_viewport());

    // Shaft mid-span.
    assert_px_close(read_px(&mut surface, 100, 50), [255, 0, 0, 255], 3, "shaft");
    // GOLDEN WING PIXEL (145,52): center (145.5,52.5); perpendicular
    // distance to the lower wing line (tip (150,50) → (141.34,55)) is
    // ≈ 0.085 ≪ 1 (head halfwidth at w=2) → full coverage; y = 52.5 is
    // OUTSIDE the shaft band, so only the head can paint it.
    assert_px_close(
        read_px(&mut surface, 145, 52),
        [255, 0, 0, 255],
        3,
        "wing pixel",
    );
    // (145,55): perp ≈ 2.51 > 1 → off the wing, off the shaft → empty.
    assert_eq!(read_px(&mut surface, 145, 55), [0, 0, 0, 0], "off wing");
    // Beyond the tip (152,50): wings extend BACKWARD only; butt cap ends
    // the shaft at x=150 → empty.
    assert_eq!(read_px(&mut surface, 152, 50), [0, 0, 0, 0], "beyond tip");
    // start_endpoint = None: the would-be start-wing pixel (54,53)
    // (perp ≈ 0.78 to the hypothetical wing) must stay empty.
    assert_eq!(read_px(&mut surface, 54, 53), [0, 0, 0, 0], "no start head");

    // The local pixel coordinates below are offset by (0, 100).
    // Lower wing (54,52): center (54.5,52.5), perp ≈ 0.085 to the wing
    // line tip (50,50) → (58.66,55); y outside the shaft band [48,52].
    assert_px_close(
        read_px(&mut surface, 54, 152),
        [255, 0, 0, 255],
        3,
        "lower wing",
    );
    // Upper wing mirror (54,47): center (54.5,47.5), y < 48 (off shaft).
    assert_px_close(
        read_px(&mut surface, 54, 147),
        [255, 0, 0, 255],
        3,
        "upper wing",
    );
    // end_endpoint = None: the end-wing pixel from the test above stays
    // empty.
    assert_eq!(read_px(&mut surface, 145, 152), [0, 0, 0, 0], "no end head");

    // The local pixel coordinates below are offset by (0, 200).
    // FILLED-vs-STROKED discriminator (150,53): center (150.5,53.5) →
    // dist ≈ 3.54 from the tip (150,50): inside the r=5 disc, but inside
    // the HOLE of a hypothetical w=2 stroked ring (band [4,6]); y = 53.5
    // is off the shaft band → only a filled dot paints here.
    assert_px_close(
        read_px(&mut surface, 150, 253),
        [255, 0, 0, 255],
        3,
        "filled dot",
    );
    // (157,50): dist ≈ 7.5 > 5 → beyond the dot → empty.
    assert_eq!(read_px(&mut surface, 157, 250), [0, 0, 0, 0], "beyond dot");

    // The local pixel coordinates below are offset by (0, 300).
    // Shaft near the start: local x = 2.5 → t = 0.025 → near-red.
    assert_px_close(
        read_px(&mut surface, 52, 350),
        [249, 0, 6, 255],
        3,
        "shaft red end",
    );
    // Wing pixel (145,52): local (95.5, 2.5) → t = 0.955 → near-blue;
    // the head reads the gradient, not a flattened solid.
    assert_px_close(
        read_px(&mut surface, 145, 352),
        [11, 0, 244, 255],
        3,
        "gradient wing",
    );
}

#[test]
fn round_endpoints_follow_stroke_width_independently_without_double_opacity() {
    for kind in [Kind::Line, Kind::Arrow] {
        for width in [4.0, 20.0] {
            let mut shape = polyline_shape(
                kind.clone(),
                50.0,
                50.0,
                100.0,
                0.0,
                vec![(0.0, 0.0), (100.0, 0.0)],
                EndpointKind::Round,
                EndpointKind::None,
            );
            shape.strokes = vec![solid_stroke(0xFF000080, width, StrokePosition::Center)];
            let mut pool = ShapesPool::new();
            pool.upsert(shape);
            let mut surface = paint_to_surface(&pool, &Modifiers::new(), &test_viewport());
            let left = 50 - (width / 2.0) as i32 + 1;
            assert_px_close(
                read_px(&mut surface, left, 49),
                [255, 0, 0, 128],
                3,
                "round start radius follows width",
            );
            assert_px_close(
                read_px(&mut surface, 50, 49),
                [255, 0, 0, 128],
                3,
                "cap/shaft join paints once",
            );
            assert_eq!(
                read_px(&mut surface, 151, 49),
                [0, 0, 0, 0],
                "other end remains flat"
            );
            if width == 20.0 {
                assert_eq!(
                    read_px(&mut surface, 41, 41),
                    [0, 0, 0, 0],
                    "rounded corner, not a projecting square"
                );
            }
        }
    }
}

#[test]
fn round_endpoints_follow_reversed_and_vertical_segments() {
    for (points, w, h, round_pixel, flat_pixel) in [
        (
            vec![(100.0, 0.0), (0.0, 0.0)],
            100.0,
            0.0,
            (154, 49),
            (49, 49),
        ),
        (
            vec![(0.0, 100.0), (0.0, 0.0)],
            0.0,
            100.0,
            (49, 154),
            (49, 49),
        ),
    ] {
        let mut shape = polyline_shape(
            Kind::Line,
            50.0,
            50.0,
            w,
            h,
            points,
            EndpointKind::Round,
            EndpointKind::None,
        );
        shape.strokes = vec![solid_stroke(0xFF0000FF, 20.0, StrokePosition::Center)];
        let mut pool = ShapesPool::new();
        pool.upsert(shape);
        let mut surface = paint_to_surface(&pool, &Modifiers::new(), &test_viewport());
        assert_px_close(
            read_px(&mut surface, round_pixel.0, round_pixel.1),
            [255, 0, 0, 255],
            3,
            "round follows ordered start",
        );
        assert_eq!(
            read_px(&mut surface, flat_pixel.0, flat_pixel.1),
            [0, 0, 0, 0],
            "ordered end stays flat"
        );
    }
}

#[test]
fn round_endpoints_skip_duplicate_vertices_and_collapsed_segments_form_a_disc() {
    for (points, width) in [
        (vec![(0.0, 0.0), (0.0, 0.0), (100.0, 0.0)], 100.0),
        (vec![(0.0, 0.0), (0.0, 0.0)], 0.0),
    ] {
        let mut shape = polyline_shape(
            Kind::Line,
            50.0,
            50.0,
            width,
            0.0,
            points,
            EndpointKind::Round,
            EndpointKind::Round,
        );
        shape.strokes = vec![solid_stroke(0xFF0000FF, 20.0, StrokePosition::Center)];
        let mut pool = ShapesPool::new();
        pool.upsert(shape);
        let mut surface = paint_to_surface(&pool, &Modifiers::new(), &test_viewport());
        assert_px_close(
            read_px(&mut surface, 44, 49),
            [255, 0, 0, 255],
            3,
            "round projects outward even with no first segment",
        );
        if width == 0.0 {
            assert_px_close(
                read_px(&mut surface, 55, 49),
                [255, 0, 0, 255],
                3,
                "collapsed round is a whole disc",
            );
        }
    }
}

#[test]
fn clipping_frames_own_stroke_survives_its_clip() {
    // B.4 ride-along pin, end-to-end through the tile walk: a
    // clip_content frame's own stroke draws before its child-content clip is
    // pushed, so the stroke's outer half
    // survives, while children ARE clipped.
    let mut f = frame(1, 0, 50.0, 50.0, 100.0, 100.0, 0xE8E8E8FF);
    f.clip_content = true;
    f.strokes = vec![solid_stroke(0xFF0000FF, 8.0, StrokePosition::Center)];
    let mut pool = ShapesPool::new();
    pool.upsert(f);
    // Child rect LOCAL (80,20) 100×30 → WORLD (130,70)-(230,100): sticks
    // out past the frame's right edge (150).
    pool.upsert(rect(2, 1, 80.0, 20.0, 100.0, 30.0, 0x0000FFFF));
    let mut surface = paint_to_surface(&pool, &Modifiers::new(), &test_viewport());

    // Stroke outer half (47,100): center 47.5 ∈ [46,50] OUTSIDE the
    // frame's outline; clipped away if the clip preceded the stroke.
    assert_px_close(
        read_px(&mut surface, 47, 100),
        [255, 0, 0, 255],
        3,
        "outer stroke half",
    );
    // Child inside the frame paints.
    assert_eq!(
        read_px(&mut surface, 140, 80),
        [0, 0, 255, 255],
        "child inside"
    );
    // Child portion past the frame edge IS clipped (160 > 150 + stroke
    // band end 154) → empty… the frame fill also ends at 150 → nothing.
    assert_eq!(
        read_px(&mut surface, 160, 80),
        [0, 0, 0, 0],
        "child clipped"
    );
}

// ── B.6 path painting end-to-end + slice marker ──────────────────────

use crate::scene::paint_data::{FillRule, PathData, PathVertex, SubPath, VertexType};

fn straight_vertex(x: f32, y: f32) -> PathVertex {
    PathVertex {
        x,
        y,
        handle_in: None,
        handle_out: None,
        vertex_type: VertexType::Straight,
    }
}

/// Ring geometry for the path goldens: an outer "square-ish bezier"
/// sub-path (a 100×100 square whose TOP edge is a cubic bulging UP to
/// local y = −15 at the midpoint (P1 = (30,−20), P2 = (70,−20):
/// y(0.5) = (3·(−20) + 3·(−20))/8 = −15)) plus an inner straight square
/// (25,25)–(75,75). Both sub-paths wind clockwise, so the fill rule is
/// the only thing deciding whether the inner region is a hole.
fn ring_path_data(rule: FillRule) -> PathData {
    PathData::new(
        rule,
        vec![
            SubPath {
                closed: true,
                vertices: vec![
                    PathVertex {
                        x: 0.0,
                        y: 0.0,
                        handle_in: None,
                        handle_out: Some((30.0, -20.0)),
                        vertex_type: VertexType::Asymmetric,
                    },
                    PathVertex {
                        x: 100.0,
                        y: 0.0,
                        handle_in: Some((-30.0, -20.0)),
                        handle_out: None,
                        vertex_type: VertexType::Asymmetric,
                    },
                    straight_vertex(100.0, 100.0),
                    straight_vertex(0.0, 100.0),
                ],
                effective_areas: Vec::new(),
            },
            SubPath {
                closed: true,
                vertices: vec![
                    straight_vertex(25.0, 25.0),
                    straight_vertex(75.0, 25.0),
                    straight_vertex(75.0, 75.0),
                    straight_vertex(25.0, 75.0),
                ],
                effective_areas: Vec::new(),
            },
        ],
    )
}

fn ring_path_shape(rule: FillRule) -> Shape {
    let mut s = rect(1, 0, 50.0, 50.0, 100.0, 100.0, 0xFF0000FF);
    s.kind = Kind::Path;
    s.path = Some(ring_path_data(rule));
    s
}

#[test]
fn path_fill_rules_disagree_on_the_center_of_the_same_contour() {
    // The two fill rules use displaced copies of the exact same contour.
    let mut pool = ShapesPool::new();
    {
        // End-to-end PATH golden through the FULL tile walk (geometry.rs has
        // unit tests for the path build; this pins the painted pixels).
        // RE-BASELINE (golden class 2): the even-odd HOLE replaces today's TS
        // polyclip fallback; the hole comes from Skia's fill rule, no boolean
        // op preprocessing.
        pool.upsert(ring_path_shape(FillRule::EvenOdd));
    }
    {
        // Fill-rule contrast through the full walk: SAME two sub-paths, both
        // wound the same way, nonzero rule → the inner region stays FILLED.
        let mut nonzero = ring_path_shape(FillRule::NonZero);
        nonzero.id = 2;
        nonzero.x += 200.0;
        pool.upsert(nonzero);
    }

    let mut surface = paint_to_surface(&pool, &Modifiers::new(), &test_viewport());

    // Ring pixel (60,60): center (60.5,60.5) → local (10.5,10.5); inside
    // the outer contour, outside the inner square → red.
    assert_eq!(read_px(&mut surface, 60, 60), [255, 0, 0, 255], "ring");
    // HOLE center (100,100): local (50.5,50.5); inside BOTH sub-paths →
    // even-odd punches it EMPTY. Exactly [0,0,0,0].
    assert_eq!(
        read_px(&mut surface, 100, 100),
        [0, 0, 0, 0],
        "even-odd hole"
    );
    // Outside the outer contour (45,60): local (−4.5,10.5) → empty.
    assert_eq!(read_px(&mut surface, 45, 60), [0, 0, 0, 0], "outside");
    // CUBIC pin (100,42): local (50.5,−7.5); above the box top (y=0) but
    // below the bulge apex (−15) → inside the cubic bulge → red. A
    // straight-edged (handles-ignored) implementation leaves this empty.
    assert_eq!(
        read_px(&mut surface, 100, 42),
        [255, 0, 0, 255],
        "cubic bulge"
    );
    // Above the apex (100,30): local (50.5,−20.5) > bulge reach → empty.
    assert_eq!(read_px(&mut surface, 100, 30), [0, 0, 0, 0], "above bulge");

    // The local pixel coordinates below are offset by (200, 0).
    assert_eq!(
        read_px(&mut surface, 300, 100),
        [255, 0, 0, 255],
        "nonzero center"
    );
    assert_eq!(
        read_px(&mut surface, 260, 60),
        [255, 0, 0, 255],
        "ring still red"
    );
}

// ── B.6 slice marker (SliceShape.ts parity: screen-stable dashes) ───

/// #bbbbbb opaque, unpremul: SLICE_OUTLINE_COLOR from SliceShape.ts.
const SLICE_GRAY: [u8; 4] = [0xBB, 0xBB, 0xBB, 0xFF];

/// A slice at world (50.5, 50.5) 200×100: half-integer placement aligns
/// the 1-device-px outline band exactly onto pixel rows/columns. DEFENSE
/// fixture: the wire sends no fills/strokes for slices, but a stray red
/// fill + thick blue stroke must be IGNORED by the marker pass.
fn slice_scene() -> ShapesPool {
    let mut s = rect(1, 0, 50.5, 50.5, 200.0, 100.0, 0xFF0000FF);
    s.kind = Kind::Slice;
    s.strokes = vec![Stroke {
        visible: true,
        blend_mode: BlendMode::Normal,
        position: StrokePosition::Center,
        cap: crate::scene::paint_data::StrokeCap::Butt,
        opacity: 1.0,
        width: 8.0,
        dash: Vec::new(),
        dash_phase: 0.0,
        paint: PaintData::Solid { rgba: 0x0000FFFF },
        border_contour: None,
    }];
    let mut pool = ShapesPool::new();
    pool.upsert(s);
    pool
}

#[test]
fn slice_paints_dashed_gray_outline_and_nothing_else() {
    // Hand-derived dash map at scale 1 (constants in DEVICE px = world
    // units here): r = 6 → the contour starts at the TL arc's end
    // (56.5, 50.5), `add_rrect` start_index 0, and runs CW along the
    // top edge. Pattern [10, 5], phase 0:
    //   ON  x ∈ [56.5, 66.5)   OFF x ∈ [66.5, 71.5)   ON x ∈ [71.5, 81.5)
    // Thickness 1 centered on the outline → top band y ∈ [50, 51].
    let mut surface = paint_to_surface(&slice_scene(), &Modifiers::new(), &test_viewport());

    // First dash: pixel (60,50) lies fully inside band × ON span.
    assert_px_close(read_px(&mut surface, 60, 50), SLICE_GRAY, 3, "first dash");
    // Gap: (68,50) center 68.5 ∈ [66.5, 71.5) → exactly empty. Also pins
    // the defended blue stroke (w=8 would cover this) never painted.
    assert_eq!(read_px(&mut surface, 68, 50), [0, 0, 0, 0], "gap");
    // Second dash pins the 15px period.
    assert_px_close(read_px(&mut surface, 73, 50), SLICE_GRAY, 3, "second dash");
    // Thickness = 1 device px: the rows above/below the band are empty.
    assert_eq!(read_px(&mut surface, 60, 49), [0, 0, 0, 0], "above band");
    assert_eq!(read_px(&mut surface, 60, 51), [0, 0, 0, 0], "below band");
    // Interior EMPTY: a slice has only the outline; the defended wire
    // fill must not paint (TS parity: SliceShape draws no fill).
    assert_eq!(read_px(&mut surface, 150, 100), [0, 0, 0, 0], "interior");

    // ROUNDED CORNER (r = 6 device px): pixel (51,50) sits entirely
    // outside the TL arc band (every point ≥ 7.1 from the arc center
    // (56.5,56.5) > outer band edge 6.5) → empty. A radius-less outline
    // with the same dash origin would paint its top band here.
    assert_eq!(read_px(&mut surface, 51, 50), [0, 0, 0, 0], "corner cut");
    // …and the arc itself paints somewhere in the corner quadrant, in
    // slice gray (phase-robust scan: the dash boundary lands mid-arc, so
    // a fixed arc pixel would pin conic arc-length measurement noise).
    let mut painted = 0;
    for y in 50..=57 {
        for x in 50..=55 {
            let px = read_px(&mut surface, x, y);
            if px[3] > 100 {
                painted += 1;
                for c in 0..3 {
                    let d = (px[c] as i16 - 0xBB_i16).abs();
                    assert!(d <= 3, "corner arc pixel ({x},{y}) wrong color: {px:?}");
                }
            }
        }
    }
    assert!(painted > 0, "TL corner arc painted no pixels");
}

#[test]
fn slice_dash_stays_screen_stable_at_zoom_2() {
    // SCREEN-STABILITY discriminator: at scale 2 (dpr 1: screen px ==
    // device px here) the dash period must still be 15 screen px
    // (10 on / 5 off), i.e. 7.5 world units. A world-unit-fixed
    // implementation would paint a 30-px period.
    // Slice at world (50.25, 50.25) → device top-left (100.5, 100.5);
    // r = 6 device px → contour start (106.5, 100.5), CW along the top:
    //   ON x ∈ [106.5, 116.5)  OFF x ∈ [116.5, 121.5)  ON x ∈ [121.5, 131.5)
    // Thickness 1 device px → top band y ∈ [100, 101].
    let mut s = rect(1, 0, 50.25, 50.25, 200.0, 100.0, 0);
    s.kind = Kind::Slice;
    let mut pool = ShapesPool::new();
    pool.upsert(s);
    let vp = Viewport {
        scale: 2.0,
        ..test_viewport()
    };
    let mut surface = paint_to_surface(&pool, &Modifiers::new(), &vp);

    assert_px_close(
        read_px(&mut surface, 110, 100),
        SLICE_GRAY,
        3,
        "first dash @2x",
    );
    // THE discriminator: device 118 is a GAP at device-stable dashing,
    // but inside the first ON span ([106.5, 126.5)) of a world-fixed one.
    assert_eq!(read_px(&mut surface, 118, 100), [0, 0, 0, 0], "gap @2x");
    assert_px_close(
        read_px(&mut surface, 124, 100),
        SLICE_GRAY,
        3,
        "second dash @2x",
    );
    // Thickness stays 1 DEVICE px: a world-fixed 1-world-unit stroke
    // would be 2 device px (band [99.5, 101.5]) and half-cover row 99.
    assert_eq!(
        read_px(&mut surface, 110, 99),
        [0, 0, 0, 0],
        "1 device px thick"
    );
    // Interior stays empty at any zoom.
    assert_eq!(
        read_px(&mut surface, 300, 200),
        [0, 0, 0, 0],
        "interior @2x"
    );
}

#[test]
fn slice_constants_are_css_px_on_high_dpr() {
    // CSS-pixel semantics discriminator: at scale 1,
    // dpr 2 the canvas factor is 2, but slice constants stay in CSS px;
    // dash 10 CSS px = 10 world units = 20 DEVICE px. Slice at world
    // (10.25, 10.25), r = 6 CSS px → contour start world (16.25, 10.25) →
    // device (32.5, 20.5), CW along the top. CSS pattern in device px:
    //   ON x ∈ [32.5, 52.5)   OFF x ∈ [52.5, 62.5)   ON x ∈ [62.5, 82.5)
    // A DEVICE-px reading (divide by scale×dpr) would halve EVERYTHING
    // incl. the radius (contour start device 26.5): ON [26.5,36.5)
    // OFF [36.5,41.5) ON [41.5,51.5) OFF [51.5,56.5) ON [56.5,66.5);
    // device x = 56 becomes a half-lit AA boundary pixel, never exactly
    // empty, so the exact-[0,0,0,0] assert still discriminates.
    let mut s = rect(1, 0, 10.25, 10.25, 200.0, 100.0, 0);
    s.kind = Kind::Slice;
    let mut pool = ShapesPool::new();
    pool.upsert(s);
    let vp = Viewport {
        scale: 1.0,
        dpr: 2.0,
        ..test_viewport()
    };
    let mut surface = paint_to_surface(&pool, &Modifiers::new(), &vp);

    // Thickness 1 CSS px = 2 device px, band y ∈ [19.5, 21.5): row 20 is
    // fully covered under both readings; use it for the dash probes.
    assert_px_close(
        read_px(&mut surface, 36, 20),
        SLICE_GRAY,
        3,
        "first dash @dpr2",
    );
    // THE discriminator: device 56 (center 56.5) is a GAP under CSS-px
    // semantics but inside a lit dash under device-px semantics.
    assert_eq!(
        read_px(&mut surface, 56, 20),
        [0, 0, 0, 0],
        "gap @dpr2 pins CSS px"
    );
    assert_px_close(
        read_px(&mut surface, 66, 20),
        SLICE_GRAY,
        3,
        "second dash @dpr2",
    );
    // Row 22 (center 22.5) is past the 2-device-px band → empty.
    assert_eq!(
        read_px(&mut surface, 36, 22),
        [0, 0, 0, 0],
        "below band @dpr2"
    );
}

// ── Component Set wrapper: editor-only, painted in z-order ───────────

fn is_component_purple(px: [u8; 4]) -> bool {
    px[3] > 0 && px[2] > 200 && px[1] < 150 && px[0] > px[1]
}

/// A page frame holding, in z-order: a blue rect under the set's top edge,
/// a 2-variant Component Set at (40, 40) 200×100, and a yellow note over
/// the set's top edge at x ∈ [100, 160).
fn component_set_scene(variants: u32) -> ShapesPool {
    let mut pool = ShapesPool::new();
    let mut page = frame(1, ROOT_PARENT, 0.0, 0.0, 300.0, 300.0, 0);
    page.blend_mode = BlendMode::PassThrough;
    pool.upsert(page);
    pool.upsert(rect(2, 1, 200.0, 30.0, 40.0, 20.0, 0x0000FFFF));
    let mut set = frame(3, 1, 40.0, 40.0, 200.0, 100.0, 0);
    set.component_set = true;
    set.blend_mode = BlendMode::PassThrough;
    pool.upsert(set);
    for i in 0..variants {
        let mut variant = frame(
            10 + i,
            3,
            20.0 + 60.0 * i as f32,
            0.0,
            40.0,
            40.0,
            0x00FF00FF,
        );
        variant.component_variant = true;
        pool.upsert(variant);
    }
    pool.upsert(rect(4, 1, 100.0, 20.0, 60.0, 60.0, 0xFFFF00FF));
    pool
}

fn purple_on_top_edge(surface: &mut Surface, xs: std::ops::Range<i32>) -> usize {
    xs.filter(|&x| is_component_purple(read_px(surface, x, 40)))
        .count()
}

#[test]
fn component_set_outline_respects_sibling_z_order() {
    let pool = component_set_scene(2);
    let relevant = pool.ids().collect();
    let mut surface = paint_to_surface_with_options(
        &pool,
        &Modifiers::new(),
        &test_viewport(),
        false,
        Some(&relevant),
    );
    assert!(
        purple_on_top_edge(&mut surface, 60..95) > 0,
        "the dashed wrapper paints over its own variant in the same tile",
    );
    for x in 100..160 {
        assert_eq!(
            read_px(&mut surface, x, 40),
            [0xFF, 0xFF, 0x00, 0xFF],
            "the note above the set hides its wrapper at x={x}",
        );
    }
    assert!(
        purple_on_top_edge(&mut surface, 200..240) > 0,
        "the wrapper paints over a layer below the set",
    );
    assert_eq!(
        read_px(&mut surface, 220, 120),
        [0, 0, 0, 0],
        "the wrapper never fills the set",
    );
}

#[test]
fn component_set_outline_needs_two_variants() {
    let mut pool = component_set_scene(1);
    pool.upsert(rect(11, 3, 85.0, 30.0, 20.0, 20.0, 0xFF0000FF));
    let mut surface = paint_to_surface(&pool, &Modifiers::new(), &test_viewport());
    assert_eq!(purple_on_top_edge(&mut surface, 40..240), 0);
}

#[test]
fn nested_component_set_outline_stays_at_the_definition() {
    let mut pool = component_set_scene(2);
    pool.upsert(Shape {
        id: 20,
        kind: Kind::Instance,
        y: 200.0,
        w: 300.0,
        h: 300.0,
        instance_variant: Some(1),
        ..Shape::default()
    });
    let mut inline = paint_to_surface(&pool, &Modifiers::new(), &test_viewport());
    assert!(purple_on_top_edge(&mut inline, 60..95) > 0);
    assert!((60..95).all(|x| !is_component_purple(read_px(&mut inline, x, 240))));
    assert_eq!(read_px(&mut inline, 80, 245), [0, 255, 0, 255]);

    let mut snapshot = surfaces::raster_n32_premul((300, 300)).expect("snapshot surface");
    snapshot_variant(
        snapshot.canvas(),
        &pool,
        &Modifiers::new(),
        &crate::render::images::EmptyImageProvider,
        1,
        0.0,
        0.0,
        1.0,
        None,
        &crate::render::text::EmptyTextLayoutProvider,
        &crate::render::programs::NoPrograms,
    );
    assert_eq!(purple_on_top_edge(&mut snapshot, 60..95), 0);
    assert_eq!(read_px(&mut snapshot, 80, 45), [0, 255, 0, 255]);
}

#[test]
fn component_set_outline_never_reaches_an_export() {
    let pool = component_set_scene(2);
    let mut surface = surfaces::raster_n32_premul((512, 512)).expect("raster surface");
    paint_export_subtree(
        surface.canvas(),
        &pool,
        &Modifiers::new(),
        &crate::render::images::EmptyImageProvider,
        &crate::render::instances::EmptyInstanceProvider,
        &crate::render::text::EmptyTextLayoutProvider,
        &crate::render::programs::NoPrograms,
        1,
        &skia_safe::Matrix::new_identity(),
        1.0,
        skia_safe::Color::TRANSPARENT,
    );
    assert_eq!(purple_on_top_edge(&mut surface, 40..240), 0);
}

#[test]
fn invisible_shape_paints_nothing() {
    let mut pool = ShapesPool::new();
    let mut r = rect(1, 0, 0.0, 0.0, 100.0, 100.0, 0xFF0000FF);
    r.visible = false;
    pool.upsert(r);

    // `paint_tile` clears the tile to TRANSPARENT, and the invisible shape
    // contributes nothing → the pixel stays transparent black.
    let mut surface = paint_to_surface(&pool, &Modifiers::new(), &test_viewport());
    assert_eq!(
        read_px(&mut surface, 50, 50),
        [0, 0, 0, 0],
        "invisible shape must not paint (tile stays transparent)"
    );
}

// ── C.3 rounded / squircle frame clipping (re-baseline, matrix §5) ──────
// Fixes the TS sharp-rect clip bug (traits/ClipRegion.ts:25: `rect(...)`,
// no radii): a clipContent frame with cornerRadius/cornerSmoothing must
// clip its children by the ROUNDED / SQUIRCLE silhouette, not a sharp box.

#[test]
fn child_clips_respect_rounding_smoothing_and_the_frame_transform() {
    // These disjoint clip scopes share a tile without sharing any child geometry.
    let mut pool = ShapesPool::new();
    {
        // CONFIRMING golden (re-baseline): the rounded-corner clip is the case
        // today's TS sharp-rect mask gets WRONG (traits/ClipRegion.ts:25 masks
        // with `rect(...)`, ignoring radii). render-core must clip by the ARC.
        // Frame (40,40) 200×200, cornerRadius 24, clipContent. A child rect
        // covers the whole frame body, so the frame's TOP-LEFT corner region
        // is filled by the child only where the rounded clip admits it.
        //
        // Probe two pixels INSIDE the frame's top-left corner square (the
        // 24×24 box from the frame origin (40,40) to (64,64)):
        //   • OUTSIDE the r=24 arc: local (2,2) from the corner, distance
        //     from arc center (24,24) ≈ 31 > 24 → CLIPPED (empty). A sharp-rect
        //     clip (today's TS bug) would paint this pixel.
        //   • INSIDE the arc: near the corner-square's inner diagonal, e.g.
        //     local (30,30), distance ≈ 8.5 < 24 → child VISIBLE.
        let mut f = frame(1, 0, 40.0, 40.0, 200.0, 200.0, 0);
        f.clip_content = true;
        f.corner_radius = [24.0; 4];
        pool.upsert(f);
        // Child fully covers the frame body (LOCAL (0,0) → WORLD (40,40)).
        pool.upsert(rect(2, 1, 0.0, 0.0, 200.0, 200.0, 0xFF0000FF));
    }
    {
        // The RED→GREEN test: today's clip (clip_rrect) IGNORES corner_smoothing
        // entirely, so a squircle frame clips with a plain circular-arc rrect.
        // After the cutover the clip routes through `silhouette`, which honors
        // cornerSmoothing: the child is clipped by the SQUIRCLE, whose
        // edge-approach onset cuts inward MORE than the rrect arc (geometry.rs:
        // `squircle_transition_cuts_inside_the_plain_rrect`).
        //
        // Frame (0,0) 200×200, r=60, cs=1.0 (max smoothing), clipContent; child
        // covers the whole body. World == local (frame at origin). Pixel
        // (48,198) on the bottom edge near the BL corner is one of exactly two
        // pixels that solidly distinguish the two clips: the rrect's bottom edge
        // there is still STRAIGHT (fully painted, α≈253), while the squircle's
        // onset has already pulled the contour inward (α=0). A circular-arc clip
        // (today's bug) paints it; the squircle clips it.
        let mut f = frame(3, 0, 280.0, 0.0, 200.0, 200.0, 0);
        f.clip_content = true;
        f.corner_radius = [60.0; 4];
        f.corner_smoothing = 1.0;
        pool.upsert(f);
        pool.upsert(rect(4, 3, 0.0, 0.0, 200.0, 200.0, 0x33CC66FF));
    }
    {
        // A.4 confirmation: the clip is pushed inside the node matrix scope, so
        // a rotated clipping frame clips its child by the ROTATED rounded
        // boundary. Frame (60,60) 120×120, r=40, clipContent, rotation 45°
        // about its center (120,120); child covers the body.
        //
        // The frame's TOP-LEFT corner (local (0,0)) rotates to the LEFT vertex
        // of the diamond at world (120 − 60√2, 120) ≈ (35.1, 120). The rounded
        // clip cuts that vertex. Probe a pixel just inside that rotated vertex
        // tip (empty (rounded cut on the rotated boundary)) and the rotated
        // center: visible.
        let mut f = frame(5, 0, 60.0, 320.0, 120.0, 120.0, 0);
        f.clip_content = true;
        f.corner_radius = [40.0; 4];
        f.rotation = 45.0;
        pool.upsert(f);
        pool.upsert(rect(6, 5, 0.0, 0.0, 120.0, 120.0, 0x0D99FFFF));
    }

    let mut surface = paint_to_surface(&pool, &Modifiers::new(), &test_viewport());

    // World (42,42) = local-from-corner (2,2): outside the arc → clipped.
    assert_eq!(
        read_px(&mut surface, 42, 42),
        [0, 0, 0, 0],
        "outside-arc corner pixel must be clipped (sharp-rect bug fix)"
    );
    // World (70,70) = local-from-corner (30,30): inside the arc → visible.
    assert_eq!(
        read_px(&mut surface, 70, 70),
        [255, 0, 0, 255],
        "inside-arc pixel must show the child"
    );

    // The local pixel coordinates below are offset by (280, 0).
    // Squircle cuts further inward than the rrect along the edge approach.
    assert_eq!(
        read_px(&mut surface, 328, 198),
        [0, 0, 0, 0],
        "squircle clip cuts where a circular-arc clip would still paint"
    );
    // Deep interior: visible under any reasonable corner shape.
    assert_eq!(
        read_px(&mut surface, 380, 100),
        [51, 204, 102, 255],
        "interior child pixel stays visible"
    );

    // The local pixel coordinates below are offset by (0, 260).
    // Left diamond vertex tip (world ≈ (37,120)): the r=40 rounded corner
    // cuts the tip on the rotated boundary → clipped. A sharp-rect clip
    // would still paint up to the very tip.
    assert_eq!(
        read_px(&mut surface, 37, 380),
        [0, 0, 0, 0],
        "rotated rounded clip cuts the diamond's corner tip"
    );
    // Rotated center stays inside the clip → child visible.
    assert_eq!(
        read_px(&mut surface, 120, 380),
        [13, 153, 255, 255],
        "rotated frame center shows the child"
    );
}

// ── C.8 tile-local paint walk (ids_in + ancestor prune) ──────────────

/// Simulate the pruned DFS that `paint_tile` / `paint_subtree` run, counting
/// how many nodes are VISITED (recursed into) for a given `relevant` set. The
/// predicate is identical to production: recurse into a root/child C iff
/// `relevant.contains(C)`. Pure over the pool: no Skia, no canvas.
fn count_visited(pool: &ShapesPool, relevant: &HashSet<u32>) -> usize {
    fn walk(pool: &ShapesPool, id: u32, relevant: &HashSet<u32>, n: &mut usize) {
        *n += 1;
        for &child in pool.children_of(id) {
            if relevant.contains(&child) {
                walk(pool, child, relevant, n);
            }
        }
    }
    let mut n = 0usize;
    for &root in pool.children_of(ROOT_PARENT) {
        if relevant.contains(&root) {
            walk(pool, root, relevant, &mut n);
        }
    }
    n
}

#[test]
fn relevant_set_includes_candidate_ancestors() {
    // Chain root(1) → child(2) → grandchild(3). A tile holding ONLY the
    // grandchild's body lists candidate {3}; `relevant` must pull in 2 and 1
    // so the DFS can reach 3 through its parent chain (clip + matrix).
    let mut pool = ShapesPool::new();
    pool.upsert(frame(1, 0, 0.0, 0.0, 1000.0, 1000.0, 0));
    pool.upsert(frame(2, 1, 0.0, 0.0, 500.0, 500.0, 0));
    pool.upsert(rect(3, 2, 0.0, 0.0, 50.0, 50.0, 0xFF0000FF));

    let candidates: HashSet<u32> = [3].into_iter().collect();
    let relevant = relevant_ids_for_tile(&candidates, &pool);
    assert!(relevant.contains(&3), "candidate itself is relevant");
    assert!(
        relevant.contains(&2),
        "parent is relevant (clip/matrix chain)"
    );
    assert!(relevant.contains(&1), "grandparent root is relevant");
    assert_eq!(relevant.len(), 3, "exactly the chain, no extra siblings");
}

#[test]
fn relevant_set_excludes_unrelated_subtrees() {
    // Two sibling subtrees under root. A tile candidate in subtree A must NOT
    // pull subtree B into `relevant`: B's DFS is pruned entirely.
    let mut pool = ShapesPool::new();
    pool.upsert(frame(1, 0, 0.0, 0.0, 100.0, 100.0, 0)); // subtree A root
    pool.upsert(rect(2, 1, 0.0, 0.0, 50.0, 50.0, 0xFF0000FF)); // A child (candidate)
    pool.upsert(frame(3, 0, 5000.0, 5000.0, 100.0, 100.0, 0)); // subtree B root
    pool.upsert(rect(4, 3, 0.0, 0.0, 50.0, 50.0, 0x00FF00FF)); // B child

    let candidates: HashSet<u32> = [2].into_iter().collect();
    let relevant = relevant_ids_for_tile(&candidates, &pool);
    assert!(
        relevant.contains(&1) && relevant.contains(&2),
        "subtree A in"
    );
    assert!(
        !relevant.contains(&3) && !relevant.contains(&4),
        "subtree B pruned"
    );
    // The pruned DFS visits ONLY A's two nodes, never B's.
    assert_eq!(count_visited(&pool, &relevant), 2, "only subtree A walked");
}

#[test]
fn one_tile_visit_count_is_sublinear_in_scene_size() {
    // The O(scene)-per-tile gap closer: 1024 rects, each in its OWN tile (a
    // 32×32 grid spaced > TILE_SIZE apart, all at root). Painting ONE tile
    // visits only the handful of candidates the indexer placed there: NOT
    // the whole 1024-node pool. We pin < 50 visits (one tile holds ~1 rect).
    let mut pool = ShapesPool::new();
    let mut id = 1u32;
    let spacing = TILE_SIZE + 100.0; // > one tile apart → distinct tiles
    for gx in 0..32 {
        for gy in 0..32 {
            let x = gx as f32 * spacing;
            let y = gy as f32 * spacing;
            pool.upsert(rect(id, 0, x, y, 40.0, 40.0, 0xFF0000FF));
            id += 1;
        }
    }
    assert_eq!(pool.len(), 1024, "1024 separated rects");

    // The rect at grid (3,4) lives at world (≈1836, ≈2448). Its tile bucket
    // (at scale 1, dpr 1) holds just that one id: simulate `grid.ids_in`.
    let target_x = 3.0 * spacing;
    let target_y = 4.0 * spacing;
    // Find the id whose origin is at the target cell (the only candidate).
    let candidate = pool
        .ids()
        .find(|&i| {
            let s = pool.get(i).unwrap();
            (s.x - target_x).abs() < 1.0 && (s.y - target_y).abs() < 1.0
        })
        .expect("target rect exists");
    let candidates: HashSet<u32> = [candidate].into_iter().collect();
    let relevant = relevant_ids_for_tile(&candidates, &pool);

    let visited = count_visited(&pool, &relevant);
    assert!(
        visited < 50,
        "one-tile paint visited {visited} nodes: must be sub-linear (< 50), not ~1024"
    );
    // For this flat scene it's exactly the lone candidate.
    assert_eq!(
        visited, 1,
        "a flat well-separated scene visits exactly its candidate"
    );
}

#[test]
fn pruned_walk_is_pixel_identical_to_full_walk_equivalence() {
    // EQUIVALENCE: painting `build_scene` with a correctly-derived `relevant`
    // set (every shape whose AABB touches tile (0,0), plus ancestors) must be
    // PIXEL-IDENTICAL to the unpruned (`None`) walk. This is the in-code proof
    // that the prune is a pure optimization: the committed golden uses the
    // `None` path, so a divergence here would mean the prune drops a node that
    // should paint (a correctness bug).
    let (pool, vp) = build_scene();

    // Full walk (None): the golden's path.
    let mut full = paint_to_surface(&pool, &Modifiers::new(), &vp);

    // Pruned walk: derive candidates as every shape whose mapped AABB touches
    // tile (0,0) (exactly what the grid indexer would record) then add
    // ancestors. (build_scene's shapes all fall in tile (0,0).)
    let candidates: HashSet<u32> = pool.ids().collect();
    let relevant = relevant_ids_for_tile(&candidates, &pool);
    let mut pruned = surfaces::raster_n32_premul((512, 512)).expect("raster surface");
    paint_tile(
        pruned.canvas(),
        (0, 0),
        0,
        &pool,
        &Modifiers::new(),
        &vp,
        &crate::render::images::EmptyImageProvider,
        &crate::render::instances::EmptyInstanceProvider,
        &crate::render::text::EmptyTextLayoutProvider,
        &crate::render::programs::NoPrograms,
        crate::render::lod::lod_flags_for(vp.scale),
        false, // fast_mode off: full fidelity
        Some(&relevant),
    );

    // Compare a spread of probe pixels (frame body, clipped child, rounded
    // child, free rect): identical on both paths.
    for &(x, y) in &[(60, 60), (130, 110), (70, 70), (350, 350), (10, 10)] {
        assert_eq!(
            read_px(&mut full, x, y),
            read_px(&mut pruned, x, y),
            "pruned vs full walk differ at ({x},{y})"
        );
    }
}

#[test]
fn cross_tile_clip_child_inherits_frame_clip_under_prune() {
    // CORRECTNESS the ancestor inclusion protects: a clipping frame whose
    // BODY is in another tile must still clip a child that lands in THIS tile.
    // Frame (1) clipContent at world (0,0) 600×600: spans tiles (0,0) and
    // (1,1). Child (2) at LOCAL (520,520) → world (520,520), 200×200: its body
    // straddles tile (1,1) but the clip trims it to the frame's 600×600 box,
    // so world (560,560) is INSIDE the frame and painted, world (605,605) is
    // OUTSIDE the frame and clipped away. We paint tile (1,1) with a `relevant`
    // set derived from candidate {2}, which MUST pull in frame 1 so the clip
    // applies. Without ancestor inclusion the child would paint UNCLIPPED.
    let mut pool = ShapesPool::new();
    let mut f = frame(1, 0, 0.0, 0.0, 600.0, 600.0, 0);
    f.clip_content = true;
    pool.upsert(f);
    pool.upsert(rect(2, 1, 520.0, 520.0, 200.0, 200.0, 0xFF0000FF));

    let candidates: HashSet<u32> = [2].into_iter().collect();
    let relevant = relevant_ids_for_tile(&candidates, &pool);
    assert!(
        relevant.contains(&1),
        "clipping frame ancestor must be relevant"
    );

    // Paint tile (1,1) (world [512,1024)) with the prune set.
    let mut surface = surfaces::raster_n32_premul((512, 512)).expect("raster surface");
    paint_tile(
        surface.canvas(),
        (1, 1),
        0,
        &pool,
        &Modifiers::new(),
        &test_viewport(),
        &crate::render::images::EmptyImageProvider,
        &crate::render::instances::EmptyInstanceProvider,
        &crate::render::text::EmptyTextLayoutProvider,
        &crate::render::programs::NoPrograms,
        crate::render::lod::lod_flags_for(test_viewport().scale),
        false, // fast_mode off: full fidelity
        Some(&relevant),
    );
    // Tile (1,1) maps world (512,512) to local (0,0). World (560,560) → tile
    // px (48,48): inside the frame (≤600) → child red painted (clip kept it).
    assert_eq!(
        read_px(&mut surface, 48, 48),
        [255, 0, 0, 255],
        "inside frame clip → painted"
    );
    // World (605,605) → tile px (93,93): OUTSIDE the frame (>600) → clipped.
    assert_eq!(
        read_px(&mut surface, 93, 93),
        [0, 0, 0, 0],
        "outside frame clip → trimmed"
    );
}

// ── composite paint-order lock (every pass coexisting on one node) ────────

/// Build the composite scene: ONE container (frame) carrying simultaneously
/// every paint pass, over a transparent tile, plus an overflowing child.
///
/// Frame (id 2) at WORLD (50,50) 200×200; body box (50,50)-(250,250):
///   * own fill GREEN 0x00FF00FF;
///   * own center stroke RED w=8 (so the frame is NOT a single-drawable
///     container (`has_own_drawable` is true) and the D2 alpha layer is
///     forced even with one child);
///   * dropShadow BLACK offset (40,40), radius 0, spread 0 → a CRISP copy of
///     the frame silhouette translated to WORLD (90,90)-(290,290), painted
///     UNDER the body (and BEFORE the clip, so it is unclipped);
///   * innerShadow BLACK 0xCC offset (0,20), radius 8 → darkens the interior
///     near the TOP edge (the offset's source edge), painted OVER the fill
///     AND over the children;
///   * layer blur radius 2 → σ 1 (small: edges soften ≈1px, flat regions
///     ≥4px from any edge read the unblurred value) wrapping the WHOLE scope;
///   * opacity 0.5 (D2 flatten) AND blend MULTIPLY (D4) → ONE combined group
///     layer carrying both;
///   * clip_content true;
///   * child (id 3) at LOCAL (150,150) 200×200 → WORLD (200,200)-(400,400),
///     BLUE fill: overflows the frame's (50,50)-(250,250) clip on the
///     bottom-right.
///
/// NO BACKDROP: the tile starts transparent. The MULTIPLY group layer
/// composites against the transparent tile, where Porter-Duff multiply
/// reduces to `src` (multiply(src, dst=0, dst_a=0) = src·(1−0) = src), so
/// the blend is PRESENT (counted in the save_layer tally) but acts as
/// identity, keeping the pixel math computable: the flattened opaque subtree
/// composites at α 0.5 → unpremul color unchanged, alpha = flat_alpha × 0.5.
fn build_composite_scene() -> ShapesPool {
    use crate::scene::paint_data::{Effect, EffectKind, Stroke, StrokePosition};
    let mut pool = ShapesPool::new();

    let mut f = frame(2, 0, 50.0, 50.0, 200.0, 200.0, 0x00FF00FF);
    f.clip_content = true;
    f.opacity = 0.5;
    f.blend_mode = BlendMode::Multiply;
    f.strokes = vec![Stroke {
        visible: true,
        blend_mode: BlendMode::Normal,
        position: StrokePosition::Center,
        cap: crate::scene::paint_data::StrokeCap::Butt,
        opacity: 1.0,
        width: 8.0,
        dash: Vec::new(),
        dash_phase: 0.0,
        paint: PaintData::Solid { rgba: 0xFF0000FF },
        border_contour: None,
    }];
    f.effects = vec![
        Effect {
            program: None,
            kind: EffectKind::DropShadow,
            blend_mode: BlendMode::Normal,
            visible: true,
            rgba: 0x000000FF,
            offset: (40.0, 40.0),
            radius: 0.0,
            spread: 0.0,
        },
        Effect {
            program: None,
            kind: EffectKind::InnerShadow,
            blend_mode: BlendMode::Normal,
            visible: true,
            rgba: 0x000000CC,
            offset: (0.0, 20.0),
            radius: 8.0,
            spread: 0.0,
        },
        Effect {
            program: None,
            kind: EffectKind::Blur,
            blend_mode: BlendMode::Normal,
            visible: true,
            rgba: 0,
            offset: (0.0, 0.0),
            radius: 2.0,
            spread: 0.0,
        },
    ];
    pool.upsert(f);

    // Overflowing child: world (200,200)-(400,400), clipped to the frame.
    pool.upsert(rect(3, 2, 150.0, 150.0, 200.0, 200.0, 0x0000FFFF));

    pool
}

#[test]
fn composite_paint_order_holds_across_all_passes() {
    // ORDER-CONTRACT LOCK before phase-5 text lands on top: one node with
    // own fill + own stroke + dropShadow + innerShadow + layer blur +
    // opacity 0.5 + a real MULTIPLY blend + clip_content + an overflowing
    // child, rendered through the full `paint_tile` walk. Four pixels
    // discriminate the order; the save_layer count is the structural
    // backstop. Probe coordinates are device px (scale 1, dpr 1, tile (0,0),
    // so device == world); read_px returns UNPREMUL RGBA. Group opacity 0.5
    // halves every flattened-subtree alpha to 128.
    let pool = build_composite_scene();

    reset_save_layer_count();
    let mut surface = paint_to_surface(&pool, &Modifiers::new(), &test_viewport());

    // (1) SHADOW IS UNDER THE FILL: a drop-shadow-band pixel OUTSIDE the
    // body shows shadow, not fill. World (270,270): inside the offset shadow
    // band (90,90)-(290,290) but OUTSIDE the body (x=270>250) and outside
    // the child's clipped region (the child is trimmed at the frame's 250
    // bound) → bare black shadow. Crisp (radius 0); the nearest band edge
    // (x=290, y=290) is ≈19px away, far from the σ=1 blur. Flattened black
    // opaque → group α 0.5 → unpremul [0,0,0,128].
    assert_px_close(
        read_px(&mut surface, 270, 270),
        [0, 0, 0, 128],
        4,
        "drop shadow band outside the body shows shadow (under the fill)",
    );

    // (2) BODY SHOWS FILL, NOT SHADOW (the shadow is UNDER) AND the group
    // opacity flattened (alpha reflects 0.5). World (150,150): deep interior
    // of the body; the shadow band ALSO covers it (band is (90,90)-(290,290)),
    // but the green fill paints OVER the shadow → green wins. 100px from the
    // top edge so the inner shadow (offset (0,20) r8) has fallen off; ≥4px
    // from every edge so the σ=1 blur and the center stroke (≤4px from the
    // outline) don't reach. Not covered by the child (child starts world 200).
    // Flattened opaque green → group α 0.5 → unpremul [0,255,0,128].
    // The alpha 128 = 0.5×255 IS the group-opacity-flatten discriminator.
    assert_px_close(
        read_px(&mut surface, 150, 150),
        [0, 255, 0, 128],
        4,
        "body interior shows fill over shadow; alpha 128 = group opacity 0.5",
    );

    // (3) INNER SHADOW IS OVER THE FILL: a pixel just inside the top edge is
    // DARKENED by the inner shadow vs the pure fill. World (150,56): 6px below
    // the top edge (50), inside the body. The innerShadow (offset (0,20)) is
    // STRONGEST at the top edge it offsets FROM (the SrcOut chain inverts the
    // shifted-down source alpha; see effects.rs), so the green fill here is
    // darkened toward black. The SrcOut/blur chain is hard to pin exactly
    // (the inner-shadow goldens use inequality asserts for the same reason),
    // so we assert the DIRECTION: the green channel is clearly below the pure
    // fill's 255 (probe 2), while still green-dominant (R,B ≈ 0). Above the
    // shadow band (y=56 < 90) and not under the child. Alpha stays 128 (the
    // inner shadow is OVER opaque green → still opaque pre-flatten).
    let top = read_px(&mut surface, 150, 56);
    assert!(
        top[1] < 200,
        "inner shadow over the fill darkens the green near the top edge: {top:?}"
    );
    assert!(
        top[0] < 40 && top[2] < 40,
        "darkened pixel stays green-dominant (inner shadow is black): {top:?}"
    );
    assert!(
        (top[3] as i16 - 128).abs() <= 6,
        "inner shadow over opaque fill keeps the group-flattened alpha: {top:?}"
    );

    // (4) THE CLIP BOUNDS THE CHILD: a child pixel OUTSIDE the clip
    // silhouette is empty. World (300,300): the child spans world
    // (200,200)-(400,400) but the frame clips to (50,50)-(250,250), so
    // x=300>250 AND y=300>250 are trimmed. The drop-shadow band also ends at
    // (290,290), so nothing paints here → fully transparent.
    assert_eq!(
        read_px(&mut surface, 300, 300),
        [0, 0, 0, 0],
        "child pixel outside the frame clip is empty",
    );

    // STRUCTURAL BACKSTOP: the combined D2-alpha+D4-blend group layer (1) +
    // the layer blur (1) = 2 save_layer calls. The frame is NOT a
    // single-drawable container (it has own fill+stroke), so the alpha layer
    // is forced; the multiply folds into the SAME layer (never two stacked).
    assert_eq!(
        save_layer_count(),
        2,
        "one combined group layer (alpha+blend) + one blur layer",
    );
}

/// Holistic golden for the composite scene: a backstop next to the
/// order-discriminating pixel asserts above. Generate/refresh with
/// UPDATE_GOLDEN=1; a missing committed golden FAILS (never silently passes).
#[test]
fn composite_paint_order_matches_golden() {
    let pool = build_composite_scene();
    let mut surface = paint_to_surface(&pool, &Modifiers::new(), &test_viewport());
    let image = surface.image_snapshot();
    let png = image
        .encode(None, EncodedImageFormat::PNG, None)
        .expect("png")
        .as_bytes()
        .to_vec();

    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("golden")
        .join("composite_order.png");
    if golden_update_requested() {
        std::fs::create_dir_all(path.parent().unwrap()).expect("create golden dir");
        std::fs::write(&path, &png).expect("write golden");
        eprintln!(
            "composite_paint_order_matches_golden: wrote baseline to {}",
            path.display()
        );
        return;
    }
    assert!(
        path.exists(),
        "missing golden {}: run with UPDATE_GOLDEN=1 to (re)generate",
        path.display()
    );
    let expected = std::fs::read(&path).expect("read golden");
    assert_image_close(&png, &expected, 2, 0.01);
}

// ── B1: the TILE BAKE keeps effects in fast-mode (no cache poisoning) ─────
// A tile bake writes the CACHE; a cached tile must be FULL-FIDELITY. Dropping an
// effect during a gesture would bake an effect-LESS tile that persists until the
// settle re-bake: the "blur, no blur" FLICKER the user reported. (Dropping
// effects only works on a transient target that is never cached; we have no transient path,
// so the bake stays full-fidelity in BOTH modes.) These pin that a fast-mode bake
// paints the same drop shadow / layer blur as a rest bake.

#[test]
fn rest_and_fast_bakes_keep_drop_shadows_and_layer_blur() {
    let mut pool = ShapesPool::new();
    let mut shadow = rect(1, ROOT_PARENT, 100.0, 100.0, 100.0, 100.0, 0xFF0000FF);
    shadow.effects = vec![Effect {
        program: None,
        kind: EffectKind::DropShadow,
        blend_mode: BlendMode::Normal,
        visible: true,
        rgba: 0x000000FF,
        offset: (-20.0, 0.0),
        radius: 0.0,
        spread: 0.0,
    }];
    pool.upsert(shadow);
    let mut blur = rect(2, ROOT_PARENT, 300.0, 100.0, 100.0, 100.0, 0xFF0000FF);
    blur.effects = vec![Effect {
        program: None,
        kind: EffectKind::Blur,
        blend_mode: BlendMode::Normal,
        visible: true,
        rgba: 0,
        offset: (0.0, 0.0),
        radius: 16.0,
        spread: 0.0,
    }];
    pool.upsert(blur);
    let vp = test_viewport();
    let modifiers = Modifiers::new();

    // The crisp band and Gaussian tail are outside both disjoint bodies.
    // Neither effect can make the other probe pass if fast mode drops it.
    for fast in [false, true] {
        let mut surface = paint_to_surface_fast(&pool, &modifiers, &vp, fast);
        let shadow_pixel = read_px(&mut surface, 90, 150);
        assert!(
            shadow_pixel[3] > 200,
            "missing shadow (fast={fast}, got {shadow_pixel:?})"
        );
        let blur_pixel = read_px(&mut surface, 415, 150);
        assert!(
            blur_pixel[3] > 0,
            "missing blur tail (fast={fast}, got {blur_pixel:?})"
        );
    }
}

// ── B.1a: bidirectional per-instance visibility override ────────────────
//
// An instance paints its variant subtree through the override lens. A variant
// child bound to a `visible` component-property resolves its EFFECTIVE
// visibility from the instance's value, in BOTH directions:
//   * a default-HIDDEN child (wire `visible == false`) is SHOWN when the
//     instance sets the prop TRUE: the regression this pins (the old
//     `if !s.visible { return }` short-circuited before the lens could un-hide);
//   * a default-SHOWN child is HIDDEN when the instance sets the prop FALSE.
//
// Below the snapshot promotion threshold (`EmptyInstanceProvider` → no baked
// snapshot) the instance paints the variant subtree INLINE through the lens:
// the exact production path for the bug.
#[test]
fn variant_root_drag_does_not_move_instance_content() {
    let mut pool = ShapesPool::new();
    pool.upsert(frame(10, ROOT_PARENT, 10.0, 10.0, 100.0, 100.0, 0));
    pool.upsert(rect(11, 10, 20.0, 20.0, 40.0, 40.0, 0xFF0000FF));
    pool.upsert(Shape {
        id: 20,
        parent: ROOT_PARENT,
        kind: Kind::Instance,
        x: 200.0,
        y: 200.0,
        w: 100.0,
        h: 100.0,
        instance_variant: Some(10),
        ..Shape::default()
    });
    for grouped in [false, true] {
        let mut modifiers = Modifiers::new();
        if grouped {
            modifiers.set_translation_group(&[10], 100.0, 0.0);
        } else {
            modifiers.set_modifier(10, 100.0, 0.0);
        }
        let mut surface = paint_to_surface(&pool, &modifiers, &test_viewport());
        assert_eq!(
            read_px(&mut surface, 140, 40),
            [255, 0, 0, 255],
            "the source variant must follow its drag"
        );
        assert_eq!(
            read_px(&mut surface, 240, 240),
            [255, 0, 0, 255],
            "the instance must keep its content at its own origin (grouped={grouped})"
        );
        assert_eq!(
            read_px(&mut surface, 340, 240),
            [0, 0, 0, 0],
            "source placement must not translate instance content"
        );
    }
}

#[test]
fn variant_root_rotation_is_placement_but_instance_and_child_rotations_are_content() {
    for live in [false, true] {
        for grouped in [false, true] {
            let mut pool = ShapesPool::new();
            let mut variant = frame(10, ROOT_PARENT, 10.0, 10.0, 100.0, 80.0, 0);
            variant.rotation = 37.0;
            variant.clip_content = true;
            pool.upsert(variant);
            let mut child = rect(11, 10, 20.0, 10.0, 30.0, 10.0, 0xFF0000FF);
            child.rotation = if live { 0.0 } else { 90.0 };
            pool.upsert(child);
            pool.upsert(rect(12, 10, -30.0, 30.0, 20.0, 20.0, 0x0000FFFF));
            pool.upsert(Shape {
                id: 20,
                parent: ROOT_PARENT,
                kind: Kind::Instance,
                x: 200.0,
                y: 200.0,
                w: 100.0,
                h: 80.0,
                rotation: if live { 0.0 } else { 90.0 },
                instance_variant: Some(10),
                ..Shape::default()
            });
            let mut modifiers = Modifiers::new();
            if live {
                modifiers.set_box(10, 10.0, 10.0, 100.0, 80.0, 90.0, 0.0, false);
                modifiers.set_box(11, 20.0, 10.0, 30.0, 10.0, 90.0, 0.0, false);
                modifiers.set_box(20, 200.0, 200.0, 100.0, 80.0, 90.0, 0.0, false);
            }
            if grouped {
                modifiers.set_translation_group(&[10], 100.0, 70.0);
            } else {
                modifiers.set_modifier(10, 100.0, 70.0);
            }
            let mut surface = paint_to_surface(&pool, &modifiers, &test_viewport());
            assert_eq!(read_px(&mut surface, 265, 225), [255, 0, 0, 255],
                "instance and child rotations remain, root pose cancels (live={live}, grouped={grouped})");
            assert_eq!(
                read_px(&mut surface, 275, 235),
                [0, 0, 0, 0],
                "the child rotation must still affect its silhouette"
            );
            assert_eq!(
                read_px(&mut surface, 250, 170),
                [0, 0, 0, 0],
                "the source clip still clips overflow inside the rotated instance"
            );
        }
    }
}

#[test]
fn variant_snapshot_ignores_root_drag_but_keeps_child_edits_and_padding() {
    let mut pool = ShapesPool::new();
    pool.upsert(frame(10, ROOT_PARENT, 10.0, 10.0, 100.0, 100.0, 0));
    pool.upsert(rect(11, 10, 20.0, 20.0, 40.0, 40.0, 0xFF0000FF));
    for move_child in [false, true] {
        let mut modifiers = Modifiers::new();
        modifiers.set_modifier(10, 100.0, 70.0);
        if move_child {
            modifiers.set_modifier(11, 30.0, 0.0);
        }
        let mut surface = surfaces::raster_n32_premul((140, 140)).expect("snapshot surface");
        // Ten units of surrounding padding; the body begins at (10,10).
        snapshot_variant(
            surface.canvas(),
            &pool,
            &modifiers,
            &crate::render::images::EmptyImageProvider,
            10,
            0.0,
            0.0,
            1.0,
            None,
            &crate::render::text::EmptyTextLayoutProvider,
            &crate::render::programs::NoPrograms,
        );
        let x = if move_child { 80 } else { 40 };
        assert_eq!(
            read_px(&mut surface, x, 40),
            [255, 0, 0, 255],
            "snapshots keep content changes while excluding source-root placement"
        );
        assert_eq!(
            read_px(&mut surface, 5, 5),
            [0, 0, 0, 0],
            "padding stays transparent"
        );
    }
}

#[test]
fn variant_snapshot_cancels_root_rotation_at_scaled_padded_bake_origin() {
    let mut pool = ShapesPool::new();
    let mut variant = frame(10, ROOT_PARENT, 31.0, 27.0, 100.0, 80.0, 0);
    variant.rotation = 37.0;
    variant.fills = solid_fills(0x0000FFFF);
    variant.effects = vec![Effect {
        program: None,
        kind: EffectKind::DropShadow,
        blend_mode: BlendMode::Normal,
        visible: true,
        rgba: 0x000000FF,
        offset: (-20.0, 0.0),
        radius: 0.0,
        spread: 0.0,
    }];
    pool.upsert(variant);
    let mut child = rect(11, 10, 20.0, 10.0, 30.0, 10.0, 0xFF0000FF);
    child.rotation = 90.0;
    pool.upsert(child);
    for live in [false, true] {
        for move_child in [false, true] {
            let mut modifiers = Modifiers::new();
            if live {
                modifiers.set_box(10, 131.0, 97.0, 100.0, 80.0, 90.0, 0.0, false);
            }
            if move_child {
                modifiers.set_modifier(11, 30.0, 0.0);
            }
            let mut surface = surfaces::raster_n32_premul((280, 240)).expect("snapshot surface");
            // Bake left/top (11,17) leave (20,10) padding around the source body.
            snapshot_variant(
                surface.canvas(),
                &pool,
                &modifiers,
                &crate::render::images::EmptyImageProvider,
                10,
                11.0,
                17.0,
                2.0,
                None,
                &crate::render::text::EmptyTextLayoutProvider,
                &crate::render::programs::NoPrograms,
            );
            let x = if move_child { 170 } else { 110 };
            assert_eq!(
                read_px(&mut surface, x, 50),
                [255, 0, 0, 255],
                "scaled padded snapshots retain child rotation/edits (live={live})"
            );
            assert_eq!(read_px(&mut surface, 5, 5), [0, 0, 0, 0]);
            assert_eq!(
                read_px(&mut surface, 10, 100),
                [0, 0, 0, 255],
                "the root shadow remains in the padded margin"
            );
        }
    }
}

#[test]
fn variant_child_drag_still_updates_instance_content() {
    let mut pool = ShapesPool::new();
    pool.upsert(frame(10, ROOT_PARENT, 10.0, 10.0, 100.0, 100.0, 0));
    pool.upsert(rect(11, 10, 20.0, 20.0, 40.0, 40.0, 0xFF0000FF));
    pool.upsert(Shape {
        id: 20,
        parent: ROOT_PARENT,
        kind: Kind::Instance,
        x: 200.0,
        y: 200.0,
        w: 100.0,
        h: 100.0,
        instance_variant: Some(10),
        ..Shape::default()
    });
    let mut modifiers = Modifiers::new();
    modifiers.set_modifier(10, 100.0, 0.0);
    modifiers.set_modifier(11, 30.0, 0.0);
    let mut surface = paint_to_surface(&pool, &modifiers, &test_viewport());
    assert_eq!(
        read_px(&mut surface, 270, 240),
        [255, 0, 0, 255],
        "child edits propagate"
    );
    assert_eq!(
        read_px(&mut surface, 240, 240),
        [0, 0, 0, 0],
        "old child position is empty"
    );
}

#[test]
fn visible_instance_boxes_need_no_subtree_measurement_but_overflow_still_paints() {
    use crate::render::text::{CachedText, TextLayoutProvider};
    use crate::scene::shapes_pool::Aabb;
    use std::cell::Cell;

    struct CountBounds(Cell<usize>);
    impl TextLayoutProvider for CountBounds {
        fn layout(&self, _: u32) -> Option<&CachedText> {
            None
        }

        fn instance_bounds(
            &self,
            _: (u64, u64),
            _: u32,
            _: Option<u32>,
            measure: &dyn Fn() -> Option<Aabb>,
        ) -> Option<Aabb> {
            self.0.set(self.0.get() + 1);
            measure()
        }
    }

    for (instance_x, child_x) in [(0., 0.), (-20., 20.)] {
        let mut pool = ShapesPool::new();
        let mut library = frame(1, ROOT_PARENT, 0., 0., 1., 1., 0);
        library.visible = false;
        pool.upsert(library);
        pool.upsert(frame(2, 1, 0., 0., 2., 2., 0));
        pool.upsert(rect(3, 2, child_x, 0., 2., 2., 0xff0000ff));
        pool.upsert(frame(4, ROOT_PARENT, 0., 0., 2., 2., 0));
        pool.upsert(Shape {
            id: 5,
            parent: 4,
            kind: Kind::Instance,
            x: instance_x,
            instance_variant: Some(2),
            ..Shape::default()
        });

        let count = CountBounds(Cell::new(0));
        let vp = test_viewport();
        let mut surface = surfaces::raster_n32_premul((512, 512)).unwrap();
        paint_tile(
            surface.canvas(),
            (0, 0),
            0,
            &pool,
            &Modifiers::new(),
            &vp,
            &crate::render::images::EmptyImageProvider,
            &crate::render::instances::EmptyInstanceProvider,
            &count,
            &crate::render::programs::NoPrograms,
            crate::render::lod::lod_flags_for(vp.scale),
            false,
            None,
        );
        assert_eq!(read_px(&mut surface, 0, 0), [255, 0, 0, 255]);
        assert_eq!(count.0.get(), usize::from(instance_x < 0.));
    }
}

#[test]
fn nested_instance_culling_follows_the_outer_occurrences_painted_footprint() {
    use crate::delta::generated_layout_v2::{
        INSTANCE_OVERRIDE_CORE_FLAG_WIDTH, INSTANCE_OVERRIDE_CORE_FLAG_X,
    };
    let mut pool = ShapesPool::new();
    let mut library = frame(1, ROOT_PARENT, 0., 0., 1., 1., 0);
    library.visible = false;
    pool.upsert(library);
    pool.upsert(frame(2, 1, 0., 0., 2., 2., 0));
    pool.upsert(frame(3, 1, 0., 0., 0.2, 0.2, 0));
    pool.upsert(Shape {
        id: 4,
        parent: 2,
        kind: Kind::Instance,
        instance_variant: Some(3),
        ..Shape::default()
    });
    pool.upsert(rect(5, 3, 0., 0., 0.2, 0.2, 0xff0000ff));
    pool.upsert(Shape {
        id: 6,
        parent: ROOT_PARENT,
        kind: Kind::Instance,
        x: -520.,
        instance_variant: Some(2),
        instance_overrides: Some(InstanceOverrides {
            hash: 42,
            records: vec![InstanceNodeOverride {
                source_id: 5,
                scope: vec![4],
                core_mask: INSTANCE_OVERRIDE_CORE_FLAG_X | INSTANCE_OVERRIDE_CORE_FLAG_WIDTH,
                x: 520.,
                width: 2.,
                ..Default::default()
            }],
        }),
        ..Shape::default()
    });
    let mut surface = paint_to_surface(&pool, &Modifiers::new(), &test_viewport());
    let pixel = read_px(&mut surface, 0, 0);
    assert!(
        pixel[3] > 0 && pixel[0] == 255,
        "inherited overflow pixel {pixel:?}"
    );
}

#[test]
fn instance_visibility_override_is_bidirectional() {
    const VISIBLE_DEF: u32 = 7;

    // A variant root frame (transparent, at world (0,0)) with one child rect
    // bound to VISIBLE_DEF, plus an instance of it at world (200,200) that
    // overrides the prop. `child_default_visible` seeds the child's wire flag;
    // `instance_prop` is the value the instance sets it to.
    fn scene(child_default_visible: bool, instance_prop: bool) -> ShapesPool {
        let mut pool = ShapesPool::new();
        // Variant root: a fill-less 100×100 frame at world (0,0). Its own body
        // paints nothing and its DIRECT walk (overrides = None) never touches
        // the read pixel at (240,240).
        pool.upsert(frame(10, ROOT_PARENT, 0.0, 0.0, 100.0, 100.0, 0));
        // Variant child: a 40×40 red rect at LOCAL (20,20), bound to VISIBLE_DEF.
        let mut child = rect(11, 10, 20.0, 20.0, 40.0, 40.0, 0xFF0000FF);
        child.visible = child_default_visible;
        child.component_prop_refs = Some([Some(VISIBLE_DEF), None, None]);
        pool.upsert(child);
        // Instance: 100×100 at world (200,200), variant = 10, prop override set.
        let inst = Shape {
            id: 20,
            parent: ROOT_PARENT,
            kind: Kind::Instance,
            x: 200.0,
            y: 200.0,
            w: 100.0,
            h: 100.0,
            instance_variant: Some(10),
            component_props: Some(vec![(VISIBLE_DEF, PropValue::Bool(instance_prop))]),
            ..Shape::default()
        };
        pool.upsert(inst);
        pool
    }

    let vp = test_viewport();
    let modifiers = Modifiers::new();
    // The instance blits the variant at its origin: the child's LOCAL (20,20)
    // lands at world (220,220)..(260,260); read its centre.
    let (px, py) = (240, 240);

    // SHOW: default-hidden child (visible=false), instance sets TRUE → paints.
    let mut shown = paint_to_surface(&scene(false, true), &modifiers, &vp);
    assert_px_close(
        read_px(&mut shown, px, py),
        [255, 0, 0, 255],
        2,
        "default-hidden child must PAINT when the instance overrides visible=true",
    );

    // HIDE: default-shown child (visible=true), instance sets FALSE → skipped.
    let mut hidden = paint_to_surface(&scene(true, false), &modifiers, &vp);
    assert_eq!(
        read_px(&mut hidden, px, py),
        [0, 0, 0, 0],
        "default-shown child must be HIDDEN when the instance overrides visible=false",
    );
}

#[test]
fn instance_appearance_override_replaces_only_the_variant_root_collection() {
    use crate::delta::generated_layout_v2::SECTION_BIT_FILLS;

    let mut pool = ShapesPool::new();
    pool.upsert(frame(10, ROOT_PARENT, 0.0, 0.0, 100.0, 100.0, 0xFF0000FF));
    pool.upsert(rect(11, 10, 25.0, 25.0, 50.0, 50.0, 0x0000FFFF));
    pool.upsert(Shape {
        id: 20,
        parent: ROOT_PARENT,
        kind: Kind::Instance,
        x: 200.0,
        y: 200.0,
        w: 100.0,
        h: 100.0,
        fills: solid_fills(0x00FF00FF),
        instance_appearance_overrides: SECTION_BIT_FILLS,
        instance_variant: Some(10),
        ..Shape::default()
    });

    let mut surface = paint_to_surface(&pool, &Modifiers::new(), &test_viewport());
    assert_eq!(
        read_px(&mut surface, 210, 210),
        [0, 255, 0, 255],
        "the instance fill replaces the active variant root fill"
    );
    assert_eq!(
        read_px(&mut surface, 250, 250),
        [0, 0, 255, 255],
        "variant children keep their own appearance"
    );
    assert_eq!(
        read_px(&mut surface, 10, 10),
        [255, 0, 0, 255],
        "the source variant remains unchanged"
    );
}

#[test]
fn explicit_empty_instance_fill_override_removes_the_inherited_root_fill() {
    use crate::delta::generated_layout_v2::SECTION_BIT_FILLS;

    let mut pool = ShapesPool::new();
    pool.upsert(frame(10, ROOT_PARENT, 0.0, 0.0, 100.0, 100.0, 0xFF0000FF));
    pool.upsert(Shape {
        id: 20,
        parent: ROOT_PARENT,
        kind: Kind::Instance,
        x: 200.0,
        y: 200.0,
        w: 100.0,
        h: 100.0,
        instance_appearance_overrides: SECTION_BIT_FILLS,
        instance_variant: Some(10),
        ..Shape::default()
    });

    let mut surface = paint_to_surface(&pool, &Modifiers::new(), &test_viewport());
    assert_eq!(
        read_px(&mut surface, 250, 250),
        [0, 0, 0, 0],
        "a present zero-count section is an explicit empty override"
    );
    assert_eq!(read_px(&mut surface, 50, 50), [255, 0, 0, 255]);
}

#[test]
fn normalized_descendant_overrides_are_isolated_per_instance_lens() {
    fn instance_with_opacity(id: u32, opacity: f32) -> Shape {
        Shape {
            id,
            kind: Kind::Instance,
            instance_variant: Some(10),
            instance_overrides: Some(InstanceOverrides {
                hash: u64::from(id),
                records: vec![InstanceNodeOverride {
                    source_id: 42,
                    core_mask: 1,
                    opacity,
                    visible: true,
                    clip_content: false,
                    corner_radius: [0.0; 4],
                    corner_smoothing: 0.0,
                    ..InstanceNodeOverride::default()
                }],
            }),
            ..Shape::default()
        }
    }

    let source = Shape {
        id: 42,
        opacity: 1.0,
        ..Shape::default()
    };
    let first = instance_with_opacity(20, 0.25);
    let second = instance_with_opacity(21, 0.75);

    let first_effective = OverrideContext::for_instance(&first, 10)
        .and_then(|lens| lens.apply_shape(source.id, &source))
        .expect("first instance overrides the descendant");
    let second_effective = OverrideContext::for_instance(&second, 10)
        .and_then(|lens| lens.apply_shape(source.id, &source))
        .expect("second instance overrides the descendant");

    assert_eq!(first_effective.opacity, 0.25);
    assert_eq!(second_effective.opacity, 0.75);
    assert_eq!(source.opacity, 1.0, "the shared source remains immutable");
}

#[test]
fn normalized_descendant_transform_override_changes_effective_geometry() {
    use crate::delta::generated_layout_v2::{
        INSTANCE_OVERRIDE_CORE_FLAG_HEIGHT, INSTANCE_OVERRIDE_CORE_FLAG_WIDTH,
        INSTANCE_OVERRIDE_CORE_FLAG_X, INSTANCE_OVERRIDE_CORE_FLAG_Y,
    };

    let instance = Shape {
        kind: Kind::Instance,
        instance_variant: Some(10),
        instance_overrides: Some(InstanceOverrides {
            hash: 123,
            records: vec![InstanceNodeOverride {
                source_id: 42,
                core_mask: INSTANCE_OVERRIDE_CORE_FLAG_WIDTH
                    | INSTANCE_OVERRIDE_CORE_FLAG_HEIGHT
                    | INSTANCE_OVERRIDE_CORE_FLAG_X
                    | INSTANCE_OVERRIDE_CORE_FLAG_Y,
                width: 240.0,
                height: 120.0,
                x: 12.0,
                y: 18.0,
                ..InstanceNodeOverride::default()
            }],
        }),
        ..Shape::default()
    };
    let source = Shape {
        id: 42,
        w: 100.0,
        h: 50.0,
        ..Shape::default()
    };

    let effective = OverrideContext::for_instance(&instance, 10)
        .and_then(|lens| lens.apply_shape(source.id, &source))
        .expect("instance carries a normalized size override");

    assert_eq!(
        (effective.x, effective.y, effective.w, effective.h),
        (12.0, 18.0, 240.0, 120.0)
    );
    assert_eq!(
        (source.x, source.y, source.w, source.h),
        (0.0, 0.0, 100.0, 50.0)
    );
}

#[test]
fn normalized_override_paint_lookup_scales_with_occurrences_not_record_product() {
    use crate::delta::generated_layout_v2::INSTANCE_OVERRIDE_CORE_FLAG_OPACITY;

    const COUNT: u32 = 4_096;
    let records = (1..=COUNT)
        .map(|source_id| InstanceNodeOverride {
            source_id,
            core_mask: INSTANCE_OVERRIDE_CORE_FLAG_OPACITY,
            opacity: source_id as f32 / COUNT as f32,
            ..InstanceNodeOverride::default()
        })
        .collect();
    let instance = Shape {
        kind: Kind::Instance,
        instance_variant: Some(COUNT + 1),
        instance_overrides: Some(InstanceOverrides { hash: 321, records }),
        ..Shape::default()
    };
    let lens = OverrideContext::for_instance(&instance, COUNT + 1).expect("override lens");

    for source_id in 1..=COUNT {
        let source = Shape {
            id: source_id,
            opacity: 1.0,
            ..Shape::default()
        };
        let effective = lens
            .apply_shape(source_id, &source)
            .expect("indexed override");
        assert_eq!(effective.opacity, source_id as f32 / COUNT as f32);
    }

    assert_eq!(
        lens.normalized_lookup_count(),
        COUNT as usize,
        "each occurrence must perform one keyed lookup, never scan all records",
    );
}

#[test]
fn normalized_text_layout_uses_the_exact_instance_record_source() {
    use crate::delta::generated_layout_v2::SECTION_BIT_TEXT;
    use crate::text::doc::TextData;

    let instance = Shape {
        kind: Kind::Instance,
        instance_overrides: Some(InstanceOverrides {
            hash: 123,
            records: vec![InstanceNodeOverride {
                source_id: 42,
                section_mask: SECTION_BIT_TEXT,
                text: Some(TextData::default()),
                ..InstanceNodeOverride::default()
            }],
        }),
        ..Shape::default()
    };

    let lens = OverrideContext::for_instance(&instance, 10).expect("text override lens");
    assert_eq!(
        lens.text_source(42, None),
        crate::render::text::OccurrenceTextSource::Normalized {
            owner: 0,
            record: 0,
        }
    );
    assert_eq!(
        lens.text_source(43, None),
        crate::render::text::OccurrenceTextSource::Base { node: 43 }
    );
}

#[test]
fn live_override_context_borrows_scene_payloads_without_copying_them() {
    let instance = Shape {
        component_props: Some(vec![(7, PropValue::Bool(true))]),
        instance_overrides: Some(InstanceOverrides {
            hash: 9,
            records: vec![InstanceNodeOverride {
                source_id: 42,
                ..InstanceNodeOverride::default()
            }],
        }),
        fills: solid_fills(0xFF0000FF),
        instance_appearance_overrides: crate::delta::generated_layout_v2::SECTION_BIT_FILLS,
        ..Shape::default()
    };
    let context = OverrideContext::for_instance(&instance, 10).expect("override lens");
    assert_eq!(
        context.values.as_ptr(),
        instance.component_props.as_deref().unwrap().as_ptr(),
        "live paint must borrow component values from the scene",
    );
    assert_eq!(
        context.normalized.as_ptr(),
        instance
            .instance_overrides
            .as_ref()
            .unwrap()
            .records
            .as_ptr(),
        "live paint must borrow normalized records from the scene",
    );
    assert_eq!(
        context.appearance.unwrap().fills.as_ptr(),
        instance.fills.as_ptr(),
        "live paint must borrow appearance collections from the scene",
    );
}

#[test]
fn nested_instance_lens_keeps_outer_descendant_overrides_without_reapplying_container_opacity() {
    let outer = Shape {
        kind: Kind::Instance,
        instance_overrides: Some(InstanceOverrides {
            hash: 123,
            records: vec![
                InstanceNodeOverride {
                    source_id: 30,
                    core_mask: 1,
                    opacity: 0.4,
                    ..InstanceNodeOverride::default()
                },
                InstanceNodeOverride {
                    source_id: 42,
                    scope: vec![30],
                    core_mask: 1,
                    opacity: 0.2,
                    ..InstanceNodeOverride::default()
                },
            ],
        }),
        ..Shape::default()
    };
    let nested = Shape {
        id: 30,
        kind: Kind::Instance,
        instance_variant: Some(40),
        ..Shape::default()
    };
    let outer_lens = OverrideContext::for_instance(&outer, 10).unwrap();
    let nested_lens =
        OverrideContext::for_nested_instance(&nested, &nested, nested.id, 40, Some(&outer_lens))
            .unwrap();

    let root = Shape {
        id: 40,
        opacity: 1.0,
        ..Shape::default()
    };
    let leaf = Shape {
        id: 42,
        opacity: 1.0,
        ..Shape::default()
    };
    assert!(
        nested_lens.apply_shape(40, &root).is_none(),
        "the nested instance already applies its own opacity as a container"
    );
    assert_eq!(nested_lens.apply_shape(42, &leaf).unwrap().opacity, 0.2);
}

#[test]
fn nested_instance_lens_projects_body_fill_to_the_variant_root() {
    use crate::delta::generated_layout_v2::SECTION_BIT_FILLS;

    let outer = Shape {
        kind: Kind::Instance,
        instance_overrides: Some(InstanceOverrides {
            hash: 123,
            records: vec![InstanceNodeOverride {
                source_id: 30,
                section_mask: SECTION_BIT_FILLS,
                fills: solid_fills(0x00FF00FF),
                ..InstanceNodeOverride::default()
            }],
        }),
        ..Shape::default()
    };
    let nested = Shape {
        id: 30,
        kind: Kind::Instance,
        instance_variant: Some(40),
        ..Shape::default()
    };
    let root = Shape {
        id: 40,
        fills: solid_fills(0xFF0000FF),
        ..Shape::default()
    };
    let outer_lens = OverrideContext::for_instance(&outer, 10).unwrap();
    let nested_lens =
        OverrideContext::for_nested_instance(&nested, &nested, nested.id, 40, Some(&outer_lens))
            .unwrap();

    assert_eq!(
        nested_lens.apply_shape(40, &root).unwrap().fills,
        solid_fills(0x00FF00FF),
    );
}

#[test]
fn nested_instance_body_fill_is_composited_once() {
    use crate::delta::generated_layout_v2::SECTION_BIT_FILLS;

    let mut half_red = solid_fills(0xFF0000FF);
    half_red[0].opacity = 0.5;

    let mut pool = ShapesPool::new();
    pool.upsert(Shape {
        id: 10,
        parent: ROOT_PARENT,
        kind: Kind::Frame,
        w: 100.0,
        h: 100.0,
        ..Shape::default()
    });
    pool.upsert(Shape {
        id: 30,
        parent: 10,
        kind: Kind::Instance,
        x: 20.0,
        y: 20.0,
        w: 50.0,
        h: 50.0,
        instance_variant: Some(40),
        ..Shape::default()
    });
    pool.upsert(Shape {
        id: 40,
        parent: ROOT_PARENT,
        kind: Kind::Frame,
        w: 50.0,
        h: 50.0,
        ..Shape::default()
    });
    pool.upsert(Shape {
        id: 20,
        parent: ROOT_PARENT,
        kind: Kind::Instance,
        x: 200.0,
        y: 200.0,
        w: 100.0,
        h: 100.0,
        instance_variant: Some(10),
        instance_overrides: Some(InstanceOverrides {
            hash: 123,
            records: vec![InstanceNodeOverride {
                source_id: 30,
                section_mask: SECTION_BIT_FILLS,
                fills: half_red,
                ..InstanceNodeOverride::default()
            }],
        }),
        ..Shape::default()
    });

    let mut surface = paint_to_surface(&pool, &Modifiers::new(), &test_viewport());
    assert_px_close(
        read_px(&mut surface, 230, 230),
        [255, 0, 0, 128],
        2,
        "the nested instance fill belongs to the resolved variant root only",
    );
}

/// What TypeScript's instance tree shows of the fixture's `root`.
#[derive(serde::Deserialize)]
struct ShownInstance {
    rects: Vec<ShownRect>,
}

#[derive(serde::Deserialize)]
struct ShownRect {
    name: String,
    red: u8,
    #[serde(rename = "box")]
    bounds: [f32; 4],
}

/// An instance three levels deep, changed by each of them, written by the
/// TypeScript serializer (`genFixturesV2.test.ts`): every rectangle has to be
/// painted where the instance tree puts it.
#[test]
fn nested_instances_paint_where_the_instance_tree_shows_them() {
    let shown: ShownInstance = serde_json::from_str(include_str!(
        "../../../tests/fixtures/v2-nested-instances.shown.json"
    ))
    .expect("tree fixture");
    let mut pool = ShapesPool::new();
    crate::scene::apply_delta_v2(
        &mut pool,
        include_bytes!("../../../tests/fixtures/v2-nested-instances.bin"),
    )
    .expect("delta fixture");
    let mut surface = paint_to_surface(&pool, &Modifiers::new(), &test_viewport());

    assert_eq!(shown.rects.len(), 3);
    for ShownRect { name, red, bounds } in shown.rects {
        let [x, y, w, h] = bounds.map(|value| value as i32);
        for (px, py) in [(x, y), (x + w - 1, y), (x + w / 2, y + 1), (x, y + h - 3)] {
            assert_px_close(
                read_px(&mut surface, px, py),
                [red, 0, 0, 255],
                2,
                &format!("{name} at {px},{py}"),
            );
        }
        for (px, py) in [(x + w, y), (x, y + h)] {
            assert_ne!(
                read_px(&mut surface, px, py),
                [red, 0, 0, 255],
                "{name} ends before {px},{py}"
            );
        }
    }
}

#[test]
fn nested_scope_separates_two_occurrences_of_the_same_source_layer() {
    let outer = Shape {
        kind: Kind::Instance,
        instance_overrides: Some(InstanceOverrides {
            hash: 123,
            records: vec![
                InstanceNodeOverride {
                    source_id: 42,
                    scope: vec![30],
                    core_mask: 1,
                    opacity: 0.2,
                    ..InstanceNodeOverride::default()
                },
                InstanceNodeOverride {
                    source_id: 42,
                    scope: vec![31],
                    core_mask: 1,
                    opacity: 0.8,
                    ..InstanceNodeOverride::default()
                },
            ],
        }),
        ..Shape::default()
    };
    let first_nested = Shape {
        id: 30,
        kind: Kind::Instance,
        ..Shape::default()
    };
    let second_nested = Shape {
        id: 31,
        kind: Kind::Instance,
        ..Shape::default()
    };
    let source = Shape {
        id: 42,
        opacity: 1.0,
        ..Shape::default()
    };
    let outer_lens = OverrideContext::for_instance(&outer, 10).unwrap();
    let first = OverrideContext::for_nested_instance(
        &first_nested,
        &first_nested,
        30,
        40,
        Some(&outer_lens),
    )
    .unwrap();
    let second = OverrideContext::for_nested_instance(
        &second_nested,
        &second_nested,
        31,
        40,
        Some(&outer_lens),
    )
    .unwrap();

    assert_eq!(first.apply_shape(42, &source).unwrap().opacity, 0.2);
    assert_eq!(second.apply_shape(42, &source).unwrap().opacity, 0.8);
}

/// One occurrence as live paint reads it: the lens of the instances `path`,
/// outermost first, over the layer `id`.
fn borrowed_lens<'a>(pool: &'a ShapesPool, path: &[u32]) -> OverrideContext<'a> {
    let mut lens: Option<OverrideContext> = None;
    for &id in path {
        let instance = pool.get(id).unwrap();
        let variant = instance.instance_variant.unwrap();
        lens = OverrideContext::for_nested_instance(instance, instance, id, variant, lens.as_ref());
    }
    lens.expect("an instance on the path changes something")
}

/// The same occurrence as the resource walk of live and exported frames reads it.
fn indexed_occurrence<'a>(
    pool: &'a ShapesPool,
    path: &[u32],
    id: u32,
) -> super::EffectiveOccurrence<'a> {
    let mut resolver = OccurrenceResolver::new();
    let mut scope = None;
    for &id in path {
        let instance = pool.get(id).unwrap();
        let occurrence = resolver
            .resolve(pool, id, instance, scope.as_ref())
            .expect("instance occurrence");
        scope = resolver
            .nested_scope(
                pool,
                NestedOccurrenceScope {
                    instance,
                    appearance_source: instance,
                    source_id: id,
                    root_id: occurrence.variant.unwrap(),
                    parent: scope.as_ref(),
                    values: occurrence.values,
                },
            )
            .expect("instance scope");
    }
    resolver
        .resolve(pool, id, pool.get(id).unwrap(), scope.as_ref())
        .expect("layer occurrence")
}

fn instance_with_records(id: u32, variant: u32, records: Vec<InstanceNodeOverride>) -> Shape {
    Shape {
        id,
        kind: Kind::Instance,
        instance_variant: Some(variant),
        instance_overrides: (!records.is_empty()).then(|| InstanceOverrides {
            hash: id.into(),
            records,
        }),
        ..Shape::default()
    }
}

#[test]
fn outer_instance_decides_over_a_nested_one_in_every_reader() {
    const TEXT_DEF: u32 = 77;
    let mut pool = ShapesPool::new();
    pool.upsert(instance_with_records(
        1,
        10,
        vec![
            InstanceNodeOverride {
                source_id: 30,
                section_mask: SECTION_BIT_FILLS,
                fills: solid_fills(0x22AA22FF),
                ..InstanceNodeOverride::default()
            },
            InstanceNodeOverride {
                source_id: 40,
                scope: vec![30],
                core_mask: INSTANCE_OVERRIDE_CORE_FLAG_OPACITY,
                opacity: 0.2,
                ..InstanceNodeOverride::default()
            },
        ],
    ));
    pool.upsert(Shape {
        id: 10,
        kind: Kind::Frame,
        ..Shape::default()
    });
    pool.upsert(Shape {
        parent: 10,
        instance_appearance_overrides: SECTION_BIT_FILLS,
        fills: solid_fills(0x2255CCFF),
        component_props: Some(vec![(TEXT_DEF, PropValue::Text("own text".to_owned()))]),
        ..instance_with_records(
            30,
            40,
            vec![InstanceNodeOverride {
                source_id: 40,
                core_mask: INSTANCE_OVERRIDE_CORE_FLAG_OPACITY,
                opacity: 0.4,
                section_mask: SECTION_BIT_FILLS,
                fills: solid_fills(0xEEAA22FF),
                ..InstanceNodeOverride::default()
            }],
        )
    });
    pool.upsert(Shape {
        id: 40,
        kind: Kind::Text,
        opacity: 1.0,
        fills: solid_fills(0xCC2222FF),
        text: Some(crate::text::doc::TextData::default()),
        component_prop_refs: Some([None, Some(TEXT_DEF), None]),
        ..Shape::default()
    });

    let lens = borrowed_lens(&pool, &[1, 30]);
    let shape = lens.apply_shape(40, pool.get(40).unwrap()).unwrap();
    let indexed = indexed_occurrence(&pool, &[1, 30], 40);

    assert_eq!(shape.opacity, 0.2);
    assert_eq!(shape.fills, solid_fills(0x22AA22FF));
    assert_eq!(indexed.resources.fills(&pool), Some(shape.fills.as_slice()));
    let expected_source = crate::render::text::OccurrenceTextSource::Component {
        values: crate::render::text::OccurrenceComponentValuesSource::Shape { owner: 30 },
        definition: TEXT_DEF,
    };
    assert_eq!(indexed.text_source, expected_source);
    assert_eq!(indexed.component_text, Some("own text"));
    assert_eq!(lens.text_source(40, Some(TEXT_DEF)), expected_source);
}

#[test]
fn records_of_three_nested_instances_join_property_by_property() {
    use crate::delta::generated_layout_v2::{
        INSTANCE_OVERRIDE_CORE_FLAG_HEIGHT, INSTANCE_OVERRIDE_CORE_FLAG_WIDTH,
        INSTANCE_OVERRIDE_CORE_FLAG_X, INSTANCE_OVERRIDE_CORE_FLAG_Y, SECTION_BIT_STROKES,
    };
    let record = |scope: &[u32], core_mask: u16, section_mask: u16, value: f32, rgba: u32| {
        InstanceNodeOverride {
            source_id: 62,
            scope: scope.to_vec(),
            core_mask,
            section_mask,
            x: value,
            y: value,
            width: value,
            height: value,
            opacity: value,
            fills: solid_fills(rgba),
            ..InstanceNodeOverride::default()
        }
    };
    let x = INSTANCE_OVERRIDE_CORE_FLAG_X;
    let y = INSTANCE_OVERRIDE_CORE_FLAG_Y;
    let width = INSTANCE_OVERRIDE_CORE_FLAG_WIDTH;
    let height = INSTANCE_OVERRIDE_CORE_FLAG_HEIGHT;
    let inner = record(
        &[],
        x | y | width | height,
        SECTION_BIT_FILLS | SECTION_BIT_STROKES,
        3.0,
        0x333333FF,
    );
    let middle = record(&[50], y | width, SECTION_BIT_FILLS, 2.0, 0x222222FF);
    let outer = record(&[30, 50], width, 0, 1.0, 0x111111FF);

    let mut pool = ShapesPool::new();
    pool.upsert(instance_with_records(1, 10, vec![outer]));
    pool.upsert(Shape {
        parent: 10,
        ..instance_with_records(30, 40, vec![middle])
    });
    pool.upsert(Shape {
        parent: 40,
        ..instance_with_records(50, 60, vec![inner])
    });
    pool.upsert(Shape {
        id: 62,
        parent: 60,
        x: 9.0,
        y: 9.0,
        w: 9.0,
        h: 9.0,
        fills: solid_fills(0x999999FF),
        ..Shape::default()
    });

    let path = [1, 30, 50];
    let shape = borrowed_lens(&pool, &path)
        .apply_shape(62, pool.get(62).unwrap())
        .unwrap();
    assert_eq!((shape.w, shape.y, shape.x, shape.h), (1.0, 2.0, 3.0, 3.0));
    assert_eq!(shape.fills, solid_fills(0x222222FF));

    let indexed = indexed_occurrence(&pool, &path, 62);
    let local = indexed.resources.local(62, &Modifiers::new());
    assert_eq!((local.w, local.y, local.x, local.h), (1.0, 2.0, 3.0, 3.0));
    assert_eq!(
        indexed.resources.fills(&pool),
        Some(solid_fills(0x222222FF).as_slice())
    );
}

#[test]
fn nested_instance_keeps_its_own_property_values_inside_a_changed_instance() {
    const SHOWN: u32 = 7;
    let mut pool = ShapesPool::new();
    // The outer instance changes something and has values of its own component.
    pool.upsert(Shape {
        component_props: Some(vec![(3, PropValue::Bool(true))]),
        ..instance_with_records(1, 10, Vec::new())
    });
    pool.upsert(Shape {
        parent: 10,
        component_props: Some(vec![(SHOWN, PropValue::Bool(false))]),
        ..instance_with_records(30, 40, Vec::new())
    });
    pool.upsert(Shape {
        id: 42,
        parent: 40,
        component_prop_refs: Some([Some(SHOWN), None, None]),
        ..Shape::default()
    });
    let layer = pool.get(42).unwrap();
    assert!(!borrowed_lens(&pool, &[1, 30]).resolve_shape_visible(layer));
    assert!(!indexed_occurrence(&pool, &[1, 30], 42).visible);
}

#[test]
fn explicit_visibility_decides_over_the_property_a_layer_is_bound_to() {
    use crate::delta::generated_layout_v2::INSTANCE_OVERRIDE_CORE_FLAG_VISIBLE;
    const SHOWN: u32 = 7;
    for explicit in [true, false] {
        let mut pool = ShapesPool::new();
        pool.upsert(Shape {
            component_props: Some(vec![(SHOWN, PropValue::Bool(!explicit))]),
            ..instance_with_records(
                1,
                10,
                vec![InstanceNodeOverride {
                    source_id: 12,
                    core_mask: INSTANCE_OVERRIDE_CORE_FLAG_VISIBLE,
                    visible: explicit,
                    ..InstanceNodeOverride::default()
                }],
            )
        });
        pool.upsert(Shape {
            id: 12,
            parent: 10,
            visible: !explicit,
            component_prop_refs: Some([Some(SHOWN), None, None]),
            ..Shape::default()
        });
        let lens = borrowed_lens(&pool, &[1]);
        let shape = lens.apply_shape(12, pool.get(12).unwrap()).unwrap();
        assert_eq!(lens.resolve_shape_visible(&shape), explicit);
        assert_eq!(indexed_occurrence(&pool, &[1], 12).visible, explicit);
    }
}

// ── B.1a override lens: resolve_visible / resolve_text / resolve_swap edges ──
// The lens methods are pure lookups over an instance's componentProperties
// values. The bidirectional visibility PAINT is covered above; the swap/text
// PAINT lives behind the metal integration tests. These pin the DEFENSIVE
// "wrong value kind / unbound target → None (keep base)" rules directly so
// they run in the default (non-metal) test build.

#[test]
fn resolve_visible_returns_bool_or_none_on_wrong_kind_or_missing() {
    let values = vec![
        (7u32, PropValue::Bool(true)),
        (8u32, PropValue::Text("x".into())), // wrong kind for a visible def
    ];
    let ctx = OverrideContext::new(&values);
    assert_eq!(ctx.resolve_visible(7), Some(true), "explicit bool wins");
    assert_eq!(
        ctx.resolve_visible(8),
        None,
        "a non-bool value never drives visible (falls back to the base flag)"
    );
    assert_eq!(
        ctx.resolve_visible(9),
        None,
        "an unbound def keeps the base flag"
    );
}

#[test]
fn resolve_text_returns_str_or_none_on_wrong_kind_or_missing() {
    let values = vec![
        (3u32, PropValue::Text("Hi".into())),
        (4u32, PropValue::Bool(true)), // wrong kind for a characters def
    ];
    let ctx = OverrideContext::new(&values);
    assert_eq!(
        ctx.resolve_text(3),
        Some("Hi"),
        "explicit text overrides characters"
    );
    assert_eq!(
        ctx.resolve_text(4),
        None,
        "a non-text value never overrides characters (keeps the base string)"
    );
    assert_eq!(
        ctx.resolve_text(5),
        None,
        "an unbound characters def keeps the base string"
    );
}

#[test]
fn resolve_swap_ignores_zero_target_and_wrong_kind() {
    let values = vec![
        (1u32, PropValue::Ref(42)),
        (2u32, PropValue::Ref(0)), // 0 = unresolvable → keep own variant
        (3u32, PropValue::Bool(true)), // wrong kind for a swap def
    ];
    let ctx = OverrideContext::new(&values);
    assert_eq!(
        ctx.resolve_swap(1),
        Some(42),
        "a non-zero ref target swaps the variant"
    );
    assert_eq!(
        ctx.resolve_swap(2),
        None,
        "a zero target is unresolvable → no swap (keep the nested instance's own variant)"
    );
    assert_eq!(ctx.resolve_swap(3), None, "a non-ref value never swaps");
    assert_eq!(
        ctx.resolve_swap(9),
        None,
        "an unbound swap def keeps the instance's own variant"
    );
}

// ── task 4.3: polygon fills its radial contour ──────────────────

/// A three-point polygon paints its generated up-pointing triangle contour,
/// proving that `Kind::Polygon` consumes the radial record rather than PATH.
#[test]
fn polygon_fills_its_radial_contour() {
    // World (100,100), 100×100 box; generated LOCAL contour is an
    // up-pointing triangle.
    let poly = Shape {
        id: 1,
        parent: 0,
        kind: Kind::Polygon,
        x: 100.0,
        y: 100.0,
        w: 100.0,
        h: 100.0,
        fills: solid_fills(0xF5A623FF), // amber
        radial: Some(RadialShapeData {
            point_count: 3,
            inner_ratio: None,
        }),
        ..Shape::default()
    };
    let mut pool = ShapesPool::new();
    pool.upsert(poly);
    let vp = test_viewport();
    let mut surface = paint_to_surface(&pool, &Modifiers::new(), &vp);

    // Centroid (world ~150,166) is deep INSIDE the triangle → amber fill.
    assert_px_close(
        read_px(&mut surface, 150, 165),
        [245, 166, 35, 255],
        3,
        "polygon centroid",
    );
    // Top-left of the box (world 105,105) is a CLIPPED corner → transparent.
    assert_px_close(
        read_px(&mut surface, 105, 105),
        [0, 0, 0, 0],
        3,
        "polygon clipped corner",
    );
}

#[test]
fn ordered_tile_tree_preserves_pixels_after_reorder_reparent_and_remove() {
    fn pixels(mut surface: Surface) -> Vec<u8> {
        let info = skia_safe::ImageInfo::new(
            (512, 512),
            skia_safe::ColorType::RGBA8888,
            skia_safe::AlphaType::Unpremul,
            None,
        );
        let mut bytes = vec![0; 512 * 512 * 4];
        assert!(surface.image_snapshot().read_pixels(
            &info,
            &mut bytes,
            512 * 4,
            (0, 0),
            skia_safe::image::CachingHint::Allow
        ));
        bytes
    }
    let (mut pool, vp) = build_scene();
    let check = |pool: &ShapesPool| {
        let full = paint_to_surface(pool, &Modifiers::new(), &vp);
        let relevant = relevant_ids_for_tile(&pool.ids().collect(), pool);
        let mut pruned = surfaces::raster_n32_premul((512, 512)).unwrap();
        paint_tile(
            pruned.canvas(),
            (0, 0),
            0,
            pool,
            &Modifiers::new(),
            &vp,
            &crate::render::images::EmptyImageProvider,
            &crate::render::instances::EmptyInstanceProvider,
            &crate::render::text::EmptyTextLayoutProvider,
            &crate::render::programs::NoPrograms,
            crate::render::lod::lod_flags_for(vp.scale),
            false,
            Some(&relevant),
        );
        assert_eq!(pixels(full), pixels(pruned));
    };
    check(&pool);
    let mut roots = pool.roots().to_vec();
    roots.reverse();
    pool.reorder_children(ROOT_PARENT, &roots).unwrap();
    for root in roots.iter().copied() {
        let mut children = pool.children_of(root).to_vec();
        children.reverse();
        pool.reorder_children(root, &children).unwrap();
    }
    check(&pool);
    let child = pool
        .ids()
        .find(|&id| pool.get(id).unwrap().parent != ROOT_PARENT)
        .unwrap();
    let mut moved = pool.get(child).unwrap().clone();
    moved.parent = ROOT_PARENT;
    pool.upsert(moved);
    check(&pool);
    pool.remove(child);
    check(&pool);
}

#[test]
fn layer_blur_source_preserves_child_effects_clips_and_opacity_without_scene_mutation() {
    use crate::render::{EmptyImageProvider, EmptyInstanceProvider, EmptyTextLayoutProvider};
    use skia_safe::Matrix;
    fn pixels(mut surface: Surface) -> Vec<u8> {
        let info = skia_safe::ImageInfo::new(
            (256, 256),
            skia_safe::ColorType::RGBA8888,
            skia_safe::AlphaType::Premul,
            None,
        );
        let mut bytes = vec![0; 256 * 256 * 4];
        assert!(surface.read_pixels(&info, &mut bytes, 256 * 4, (0, 0)));
        bytes
    }
    let effect = |kind, radius| Effect {
        program: None,
        kind,
        radius,
        visible: true,
        blend_mode: BlendMode::Normal,
        rgba: 0x112233A0,
        offset: (2.0, 3.0),
        spread: 0.0,
    };
    for (children, leaf) in [(1, false), (2, false), (10000, false), (0, true)] {
        let mut pool = ShapesPool::new();
        let mut root = frame(1, ROOT_PARENT, 35.375, 25.625, 150.0, 160.0, 0xFF334499);
        root.opacity = 0.57;
        root.blend_mode = BlendMode::Multiply;
        root.clip_content = true;
        root.corner_radius = [13.25; 4];
        root.effects = vec![
            effect(EffectKind::Blur, 28.0),
            effect(EffectKind::InnerShadow, 6.0),
        ];
        if leaf {
            root.fills.extend(solid_fills(0x3399FF77));
        }
        pool.upsert(root.clone());
        for index in 0..children {
            let mut child = rect(
                index + 2,
                1,
                (index % 100) as f32 * 1.5 - 8.0,
                (index / 100) as f32 * 1.6 - 7.0,
                15.0,
                12.0,
                0x2277CCBB,
            );
            child.opacity = 0.61;
            if index < 2 {
                child.effects.push(effect(EffectKind::Blur, 4.0));
            }
            pool.upsert(child);
        }
        // Independent reference: replace just the root through the existing
        // source view, preserving authored sibling order and all descendants.
        let mut control_root = root.clone();
        control_root
            .effects
            .retain(|effect| effect.kind != EffectKind::Blur);
        control_root.blend_mode = BlendMode::Normal;
        // A multi-drawable group's opacity lives outside its source. A leaf
        // keeps the original per-drawable opacity inside it.
        if !leaf {
            control_root.opacity = 1.0;
        }
        let control = super::group::WithSubstitutedShape {
            inner: &pool,
            id: 1,
            shape: &control_root,
        };
        let mut expected = surfaces::raster_n32_premul((256, 256)).unwrap();
        let mut source = surfaces::raster_n32_premul((256, 256)).unwrap();
        for surface in [&mut expected, &mut source] {
            surface.canvas().clear(skia_safe::Color::TRANSPARENT);
        }
        let modifiers = Modifiers::new();
        try_paint_export_root_slice(
            expected.canvas(),
            &control,
            &modifiers,
            &EmptyImageProvider,
            &EmptyInstanceProvider,
            &EmptyTextLayoutProvider,
            &crate::render::programs::NoPrograms,
            &[1],
            &Matrix::new_identity(),
            1.0,
            None,
        )
        .unwrap();
        let composition = try_paint_layer_blur_source(
            source.canvas(),
            &pool,
            &modifiers,
            &EmptyImageProvider,
            &EmptyInstanceProvider,
            &EmptyTextLayoutProvider,
            &crate::render::programs::NoPrograms,
            1,
            &Matrix::new_identity(),
            1.0,
        )
        .unwrap()
        .unwrap();
        assert!((composition.alpha_f() - if leaf { 1.0 } else { 0.57 }).abs() < 0.0001);
        assert_eq!(
            composition.as_blend_mode(),
            Some(skia_safe::BlendMode::Multiply)
        );
        let before = pixels(expected);
        let after = pixels(source);
        let max = before
            .iter()
            .zip(after)
            .map(|(a, b)| a.abs_diff(b))
            .max()
            .unwrap();
        assert_eq!(
            max, 0,
            "children={children} leaf={leaf}: source scope changed input pixels"
        );
        assert_eq!(
            pool.get(1).unwrap().effects.len(),
            2,
            "source capture must not edit authored effects"
        );
        assert_eq!(pool.get(1).unwrap().opacity, 0.57);
    }
}

#[test]
fn nested_backdrop_reads_prior_siblings_but_not_later_siblings() {
    use crate::render::{EmptyImageProvider, EmptyInstanceProvider, EmptyTextLayoutProvider};
    use skia_safe::Matrix;

    fn sample(with_prior: bool, with_later: bool) -> [u8; 4] {
        let mut pool = ShapesPool::new();
        pool.upsert(rect(1, 0, 0.0, 0.0, 64.0, 128.0, 0x123CC8FF));
        pool.upsert(rect(2, 0, 64.0, 0.0, 64.0, 128.0, 0xE68C1EFF));

        // Opacity and clipping keep this frame one non-sliceable paint scope.
        // A future backdrop-prefix planner must stop inside it, immediately
        // before node 5, without losing the frame's active layer and clip.
        let mut group = frame(3, 0, 0.0, 0.0, 128.0, 128.0, 0);
        group.opacity = 0.7;
        group.clip_content = true;
        pool.upsert(group);
        if with_prior {
            pool.upsert(rect(4, 3, 50.0, 32.0, 24.0, 64.0, 0xFF0000FF));
        }
        let mut pane = rect(5, 3, 40.0, 32.0, 48.0, 64.0, 0xFFFFFF33);
        pane.effects.push(Effect {
            program: None,
            kind: EffectKind::BackgroundBlur,
            blend_mode: BlendMode::Normal,
            visible: true,
            rgba: 0,
            offset: (0.0, 0.0),
            radius: 20.0,
            spread: 0.0,
        });
        pool.upsert(pane);
        if with_later {
            // Outside the pane, but within the blur kernel's reach. It must
            // never enter the pane's already-painted backdrop source.
            pool.upsert(rect(6, 3, 90.0, 32.0, 20.0, 64.0, 0x00FF00FF));
        }

        let mut surface = surfaces::raster_n32_premul((128, 128)).unwrap();
        surface.canvas().clear(skia_safe::Color::TRANSPARENT);
        try_paint_export_root_slice(
            surface.canvas(),
            &pool,
            &Modifiers::new(),
            &EmptyImageProvider,
            &EmptyInstanceProvider,
            &EmptyTextLayoutProvider,
            &crate::render::programs::NoPrograms,
            &[1, 2, 3],
            &Matrix::new_identity(),
            1.0,
            None,
        )
        .unwrap();
        let info = skia_safe::ImageInfo::new(
            (128, 128),
            skia_safe::ColorType::RGBA8888,
            skia_safe::AlphaType::Premul,
            None,
        );
        let mut pixels = vec![0; 128 * 128 * 4];
        assert!(surface.read_pixels(&info, &mut pixels, 128 * 4, (0, 0)));
        let offset = (64 * 128 + 82) * 4;
        pixels[offset..offset + 4].try_into().unwrap()
    }

    let prior_and_later = sample(true, true);
    let prior_only = sample(true, false);
    let neither = sample(false, false);
    assert_eq!(
        prior_and_later, prior_only,
        "a later sibling outside the pane must not change its backdrop pixels"
    );
    assert!(
        prior_only[..3]
            .iter()
            .zip(&neither[..3])
            .any(|(a, b)| a.abs_diff(*b) > 5),
        "a prior sibling must contribute to the nested pane's blurred backdrop"
    );
}

#[test]
fn reveal_only_bypasses_snapshots_that_contain_the_animated_source() {
    use crate::render::{
        images::EmptyImageProvider, instances::InstanceProvider, text::EmptyTextLayoutProvider,
    };
    use crate::scene::chrome_state::ChromeSceneReveal;

    struct Snapshots(std::cell::RefCell<Vec<u32>>);
    impl InstanceProvider for Snapshots {
        fn resolved_instance_snapshot(
            &self,
            variant: u32,
            _: u64,
        ) -> Option<(&skia_safe::Image, Rect)> {
            self.0.borrow_mut().push(variant);
            None
        }
    }
    let instance = |id, parent, x, variant| Shape {
        id,
        parent,
        x,
        kind: Kind::Instance,
        instance_variant: Some(variant),
        w: 64.,
        h: 64.,
        ..Default::default()
    };
    let mut pool = ShapesPool::new();
    pool.upsert(frame(10, 0, 2000., 0., 64., 64., 0));
    pool.upsert(rect(11, 10, 0., 0., 64., 64., 0xff0000ff));
    pool.upsert(frame(20, 0, 3000., 0., 64., 64., 0));
    pool.upsert(instance(21, 20, 0., 10));
    pool.upsert(rect(30, 0, 4000., 0., 64., 64., 0x0000ffff));
    pool.upsert(instance(1, 0, 0., 20));
    pool.upsert(instance(2, 0, 100., 30));
    let plan = ViewportPaintPlan::new(&[1, 2].into_iter().collect(), &pool);
    let mut surface = surfaces::raster_n32_premul((512, 512)).unwrap();
    let snapshots = Snapshots(Default::default());
    paint_viewport(
        surface.canvas(),
        &pool,
        &Modifiers::new(),
        &test_viewport(),
        &EmptyImageProvider,
        &snapshots,
        &EmptyTextLayoutProvider,
        &crate::render::programs::NoPrograms,
        crate::render::lod::lod_flags_for(1.),
        false,
        &plan,
        Some(&super::SceneRevealPlan::new(
            &pool,
            &[ChromeSceneReveal {
                id: 11,
                clip: 1.,
                opacity: 0.,
            }],
        )),
    );
    assert_eq!(*snapshots.0.borrow(), [30]);
    assert_eq!(read_px(&mut surface, 16, 16), [0; 4]);
    assert_eq!(read_px(&mut surface, 116, 16), [0, 0, 255, 255]);
}

#[test]
fn section_reveal_clips_only_screen_pixels_and_fades_children_after_opening() {
    use crate::render::{
        images::EmptyImageProvider, instances::EmptyInstanceProvider, text::EmptyTextLayoutProvider,
    };
    use crate::scene::chrome_state::ChromeSceneReveal;
    let mut pool = ShapesPool::new();
    pool.upsert(frame(1, 0, 0., 0., 100., 100., 0xff0000ff));
    pool.upsert(rect(2, 1, 10., 10., 20., 20., 0x0000ffff));
    let plan = ViewportPaintPlan::new(&[1, 2].into_iter().collect(), &pool);
    let modifiers = Modifiers::new();
    let vp = test_viewport();
    let image = |clip, opacity, canonical| {
        let mut surface = surfaces::raster_n32_premul((512, 512)).unwrap();
        surface.canvas().clear(skia_safe::Color::TRANSPARENT);
        if canonical {
            paint_viewport(
                surface.canvas(),
                &pool,
                &modifiers,
                &vp,
                &EmptyImageProvider,
                &EmptyInstanceProvider,
                &EmptyTextLayoutProvider,
                &crate::render::programs::NoPrograms,
                crate::render::lod::lod_flags_for(1.),
                false,
                &plan,
                None,
            );
        } else {
            paint_viewport(
                surface.canvas(),
                &pool,
                &modifiers,
                &vp,
                &EmptyImageProvider,
                &EmptyInstanceProvider,
                &EmptyTextLayoutProvider,
                &crate::render::programs::NoPrograms,
                crate::render::lod::lod_flags_for(1.),
                false,
                &plan,
                Some(&super::SceneRevealPlan::new(
                    &pool,
                    &[
                        ChromeSceneReveal {
                            id: 1,
                            clip,
                            opacity: 1.,
                        },
                        ChromeSceneReveal {
                            id: 2,
                            clip: 1.,
                            opacity,
                        },
                    ],
                )),
            );
        }
        surface.image_snapshot()
    };
    let sample = |image: &skia_safe::Image, x, y| {
        let info = skia_safe::ImageInfo::new(
            (1, 1),
            skia_safe::ColorType::RGBA8888,
            skia_safe::AlphaType::Unpremul,
            None,
        );
        let mut pixel = [0u8; 4];
        assert!(image.read_pixels(
            &info,
            &mut pixel,
            4,
            (x, y),
            skia_safe::image::CachingHint::Disallow
        ));
        pixel
    };
    let opening = image(0.5, 0., false);
    assert_eq!(sample(&opening, 20, 20), [255, 0, 0, 255]);
    assert_eq!(sample(&opening, 20, 80), [0, 0, 0, 0]);
    let content = image(1., 1., false);
    assert_eq!(sample(&content, 20, 20), [0, 0, 255, 255]);
    // The same canonical renderer used by tiles/captures remains fully current.
    let canonical = image(0., 0., true);
    assert_eq!(sample(&canonical, 20, 20), [0, 0, 255, 255]);
    assert_eq!(sample(&canonical, 20, 80), [255, 0, 0, 255]);
    assert_eq!(pool.get(1).unwrap().h, 100.);
}

#[test]
fn frame_growth_keeps_hero_visible_and_expands_the_new_section_background() {
    use crate::render::{
        images::EmptyImageProvider, instances::EmptyInstanceProvider, text::EmptyTextLayoutProvider,
    };
    use crate::scene::chrome_state::ChromeSceneReveal;
    let mut pool = ShapesPool::new();
    let mut landing = frame(1, 0, 0., 0., 200., 400., 0xeeeeeeff);
    landing.clip_content = true;
    pool.upsert(landing);
    pool.upsert(rect(2, 1, 0., 0., 200., 200., 0xff0000ff));
    let mut section = frame(3, 1, 0., 200., 200., 200., 0x0000ffff);
    section.clip_content = true;
    section.corner_radius = [16.; 4];
    pool.upsert(section);
    pool.upsert(rect(4, 3, 20., 20., 80., 40., 0x00ff00ff));
    let plan = ViewportPaintPlan::new(&[1, 2, 3, 4].into_iter().collect(), &pool);
    let modifiers = Modifiers::new();
    let vp = test_viewport();
    let mut surface = surfaces::raster_n32_premul((512, 512)).unwrap();
    surface.canvas().clear(skia_safe::Color::TRANSPARENT);
    paint_viewport(
        surface.canvas(),
        &pool,
        &modifiers,
        &vp,
        &EmptyImageProvider,
        &EmptyInstanceProvider,
        &EmptyTextLayoutProvider,
        &crate::render::programs::NoPrograms,
        crate::render::lod::lod_flags_for(1.),
        false,
        &plan,
        Some(&super::SceneRevealPlan::new(
            &pool,
            &[
                ChromeSceneReveal {
                    id: 1,
                    clip: 0.75,
                    opacity: 1.,
                },
                ChromeSceneReveal {
                    id: 3,
                    clip: 0.5,
                    opacity: 1.,
                },
                ChromeSceneReveal {
                    id: 4,
                    clip: 1.,
                    opacity: 0.,
                },
            ],
        )),
    );
    let image = surface.image_snapshot();
    let pixel = |x, y| {
        let info = skia_safe::ImageInfo::new(
            (1, 1),
            skia_safe::ColorType::RGBA8888,
            skia_safe::AlphaType::Unpremul,
            None,
        );
        let mut pixel = [0u8; 4];
        assert!(image.read_pixels(
            &info,
            &mut pixel,
            4,
            (x, y),
            skia_safe::image::CachingHint::Disallow
        ));
        pixel
    };
    assert_eq!(
        pixel(40, 40),
        [255, 0, 0, 255],
        "existing hero stays visible"
    );
    assert_eq!(
        pixel(40, 240),
        [0, 0, 255, 255],
        "only the section's own background is visible under new content"
    );
    assert_eq!(
        pixel(40, 320),
        [0, 0, 0, 0],
        "the landing has not visually reached its final height"
    );
    assert_eq!(
        pixel(1, 298),
        [238, 238, 238, 255],
        "rounded bottom corners move with the resized background, rather than being wiped off"
    );
    assert_eq!(pool.get(1).unwrap().h, 400.);
    assert_eq!(pool.get(3).unwrap().h, 200.);
}

#[test]
fn frame_growth_keeps_existing_content_visible_after_insertion_before_it() {
    use crate::render::{
        images::EmptyImageProvider, instances::EmptyInstanceProvider, text::EmptyTextLayoutProvider,
    };
    use crate::scene::chrome_state::ChromeSceneReveal;
    let mut pool = ShapesPool::new();
    let mut landing = frame(1, 0, 0., 0., 200., 400., 0xeeeeeeff);
    landing.clip_content = true;
    pool.upsert(landing);
    pool.upsert(rect(2, 1, 0., 200., 200., 200., 0xff0000ff));
    let mut section = frame(3, 1, 0., 0., 200., 200., 0x0000ffff);
    section.clip_content = true;
    section.corner_radius = [16.; 4];
    pool.upsert(section);
    pool.upsert(rect(4, 3, 20., 20., 80., 40., 0x00ff00ff));
    let plan = ViewportPaintPlan::new(&[1, 2, 3, 4].into_iter().collect(), &pool);
    let modifiers = Modifiers::new();
    let vp = test_viewport();
    let mut surface = surfaces::raster_n32_premul((512, 512)).unwrap();
    surface.canvas().clear(skia_safe::Color::TRANSPARENT);
    paint_viewport(
        surface.canvas(),
        &pool,
        &modifiers,
        &vp,
        &EmptyImageProvider,
        &EmptyInstanceProvider,
        &EmptyTextLayoutProvider,
        &crate::render::programs::NoPrograms,
        crate::render::lod::lod_flags_for(1.),
        false,
        &plan,
        Some(&super::SceneRevealPlan::new(
            &pool,
            &[
                ChromeSceneReveal {
                    id: 1,
                    clip: 0.75,
                    opacity: 1.,
                },
                ChromeSceneReveal {
                    id: 3,
                    clip: 0.5,
                    opacity: 1.,
                },
                ChromeSceneReveal {
                    id: 4,
                    clip: 1.,
                    opacity: 0.,
                },
            ],
        )),
    );
    let image = surface.image_snapshot();
    let pixel = |x, y| {
        let info = skia_safe::ImageInfo::new(
            (1, 1),
            skia_safe::ColorType::RGBA8888,
            skia_safe::AlphaType::Unpremul,
            None,
        );
        let mut pixel = [0u8; 4];
        assert!(image.read_pixels(
            &info,
            &mut pixel,
            4,
            (x, y),
            skia_safe::image::CachingHint::Disallow
        ));
        pixel
    };
    assert_eq!(pixel(40, 340), [255, 0, 0, 255], "existing sibling at its canonical position must not be hidden by artificial background height");
    assert_eq!(
        pixel(40, 40),
        [0, 0, 255, 255],
        "inserted section shows its background before new content"
    );
    // Wrapping an existing node in a new, initially zero-height painted body
    // must also preserve it. New content remains hidden through its own opacity.
    pool.upsert(rect(2, 3, 0., 0., 200., 200., 0xff0000ff));
    let wrapped_plan = ViewportPaintPlan::new(&[1, 2, 3, 4].into_iter().collect(), &pool);
    surface.canvas().clear(skia_safe::Color::TRANSPARENT);
    paint_viewport(
        surface.canvas(),
        &pool,
        &modifiers,
        &vp,
        &EmptyImageProvider,
        &EmptyInstanceProvider,
        &EmptyTextLayoutProvider,
        &crate::render::programs::NoPrograms,
        crate::render::lod::lod_flags_for(1.),
        false,
        &wrapped_plan,
        Some(&super::SceneRevealPlan::new(
            &pool,
            &[
                ChromeSceneReveal {
                    id: 3,
                    clip: 0.,
                    opacity: 1.,
                },
                ChromeSceneReveal {
                    id: 4,
                    clip: 1.,
                    opacity: 0.,
                },
            ],
        )),
    );
    assert_eq!(read_px(&mut surface, 40, 40), [255, 0, 0, 255]);
    assert_eq!(pool.get(1).unwrap().h, 400.);
    assert_eq!(pool.get(3).unwrap().h, 200.);
}

/// A program fill on text (on the node or on a span) draws nothing and is
/// reported once, however often the node is painted.
#[test]
fn program_fill_on_text_is_reported_once() {
    use crate::render::programs::{LivePrograms, ProgramDef, ProgramFrame, ProgramStore, Role};
    let program = Fill {
        visible: true,
        opacity: 1.0,
        blend_mode: BlendMode::Normal,
        paint: crate::scene::paint_data::Paint::Program {
            wire_id: 3,
            knobs: Vec::new(),
        },
    };
    let mut store = ProgramStore::default();
    store
        .register(
            3,
            ProgramDef {
                role: Role::Fill,
                source: "half4 main(float2 p) { return half4(1, 0, 0, 1); }".into(),
                inputs: Vec::new(),
                pass: None,
                bleed: 0.0,
                still: Vec::new(),
            },
        )
        .unwrap();
    use crate::scene::paint_data::{
        LetterSpacingUnit, LineHeightUnit, ListStyle, TextAlign, TextCase, TextDecoration,
    };
    let span = crate::text::doc::TextSpan {
        font_id: 0,
        font_alias: "inter-400-normal".to_string(),
        pm_start: 0,
        text: "x".to_string(),
        font_size: 24.0,
        font_weight: 400,
        fills: vec![program.clone()],
        letter_spacing: 0.0,
        letter_spacing_unit: LetterSpacingUnit::default(),
        line_height: 0.0,
        line_height_unit: LineHeightUnit::default(),
        italic: false,
        text_case: TextCase::default(),
        decoration: TextDecoration::default(),
        decoration_style: 0,
        decoration_color: 0,
        decoration_thickness: 0.0,
        decoration_offset: 0.0,
    };
    let mut pool = ShapesPool::new();
    pool.upsert(Shape {
        id: 1,
        kind: Kind::Text,
        x: 10.0,
        y: 10.0,
        w: 100.0,
        h: 40.0,
        fills: vec![program],
        text: Some(crate::text::doc::TextData {
            paragraphs: vec![crate::text::doc::TextParagraph {
                align: TextAlign::default(),
                list_style: ListStyle::default(),
                paragraph_spacing: 0.0,
                paragraph_indent: 0.0,
                list_level: 0,
                wrap_strategy: Default::default(),
                spans: vec![span],
            }],
            ..Default::default()
        }),
        ..Shape::default()
    });
    let vp = test_viewport();
    for _ in 0..3 {
        let programs = LivePrograms::new(&mut store, ProgramFrame::default());
        let mut surface = surfaces::raster_n32_premul((512, 512)).unwrap();
        paint_tile(
            surface.canvas(),
            (0, 0),
            0,
            &pool,
            &Modifiers::new(),
            &vp,
            &crate::render::images::EmptyImageProvider,
            &crate::render::instances::EmptyInstanceProvider,
            &crate::render::text::EmptyTextLayoutProvider,
            &programs,
            crate::render::lod::lod_flags_for(vp.scale),
            false,
            None,
        );
        assert_eq!(read_px(&mut surface, 50, 30)[3], 0, "nothing is drawn");
    }
    let reports: Vec<_> = store
        .diagnostics()
        .iter()
        .map(|d| (d.wire_id, d.message.as_str()))
        .collect();
    assert_eq!(reports, vec![(3, "a program fill on text draws nothing")]);
}

/// An auxiliary paint without a presentation device can sample existing
/// state, but only the live GPU device can allocate its buffers.
#[test]
fn a_raster_canvas_never_allocates_or_steps_program_state() {
    use crate::render::programs::{
        LivePrograms, PassDef, ProgramDef, ProgramFrame, ProgramStore, Role,
    };
    let mut store = ProgramStore::default();
    store
        .register(
            3,
            ProgramDef {
                role: Role::Fill,
                source: "half4 main(float2 p) { return state.eval(p * bufSize / size); }".into(),
                inputs: Vec::new(),
                pass: Some(PassDef {
                    source: "half4 main(float2 p) { return half4(1, 0, 0, 1); }".into(),
                    resolution_scale: 1.0,
                }),
                bleed: 0.0,
                still: Vec::new(),
            },
        )
        .unwrap();
    let mut pool = ShapesPool::new();
    pool.upsert(Shape {
        id: 1,
        kind: Kind::Rect,
        x: 10.0,
        y: 10.0,
        w: 100.0,
        h: 40.0,
        fills: vec![Fill {
            visible: true,
            opacity: 1.0,
            blend_mode: BlendMode::Normal,
            paint: crate::scene::paint_data::Paint::Program {
                wire_id: 3,
                knobs: Vec::new(),
            },
        }],
        ..Shape::default()
    });
    let vp = test_viewport();
    let programs = LivePrograms::new(&mut store, ProgramFrame::default());
    let mut surface = surfaces::raster_n32_premul((512, 512)).unwrap();
    paint_tile(
        surface.canvas(),
        (0, 0),
        0,
        &pool,
        &Modifiers::new(),
        &vp,
        &crate::render::images::EmptyImageProvider,
        &crate::render::instances::EmptyInstanceProvider,
        &crate::render::text::EmptyTextLayoutProvider,
        &programs,
        crate::render::lod::lod_flags_for(vp.scale),
        false,
        None,
    );
    assert_eq!(
        read_px(&mut surface, 50, 30)[3],
        0,
        "no state, nothing drawn"
    );
    assert_eq!(store.state_count(), 0);
    assert_eq!(store.state_step_count(), 0);
}

/// A raster presentation samples a CPU copy of each state: one readback per
/// simulation step, however many tiles and presentations draw that step.
#[test]
fn a_raster_presentation_reads_each_state_step_back_once() {
    use crate::render::programs::{
        LivePrograms, PassDef, ProgramDef, ProgramFrame, ProgramStore, Role,
    };
    let mut store = ProgramStore::default();
    store
        .register(
            3,
            ProgramDef {
                role: Role::Fill,
                source: "half4 main(float2 p) { return state.eval(p * bufSize / size); }".into(),
                inputs: Vec::new(),
                pass: Some(PassDef {
                    source: "half4 main(float2 p) { return half4(1, 0, 0, 1); }".into(),
                    resolution_scale: 1.0,
                }),
                bleed: 0.0,
                still: Vec::new(),
            },
        )
        .unwrap();
    let mut pool = ShapesPool::new();
    pool.upsert(Shape {
        id: 1,
        kind: Kind::Rect,
        x: 10.0,
        y: 10.0,
        w: 100.0,
        h: 40.0,
        fills: vec![Fill {
            visible: true,
            opacity: 1.0,
            blend_mode: BlendMode::Normal,
            paint: crate::scene::paint_data::Paint::Program {
                wire_id: 3,
                knobs: Vec::new(),
            },
        }],
        ..Shape::default()
    });
    let vp = test_viewport();
    let mut device = surfaces::raster_n32_premul((16, 16)).unwrap();
    let mut present = |store: &mut ProgramStore, frame: u64| {
        let programs = LivePrograms::new(
            store,
            ProgramFrame {
                frame,
                ..Default::default()
            },
        )
        .with_raster_presentation(device.canvas());
        for _ in 0..2 {
            let mut tile = surfaces::raster_n32_premul((512, 512)).unwrap();
            paint_tile(
                tile.canvas(),
                (0, 0),
                0,
                &pool,
                &Modifiers::new(),
                &vp,
                &crate::render::images::EmptyImageProvider,
                &crate::render::instances::EmptyInstanceProvider,
                &crate::render::text::EmptyTextLayoutProvider,
                &programs,
                crate::render::lod::lod_flags_for(vp.scale),
                false,
                None,
            );
            assert_eq!(
                read_px(&mut tile, 50, 30),
                [255, 0, 0, 255],
                "the state is drawn"
            );
        }
    };
    present(&mut store, 1);
    present(&mut store, 1);
    assert_eq!(store.state_step_count(), 1);
    assert_eq!(store.state_readback_count(), 1);
    present(&mut store, 2);
    assert_eq!(store.state_step_count(), 2);
    assert_eq!(store.state_readback_count(), 2);
}
