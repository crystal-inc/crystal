//! Drop shadows (C.1): the spread-adjusted silhouette filled with the effect
//! color under a Gaussian image filter, painted UNDER the body. See the
//! `effects` module doc for the SIGMA / SPREAD / STROKE-ONLY / EFFECT-ORDER
//! provenance notes that govern this file.

use crate::render::strokes::stroke_outline;
use crate::scene::paint_data::PointsData;

use skia_safe::{image_filters, Canvas, Contains, Paint, PaintStyle, Path, PathOp, RRect, Rect};

use crate::render::geometry::{
    body_is_stroke_only, budgeted_corner_radii, ellipse_path, rounded_rect_path, silhouette,
    silhouette_is_closed,
};
use crate::render::paints::{apply_user_blend, unpack_color4f};
use crate::scene::modifiers::EffectiveLocal;
use crate::scene::paint_data::{BlendMode, EffectKind, Fill, Paint as FillPaint, StrokePosition};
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

#[cfg(not(feature = "blood"))]
fn shadow_box(eff: &EffectiveLocal, spread: f32) -> Option<(f32, f32, [f32; 4])> {
    let w = eff.w + 2.0 * spread;
    let h = eff.h + 2.0 * spread;
    if w <= 0.0 || h <= 0.0 {
        return None;
    }
    let radii = eff
        .corner_radius
        .map(|r| if r > 0.0 { (r + spread).max(0.0) } else { 0.0 });
    Some((w, h, radii))
}

#[cfg(feature = "blood")]
unsafe extern "C" {
    fn crystal_paint_grow_shadow_box(
        width: f32,
        height: f32,
        spread: f32,
        radii: *mut f32,
        radii_len: usize,
        w: *mut f32,
        h: *mut f32,
    ) -> bool;
}

#[cfg(feature = "blood")]
fn shadow_box(eff: &EffectiveLocal, spread: f32) -> Option<(f32, f32, [f32; 4])> {
    let mut w = 0.0;
    let mut h = 0.0;
    let mut radii = eff.corner_radius;
    // SAFETY: outputs are initialized and disjoint, and the radii buffer spans its length.
    let present = crate::blood::checked(|| unsafe {
        crystal_paint_grow_shadow_box(
            eff.w,
            eff.h,
            spread,
            radii.as_mut_ptr(),
            radii.len(),
            &mut w,
            &mut h,
        )
    });
    present.then_some((w, h, radii))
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
                let (w, h, radii) = shadow_box(eff, spread)?;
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
                let (w, h, _) = shadow_box(eff, spread)?;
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

/// The pixels a clip leaves whole. `None` when it may cut any of them: only a plain
/// rectangle is certain to cover no more than the outermost ones in part.
fn whole_pixels(canvas: &Canvas) -> Option<Rect> {
    let clip = canvas
        .device_clip_bounds()
        .filter(|_| canvas.is_clip_rect())?;
    Some(Rect::from(clip).with_inset((1.0, 1.0))).filter(|whole| !whole.is_empty())
}

/// The part of a box that its own body covers completely, so that no shadow under it is
/// ever seen. Empty unless the body is certain to be opaque there.
fn hidden_by_body(canvas: &Canvas, shape: &Shape, eff: &EffectiveLocal, opacity: f32) -> Rect {
    let opaque = |fill: &Fill| {
        fill.visible
            && fill.opacity >= 1.0
            && fill.blend_mode == BlendMode::Normal
            && matches!(fill.paint, FillPaint::Solid { rgba } if rgba & 0xff == 0xff)
    };
    let shadow = |kind| matches!(kind, EffectKind::DropShadow | EffectKind::InnerShadow);
    let covers = matches!(shape.kind, Kind::Rect | Kind::Frame)
        && opacity >= 1.0
        && matches!(shape.blend_mode, BlendMode::PassThrough | BlendMode::Normal)
        && shape.fills.iter().any(opaque)
        // Any other effect may read or move what lies under the body.
        && shape.effects.iter().all(|effect| !effect.visible || shadow(effect.kind));
    let to_device = canvas.local_to_device_as_3x3();
    let (true, Some(inverse), Some(whole)) = (covers, to_device.invert(), whole_pixels(canvas))
    else {
        return Rect::default();
    };
    // The square inside the largest corner, and a pixel and a half for soft edges.
    let corner = budgeted_corner_radii(eff.w, eff.h, eff.corner_radius)
        .into_iter()
        .fold(0.0, f32::max);
    let square = corner * (1.0 - std::f32::consts::FRAC_1_SQRT_2);
    let x = square + 1.5 * (inverse.scale_x().abs() + inverse.skew_x().abs());
    let y = square + 1.5 * (inverse.scale_y().abs() + inverse.skew_y().abs());
    if 2.0 * x >= eff.w || 2.0 * y >= eff.h {
        return Rect::default();
    }
    let mut hidden = Rect::new(x, y, eff.w - x, eff.h - y);
    // Where a clip cuts a pixel it cuts the body too, and the shadow is seen beside it.
    let kept = if to_device.rect_stays_rect() {
        hidden.intersect(inverse.map_rect(whole).0)
    } else {
        whole.contains(to_device.map_rect(hidden).0)
    };
    if kept {
        hidden
    } else {
        Rect::default()
    }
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
                let on_cpu = canvas.recording_context().is_none();
                // A recording knows neither the scale nor the clip it is drawn with.
                let hidden = if on_cpu {
                    Rect::default()
                } else {
                    hidden_by_body(canvas, shape, eff, world_opacity)
                        .with_offset((-effect.offset.0, -effect.offset.1))
                };
                canvas.save();
                canvas.translate(effect.offset);
                if (on_cpu && mask_holds_sigma(canvas, sigma))
                    || !draw_wide_shadow(canvas, rrect, sigma, &paint, hidden)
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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::scene::paint_data::Effect;

    fn effect(kind: EffectKind) -> Effect {
        Effect {
            program: None,
            kind,
            blend_mode: BlendMode::Normal,
            visible: true,
            rgba: 0x10204080,
            offset: (5., 11.),
            radius: 18.,
            spread: 3.,
        }
    }

    fn card(corner_radius: [f32; 4]) -> (Shape, EffectiveLocal) {
        let shape = Shape {
            kind: Kind::Frame,
            w: 150.,
            h: 96.,
            corner_radius,
            fills: vec![Fill {
                visible: true,
                opacity: 1.,
                blend_mode: BlendMode::Normal,
                paint: FillPaint::Solid { rgba: 0xF4E8D0FF },
            }],
            effects: vec![effect(EffectKind::DropShadow)],
            ..Shape::default()
        };
        let eff = EffectiveLocal::from_shape(&shape);
        (shape, eff)
    }

    #[test]
    fn only_an_opaque_body_hides_its_shadow() {
        let mut surface = skia_safe::surfaces::raster_n32_premul((400, 300)).unwrap();
        let canvas = surface.canvas();
        canvas.translate((20., 20.));
        canvas.scale((2., 2.));
        let hidden = |canvas: &Canvas, change: &dyn Fn(&mut Shape), opacity: f32| {
            let (mut shape, eff) = card([10., 0., 0., 0.]);
            change(&mut shape);
            hidden_by_body(canvas, &shape, &eff, opacity)
        };
        let seen = hidden(canvas, &|_| {}, 1.);
        // One and a half pixels at scale 2, and the square inside the corner.
        assert!((seen.left - 3.679).abs() < 1e-2 && (seen.bottom - 92.321).abs() < 1e-2);
        assert!(hidden(canvas, &|_| {}, 0.99).is_empty());
        let shows: [&dyn Fn(&mut Shape); 7] = [
            &|s| s.fills[0].visible = false,
            &|s| s.fills[0].opacity = 0.99,
            &|s| s.fills[0].blend_mode = BlendMode::Multiply,
            &|s| s.fills[0].paint = FillPaint::Solid { rgba: 0xF4E8D0FE },
            &|s| s.blend_mode = BlendMode::Multiply,
            &|s| s.effects.push(effect(EffectKind::BackgroundBlur)),
            &|s| s.kind = Kind::Ellipse,
        ];
        for (i, change) in shows.into_iter().enumerate() {
            assert!(hidden(canvas, change, 1.).is_empty(), "case {i}");
        }
    }

    /// The same picture, whether the shadow is drawn under its body or not.
    #[cfg(all(target_os = "macos", feature = "metal"))]
    #[test]
    fn the_part_left_empty_is_never_seen() {
        const SIDE: i32 = 512;
        let Some((mut ctx, mut screen)) = crate::platform::metal::offscreen_pair(SIDE, SIDE) else {
            return;
        };
        // Between two pixels on every side, and across the box unless it is small.
        let soft = Rect::new(150.4, 180.7, 330.6, 300.3);
        let mut picture = |(clip, angle, scale): (Option<f32>, f32, f32),
                           (shape, eff): &(Shape, EffectiveLocal),
                           body,
                           all| {
            let canvas = screen.canvas();
            canvas.clear(skia_safe::Color::from_rgb(200, 210, 190));
            canvas.save();
            if let Some(radius) = clip {
                let clip = RRect::new_rect_xy(soft, radius, radius);
                canvas.clip_rrect(clip, None, true);
            }
            canvas.translate((SIDE as f32 / 2. + 0.3, SIDE as f32 / 2. - 0.2));
            canvas.rotate(angle, None);
            canvas.scale((scale, scale));
            canvas.translate((-eff.w / 2., -eff.h / 2.));
            if all {
                // A body that is a hair from opaque hides nothing.
                let mut seen = shape.clone();
                seen.fills[0].opacity = 0.9999;
                draw_drop_shadows(canvas, &seen, eff, 1.);
            } else {
                draw_drop_shadows(canvas, shape, eff, 1.);
            }
            if body {
                let mut paint = Paint::new(unpack_color4f(0xF4E8D0FF), None);
                paint.set_anti_alias(true);
                let radii = eff.corner_radius;
                canvas.draw_path(&rounded_rect_path(eff.w, eff.h, radii, 0.), &paint);
            }
            canvas.restore();
            let _ = ctx.flush_and_submit();
            let info = skia_safe::ImageInfo::new(
                (SIDE, SIDE),
                skia_safe::ColorType::RGBA8888,
                skia_safe::AlphaType::Premul,
                None,
            );
            let mut bytes = vec![0u8; (SIDE * SIDE * 4) as usize];
            assert!(screen.read_pixels(&info, &mut bytes, SIDE as usize * 4, (0, 0)));
            bytes
        };
        for radii in [[0.; 4], [12.; 4], [48.; 4], [30., 0., 4., 9.]] {
            let card = card(radii);
            for view in [
                (None, 0., 1.),
                (None, 0., 0.37),
                (None, 0., 2.9),
                (None, 23., 1.4),
                (Some(0.), 0., 1.),
                (Some(0.), 0., 0.37),
                (Some(0.), 0., 2.9),
                (Some(0.), 23., 1.4),
                (Some(40.), 0., 1.),
                (Some(40.), 0., 2.9),
                (Some(40.), 23., 1.4),
            ] {
                let mut draw = |body, all| picture(view, &card, body, all);
                let left_out = match view {
                    (None, ..) => true,
                    (Some(radius), angle, _) => radius == 0. && angle == 0.,
                };
                assert_eq!(
                    draw(false, false) != draw(false, true),
                    left_out,
                    "corners {radii:?}, clip, angle and scale {view:?}: a part left out"
                );
                assert!(
                    draw(true, false) == draw(true, true),
                    "corners {radii:?}, clip, angle and scale {view:?}"
                );
            }
        }
    }
}
