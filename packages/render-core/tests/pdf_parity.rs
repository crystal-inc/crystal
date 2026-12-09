//! PDF PARITY ORACLE (Phase-5 Task 5.3b) — TEST-ONLY, never shipped.
//!
//! The `export::pdf` emitter (Task 5.3) produces VECTOR PDFs. The emitter's own
//! unit tests prove the output is STRUCTURALLY valid (right media box, a shading
//! object for a gradient, a `W` clip operator, an image XObject, …). This file
//! adds the missing VISUAL check: an INDEPENDENT, pure-Rust PDF renderer (`hayro`
//! — krilla's author's sibling project, CPU-only, `#![forbid(unsafe_code)]`)
//! rasterizes the emitted PDF, and we pixel-compare it against render-core's OWN
//! Skia raster of the SAME scene (the `paint_export_subtree` CPU path the offscreen
//! export runs). That catches a whole class of bug the structural tests miss — a
//! transform/position/color/clip error that keeps the PDF well-formed but paints
//! the wrong pixels.
//!
//! Comparison metric: mean **SSIM** over 8×8 luma blocks (standard C1/C2). SSIM is
//! robust to the small, unavoidable anti-aliasing + gradient-interpolation
//! differences between two independent rasterizers (Skia's AA vs vello_cpu's), yet
//! collapses immediately for a real structural error (wrong position, wrong color,
//! a missing clip). The `oracle_has_teeth_*` tests are NEGATIVE controls: they feed
//! the comparator a deliberately WRONG reference and assert SSIM drops far below the
//! parity threshold — proving the oracle can actually fail.
//!
//! Why `hayro` is a `[dev-dependency]` and NOT in the shipping binary: dev-deps
//! compile only for tests/benches/examples, never for `cargo build`/`cargo check`
//! of the library/bin. The emscripten wasm build (`cargo check --release --target
//! wasm32-unknown-emscripten`) therefore never sees it. Verified in the task's
//! Cargo.toml note.

use std::collections::HashMap;
use std::sync::Arc;

use hayro::hayro_interpret::hayro_syntax::Pdf;
use hayro::hayro_interpret::InterpreterSettings;
use hayro::vello_cpu::color::{AlphaColor, Srgb};
use hayro::{render, RenderCache, RenderSettings};

use skia_safe::{
    surfaces, AlphaType, Color, ColorType, Data, EncodedImageFormat, Image, ImageInfo, Matrix,
};

use render_core::delta::generated_layout_v2::INSTANCE_OVERRIDE_CORE_FLAG_OPACITY;
use render_core::export::pdf::{
    effect_subtree_island_geometry, emit_pdf, emit_slice_region_pdf, DegradationCode,
    EffectSubtreeBoundsPlan, EffectSubtreeProjection, ExportReport, NoEffects, NoImages,
    PdfEffectRasterizer, PdfExportError, PdfImageResolution, PdfImageResolver, RasterIsland,
    SkiaTypefaceEmbedder,
};
use render_core::render::images::{EmptyImageProvider, ImageProvider};
use render_core::render::instances::EmptyInstanceProvider;
use render_core::render::paint::{paint_export_roots, paint_export_subtree};
use render_core::render::text::EmptyTextLayoutProvider;
use render_core::scene::modifiers::Modifiers;
use render_core::scene::paint_data::{
    AutoResize, BlendMode, Effect, EffectKind, Fill, GradientStop, ImageFit, ImageRef,
    LetterSpacingUnit, Paint as ScenePaint, Stroke, StrokeCap, StrokePosition,
};
use render_core::scene::shape::{InstanceNodeOverride, InstanceOverrides, Kind, PropValue, Shape};
use render_core::scene::shapes_pool::{ShapeSource, ShapesPool, ROOT_PARENT};
use render_core::text::fonts::FontStore;

// ─── palette ────────────────────────────────────────────────────────────────
const RED: u32 = 0xFF0000FF;
const GREEN: u32 = 0x00CC00FF;
const BLUE: u32 = 0x0000FFFF;

/// The parity bound. Two INDEPENDENT rasterizers (Skia vs vello_cpu) never produce
/// bit-identical edges — anti-aliasing coverage and gradient interpolation differ
/// sub-pixel — so a correct render lands a hair below 1.0, dominated by thin AA
/// seams around shape edges. 0.90 is the justified floor: every correct golden
/// scene here clears it with margin, while the negative-control scenes (wrong
/// position / wrong color) fall FAR below it (< 0.75). Gradient scenes carry the
/// widest cross-rasterizer spread (whole-area interpolation, not just edges) and
/// still clear it; if a future emitter change regresses geometry/color, SSIM
/// collapses well under 0.90 and the test fails loudly.
const PARITY_SSIM: f64 = 0.90;

// ─── scene builders (all export roots at the WORLD ORIGIN, so the world→page /
//     world→surface base is a pure scale — no origin offset to thread) ─────────

fn base_shape(id: u32, kind: Kind, x: f32, y: f32, w: f32, h: f32) -> Shape {
    Shape {
        id,
        parent: ROOT_PARENT,
        kind,
        x,
        y,
        w,
        h,
        ..Shape::default()
    }
}

fn solid_fill(rgba: u32) -> Fill {
    Fill {
        visible: true,
        blend_mode: BlendMode::Normal,
        opacity: 1.0,
        paint: ScenePaint::Solid { rgba },
    }
}

fn centered_stroke(rgba: u32, width: f32) -> Stroke {
    Stroke {
        visible: true,
        blend_mode: BlendMode::Normal,
        position: StrokePosition::Center,
        cap: StrokeCap::Butt,
        opacity: 1.0,
        width,
        dash: vec![],
        dash_phase: 0.0,
        paint: ScenePaint::Solid { rgba },
        border_contour: None,
    }
}

/// A single-node scene + its export root id and page size (== the node box, since
/// the root sits at the origin).
struct Scene {
    pool: ShapesPool,
    root: u32,
    page_w: f32,
    page_h: f32,
}

fn scene_filled_rect() -> Scene {
    let mut pool = ShapesPool::new();
    let mut rect = base_shape(1, Kind::Rect, 0.0, 0.0, 120.0, 90.0);
    rect.fills = vec![solid_fill(RED)];
    pool.upsert(rect);
    Scene {
        pool,
        root: 1,
        page_w: 120.0,
        page_h: 90.0,
    }
}

fn scene_rounded_rect_stroke() -> Scene {
    let mut pool = ShapesPool::new();
    let mut rect = base_shape(1, Kind::Rect, 0.0, 0.0, 120.0, 90.0);
    rect.corner_radius = [20.0, 20.0, 20.0, 20.0];
    rect.fills = vec![solid_fill(RED)];
    rect.strokes = vec![centered_stroke(BLUE, 6.0)];
    pool.upsert(rect);
    Scene {
        pool,
        root: 1,
        page_w: 120.0,
        page_h: 90.0,
    }
}

fn scene_linear_gradient() -> Scene {
    let mut pool = ShapesPool::new();
    let mut rect = base_shape(1, Kind::Rect, 0.0, 0.0, 120.0, 90.0);
    rect.fills = vec![Fill {
        visible: true,
        blend_mode: BlendMode::Normal,
        opacity: 1.0,
        paint: ScenePaint::Linear {
            stops: vec![
                GradientStop {
                    position: 0.0,
                    rgba: RED,
                },
                GradientStop {
                    position: 1.0,
                    rgba: BLUE,
                },
            ],
            angle: 0.0,
            transform: None,
        },
    }];
    pool.upsert(rect);
    Scene {
        pool,
        root: 1,
        page_w: 120.0,
        page_h: 90.0,
    }
}

fn scene_radial_gradient() -> Scene {
    let mut pool = ShapesPool::new();
    let mut rect = base_shape(1, Kind::Rect, 0.0, 0.0, 100.0, 100.0);
    rect.fills = vec![Fill {
        visible: true,
        blend_mode: BlendMode::Normal,
        opacity: 1.0,
        paint: ScenePaint::Radial {
            stops: vec![
                GradientStop {
                    position: 0.0,
                    rgba: RED,
                },
                GradientStop {
                    position: 1.0,
                    rgba: BLUE,
                },
            ],
            center: (0.5, 0.5),
            radius: (0.5, 0.5),
            transform: None,
        },
    }];
    pool.upsert(rect);
    Scene {
        pool,
        root: 1,
        page_w: 100.0,
        page_h: 100.0,
    }
}

/// A clipping frame (red) with a child (blue) that overflows it bottom-right. The
/// clip must keep only the in-frame quarter of the child.
fn scene_clipped_subtree() -> Scene {
    let mut pool = ShapesPool::new();
    let mut frame = base_shape(1, Kind::Frame, 0.0, 0.0, 80.0, 80.0);
    frame.clip_content = true;
    frame.fills = vec![solid_fill(RED)];
    pool.upsert(frame);
    let mut child = base_shape(2, Kind::Rect, 40.0, 40.0, 80.0, 80.0);
    child.parent = 1;
    child.fills = vec![solid_fill(BLUE)];
    pool.upsert(child);
    Scene {
        pool,
        root: 1,
        page_w: 80.0,
        page_h: 80.0,
    }
}

/// A non-clipping frame with three differently-shaped children at distinct
/// positions — exercises multi-node placement, an ellipse, and a rounded rect on
/// one page (white gaps between them are page background in both renders).
fn scene_multi_shape() -> Scene {
    let mut pool = ShapesPool::new();
    let frame = base_shape(1, Kind::Frame, 0.0, 0.0, 200.0, 150.0);
    pool.upsert(frame);
    let mut r = base_shape(2, Kind::Rect, 10.0, 10.0, 60.0, 40.0);
    r.parent = 1;
    r.fills = vec![solid_fill(RED)];
    pool.upsert(r);
    let mut e = base_shape(3, Kind::Ellipse, 100.0, 20.0, 70.0, 50.0);
    e.parent = 1;
    e.fills = vec![solid_fill(GREEN)];
    pool.upsert(e);
    let mut rr = base_shape(4, Kind::Rect, 30.0, 90.0, 140.0, 40.0);
    rr.parent = 1;
    rr.corner_radius = [12.0, 12.0, 12.0, 12.0];
    rr.fills = vec![solid_fill(BLUE)];
    pool.upsert(rr);
    Scene {
        pool,
        root: 1,
        page_w: 200.0,
        page_h: 150.0,
    }
}

/// An image node whose asset is a uniform GREEN 2×2 (uniform → no interpolation
/// artifacts to confound the compare; still exercises the image-XObject emit +
/// resolver path, distinct from a solid fill).
fn scene_image() -> Scene {
    let mut pool = ShapesPool::new();
    let mut img = base_shape(1, Kind::Image, 0.0, 0.0, 60.0, 60.0);
    img.image = Some(ImageRef {
        asset_id: 7,
        fit: ImageFit::Fill,
        ..Default::default()
    });
    pool.upsert(img);
    Scene {
        pool,
        root: 1,
        page_w: 60.0,
        page_h: 60.0,
    }
}

/// Pixel-sized large image scene. Keeping authored and pixel dimensions equal
/// makes the custom-image channel observable without resampling ambiguity.
fn scene_large_image() -> Scene {
    let mut pool = ShapesPool::new();
    let mut img = base_shape(1, Kind::Image, 0.0, 0.0, 257.0, 129.0);
    img.image = Some(ImageRef {
        asset_id: 8,
        fit: ImageFit::Fill,
        ..Default::default()
    });
    pool.upsert(img);
    Scene {
        pool,
        root: 1,
        page_w: 257.0,
        page_h: 129.0,
    }
}

/// A degraded-gradient scene: `angular`/`diamond` fills the emitter FLATTENS to a
/// representative solid (the first stop). Paired with `scene_solid_of` below to
/// prove the PDF shows the DEGRADED intent (a solid), not the original sweep.
fn scene_gradient_of(paint: ScenePaint) -> Scene {
    let mut pool = ShapesPool::new();
    let mut rect = base_shape(1, Kind::Rect, 0.0, 0.0, 100.0, 100.0);
    rect.fills = vec![Fill {
        visible: true,
        blend_mode: BlendMode::Normal,
        opacity: 1.0,
        paint,
    }];
    pool.upsert(rect);
    Scene {
        pool,
        root: 1,
        page_w: 100.0,
        page_h: 100.0,
    }
}

fn scene_solid_of(rgba: u32) -> Scene {
    let mut pool = ShapesPool::new();
    let mut rect = base_shape(1, Kind::Rect, 0.0, 0.0, 100.0, 100.0);
    rect.fills = vec![solid_fill(rgba)];
    pool.upsert(rect);
    Scene {
        pool,
        root: 1,
        page_w: 100.0,
        page_h: 100.0,
    }
}

// ─── PDF emit → hayro raster → PNG ────────────────────────────────────────────

/// Emit `scene` to a vector PDF (root at origin ⇒ world→page base is identity),
/// rasterize it with hayro at `scale`×, and return `(png_bytes, pixmap_w,
/// pixmap_h, report)`. `images` resolves any image-node asset for the emit.
fn pdf_raster(
    scene: &Scene,
    scale: f32,
    images: &dyn PdfImageResolver,
) -> (Vec<u8>, u32, u32, ExportReport) {
    pdf_raster_fx(scene, scale, images, &NoEffects)
}

/// `pdf_raster` with an explicit effect rasterizer (Task 5.5) — the effect-isolation
/// scenes pass a `RasterizeEffects` that bakes each island through
/// `paint_export_subtree`; every other scene keeps `&NoEffects`.
fn pdf_raster_fx(
    scene: &Scene,
    scale: f32,
    images: &dyn PdfImageResolver,
    effects: &dyn PdfEffectRasterizer,
) -> (Vec<u8>, u32, u32, ExportReport) {
    let modifiers = Modifiers::new();
    let (bytes, report) = emit_pdf(
        &scene.pool,
        &modifiers,
        scene.root,
        scene.page_w,
        scene.page_h,
        &Matrix::translate((0.0, 0.0)), // origin at 0 ⇒ world→page identity
        images,
        effects,
        &mut HashMap::new(), // no text nodes in these scenes
        &mut SkiaTypefaceEmbedder::new(),
    )
    .expect("emit_pdf");

    // Independent PDF interpreter/renderer, white paper background (matches the
    // reference raster's WHITE clear). No embedded fonts are used (the parity
    // scenes are text-free), so the default interpreter settings never invoke a
    // font resolver.
    let pdf = Pdf::new(Arc::new(bytes.clone())).expect("hayro parses the emitted PDF");
    let pages = pdf.pages();
    assert_eq!(pages.len(), 1, "the emitter always writes a single page");
    let cache = RenderCache::new();
    let isettings = InterpreterSettings::default();
    let rsettings = RenderSettings {
        x_scale: scale,
        y_scale: scale,
        width: None,
        height: None,
        bg_color: AlphaColor::<Srgb>::new([1.0, 1.0, 1.0, 1.0]),
    };
    let pixmap = render(&pages[0], &cache, &isettings, &rsettings);
    let (pw, ph) = (pixmap.width() as u32, pixmap.height() as u32);
    let png = pixmap.into_png().expect("hayro pixmap → png");
    (png, pw, ph, report)
}

// ─── render-core's OWN Skia raster of the same scene → PNG ────────────────────

/// Raster `scene` through the SAME `paint_export_subtree` CPU path the offscreen
/// export runs, at EXACTLY `(dw, dh)` device pixels (matched to hayro's pixmap so
/// the two grids align), and encode PNG. `images` is the live image provider. The
/// WHITE clear mirrors hayro's white-paper `bg_color`.
fn skia_reference_raster(scene: &Scene, dw: u32, dh: u32, images: &dyn ImageProvider) -> Vec<u8> {
    let modifiers = Modifiers::new();
    let mut surface = surfaces::raster_n32_premul((dw as i32, dh as i32)).expect("raster surface");
    // Root at origin ⇒ world→surface base is a pure per-axis scale. Deriving it
    // from the device size / page size (not a nominal `scale`) guarantees the
    // reference grid lands pixel-for-pixel on hayro's, regardless of either
    // rasterizer's device-size rounding.
    let sx = dw as f32 / scene.page_w;
    let sy = dh as f32 / scene.page_h;
    let base = Matrix::scale((sx, sy));
    paint_export_subtree(
        surface.canvas(),
        &scene.pool,
        &modifiers,
        images,
        &EmptyInstanceProvider,
        &EmptyTextLayoutProvider,
        &render_core::render::programs::NoPrograms,
        scene.root,
        &base,
        sx,
        Color::WHITE,
    );
    let image = surface.image_snapshot();
    let data = image
        .encode(None, EncodedImageFormat::PNG, Some(100))
        .expect("encode reference png");
    data.as_bytes().to_vec()
}

// ─── SSIM comparator (decode PNG → luma → mean SSIM over 8×8 blocks) ───────────

/// Decode a PNG to `(w, h, rgba8)` via Skia (the crate's one decode site pattern).
fn decode(png: &[u8]) -> (u32, u32, Vec<u8>) {
    let img = Image::from_encoded(Data::new_copy(png)).expect("decode png");
    let (w, h) = (img.width(), img.height());
    let info = ImageInfo::new((w, h), ColorType::RGBA8888, AlphaType::Unpremul, None);
    let mut buf = vec![0u8; (w * h * 4) as usize];
    assert!(
        img.read_pixels(
            &info,
            &mut buf,
            (w * 4) as usize,
            (0, 0),
            skia_safe::image::CachingHint::Allow
        ),
        "read_pixels"
    );
    (w as u32, h as u32, buf)
}

/// Rec.601 luma of an RGBA8 buffer.
fn luma(rgba: &[u8], w: u32, h: u32) -> Vec<f64> {
    let mut out = vec![0.0; (w * h) as usize];
    for (i, px) in rgba.chunks_exact(4).enumerate() {
        out[i] = 0.299 * px[0] as f64 + 0.587 * px[1] as f64 + 0.114 * px[2] as f64;
    }
    out
}

/// Mean SSIM over non-overlapping 8×8 luma blocks with the standard 8-bit
/// constants (C1 = (0.01·255)², C2 = (0.03·255)²). Returns 1.0 for identical
/// images; drops toward 0 as structure/luminance/contrast diverge. A partial edge
/// block (image not a multiple of 8) is included at its clipped size.
fn ssim(a_png: &[u8], b_png: &[u8]) -> f64 {
    let (aw, ah, a_rgba) = decode(a_png);
    let (bw, bh, b_rgba) = decode(b_png);
    assert_eq!((aw, ah), (bw, bh), "compared images must share dimensions");
    let (w, h) = (aw, ah);
    let a = luma(&a_rgba, w, h);
    let b = luma(&b_rgba, w, h);

    const C1: f64 = (0.01 * 255.0) * (0.01 * 255.0);
    const C2: f64 = (0.03 * 255.0) * (0.03 * 255.0);
    const WIN: u32 = 8;

    let mut total = 0.0;
    let mut blocks = 0.0;
    let mut by = 0;
    while by < h {
        let mut bx = 0;
        while bx < w {
            let bw_ = WIN.min(w - bx);
            let bh_ = WIN.min(h - by);
            let n = (bw_ * bh_) as f64;
            let (mut sa, mut sb) = (0.0, 0.0);
            for yy in 0..bh_ {
                for xx in 0..bw_ {
                    let idx = ((by + yy) * w + (bx + xx)) as usize;
                    sa += a[idx];
                    sb += b[idx];
                }
            }
            let (ma, mb) = (sa / n, sb / n);
            let (mut va, mut vb, mut cov) = (0.0, 0.0, 0.0);
            for yy in 0..bh_ {
                for xx in 0..bw_ {
                    let idx = ((by + yy) * w + (bx + xx)) as usize;
                    let (da, db) = (a[idx] - ma, b[idx] - mb);
                    va += da * da;
                    vb += db * db;
                    cov += da * db;
                }
            }
            va /= n;
            vb /= n;
            cov /= n;
            let s = ((2.0 * ma * mb + C1) * (2.0 * cov + C2))
                / ((ma * ma + mb * mb + C1) * (va + vb + C2));
            total += s;
            blocks += 1.0;
            bx += WIN;
        }
        by += WIN;
    }
    total / blocks
}

/// The full parity measurement for a NON-image scene: emit → hayro raster →
/// render-core raster (matched dims) → SSIM. Returns `(ssim, report)`.
fn parity(scene: &Scene, scale: f32) -> (f64, ExportReport) {
    let (pdf_png, pw, ph, report) = pdf_raster(scene, scale, &NoImages);
    let ref_png = skia_reference_raster(scene, pw, ph, &EmptyImageProvider);
    (ssim(&pdf_png, &ref_png), report)
}

// ─── golden-scene parity tests ────────────────────────────────────────────────

fn assert_parity(name: &str, s: f64) {
    eprintln!("[pdf-parity] {name}: SSIM = {s:.4}");
    assert!(
        s >= PARITY_SSIM,
        "{name}: PDF↔raster SSIM {s:.4} below parity floor {PARITY_SSIM:.2} — the emitted \
         PDF renders to different pixels than render-core's own raster"
    );
}

#[test]
fn filled_rect_pdf_matches_raster() {
    let (s, report) = parity(&scene_filled_rect(), 3.0);
    assert!(report.degradations.is_empty(), "solid rect is lossless");
    assert_parity("filled_rect", s);
}

#[test]
fn translucent_vector_rect_pdf_matches_raster() {
    let mut pool = ShapesPool::new();
    let mut rect = base_shape(1, Kind::Rect, 0.0, 0.0, 100.0, 100.0);
    rect.opacity = 0.5;
    rect.fills = vec![solid_fill(RED)];
    pool.upsert(rect);
    let scene = Scene {
        pool,
        root: 1,
        page_w: 100.0,
        page_h: 100.0,
    };

    let (s, report) = parity(&scene, 3.0);
    assert!(report.degradations.is_empty(), "vector opacity is lossless");
    assert_parity("translucent_vector_rect", s);
}

#[test]
fn rounded_rect_with_stroke_pdf_matches_raster() {
    // A CENTER stroke needs no alignment approximation — a lossless degrade report.
    let (s, report) = parity(&scene_rounded_rect_stroke(), 3.0);
    assert!(
        report.degradations.is_empty(),
        "center stroke + rounded rect is lossless"
    );
    assert_parity("rounded_rect_stroke", s);
}

#[test]
fn linear_gradient_pdf_matches_raster() {
    let (s, report) = parity(&scene_linear_gradient(), 3.0);
    assert!(
        report.degradations.is_empty(),
        "linear gradient is lossless"
    );
    assert_parity("linear_gradient", s);
}

#[test]
fn radial_gradient_pdf_matches_raster() {
    let (s, report) = parity(&scene_radial_gradient(), 3.0);
    assert!(
        report.degradations.is_empty(),
        "radial gradient is lossless"
    );
    assert_parity("radial_gradient", s);
}

#[test]
fn clipped_subtree_pdf_matches_raster() {
    let (s, report) = parity(&scene_clipped_subtree(), 3.0);
    assert!(report.degradations.is_empty(), "clip is lossless");
    assert_parity("clipped_subtree", s);
}

#[test]
fn multi_shape_composition_pdf_matches_raster() {
    let (s, report) = parity(&scene_multi_shape(), 3.0);
    assert!(
        report.degradations.is_empty(),
        "multi-shape solids are lossless"
    );
    assert_parity("multi_shape", s);
}

/// A Slice-region scene whose contributing pixels come from two independent
/// roots and a clipped grandchild. The target and an overlapping Slice sit in
/// the ordered root list but are editor guides, never artwork. A later blue root
/// overlaps red so the rendered oracle also proves root order.
fn scene_slice_region() -> (ShapesPool, u32) {
    let mut pool = ShapesPool::new();
    let mut frame = base_shape(1, Kind::Frame, 10.0, 10.0, 70.0, 60.0);
    frame.clip_content = true;
    frame.opacity = 0.8;
    frame.rotation = 8.0;
    pool.upsert(frame);
    let mut group = base_shape(2, Kind::Frame, 5.0, 5.0, 80.0, 50.0);
    group.parent = 1;
    pool.upsert(group);
    let mut deep = base_shape(3, Kind::Rect, 20.0, 10.0, 70.0, 40.0);
    deep.parent = 2;
    deep.fills = vec![solid_fill(RED)];
    pool.upsert(deep);

    let mut other_guide = base_shape(4, Kind::Slice, 20.0, 15.0, 100.0, 80.0);
    other_guide.fills = vec![solid_fill(GREEN)];
    pool.upsert(other_guide);

    let mut top = base_shape(5, Kind::Rect, 55.0, 30.0, 55.0, 35.0);
    top.fills = vec![solid_fill(BLUE)];
    top.blend_mode = BlendMode::Multiply;
    pool.upsert(top);
    let mut hidden = base_shape(6, Kind::Rect, 20.0, 15.0, 100.0, 80.0);
    hidden.visible = false;
    hidden.fills = vec![solid_fill(GREEN)];
    pool.upsert(hidden);

    pool.upsert(base_shape(7, Kind::Slice, 20.0, 15.0, 100.0, 80.0));
    (pool, 7)
}

#[test]
fn slice_region_pdf_matches_full_scene_raster_with_exact_crop_and_order() {
    let (pool, slice_id) = scene_slice_region();
    let modifiers = Modifiers::new();
    let base = Matrix::translate((-20.0, -15.0));
    let (bytes, report) = emit_slice_region_pdf(
        &pool,
        &modifiers,
        slice_id,
        &base,
        &NoImages,
        &NoEffects,
        &mut HashMap::new(),
        &mut SkiaTypefaceEmbedder::new(),
    )
    .expect("emit Slice region PDF");
    assert!(report.degradations.is_empty(), "fixture is vector-lossless");

    let pdf = Pdf::new(Arc::new(bytes)).expect("parse Slice PDF");
    let pages = pdf.pages();
    assert_eq!(pages.len(), 1);
    let cache = RenderCache::new();
    let rendered = render(
        &pages[0],
        &cache,
        &InterpreterSettings::default(),
        &RenderSettings {
            x_scale: 3.0,
            y_scale: 3.0,
            width: None,
            height: None,
            bg_color: AlphaColor::<Srgb>::new([1.0, 1.0, 1.0, 1.0]),
        },
    );
    assert_eq!(
        (rendered.width(), rendered.height()),
        (300, 240),
        "exact 100×80 page"
    );
    let pdf_png = rendered.into_png().expect("Slice PDF png");

    let mut surface = surfaces::raster_n32_premul((300, 240)).expect("reference surface");
    let reference_base = Matrix::scale((3.0, 3.0)) * base;
    paint_export_roots(
        surface.canvas(),
        &pool,
        &modifiers,
        &EmptyImageProvider,
        &EmptyInstanceProvider,
        &EmptyTextLayoutProvider,
        &render_core::render::programs::NoPrograms,
        pool.roots(),
        &reference_base,
        3.0,
        Color::WHITE,
    );
    let reference_png = surface
        .image_snapshot()
        .encode(None, EncodedImageFormat::PNG, Some(100))
        .expect("reference png")
        .as_bytes()
        .to_vec();
    assert_parity("slice_region", ssim(&pdf_png, &reference_png));
}

#[test]
fn slice_region_pdf_keeps_a_clipping_frames_own_centered_stroke() {
    let mut pool = ShapesPool::new();
    let mut frame = base_shape(1, Kind::Frame, 20.0, 20.0, 40.0, 40.0);
    frame.clip_content = true;
    frame.strokes = vec![centered_stroke(BLUE, 12.0)];
    pool.upsert(frame);
    let mut child = base_shape(2, Kind::Rect, -10.0, -10.0, 60.0, 60.0);
    child.parent = 1;
    child.fills = vec![solid_fill(RED)];
    pool.upsert(child);
    pool.upsert(base_shape(3, Kind::Slice, 0.0, 0.0, 80.0, 80.0));

    let modifiers = Modifiers::new();
    let (bytes, report) = emit_slice_region_pdf(
        &pool,
        &modifiers,
        3,
        &Matrix::default(),
        &NoImages,
        &NoEffects,
        &mut HashMap::new(),
        &mut SkiaTypefaceEmbedder::new(),
    )
    .expect("emit clipping-frame Slice PDF");
    assert!(report.degradations.is_empty());

    let pdf = Pdf::new(Arc::new(bytes)).expect("parse clipping-frame Slice PDF");
    let pages = pdf.pages();
    let cache = RenderCache::new();
    let rendered = render(
        &pages[0],
        &cache,
        &InterpreterSettings::default(),
        &RenderSettings {
            x_scale: 3.0,
            y_scale: 3.0,
            width: None,
            height: None,
            bg_color: AlphaColor::<Srgb>::new([1.0, 1.0, 1.0, 1.0]),
        },
    );
    let pdf_png = rendered.into_png().expect("clipping-frame PDF png");

    let mut surface = surfaces::raster_n32_premul((240, 240)).expect("reference surface");
    paint_export_roots(
        surface.canvas(),
        &pool,
        &modifiers,
        &EmptyImageProvider,
        &EmptyInstanceProvider,
        &EmptyTextLayoutProvider,
        &render_core::render::programs::NoPrograms,
        pool.roots(),
        &Matrix::scale((3.0, 3.0)),
        3.0,
        Color::WHITE,
    );
    let reference_png = surface
        .image_snapshot()
        .encode(None, EncodedImageFormat::PNG, Some(100))
        .expect("reference png")
        .as_bytes()
        .to_vec();

    assert_parity(
        "slice_region_clipping_frame_stroke",
        ssim(&pdf_png, &reference_png),
    );
}

#[test]
fn slice_region_pdf_keeps_overflowing_children_of_an_effect_island() {
    let mut pool = ShapesPool::new();
    let mut frame = base_shape(1, Kind::Frame, 10.0, 10.0, 20.0, 80.0);
    frame.effects = vec![layer_blur_effect()];
    pool.upsert(frame);
    let mut child = base_shape(2, Kind::Rect, 10.0, 0.0, 70.0, 80.0);
    child.parent = 1;
    child.fills = vec![solid_fill(BLUE)];
    pool.upsert(child);
    pool.upsert(base_shape(3, Kind::Slice, 0.0, 0.0, 100.0, 100.0));

    let modifiers = Modifiers::new();
    let effects = RasterizeEffects {
        pool: &pool,
        scale: 3.0,
    };
    let (bytes, report) = emit_slice_region_pdf(
        &pool,
        &modifiers,
        3,
        &Matrix::default(),
        &NoImages,
        &effects,
        &mut HashMap::new(),
        &mut SkiaTypefaceEmbedder::new(),
    )
    .expect("emit open effect-container Slice PDF");
    assert!(report.has(DegradationCode::EffectRasterized));

    let pdf = Pdf::new(Arc::new(bytes)).expect("parse open effect-container Slice PDF");
    let pages = pdf.pages();
    let rendered = render(
        &pages[0],
        &RenderCache::new(),
        &InterpreterSettings::default(),
        &RenderSettings {
            x_scale: 3.0,
            y_scale: 3.0,
            width: None,
            height: None,
            bg_color: AlphaColor::<Srgb>::new([1.0, 1.0, 1.0, 1.0]),
        },
    );
    let pdf_png = rendered.into_png().expect("open effect-container PDF png");

    let mut surface = surfaces::raster_n32_premul((300, 300)).expect("reference surface");
    paint_export_roots(
        surface.canvas(),
        &pool,
        &modifiers,
        &EmptyImageProvider,
        &EmptyInstanceProvider,
        &EmptyTextLayoutProvider,
        &render_core::render::programs::NoPrograms,
        pool.roots(),
        &Matrix::scale((3.0, 3.0)),
        3.0,
        Color::WHITE,
    );
    let reference_png = surface
        .image_snapshot()
        .encode(None, EncodedImageFormat::PNG, Some(100))
        .expect("reference png")
        .as_bytes()
        .to_vec();

    assert_parity(
        "slice_region_open_effect_container_overflow",
        ssim(&pdf_png, &reference_png),
    );
}

#[test]
fn slice_region_pdf_keeps_overflowing_variant_descendants_in_an_instance_island() {
    let mut pool = ShapesPool::new();
    let mut variant = base_shape(10, Kind::Frame, 500.0, 500.0, 30.0, 80.0);
    variant.effects = vec![layer_blur_effect()];
    pool.upsert(variant);
    let mut child = base_shape(11, Kind::Rect, 20.0, 10.0, 70.0, 60.0);
    child.parent = 10;
    child.rotation = 8.0;
    child.fills = vec![solid_fill(BLUE)];
    pool.upsert(child);
    let mut instance = base_shape(1, Kind::Instance, 10.0, 10.0, 30.0, 80.0);
    instance.instance_variant = Some(10);
    pool.upsert(instance);
    pool.upsert(base_shape(2, Kind::Slice, 0.0, 0.0, 120.0, 100.0));

    let modifiers = Modifiers::new();
    let effects = RasterizeEffects {
        pool: &pool,
        scale: 3.0,
    };
    let (bytes, report) = emit_slice_region_pdf(
        &pool,
        &modifiers,
        2,
        &Matrix::default(),
        &NoImages,
        &effects,
        &mut HashMap::new(),
        &mut SkiaTypefaceEmbedder::new(),
    )
    .expect("emit instance-variant Slice PDF");
    assert!(report.has(DegradationCode::InstanceRasterized));

    let pdf = Pdf::new(Arc::new(bytes)).expect("parse instance-variant Slice PDF");
    let pages = pdf.pages();
    let rendered = render(
        &pages[0],
        &RenderCache::new(),
        &InterpreterSettings::default(),
        &RenderSettings {
            x_scale: 3.0,
            y_scale: 3.0,
            width: None,
            height: None,
            bg_color: AlphaColor::<Srgb>::new([1.0, 1.0, 1.0, 1.0]),
        },
    );
    let pdf_png = rendered.into_png().expect("instance-variant PDF png");

    let mut surface = surfaces::raster_n32_premul((360, 300)).expect("reference surface");
    paint_export_roots(
        surface.canvas(),
        &pool,
        &modifiers,
        &EmptyImageProvider,
        &EmptyInstanceProvider,
        &EmptyTextLayoutProvider,
        &render_core::render::programs::NoPrograms,
        pool.roots(),
        &Matrix::scale((3.0, 3.0)),
        3.0,
        Color::WHITE,
    );
    let reference_png = surface
        .image_snapshot()
        .encode(None, EncodedImageFormat::PNG, Some(100))
        .expect("reference png")
        .as_bytes()
        .to_vec();

    assert_parity(
        "slice_region_instance_variant_overflow",
        ssim(&pdf_png, &reference_png),
    );
}

#[test]
fn slice_region_pdf_applies_instance_and_normalized_child_opacity_once() {
    let mut pool = ShapesPool::new();
    pool.upsert(base_shape(10, Kind::Frame, 500.0, 500.0, 80.0, 80.0));
    let mut child = base_shape(11, Kind::Rect, 0.0, 0.0, 80.0, 80.0);
    child.parent = 10;
    child.fills = vec![solid_fill(RED)];
    pool.upsert(child);

    let mut instance = base_shape(1, Kind::Instance, 10.0, 10.0, 80.0, 80.0);
    instance.opacity = 0.5;
    instance.instance_variant = Some(10);
    instance.instance_overrides = Some(InstanceOverrides {
        hash: 123,
        records: vec![InstanceNodeOverride {
            source_id: 11,
            core_mask: INSTANCE_OVERRIDE_CORE_FLAG_OPACITY,
            opacity: 0.5,
            ..InstanceNodeOverride::default()
        }],
    });
    pool.upsert(instance);
    pool.upsert(base_shape(2, Kind::Slice, 0.0, 0.0, 100.0, 100.0));

    let effects =
        ProjectedRasterizeEffects::new(&pool, pool.roots(), &EmptyTextLayoutProvider, 3.0);
    let (bytes, report) = emit_slice_region_pdf(
        &pool,
        &Modifiers::new(),
        2,
        &Matrix::default(),
        &NoImages,
        &effects,
        &mut HashMap::new(),
        &mut SkiaTypefaceEmbedder::new(),
    )
    .expect("emit translucent instance Slice PDF");
    assert!(report.has(DegradationCode::InstanceRasterized));

    let pdf = Pdf::new(Arc::new(bytes)).expect("parse translucent instance Slice PDF");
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
    .expect("translucent instance PDF png");

    let mut surface = surfaces::raster_n32_premul((300, 300)).expect("reference surface");
    paint_export_roots(
        surface.canvas(),
        &pool,
        &Modifiers::new(),
        &EmptyImageProvider,
        &EmptyInstanceProvider,
        &EmptyTextLayoutProvider,
        &render_core::render::programs::NoPrograms,
        pool.roots(),
        &Matrix::scale((3.0, 3.0)),
        3.0,
        Color::WHITE,
    );
    let reference_png = surface
        .image_snapshot()
        .encode(None, EncodedImageFormat::PNG, Some(100))
        .expect("reference png")
        .as_bytes()
        .to_vec();

    let (_, _, pdf_rgba) = decode(&pdf_png);
    let (_, _, reference_rgba) = decode(&reference_png);
    let center = ((50 * 300 + 50) * 4) as usize;
    let pdf_green = pdf_rgba[center + 1];
    let reference_green = reference_rgba[center + 1];
    assert!(
        (188..=194).contains(&reference_green),
        "fixture must independently render 0.5 × 0.5 opacity (green={reference_green})"
    );
    assert!(
        pdf_green.abs_diff(reference_green) <= 4,
        "PDF must consume effective instance opacity exactly once: PDF green={pdf_green}, reference green={reference_green}"
    );
}

#[test]
fn slice_region_pdf_composes_variant_root_and_physical_instance_opacity() {
    let mut pool = ShapesPool::new();
    let mut variant = base_shape(10, Kind::Frame, 500.0, 500.0, 40.0, 40.0);
    variant.opacity = 0.3;
    pool.upsert(variant);
    let mut child = base_shape(11, Kind::Rect, 0.0, 0.0, 40.0, 40.0);
    child.parent = 10;
    child.fills = vec![solid_fill(RED)];
    pool.upsert(child);

    let mut opaque_instance = base_shape(1, Kind::Instance, 0.0, 0.0, 40.0, 40.0);
    opaque_instance.instance_variant = Some(10);
    pool.upsert(opaque_instance);
    let mut half_instance = base_shape(3, Kind::Instance, 50.0, 0.0, 40.0, 40.0);
    half_instance.opacity = 0.5;
    half_instance.instance_variant = Some(10);
    pool.upsert(half_instance);
    pool.upsert(base_shape(2, Kind::Slice, 0.0, 0.0, 90.0, 40.0));

    let effects =
        ProjectedRasterizeEffects::new(&pool, pool.roots(), &EmptyTextLayoutProvider, 3.0);
    let (bytes, report) = emit_slice_region_pdf(
        &pool,
        &Modifiers::new(),
        2,
        &Matrix::default(),
        &NoImages,
        &effects,
        &mut HashMap::new(),
        &mut SkiaTypefaceEmbedder::new(),
    )
    .expect("emit variant-root opacity Slice PDF");
    assert!(report.has(DegradationCode::InstanceRasterized));

    let pdf = Pdf::new(Arc::new(bytes)).expect("parse variant-root opacity Slice PDF");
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
    .expect("variant-root opacity PDF png");

    let mut surface = surfaces::raster_n32_premul((270, 120)).expect("reference surface");
    paint_export_roots(
        surface.canvas(),
        &pool,
        &Modifiers::new(),
        &EmptyImageProvider,
        &EmptyInstanceProvider,
        &EmptyTextLayoutProvider,
        &render_core::render::programs::NoPrograms,
        pool.roots(),
        &Matrix::scale((3.0, 3.0)),
        3.0,
        Color::WHITE,
    );
    let reference_png = surface
        .image_snapshot()
        .encode(None, EncodedImageFormat::PNG, Some(100))
        .expect("reference png")
        .as_bytes()
        .to_vec();

    let (_, _, pdf_rgba) = decode(&pdf_png);
    let (_, _, reference_rgba) = decode(&reference_png);
    for (label, x, expected_green) in [("opaque", 60, 179), ("half", 210, 217)] {
        let center = ((60 * 270 + x) * 4) as usize;
        let pdf_green = pdf_rgba[center + 1];
        let reference_green = reference_rgba[center + 1];
        assert!(
            reference_green.abs_diff(expected_green) <= 4,
            "{label} raster occurrence must compose variant-root and physical opacity: green={reference_green}"
        );
        assert!(
            pdf_green.abs_diff(reference_green) <= 4,
            "{label} PDF occurrence must match raster opacity: PDF green={pdf_green}, reference green={reference_green}"
        );
    }
}

#[test]
fn slice_region_pdf_composes_active_variant_root_blend_against_document_backdrop() {
    let mut pool = ShapesPool::new();
    let mut backdrop = base_shape(90, Kind::Rect, 0.0, 0.0, 150.0, 40.0);
    backdrop.fills = vec![solid_fill(0x6699CCFF)];
    pool.upsert(backdrop);

    let mut screen_variant = base_shape(10, Kind::Frame, 500.0, 500.0, 40.0, 40.0);
    screen_variant.blend_mode = BlendMode::Screen;
    screen_variant.fills = vec![solid_fill(RED)];
    pool.upsert(screen_variant);
    let mut screen_instance = base_shape(1, Kind::Instance, 0.0, 0.0, 40.0, 40.0);
    screen_instance.instance_variant = Some(10);
    pool.upsert(screen_instance);

    let mut multiply_variant = base_shape(20, Kind::Frame, 600.0, 500.0, 40.0, 40.0);
    multiply_variant.blend_mode = BlendMode::Multiply;
    multiply_variant.fills = vec![solid_fill(GREEN)];
    pool.upsert(multiply_variant);
    let mut multiply_instance = base_shape(2, Kind::Instance, 50.0, 0.0, 40.0, 40.0);
    multiply_instance.instance_variant = Some(20);
    pool.upsert(multiply_instance);

    let mut nested_variant = base_shape(30, Kind::Frame, 700.0, 500.0, 40.0, 40.0);
    nested_variant.blend_mode = BlendMode::Screen;
    nested_variant.fills = vec![solid_fill(RED)];
    pool.upsert(nested_variant);
    let mut nested_instance = base_shape(3, Kind::Instance, 100.0, 0.0, 40.0, 40.0);
    nested_instance.opacity = 0.5;
    nested_instance.blend_mode = BlendMode::Multiply;
    nested_instance.instance_variant = Some(30);
    pool.upsert(nested_instance);

    pool.upsert(base_shape(99, Kind::Slice, 0.0, 0.0, 150.0, 40.0));

    let effects =
        ProjectedRasterizeEffects::new(&pool, pool.roots(), &EmptyTextLayoutProvider, 3.0);
    let (bytes, report) = emit_slice_region_pdf(
        &pool,
        &Modifiers::new(),
        99,
        &Matrix::default(),
        &NoImages,
        &effects,
        &mut HashMap::new(),
        &mut SkiaTypefaceEmbedder::new(),
    )
    .expect("emit active variant-root blend Slice PDF");
    assert!(report.has(DegradationCode::InstanceRasterized));

    let pdf = Pdf::new(Arc::new(bytes)).expect("parse active variant-root blend Slice PDF");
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
    .expect("active variant-root blend PDF png");

    let mut surface = surfaces::raster_n32_premul((450, 120)).expect("reference surface");
    paint_export_roots(
        surface.canvas(),
        &pool,
        &Modifiers::new(),
        &EmptyImageProvider,
        &EmptyInstanceProvider,
        &EmptyTextLayoutProvider,
        &render_core::render::programs::NoPrograms,
        pool.roots(),
        &Matrix::scale((3.0, 3.0)),
        3.0,
        Color::WHITE,
    );
    let reference_png = surface
        .image_snapshot()
        .encode(None, EncodedImageFormat::PNG, Some(100))
        .expect("reference png")
        .as_bytes()
        .to_vec();

    assert_parity(
        "slice_region_active_variant_root_blend",
        ssim(&pdf_png, &reference_png),
    );
    let (_, _, pdf_rgba) = decode(&pdf_png);
    let (_, _, reference_rgba) = decode(&reference_png);
    for (label, x) in [("screen", 60), ("multiply", 210), ("nested", 360)] {
        let center = ((60 * 450 + x) * 4) as usize;
        for channel in 0..4 {
            assert!(
                pdf_rgba[center + channel].abs_diff(reference_rgba[center + channel]) <= 4,
                "{label} variant-root blend channel {channel} must match raster: PDF={}, reference={}",
                pdf_rgba[center + channel],
                reference_rgba[center + channel]
            );
        }
    }
}

#[test]
fn instance_island_projection_keeps_revealed_and_swapped_overflow() {
    const VISIBLE_DEF: u32 = 70;
    const SWAP_DEF: u32 = 80;

    let mut pool = ShapesPool::new();
    let mut outer_variant = base_shape(10, Kind::Frame, 500.0, 500.0, 30.0, 70.0);
    outer_variant.effects = vec![layer_blur_effect()];
    pool.upsert(outer_variant);

    let mut revealed = base_shape(11, Kind::Rect, 55.0, 5.0, 45.0, 25.0);
    revealed.parent = 10;
    revealed.visible = false;
    revealed.component_prop_refs = Some([Some(VISIBLE_DEF), None, None]);
    revealed.fills = vec![solid_fill(RED)];
    pool.upsert(revealed);

    let mut nested = base_shape(12, Kind::Instance, 5.0, 35.0, 20.0, 20.0);
    nested.parent = 10;
    nested.instance_variant = Some(20);
    nested.component_prop_refs = Some([None, None, Some(SWAP_DEF)]);
    pool.upsert(nested);

    pool.upsert(base_shape(20, Kind::Frame, 600.0, 600.0, 20.0, 20.0));
    let mut swapped_variant = base_shape(30, Kind::Frame, 700.0, 700.0, 20.0, 20.0);
    swapped_variant.rotation = 11.0;
    pool.upsert(swapped_variant);
    let mut swapped_overflow = base_shape(31, Kind::Rect, 45.0, 0.0, 55.0, 25.0);
    swapped_overflow.parent = 30;
    swapped_overflow.fills = vec![solid_fill(BLUE)];
    pool.upsert(swapped_overflow);

    let mut instance = base_shape(1, Kind::Instance, 10.0, 10.0, 30.0, 70.0);
    instance.instance_variant = Some(10);
    instance.component_props = Some(vec![
        (VISIBLE_DEF, PropValue::Bool(true)),
        (SWAP_DEF, PropValue::Ref(30)),
    ]);
    pool.upsert(instance);
    pool.upsert(base_shape(2, Kind::Slice, 0.0, 0.0, 130.0, 90.0));

    let text = EmptyTextLayoutProvider;
    let projected = ProjectedRasterizeEffects::new(&pool, pool.roots(), &text, 3.0);
    let legacy = RasterizeEffects {
        pool: &pool,
        scale: 3.0,
    };
    let modifiers = Modifiers::new();

    let render_pdf = |effects: &dyn PdfEffectRasterizer| {
        let (bytes, _) = emit_slice_region_pdf(
            &pool,
            &modifiers,
            2,
            &Matrix::default(),
            &NoImages,
            effects,
            &mut HashMap::new(),
            &mut SkiaTypefaceEmbedder::new(),
        )
        .expect("emit override-aware instance PDF");
        let pdf = Pdf::new(Arc::new(bytes)).expect("parse override-aware PDF");
        render(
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
        .expect("override-aware PDF png")
    };

    let mut surface = surfaces::raster_n32_premul((390, 270)).expect("reference surface");
    paint_export_roots(
        surface.canvas(),
        &pool,
        &modifiers,
        &EmptyImageProvider,
        &EmptyInstanceProvider,
        &text,
        &render_core::render::programs::NoPrograms,
        pool.roots(),
        &Matrix::scale((3.0, 3.0)),
        3.0,
        Color::WHITE,
    );
    let reference = surface
        .image_snapshot()
        .encode(None, EncodedImageFormat::PNG, Some(100))
        .expect("reference png")
        .as_bytes()
        .to_vec();

    let legacy_ssim = ssim(&render_pdf(&legacy), &reference);
    eprintln!("[pdf-parity sensitivity] legacy instance override SSIM = {legacy_ssim:.4}");
    assert!(
        legacy_ssim < PARITY_SSIM,
        "sensitivity: base-scene bounds must crop override overflow (SSIM {legacy_ssim:.4})"
    );
    assert_parity(
        "instance_override_projection",
        ssim(&render_pdf(&projected), &reference),
    );
}

/// A uniform-green image node. Reference side holds a matching 2×2 green Skia
/// raster; the emit side resolves the same bytes into a PDF image XObject.
#[test]
fn image_node_pdf_matches_raster() {
    let scene = scene_image();
    let (pdf_png, pw, ph, report) = pdf_raster(&scene, 3.0, &GreenImage);
    assert!(report.degradations.is_empty(), "resolved image is lossless");
    let ref_png = skia_reference_raster(&scene, pw, ph, &GreenImageProvider::new());
    let s = ssim(&pdf_png, &ref_png);
    assert_parity("image_node", s);
}

#[test]
fn large_translucent_custom_image_matches_every_rendered_pixel() {
    let scene = scene_large_image();
    let (pdf_png, pw, ph, report) = pdf_raster(&scene, 1.0, &LargeTranslucentImage);
    assert!(report.degradations.is_empty(), "resolved image is lossless");
    let ref_png = skia_reference_raster(&scene, pw, ph, &LargeTranslucentImageProvider::new());
    assert_parity("large_translucent_image", ssim(&pdf_png, &ref_png));

    let (pdf_w, pdf_h, pdf_rgba) = decode(&pdf_png);
    let (ref_w, ref_h, ref_rgba) = decode(&ref_png);
    assert_eq!((pdf_w, pdf_h), (257, 129));
    assert_eq!((ref_w, ref_h), (pdf_w, pdf_h));

    let channel_delta = |x: u32, y: u32| {
        let offset = ((y * pdf_w + x) * 4) as usize;
        (0..4)
            .map(|channel| pdf_rgba[offset + channel].abs_diff(ref_rgba[offset + channel]))
            .max()
            .unwrap_or(0)
    };
    for y in 0..pdf_h {
        for x in 0..pdf_w {
            assert!(
                channel_delta(x, y) <= 2,
                "large custom image differs from the independent raster at ({x}, {y})"
            );
        }
    }
}

// ─── degraded-gradient parity (parity with the FLATTENED intent, honestly) ────

/// An angular gradient the emitter flattens to its first stop (red). The PDF must
/// render as that SOLID red — so it matches a solid-red REFERENCE scene, NOT the
/// original sweep — and the flatten must be RECORDED (never silent).
#[test]
fn angular_gradient_pdf_matches_the_flattened_solid_intent() {
    let angular = ScenePaint::Angular {
        stops: vec![
            GradientStop {
                position: 0.0,
                rgba: RED,
            },
            GradientStop {
                position: 1.0,
                rgba: BLUE,
            },
        ],
        center: (0.5, 0.5),
        angle: 0.0,
        transform: None,
    };
    let scene = scene_gradient_of(angular);
    let (pdf_png, pw, ph, report) = pdf_raster(&scene, 3.0, &NoImages);
    assert!(
        report.has(render_core::export::pdf::DegradationCode::AngularGradientFlattened),
        "angular flatten must be recorded"
    );
    // Reference = a SOLID first-stop-red rect (the degraded intent), not the sweep.
    let ref_png = skia_reference_raster(&scene_solid_of(RED), pw, ph, &EmptyImageProvider);
    let s = ssim(&pdf_png, &ref_png);
    assert_parity("angular_flattened", s);
}

#[test]
fn diamond_gradient_pdf_matches_the_flattened_solid_intent() {
    let diamond = ScenePaint::Diamond {
        stops: vec![
            GradientStop {
                position: 0.0,
                rgba: RED,
            },
            GradientStop {
                position: 1.0,
                rgba: BLUE,
            },
        ],
        center: (0.5, 0.5),
        radius: (0.5, 0.5),
        transform: None,
    };
    let scene = scene_gradient_of(diamond);
    let (pdf_png, pw, ph, report) = pdf_raster(&scene, 3.0, &NoImages);
    assert!(
        report.has(render_core::export::pdf::DegradationCode::DiamondGradientFlattened),
        "diamond flatten must be recorded"
    );
    let ref_png = skia_reference_raster(&scene_solid_of(RED), pw, ph, &EmptyImageProvider);
    let s = ssim(&pdf_png, &ref_png);
    assert_parity("diamond_flattened", s);
}

// ─── effect isolation (Task 5.5): a rasterized effect subtree matches the raster ─
//
// A node carrying a non-vector effect (drop/inner shadow, layer blur) is
// raster-isolated: the emitter embeds the effect subtree as an image at its place.
// The island is baked through the SAME `paint_export_subtree` the reference raster
// runs, so the emitted PDF's shadow/blur must SSIM-match render-core's own raster
// (the effect appears, correctly placed) — proving the isolation + placement, and
// that the effect is REPORTED (`effect-rasterized`), never dropped.

/// A page-sized frame (no fill) holding a child rect that carries `effect`, inset so
/// the effect's painted reach fits inside the page. Exporting the frame walks it as
/// vector, then raster-isolates the child.
fn scene_effect(effect: Effect) -> Scene {
    let mut pool = ShapesPool::new();
    let frame = base_shape(1, Kind::Frame, 0.0, 0.0, 200.0, 200.0);
    pool.upsert(frame);
    let mut rect = base_shape(2, Kind::Rect, 70.0, 70.0, 60.0, 60.0);
    rect.parent = 1;
    rect.fills = vec![solid_fill(RED)];
    rect.effects = vec![effect];
    pool.upsert(rect);
    Scene {
        pool,
        root: 1,
        page_w: 200.0,
        page_h: 200.0,
    }
}

fn drop_shadow_effect() -> Effect {
    Effect {
        program: None,
        kind: EffectKind::DropShadow,
        visible: true,
        blend_mode: BlendMode::Normal,
        rgba: 0x0000_00aa,
        offset: (6.0, 6.0),
        radius: 16.0,
        spread: 4.0,
    }
}

fn inner_shadow_effect() -> Effect {
    Effect {
        program: None,
        kind: EffectKind::InnerShadow,
        visible: true,
        blend_mode: BlendMode::Normal,
        rgba: 0x0000_00cc,
        offset: (4.0, 4.0),
        radius: 12.0,
        spread: 0.0,
    }
}

fn layer_blur_effect() -> Effect {
    Effect {
        program: None,
        kind: EffectKind::Blur,
        visible: true,
        blend_mode: BlendMode::Normal,
        rgba: 0,
        offset: (0.0, 0.0),
        radius: 6.0,
        spread: 0.0,
    }
}

/// The Task 5.5 effect rasterizer: bakes a node's subtree (fill + effect) into an
/// island through `paint_export_subtree` (the same effects math the reference runs),
/// using the production island geometry. The independent oracle still paints the
/// complete scene directly and does not consume island bounds.
struct RasterizeEffects<'a> {
    pool: &'a ShapesPool,
    scale: f32,
}

struct RasterizeEffectsWithText<'a> {
    pool: &'a ShapesPool,
    bounds_text: &'a dyn render_core::render::text::TextLayoutProvider,
    paint_text: &'a dyn render_core::render::text::TextLayoutProvider,
    scale: f32,
}

impl PdfEffectRasterizer for RasterizeEffectsWithText<'_> {
    fn rasterize(&self, id: u32) -> Option<RasterIsland> {
        let modifiers = Modifiers::new();
        let geo = effect_subtree_island_geometry(
            self.pool,
            &modifiers,
            id,
            self.bounds_text,
            self.scale,
        )?;
        let mut surface = surfaces::raster_n32_premul((geo.dev_w, geo.dev_h))?;
        paint_export_subtree(
            surface.canvas(),
            self.pool,
            &modifiers,
            &EmptyImageProvider,
            &EmptyInstanceProvider,
            self.paint_text,
            &render_core::render::programs::NoPrograms,
            id,
            &geo.base,
            self.scale,
            Color::TRANSPARENT,
        );
        let image = surface.image_snapshot();
        let (w, h) = (image.width(), image.height());
        let info = ImageInfo::new((w, h), ColorType::RGBA8888, AlphaType::Unpremul, None);
        let mut rgba = vec![0; (w * h * 4) as usize];
        image
            .read_pixels(
                &info,
                &mut rgba,
                (w * 4) as usize,
                (0, 0),
                skia_safe::image::CachingHint::Allow,
            )
            .then_some(RasterIsland {
                rgba: rgba.into(),
                px_w: w as u32,
                px_h: h as u32,
                local_rect: geo.local_rect,
                inner_blend: None,
                limitations: Default::default(),
            })
    }
}

/// Regression seam for production's export-owned projection: bounds and paint
/// consume the same override-applied shapes and virtual instance edges.
struct ProjectedRasterizeEffects<'a> {
    projection: EffectSubtreeProjection<'a>,
    bounds: EffectSubtreeBoundsPlan,
    modifiers: Modifiers,
    scale: f32,
}

struct NeutralizedProjectedBlend<'a> {
    inner: &'a EffectSubtreeProjection<'a>,
    id: u32,
    shape: Shape,
}

impl ShapeSource for NeutralizedProjectedBlend<'_> {
    fn get(&self, id: u32) -> Option<&Shape> {
        if id == self.id {
            Some(&self.shape)
        } else {
            self.inner.get(id)
        }
    }

    fn children_of(&self, parent: u32) -> &[u32] {
        self.inner.children_of(parent)
    }

    fn text_version(&self, id: u32) -> u64 {
        self.inner.text_version(id)
    }

    fn scene_revision(&self) -> u64 {
        self.inner.scene_revision()
    }
}

impl<'a> ProjectedRasterizeEffects<'a> {
    fn new(
        pool: &'a ShapesPool,
        roots: &[u32],
        text: &'a dyn render_core::render::text::TextLayoutProvider,
        scale: f32,
    ) -> Self {
        let modifiers = Modifiers::new();
        let projection = EffectSubtreeProjection::build(pool, &modifiers, roots, text)
            .expect("build override-applied PDF projection");
        let bounds = EffectSubtreeBoundsPlan::build(
            &projection,
            &modifiers,
            projection.roots(),
            &projection,
        )
        .expect("build projected subtree bounds once");
        Self {
            projection,
            bounds,
            modifiers,
            scale,
        }
    }
}

impl PdfEffectRasterizer for ProjectedRasterizeEffects<'_> {
    fn rasterize(&self, id: u32) -> Option<RasterIsland> {
        let projected_id = self.projection.projected_id(id)?;
        let geo =
            self.bounds
                .geometry(&self.projection, &self.modifiers, projected_id, self.scale)?;
        let mut surface = surfaces::raster_n32_premul((geo.dev_w, geo.dev_h))?;
        let inner_blend = self
            .projection
            .get(projected_id)
            .filter(|shape| matches!(shape.kind, Kind::Instance))
            .and_then(|shape| shape.instance_variant)
            .and_then(|variant_id| {
                let variant = self.projection.get(variant_id)?;
                (!matches!(
                    variant.blend_mode,
                    BlendMode::PassThrough | BlendMode::Normal
                ))
                .then_some((
                    variant_id,
                    variant.blend_mode,
                    self.projection.source_id(variant_id)?,
                ))
            });
        let neutralized = inner_blend.and_then(|(variant_id, _, _)| {
            let mut shape = self.projection.get(variant_id)?.clone();
            shape.blend_mode = BlendMode::Normal;
            Some(NeutralizedProjectedBlend {
                inner: &self.projection,
                id: variant_id,
                shape,
            })
        });
        let paint_source: &dyn ShapeSource = neutralized
            .as_ref()
            .map(|source| source as &dyn ShapeSource)
            .unwrap_or(&self.projection);
        paint_export_subtree(
            surface.canvas(),
            paint_source,
            &self.modifiers,
            &EmptyImageProvider,
            &EmptyInstanceProvider,
            &self.projection,
            &render_core::render::programs::NoPrograms,
            projected_id,
            &geo.base,
            self.scale,
            Color::TRANSPARENT,
        );
        let image = surface.image_snapshot();
        let (w, h) = (image.width(), image.height());
        let info = ImageInfo::new((w, h), ColorType::RGBA8888, AlphaType::Unpremul, None);
        let mut rgba = vec![0; (w * h * 4) as usize];
        image
            .read_pixels(
                &info,
                &mut rgba,
                (w * 4) as usize,
                (0, 0),
                skia_safe::image::CachingHint::Allow,
            )
            .then_some(RasterIsland {
                rgba: rgba.into(),
                px_w: w as u32,
                px_h: h as u32,
                local_rect: geo.local_rect,
                inner_blend: inner_blend.map(|(_, mode, node)| (mode, node)),
                limitations: Default::default(),
            })
    }
}

impl PdfEffectRasterizer for RasterizeEffects<'_> {
    fn rasterize(&self, id: u32) -> Option<RasterIsland> {
        let modifiers = Modifiers::new();
        let text = EmptyTextLayoutProvider;
        let geo = effect_subtree_island_geometry(self.pool, &modifiers, id, &text, self.scale)?;
        let mut surface = surfaces::raster_n32_premul((geo.dev_w, geo.dev_h))?;
        paint_export_subtree(
            surface.canvas(),
            self.pool,
            &modifiers,
            &EmptyImageProvider,
            &EmptyInstanceProvider,
            &EmptyTextLayoutProvider,
            &render_core::render::programs::NoPrograms,
            id,
            &geo.base,
            self.scale,
            Color::TRANSPARENT,
        );
        let image = surface.image_snapshot();
        let (w, h) = (image.width(), image.height());
        let info = ImageInfo::new((w, h), ColorType::RGBA8888, AlphaType::Unpremul, None);
        let mut buf = vec![0u8; (w * h * 4) as usize];
        image
            .read_pixels(
                &info,
                &mut buf,
                (w * 4) as usize,
                (0, 0),
                skia_safe::image::CachingHint::Allow,
            )
            .then_some(())?;
        Some(RasterIsland {
            rgba: buf.into(),
            px_w: w as u32,
            px_h: h as u32,
            local_rect: geo.local_rect,
            inner_blend: None,
            limitations: Default::default(),
        })
    }
}

/// Emit an effect scene (islands baked at `scale`, displayed 1:1 by hayro) and SSIM
/// it against render-core's own native raster of the same scene.
fn effect_parity(scene: &Scene, scale: f32) -> (f64, ExportReport) {
    let raster = RasterizeEffects {
        pool: &scene.pool,
        scale,
    };
    let (pdf_png, pw, ph, report) = pdf_raster_fx(scene, scale, &NoImages, &raster);
    let ref_png = skia_reference_raster(scene, pw, ph, &EmptyImageProvider);
    (ssim(&pdf_png, &ref_png), report)
}

#[test]
fn drop_shadow_effect_pdf_rasterizes_and_matches_raster() {
    let scene = scene_effect(drop_shadow_effect());
    let geometry = effect_subtree_island_geometry(
        &scene.pool,
        &Modifiers::new(),
        2,
        &EmptyTextLayoutProvider,
        3.0,
    )
    .expect("drop-shadow island geometry");
    assert!(
        geometry.dev_w > 128 && geometry.dev_h > 128,
        "fixture must exercise large custom-image color and alpha channels"
    );

    let (s, report) = effect_parity(&scene, 3.0);
    assert!(
        report.has(DegradationCode::EffectRasterized),
        "the drop-shadow subtree must be raster-isolated + recorded"
    );
    assert_parity("drop_shadow_effect", s);
}

#[test]
fn inner_shadow_effect_pdf_rasterizes_and_matches_raster() {
    let (s, report) = effect_parity(&scene_effect(inner_shadow_effect()), 3.0);
    assert!(
        report.has(DegradationCode::EffectRasterized),
        "inner shadow is raster-isolated"
    );
    assert_parity("inner_shadow_effect", s);
}

#[test]
fn layer_blur_effect_pdf_rasterizes_and_matches_raster() {
    let (s, report) = effect_parity(&scene_effect(layer_blur_effect()), 3.0);
    assert!(
        report.has(DegradationCode::EffectRasterized),
        "layer blur is raster-isolated"
    );
    assert_parity("layer_blur_effect", s);
}

/// A `backgroundBlur` node is honestly OMITTED (`backdrop-unsupported`), never faked:
/// the emit records the degradation and does not vector-emit the frost body.
#[test]
fn background_blur_node_reports_backdrop_unsupported() {
    let effect = Effect {
        program: None,
        kind: EffectKind::BackgroundBlur,
        visible: true,
        blend_mode: BlendMode::Normal,
        rgba: 0,
        offset: (0.0, 0.0),
        radius: 12.0,
        spread: 0.0,
    };
    let scene = scene_effect(effect);
    let (_pdf_png, _pw, _ph, report) = pdf_raster(&scene, 3.0, &NoImages);
    assert!(
        report.has(DegradationCode::BackdropUnsupported),
        "backgroundBlur must be reported backdrop-unsupported (omitted), never silently dropped"
    );
    assert!(
        !report.has(DegradationCode::EffectRasterized),
        "a backdrop is omitted, not rasterized"
    );
}

// ─── NEGATIVE CONTROLS — prove the oracle can fail ────────────────────────────

/// A POSITION bug: the PDF fills the LEFT half of the page; the reference fills the
/// RIGHT half. The two rects share no pixels, so SSIM must fall FAR below the parity
/// floor — if it didn't, the oracle would rubber-stamp a wrong-transform emit.
#[test]
fn oracle_has_teeth_against_a_position_error() {
    let mut a = ShapesPool::new();
    let mut ra = base_shape(1, Kind::Rect, 0.0, 0.0, 50.0, 100.0); // left half
    ra.fills = vec![solid_fill(RED)];
    a.upsert(ra);
    let scene_a = Scene {
        pool: a,
        root: 1,
        page_w: 100.0,
        page_h: 100.0,
    };

    let mut b = ShapesPool::new();
    let mut rb = base_shape(1, Kind::Rect, 50.0, 0.0, 50.0, 100.0); // right half
    rb.fills = vec![solid_fill(RED)];
    b.upsert(rb);
    let scene_b = Scene {
        pool: b,
        root: 1,
        page_w: 100.0,
        page_h: 100.0,
    };

    let (pdf_png, pw, ph, _) = pdf_raster(&scene_a, 3.0, &NoImages);
    let wrong_ref = skia_reference_raster(&scene_b, pw, ph, &EmptyImageProvider);
    let s = ssim(&pdf_png, &wrong_ref);
    eprintln!("[pdf-parity] NEGATIVE position: SSIM = {s:.4}");
    assert!(
        s < 0.80,
        "a half-page position error must tank SSIM ({s:.4}) far below the parity floor \
         {PARITY_SSIM:.2} — else the oracle has no teeth"
    );
}

/// A COLOR bug: identical geometry, red PDF vs blue reference. SSIM must fall well
/// below the parity floor.
#[test]
fn oracle_has_teeth_against_a_color_error() {
    let (pdf_png, pw, ph, _) = pdf_raster(&scene_solid_of(RED), 3.0, &NoImages);
    let wrong_ref = skia_reference_raster(&scene_solid_of(BLUE), pw, ph, &EmptyImageProvider);
    let s = ssim(&pdf_png, &wrong_ref);
    eprintln!("[pdf-parity] NEGATIVE color: SSIM = {s:.4}");
    assert!(
        s < PARITY_SSIM,
        "a full-field color error must drop SSIM ({s:.4}) below the parity floor \
         {PARITY_SSIM:.2} — else the oracle can't see color"
    );
}

// ─── image providers (reference side: a 2×2 green Skia raster) ────────────────

/// PDF-side resolver: a uniform-green 2×2 RGBA asset.
struct GreenImage;
impl PdfImageResolver for GreenImage {
    fn resolve(&self, _asset_id: u32) -> PdfImageResolution {
        PdfImageResolution::Rgba {
            pixels: [0, 204, 0, 255].repeat(4).into(),
            width: 2,
            height: 2,
        }
    }
}

const LARGE_IMAGE_RGBA: [u8; 4] = [20, 120, 220, 128];

struct LargeTranslucentImage;
impl PdfImageResolver for LargeTranslucentImage {
    fn resolve(&self, _asset_id: u32) -> PdfImageResolution {
        PdfImageResolution::Rgba {
            pixels: LARGE_IMAGE_RGBA.repeat(257 * 129).into(),
            width: 257,
            height: 129,
        }
    }
}

struct LargeTranslucentImageProvider {
    image: Image,
}

impl LargeTranslucentImageProvider {
    fn new() -> Self {
        let rgba = LARGE_IMAGE_RGBA.repeat(257 * 129);
        let info = ImageInfo::new((257, 129), ColorType::RGBA8888, AlphaType::Unpremul, None);
        let image = skia_safe::images::raster_from_data(&info, Data::new_copy(&rgba), 257 * 4)
            .expect("wrap large translucent RGBA into a raster image");
        Self { image }
    }
}

impl ImageProvider for LargeTranslucentImageProvider {
    fn image(&self, _asset_id: u32) -> Option<(&Image, bool, (u32, u32))> {
        Some((&self.image, false, (257, 129)))
    }
}

/// Reference-side provider: the same green wrapped as a raster Skia `Image`
/// (mirrors the crate's `raster_from_rgba` recipe — unpremultiplied RGBA8888).
struct GreenImageProvider {
    image: Image,
}
impl GreenImageProvider {
    fn new() -> Self {
        let rgba = [0u8, 204, 0, 255].repeat(4);
        let info = ImageInfo::new((2, 2), ColorType::RGBA8888, AlphaType::Unpremul, None);
        let image = skia_safe::images::raster_from_data(&info, Data::new_copy(&rgba), 2 * 4)
            .expect("wrap green rgba into a raster image");
        Self { image }
    }
}
impl ImageProvider for GreenImageProvider {
    fn image(&self, _asset_id: u32) -> Option<(&Image, bool, (u32, u32))> {
        Some((&self.image, false, (2, 2)))
    }
}

/// Guards the emitter's hard-error contract still holds under the parity harness's
/// call shape (a hidden root is a typed error, not a blank page).
#[test]
fn hidden_root_is_still_a_typed_error() {
    let mut pool = ShapesPool::new();
    let mut rect = base_shape(1, Kind::Rect, 0.0, 0.0, 40.0, 30.0);
    rect.visible = false;
    rect.fills = vec![solid_fill(RED)];
    pool.upsert(rect);
    let m = Modifiers::new();
    let got = emit_pdf(
        &pool,
        &m,
        1,
        40.0,
        30.0,
        &Matrix::translate((0.0, 0.0)),
        &NoImages,
        &NoEffects,
        &mut HashMap::new(),
        &mut SkiaTypefaceEmbedder::new(),
    );
    assert_eq!(got, Err(PdfExportError::HiddenRoot));
}

// ─── TEXT parity (Task 5.4): the SUBSET-EMBEDDED text renders correctly ───────
//
// The emitter now draws text as embedded-font glyphs (not filled outlines). This
// test proves the visual result still matches render-core's OWN Skia raster of the
// same text: hayro reads the font PROGRAM out of the emitted PDF, rasterizes the
// glyphs, and we SSIM-compare against the bundled-Inter Skia raster. A structural
// bug (wrong glyph, wrong position, un-embedded font) collapses the SSIM.

/// A `TextLayoutProvider` over a fixed node→layout map, for the reference raster.
struct MapTextLayout(HashMap<u32, render_core::render::text::CachedText>);
impl render_core::render::text::TextLayoutProvider for MapTextLayout {
    fn layout(&self, node_id: u32) -> Option<&render_core::render::text::CachedText> {
        self.0.get(&node_id)
    }
}

struct OverrideMapTextLayout {
    base: HashMap<u32, render_core::render::text::CachedText>,
    overrides: HashMap<
        (u32, render_core::render::text::OccurrenceTextLayoutKey),
        render_core::render::text::CachedText,
    >,
}

/// Negative-control lens: retain base text but deliberately erase the effective
/// occurrence layout. Bounds built through this lens model the pre-fix behavior
/// without weakening the independent paint oracle.
struct WithoutOccurrenceTextLayout<'a>(&'a OverrideMapTextLayout);

impl render_core::render::text::TextLayoutProvider for WithoutOccurrenceTextLayout<'_> {
    fn layout(&self, node_id: u32) -> Option<&render_core::render::text::CachedText> {
        self.0.base.get(&node_id)
    }
}

impl render_core::render::text::TextLayoutProvider for OverrideMapTextLayout {
    fn layout(&self, node_id: u32) -> Option<&render_core::render::text::CachedText> {
        self.base.get(&node_id)
    }

    fn layout_override(
        &self,
        node_id: u32,
        text_hash: render_core::render::text::OccurrenceTextLayoutKey,
    ) -> Option<&render_core::render::text::CachedText> {
        self.overrides.get(&(node_id, text_hash))
    }
}

/// A single-span Latin text node + a freshly laid-out `CachedText` (bundled Inter).
fn text_scene_and_layout(
    s: &str,
    w: f32,
    h: f32,
    auto_resize: AutoResize,
    letter_spacing: f32,
) -> (Scene, HashMap<u32, render_core::render::text::CachedText>) {
    use render_core::text::doc::{TextData, TextParagraph, TextSpan};
    let span = TextSpan {
        font_id: 0,
        font_alias: "inter-400-normal".to_string(),
        pm_start: 0,
        text: s.to_string(),
        font_size: 40.0,
        font_weight: 400,
        fills: vec![render_core::scene::paint_data::Fill {
            visible: true,
            opacity: 1.0,
            blend_mode: render_core::scene::paint_data::BlendMode::Normal,
            paint: render_core::scene::paint_data::Paint::Solid { rgba: 0x0000_00ff },
        }],
        letter_spacing,
        letter_spacing_unit: LetterSpacingUnit::Px,
        line_height: 0.0,
        line_height_unit: Default::default(),
        italic: false,
        text_case: Default::default(),
        decoration: Default::default(),
        decoration_style: 0,
        decoration_color: 0,
        decoration_thickness: 0.0,
        decoration_offset: 0.0,
    };
    let text = TextData {
        auto_resize,
        paragraphs: vec![TextParagraph {
            align: Default::default(),
            list_style: Default::default(),
            paragraph_spacing: 0.0,
            paragraph_indent: 0.0,
            list_level: 0,
            wrap_strategy: Default::default(),
            spans: vec![span],
        }],
        ..Default::default()
    };
    let mut shape = base_shape(1, Kind::Text, 0.0, 0.0, w, h);
    shape.text = Some(text.clone());
    let constraint = render_core::render::text::layout_width(auto_resize, w);
    let cached = render_core::render::text::layout_text(
        &FontStore::with_bundled(),
        &text,
        constraint,
        h,
        1,
        None,
    );
    let mut layout = HashMap::new();
    layout.insert(1, cached);
    let mut pool = ShapesPool::new();
    pool.upsert(shape);
    (
        Scene {
            pool,
            root: 1,
            page_w: w,
            page_h: h,
        },
        layout,
    )
}

#[test]
fn effect_island_geometry_covers_fixed_height_text_overflow() {
    let (mut scene, layout) = text_scene_and_layout(
        "A long line that wraps below its authored fixed height",
        120.0,
        10.0,
        AutoResize::Fixed,
        0.0,
    );
    let mut text = scene.pool.get(1).expect("text shape").clone();
    text.effects = vec![layer_blur_effect()];
    scene.pool.upsert(text);
    let provider = MapTextLayout(layout);
    let total_height = provider.0.get(&1).expect("text layout").total_height;

    let geometry =
        effect_subtree_island_geometry(&scene.pool, &Modifiers::new(), 1, &provider, 2.0)
            .expect("text effect island geometry");
    let (_, y, _, height) = geometry.local_rect;
    assert!(
        y + height > total_height,
        "the blurred island must extend beyond the complete glyph layout"
    );
}

#[test]
fn instance_island_projection_uses_override_text_extent() {
    use render_core::delta::generated_layout_v2::SECTION_BIT_TEXT;
    use render_core::scene::paint_data::AutoResize;
    use render_core::text::doc::{TextData, TextParagraph, TextSpan};

    fn data(content: &str) -> TextData {
        TextData {
            auto_resize: AutoResize::Fixed,
            paragraphs: vec![TextParagraph {
                align: Default::default(),
                list_style: Default::default(),
                paragraph_spacing: 0.0,
                paragraph_indent: 0.0,
                list_level: 0,
                wrap_strategy: Default::default(),
                spans: vec![TextSpan {
                    font_id: 0,
                    font_alias: "inter-400-normal".to_string(),
                    pm_start: 0,
                    text: content.to_string(),
                    font_size: 18.0,
                    font_weight: 400,
                    fills: vec![render_core::scene::paint_data::Fill {
                        visible: true,
                        opacity: 1.0,
                        blend_mode: render_core::scene::paint_data::BlendMode::Normal,
                        paint: render_core::scene::paint_data::Paint::Solid { rgba: 0x000000ff },
                    }],
                    letter_spacing: 0.0,
                    letter_spacing_unit: Default::default(),
                    line_height: 0.0,
                    line_height_unit: Default::default(),
                    italic: false,
                    text_case: Default::default(),
                    decoration: Default::default(),
                    decoration_style: 0,
                    decoration_color: 0,
                    decoration_thickness: 0.0,
                    decoration_offset: 0.0,
                }],
            }],
            ..Default::default()
        }
    }

    let base_data = data("A");
    let override_data = data("Override text wraps into several visible lines below the base box");
    let fonts = FontStore::with_bundled();
    let base_layout =
        render_core::render::text::layout_text(&fonts, &base_data, 80.0, 10.0, 1, None);
    let override_layout =
        render_core::render::text::layout_text(&fonts, &override_data, 80.0, 10.0, 1, None);
    assert!(override_layout.total_height > base_layout.total_height + 30.0);
    let mut pool = ShapesPool::new();
    let mut variant = base_shape(10, Kind::Frame, 500.0, 500.0, 80.0, 10.0);
    variant.effects = vec![layer_blur_effect()];
    pool.upsert(variant);
    let mut text_shape = base_shape(11, Kind::Text, 0.0, 0.0, 80.0, 10.0);
    text_shape.parent = 10;
    text_shape.text = Some(base_data);
    pool.upsert(text_shape);
    let mut instance = base_shape(1, Kind::Instance, 10.0, 10.0, 80.0, 10.0);
    instance.instance_variant = Some(10);
    instance.instance_overrides = Some(InstanceOverrides {
        hash: 123,
        records: vec![InstanceNodeOverride {
            source_id: 11,
            section_mask: SECTION_BIT_TEXT,
            text: Some(override_data),
            ..InstanceNodeOverride::default()
        }],
    });
    pool.upsert(instance);
    pool.upsert(base_shape(2, Kind::Slice, 0.0, 0.0, 110.0, 120.0));

    let override_occurrence_key = render_core::render::text::OccurrenceTextLayoutKey::new(
        pool.version_of(11).max(pool.version_of(1)),
        render_core::render::text::OccurrenceTextSource::Normalized {
            owner: 1,
            record: 0,
        },
        80.0,
        10.0,
        None,
    );
    let provider = OverrideMapTextLayout {
        base: HashMap::from([(11, base_layout)]),
        overrides: HashMap::from([((11, override_occurrence_key), override_layout)]),
    };

    let projected = ProjectedRasterizeEffects::new(&pool, pool.roots(), &provider, 3.0);
    let without_occurrence_text = WithoutOccurrenceTextLayout(&provider);
    let legacy = RasterizeEffectsWithText {
        pool: &pool,
        bounds_text: &without_occurrence_text,
        paint_text: &provider,
        scale: 3.0,
    };
    let modifiers = Modifiers::new();
    let render_pdf = |effects: &dyn PdfEffectRasterizer| {
        let (bytes, _) = emit_slice_region_pdf(
            &pool,
            &modifiers,
            2,
            &Matrix::default(),
            &NoImages,
            effects,
            &mut HashMap::new(),
            &mut SkiaTypefaceEmbedder::new(),
        )
        .expect("emit override-text PDF");
        let pdf = Pdf::new(Arc::new(bytes)).expect("parse override-text PDF");
        render(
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
        .expect("override-text PDF png")
    };

    let mut surface = surfaces::raster_n32_premul((330, 360)).expect("reference surface");
    paint_export_roots(
        surface.canvas(),
        &pool,
        &modifiers,
        &EmptyImageProvider,
        &EmptyInstanceProvider,
        &provider,
        &render_core::render::programs::NoPrograms,
        pool.roots(),
        &Matrix::scale((3.0, 3.0)),
        3.0,
        Color::WHITE,
    );
    let reference = surface
        .image_snapshot()
        .encode(None, EncodedImageFormat::PNG, Some(100))
        .expect("reference png")
        .as_bytes()
        .to_vec();
    let legacy_ssim = ssim(&render_pdf(&legacy), &reference);
    eprintln!("[pdf-parity sensitivity] legacy override text SSIM = {legacy_ssim:.4}");
    assert!(
        legacy_ssim < PARITY_SSIM,
        "sensitivity: base text extent must crop override glyphs (SSIM {legacy_ssim:.4})"
    );
    assert_parity(
        "instance_override_text_projection",
        ssim(&render_pdf(&projected), &reference),
    );
}

#[test]
fn effect_island_geometry_applies_an_instances_resolved_reach_once() {
    let mut pool = ShapesPool::new();
    let mut variant = base_shape(10, Kind::Frame, 500.0, 500.0, 40.0, 40.0);
    variant.effects = vec![layer_blur_effect()];
    pool.upsert(variant);
    let mut instance = base_shape(1, Kind::Instance, 0.0, 0.0, 40.0, 40.0);
    instance.instance_variant = Some(10);
    pool.upsert(instance);
    let text = EmptyTextLayoutProvider;

    let geometry = effect_subtree_island_geometry(&pool, &Modifiers::new(), 1, &text, 2.0)
        .expect("instance effect island geometry");
    let reach = render_core::render::instances::resolved_painted_outset_per_side(
        &pool,
        pool.get(1).expect("instance"),
    );
    assert_eq!(
        geometry.local_rect.2,
        40.0 + reach[0] + reach[2],
        "resolved variant reach is not added a second time"
    );
}

/// hayro raster of the embedded-font text PDF at `scale`× → PNG (+ dims).
fn text_pdf_raster(
    scene: &Scene,
    layout: &mut HashMap<u32, render_core::render::text::CachedText>,
    scale: f32,
) -> (Vec<u8>, u32, u32) {
    let modifiers = Modifiers::new();
    let (bytes, _report) = emit_pdf(
        &scene.pool,
        &modifiers,
        scene.root,
        scene.page_w,
        scene.page_h,
        &Matrix::translate((0.0, 0.0)),
        &NoImages,
        &NoEffects,
        layout,
        &mut SkiaTypefaceEmbedder::new(),
    )
    .expect("emit_pdf");
    let pdf = Pdf::new(Arc::new(bytes)).expect("hayro parses the embedded-font PDF");
    let pages = pdf.pages();
    assert_eq!(pages.len(), 1);
    let cache = RenderCache::new();
    let isettings = InterpreterSettings::default();
    let rsettings = RenderSettings {
        x_scale: scale,
        y_scale: scale,
        width: None,
        height: None,
        bg_color: AlphaColor::<Srgb>::new([1.0, 1.0, 1.0, 1.0]),
    };
    let pixmap = render(&pages[0], &cache, &isettings, &rsettings);
    let (pw, ph) = (pixmap.width() as u32, pixmap.height() as u32);
    (pixmap.into_png().expect("hayro pixmap → png"), pw, ph)
}

/// render-core's OWN Skia raster of the text (bundled Inter + the layout provider),
/// at `(dw, dh)` device px (matched to hayro's grid).
fn text_reference_raster(
    scene: &Scene,
    layout: HashMap<u32, render_core::render::text::CachedText>,
    dw: u32,
    dh: u32,
) -> Vec<u8> {
    let modifiers = Modifiers::new();
    let mut surface = surfaces::raster_n32_premul((dw as i32, dh as i32)).expect("raster surface");
    let sx = dw as f32 / scene.page_w;
    let sy = dh as f32 / scene.page_h;
    let base = Matrix::scale((sx, sy));
    let provider = MapTextLayout(layout);
    paint_export_subtree(
        surface.canvas(),
        &scene.pool,
        &modifiers,
        &EmptyImageProvider,
        &EmptyInstanceProvider,
        &provider,
        &render_core::render::programs::NoPrograms,
        scene.root,
        &base,
        sx,
        Color::WHITE,
    );
    let image = surface.image_snapshot();
    image
        .encode(None, EncodedImageFormat::PNG, Some(100))
        .expect("encode reference png")
        .as_bytes()
        .to_vec()
}

/// The fraction of pixels that are non-white (ink) — a sanity gate that text was
/// actually drawn (an un-embedded / dropped font would leave a blank page).
fn ink_fraction(png: &[u8]) -> f64 {
    let (w, h, rgba) = decode(png);
    let mut dark = 0usize;
    for px in rgba.chunks_exact(4) {
        if px[0] < 200 || px[1] < 200 || px[2] < 200 {
            dark += 1;
        }
    }
    dark as f64 / (w * h) as f64
}

#[test]
fn embedded_text_pdf_matches_raster() {
    let (scene, mut layout_emit) =
        text_scene_and_layout("Hello World", 300.0, 60.0, AutoResize::AutoBoth, 0.0);
    // A second identical layout for the reference (emit consumes its map via visit).
    let (_scene2, layout_ref) =
        text_scene_and_layout("Hello World", 300.0, 60.0, AutoResize::AutoBoth, 0.0);

    let (pdf_png, pw, ph) = text_pdf_raster(&scene, &mut layout_emit, 3.0);
    let ref_png = text_reference_raster(&scene, layout_ref, pw, ph);

    // Both rasters must actually contain text ink (not a blank page).
    let pdf_ink = ink_fraction(&pdf_png);
    let ref_ink = ink_fraction(&ref_png);
    eprintln!("[pdf-text-parity] pdf_ink={pdf_ink:.4} ref_ink={ref_ink:.4}");
    assert!(
        pdf_ink > 0.01,
        "the embedded-font PDF must render visible text"
    );
    assert!(
        ref_ink > 0.01,
        "the reference raster must render visible text"
    );

    // The embedded glyphs render to the SAME shapes/positions as render-core's own
    // text raster. Two independent text rasterizers (Skia hinting/AA vs vello_cpu)
    // diverge more on thin glyph edges than on solid fills, so the text floor is a
    // notch below the geometry floor — still far above the negative-control regime.
    let s = ssim(&pdf_png, &ref_png);
    eprintln!("[pdf-text-parity] SSIM = {s:.4}");
    const TEXT_PARITY_SSIM: f64 = 0.80;
    assert!(
        s >= TEXT_PARITY_SSIM,
        "embedded text↔raster SSIM {s:.4} below text floor {TEXT_PARITY_SSIM:.2} — the \
         embedded font renders to different pixels than render-core's own text raster"
    );
}

#[test]
fn embedded_text_pdf_uses_the_corrected_auto_width_origin() {
    let leftmost_ink = |letter_spacing: f32| -> u32 {
        let (scene, mut layout) = text_scene_and_layout(
            "\u{00e9}",
            180.0,
            80.0,
            AutoResize::AutoBoth,
            letter_spacing,
        );
        let (png, _, _) = text_pdf_raster(&scene, &mut layout, 2.0);
        let (w, _h, rgba) = decode(&png);
        rgba.chunks_exact(4)
            .enumerate()
            .filter_map(|(index, pixel)| {
                (pixel[0] < 250 || pixel[1] < 250 || pixel[2] < 250).then_some(index as u32 % w)
            })
            .min()
            .expect("embedded glyph paints ink")
    };

    let natural = leftmost_ink(0.0);
    assert_eq!(leftmost_ink(20.0), natural);
    assert_eq!(leftmost_ink(-10.0), natural);
}

#[test]
fn embedded_text_pdf_preserves_fractional_authored_line_advance() {
    use render_core::scene::paint_data::LineHeightUnit;
    let (mut scene, mut layout) = text_scene_and_layout(
        "Test\nTest\nTest\nTest\nTest\nTest",
        120.0,
        160.0,
        AutoResize::Fixed,
        0.0,
    );
    let mut shape = scene.pool.get(1).unwrap().clone();
    let text = shape.text.as_mut().unwrap();
    let span = &mut text.paragraphs[0].spans[0];
    span.font_size = 17.0;
    span.line_height = 23.25;
    span.line_height_unit = LineHeightUnit::Px;
    let cached = render_core::render::text::layout_text(
        &FontStore::with_bundled(),
        text,
        120.0,
        160.0,
        2,
        None,
    );
    assert_eq!(cached.total_height, 139.5);
    layout.insert(1, cached);
    scene.pool.upsert(shape);
    let (png, _, _) = text_pdf_raster(&scene, &mut layout, 4.0);
    let (width, height, pixels) = decode(&png);
    let mut line_starts = Vec::new();
    let mut preceding_ink = false;
    for y in 0..height {
        let row = &pixels[y as usize * width as usize * 4..(y as usize + 1) * width as usize * 4];
        let has_ink = row.chunks_exact(4).any(|pixel| pixel[0] < 128);
        if has_ink && !preceding_ink {
            line_starts.push(y);
        }
        preceding_ink = has_ink;
    }
    assert_eq!(line_starts.len(), 6, "six embedded visual lines must paint");
    for pair in line_starts.windows(2) {
        assert_eq!(pair[1] - pair[0], 93, "23.25 authored pixels at DPR 4");
    }
}
