//! Inner shadows (C.2): the SVG-filter chain (blurred+offset source-alpha
//! copy → SrcOut inverse tint → optional dilate choke → SrcIn clip), painted
//! OVER the body. See the `effects` module doc for the full chain provenance.

use skia_safe::{
    color_filters, image_filters, BlendMode as SkBlendMode, Canvas, Color, Color4f, ImageFilter,
    Paint, PathBuilder, PathOp,
};

use crate::render::geometry::{body_is_stroke_only, silhouette};
use crate::render::paints::{apply_user_blend, unpack_color4f};
use crate::scene::modifiers::EffectiveLocal;
use crate::scene::paint_data::EffectKind;
use crate::scene::shape::Shape;

use super::shadow_sigma;

#[path = "inner_shadow_shader.rs"]
mod shader;
pub(crate) use shader::warm_inner_shadow_shaders;
use shader::{draw_rect_inner_shadow, draw_rounded_inner_shadow};

/// Draw the zero-spread inner-shadow identity directly as a blurred complement:
///
/// `source * color * (1 - blur(translate(source)))`
///
/// is the same alpha field as a blurred `(outer - translated_source)` clipped
/// back to `source`. The latter is one mask-filter draw; the generic SVG chain
/// below builds four image-filter stages per node. Keep non-zero spread on the
/// generic route because its post-blur morphology is not interchangeable with a
/// geometric hole inset.
fn draw_zero_spread_inner_shadow(
    canvas: &Canvas,
    source: &skia_safe::Path,
    effect: &crate::scene::paint_data::Effect,
    world_opacity: f32,
) -> bool {
    if effect.spread != 0.0 {
        return false;
    }
    if is_empty_inner_shadow(effect) {
        return true;
    }

    let sigma = shadow_sigma(effect.radius);
    // The complement only needs to behave as infinite over the blur kernel
    // sampled by the source clip. Six sigma leaves the finite outer edge below
    // raster precision; the offset allowance also covers a displaced hole.
    let margin = inner_shadow_margin(sigma, effect.offset);
    let outer = source.bounds().with_outset((margin, margin));
    let rounded_source = source.is_rrect().or_else(|| {
        source
            .is_rect()
            .map(|(rect, _, _)| skia_safe::RRect::new_rect(rect))
    });
    // A rounded rectangle with a hole has an exact native primitive. Building
    // a boolean Path discards that geometry and repeats path operations for
    // every tile. Arbitrary/smoothed contours retain their exact fill rule.
    let complement = if rounded_source.is_none() {
        let outer_path = PathBuilder::new().add_rect(outer, None, None).detach();
        let Some(path) = outer_path.op(&source.with_offset(effect.offset), PathOp::Difference)
        else {
            return false;
        };
        Some(path)
    } else {
        None
    };

    let mut paint = Paint::new(unpack_color4f(effect.rgba), None);
    paint.set_anti_alias(true);
    paint.set_alpha_f(paint.alpha_f() * world_opacity);
    apply_user_blend(&mut paint, effect.blend_mode);
    if sigma > 0.0 {
        super::blur::apply_mask_blur(canvas, &mut paint, sigma);
    }

    canvas.save();
    if let Some(rrect) = rounded_source {
        canvas.clip_rrect(rrect, skia_safe::ClipOp::Intersect, true);
        canvas.draw_drrect(
            skia_safe::RRect::new_rect(outer),
            rrect.with_offset(effect.offset),
            &paint,
        );
    } else if let Some(path) = complement {
        canvas.clip_path(source, skia_safe::ClipOp::Intersect, true);
        canvas.draw_path(&path, &paint);
    }
    canvas.restore();
    true
}

/// A zero-spread, unshifted, unblurred hole is exactly its source, so the
/// source intersected with its complement is empty, including its AA edge.
#[cfg(not(feature = "blood"))]
fn is_empty_inner_shadow(effect: &crate::scene::paint_data::Effect) -> bool {
    effect.spread == 0.0 && shadow_sigma(effect.radius) == 0.0 && effect.offset == (0.0, 0.0)
}

#[cfg(not(feature = "blood"))]
fn inner_shadow_margin(sigma: f32, (x, y): (f32, f32)) -> f32 {
    6.0 * sigma + x.abs().max(y.abs()) + 4.0
}

#[cfg(feature = "blood")]
unsafe extern "C" {
    fn crystal_paint_inner_shadow_empty(radius: f32, spread: f32, x: f32, y: f32) -> bool;
    fn crystal_paint_inner_shadow_margin(sigma: f32, x: f32, y: f32) -> f32;
}

#[cfg(feature = "blood")]
fn is_empty_inner_shadow(effect: &crate::scene::paint_data::Effect) -> bool {
    // SAFETY: this export accepts only scalar values.
    crate::blood::checked(|| unsafe {
        crystal_paint_inner_shadow_empty(
            effect.radius,
            effect.spread,
            effect.offset.0,
            effect.offset.1,
        )
    })
}

#[cfg(feature = "blood")]
fn inner_shadow_margin(sigma: f32, (x, y): (f32, f32)) -> f32 {
    // SAFETY: this export accepts only scalar values.
    crate::blood::checked(|| unsafe { crystal_paint_inner_shadow_margin(sigma, x, y) })
}

/// The SVG-filter chain for ONE inner shadow (see the module INNER
/// SHADOW note): blurred+offset white copy of the source alpha → SrcOut
/// inverse tint with the authored color (× `world_opacity`) → optional
/// dilate choke → SrcIn clip to the source. `None` when any stage of the
/// chain fails to build (paint nothing rather than something wrong).
fn inner_shadow_filter(
    effect: &crate::scene::paint_data::Effect,
    world_opacity: f32,
) -> Option<ImageFilter> {
    let sigma = shadow_sigma(effect.radius);
    // 1. Blurred + offset copy of the SOURCE alpha. White is neutral: the
    //    SrcOut stage reads only this copy's alpha.
    let blurred = image_filters::drop_shadow_only(
        effect.offset,
        (sigma, sigma),
        Color::WHITE,
        None,
        None,
        None,
    )?;
    // 2. Inverse-alpha tint: shadow_color × (1 − copy_alpha). The authored
    //    alpha is HONORED here (re-baseline vs TS's hardcoded 0.5), and
    //    world_opacity folds in with float precision (Color4f overload):
    //    NOT into the source paint alpha (see the module note: SrcOut is
    //    non-linear in source alpha).
    let mut tint = unpack_color4f(effect.rgba);
    tint.a *= world_opacity;
    let tinted = image_filters::color_filter(
        color_filters::blend_with_color_space(tint, None, SkBlendMode::SrcOut)?,
        blurred,
        None,
    )?;
    // 3. Spread = CHOKE: dilating the INVERSE contracts the lit area. Only
    //    positive spread chokes (negative is ignored).
    let choked = if effect.spread > 0.0 {
        image_filters::dilate((effect.spread, effect.spread), tinted, None)?
    } else {
        tinted
    };
    // 4. Clip the result to the source silhouette (dst = source via the None
    //    background): inner shadows never paint outside the shape.
    image_filters::blend(SkBlendMode::SrcIn, None, choked, None)
}

/// Draw every VISIBLE innerShadow of `shape` into `canvas` (whose matrix
/// already carries the tile transform AND the shape's world matrix), in LOCAL
/// space, ON TOP of the body; the caller invokes this AFTER fills/strokes
/// AND after the children walk (TS parity: applyEffects.ts appends each
/// innerShadow container via `addChild`, landing after the graphics and after
/// ClipRegion's childContainer; see the module EFFECT ORDER note). Effects
/// paint in ARRAY order, last one top-most.
///
/// The chain consumes the SOURCE's alpha, so the silhouette is drawn fully
/// OPAQUE (white: the filter replaces its color); `world_opacity` rides on
/// the tint color inside `inner_shadow_filter` instead of the paint alpha.
///
/// GEOMETRY: the B.1 fill silhouette, painted regardless of the fill list
/// (TS parity: applyEffects.ts draws the primitive even on an unfilled
/// shape). Line/arrow skip: their silhouette is an OPEN polyline with no
/// interior (B.5: fills are suppressed on stroke-only kinds), and the
/// stroke-ring inner shadow is out of v1 scope like the drop-shadow pass's
/// multi-stroke union.
pub fn draw_inner_shadows(
    canvas: &Canvas,
    shape: &Shape,
    eff: &EffectiveLocal,
    world_opacity: f32,
) {
    if body_is_stroke_only(&shape.kind) {
        return;
    }
    if !shape
        .effects
        .iter()
        .any(|e| e.visible && e.kind == EffectKind::InnerShadow && !is_empty_inner_shadow(e))
    {
        return; // cheap skip before building the silhouette
    }
    let Some(path) = silhouette(shape, eff) else {
        return;
    };
    for effect in &shape.effects {
        if !effect.visible
            || effect.kind != EffectKind::InnerShadow
            || is_empty_inner_shadow(effect)
        {
            continue;
        }
        if draw_rect_inner_shadow(canvas, shape, eff, effect, world_opacity) {
            crate::metrics::with_paint(|p| p.inner_shadows = p.inner_shadows.saturating_add(1));
            crate::metrics::bump_effect_rebakes(1);
            continue;
        }
        if draw_rounded_inner_shadow(canvas, &path, effect, world_opacity)
            || draw_zero_spread_inner_shadow(canvas, &path, effect, world_opacity)
        {
            crate::metrics::with_paint(|p| p.inner_shadows = p.inner_shadows.saturating_add(1));
            crate::metrics::bump_effect_rebakes(1);
            continue;
        }
        let Some(filter) = inner_shadow_filter(effect, world_opacity) else {
            continue;
        };
        let mut paint = Paint::new(Color4f::new(1.0, 1.0, 1.0, 1.0), None);
        paint.set_anti_alias(true);
        apply_user_blend(&mut paint, effect.blend_mode);
        paint.set_image_filter(filter);
        canvas.draw_path(&path, &paint);
        // PAINT BREAKDOWN: one inner-shadow filter pass drawn.
        crate::metrics::with_paint(|p| p.inner_shadows = p.inner_shadows.saturating_add(1));
        // Live chain build = re-filter volume (see the drop-shadow note).
        crate::metrics::bump_effect_rebakes(1);
    }
}

#[cfg(test)]
mod analytic_rect_tests {
    use super::*;
    use crate::scene::paint_data::{BlendMode, Effect};
    use crate::scene::shape::Kind;
    use skia_safe::{surfaces, AlphaType, Color, ColorType, ImageInfo, Matrix, Paint, Path, Rect};

    const W: i32 = 240;
    const H: i32 = 200;

    #[test]
    fn large_inner_shadow_keeps_changing_inside_a_fully_covered_element() {
        let shape = Shape {
            w: 128.0,
            h: 96.0,
            ..Shape::default()
        };
        let eff = EffectiveLocal::from_shape(&shape);
        let mut alphas = Vec::new();
        for (radius, expected_alpha) in [(128.0, 100_u8), (256.0, 142), (512.0, 155)] {
            let mut surface = surfaces::raster_n32_premul((W, H)).unwrap();
            surface.canvas().clear(Color::TRANSPARENT);
            surface.canvas().translate((32.0, 32.0));
            let effect = Effect {
                program: None,
                kind: EffectKind::InnerShadow,
                visible: true,
                blend_mode: BlendMode::Normal,
                rgba: 0x000000A0,
                radius,
                offset: (0.0, 0.0),
                spread: 0.0,
            };
            let current = Shape {
                effects: vec![effect],
                ..shape.clone()
            };
            draw_inner_shadows(surface.canvas(), &current, &eff, 1.0);
            let alpha = pixels(&mut surface)[(80 * W as usize + 96) * 4 + 3];
            // Gaussian convolution at the center: alpha = 160 *
            // (1 - erf(64 / sqrt(2)/sigma) * erf(48 / sqrt(2)/sigma)).
            assert!(
                alpha.abs_diff(expected_alpha) <= 1,
                "radius {radius}: expected center alpha {expected_alpha}, got {alpha}"
            );
            alphas.push(alpha);
        }
        assert!(
            alphas.windows(2).all(|pair| pair[0] < pair[1]),
            "covering the complete element is not a valid Gaussian saturation limit"
        );
    }

    #[test]
    fn rounded_inner_shadow_respects_geometric_and_morphology_boundaries() {
        let mut surface = surfaces::raster_n32_premul((W, H)).unwrap();
        let source = crate::render::geometry::rounded_rect_path(140.0, 110.0, [12.5; 4], 0.0);
        let effect = Effect {
            program: None,
            kind: EffectKind::InnerShadow,
            visible: true,
            blend_mode: BlendMode::Normal,
            rgba: 0x1A284BA0,
            radius: 28.0,
            offset: (3.5, -2.25),
            spread: 0.0,
        };
        assert!(draw_rounded_inner_shadow(
            surface.canvas(),
            &source,
            &effect,
            0.57
        ));
        for excluded in [
            crate::render::geometry::rounded_rect_path(140.0, 110.0, [4.0, 12.5, 19.0, 6.0], 0.0),
            crate::render::geometry::rounded_rect_path(140.0, 110.0, [12.5; 4], 0.6),
            crate::render::geometry::ellipse_path(140.0, 110.0),
        ] {
            assert!(!draw_rounded_inner_shadow(
                surface.canvas(),
                &excluded,
                &effect,
                1.0
            ));
        }
        for spread in [-1.0, 1.0] {
            let changed = Effect {
                spread,
                ..effect.clone()
            };
            assert!(!draw_rounded_inner_shadow(
                surface.canvas(),
                &source,
                &changed,
                1.0
            ));
        }
        let identity = Effect {
            radius: 0.0,
            ..effect.clone()
        };
        assert!(!draw_rounded_inner_shadow(
            surface.canvas(),
            &source,
            &identity,
            1.0
        ));
    }

    #[test]
    fn rounded_inner_shadow_uses_the_contours_actual_local_origin() {
        let source = crate::render::geometry::rounded_rect_path(140.0, 110.0, [12.5; 4], 0.0);
        let effect = Effect {
            program: None,
            kind: EffectKind::InnerShadow,
            visible: true,
            blend_mode: BlendMode::Multiply,
            rgba: 0x1A284BA0,
            radius: 28.0,
            offset: (3.5, -2.25),
            spread: 0.0,
        };
        let mut expected = surfaces::raster_n32_premul((W, H)).unwrap();
        let mut actual = surfaces::raster_n32_premul((W, H)).unwrap();
        for target in [&mut expected, &mut actual] {
            target.canvas().clear(Color::from_rgb(41, 71, 103));
            target.canvas().translate((45.375, 40.625));
        }
        assert!(draw_rounded_inner_shadow(
            expected.canvas(),
            &source,
            &effect,
            0.57
        ));
        actual.canvas().translate((-17.0, -13.0));
        assert!(draw_rounded_inner_shadow(
            actual.canvas(),
            &source.with_offset((17.0, 13.0)),
            &effect,
            0.57
        ));
        assert_eq!(pixels(&mut expected), pixels(&mut actual));
    }

    fn pixels(surface: &mut skia_safe::Surface) -> Vec<u8> {
        let info = ImageInfo::new((W, H), ColorType::RGBA8888, AlphaType::Premul, None);
        let mut pixels = vec![0; W as usize * H as usize * 4];
        assert!(surface.read_pixels(&info, &mut pixels, W as usize * 4, (0, 0)));
        pixels
    }

    fn render_pair_with_matrix(
        effect: &Effect,
        world_opacity: f32,
        matrix: &Matrix,
    ) -> (Vec<u8>, Vec<u8>) {
        let eff = EffectiveLocal {
            x: 0.0,
            y: 0.0,
            w: 140.0,
            h: 110.0,
            rotation: 0.0,
            skew: 0.0,
            flip_horizontal: false,
            corner_radius: [0.0; 4],
        };
        let source = PathBuilder::new()
            .add_rect(Rect::from_wh(eff.w, eff.h), None, None)
            .detach();
        let mut reference = surfaces::raster_n32_premul((W, H)).unwrap();
        let mut analytic = surfaces::raster_n32_premul((W, H)).unwrap();
        for surface in [&mut reference, &mut analytic] {
            surface.canvas().clear(Color::TRANSPARENT);
            surface.canvas().concat(matrix);
            let mut body = Paint::default();
            body.set_color(Color::from_argb(230, 210, 90, 35));
            surface
                .canvas()
                .draw_rect(Rect::from_wh(eff.w, eff.h), &body);
        }

        let filter = inner_shadow_filter(effect, world_opacity).unwrap();
        let mut reference_paint = Paint::new(Color4f::new(1.0, 1.0, 1.0, 1.0), None);
        reference_paint.set_anti_alias(true);
        apply_user_blend(&mut reference_paint, effect.blend_mode);
        reference_paint.set_image_filter(filter);
        reference.canvas().draw_path(&source, &reference_paint);

        let shape = Shape {
            kind: Kind::Rect,
            ..Shape::default()
        };
        assert!(draw_rect_inner_shadow(
            analytic.canvas(),
            &shape,
            &eff,
            effect,
            world_opacity
        ));
        (pixels(&mut reference), pixels(&mut analytic))
    }

    fn render_pair(effect: &Effect, world_opacity: f32) -> (Vec<u8>, Vec<u8>) {
        render_pair_with_matrix(effect, world_opacity, &Matrix::translate((45.0, 40.0)))
    }

    fn parity_error(reference: &[u8], analytic: &[u8]) -> (u8, usize, usize) {
        let mut max_error = 0u8;
        let mut channels_over_two = 0usize;
        let mut total_channels = 0usize;
        for (&expected, &actual) in reference.iter().zip(analytic) {
            let error = expected.abs_diff(actual);
            max_error = max_error.max(error);
            channels_over_two += usize::from(error > 2);
            total_channels += 1;
        }
        (max_error, channels_over_two, total_channels)
    }

    fn render_complement_pair(
        source: &Path,
        effect: &Effect,
        world_opacity: f32,
    ) -> (Vec<u8>, Vec<u8>) {
        let mut reference = surfaces::raster_n32_premul((W, H)).unwrap();
        let mut complement = surfaces::raster_n32_premul((W, H)).unwrap();
        for surface in [&mut reference, &mut complement] {
            surface.canvas().clear(Color::TRANSPARENT);
            surface.canvas().translate((45.0, 40.0));
            let mut body = Paint::default();
            body.set_anti_alias(true);
            body.set_color(Color::from_argb(230, 210, 90, 35));
            surface.canvas().draw_path(source, &body);
        }

        let filter = inner_shadow_filter(effect, world_opacity).unwrap();
        let mut reference_paint = Paint::new(Color4f::new(1.0, 1.0, 1.0, 1.0), None);
        reference_paint.set_anti_alias(true);
        apply_user_blend(&mut reference_paint, effect.blend_mode);
        reference_paint.set_image_filter(filter);
        reference.canvas().draw_path(source, &reference_paint);

        assert!(draw_zero_spread_inner_shadow(
            complement.canvas(),
            source,
            effect,
            world_opacity
        ));
        (pixels(&mut reference), pixels(&mut complement))
    }

    #[test]
    fn zero_spread_unblurred_unshifted_inner_shadow_is_a_noop_for_every_silhouette() {
        let effect = Effect {
            program: None,
            kind: EffectKind::InnerShadow,
            blend_mode: BlendMode::Normal,
            visible: true,
            rgba: 0x1A284BA0,
            offset: (0.0, 0.0),
            radius: 0.0,
            spread: 0.0,
        };
        let paths = [
            crate::render::geometry::rounded_rect_path(140.0, 110.0, [12.5; 4], 0.0),
            crate::render::geometry::rounded_rect_path(140.0, 110.0, [4.0, 12.5, 19.0, 6.0], 0.0),
            crate::render::geometry::rounded_rect_path(140.0, 110.0, [12.5; 4], 0.6),
            crate::render::geometry::ellipse_path(140.0, 110.0),
        ];
        for source in paths {
            for matrix in [
                Matrix::translate((45.375, 40.625)),
                Matrix::translate((120.375, 40.625))
                    * Matrix::rotate_deg(19.0)
                    * Matrix::scale((-0.5, 0.5)),
            ] {
                let mut expected = surfaces::raster_n32_premul((W, H)).unwrap();
                let mut actual = surfaces::raster_n32_premul((W, H)).unwrap();
                for target in [&mut expected, &mut actual] {
                    target.canvas().clear(Color::from_rgb(41, 71, 103));
                    target.canvas().concat(&matrix);
                    let mut paint = Paint::default();
                    paint.set_anti_alias(true);
                    paint.set_color(Color::from_rgb(218, 223, 242));
                    target.canvas().draw_path(&source, &paint);
                }
                assert!(draw_zero_spread_inner_shadow(
                    actual.canvas(),
                    &source,
                    &effect,
                    1.0
                ));
                let before = pixels(&mut expected);
                let after = pixels(&mut actual);
                let max_error = before
                    .iter()
                    .zip(after)
                    .map(|(a, b)| a.abs_diff(b))
                    .max()
                    .unwrap();
                assert_eq!(
                    max_error, 0,
                    "identical source and hole cannot cast an inner shadow"
                );
            }
        }
    }

    #[test]
    fn analytic_rect_zero_blur_without_offset_is_a_noop_at_fractional_placement() {
        let effect = Effect {
            program: None,
            kind: EffectKind::InnerShadow,
            blend_mode: BlendMode::Normal,
            visible: true,
            rgba: 0x1A284BA0,
            offset: (0.0, 0.0),
            radius: 0.0,
            spread: 0.0,
        };
        let shape = Shape {
            w: 140.0,
            h: 110.0,
            ..Shape::default()
        };
        let local = EffectiveLocal::from_shape(&shape);
        let mut fill = Paint::default();
        fill.set_anti_alias(true);
        fill.set_color(Color::WHITE);
        for phase in [0.0, 0.125, 0.375, 0.625, 0.999] {
            for linear in [
                Matrix::new_identity(),
                Matrix::scale((0.5, 0.5)),
                Matrix::scale((-0.5, 0.75)),
                Matrix::rotate_deg(19.0) * Matrix::scale((0.5, 0.5)),
                Matrix::new_all(0.5, 0.3, 0.0, 0.0, 0.75, 0.0, 0.0, 0.0, 1.0),
            ] {
                let mut surface = surfaces::raster_n32_premul((W, H)).unwrap();
                surface.canvas().clear(Color::TRANSPARENT);
                surface
                    .canvas()
                    .concat(&(Matrix::translate((90.0 + phase, 60.0 + phase)) * linear));
                surface
                    .canvas()
                    .draw_rect(Rect::from_wh(local.w, local.h), &fill);
                let before = pixels(&mut surface);
                assert!(draw_rect_inner_shadow(
                    surface.canvas(),
                    &shape,
                    &local,
                    &effect,
                    1.0
                ));
                assert_eq!(parity_error(&before, &pixels(&mut surface)).0, 0,
                    "a silhouette minus the identical unblurred hole is empty, including transformed AA edges");
            }
        }
    }

    #[test]
    fn analytic_rect_preserves_pixel_coverage_for_fractional_unblurred_offsets() {
        let effect = Effect {
            program: None,
            kind: EffectKind::InnerShadow,
            blend_mode: BlendMode::Normal,
            visible: true,
            rgba: 0x1A284BA0,
            offset: (3.5, -2.25),
            radius: 0.0,
            spread: 0.0,
        };
        let (reference, analytic) = render_pair(&effect, 1.0);
        let (max, over_two, _) = parity_error(&reference, &analytic);
        assert!(
            max <= 2 && over_two == 0,
            "zero blur must retain the source mask's pixel coverage: max={max}, over2={over_two}"
        );
    }

    #[test]
    fn analytic_rect_matches_the_filter_chain_across_parameters() {
        let mut max_error = 0u8;
        let mut channels_over_two = 0usize;
        let mut total_channels = 0usize;
        for &(radius, offset, alpha, world_opacity) in &[
            (0.0, (0.0, 0.0), 0xFF, 1.0),
            (2.0, (0.0, 0.0), 0x90, 1.0),
            (6.0, (0.0, 2.0), 0x80, 1.0),
            (8.0, (-5.0, 7.0), 0xCC, 0.65),
            (16.0, (12.0, -9.0), 0x66, 1.0),
            (32.0, (-18.0, 15.0), 0xE0, 0.4),
        ] {
            let effect = Effect {
                program: None,
                kind: EffectKind::InnerShadow,
                blend_mode: BlendMode::Normal,
                visible: true,
                rgba: 0x12345600 | alpha,
                offset,
                radius,
                spread: 0.0,
            };
            let (reference, analytic) = render_pair(&effect, world_opacity);
            let (case_max, case_over_two, case_total) = parity_error(&reference, &analytic);
            max_error = max_error.max(case_max);
            channels_over_two += case_over_two;
            total_channels += case_total;
        }
        let error_fraction = channels_over_two as f64 / total_channels as f64;
        eprintln!(
            "analytic inner-shadow parity: max channel error={max_error}, >2 fraction={error_fraction:.6}"
        );
        assert!(max_error <= 12, "maximum channel error was {max_error}");
        assert!(
            error_fraction <= 0.01,
            "{:.4}% of channels differ by more than 2",
            error_fraction * 100.0
        );
    }

    #[test]
    fn analytic_rect_matches_the_filter_chain_under_canvas_transforms() {
        let effect = Effect {
            program: None,
            kind: EffectKind::InnerShadow,
            blend_mode: BlendMode::Normal,
            visible: true,
            rgba: 0x123456B0,
            offset: (-5.0, 7.0),
            radius: 8.0,
            spread: 0.0,
        };
        let transforms = [
            (
                "scaled",
                Matrix::translate((30.0, 24.0)) * Matrix::scale((1.25, 1.15)),
            ),
            (
                "rotated",
                Matrix::translate((75.0, 25.0)) * Matrix::rotate_deg(17.0),
            ),
            (
                "skewed",
                Matrix::translate((35.0, 35.0))
                    * Matrix::new_all(1.0, 0.22, 0.0, -0.12, 1.0, 0.0, 0.0, 0.0, 1.0),
            ),
            (
                "flipped",
                Matrix::translate((190.0, 35.0)) * Matrix::scale((-1.0, 1.0)),
            ),
        ];

        let mut failures = Vec::new();
        for (name, matrix) in transforms {
            let (reference, analytic) = render_pair_with_matrix(&effect, 0.7, &matrix);
            let (max_error, channels_over_two, total_channels) =
                parity_error(&reference, &analytic);
            let error_fraction = channels_over_two as f64 / total_channels as f64;
            eprintln!(
                "analytic inner-shadow {name} parity: max channel error={max_error}, >2 fraction={error_fraction:.6}"
            );
            if max_error > 16 || error_fraction > 0.01 {
                failures.push(format!(
                    "{name}: max error {max_error}, {:.4}% of channels differ by more than 2",
                    error_fraction * 100.0
                ));
            }
        }
        assert!(failures.is_empty(), "{}", failures.join("; "));
    }

    #[test]
    fn zero_spread_complement_matches_filter_chain_for_non_rect_silhouettes() {
        let effect = Effect {
            program: None,
            kind: EffectKind::InnerShadow,
            blend_mode: BlendMode::Normal,
            visible: true,
            rgba: 0x123456B0,
            offset: (-5.0, 7.0),
            radius: 8.0,
            spread: 0.0,
        };
        let shapes = [
            (
                "ellipse",
                crate::render::geometry::ellipse_path(140.0, 110.0),
            ),
            (
                "rounded rect",
                crate::render::geometry::rounded_rect_path(
                    140.0,
                    110.0,
                    [18.0, 30.0, 12.0, 24.0],
                    0.0,
                ),
            ),
            (
                "smoothed rect",
                crate::render::geometry::rounded_rect_path(
                    140.0,
                    110.0,
                    [18.0, 30.0, 12.0, 24.0],
                    0.7,
                ),
            ),
        ];

        let mut failures = Vec::new();
        for (name, source) in shapes {
            let (reference, complement) = render_complement_pair(&source, &effect, 0.7);
            let (max_error, channels_over_two, total_channels) =
                parity_error(&reference, &complement);
            let error_fraction = channels_over_two as f64 / total_channels as f64;
            eprintln!(
                "complement inner-shadow {name} parity: max channel error={max_error}, >2 fraction={error_fraction:.6}"
            );
            if max_error > 16 || error_fraction > 0.01 {
                failures.push(format!(
                    "{name}: max error {max_error}, {:.4}% of channels differ by more than 2",
                    error_fraction * 100.0
                ));
            }
        }
        assert!(failures.is_empty(), "{}", failures.join("; "));
    }
}
