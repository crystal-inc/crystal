//! Effect-isolation tests (Task 5.5): drop/inner/layer effects raster-isolate (one
//! image XObject, no double-paint), a backdrop is omitted honestly, plain nodes are
//! unchanged, and the isolation region is the minimal box+outset.

use std::collections::HashMap;

use skia_safe::Matrix;

use crate::export::pdf::{
    effect_disposition, effect_island_geometry, emit_pdf, DegradationCode, DegradationStatus,
    EffectDisposition, EffectSubtreeLimitations, ExportReport, NoEffects, NoImages,
    PdfEffectRasterizer, PdfExportError, RasterIsland, SkiaTypefaceEmbedder,
};
use crate::render::effects::painted_outset_per_side;
use crate::scene::modifiers::Modifiers;
use crate::scene::paint_data::{
    BlendMode, Effect, EffectKind, Fill, GradientStop, Paint as ScenePaint,
};
use crate::scene::shape::Kind;
use crate::scene::shapes_pool::ShapesPool;

use super::{base_shape, contains, is_pdf, page_and_base, BLUE, RED};

/// Emit with a pre-baked effect-island map (Task 5.5) — the same map shape
/// production/parity wire, so the effect-isolation path is exercised without a
/// Skia surface in these pure unit tests.
fn emit_fx(
    pool: &ShapesPool,
    id: u32,
    effects: &dyn PdfEffectRasterizer,
) -> Result<(Vec<u8>, ExportReport), PdfExportError> {
    let m = Modifiers::new();
    let (w, h, base) = page_and_base(pool, id);
    emit_pdf(
        pool,
        &m,
        id,
        w,
        h,
        &base,
        &NoImages,
        effects,
        &mut HashMap::new(),
        &mut SkiaTypefaceEmbedder::new(),
    )
}
fn drop_shadow() -> Effect {
    Effect {
        program: None,
        kind: EffectKind::DropShadow,
        visible: true,
        blend_mode: BlendMode::Normal,
        rgba: 0x0000_00aa,
        offset: (0.0, 0.0),
        radius: 20.0,
        spread: 5.0,
    }
}

fn effect_of(kind: EffectKind, radius: f32) -> Effect {
    Effect {
        program: None,
        kind,
        visible: true,
        blend_mode: BlendMode::Normal,
        rgba: 0x0000_00aa,
        offset: (0.0, 0.0),
        radius,
        spread: 0.0,
    }
}

/// A linear-gradient fill — its PRESENCE as a vector emit is detectable via a PDF
/// `Shading` object, so an ABSENT `Shading` is a clean witness that the node's
/// subtree was raster-isolated (not also vector-emitted → no double-paint).
fn gradient_fill() -> Fill {
    Fill {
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
    }
}

/// A pre-baked island map for `id` — a tiny opaque-red 4×4 raster over a chosen
/// local rect. Enough to prove the emitter embeds it as an image XObject.
fn island_map(id: u32, local_rect: (f32, f32, f32, f32)) -> HashMap<u32, RasterIsland> {
    let mut map = HashMap::new();
    map.insert(
        id,
        RasterIsland {
            rgba: [255u8, 0, 0, 255].repeat(16).into(),
            px_w: 4,
            px_h: 4,
            local_rect,
            inner_blend: None,
            limitations: EffectSubtreeLimitations::default(),
        },
    );
    map
}

fn effect_rect(effect: Effect) -> ShapesPool {
    let mut pool = ShapesPool::new();
    let mut rect = base_shape(1, Kind::Rect, 0.0, 0.0, 40.0, 40.0);
    rect.fills = vec![gradient_fill()];
    rect.effects = vec![effect];
    pool.upsert(rect);
    pool
}

/// A drop-shadow node is raster-isolated: the PDF carries an image XObject for the
/// island, `effect-rasterized` (status Rasterized) is recorded, and the node's
/// gradient fill is NOT also vector-emitted (no `Shading` → no double-paint).
#[test]
fn drop_shadow_node_raster_isolates_and_records_effect_rasterized() {
    let pool = effect_rect(drop_shadow());
    let map = island_map(1, (-40.0, -40.0, 120.0, 120.0));

    let (bytes, report) = emit_fx(&pool, 1, &map).expect("emit");
    assert!(is_pdf(&bytes));
    assert!(
        report.has(DegradationCode::EffectRasterized),
        "the shadow node is recorded"
    );
    let d = report
        .degradations
        .iter()
        .find(|d| d.code == DegradationCode::EffectRasterized)
        .expect("degradation present");
    assert_eq!(d.code.code(), "effect-rasterized");
    assert_eq!(d.node, 1);
    assert_eq!(d.code.status(), DegradationStatus::Rasterized);
    assert!(
        contains(&bytes, b"/XObject"),
        "the island embeds as a raster image XObject"
    );
    assert!(
        !contains(&bytes, b"Shading"),
        "the isolated subtree must NOT also vector-emit its gradient fill (no double-paint)"
    );
}

#[test]
fn inner_shadow_node_raster_isolates_and_records() {
    let pool = effect_rect(effect_of(EffectKind::InnerShadow, 12.0));
    let map = island_map(1, (-18.0, -18.0, 76.0, 76.0));
    let (bytes, report) = emit_fx(&pool, 1, &map).expect("emit");
    assert!(is_pdf(&bytes));
    assert!(report.has(DegradationCode::EffectRasterized));
    assert!(
        contains(&bytes, b"Image"),
        "inner-shadow island embeds as an image"
    );
    assert!(
        !contains(&bytes, b"Shading"),
        "no double-paint of the gradient fill"
    );
}

#[test]
fn layer_blur_node_raster_isolates_and_records() {
    let pool = effect_rect(effect_of(EffectKind::Blur, 16.0));
    let map = island_map(1, (-24.0, -24.0, 88.0, 88.0));
    let (bytes, report) = emit_fx(&pool, 1, &map).expect("emit");
    assert!(is_pdf(&bytes));
    assert!(report.has(DegradationCode::EffectRasterized));
    assert!(
        contains(&bytes, b"Image"),
        "layer-blur island embeds as an image"
    );
    assert!(
        !contains(&bytes, b"Shading"),
        "no double-paint of the gradient fill"
    );
}

/// A `backgroundBlur` node emits its BODY as ordinary vector content while the
/// frosting itself is reported lost (`backdrop-unsupported`, status Omitted).
///
/// It is not rasterized: an island bakes the node's own subtree, and a backdrop
/// filter reads everything outside it, so isolation would trade the node's
/// vector fidelity for a blur of an empty backdrop. Dropping the body instead —
/// which is what "omit the backdrop" used to do — exported a hole where a
/// frosted panel is.
#[test]
fn background_blur_node_emits_its_body_and_reports_the_lost_frost() {
    let pool = effect_rect(effect_of(EffectKind::BackgroundBlur, 10.0));
    // No island needed — the body is vector, only the frost is unrepresentable.
    let (bytes, report) = emit_fx(&pool, 1, &NoEffects).expect("emit");
    assert!(is_pdf(&bytes));
    assert!(
        report.has(DegradationCode::BackdropUnsupported),
        "backdrop is recorded"
    );
    let d = report
        .degradations
        .iter()
        .find(|d| d.code == DegradationCode::BackdropUnsupported)
        .expect("degradation present");
    assert_eq!(d.code.code(), "backdrop-unsupported");
    assert_eq!(d.code.status(), DegradationStatus::Omitted);
    assert!(
        !report.has(DegradationCode::EffectRasterized),
        "a backdrop is not rasterized"
    );
    assert!(
        contains(&bytes, b"Shading"),
        "the node's own body still vector-emits"
    );
}

/// Regression guard: a node with NO effects is unchanged — its gradient fill
/// vector-emits (a `Shading` is present) and neither effect degradation appears.
#[test]
fn plain_node_without_effects_is_unchanged_vector_output() {
    let mut pool = ShapesPool::new();
    let mut rect = base_shape(1, Kind::Rect, 0.0, 0.0, 40.0, 40.0);
    rect.fills = vec![gradient_fill()];
    pool.upsert(rect);

    let (bytes, report) = emit_fx(&pool, 1, &NoEffects).expect("emit");
    assert!(is_pdf(&bytes));
    assert!(
        contains(&bytes, b"Shading"),
        "a plain gradient still vector-emits"
    );
    assert!(!report.has(DegradationCode::EffectRasterized));
    assert!(!report.has(DegradationCode::BackdropUnsupported));
}

#[test]
fn failed_effect_island_keeps_vector_content_and_reports_the_omitted_effect() {
    let pool = effect_rect(drop_shadow());

    let (bytes, report) = emit_fx(&pool, 1, &NoEffects).expect("emit fallback");
    assert!(
        contains(&bytes, b"Shading"),
        "the gradient body survives when no raster island materializes"
    );
    assert!(!report.has(DegradationCode::EffectRasterized));
    assert!(report.has(DegradationCode::EffectRasterizationFailed));
    assert_eq!(
        report.to_json(),
        "[{\"code\":\"effect-rasterization-failed\",\"status\":\"omitted\",\"node\":1}]"
    );
}

/// A node carrying BOTH a rasterizing effect and a backdrop-reading one keeps
/// the better picture (the island) AND reports the loss. Reporting only the
/// rasterization would call the export faithful while the frosting is gone: an
/// island bakes the node's own subtree on a transparent surface, so a backdrop
/// filter inside it has nothing to sample.
#[test]
fn a_node_with_both_effects_rasterizes_and_still_reports_the_lost_frost() {
    let mut pool = ShapesPool::new();
    let mut rect = base_shape(1, Kind::Rect, 0.0, 0.0, 40.0, 40.0);
    rect.fills = vec![gradient_fill()];
    rect.effects = vec![drop_shadow(), effect_of(EffectKind::BackgroundBlur, 10.0)];
    pool.upsert(rect);

    assert_eq!(
        effect_disposition(pool.get(1).unwrap()),
        EffectDisposition::Rasterize,
        "the raster island is the better picture, so it wins the routing",
    );

    let mut map = island_map(1, (-40.0, -40.0, 120.0, 120.0));
    map.get_mut(&1)
        .unwrap()
        .limitations
        .backdrop_unsupported_nodes
        .push(1);
    let (_, report) = emit_fx(&pool, 1, &map).expect("emit");
    assert!(report.has(DegradationCode::EffectRasterized));
    assert!(
        report.has(DegradationCode::BackdropUnsupported),
        "the frost is lost too, and an export that does not say so claims more than it did",
    );
}

/// An INSTANCE has no vector form here yet, but dropping it left a hole where a
/// component was — and a sibling instance that happened to carry an effect
/// rendered in full, because the effect branch isolated it first. Both routes
/// isolate now.
#[test]
fn an_instance_is_raster_isolated_rather_than_dropped() {
    let mut pool = ShapesPool::new();
    let mut variant = base_shape(1, Kind::Frame, 0.0, 0.0, 40.0, 40.0);
    variant.fills = vec![gradient_fill()];
    pool.upsert(variant);
    let mut instance = base_shape(2, Kind::Instance, 100.0, 0.0, 40.0, 40.0);
    instance.instance_variant = Some(1);
    pool.upsert(instance);
    let map = island_map(2, (0.0, 0.0, 40.0, 40.0));

    let (bytes, report) = emit_fx(&pool, 2, &map).expect("emit");
    assert!(is_pdf(&bytes));
    // `/XObject` rather than `Image`: the latter appears in PDF boilerplate
    // whether or not anything was embedded, so it cannot tell the two apart.
    assert!(
        contains(&bytes, b"/XObject"),
        "the instance embeds as a raster image rather than leaving a hole",
    );
    assert!(report.has(DegradationCode::InstanceRasterized));
    assert!(!report.has(DegradationCode::InstanceNotVectorized));
}

#[test]
fn an_instance_island_reports_a_backdrop_lost_inside_its_variant() {
    let mut pool = ShapesPool::new();
    pool.upsert(base_shape(1, Kind::Frame, 0.0, 0.0, 40.0, 40.0));
    let mut frosted = base_shape(3, Kind::Rect, 5.0, 5.0, 30.0, 30.0);
    frosted.parent = 1;
    frosted.fills = vec![gradient_fill()];
    frosted.effects = vec![effect_of(EffectKind::BackgroundBlur, 10.0)];
    pool.upsert(frosted);
    let mut instance = base_shape(2, Kind::Instance, 100.0, 0.0, 40.0, 40.0);
    instance.instance_variant = Some(1);
    pool.upsert(instance);

    let mut map = island_map(2, (0.0, 0.0, 40.0, 40.0));
    map.get_mut(&2)
        .unwrap()
        .limitations
        .backdrop_unsupported_nodes
        .push(3);
    let (bytes, report) = emit_fx(&pool, 2, &map).expect("emit");
    assert!(
        contains(&bytes, b"/XObject"),
        "the instance artwork survives"
    );
    assert!(report.has(DegradationCode::InstanceRasterized));
    assert!(
        report.has(DegradationCode::BackdropUnsupported),
        "the transparent island cannot preserve a backdrop effect in the resolved variant",
    );
}

/// `effect_disposition` classifies each effect kind deterministically.
#[test]
fn effect_disposition_classifies_each_kind() {
    let raster = effect_rect(drop_shadow());
    assert_eq!(
        effect_disposition(raster.get(1).unwrap()),
        EffectDisposition::Rasterize
    );
    let backdrop = effect_rect(effect_of(EffectKind::BackgroundBlur, 10.0));
    assert_eq!(
        effect_disposition(backdrop.get(1).unwrap()),
        EffectDisposition::VectorWithoutEffect
    );
    let mut plain = ShapesPool::new();
    plain.upsert(base_shape(1, Kind::Rect, 0.0, 0.0, 40.0, 40.0));
    assert_eq!(
        effect_disposition(plain.get(1).unwrap()),
        EffectDisposition::Plain
    );
}

/// The isolation region is MINIMAL: exactly the node box ⊕ its per-side effect
/// outset — NOT the whole page. Keyed off `painted_outset_per_side` (the same
/// reach the raster export uses) by NAME, so a reach retune never edits this.
#[test]
fn effect_island_geometry_is_the_node_box_plus_outset_not_the_page() {
    let pool = effect_rect(drop_shadow());
    let shape = pool.get(1).unwrap();
    let [l, t, r, b] = painted_outset_per_side(shape);
    let (w, h) = (shape.w, shape.h);
    let scale = 2.0;
    let geo =
        effect_island_geometry(w, h, [l, t, r, b], &Matrix::default(), scale).expect("geometry");

    let (lx, ly, lw, lh) = geo.local_rect;
    assert_eq!((lx, ly), (-l, -t), "island origin = −left/−top reach");
    assert!(
        (lw - (w + l + r)).abs() < 1e-3,
        "island width = box + left + right reach"
    );
    assert!(
        (lh - (h + t + b)).abs() < 1e-3,
        "island height = box + top + bottom reach"
    );
    // Minimal: bounded to box+outset — orders of magnitude below a whole document
    // page, never `page`-sized.
    assert!(
        lw < w + l + r + 1.0 && lh < h + t + b + 1.0,
        "no over-inflation past box+outset"
    );
    // Device size = ceil(local × scale), capped — the single isolation-size source.
    assert_eq!(geo.dev_w, (lw * scale).ceil() as i32);
    assert_eq!(geo.dev_h, (lh * scale).ceil() as i32);

    // Over-cap islands are rejected (never a truncated/wrong-scale embed).
    assert!(
        effect_island_geometry(w, h, [l, t, r, b], &Matrix::default(), 10_000.0).is_none(),
        "an over-cap island is rejected"
    );
}
