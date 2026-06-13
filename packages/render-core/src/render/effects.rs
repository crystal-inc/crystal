// Effects pass (C.1): drop shadows + layer blur, painted per node by the tile
// walk (`render/paint.rs`). Inner shadow is task C.2 and background blur is
// post-flip (design doc C.6) — both are SILENTLY skipped at the paint site
// until their tasks land.
//
// SIGMA (provenance — anti-Penpot warning): Figma's shadow/blur `radius` maps
// to a Gaussian σ of **radius / 2** — Figma's own SVG export writes
// `feGaussianBlur stdDeviation = radius / 2`. Penpot uses σ = 0.577·r + 0.5
// (their hand-fitted approximation, render-wasm/src/render/shadows.rs) —
// copying Penpot's shadow math FAILS our Figma-parity goldens. Do not "fix"
// this to match Penpot.
//
// SHADOW DRAW APPROACH: each drop shadow paints the SPREAD-ADJUSTED silhouette
// directly, filled with the effect color, with a Gaussian-blur IMAGE FILTER on
// the paint, translated by the effect offset (offset is LOCAL — it rotates
// with the node, like today's PixiJS shadow container). We deliberately do NOT
// use `image_filters::drop_shadow_only`: that renders a shadow OF drawn
// content, which would force drawing the body a second time just to derive the
// shadow — for a solid silhouette the two are pixel-equivalent, and painting
// the silhouette lets D3 swap the geometry under the blur. Skia maps the
// filter through the CTM, so σ in local/world units scales correctly with
// zoom. CropRect: NONE everywhere — the tile's device bounds clip naturally,
// and the `painted_outset` AABB padding (step 1b) guarantees every reached
// tile is scheduled.
//
// SPREAD (decision D3): GEOMETRIC outset for the rect/rrect/squircle/ellipse
// families — the silhouette is rebuilt at (w + 2·spread, h + 2·spread) with
// each corner radius GROWN by `r + spread` where r > 0 (the CSS box-shadow
// rule, which Figma copied; a sharp r = 0 corner stays sharp). The ellipse
// outset is "radius + spread" (a slightly-off true offset curve — conscious
// approximation, matches Figma's own behavior closely enough for parity).
// `image_filters::dilate` / `erode` is ONLY the `path`-kind fallback (no
// closed-form offset exists for arbitrary beziers); a morphological dilate
// produces BOXY corners, which is exactly why the rect family doesn't use it.
//
// STROKE-ONLY SHAPES (re-baseline vs TS — parity matrix §3): a shape with no
// visible fill but visible strokes shadows its STROKE GEOMETRY (Figma is
// "physically based" — the shadow is of what is painted). TS today wrongly
// shadows the filled primitive / bbox (applyEffects.ts `drawShadowShape`'s
// default arm). v1 SIMPLIFICATION: only the WIDEST visible stroke's ring is
// shadowed (Figma composites every stroke's ring; the multi-stroke union is
// deferred), spread thickens the ring width by 2·spread, and arrowheads are
// not part of the shadow geometry.
//
// EFFECT ORDER (TS parity — applyEffects.ts): shadow containers are inserted
// before the main graphics one by one, so they stack in ARRAY order with the
// FIRST effect bottom-most; the body paints on top of all of them.
//
// LAYER BLUR: `radius / 2` σ, wrapped around the node's WHOLE painting scope
// by the paint walk via `save_layer` — see `push_layer_blurs` and the
// blur-children note in `paint.rs`.

use skia_safe::{
    canvas::SaveLayerRec, image_filters, Canvas, Paint, PaintStyle, Path, PathBuilder, PathOp,
};

use crate::render::arrows::ARROWHEAD_LENGTH;
use crate::render::geometry::{ellipse_path, rounded_rect_path, silhouette};
use crate::render::paints::unpack_color4f;
use crate::render::strokes::silhouette_is_closed;
use crate::scene::modifiers::EffectiveLocal;
use crate::scene::paint_data::{ArrowheadKind, EffectKind, StrokePosition};
use crate::scene::shape::{Kind, Shape};

/// Figma's Gaussian σ for a shadow/blur `radius` (see the module SIGMA note —
/// NOT Penpot's 0.577·r + 0.5).
fn shadow_sigma(radius: f32) -> f32 {
    radius * 0.5
}

/// The geometry a drop shadow is cast from, with the D3 spread route decided
/// per kind family.
enum ShadowGeometry {
    /// Spread is baked into the path geometrically (rect/rrect/squircle/
    /// ellipse families + stroke rings).
    Geometric(Path),
    /// `path`-kind fallback: the silhouette plus a morphological spread to
    /// apply as an image filter (dilate when positive, erode when negative).
    Morphology(Path, f32),
}

/// Build the shadow silhouette for one drop shadow (D3 + the stroke-geometry
/// re-baseline). `None` = this shape paints nothing that casts a shadow (or
/// the spread shrank it away).
fn shadow_geometry(shape: &Shape, eff: &EffectiveLocal, spread: f32) -> Option<ShadowGeometry> {
    // Line/arrow suppress fills entirely (B.5 — stroke-only kinds), so any
    // fill data they carry casts nothing.
    let has_visible_fill =
        !matches!(shape.kind, Kind::Line | Kind::Arrow) && shape.fills.iter().any(|f| f.visible);

    if has_visible_fill {
        return match shape.kind {
            Kind::Rect | Kind::Frame | Kind::Section | Kind::Image | Kind::Slice => {
                let w = eff.w + 2.0 * spread;
                let h = eff.h + 2.0 * spread;
                if w <= 0.0 || h <= 0.0 {
                    return None; // negative spread swallowed the whole shape
                }
                // CSS box-shadow corner rule (Figma copied it): rounded
                // corners grow by the spread, sharp corners stay sharp. The
                // grown radii go through the normal Figma per-edge clamp
                // inside `rounded_rect_path`, against the OUTSET box.
                let radii = eff
                    .corner_radius
                    .map(|r| if r > 0.0 { (r + spread).max(0.0) } else { 0.0 });
                let path = rounded_rect_path(w, h, radii, shape.corner_smoothing)
                    .with_offset((-spread, -spread));
                Some(ShadowGeometry::Geometric(path))
            }
            Kind::Ellipse => {
                let w = eff.w + 2.0 * spread;
                let h = eff.h + 2.0 * spread;
                if w <= 0.0 || h <= 0.0 {
                    return None;
                }
                Some(ShadowGeometry::Geometric(
                    ellipse_path(w, h).with_offset((-spread, -spread)),
                ))
            }
            // Arbitrary beziers have no closed-form offset — morphology
            // fallback (the ONLY dilate route, see the module D3 note).
            Kind::Path => Some(ShadowGeometry::Morphology(silhouette(shape, eff)?, spread)),
            Kind::Line | Kind::Arrow => unreachable!("fills suppressed on stroke-only kinds"),
        };
    }

    // No visible fill → shadow the stroke geometry (re-baseline; v1: widest
    // visible stroke only — see the module STROKE-ONLY note).
    let widest = shape
        .strokes
        .iter()
        .filter(|s| s.visible && s.width > 0.0)
        .max_by(|a, b| a.width.total_cmp(&b.width))?;
    let base = silhouette(shape, eff)?;
    // Spread thickens the ring by `spread` on each side (Figma research:
    // stroke ring thickened by 2·spread).
    let ring_width = widest.width + 2.0 * spread;
    if ring_width <= 0.0 {
        return None;
    }
    // Open contours degrade inside/outside to center — same rule as the
    // stroke pass itself (matrix §3).
    let position = if silhouette_is_closed(shape) {
        widest.position
    } else {
        StrokePosition::Center
    };
    let ring = match position {
        StrokePosition::Center => stroke_fill_path(&base, ring_width)?,
        // Same construction as the stroke pass's clip/erase routes, but as
        // path ops so the result is a fillable silhouette: a doubled-width
        // band intersected with (inside) / subtracted by (outside) the body.
        StrokePosition::Inside => {
            stroke_fill_path(&base, 2.0 * ring_width)?.op(&base, PathOp::Intersect)?
        }
        StrokePosition::Outside => {
            stroke_fill_path(&base, 2.0 * ring_width)?.op(&base, PathOp::Difference)?
        }
    };
    Some(ShadowGeometry::Geometric(ring))
}

/// The fill path of `path` stroked at `width` (centered) — Skia's
/// `fill_path_with_paint`. `None` when Skia reports a hairline (nothing
/// fillable at this width).
fn stroke_fill_path(path: &Path, width: f32) -> Option<Path> {
    let mut paint = Paint::default();
    paint.set_style(PaintStyle::Stroke);
    paint.set_stroke_width(width);
    let mut dst = PathBuilder::new();
    skia_safe::path_utils::fill_path_with_paint(path, &paint, &mut dst, None, None)
        .then(|| dst.detach())
}

/// Draw every VISIBLE dropShadow of `shape` into `canvas` (whose matrix
/// already carries the tile transform AND the shape's world matrix), in LOCAL
/// space, UNDER the body — the caller invokes this BEFORE fills/strokes.
/// Shadows paint in ARRAY order, bottom-most first (TS parity — see the
/// module EFFECT ORDER note). InnerShadow is skipped (task C.2);
/// blur/backgroundBlur are not shadows and are handled elsewhere.
///
/// Opacity chain: shadow alpha = effect color's packed alpha × the
/// accumulated `world_opacity` — the same ancestor chain fills use (TS: the
/// shadow container is a child of the node container, so PixiJS multiplies
/// the node's alpha onto it).
pub fn draw_drop_shadows(canvas: &Canvas, shape: &Shape, eff: &EffectiveLocal, world_opacity: f32) {
    for effect in &shape.effects {
        if !effect.visible || effect.kind != EffectKind::DropShadow {
            continue; // InnerShadow → C.2; blur kinds are not shadows
        }
        let Some(geometry) = shadow_geometry(shape, eff, effect.spread) else {
            continue;
        };
        let (path, morphology) = match geometry {
            ShadowGeometry::Geometric(p) => (p, None),
            ShadowGeometry::Morphology(p, spread) => {
                let filter = if spread > 0.0 {
                    image_filters::dilate((spread, spread), None, None)
                } else if spread < 0.0 {
                    image_filters::erode((-spread, -spread), None, None)
                } else {
                    None
                };
                (p, filter)
            }
        };

        let mut paint = Paint::new(unpack_color4f(effect.rgba), None);
        paint.set_anti_alias(true);
        paint.set_alpha_f(paint.alpha_f() * world_opacity);
        // Morphology (path-kind spread) runs FIRST, then the Gaussian — the
        // CSS/Figma order (spread expands the silhouette the blur sees).
        let filter = if effect.radius > 0.0 {
            let sigma = shadow_sigma(effect.radius);
            image_filters::blur((sigma, sigma), None, morphology, None)
        } else {
            morphology
        };
        paint.set_image_filter(filter);

        canvas.save();
        canvas.translate(effect.offset);
        canvas.draw_path(&path, &paint);
        canvas.restore();
    }
}

/// Push one `save_layer` per visible layer-blur effect of `shape` (σ =
/// radius/2 each, array order = nested order — PixiJS applies its filter list
/// sequentially), returning how many layers were pushed so the caller can
/// `restore()` them after painting the node's WHOLE scope (shadows, body,
/// children — see the blur-children note in `paint.rs`). BackgroundBlur is
/// skipped (post-flip — design doc C.6).
pub fn push_layer_blurs(canvas: &Canvas, shape: &Shape) -> usize {
    let mut pushed = 0;
    for effect in &shape.effects {
        if !effect.visible || effect.kind != EffectKind::Blur || effect.radius <= 0.0 {
            continue; // BackgroundBlur → C.6 (post-flip)
        }
        let sigma = shadow_sigma(effect.radius);
        let mut paint = Paint::default();
        paint.set_image_filter(image_filters::blur((sigma, sigma), None, None, None));
        canvas.save_layer(&SaveLayerRec::default().paint(&paint));
        pushed += 1;
    }
    pushed
}

/// How far this shape's PAINT reaches outside its transform box, in
/// local/world units (ancestor scale is 1 on the wire). ENGINE PARITY
/// (`bounds.ts getNodeRotatedVisualBounds`): **stroke outset + effect
/// padding, SUMMED** — a stroke-ring shadow reaches
/// `stroke_outset + offset + radius + spread` past the box, so a max of the
/// two categories under-covers it; the engine sums for exactly this reason.
///
/// * **stroke outset** — inside → 0, center → w/2, outside → w, max over
///   visible strokes (engine: `bounds.ts getNodeStrokeOutset`);
/// * **effect padding** — `radius + spread + max(|off.x|, |off.y|)`, max over
///   ALL visible effects, blur included (EXACTLY the engine
///   `getEffectPadding` formula — parity required by matrix §4 / spec §14.7);
/// * **arrowhead reach** — heads draw past the polyline bbox (wings reach
///   `ARROWHEAD_LENGTH` back from the tip at ±30°, lateral ≈ 6: 10·sin 30° =
///   5 off-axis + half the fixed `ARROWHEAD_STROKE_WIDTH` = 2 wing stroke;
///   circle dots r = `ARROWHEAD_LENGTH / 2`), so any present head on a shape
///   with a visible stroke contributes a conservative `ARROWHEAD_LENGTH`.
///   The engine has no arrowhead concept, so this component has no parity
///   anchor — it competes by MAX against the sum: heads are excluded from
///   shadow geometry in v1 (they cast no shadow), so their reach is
///   independent of effects and never needs to stack on the padding.
///
/// This is the ONE shared reach function used by BOTH twins — tile indexing
/// (`wasm_api::update_subtree_tiles`) and the per-tile paint cull
/// (`paint.rs::paint_subtree`) — so the dirty footprint and the painted
/// pixels can't drift apart (closes the KNOWN CULLING GAP, C.1 step 1b).
///
/// KNOWN v1 LIMIT (documented, engine has the same shape): the padding is
/// PER-NODE. A layer blur on a container pads the container's own box only —
/// a child protruding far outside a blurred non-clipping frame can bleed its
/// blur past the padded bounds. Engine parity over completeness.
pub fn painted_outset(shape: &Shape) -> f32 {
    let mut stroke_outset: f32 = 0.0;
    let mut has_paintable_stroke = false;
    for stroke in shape.strokes.iter().filter(|s| s.visible) {
        if stroke.width > 0.0 {
            has_paintable_stroke = true;
        }
        let outset = match stroke.position {
            StrokePosition::Outside => stroke.width,
            StrokePosition::Center => stroke.width * 0.5,
            StrokePosition::Inside => 0.0,
        };
        stroke_outset = stroke_outset.max(outset);
    }

    let mut effect_padding: f32 = 0.0;
    for effect in shape.effects.iter().filter(|e| e.visible) {
        let offset_reach = effect.offset.0.abs().max(effect.offset.1.abs());
        effect_padding = effect_padding.max(effect.radius + effect.spread + offset_reach);
    }

    // SUM, not max (engine parity — see the doc comment): the shadow of a
    // stroke ring lands `stroke_outset + effect_padding` past the box.
    let mut reach = stroke_outset + effect_padding;

    if has_paintable_stroke {
        if let Some(points) = &shape.points {
            if points.start_arrowhead != ArrowheadKind::None
                || points.end_arrowhead != ArrowheadKind::None
            {
                reach = reach.max(ARROWHEAD_LENGTH);
            }
        }
    }

    reach
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::render::paint::{paint_tile, Viewport};
    use crate::scene::modifiers::Modifiers;
    use crate::scene::paint_data::{
        BlendMode, Effect, Fill, FillRule, Paint as PaintData, PathData, PathVertex, PointsData,
        Stroke, SubPath, VertexType,
    };
    use crate::scene::shapes_pool::ShapesPool;
    use crate::testing::{assert_image_close, golden_update_requested};
    use skia_safe::{surfaces, Color, EncodedImageFormat, Surface};
    use std::path::PathBuf;

    const BLACK: u32 = 0x000000FF;
    const RED: u32 = 0xFF0000FF;

    fn solid_fill(rgba: u32) -> Fill {
        Fill {
            visible: true,
            blend_mode: BlendMode::Normal,
            opacity: 1.0,
            paint: PaintData::Solid { rgba },
        }
    }

    fn solid_stroke(rgba: u32, width: f32, position: StrokePosition) -> Stroke {
        Stroke {
            visible: true,
            blend_mode: BlendMode::Normal,
            position,
            opacity: 1.0,
            width,
            paint: PaintData::Solid { rgba },
        }
    }

    fn drop_shadow(rgba: u32, offset: (f32, f32), radius: f32, spread: f32) -> Effect {
        Effect {
            kind: EffectKind::DropShadow,
            visible: true,
            rgba,
            offset,
            radius,
            spread,
        }
    }

    fn layer_blur(radius: f32) -> Effect {
        Effect {
            kind: EffectKind::Blur,
            visible: true,
            rgba: 0,
            offset: (0.0, 0.0),
            radius,
            spread: 0.0,
        }
    }

    fn filled_rect(x: f32, y: f32, w: f32, h: f32, fill: u32) -> Shape {
        Shape {
            id: 1,
            kind: Kind::Rect,
            x,
            y,
            w,
            h,
            fills: if fill == 0 { vec![] } else { vec![solid_fill(fill)] },
            ..Shape::default()
        }
    }

    /// Rasterize ONLY the shape's drop shadows onto a transparent 384² surface,
    /// translated to the shape's world position (local-space contract:
    /// placement on the canvas matrix, geometry at (0, 0, w, h)).
    fn shadow_surface(shape: &Shape, world_opacity: f32) -> Surface {
        let mut surface = surfaces::raster_n32_premul((384, 384)).expect("raster surface");
        surface.canvas().clear(Color::TRANSPARENT);
        let eff = EffectiveLocal::from_shape(shape);
        surface.canvas().save();
        surface.canvas().translate((shape.x, shape.y));
        draw_drop_shadows(surface.canvas(), shape, &eff, world_opacity);
        surface.canvas().restore();
        surface
    }

    /// Paint one tile of `pool` into a fresh 512² surface.
    fn tile_surface(pool: &ShapesPool, tile: (i32, i32), vp: &Viewport) -> Surface {
        let mut surface = surfaces::raster_n32_premul((512, 512)).expect("raster surface");
        paint_tile(surface.canvas(), tile, pool, &Modifiers::new(), vp);
        surface
    }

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

    /// Per-channel closeness (±tol) — blur kernels are device-approximated.
    fn assert_px_close(got: [u8; 4], want: [u8; 4], tol: i16, ctx: &str) {
        for (i, (&g, &w)) in got.iter().zip(want.iter()).enumerate() {
            let d = (g as i16 - w as i16).abs();
            assert!(
                d <= tol,
                "{ctx}: channel {i} differs by {d} (got {got:?}, want {want:?})"
            );
        }
    }

    // ── (a) σ = radius / 2 (Figma) ───────────────────────────────────────

    #[test]
    fn drop_shadow_sigma_is_figma_radius_half_not_penpot() {
        // Rect (100,100) 100×100, black shadow radius 8 → σ = 4, no offset,
        // no spread. The blurred step edge follows the Gaussian CDF:
        // alpha(d outside) = Φ(−d/σ). Probes on the left-edge mid-height
        // profile (the y-factor is ≈ 1 there).
        let mut s = filled_rect(100.0, 100.0, 100.0, 100.0, RED);
        s.effects = vec![drop_shadow(BLACK, (0.0, 0.0), 8.0, 0.0)];
        let mut surface = shadow_surface(&s, 1.0);

        // (99,150): d = 0.5 → Φ(−0.125) = 0.450 → α ≈ 115.
        assert_px_close(read_px(&mut surface, 99, 150), [0, 0, 0, 115], 8, "near edge");
        // (95,150): d = 4.5 → Φ(−1.125) = 0.130 → α ≈ 33. ANTI-PENPOT
        // DISCRIMINATOR: Penpot's σ = 0.577·8 + 0.5 = 5.116 predicts
        // Φ(−0.880) = 0.190 → α ≈ 48 — outside this pin's ±7 band.
        assert_px_close(read_px(&mut surface, 95, 150), [0, 0, 0, 33], 7, "σ = r/2 falloff");
        // (87,150): d = 12.5 ≈ 3.1σ → essentially zero.
        assert_px_close(read_px(&mut surface, 87, 150), [0, 0, 0, 0], 2, "3σ out");
        // Deep inside the silhouette (≫ 3σ from every edge): full shadow.
        assert_px_close(read_px(&mut surface, 150, 150), [0, 0, 0, 255], 2, "core");
    }

    // ── (b) spread (D3): geometric for rect/rrect/ellipse, dilate for path ─

    #[test]
    fn spread_grows_rrect_corners_geometrically_not_boxy() {
        // Rrect (200,200) 100×100 r=10, spread 6, radius 0 (no blur → crisp
        // geometry). D3: shadow silhouette = rect outset by 6 with corner
        // radii 10 + 6 = 16 — TL arc center stays at local (10,10).
        let mut s = filled_rect(200.0, 200.0, 100.0, 100.0, RED);
        s.corner_radius = [10.0; 4];
        s.effects = vec![drop_shadow(BLACK, (0.0, 0.0), 0.0, 6.0)];
        let mut surface = shadow_surface(&s, 1.0);

        // CORNER DISCRIMINATOR (197,197): center local (−2.5,−2.5), distance
        // from the arc center (10,10) = 12.5·√2 ≈ 17.68 > 16 → OUTSIDE the
        // geometric r=16 corner. A morphological dilate (Chebyshev ball)
        // reaches (−3.07,−3.07) on this diagonal → would cover it (boxy
        // corner). Must be exactly empty.
        assert_eq!(read_px(&mut surface, 197, 197), [0, 0, 0, 0], "geometric corner");
        // Mid-edge outset: local x = −2.5 ∈ (−6, 0) → covered.
        assert_px_close(read_px(&mut surface, 197, 250), [0, 0, 0, 255], 2, "edge outset");
        // Past the 6-unit outset: local x = −6.5 → empty.
        assert_eq!(read_px(&mut surface, 193, 250), [0, 0, 0, 0], "past outset");
        // Body region is full shadow (no blur).
        assert_px_close(read_px(&mut surface, 250, 250), [0, 0, 0, 255], 2, "core");
    }

    #[test]
    fn spread_on_ellipse_outsets_the_radius() {
        // 100×100 ellipse (circle r=50, center (150,150)), spread 6 → shadow
        // circle r = 56 (the conscious radius-outset approximation).
        let mut s = filled_rect(100.0, 100.0, 100.0, 100.0, RED);
        s.kind = Kind::Ellipse;
        s.effects = vec![drop_shadow(BLACK, (0.0, 0.0), 0.0, 6.0)];
        let mut surface = shadow_surface(&s, 1.0);

        // Diagonal pixel (190,190): dist = 40.5·√2 ≈ 57.28 > 56 → empty.
        // A dilate would reach 50 + 6·√2 ≈ 58.49 here → covered. A
        // bbox-shaped shadow (TS's polyline/none arm) would cover it too.
        assert_eq!(read_px(&mut surface, 190, 190), [0, 0, 0, 0], "circular outset");
        // Diagonal (188,188): dist ≈ 54.45 ∈ (50, 56) → covered.
        assert_px_close(read_px(&mut surface, 188, 188), [0, 0, 0, 255], 2, "outset ring");
        // Axis probe (95,150): dist ≈ 54.5 < 56 → covered.
        assert_px_close(read_px(&mut surface, 95, 150), [0, 0, 0, 255], 2, "axis outset");
        // Axis probe (93,150): dist ≈ 56.5 > 56 → empty.
        assert_eq!(read_px(&mut surface, 93, 150), [0, 0, 0, 0], "past axis outset");
    }

    #[test]
    fn spread_on_path_kind_falls_back_to_dilate() {
        // `path` kind: no closed-form outset — spread routes through
        // image_filters::dilate (the ONLY dilate route). Closed 60×60 square
        // sub-path at (100,100), spread 6, radius 0.
        let square = SubPath {
            closed: true,
            vertices: [(0.0, 0.0), (60.0, 0.0), (60.0, 60.0), (0.0, 60.0)]
                .iter()
                .map(|&(x, y)| PathVertex {
                    x,
                    y,
                    handle_in: None,
                    handle_out: None,
                    vertex_type: VertexType::Straight,
                })
                .collect(),
        };
        let mut s = filled_rect(100.0, 100.0, 60.0, 60.0, RED);
        s.kind = Kind::Path;
        s.path = Some(PathData {
            fill_rule: FillRule::NonZero,
            sub_paths: vec![square],
        });
        s.effects = vec![drop_shadow(BLACK, (0.0, 0.0), 0.0, 6.0)];
        let mut surface = shadow_surface(&s, 1.0);

        // Mid-edge: 4.5 outside the square, within the 6-unit dilate → covered.
        assert_px_close(read_px(&mut surface, 95, 130), [0, 0, 0, 255], 6, "dilated edge");
        // 7.5 outside → past the dilate radius → empty.
        assert_px_close(read_px(&mut surface, 92, 130), [0, 0, 0, 0], 2, "past dilate");
        // Corner (95,95): Chebyshev (4.5, 4.5) < 6 → covered — documents the
        // BOXY corner the morphological fallback produces (rect-family kinds
        // avoid exactly this via the geometric route).
        assert_px_close(read_px(&mut surface, 95, 95), [0, 0, 0, 255], 6, "boxy corner");
    }

    // ── (c) stroke-only shapes shadow their stroke geometry (re-baseline) ─

    #[test]
    fn stroke_only_shape_shadows_the_stroke_ring_not_the_bbox() {
        // Rect (100,100) 100×100, NO fill, center stroke w=8, shadow offset
        // (20,0), radius 0. The shadow is the translated RING — the interior
        // must stay EMPTY (TS today wrongly fills the whole primitive/bbox;
        // re-baseline, matrix §3).
        let mut s = filled_rect(100.0, 100.0, 100.0, 100.0, 0);
        s.strokes = vec![solid_stroke(0xFFFFFFFF, 8.0, StrokePosition::Center)];
        s.effects = vec![drop_shadow(BLACK, (20.0, 0.0), 0.0, 0.0)];
        let mut surface = shadow_surface(&s, 1.0);

        // Translated left band x ∈ [116, 124].
        assert_px_close(read_px(&mut surface, 118, 150), [0, 0, 0, 255], 2, "ring band");
        // RE-BASELINE DISCRIMINATOR: the translated interior is EMPTY.
        assert_eq!(read_px(&mut surface, 170, 150), [0, 0, 0, 0], "interior empty");
        // Translated right band x ∈ [216, 224].
        assert_px_close(read_px(&mut surface, 218, 150), [0, 0, 0, 255], 2, "right band");
        // Before the band → empty.
        assert_eq!(read_px(&mut surface, 110, 150), [0, 0, 0, 0], "before band");
    }

    #[test]
    fn stroke_only_outside_alignment_ring_excludes_the_interior() {
        // Outside stroke w=8 → ring strictly outside the outline: translated
        // left band x ∈ [112, 120]; just inside the outline → empty.
        let mut s = filled_rect(100.0, 100.0, 100.0, 100.0, 0);
        s.strokes = vec![solid_stroke(0xFFFFFFFF, 8.0, StrokePosition::Outside)];
        s.effects = vec![drop_shadow(BLACK, (20.0, 0.0), 0.0, 0.0)];
        let mut surface = shadow_surface(&s, 1.0);

        assert_px_close(read_px(&mut surface, 114, 150), [0, 0, 0, 255], 2, "outside band");
        assert_eq!(read_px(&mut surface, 122, 150), [0, 0, 0, 0], "inside outline empty");
    }

    #[test]
    fn shadow_alpha_folds_color_alpha_and_world_opacity() {
        // rgba 0x00FF0080 (green, packed α 128/255) × world 0.5 → 0.251 → 64.
        let mut s = filled_rect(100.0, 100.0, 100.0, 100.0, RED);
        s.effects = vec![drop_shadow(0x00FF0080, (0.0, 0.0), 0.0, 0.0)];
        let mut surface = shadow_surface(&s, 0.5);
        assert_px_close(
            read_px(&mut surface, 150, 150),
            [0, 255, 0, 64],
            3,
            "color α × world opacity",
        );
    }

    // ── shadows draw UNDER the body, in effect-array order ───────────────

    #[test]
    fn shadows_paint_under_the_body_in_array_order() {
        // TS parity (applyEffects.ts): each shadow container is inserted
        // before the main graphics — stacking [shadow0, shadow1, body], so
        // the FIRST effect is bottom-most and the body covers both. Red rect
        // with shadow A (blue, offset (120,0)) then B (green, offset (60,0)),
        // radius 0 each.
        let mut pool = ShapesPool::new();
        let mut s = filled_rect(100.0, 100.0, 100.0, 100.0, RED);
        s.effects = vec![
            drop_shadow(0x0000FFFF, (120.0, 0.0), 0.0, 0.0),
            drop_shadow(0x00FF00FF, (60.0, 0.0), 0.0, 0.0),
        ];
        pool.upsert(s);
        let mut surface = tile_surface(&pool, (0, 0), &test_viewport());

        // Overlap of A and B (x ∈ [220,260]): B is LATER in the array → on
        // top of A → green.
        assert_px_close(read_px(&mut surface, 240, 150), [0, 255, 0, 255], 2, "B over A");
        // A-only region (x ∈ (260,320]) → blue.
        assert_px_close(read_px(&mut surface, 280, 150), [0, 0, 255, 255], 2, "A only");
        // B-only region outside the body (x ∈ (200,220)) → green.
        assert_px_close(read_px(&mut surface, 210, 150), [0, 255, 0, 255], 2, "B only");
        // The body paints OVER its shadows.
        assert_px_close(read_px(&mut surface, 150, 150), [255, 0, 0, 255], 2, "body on top");
    }

    // ── (d) layer blur: σ = r/2, wraps the node AND its children ─────────

    #[test]
    fn layer_blur_sigma_is_radius_half() {
        // Red rect, blur radius 8 → σ = 4: same Gaussian-CDF profile as the
        // shadow test, but on the body's own edge.
        let mut pool = ShapesPool::new();
        let mut s = filled_rect(100.0, 100.0, 100.0, 100.0, RED);
        s.effects = vec![layer_blur(8.0)];
        pool.upsert(s);
        let mut surface = tile_surface(&pool, (0, 0), &test_viewport());

        assert_px_close(read_px(&mut surface, 99, 150), [255, 0, 0, 115], 8, "near edge");
        // Anti-Penpot discriminator (see the shadow sigma test): 33 vs 48.
        assert_px_close(read_px(&mut surface, 95, 150), [255, 0, 0, 33], 7, "σ = r/2");
        assert_px_close(read_px(&mut surface, 150, 150), [255, 0, 0, 255], 2, "core");
    }

    #[test]
    fn layer_blur_on_a_container_blurs_its_children() {
        // BLUR-CHILDREN DECISION pin (TS evidence in the paint.rs module
        // note): a frame's blur applies to its children too. Non-clipping
        // frame with blur 8; child rect LOCAL (150,0) → world (250,100),
        // entirely OUTSIDE the frame body — its edge must still blur.
        let mut pool = ShapesPool::new();
        let mut f = filled_rect(100.0, 100.0, 100.0, 100.0, 0);
        f.kind = Kind::Frame;
        f.effects = vec![layer_blur(8.0)];
        pool.upsert(f);
        let mut child = filled_rect(150.0, 0.0, 50.0, 50.0, RED);
        child.id = 2;
        child.parent = 1;
        pool.upsert(child);
        let mut surface = tile_surface(&pool, (0, 0), &test_viewport());

        // 4.5 px past the child's right edge (world 300): a HARD edge (child
        // excluded from the blur layer) would read 0 here; the blurred edge
        // reads Φ(−1.125) ≈ 33.
        assert_px_close(read_px(&mut surface, 304, 125), [255, 0, 0, 33], 8, "child blurred");
        // Child core (≥ 5σ from its edges) stays solid.
        assert_px_close(read_px(&mut surface, 275, 125), [255, 0, 0, 255], 3, "child core");
    }

    // ── (e) LOD: shadows off below LOD_SHADOWS, blur stays ───────────────

    #[test]
    fn lod_drops_shadows_below_threshold_and_keeps_blur() {
        let mut pool = ShapesPool::new();
        // A: shadowed rect — crisp shadow offset (0,40).
        let mut a = filled_rect(100.0, 100.0, 100.0, 100.0, RED);
        a.effects = vec![drop_shadow(BLACK, (0.0, 40.0), 0.0, 0.0)];
        pool.upsert(a);
        // B: blurred rect — radius 40 → σ 20 world.
        let mut b = filled_rect(300.0, 100.0, 100.0, 100.0, RED);
        b.id = 2;
        b.effects = vec![layer_blur(40.0)];
        pool.upsert(b);

        // scale 0.2 < LOD_SHADOWS (0.25): the shadow is SKIPPED…
        let vp = Viewport { scale: 0.2, ..test_viewport() };
        let mut surface = tile_surface(&pool, (0, 0), &vp);
        // Shadow-only region: device y ∈ (40, 48) below the body (20..40).
        assert_eq!(read_px(&mut surface, 30, 44), [0, 0, 0, 0], "shadow off at 0.2");
        // …but the blur STAYS: B device (60,20)-(80,40), σ_dev = 20·0.2 = 4 →
        // 4.5 px left of the edge reads Φ(−1.125) ≈ 33, not 0 (no blur) and
        // not 255.
        assert_px_close(read_px(&mut surface, 55, 30), [255, 0, 0, 33], 8, "blur stays");

        // scale 0.25 == LOD_SHADOWS: strict `<` → shadows are ON again.
        let vp = Viewport { scale: 0.25, ..test_viewport() };
        let mut surface = tile_surface(&pool, (0, 0), &vp);
        // Shadow-only region at 0.25: body (25,25)-(50,50), shadow y ∈ (50,60).
        assert_px_close(read_px(&mut surface, 37, 55), [0, 0, 0, 255], 2, "shadow on at 0.25");
    }

    // ── tile-boundary continuity (CropRect: None + AABB padding) ─────────

    #[test]
    fn shadow_is_continuous_across_a_tile_boundary() {
        // Shadowed rect straddling the x = 512 tile seam: rect (470,100)
        // 100×100, shadow radius 16 (σ 8), no offset. The shadow band above
        // the top edge must read the SAME value on both sides of the seam —
        // adjacent world pixels (511.5, 90.5) in tile (0,0) and (512.5, 90.5)
        // in tile (1,0).
        let mut pool = ShapesPool::new();
        let mut s = filled_rect(470.0, 100.0, 100.0, 100.0, RED);
        s.effects = vec![drop_shadow(BLACK, (0.0, 0.0), 16.0, 0.0)];
        pool.upsert(s);

        let vp = test_viewport();
        let mut t0 = tile_surface(&pool, (0, 0), &vp);
        let mut t1 = tile_surface(&pool, (1, 0), &vp);
        // d = 9.5 above the edge → Φ(−9.5/8) ≈ 0.118 → α ≈ 30.
        let a = read_px(&mut t0, 511, 90);
        let b = read_px(&mut t1, 0, 90);
        assert!(a[3] > 15, "tile 0 lost the shadow at the seam: {a:?}");
        assert!(b[3] > 15, "tile 1 lost the shadow at the seam: {b:?}");
        for c in 0..4 {
            let d = (a[c] as i16 - b[c] as i16).abs();
            assert!(d <= 3, "seam discontinuity on channel {c}: {a:?} vs {b:?}");
        }
    }

    // ── step 1b: painted-reach cull (paint-side twin) ─────────────────────

    #[test]
    fn painted_reach_unculls_stroke_and_shadow_overhang() {
        // Both shapes' BODIES miss tile (0,0) entirely — only their painted
        // reach (outside stroke band / offset shadow) crosses back into it.
        // Pre-C.1 the body-rect cull skipped them (the KNOWN CULLING GAP).
        let mut pool = ShapesPool::new();
        // Body at x ∈ [516, 616]; outside stroke w=8 → band x ∈ [508, 516].
        let mut stroked = filled_rect(516.0, 100.0, 100.0, 100.0, 0);
        stroked.strokes = vec![solid_stroke(RED, 8.0, StrokePosition::Outside)];
        pool.upsert(stroked);
        // Body at x ∈ [530, 630]; shadow offset (−30,0) → x ∈ [500, 600].
        let mut shadowed = filled_rect(530.0, 300.0, 100.0, 100.0, RED);
        shadowed.id = 2;
        shadowed.effects = vec![drop_shadow(BLACK, (-30.0, 0.0), 0.0, 0.0)];
        pool.upsert(shadowed);

        let mut surface = tile_surface(&pool, (0, 0), &test_viewport());
        assert_px_close(read_px(&mut surface, 510, 150), [255, 0, 0, 255], 2, "stroke overhang");
        assert_px_close(read_px(&mut surface, 505, 350), [0, 0, 0, 255], 2, "shadow overhang");
    }

    // ── step 1b: painted_outset (the shared reach function) ──────────────

    #[test]
    fn painted_outset_matches_the_engine_formulas() {
        // Effect padding (engine getEffectPadding): radius + spread +
        // max(|off.x|, |off.y|). The task's hand-pinned case: 10×10 rect,
        // dropShadow r=8 offset (0,4) spread 2 → 8 + 2 + 4 = 14, and the
        // world AABB widens to (86, 86, 38, 38) for a shape at (100,100).
        let mut s = filled_rect(100.0, 100.0, 10.0, 10.0, RED);
        s.effects = vec![drop_shadow(BLACK, (0.0, 4.0), 8.0, 2.0)];
        assert_eq!(painted_outset(&s), 14.0);
        let mut pool = ShapesPool::new();
        pool.upsert(s);
        let aabb = pool
            .world_aabb(1, &Modifiers::new())
            .unwrap()
            .outset(14.0);
        assert_eq!((aabb.x, aabb.y, aabb.w, aabb.h), (86.0, 86.0, 38.0, 38.0));

        // Blur pads too (engine formula iterates ALL visible effects).
        let mut s = filled_rect(0.0, 0.0, 10.0, 10.0, RED);
        s.effects = vec![layer_blur(10.0)];
        assert_eq!(painted_outset(&s), 10.0);

        // Stroke outset (engine getNodeStrokeOutset): inside → 0,
        // center → w/2, outside → w; max over VISIBLE strokes.
        let mut s = filled_rect(0.0, 0.0, 10.0, 10.0, RED);
        s.strokes = vec![solid_stroke(RED, 6.0, StrokePosition::Inside)];
        assert_eq!(painted_outset(&s), 0.0);
        s.strokes = vec![solid_stroke(RED, 6.0, StrokePosition::Center)];
        assert_eq!(painted_outset(&s), 3.0);
        s.strokes = vec![solid_stroke(RED, 6.0, StrokePosition::Outside)];
        assert_eq!(painted_outset(&s), 6.0);
        let mut hidden = solid_stroke(RED, 50.0, StrokePosition::Outside);
        hidden.visible = false;
        s.strokes = vec![hidden, solid_stroke(RED, 6.0, StrokePosition::Center)];
        assert_eq!(painted_outset(&s), 3.0);

        // Stroke outset + effect padding SUM (engine parity — bounds.ts
        // getNodeRotatedVisualBounds line 163): the shadow of a stroke ring
        // reaches stroke_outset + offset + radius + spread past the box, so
        // max(20, 14) = 20 would under-cover the band at 20 + 14 = 34.
        let mut s = filled_rect(0.0, 0.0, 10.0, 10.0, RED);
        s.strokes = vec![solid_stroke(RED, 20.0, StrokePosition::Outside)];
        s.effects = vec![drop_shadow(BLACK, (0.0, 4.0), 8.0, 2.0)];
        assert_eq!(painted_outset(&s), 34.0);
    }

    #[test]
    fn painted_outset_covers_arrowhead_reach() {
        // Arrow with a head + a visible stroke → at least ARROWHEAD_LENGTH
        // (the wings/dots draw past the polyline bbox — the documented
        // culling gap, closed in C.1 step 1b).
        let mut s = filled_rect(0.0, 0.0, 100.0, 0.0, 0);
        s.kind = Kind::Arrow;
        s.points = Some(PointsData {
            start_arrowhead: ArrowheadKind::None,
            end_arrowhead: ArrowheadKind::Arrow,
            points: vec![(0.0, 0.0), (100.0, 0.0)],
        });
        s.strokes = vec![solid_stroke(RED, 2.0, StrokePosition::Center)];
        assert_eq!(painted_outset(&s), ARROWHEAD_LENGTH);

        // No visible stroke → heads never paint → no arrowhead reach.
        let mut bare = s.clone();
        bare.strokes.clear();
        assert_eq!(painted_outset(&bare), 0.0);

        // No heads → just the stroke band.
        let mut headless = s.clone();
        headless.points.as_mut().unwrap().end_arrowhead = ArrowheadKind::None;
        assert_eq!(painted_outset(&headless), 1.0);
    }

    #[test]
    fn stroke_ring_shadow_band_is_not_culled_by_a_max_reach() {
        // Stroke-only rect (NO fill): outside stroke w=8 → right ring band at
        // x ∈ [488, 496]; dropShadow offset (20,0) r=0 spread 0 translates it
        // to x ∈ [508, 516] — up to stroke_outset + offset = 28 past the box
        // edge (488). The former max(8, 20) = 20 reach pinned the outset AABB
        // at 488 + 20 = 508 < 512, silently culling the shape from tile (1,0)
        // and clipping the band's outer region. The engine-parity SUM (28)
        // schedules it.
        let mut pool = ShapesPool::new();
        let mut s = filled_rect(388.0, 100.0, 100.0, 100.0, 0);
        s.strokes = vec![solid_stroke(0xFFFFFFFF, 8.0, StrokePosition::Outside)];
        s.effects = vec![drop_shadow(BLACK, (20.0, 0.0), 0.0, 0.0)];
        assert_eq!(painted_outset(&s), 28.0);
        pool.upsert(s);

        // World (514.5, 150.5): inside the band's OUTER region (+26 past the
        // box edge, between the old +20 reach and the true +28), inside
        // tile (1,0). Under the max it read transparent.
        let mut surface = tile_surface(&pool, (1, 0), &test_viewport());
        assert_px_close(read_px(&mut surface, 2, 150), [0, 0, 0, 255], 2, "outer band paints");
    }

    // ── golden: composite effects scene ──────────────────────────────────

    fn golden_path() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("golden")
            .join("effects_paint.png")
    }

    /// Composite scene covering every C.1 surface: Figma-σ shadow, geometric
    /// rrect spread, ellipse spread, stroke-ring shadow, layer blur, blurred
    /// container with a protruding child, path-kind dilate spread, and the
    /// two-shadow array order. All within tile (0,0) at scale 1.
    fn build_effects_scene() -> ShapesPool {
        let mut pool = ShapesPool::new();

        let mut a = filled_rect(30.0, 30.0, 100.0, 80.0, 0xFFFFFFFF);
        a.id = 1;
        a.effects = vec![drop_shadow(0x0000007F, (0.0, 4.0), 8.0, 0.0)];
        pool.upsert(a);

        let mut b = filled_rect(200.0, 40.0, 100.0, 80.0, RED);
        b.id = 2;
        b.corner_radius = [10.0; 4];
        b.effects = vec![drop_shadow(BLACK, (10.0, 10.0), 0.0, 6.0)];
        pool.upsert(b);

        let mut c = filled_rect(360.0, 40.0, 100.0, 80.0, 0x33CC66FF);
        c.id = 3;
        c.kind = Kind::Ellipse;
        c.effects = vec![drop_shadow(BLACK, (0.0, 6.0), 4.0, 6.0)];
        pool.upsert(c);

        let mut d = filled_rect(40.0, 200.0, 100.0, 80.0, 0);
        d.id = 4;
        d.strokes = vec![solid_stroke(0x0D99FFFF, 6.0, StrokePosition::Center)];
        d.effects = vec![drop_shadow(BLACK, (8.0, 8.0), 4.0, 0.0)];
        pool.upsert(d);

        let mut e = filled_rect(220.0, 200.0, 100.0, 80.0, RED);
        e.id = 5;
        e.effects = vec![layer_blur(8.0)];
        pool.upsert(e);

        let mut f = filled_rect(360.0, 200.0, 80.0, 80.0, 0xE8E8E8FF);
        f.id = 6;
        f.kind = Kind::Frame;
        f.effects = vec![layer_blur(6.0)];
        pool.upsert(f);
        let mut child = filled_rect(60.0, 20.0, 50.0, 40.0, 0x0D99FFFF);
        child.id = 7;
        child.parent = 6;
        pool.upsert(child);

        let square = SubPath {
            closed: true,
            vertices: [(0.0, 0.0), (80.0, 0.0), (80.0, 80.0), (0.0, 80.0)]
                .iter()
                .map(|&(x, y)| PathVertex {
                    x,
                    y,
                    handle_in: None,
                    handle_out: None,
                    vertex_type: VertexType::Straight,
                })
                .collect(),
        };
        let mut g = filled_rect(60.0, 360.0, 80.0, 80.0, 0xFFAA00FF);
        g.id = 8;
        g.kind = Kind::Path;
        g.path = Some(PathData {
            fill_rule: FillRule::NonZero,
            sub_paths: vec![square],
        });
        g.effects = vec![drop_shadow(BLACK, (6.0, 6.0), 0.0, 6.0)];
        pool.upsert(g);

        let mut h = filled_rect(240.0, 360.0, 80.0, 80.0, 0xFFFFFFFF);
        h.id = 9;
        h.effects = vec![
            drop_shadow(0x0000FFFF, (90.0, 0.0), 0.0, 0.0),
            drop_shadow(0x00FF00FF, (45.0, 0.0), 0.0, 0.0),
        ];
        pool.upsert(h);

        pool
    }

    #[test]
    fn effects_scene_matches_golden() {
        let pool = build_effects_scene();
        let mut surface = tile_surface(&pool, (0, 0), &test_viewport());
        let image = surface.image_snapshot();
        let png = image
            .encode(None, EncodedImageFormat::PNG, None)
            .expect("png")
            .as_bytes()
            .to_vec();

        let path = golden_path();
        if golden_update_requested() {
            std::fs::create_dir_all(path.parent().unwrap()).expect("create golden dir");
            std::fs::write(&path, &png).expect("write golden");
            eprintln!("effects_scene_matches_golden: wrote baseline to {}", path.display());
            return;
        }
        // A missing golden FAILS (it is committed); regenerate explicitly with
        // UPDATE_GOLDEN=1 — never silently.
        assert!(
            path.exists(),
            "missing golden {} — run with UPDATE_GOLDEN=1 to (re)generate",
            path.display()
        );
        let expected = std::fs::read(&path).expect("read golden");
        assert_image_close(&png, &expected, 2, 0.01);
    }
}
