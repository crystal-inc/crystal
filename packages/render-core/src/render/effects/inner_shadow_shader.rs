//! Direct inner-shadow convolution for rectangular and circular-corner contours.
//! Both geometries share uniforms, Gaussian CDFs, and pixel-footprint sampling.

use skia_safe::{
    runtime_effect::ChildPtr, Canvas, Data, Paint, PathBuilder, RuntimeEffect, Shader,
};

use crate::render::effects::{gaussian_cdf::GAUSSIAN_CDF_SKSL, shadow_sigma};
use crate::render::paints::apply_user_blend;
#[cfg(not(feature = "blood"))]
use crate::render::paints::unpack_color4f;
use crate::scene::modifiers::EffectiveLocal;
use crate::scene::paint_data::EffectKind;
use crate::scene::shape::{Kind, Shape};

// The same CDF and pixel-footprint model serves both contour geometries.
const INNER_SHADOW_CDF_SKSL: &str = r#"
uniform float4 geometry; // width, height, offset x, offset y
uniform float4 color;    // straight sRGB rgba, opacity already folded in
uniform float4 sampling; // sigma, local pixel footprint x/y, corner radius

float cdf_integral(float x, float sigma) {
    float z = x / sigma;
    // The erf approximation and Gaussian density share this exponential.
    float gaussian = exp(-0.5 * z * z);
    float sign_z = z < 0.0 ? -1.0 : 1.0;
    float cdf = 0.5 * (1.0 + sign_z * (1.0 - erf_polynomial(abs(z) * 0.70710678118) * gaussian));
    return x * cdf + sigma * 0.39894228040 * gaussian;
}

// Average the Gaussian CDF over the pixel footprint instead of treating its
// centre as a binary mask sample. The zero-sigma limit is exact box coverage.
float pixel_cdf(float x, float sigma, float width) {
    if (sigma <= 0.0001) {
        return clamp(0.5 + x / width, 0.0, 1.0);
    }
    float half_width = 0.5 * width;
    // Avoid cancellation of two large nearly-equal integrals in the interior.
    if (x - half_width >= 8.0 * sigma) { return 1.0; }
    if (x + half_width <= -8.0 * sigma) { return 0.0; }
    return clamp((cdf_integral(x + half_width, sigma)
                - cdf_integral(x - half_width, sigma)) / width, 0.0, 1.0);
}

"#;
pub(super) const RECT_INNER_SHADOW_MAIN: &str = r#"half4 main(float2 p) {
    // Canvas coverage accounts for the portion of the pixel inside the source.
    // Average the hole over that same portion, rather than multiplying two
    // independent edge coverages (which creates a shadow for an identical hole).
    float2 lower = max(p - sampling.yz * 0.5, float2(0.0));
    float2 upper = min(p + sampling.yz * 0.5, geometry.xy);
    if (upper.x <= lower.x || upper.y <= lower.y) { return half4(0.0); }
    float2 width = upper - lower;
    float2 q = (lower + upper) * 0.5 - geometry.zw;
    float bx = pixel_cdf(geometry.x - q.x, sampling.x, width.x)
             - pixel_cdf(-q.x, sampling.x, width.x);
    float by = pixel_cdf(geometry.y - q.y, sampling.x, width.y)
             - pixel_cdf(-q.y, sampling.x, width.y);
    float inside_blur = clamp(bx * by, 0.0, 1.0);
    float alpha = color.a * (1.0 - inside_blur);
    return half4(color.rgb * alpha, alpha);
}
"#;

// One axis is integrated analytically; eight Gaussian-weighted contour slices
// integrate the curved axis. Work and memory do not grow with the blur radius.
// Compare the recorded CSS oracle before changing this quadrature.
const ROUNDED_INNER_SHADOW_MAIN: &str = r#"
half4 main(float2 p) {
    float sigma = sampling.x;
    float radius = sampling.w;
    float2 lo = max(p - sampling.yz * 0.5, float2(0.0));
    float2 hi = min(p + sampling.yz * 0.5, geometry.xy);
    float2 footprint = hi - lo;
    if (footprint.x <= 0.0 || footprint.y <= 0.0) { return half4(0.0); }
    float2 q = (lo + hi) * 0.5 - geometry.zw;
    float bottom = max(0.0, q.y - 5.0*sigma - footprint.y*0.5);
    float top = min(geometry.y, q.y + 5.0*sigma + footprint.y*0.5);
    float step = max(top-bottom, 0.0) / 8.0;
    float coverage = 0.0;
    for (int i=0; i<8; ++i) {
        float a = bottom + float(i)*step;
        float b = a + step;
        float y = (a+b)*0.5;
        float bend = max(max(radius-y, y-(geometry.y-radius)), 0.0);
        float inset = radius-sqrt(max(radius*radius-bend*bend, 0.0));
        float horizontal = pixel_cdf(geometry.x-inset-q.x,sigma,footprint.x)
                         - pixel_cdf(inset-q.x,sigma,footprint.x);
        float vertical = pixel_cdf(q.y-a,sigma,footprint.y)
                       - pixel_cdf(q.y-b,sigma,footprint.y);
        coverage += horizontal*vertical;
    }
    float alpha=color.a*(1.0-clamp(coverage,0.0,1.0));
    return half4(color.rgb*alpha,alpha);
}
"#;

pub(super) fn inner_shadow_source(main: &str) -> String {
    format!("{GAUSSIAN_CDF_SKSL}{INNER_SHADOW_CDF_SKSL}{main}")
}

fn compile_inner_shadow(main: &str) -> RuntimeEffect {
    RuntimeEffect::make_for_shader(inner_shadow_source(main), None)
        .unwrap_or_else(|error| panic!("inner-shadow SkSL failed to compile: {error}"))
}

thread_local! {
    // Fixed-cardinality immutable programs, released with their render thread;
    // per-draw uniforms are owned by Skia's shader/command lifetimes.
    static RECT_INNER_SHADOW_EFFECT: RuntimeEffect = compile_inner_shadow(RECT_INNER_SHADOW_MAIN);
    static ROUNDED_INNER_SHADOW_EFFECT: RuntimeEffect = compile_inner_shadow(ROUNDED_INNER_SHADOW_MAIN);
}

fn inner_shadow_shader(
    canvas: &Canvas,
    size: (f32, f32),
    effect: &crate::scene::paint_data::Effect,
    world_opacity: f32,
    corner_radius: f32,
    program: &'static std::thread::LocalKey<RuntimeEffect>,
) -> Option<Shader> {
    let matrix = canvas.local_to_device_as_3x3();
    if matrix.has_perspective() {
        return None;
    }
    let inverse = matrix.invert()?;
    #[cfg(not(feature = "blood"))]
    let uniforms = {
        let pixel_x = inverse.scale_x().abs() + inverse.skew_x().abs();
        let pixel_y = inverse.skew_y().abs() + inverse.scale_y().abs();
        if !pixel_x.is_finite() || !pixel_y.is_finite() || pixel_x <= 0.0 || pixel_y <= 0.0 {
            return None;
        }
        let mut color = unpack_color4f(effect.rgba);
        color.a *= world_opacity;
        [
            size.0,
            size.1,
            effect.offset.0,
            effect.offset.1,
            color.r,
            color.g,
            color.b,
            color.a,
            shadow_sigma(effect.radius),
            pixel_x,
            pixel_y,
            corner_radius,
        ]
    };
    #[cfg(feature = "blood")]
    let uniforms = inner_shadow_uniforms(&inverse, size, effect, world_opacity, corner_radius)?;
    let mut bytes = [0_u8; 48];
    for (slot, value) in bytes.chunks_exact_mut(4).zip(uniforms) {
        slot.copy_from_slice(&value.to_ne_bytes());
    }
    program.with(|runtime| runtime.make_shader(Data::new_copy(&bytes), &[] as &[ChildPtr], None))
}

#[cfg(feature = "blood")]
unsafe extern "C" {
    fn crystal_paint_inner_shadow_uniforms(
        w: f32,
        h: f32,
        x: f32,
        y: f32,
        rgba: u32,
        opacity: f32,
        radius: f32,
        corner_radius: f32,
        inverse: *const f32,
        inverse_len: usize,
        uniforms: *mut f32,
        uniforms_len: usize,
    ) -> bool;
}

#[cfg(feature = "blood")]
fn inner_shadow_uniforms(
    inverse: &skia_safe::Matrix,
    (w, h): (f32, f32),
    effect: &crate::scene::paint_data::Effect,
    world_opacity: f32,
    corner_radius: f32,
) -> Option<[f32; 12]> {
    let inverse = [
        inverse.scale_x(),
        inverse.skew_x(),
        inverse.skew_y(),
        inverse.scale_y(),
    ];
    let mut uniforms = [0.0; 12];
    // SAFETY: both slices are initialized, disjoint and span their stated lengths.
    let present = crate::blood::checked(|| unsafe {
        crystal_paint_inner_shadow_uniforms(
            w,
            h,
            effect.offset.0,
            effect.offset.1,
            effect.rgba,
            world_opacity,
            effect.radius,
            corner_radius,
            inverse.as_ptr(),
            inverse.len(),
            uniforms.as_mut_ptr(),
            uniforms.len(),
        )
    });
    present.then_some(uniforms)
}

fn rect_inner_shadow_shader(
    canvas: &Canvas,
    eff: &EffectiveLocal,
    effect: &crate::scene::paint_data::Effect,
    world_opacity: f32,
) -> Option<Shader> {
    inner_shadow_shader(
        canvas,
        (eff.w, eff.h),
        effect,
        world_opacity,
        0.0,
        &RECT_INNER_SHADOW_EFFECT,
    )
}

/// Apply the same complement identity directly to a circular-corner RRect.
/// This samples its contour mathematically, not a tile or an offscreen image.
/// Zero blur, spread, unequal/elliptical corners and arbitrary contours retain
/// their existing exact geometric/morphology implementations.
pub(super) fn draw_rounded_inner_shadow(
    canvas: &Canvas,
    source: &skia_safe::Path,
    effect: &crate::scene::paint_data::Effect,
    world_opacity: f32,
) -> bool {
    if effect.spread != 0.0 || shadow_sigma(effect.radius) <= 0.0 || source.is_inverse_fill_type() {
        return false;
    }
    let Some(rrect) = source.is_rrect() else {
        return false;
    };
    let corner = rrect.radii_ref()[0];
    if corner.x <= 0.0
        || corner.x != corner.y
        || rrect.radii_ref().iter().any(|value| *value != corner)
    {
        return false;
    }
    let Some(shader) = inner_shadow_shader(
        canvas,
        (rrect.width(), rrect.height()),
        effect,
        world_opacity,
        corner.x,
        &ROUNDED_INNER_SHADOW_EFFECT,
    ) else {
        return false;
    };
    let mut paint = Paint::default();
    paint.set_anti_alias(true);
    paint.set_shader(shader);
    apply_user_blend(&mut paint, effect.blend_mode);
    // A path may contain a rounded rectangle away from its local origin.
    // Normalize its shader coordinates without changing the actual contour.
    let bounds = rrect.rect();
    canvas.save();
    canvas.translate((bounds.left, bounds.top));
    canvas.draw_rrect(rrect.with_offset((-bounds.left, -bounds.top)), &paint);
    canvas.restore();
    true
}

pub(super) fn draw_rect_inner_shadow(
    canvas: &Canvas,
    shape: &Shape,
    eff: &EffectiveLocal,
    effect: &crate::scene::paint_data::Effect,
    world_opacity: f32,
) -> bool {
    if effect.spread != 0.0
        || !matches!(
            shape.kind,
            Kind::Rect | Kind::Frame | Kind::Section | Kind::Image
        )
        || eff.corner_radius.iter().any(|radius| *radius > 0.0)
    {
        return false;
    }
    let Some(shader) = rect_inner_shadow_shader(canvas, eff, effect, world_opacity) else {
        return false;
    };
    let mut paint = Paint::default();
    paint.set_anti_alias(true);
    paint.set_shader(shader);
    apply_user_blend(&mut paint, effect.blend_mode);
    canvas.draw_rect(skia_safe::Rect::from_wh(eff.w, eff.h), &paint);
    true
}

/// Exercise both inner-shadow shader programs during renderer start-up so
/// their first GPU pipeline compilation never lands in the first drag frame.
pub(crate) fn warm_inner_shadow_shaders(canvas: &Canvas) -> bool {
    let eff = EffectiveLocal {
        x: 0.0,
        y: 0.0,
        w: 24.0,
        h: 24.0,
        rotation: 0.0,
        skew: 0.0,
        flip_horizontal: false,
        corner_radius: [0.0; 4],
    };
    let effect = crate::scene::paint_data::Effect {
        program: None,
        kind: EffectKind::InnerShadow,
        blend_mode: crate::scene::paint_data::BlendMode::Normal,
        visible: true,
        rgba: 0x000000A0,
        offset: (0.0, 2.0),
        radius: 6.0,
        spread: 0.0,
    };
    canvas.save();
    canvas.translate((34.0, 2.0));
    let rectangle_warmed = draw_rect_inner_shadow(canvas, &Shape::default(), &eff, &effect, 1.0);
    canvas.restore();
    let rounded = PathBuilder::new()
        .add_rrect(
            skia_safe::RRect::new_rect_xy(skia_safe::Rect::from_wh(eff.w, eff.h), 6.0, 6.0),
            None,
            None,
        )
        .detach();
    canvas.save();
    canvas.translate((34.0, 30.0));
    let rounded_warmed = draw_rounded_inner_shadow(canvas, &rounded, &effect, 1.0);
    canvas.restore();
    rectangle_warmed && rounded_warmed
}
