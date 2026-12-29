//! Drop shadows (C.1): the spread-adjusted silhouette filled with the effect
//! color under a Gaussian image filter, painted UNDER the body. See the
//! `effects` module doc for the SIGMA / SPREAD / STROKE-ONLY / EFFECT-ORDER
//! provenance notes that govern this file.

use crate::render::strokes::stroke_outline;
use crate::scene::paint_data::PointsData;

use skia_safe::{image_filters, Canvas, Paint, PaintStyle, Path, PathOp, RRect, Rect};

use crate::render::geometry::{
    body_is_stroke_only, budgeted_corner_radii, ellipse_path, rounded_rect_path, silhouette,
    silhouette_is_closed,
};
use crate::render::paints::{apply_user_blend, unpack_color4f};
use crate::scene::modifiers::EffectiveLocal;
use crate::scene::paint_data::{EffectKind, StrokePosition};
use crate::scene::shape::{Kind, Shape};

use super::blur::{apply_mask_blur, gaussian_image_filter, mask_holds_sigma};
use super::shadow_sigma;
use super::wide_shadow::draw_wide_shadow;

/// The geometry a drop shadow is cast from, with the D3 spread route decided
/// per kind family.
enum ShadowGeometry {
    /// Plain rect / circular-rrect caster (NO squircle smoothing): drawn via
    /// `draw_rrect` + a NORMAL blur MASK filter. Ganesh serves this with the
    /// analytic nine-patch `GrRRectBlurEffect` (no offscreen mask, profile
    /// texture cached in the resource cache) whenever the view matrix is
    /// scale-translate and the corners are simple-circular, and falls back
    /// internally (still correct) for rotation / huge σ / mixed radii. The
    /// old image-filter route rasterized a silhouette offscreen and gaussian-
    /// blurred the bitmap for EVERY shadow (measured ~12× a plain fill on
    /// dense fields); the mask route deletes that for the dominant caster
    /// class (the mainstream-tool/Skia analytic-shadow model; see madebyevan.com's
    /// fast rounded-rectangle shadows; Skia implements the same idea).
    MaskRRect(RRect),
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
    // Line/arrow suppress fills entirely (B.5: stroke-only kinds), so any
    // fill data they carry casts nothing.
    let has_visible_fill =
        !body_is_stroke_only(&shape.kind) && shape.fills.iter().any(|f| f.visible);

    if has_visible_fill {
        return match shape.kind {
            // Instance (C.7) is grouped with the rect family for exhaustiveness;
            // it carries no own fills/effects on the wire, so this arm is dead
            // for it (the `has_visible_fill` guard is false). Group (body-less
            // pass-through) likewise carries no fills: same dead-but-exhaustive
            // arm.
            Kind::Rect
            | Kind::Frame
            | Kind::Section
            | Kind::Image
            | Kind::Slice
            | Kind::Instance
            | Kind::Group => {
                let w = eff.w + 2.0 * spread;
                let h = eff.h + 2.0 * spread;
                if w <= 0.0 || h <= 0.0 {
                    return None; // negative spread swallowed the whole shape
                }
                // CSS box-shadow corner rule: rounded
                // corners grow by the spread, sharp corners stay sharp. The
                // grown radii go through the normal corner budget
                // inside `rounded_rect_path`, against the OUTSET box.
                let radii =
                    eff.corner_radius
                        .map(|r| if r > 0.0 { (r + spread).max(0.0) } else { 0.0 });
                if shape.corner_smoothing <= 0.0 {
                    // Mask-filter fast path (see the variant doc). Same corner
                    // budget rounded_rect_path applies, same outset box.
                    let budgeted = budgeted_corner_radii(w, h, radii);
                    let rect = Rect::new(-spread, -spread, w - spread, h - spread);
                    let pts: [skia_safe::Point; 4] = [
                        (budgeted[0], budgeted[0]).into(),
                        (budgeted[1], budgeted[1]).into(),
                        (budgeted[2], budgeted[2]).into(),
                        (budgeted[3], budgeted[3]).into(),
                    ];
                    return Some(ShadowGeometry::MaskRRect(RRect::new_rect_radii(rect, &pts)));
                }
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
            // Arbitrary beziers have no closed-form offset: morphology
            // fallback (the ONLY dilate route, see the module D3 note). Text
            // (phase 5) has no fill silhouette, so `silhouette` returns None and
            // this short-circuits to None: no fill shadow.
            // Polygon / star (task 4.3) have arbitrary bezier contours like a
            // path: same morphology dilate route (no closed-form offset).
            Kind::Path | Kind::Text | Kind::Polygon | Kind::Star => {
                Some(ShadowGeometry::Morphology(silhouette(shape, eff)?, spread))
            }
            Kind::Line | Kind::Arrow => unreachable!("fills suppressed on stroke-only kinds"),
        };
    }

    // No visible fill → shadow the stroke geometry (re-baseline; v1: widest
    // visible stroke only; see the module STROKE-ONLY note).
    let widest = shape
        .strokes
        .iter()
        .filter(|s| s.visible && s.width > 0.0)
        .max_by(|a, b| a.width.total_cmp(&b.width))?;
    let base = silhouette(shape, eff)?;
    // Spread thickens the ring by `spread` on each side (the ring is
    // thickened by 2·spread).
    let ring_width = widest.width + 2.0 * spread;
    if ring_width <= 0.0 {
        return None;
    }
    // Open contours degrade inside/outside to center: same rule as the
    // stroke pass itself (matrix §3).
    let position = if silhouette_is_closed(shape) {
        widest.position
    } else {
        StrokePosition::Center
    };
    let ring = match position {
        StrokePosition::Center => stroke_fill_path(&base, ring_width, shape.points.as_ref())?,
        // Same construction as the stroke pass's clip/erase routes, but as
        // path ops so the result is a fillable silhouette: a doubled-width
        // band intersected with (inside) / subtracted by (outside) the body.
        StrokePosition::Inside => stroke_fill_path(&base, 2.0 * ring_width, shape.points.as_ref())?
            .op(&base, PathOp::Intersect)?,
        StrokePosition::Outside => {
            stroke_fill_path(&base, 2.0 * ring_width, shape.points.as_ref())?
                .op(&base, PathOp::Difference)?
        }
    };
    Some(ShadowGeometry::Geometric(ring))
}

/// The fill path of `path` stroked at `width` (centered): Skia's
/// `fill_path_with_paint`. `None` when Skia reports a hairline (nothing
/// fillable at this width).
fn stroke_fill_path(path: &Path, width: f32, endpoints: Option<&PointsData>) -> Option<Path> {
    let mut paint = Paint::default();
    paint.set_style(PaintStyle::Stroke);
    paint.set_stroke_width(width);
    stroke_outline(path, &paint, endpoints)
}

/// Draw every VISIBLE dropShadow of `shape` into `canvas` (whose matrix
/// already carries the tile transform AND the shape's world matrix), in LOCAL
/// space, UNDER the body: the caller invokes this BEFORE fills/strokes.
/// Shadows paint in ARRAY order, bottom-most first (TS parity; see the
/// module EFFECT ORDER note). InnerShadow paints in its own pass
/// (`draw_inner_shadows`, OVER the body); blur/backgroundBlur are not
/// shadows and are handled elsewhere.
///
/// Opacity chain: shadow alpha = effect color's packed alpha × the
/// accumulated `world_opacity`, the same ancestor chain fills use.
pub fn draw_drop_shadows(canvas: &Canvas, shape: &Shape, eff: &EffectiveLocal, world_opacity: f32) {
    for effect in &shape.effects {
        if !effect.visible || effect.kind != EffectKind::DropShadow {
            continue; // InnerShadow → its own over-body pass; blur kinds are not shadows
        }
        let Some(geometry) = shadow_geometry(shape, eff, effect.spread) else {
            continue;
        };
        let (path, morphology) = match geometry {
            // On the GPU the Gaussian of the box is evaluated per pixel
            // (`wide_shadow`): nothing is stored, so a new scale, position or
            // angle costs the same as an old one. Skia's mask filter blurs a
            // picture of the box instead. Ganesh shares that picture between
            // equal boxes only while their mapped corner radii are equal to the
            // last bit, which rounding breaks for about half of them, and never
            // when they are rotated.
            // A CPU canvas keeps the mask up to its device limit.
            ShadowGeometry::MaskRRect(rrect) => {
                let mut paint = Paint::new(unpack_color4f(effect.rgba), None);
                paint.set_anti_alias(true);
                apply_user_blend(&mut paint, effect.blend_mode);
                paint.set_alpha_f(paint.alpha_f() * world_opacity);
                let sigma = shadow_sigma(effect.radius);
                canvas.save();
                canvas.translate(effect.offset);
                let on_cpu = canvas.recording_context().is_none();
                if (on_cpu && mask_holds_sigma(canvas, sigma))
                    || !draw_wide_shadow(canvas, rrect, sigma, &paint)
                {
                    if sigma > 0.0 {
                        apply_mask_blur(canvas, &mut paint, sigma);
                    }
                    canvas.draw_rrect(rrect, &paint);
                }
                canvas.restore();
                crate::metrics::with_paint(|p| p.drop_shadows = p.drop_shadows.saturating_add(1));
                crate::metrics::bump_effect_rebakes(1);
                continue;
            }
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
        apply_user_blend(&mut paint, effect.blend_mode);
        paint.set_alpha_f(paint.alpha_f() * world_opacity);
        // Morphology (path-kind spread) runs FIRST, then the Gaussian: the
        // CSS order (spread expands the silhouette the blur sees).
        let filter = if effect.radius > 0.0 {
            let sigma = shadow_sigma(effect.radius);
            gaussian_image_filter(canvas, [sigma; 2], morphology)
        } else {
            morphology
        };
        paint.set_image_filter(filter);

        canvas.save();
        canvas.translate(effect.offset);
        canvas.draw_path(&path, &paint);
        canvas.restore();
        // PAINT BREAKDOWN: one drop-shadow filter pass drawn.
        crate::metrics::with_paint(|p| p.drop_shadows = p.drop_shadows.saturating_add(1));
        // Effects bake INTO tiles (audit BLOK 4 / P4): every live chain build is
        // the re-filter volume `effect_rebakes` now measures (~0 at rest, since a
        // cached tile holds the final pixels and never re-runs the filter).
        crate::metrics::bump_effect_rebakes(1);
    }
}
