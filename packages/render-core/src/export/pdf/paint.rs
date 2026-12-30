//! Fill / stroke construction: the raster-parity twins of `render::paints`. Solid,
//! linear, and radial paints map to krilla shadings; angular / diamond flatten to a
//! representative solid (recorded); stroke alignment / gradient paints degrade
//! (recorded). The endpoint / radius / stop math is kept in LOCKSTEP with the raster
//! shaders so a gradient's on-page axis matches the on-canvas paint.

use krilla::color::{Color as KColor, RegularColor};
use krilla::geom::Transform as KTransform;
use krilla::paint::{
    Fill as KFill, FillRule as KFillRule, LinearGradient, RadialGradient, SpreadMethod, Stop,
    Stroke as KStroke, StrokeDash,
};

use crate::scene::paint_data::{
    FillRule as SceneFillRule, GradientStop, Paint as ScenePaint, StrokePosition,
};
use crate::scene::shape::{Kind, Shape};

use super::convert::{alpha_of, line_cap_of, norm, rgb_of};
use super::report::{DegradationCode, ExportReport};

/// What stands where a picture is missing: the grey the canvas shows there.
pub(super) fn image_placeholder(opacity: f32, rule: KFillRule) -> KFill {
    KFill {
        paint: rgb_of(0xE8E8E8FF).into(),
        opacity: norm(opacity),
        rule,
    }
}

/// Build a krilla `Fill` from a scene fill. Solid / linear / radial map directly;
/// angular / diamond flatten to a representative solid (recorded). `None` when the
/// fill resolves to nothing (an empty gradient with no stops).
pub(super) fn build_fill(
    fill: &crate::scene::paint_data::Fill,
    w: f32,
    h: f32,
    rule: KFillRule,
    report: &mut ExportReport,
    node: u32,
) -> Option<KFill> {
    let opacity = fill.opacity.clamp(0.0, 1.0);
    match &fill.paint {
        ScenePaint::Solid { rgba } => Some(KFill {
            paint: rgb_of(*rgba).into(),
            opacity: norm(opacity * alpha_of(*rgba)),
            rule,
        }),
        // A program fill's node is raster-isolated (`effect_disposition`); when
        // no island could be made it draws nothing here, as an unusable program
        // does on the canvas, and the fills below it remain.
        ScenePaint::Program { .. } => None,
        ScenePaint::Image { .. } => Some(image_placeholder(opacity, rule)),
        ScenePaint::Linear {
            stops,
            angle,
            transform,
        } => {
            if transform.is_some() {
                report.note(DegradationCode::GradientTransformApproximated, node);
            }
            let kstops = build_stops(stops);
            if kstops.len() < 2 {
                return flatten_solid(stops, opacity, rule);
            }
            let ((x1, y1), (x2, y2)) = linear_endpoints(*angle, w, h);
            let gradient = LinearGradient {
                x1,
                y1,
                x2,
                y2,
                transform: KTransform::identity(),
                spread_method: SpreadMethod::Pad,
                stops: kstops,
                anti_alias: true,
            };
            Some(KFill {
                paint: gradient.into(),
                opacity: norm(opacity),
                rule,
            })
        }
        ScenePaint::Radial {
            stops,
            center,
            radius,
            transform,
        } => {
            if transform.is_some() {
                report.note(DegradationCode::GradientTransformApproximated, node);
            }
            let kstops = build_stops(stops);
            if kstops.len() < 2 {
                return flatten_solid(stops, opacity, rule);
            }
            let gradient = radial_gradient(*center, *radius, w, h, kstops);
            Some(KFill {
                paint: gradient.into(),
                opacity: norm(opacity),
                rule,
            })
        }
        ScenePaint::Angular { stops, .. } => {
            report.note(DegradationCode::AngularGradientFlattened, node);
            flatten_solid(stops, opacity, rule)
        }
        ScenePaint::Diamond { stops, .. } => {
            report.note(DegradationCode::DiamondGradientFlattened, node);
            flatten_solid(stops, opacity, rule)
        }
    }
}

/// Flatten a gradient to a solid fill of its first stop (the same degenerate rule
/// the raster `apply_gradient` fallback uses). `None` when the gradient carries no
/// stops (nothing to paint).
fn flatten_solid(stops: &[GradientStop], opacity: f32, rule: KFillRule) -> Option<KFill> {
    let first = stops.first()?;
    Some(KFill {
        paint: rgb_of(first.rgba).into(),
        opacity: norm(opacity * alpha_of(first.rgba)),
        rule,
    })
}

/// Build a krilla `Stroke`. Centered on the path; inside/outside alignment is
/// approximated by a centered stroke (recorded). Gradient stroke paints flatten
/// to a representative solid (recorded). `None` for a zero-width stroke.
pub(super) fn build_stroke(
    stroke: &crate::scene::paint_data::Stroke,
    report: &mut ExportReport,
    node: u32,
) -> Option<KStroke> {
    // A program paint is fill-only: a stroke carrying one draws nothing, as
    // on the canvas.
    if stroke.width <= 0.0 || matches!(stroke.paint, ScenePaint::Program { .. }) {
        return None;
    }
    if stroke.position != StrokePosition::Center {
        report.note(DegradationCode::StrokeAlignmentApproximated, node);
    }
    let (paint, extra_alpha) = match &stroke.paint {
        ScenePaint::Solid { rgba } => (rgb_of(*rgba).into(), alpha_of(*rgba)),
        ScenePaint::Program { .. } => return None,
        ScenePaint::Image { .. } => (rgb_of(0xE8E8E8FF).into(), 1.0),
        ScenePaint::Linear { stops, .. }
        | ScenePaint::Radial { stops, .. }
        | ScenePaint::Angular { stops, .. }
        | ScenePaint::Diamond { stops, .. } => {
            report.note(DegradationCode::StrokeGradientFlattened, node);
            let rgba = stops.first().map(|s| s.rgba).unwrap_or(0);
            (rgb_of(rgba).into(), alpha_of(rgba))
        }
    };
    let dash = if stroke.dash.is_empty() {
        None
    } else {
        Some(StrokeDash {
            array: stroke.dash.clone(),
            offset: stroke.dash_phase,
        })
    };
    Some(KStroke {
        paint,
        width: stroke.width,
        miter_limit: 10.0,
        line_cap: line_cap_of(stroke.cap),
        line_join: krilla::paint::LineJoin::Miter,
        opacity: norm(stroke.opacity.clamp(0.0, 1.0) * extra_alpha),
        dash,
    })
}

/// Left→right red-blue style endpoints across the LOCAL box for an angle in
/// degrees: the SAME formula as the raster `render::paints::linear_shader`
/// (`start = ((0.5 − cos·0.5)·w, (0.5 − sin·0.5)·h)`, end mirrored), kept in
/// lockstep so a linear gradient's axis matches the on-canvas paint.
fn linear_endpoints(angle: f32, w: f32, h: f32) -> ((f32, f32), (f32, f32)) {
    let (sin, cos) = angle.to_radians().sin_cos();
    let start = ((0.5 - cos * 0.5) * w, (0.5 - sin * 0.5) * h);
    let end = ((0.5 + cos * 0.5) * w, (0.5 + sin * 0.5) * h);
    (start, end)
}

/// A krilla radial gradient over the LOCAL box. Mirrors `render::paints::
/// radial_shader`: the circular radius is `radius.x·w` at the normalized center,
/// and the elliptical y-axis is expressed as a scale about the center in the
/// gradient transform. Degenerate radii collapse to a tiny non-zero radius so the
/// gradient stays finite (never a NaN transform), matching the raster guard.
fn radial_gradient(
    center: (f32, f32),
    radius: (f32, f32),
    w: f32,
    h: f32,
    stops: Vec<Stop>,
) -> RadialGradient {
    let cx = center.0 * w;
    let cy = center.1 * h;
    let rx = guard_radius(radius.0) * w;
    let r_px = if rx > 0.0 { rx } else { 0.001 };
    let sy = (guard_radius(radius.1) * h) / r_px;
    // Scale y about the center; the closed form of T(cx,cy)·S(1,sy)·T(-cx,-cy):
    // x unchanged, y ↦ sy·y + cy·(1−sy). (krilla's Transform concat is private,
    // so the composed affine is written directly.)
    let transform = KTransform::from_row(1.0, 0.0, 0.0, sy, 0.0, cy * (1.0 - sy));
    RadialGradient {
        fx: cx,
        fy: cy,
        fr: 0.0,
        cx,
        cy,
        cr: r_px,
        transform,
        spread_method: SpreadMethod::Pad,
        stops,
        anti_alias: true,
    }
}

/// Raster-parity radius guard (`render::paints::guard_radius`): non-finite or
/// ≤ 0 collapses to a tiny fallback so the gradient math stays finite.
fn guard_radius(v: f32) -> f32 {
    if v.is_finite() && v > 0.0 {
        v
    } else {
        0.001
    }
}

/// Clamp + sort gradient stops into krilla `Stop`s (NaN→0, clamp [0,1], ascending
/// by offset): the same normalization as the raster `render::paints::ramp_stops`.
fn build_stops(stops: &[GradientStop]) -> Vec<Stop> {
    let mut prepared: Vec<(f32, u32)> = stops
        .iter()
        .map(|s| {
            let pos = if s.position.is_finite() {
                s.position.clamp(0.0, 1.0)
            } else {
                0.0
            };
            (pos, s.rgba)
        })
        .collect();
    prepared.sort_by(|a, b| a.0.total_cmp(&b.0));
    prepared
        .into_iter()
        .map(|(pos, rgba)| Stop {
            offset: norm(pos),
            color: KColor::Regular(RegularColor::Rgb(rgb_of(rgba))),
            opacity: norm(alpha_of(rgba)),
        })
        .collect()
}

/// The krilla fill rule for a shape: a bezier path carries its own rule; every
/// analytic silhouette (rect / ellipse / …) is non-zero.
pub(super) fn shape_fill_rule(shape: &Shape) -> KFillRule {
    match shape.kind {
        Kind::Path | Kind::Polygon | Kind::Star => match shape.path.as_ref().map(|p| p.fill_rule) {
            Some(SceneFillRule::EvenOdd) => KFillRule::EvenOdd,
            _ => KFillRule::NonZero,
        },
        _ => KFillRule::NonZero,
    }
}
