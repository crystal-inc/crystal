//! Drop shadows (C.1): the spread-adjusted silhouette filled with the effect
//! color under a Gaussian image filter, painted UNDER the body. See the
//! `effects` module doc for the SIGMA / SPREAD / STROKE-ONLY / EFFECT-ORDER
//! provenance notes that govern this file.

use skia_safe::{image_filters, Canvas, Paint, PaintStyle, Path, PathBuilder, PathOp};

use crate::render::geometry::{ellipse_path, rounded_rect_path, silhouette};
use crate::render::paints::unpack_color4f;
use crate::render::strokes::silhouette_is_closed;
use crate::scene::modifiers::EffectiveLocal;
use crate::scene::paint_data::{EffectKind, StrokePosition};
use crate::scene::shape::{Kind, Shape};

use super::shadow_sigma;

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
            // Instance (C.7) is grouped with the rect family for exhaustiveness;
            // it carries no own fills/effects on the wire, so this arm is dead
            // for it (the `has_visible_fill` guard is false).
            Kind::Rect
            | Kind::Frame
            | Kind::Section
            | Kind::Image
            | Kind::Slice
            | Kind::Instance => {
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
            // fallback (the ONLY dilate route, see the module D3 note). Text
            // (phase 5) has no fill silhouette, so `silhouette` returns None and
            // this short-circuits to None — no fill shadow.
            Kind::Path | Kind::Text => Some(ShadowGeometry::Morphology(silhouette(shape, eff)?, spread)),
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
/// module EFFECT ORDER note). InnerShadow paints in its own pass
/// (`draw_inner_shadows`, OVER the body); blur/backgroundBlur are not
/// shadows and are handled elsewhere.
///
/// Opacity chain: shadow alpha = effect color's packed alpha × the
/// accumulated `world_opacity` — the same ancestor chain fills use (TS: the
/// shadow container is a child of the node container, so PixiJS multiplies
/// the node's alpha onto it).
pub fn draw_drop_shadows(canvas: &Canvas, shape: &Shape, eff: &EffectiveLocal, world_opacity: f32) {
    for effect in &shape.effects {
        if !effect.visible || effect.kind != EffectKind::DropShadow {
            continue; // InnerShadow → its own over-body pass; blur kinds are not shadows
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
        // PAINT BREAKDOWN: one drop-shadow filter pass drawn.
        crate::metrics::with_paint(|p| p.drop_shadows = p.drop_shadows.saturating_add(1));
        // METRICS (8d.1): no longer bumped here. `effect_rebakes` now counts ACTUAL
        // snapshot re-BAKES in the effect-leaf cache pre-pass (`engine::bake_effect_
        // leaves`), not every live filter build. A leaf painted live here is either
        // ineligible to cache (container / image / text / over the 4096² cap /
        // gesturing) or a variant-snapshot bake — neither is a cache re-bake, so it
        // must not inflate the counter the cache is measured against.
    }
}
