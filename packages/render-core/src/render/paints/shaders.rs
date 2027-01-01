// The four gradient shader builders (linear / radial / angular / diamond) in
// LOCAL shape space; each mirrors the same D11 parity structure: a CANONICAL
// unit-space base oriented by the authored 2×3 transform's local matrix, else
// the axis-aligned angle / center / radius path. Diamond has no native Skia
// sweep, so it rides a thread-local SkSL runtime effect over a 1D ramp child.

use skia_safe::{gradient, runtime_effect::ChildPtr, Data, Matrix, Point, RuntimeEffect, Shader};

use crate::scene::paint_data::GradientStop;

#[cfg(not(feature = "blood"))]
use super::gradient::guard_radius;
use super::gradient::{clamped_straight_gradient, gradient_transform_local, ramp_stops};

#[cfg(feature = "blood")]
#[repr(C)]
struct BloodShaderGeometry {
    x: f32,
    y: f32,
    a: f32,
    b: f32,
}

#[cfg(feature = "blood")]
unsafe extern "C" {
    fn crystal_paint_linear_geometry(angle: f32, w: f32, h: f32) -> BloodShaderGeometry;
    fn crystal_paint_radial_geometry(
        cx: f32,
        cy: f32,
        rx: f32,
        ry: f32,
        w: f32,
        h: f32,
    ) -> BloodShaderGeometry;
    fn crystal_paint_angular_geometry(
        cx: f32,
        cy: f32,
        angle: f32,
        w: f32,
        h: f32,
    ) -> BloodShaderGeometry;
    fn crystal_paint_diamond_geometry(
        cx: f32,
        cy: f32,
        rx: f32,
        ry: f32,
        w: f32,
        h: f32,
    ) -> BloodShaderGeometry;
}

pub(super) fn linear_shader(
    stops: &[GradientStop],
    angle: f32,
    w: f32,
    h: f32,
    transform: Option<&[f32; 6]>,
) -> Option<Shader> {
    let (colors, pos) = ramp_stops(stops);
    if colors.is_empty() {
        return None;
    }
    // Transform present → CANONICAL unit-space axis (0,0)→(1,0), oriented by the
    // authored matrix as the local matrix. This closes the documented shear gap:
    // the iso-lines are perpendicular in shader space, so a sheared local matrix
    // slants them in px space exactly as authored.
    if let Some(t) = transform {
        if let Some(local) = gradient_transform_local(t, w, h) {
            return gradient::shaders::linear_gradient(
                (Point::new(0.0, 0.0), Point::new(1.0, 0.0)),
                &clamped_straight_gradient(&colors, &pos),
                &local,
            );
        }
        // Singular authored matrix → fall through to the axis-aligned angle path.
    }
    #[cfg(not(feature = "blood"))]
    let (start, end) = {
        let rad = angle.to_radians();
        let (sin, cos) = rad.sin_cos();
        let start = Point::new((0.5 - cos * 0.5) * w, (0.5 - sin * 0.5) * h);
        let end = Point::new((0.5 + cos * 0.5) * w, (0.5 + sin * 0.5) * h);
        (start, end)
    };
    #[cfg(feature = "blood")]
    let (start, end) = {
        // SAFETY: this export accepts only scalar values.
        let geometry =
            crate::blood::checked(|| unsafe { crystal_paint_linear_geometry(angle, w, h) });
        (
            Point::new(geometry.x, geometry.y),
            Point::new(geometry.a, geometry.b),
        )
    };
    gradient::shaders::linear_gradient(
        (start, end),
        &clamped_straight_gradient(&colors, &pos),
        None::<&Matrix>,
    )
}

/// Radial gradient: center and radius are normalized over the bounds, mapping
/// the 0..1 box non-uniformly onto w×h, so the painted semi-axes are
/// `(radius.x·w, radius.y·h)`. Skia's
/// radial is circular: bake the radius `R = radius.x·w`, then scale the y axis
/// by `(radius.y·h) / (radius.x·w)` around the center via the local matrix
/// in local px space. Degenerate radius components (zero, negative, non-finite) collapse
/// to helpers.ts:54's `|| 0.001` fallback via `guard_radius`.
pub(super) fn radial_shader(
    stops: &[GradientStop],
    center: (f32, f32),
    radius: (f32, f32),
    w: f32,
    h: f32,
    transform: Option<&[f32; 6]>,
) -> Option<Shader> {
    let (colors, pos) = ramp_stops(stops);
    if colors.is_empty() {
        return None;
    }
    // Transform present → a CANONICAL unit circle (center 0.5, radius 0.5) shaped
    // into the authored ellipse/rotation/shear by the local matrix. The
    // axis-aligned `center`/`radius` are ignored (the authored 2×3 already
    // encodes the full ellipse: using both would double-count).
    if let Some(t) = transform {
        if let Some(local) = gradient_transform_local(t, w, h) {
            return gradient::shaders::radial_gradient(
                (Point::new(0.5, 0.5), 0.5),
                &clamped_straight_gradient(&colors, &pos),
                &local,
            );
        }
    }
    #[cfg(not(feature = "blood"))]
    let (cx, cy, r_px, sy) = {
        let (cx, cy) = (center.0 * w, center.1 * h);
        let rx = guard_radius(radius.0, 0.001);
        let r_px = rx * w;
        let sy = (guard_radius(radius.1, 0.001) * h) / r_px;
        (cx, cy, r_px, sy)
    };
    #[cfg(feature = "blood")]
    let (cx, cy, r_px, sy) = {
        // SAFETY: this export accepts only scalar values.
        let geometry = crate::blood::checked(|| unsafe {
            crystal_paint_radial_geometry(center.0, center.1, radius.0, radius.1, w, h)
        });
        (geometry.x, geometry.y, geometry.a, geometry.b)
    };
    let local =
        Matrix::translate((cx, cy)) * Matrix::scale((1.0, sy)) * Matrix::translate((-cx, -cy));
    gradient::shaders::radial_gradient(
        (Point::new(cx, cy), r_px),
        &clamped_straight_gradient(&colors, &pos),
        &local,
    )
}

/// Angular (sweep) gradient computes
/// `t = ((atan2(dy, dx) − offsetAngle + π/2) mod 2π) / 2π`: t = 0 at
/// 12 o'clock, sweeping clockwise. Skia's sweep starts at 3 o'clock and, in
/// y-down canvas space, ALSO runs clockwise, so the mapping is ONLY a
/// `(angle − 90)°` rotation of gradient space about the center (no direction
/// flip).
pub(super) fn angular_shader(
    stops: &[GradientStop],
    center: (f32, f32),
    angle: f32,
    w: f32,
    h: f32,
    transform: Option<&[f32; 6]>,
) -> Option<Shader> {
    let (colors, pos) = ramp_stops(stops);
    if colors.is_empty() {
        return None;
    }
    // Transform present → a CANONICAL sweep about the unit center (0.5, 0.5),
    // oriented by the authored matrix. The fixed `-90°` convention offset (12
    // o'clock start, matching the axis-aligned path) is applied in unit space
    // about the same pivot, then the transform local matrix maps unit → px.
    if let Some(t) = transform {
        if let Some(px_local) = gradient_transform_local(t, w, h) {
            let unit_center = Point::new(0.5, 0.5);
            let local = px_local * Matrix::rotate_deg_pivot(-90.0, unit_center);
            return gradient::shaders::sweep_gradient(
                unit_center,
                (0.0, 360.0),
                &clamped_straight_gradient(&colors, &pos),
                &local,
            );
        }
    }
    #[cfg(not(feature = "blood"))]
    let (cx, cy, rotation) = (center.0 * w, center.1 * h, angle - 90.0);
    #[cfg(feature = "blood")]
    let (cx, cy, rotation) = {
        // SAFETY: this export accepts only scalar values.
        let geometry = crate::blood::checked(|| unsafe {
            crystal_paint_angular_geometry(center.0, center.1, angle, w, h)
        });
        (geometry.x, geometry.y, geometry.a)
    };
    let local = Matrix::rotate_deg_pivot(rotation, Point::new(cx, cy));
    gradient::shaders::sweep_gradient(
        Point::new(cx, cy),
        (0.0, 360.0), // full sweep
        &clamped_straight_gradient(&colors, &pos),
        &local,
    )
}

/// Diamond gradient SkSL: `t = |x'| + |y'|`
/// in radius space (`x' = (x − cx)/rx`, `y' = (y − cy)/ry`) sampled against
/// a 1D linear-gradient ramp CHILD shader (Skia has no native diamond).
/// The ramp is a unit-length x-axis gradient eval'd at `(t, 0.5)`.
const DIAMOND_SKSL: &str = r#"
uniform shader ramp;
uniform float2 center;
uniform float2 inv_radius;
half4 main(float2 p) {
    float2 d = abs(p - center) * inv_radius;
    return ramp.eval(float2(d.x + d.y, 0.5));
}
"#;

thread_local! {
    // Compiled once per thread; a compile error is a programmer error: panic
    // with the SkSL error string.
    static DIAMOND_EFFECT: RuntimeEffect = RuntimeEffect::make_for_shader(DIAMOND_SKSL, None)
        .unwrap_or_else(|e| panic!("diamond gradient SkSL failed to compile: {e}"));
}

pub(super) fn diamond_shader(
    stops: &[GradientStop],
    center: (f32, f32),
    radius: (f32, f32),
    w: f32,
    h: f32,
    transform: Option<&[f32; 6]>,
) -> Option<Shader> {
    let (colors, pos) = ramp_stops(stops);
    if colors.is_empty() {
        return None;
    }
    // The 1D ramp child: a clamped linear gradient along x ∈ [0, 1], straight
    // sRGB like every other gradient (D11).
    let ramp = gradient::shaders::linear_gradient(
        (Point::new(0.0, 0.0), Point::new(1.0, 0.0)),
        &clamped_straight_gradient(&colors, &pos),
        None::<&Matrix>,
    )?;
    // Transform present → evaluate the diamond in CANONICAL unit space (center
    // 0.5, radius 0.5 → inv_radius 2), oriented by the authored matrix passed as
    // the RuntimeEffect's local matrix (the SkSL then samples in unit space).
    if let Some(t) = transform {
        if let Some(local) = gradient_transform_local(t, w, h) {
            let uniforms: Vec<u8> = [0.5_f32, 0.5, 2.0, 2.0]
                .iter()
                .flat_map(|f| f.to_ne_bytes())
                .collect();
            return DIAMOND_EFFECT.with(|effect| {
                effect.make_shader(
                    Data::new_copy(&uniforms),
                    &[ChildPtr::Shader(ramp)],
                    Some(&local),
                )
            });
        }
    }
    // Uniform order: center (float2), then inverse radius (float2).
    #[cfg(not(feature = "blood"))]
    let parameters = {
        let (cx, cy) = (center.0 * w, center.1 * h);
        let rx = guard_radius(radius.0 * w, 1.0);
        let ry = guard_radius(radius.1 * h, 1.0);
        [cx, cy, 1.0 / rx, 1.0 / ry]
    };
    #[cfg(feature = "blood")]
    let parameters = {
        // SAFETY: this export accepts only scalar values.
        let geometry = crate::blood::checked(|| unsafe {
            crystal_paint_diamond_geometry(center.0, center.1, radius.0, radius.1, w, h)
        });
        [geometry.x, geometry.y, geometry.a, geometry.b]
    };
    let uniforms: Vec<u8> = parameters.iter().flat_map(|f| f.to_ne_bytes()).collect();
    DIAMOND_EFFECT.with(|effect| {
        effect.make_shader(Data::new_copy(&uniforms), &[ChildPtr::Shader(ramp)], None)
    })
}
