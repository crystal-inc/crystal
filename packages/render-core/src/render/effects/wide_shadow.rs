//! The drop shadow of a box, evaluated per pixel.
//!
//! Every such shadow is drawn this way on the GPU, and on the CPU the ones too wide
//! for Skia's mask blur. Skia clamps a mask blur at a fixed device sigma. A shadow past it would stop
//! growing with the zoom, so it would shrink against its shape whenever tiles
//! re-bake at a higher scale. The image filter has no such limit, but blurs an
//! offscreen copy many times the size of a tile. This convolution needs neither:
//! its work and memory do not grow with the blur or the zoom.

use skia_safe::{
    runtime_effect::ChildPtr, Canvas, Color4f, Data, Paint, RRect, Rect, RuntimeEffect,
};

use super::gaussian_cdf::GAUSSIAN_CDF_SKSL;

/// A Gaussian this many sigmas out adds less than half of one 8-bit step, and
/// `painted_outset` reserves the same reach for a shadow.
const REACH_SIGMAS: f32 = 3.0;

// The shadow of a sharp rectangle has a closed form. A rounded one is that less its four
// corner notches. Corners of more than six sigmas are cut into rows around the pixel
// instead, each weighted by its exact share of the Gaussian and as wide as the contour at
// its middle.
const WIDE_SHADOW_SKSL: &str = r#"
uniform float4 color; // straight sRGB rgba, opacity already folded in
uniform float4 radii; // top left, top right, bottom right, bottom left
uniform float3 box;   // width, height, sigma
uniform float4 hidden; // left, top, right, bottom of the part nobody sees
uniform float2 cut;    // how far a corner's rounding is seen, the parts its arc is cut into
uniform float4 sines[4];
uniform float4 cosines[4];

float inset(float y, float top, float bottom) {
    float upper = top - y;
    float lower = y - (box.y - bottom);
    float radius = upper > 0.0 ? top : bottom;
    float bend = max(max(upper, lower), 0.0);
    return bend > 0.0 ? radius - sqrt(max(radius * radius - bend * bend, 0.0)) : 0.0;
}

float span(float from, float to, float at) {
    return normal_cdf((to - at) / box.z) - normal_cdf((from - at) / box.z);
}

// What the rounding of a corner takes away from a sharp one. `at` is the pixel, inwards
// from the corner, and `edge` the share of the Gaussian outside it. The notch is cut along
// its arc, where four Gauss points are enough for a part of up to 1.5 sigma.
const half4 SHARES = half4(0.1739274226, 0.3260725774, 0.3260725774, 0.1739274226);

float notch(float2 at, float radius, float edge) {
    if (radius <= 0.0 || max(at.x, at.y) >= radius + cut.x) {
        return 0.0;
    }
    at /= box.z;
    float bend = radius / box.z;
    float sum = 0.0;
    for (int part = 0; part < 4; ++part) {
        if (float(part) >= cut.y) {
            break;
        }
        half4 across = half4(bend - bend * sines[part] - at.x);
        half4 down = half4(bend - bend * cosines[part] - at.y);
        half4 seen = normal_cdf(across) - half(edge);
        sum += dot(SHARES * half4(sines[part]) * exp(-0.5 * down * down), seen);
    }
    // pi / 2 over the root of 2 pi
    return sum * 0.626657068658 * bend / cut.y;
}

half4 main(float2 p) {
    if (p.x > hidden.x && p.y > hidden.y && p.x < hidden.z && p.y < hidden.w) {
        return half4(0.0);
    }
    float2 q = box.xy - p;
    float corner = max(max(radii.x, radii.y), max(radii.z, radii.w));
    float reach = corner + cut.x;
    float2 inside = min(p, q);
    // Farther from every edge than the Gaussian sees, the shadow is whole.
    if (min(inside.x, inside.y) > cut.x && max(inside.x, inside.y) > reach) {
        return half4(half3(color.rgb), 1.0) * half(color.a);
    }
    float4 sides = normal_cdf(float4(-p.x, q.x, -p.y, q.y) / box.z);
    float coverage = (sides.y - sides.x) * (sides.w - sides.z);
    // Too faint to change an 8-bit colour, and a rounded corner only takes away from it.
    if (color.a * coverage * 255.0 < 0.5) {
        return half4(0.0);
    }
    // Away from the corners the contour is a rectangle as far as the Gaussian sees.
    bool rounded = corner > 0.0 && max(inside.x, inside.y) < reach;
    if (rounded && corner <= 6.0 * box.z) {
        coverage -= notch(p, radii.x, sides.x) + notch(float2(q.x, p.y), radii.y, 1.0 - sides.y)
            + notch(q, radii.z, 1.0 - sides.y) + notch(float2(p.x, q.y), radii.w, sides.x);
    } else if (rounded) {
        coverage = 0.0;
        float from = max(0.0, p.y - 4.0 * box.z);
        float slice = max(min(box.y, p.y + 4.0 * box.z) - from, 0.0) / 16.0;
        if (slice > 0.0) {
            // Slices between the corners are as wide as the box: one sum for all of them.
            float upper = max(radii.x, radii.y);
            float lower = box.y - max(radii.z, radii.w);
            float first = clamp(ceil((upper - from) / slice - 0.5), 0.0, 16.0);
            float last = clamp(floor((lower - from) / slice + 0.5), first, 16.0);
            float after_straight = normal_cdf((from + last * slice - p.y) / box.z);
            coverage = (after_straight - normal_cdf((from + first * slice - p.y) / box.z))
                * span(0.0, box.x, p.x);
            float before = normal_cdf((from - p.y) / box.z);
            for (int i = 0; i < 16; ++i) {
                if (float(i) >= first && float(i) < last) {
                    before = after_straight;
                    continue;
                }
                float middle = from + (float(i) + 0.5) * slice;
                float after = normal_cdf((from + float(i + 1) * slice - p.y) / box.z);
                coverage += (after - before) * span(
                    inset(middle, radii.x, radii.w),
                    box.x - inset(middle, radii.y, radii.z),
                    p.x);
                before = after;
            }
        }
    }
    float alpha = color.a * clamp(coverage, 0.0, 1.0);
    return half4(color.rgb * alpha, alpha);
}
"#;

thread_local! {
    // One immutable program, released with its render thread.
    static WIDE_SHADOW: RuntimeEffect =
        RuntimeEffect::make_for_shader(format!("{GAUSSIAN_CDF_SKSL}{WIDE_SHADOW_SKSL}"), None)
            .unwrap_or_else(|error| panic!("wide-shadow SkSL failed to compile: {error}"));
}

/// The sines and cosines of the Gauss points of a quarter turn cut into `parts`.
#[cfg(not(feature = "blood"))]
fn quarter_turn(parts: usize) -> [f32; 32] {
    const POINTS: [f32; 4] = [0.069_431_84, 0.330_009_5, 0.669_990_5, 0.930_568_16];
    std::array::from_fn(|i| {
        let turn = (i % 16) as f32;
        let turn = (turn / 4.).floor() + POINTS[i % 4];
        let (sin, cos) = (turn * std::f32::consts::FRAC_PI_2 / parts as f32).sin_cos();
        if i < 16 {
            sin
        } else {
            cos
        }
    })
}

/// How many sigmas out a shadow this opaque still adds `share` of an 8-bit step.
#[cfg(not(feature = "blood"))]
fn seen_sigmas(alpha: f32, share: f32) -> f32 {
    let steps = |z: f32| {
        // The tail of a Gaussian (Abramowitz & Stegun 26.2.17).
        let t = 1. / (1. + 0.231_641_9 * z);
        let series = 0.319_381_53
            + t * (-0.356_563_78 + t * (1.781_477_9 + t * (-1.821_255_9 + t * 1.330_274_4)));
        255. * alpha * 0.398_942_3 * (-0.5 * z * z).exp() * t * series
    };
    let (mut seen, mut unseen) = (0., 4.);
    for _ in 0..10 {
        let middle = (seen + unseen) * 0.5;
        if steps(middle) < share {
            unseen = middle;
        } else {
            seen = middle;
        }
    }
    unseen
}

#[cfg(feature = "blood")]
unsafe extern "C" {
    fn crystal_paint_wide_shadow(
        width: f32,
        height: f32,
        sigma: f32,
        scale: f32,
        reach_limit: f32,
        color: *const [f32; 4],
        radii: *const f32,
        radii_len: usize,
        hidden: *const f32,
        hidden_len: usize,
        uniforms: *mut f32,
        uniforms_len: usize,
    ) -> f32;
}

/// Draw the shadow `caster` throws at `sigma` in `paint`'s color and blend mode.
/// `hidden`, beside `caster`, is covered by whatever comes on top, so it is left empty.
/// `false` when the corners are not circular: nothing was drawn.
pub(super) fn draw_wide_shadow(
    canvas: &Canvas,
    caster: RRect,
    sigma: f32,
    paint: &Paint,
    hidden: Rect,
) -> bool {
    let corners = caster.radii_ref();
    if !sigma.is_finite() || sigma <= 0.0 || corners.iter().any(|corner| corner.x != corner.y) {
        return false;
    }
    let Color4f { r, g, b, a } = paint.color4f();
    let [tl, tr, br, bl] = corners.map(|corner| corner.x);
    let (width, height) = (caster.width(), caster.height());
    // A pixel shows the mean of the shadow over its area; for a Gaussian that is one
    // of a slightly larger sigma. It matters only when sigma is about a pixel.
    let scale = canvas
        .local_to_device_as_3x3()
        .map_radius(1.0)
        .unwrap_or(0.0);
    let bounds = caster.rect();
    let hidden = hidden.with_offset((-bounds.left, -bounds.top));
    #[cfg(not(feature = "blood"))]
    let (bytes, reach) = {
        let sigma = if scale > 0.0 {
            (sigma * sigma + 1.0 / (12.0 * scale * scale)).sqrt()
        } else {
            sigma
        };
        let largest = [tl, tr, br, bl].into_iter().fold(0f32, f32::max);
        let parts = (largest / (1.5 * sigma)).ceil().clamp(1., 4.);
        let mut bytes = Vec::with_capacity(200);
        for value in [
            r,
            g,
            b,
            a,
            tl,
            tr,
            br,
            bl,
            width,
            height,
            sigma,
            hidden.left,
            hidden.top,
            hidden.right,
            hidden.bottom,
            seen_sigmas(a, 0.125) * sigma,
            parts,
        ]
        .into_iter()
        .chain(quarter_turn(parts as usize))
        {
            bytes.extend_from_slice(&f32::to_ne_bytes(value));
        }
        (bytes, seen_sigmas(a, 0.5).min(REACH_SIGMAS) * sigma)
    };
    #[cfg(feature = "blood")]
    let (bytes, reach) = {
        let color = [r, g, b, a];
        let radii = [tl, tr, br, bl];
        let hidden = [hidden.left, hidden.top, hidden.right, hidden.bottom];
        let mut uniforms = [0.0_f32; 49];
        // SAFETY: all input buffers and output uniforms are initialized and disjoint.
        let reach = crate::blood::checked(|| unsafe {
            crystal_paint_wide_shadow(
                width,
                height,
                sigma,
                scale,
                REACH_SIGMAS,
                &color,
                radii.as_ptr(),
                radii.len(),
                hidden.as_ptr(),
                hidden.len(),
                uniforms.as_mut_ptr(),
                uniforms.len(),
            )
        });
        (
            uniforms
                .into_iter()
                .flat_map(f32::to_ne_bytes)
                .collect::<Vec<_>>(),
            reach,
        )
    };
    let shader = WIDE_SHADOW
        .with(|effect| effect.make_shader(Data::new_copy(&bytes), &[] as &[ChildPtr], None));
    let Some(shader) = shader else {
        return false;
    };
    let mut paint = paint.clone();
    paint.set_alpha_f(1.0); // the shader carries the shadow's own alpha
    paint.set_shader(shader);
    canvas.save();
    canvas.translate((bounds.left, bounds.top));
    canvas.draw_rect(
        Rect::from_wh(width, height).with_outset((reach, reach)),
        &paint,
    );
    canvas.restore();
    true
}

/// Compile the program's GPU pipeline before the first deep zoom needs it.
pub(crate) fn warm_wide_shadow(canvas: &Canvas) -> bool {
    let caster = RRect::new_rect_xy(Rect::from_wh(24.0, 24.0), 6.0, 6.0);
    canvas.save();
    canvas.translate((34.0, 58.0));
    let mut paint = Paint::default();
    paint.set_anti_alias(true);
    let warmed = draw_wide_shadow(canvas, caster, 4.0, &paint, Rect::default());
    canvas.restore();
    warmed
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::render::effects::draw_drop_shadows;
    use crate::scene::modifiers::EffectiveLocal;
    use crate::scene::paint_data::{BlendMode, Effect, EffectKind, Fill, Paint as PaintData};
    use crate::scene::shape::{Kind, Shape};
    use skia_safe::{surfaces, AlphaType, ColorType, ImageInfo};

    fn alpha(surface: &mut skia_safe::Surface) -> Vec<u8> {
        let info = ImageInfo::new(
            surface.image_info().dimensions(),
            ColorType::RGBA8888,
            AlphaType::Premul,
            None,
        );
        let row = info.min_row_bytes();
        let mut pixels = vec![0; row * info.height() as usize];
        assert!(surface.read_pixels(&info, &mut pixels, row, (0, 0)));
        pixels.chunks_exact(4).map(|pixel| pixel[3]).collect()
    }

    fn cdf(x: f64) -> f64 {
        // Composite Simpson over the density; far more exact than one 8-bit step.
        let x = x.clamp(-8., 8.);
        let step = (x + 8.) / 40.;
        let density = |x: f64| (-0.5 * x * x).exp() / (std::f64::consts::TAU).sqrt();
        (0..40)
            .map(|i| {
                let a = -8. + i as f64 * step;
                (density(a) + 4. * density(a + step * 0.5) + density(a + step)) * step / 6.
            })
            .sum()
    }

    /// The convolution itself, in slices too thin to matter.
    fn exact(size: (f64, f64), radii: [f64; 4], sigma: f64, at: (f64, f64)) -> f64 {
        const SLICES: usize = 400;
        let inset = |y: f64, top: f64, bottom: f64| {
            let (radius, bend) = if y < top {
                (top, top - y)
            } else {
                (bottom, (y - (size.1 - bottom)).max(0.))
            };
            radius - (radius * radius - bend * bend).max(0.).sqrt()
        };
        let slice = size.1 / SLICES as f64;
        (0..SLICES)
            .map(|i| {
                let y = (i as f64 + 0.5) * slice;
                let z = (y - at.1) / sigma;
                let weight = (-0.5 * z * z).exp() / (std::f64::consts::TAU).sqrt() / sigma * slice;
                if weight < 1e-9 {
                    return 0.;
                }
                let right = size.0 - inset(y, radii[1], radii[2]);
                let left = inset(y, radii[0], radii[3]);
                weight * (cdf((right - at.0) / sigma) - cdf((left - at.0) / sigma))
            })
            .sum()
    }

    #[test]
    fn matches_the_gaussian_of_every_contour() {
        const PIXELS: i32 = 14;
        for (size, radii, sigma) in [
            ((120., 80.), [0.; 4], 20.),
            ((120., 80.), [12.; 4], 20.),
            ((120., 80.), [40., 0., 25., 8.], 14.),
            ((120., 120.), [60.; 4], 15.),
            ((20., 16.), [8.; 4], 40.),
        ] {
            let corners = radii.map(|r| skia_safe::Point::new(r, r));
            let caster = RRect::new_rect_radii(Rect::from_wh(size.0, size.1), &corners);
            let mut paint = Paint::new(Color4f::new(0., 0., 0., 1.), None);
            paint.set_anti_alias(true);
            let mut surface = surfaces::raster_n32_premul((PIXELS, PIXELS)).unwrap();
            // Whole document pixels far apart: the canvas samples the field sparsely.
            let step = (size.0.max(size.1) + 5. * sigma) / PIXELS as f32;
            let origin = -2.5 * sigma;
            surface.canvas().scale((1. / step, 1. / step));
            surface.canvas().translate((-origin, -origin));
            assert!(draw_wide_shadow(
                surface.canvas(),
                caster,
                sigma,
                &paint,
                Rect::default()
            ));
            for (i, &drawn) in alpha(&mut surface).iter().enumerate() {
                let (col, row) = (i as i32 % PIXELS, i as i32 / PIXELS);
                let at = |cell: i32| (origin + (cell as f32 + 0.5) * step) as f64;
                let point = (at(col), at(row));
                let beyond = |v: f64, end: f32| (-v).max(v - end as f64) > 2.9 * sigma as f64;
                if beyond(point.0, size.0) || beyond(point.1, size.1) {
                    continue;
                }
                // A pixel shows the mean over its area, here `step` document units wide.
                let seen = f64::from(sigma).hypot(f64::from(step) / 12f64.sqrt());
                let expected = 255.
                    * exact(
                        (size.0 as f64, size.1 as f64),
                        radii.map(f64::from),
                        seen,
                        point,
                    );
                assert!(
                    (drawn as f64 - expected).abs() <= 1.,
                    "{size:?} {radii:?} sigma {sigma} at {point:?}: {drawn} vs {expected:.1}"
                );
            }
        }
    }

    /// Equal cards at any position, angle and scale: none of them leaves a picture
    /// of its shadow behind.
    #[cfg(all(target_os = "macos", feature = "metal"))]
    #[test]
    fn a_shadow_keeps_nothing_in_memory_for_its_scale() {
        let Some((mut ctx, mut screen)) = crate::platform::metal::offscreen_pair(1024, 1024) else {
            return;
        };
        let shape = Shape {
            kind: Kind::Rect,
            w: 152.,
            h: 144.,
            corner_radius: [8.; 4],
            fills: vec![Fill {
                visible: true,
                opacity: 1.,
                blend_mode: BlendMode::Normal,
                paint: PaintData::Solid { rgba: 0xFFFFFFFF },
            }],
            effects: vec![Effect {
                program: None,
                kind: EffectKind::DropShadow,
                blend_mode: BlendMode::Normal,
                visible: true,
                rgba: 0x00000040,
                offset: (0., 4.),
                radius: 12.,
                spread: 0.,
            }],
            ..Shape::default()
        };
        let eff = EffectiveLocal {
            x: 0.,
            y: 0.,
            w: shape.w,
            h: shape.h,
            rotation: 0.,
            skew: 0.,
            flip_horizontal: false,
            corner_radius: shape.corner_radius,
        };
        let mut frame = |scale: f32| {
            let canvas = screen.canvas();
            canvas.clear(skia_safe::Color::WHITE);
            for card in 0..30 {
                canvas.save();
                canvas.scale((scale, scale));
                canvas.translate((170.3 * (card % 6) as f32 + 11.7, 160.7 * (card / 6) as f32));
                draw_drop_shadows(canvas, &shape, &eff, 1.);
                canvas.restore();
            }
            let _ = ctx.flush_and_submit();
            ctx.resource_cache_usage().resource_bytes
        };
        let first = frame(0.8);
        let last = (1..12).map(|step| frame(0.8 + 0.017 * step as f32)).last();
        let grown = last.unwrap().saturating_sub(first);
        assert!(
            grown < 1 << 20,
            "{} KiB of shadow masks for 12 scales",
            grown >> 10
        );
    }

    #[test]
    fn elliptical_corners_are_left_to_the_caller() {
        let mut surface = surfaces::raster_n32_premul((8, 8)).unwrap();
        let caster = RRect::new_rect_xy(Rect::from_wh(24., 24.), 6., 4.);
        assert!(!draw_wide_shadow(
            surface.canvas(),
            caster,
            4.,
            &Paint::default(),
            Rect::default()
        ));
        assert!(alpha(&mut surface).iter().all(|&alpha| alpha == 0));
    }

    #[test]
    fn a_shadow_keeps_its_size_in_the_document_at_every_zoom() {
        let effect = Effect {
            program: None,
            kind: EffectKind::DropShadow,
            blend_mode: BlendMode::Normal,
            visible: true,
            rgba: 0x000000FF,
            offset: (0., 12.),
            radius: 40.,
            spread: 0.,
        };
        let shape = Shape {
            kind: Kind::Rect,
            w: 120.,
            h: 100.,
            fills: vec![Fill {
                visible: true,
                opacity: 1.,
                blend_mode: BlendMode::Normal,
                paint: PaintData::Solid { rgba: 0xFFFFFFFF },
            }],
            effects: vec![effect],
            ..Shape::default()
        };
        for radius in [0., 16.] {
            let eff = EffectiveLocal {
                x: 0.,
                y: 0.,
                w: shape.w,
                h: shape.h,
                rotation: 0.,
                skew: 0.,
                flip_horizontal: false,
                corner_radius: [radius; 4],
            };
            let mut whole = surfaces::raster_n32_premul((260, 260)).unwrap();
            whole.canvas().translate((70., 70.));
            draw_drop_shadows(whole.canvas(), &shape, &eff, 1.);
            let whole = alpha(&mut whole);
            // One pixel centred on a document point, at a zoom past the mask's
            // limit (sigma is 20, so it ends at 6.4).
            let zoomed = |zoom: f32, x: f32, y: f32| {
                let mut surface = surfaces::raster_n32_premul((1, 1)).unwrap();
                let canvas = surface.canvas();
                canvas.translate((0.5, 0.5));
                canvas.scale((zoom, zoom));
                canvas.translate((-x, -y));
                draw_drop_shadows(canvas, &shape, &eff, 1.);
                alpha(&mut surface)[0] as i32
            };
            for (x, y) in [
                (60., 120.),
                (60., 135.),
                (-16., 60.),
                (130., 125.),
                (4., 108.),
            ] {
                let reference = whole[(y + 70.) as usize * 260 + (x + 70.) as usize] as i32;
                assert!(reference > 10, "the point must lie in the shadow");
                for zoom in [7., 12., 40.] {
                    let drawn = zoomed(zoom, x + 0.5, y + 0.5);
                    assert!(
                        (drawn - reference).abs() <= 3,
                        "corner {radius} at {x},{y}: {drawn} at zoom {zoom}, {reference} at 1"
                    );
                }
            }
        }
    }
}
