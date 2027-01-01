// Paint-data → `skia_safe::Paint` conversion: solid colors + the four
// gradient kinds (linear / radial / angular / diamond), in LOCAL shape space
// `(0, 0, w, h)`; D10 puts placement on the canvas matrix, so gradient
// geometry never sees x/y/rotation.
//
// COLOR SEMANTICS (D11: pinned, not incidental): gradient stops interpolate
// in STRAIGHT (unpremultiplied) sRGB; `Interpolation { in_premul: No,
// color_space: Destination, hue_method: Shorter }` is set EXPLICITLY on every
// gradient. Straight (not premultiplied) is the shared semantic across all
// four gradient types: a red→transparent-blue gradient drags the blue
// COLOR in at the midpoint (rgb≈(127,0,127) @ a≈127), it does not fade
// premultiplied red.
//
// OPACITY MODEL: stop alphas are STRAIGHT `0xRRGGBBAA` channels and live in
// the shader; the fill/stroke-level `opacity` is applied as the PAINT's alpha.
// `Paint::set_alpha_f` SETS the color's alpha (it does not multiply), for a
// shader paint that alpha multiplies the shader output (exactly the
// fill-opacity semantic), while for a solid paint we fold
// `packed_alpha × opacity` ourselves before `set_color4f`.
//
// This module is folderized by concern: `blend` (blend-mode dispatch), `color`
// (unpackers + D11 spec), `gradient` (ramp + local-matrix helpers), `shaders`
// (the four gradient builders). The `skia_paint` dispatcher + `apply_gradient`
// stay here as the hub.

use skia_safe::{Color4f, Paint, Shader};

use crate::scene::paint_data::{GradientStop, Paint as PaintData};

mod blend;
mod color;
mod gradient;
mod shaders;

#[cfg(test)]
mod tests;

pub use blend::{apply_user_blend, skia_blend};
pub(crate) use color::{rgba_color, unpack_color4f};
pub(crate) use gradient::clamped_straight_gradient;

#[cfg(feature = "blood")]
use gradient::average_color;

use shaders::{angular_shader, diamond_shader, linear_shader, radial_shader};

/// Attach a gradient shader + the fill-level opacity. `set_alpha_f` SETS the
/// paint color's alpha; with a shader attached that alpha multiplies the
/// shader output: stop alphas stay in the shader, opacity rides on the paint.
/// A degenerate gradient (no stops, or shader construction failure) flattens
/// to its first stop's solid color (the same flatten rule the LOD
/// `flatten_gradients` path uses), or fully transparent with no stops at all.
fn apply_gradient(paint: &mut Paint, shader: Option<Shader>, stops: &[GradientStop], opacity: f32) {
    match shader {
        Some(shader) => {
            paint.set_shader(shader);
            paint.set_alpha_f(opacity.clamp(0.0, 1.0));
        }
        None => match stops.first() {
            Some(stop) => {
                let c = unpack_color4f(stop.rgba);
                paint.set_color4f(Color4f::new(c.r, c.g, c.b, c.a * opacity), None);
            }
            None => {
                paint.set_color4f(Color4f::new(0.0, 0.0, 0.0, 0.0), None);
            }
        },
    }
}

/// The average colour of a ramp, straight alpha: what a gradient too small to
/// show its ramp looks like. `outward` weighs by the ring a stop fills (radial,
/// diamond), otherwise every part of the ramp counts the same.
#[cfg(not(feature = "blood"))]
fn average_color(stops: &[GradientStop], outward: bool) -> Option<Color4f> {
    let (first, last) = (stops.first()?, stops.last()?);
    let mut sum = [0.0_f32; 4];
    let mut add = |from: f32, a: Color4f, to: f32, b: Color4f| {
        let width = to - from;
        if width <= 0.0 {
            return;
        }
        // Simpson's rule: exact for the premultiplied product and its weight.
        for (part, at) in [(1.0, 0.0), (4.0, 0.5), (1.0, 1.0)] {
            let mix = |x: f32, y: f32| x + (y - x) * at;
            let alpha = mix(a.a, b.a);
            let weight = part / 6.0
                * width
                * if outward {
                    2.0 * (from + width * at)
                } else {
                    1.0
                };
            for (total, value) in sum.iter_mut().zip([
                mix(a.r, b.r) * alpha,
                mix(a.g, b.g) * alpha,
                mix(a.b, b.b) * alpha,
                alpha,
            ]) {
                *total += value * weight;
            }
        }
    };
    let color = |stop: &GradientStop| unpack_color4f(stop.rgba);
    let at = |stop: &GradientStop| stop.position.clamp(0.0, 1.0);
    add(0.0, color(first), at(first), color(first));
    for pair in stops.windows(2) {
        add(at(&pair[0]), color(&pair[0]), at(&pair[1]), color(&pair[1]));
    }
    add(at(last), color(last), 1.0, color(last));
    let [r, g, b, a] = sum;
    let straight = if a > 0.0 { 1.0 / a } else { 0.0 };
    Some(Color4f::new(r * straight, g * straight, b * straight, a))
}

/// Convert one `Paint` data value into a ready-to-draw `skia_safe::Paint`.
///
/// * `opacity`: the fill/stroke-level opacity in [0, 1] (NOT baked into stop
///   colors; see the module's opacity model).
/// * `w` / `h`: the shape's LOCAL bounds; gradient geometry (angle box,
///   normalized centers/radii) is resolved against them.
/// * `flatten_gradients`, the per-effect device-size LOD decision (computed per
///   shape in the paint walk via `gradient_below_perceptible`): when set (the
///   gradient's shape is a near-dot on screen), every gradient kind paints as a
///   SOLID of its average colour (opacity folded, transparent when stop-less).
///   Solids are unaffected.
/// * `anti_alias` (INTERACTION FAST-MODE gate (B1)): `true` at rest (the
///   byte-identical golden path), `false` while a
///   pan/zoom/drag is in flight so the body paint skips edge anti-aliasing (the
///   per-frame cost the heavy-scene jank came from). Restored to `true` on
///   settle, when the tile re-bakes at full fidelity.
pub fn skia_paint(
    paint: &PaintData,
    opacity: f32,
    w: f32,
    h: f32,
    flatten_gradients: bool,
    anti_alias: bool,
) -> Paint {
    let mut sk = Paint::default();
    sk.set_anti_alias(anti_alias);
    let opacity = opacity.clamp(0.0, 1.0);
    if flatten_gradients {
        let average = match paint {
            PaintData::Linear { stops, .. } | PaintData::Angular { stops, .. } => {
                average_color(stops, false)
            }
            PaintData::Radial { stops, .. } | PaintData::Diamond { stops, .. } => {
                average_color(stops, true)
            }
            _ => None,
        };
        if let Some(c) = average {
            sk.set_color4f(Color4f::new(c.r, c.g, c.b, c.a * opacity), None);
            return sk;
        }
    }
    match paint {
        PaintData::Solid { rgba } => {
            // Straight alpha: final alpha = packed alpha × fill opacity, folded
            // here because set_color4f REPLACES the whole color.
            let c = unpack_color4f(*rgba);
            sk.set_color4f(Color4f::new(c.r, c.g, c.b, c.a * opacity), None);
        }
        // Program paints are drawn by the program store (a later P3 task);
        // until then they paint nothing.
        PaintData::Program { .. } => {
            sk.set_color4f(Color4f::new(0.0, 0.0, 0.0, 0.0), None);
        }
        PaintData::Image { .. } => {
            sk.set_color4f(Color4f::new(0.91, 0.91, 0.91, opacity), None);
        }
        PaintData::Linear {
            stops,
            angle,
            transform,
        } => {
            let shader = if flatten_gradients {
                None
            } else {
                linear_shader(stops, *angle, w, h, transform.as_ref())
            };
            apply_gradient(&mut sk, shader, stops, opacity);
        }
        PaintData::Radial {
            stops,
            center,
            radius,
            transform,
        } => {
            let shader = if flatten_gradients {
                None
            } else {
                radial_shader(stops, *center, *radius, w, h, transform.as_ref())
            };
            apply_gradient(&mut sk, shader, stops, opacity);
        }
        PaintData::Angular {
            stops,
            center,
            angle,
            transform,
        } => {
            let shader = if flatten_gradients {
                None
            } else {
                angular_shader(stops, *center, *angle, w, h, transform.as_ref())
            };
            apply_gradient(&mut sk, shader, stops, opacity);
        }
        PaintData::Diamond {
            stops,
            center,
            radius,
            transform,
        } => {
            let shader = if flatten_gradients {
                None
            } else {
                diamond_shader(stops, *center, *radius, w, h, transform.as_ref())
            };
            apply_gradient(&mut sk, shader, stops, opacity);
        }
    }
    sk
}
