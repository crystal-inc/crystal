// Paint-data → `skia_safe::Paint` conversion: solid colors + the four
// gradient kinds (linear / radial / angular / diamond), in LOCAL shape space
// `(0, 0, w, h)` — D10 puts placement on the canvas matrix, so gradient
// geometry never sees x/y/rotation.
//
// COLOR SEMANTICS (D11 — pinned, not incidental): gradient stops interpolate
// in STRAIGHT (unpremultiplied) sRGB — `Interpolation { in_premul: No,
// color_space: Destination, hue_method: Shorter }` is set EXPLICITLY on every
// gradient. Parity caveat: "matches today's TS renderer" holds for
// LINEAR/RADIAL only (Canvas2D `addColorStop` and PixiJS fill textures lerp
// raw sRGB bytes). For ANGULAR/DIAMOND today's TS renderer routes through
// GradientPatternCache → sampleGradient → interpolateColor, which
// interpolates stops in OKLCH — so D11's straight-sRGB unification is a
// DELIBERATE visible shift for those two types (re-baseline class), not a
// behavior-preserving port. Straight (not premultiplied) is the shared
// semantic across all four: a red→transparent-blue gradient drags the blue
// COLOR in at the midpoint (rgb≈(127,0,127) @ a≈127), it does not fade
// premultiplied red.
//
// OPACITY MODEL: stop alphas are STRAIGHT `0xRRGGBBAA` channels and live in
// the shader; the fill/stroke-level `opacity` is applied as the PAINT's alpha.
// `Paint::set_alpha_f` SETS the color's alpha (it does not multiply) — for a
// shader paint that alpha multiplies the shader output (exactly the
// fill-opacity semantic), while for a solid paint we fold
// `packed_alpha × opacity` ourselves before `set_color4f`.
//
// PARITY SOURCES (TS renderer):
//   - linear / radial geometry + stop clamping: `packages/renderer/src/shapes/helpers.ts:28-65`
//   - angular / diamond math: `packages/renderer/src/rendering/GradientPatternCache.ts:62-76`

use skia_safe::{
    gradient::{self, interpolation, Gradient, Interpolation},
    runtime_effect::ChildPtr,
    Color, Color4f, ColorSpace, Data, Matrix, Paint, Point, RuntimeEffect, Shader, TileMode,
};

use crate::render::blend::linear_burn_blender;
use crate::scene::paint_data::{BlendMode, GradientStop, Paint as PaintData};

/// Apply a USER blend mode to `paint` — the ONE seam every user-blend apply
/// site routes through. Almost every mode maps 1:1 onto a native
/// `SkBlendMode` (`set_blend_mode`); LINEAR BURN has NO native Skia mode, so it
/// rides the custom SkSL `linear_burn_blender` (`render::blend`, proven
/// pixel-exact against the separable-composite reference) via `set_blender`.
///
/// A `Paint` carries a blender OR a blend_mode, never both — this dispatch
/// picks exactly one, so a linear-burn paint is `set_blender`-only and every
/// other paint is `set_blend_mode`-only. `skia_blend` is never reached with
/// `LinearBurn` (this branches it out first).
pub fn apply_user_blend(paint: &mut Paint, mode: BlendMode) {
    match mode {
        BlendMode::LinearBurn => {
            paint.set_blender(linear_burn_blender());
        }
        _ => {
            paint.set_blend_mode(skia_blend(mode));
        }
    }
}

/// Map a wire `BlendMode` onto Skia's native compositing mode — paint
/// vocabulary, so it lives here next to `skia_paint`. The 16 native modes map
/// 1:1 onto Skia's CSS-compatible blend set (`normal` → `SrcOver`, `linear-dodge`
/// → `Plus`). Two modes are NON-native and must be dispatched BEFORE reaching
/// here (both debug-assert + `SrcOver` fallback, harmless in release):
///   * `PassThrough` — a CONTAINER-core concept (D4); the wire writer maps an
///     absent fill/stroke blend to `normal`, so it never rides a paint.
///   * `LinearBurn` — has no native `SkBlendMode`; `apply_user_blend` routes it
///     to the custom `linear_burn_blender`, so `skia_blend(LinearBurn)` is a
///     programmer error (a caller bypassed `apply_user_blend`).
pub fn skia_blend(mode: BlendMode) -> skia_safe::BlendMode {
    use skia_safe::BlendMode as Sk;
    match mode {
        BlendMode::PassThrough => {
            debug_assert!(
                false,
                "pass-through blend on a fill/stroke violates the wire contract"
            );
            Sk::SrcOver
        }
        BlendMode::LinearBurn => {
            debug_assert!(
                false,
                "linear-burn has no native Skia mode — must route through apply_user_blend"
            );
            Sk::SrcOver
        }
        BlendMode::Normal => Sk::SrcOver,
        BlendMode::Multiply => Sk::Multiply,
        BlendMode::Screen => Sk::Screen,
        BlendMode::Overlay => Sk::Overlay,
        BlendMode::Darken => Sk::Darken,
        BlendMode::Lighten => Sk::Lighten,
        BlendMode::ColorDodge => Sk::ColorDodge,
        BlendMode::ColorBurn => Sk::ColorBurn,
        BlendMode::HardLight => Sk::HardLight,
        BlendMode::SoftLight => Sk::SoftLight,
        BlendMode::Difference => Sk::Difference,
        BlendMode::Exclusion => Sk::Exclusion,
        BlendMode::Hue => Sk::Hue,
        BlendMode::Saturation => Sk::Saturation,
        BlendMode::Color => Sk::Color,
        BlendMode::Luminosity => Sk::Luminosity,
        // Additive compositing: Skia's native `Plus` clamps src+dst per channel
        // — exactly "Plus lighter" / the mainstream tool's LINEAR_DODGE. (Its darkening
        // twin, LinearBurn, is dispatched above via the custom blender, never here.)
        BlendMode::LinearDodge => Sk::Plus,
    }
}

/// D11: straight (unpremultiplied) sRGB interpolation, pinned explicitly on
/// every gradient — never rely on a default that an skia-safe upgrade could
/// silently change. `Destination` color space = the raw byte lerp Canvas2D /
/// PixiJS perform (the parity source's behavior).
fn straight_srgb() -> Interpolation {
    Interpolation {
        in_premul: interpolation::InPremul::No,
        color_space: interpolation::ColorSpace::Destination,
        hue_method: interpolation::HueMethod::Shorter,
    }
}

/// Unpack a wire straight-alpha `0xRRGGBBAA` into a skia 8-bit `Color`.
/// `pub(crate)`: the one ARGB-byte unpack shared by the text + chrome paths.
/// (Sibling unpacks, deliberately distinct: `unpack_color4f` → normalized `Color4f`;
/// `background.rs::rgb_color` → a 24-bit `0xRRGGBB` no-alpha `from_rgb`.)
/// `#[inline]`: a trivial bit-unpack called per text run — inlined so the shared
/// helper is identical to the former inline expressions.
#[inline]
pub(crate) fn rgba_color(rgba: u32) -> Color {
    Color::from_argb(
        (rgba & 0xff) as u8,
        ((rgba >> 24) & 0xff) as u8,
        ((rgba >> 16) & 0xff) as u8,
        ((rgba >> 8) & 0xff) as u8,
    )
}

/// Unpack a straight-alpha `0xRRGGBBAA` into a straight-alpha `Color4f`.
/// `pub(crate)`: also the drop-shadow color unpack (`render/effects.rs`).
pub(crate) fn unpack_color4f(rgba: u32) -> Color4f {
    Color4f::new(
        ((rgba >> 24) & 0xff) as f32 / 255.0,
        ((rgba >> 16) & 0xff) as f32 / 255.0,
        ((rgba >> 8) & 0xff) as f32 / 255.0,
        (rgba & 0xff) as f32 / 255.0,
    )
}

/// Stops → parallel (colors, positions) arrays for the Skia gradient API.
/// Positions are NaN-guarded + clamped to [0, 1] (helpers.ts:34-37 — the
/// last-line defence so a drag-overshot stop like 1.00191 never bricks the
/// pipeline), then sorted ascending (GradientPatternCache.ts:60; Skia requires
/// monotonic positions where Canvas2D tolerated any order).
fn ramp_stops(stops: &[GradientStop]) -> (Vec<Color4f>, Vec<f32>) {
    let mut pairs: Vec<(f32, Color4f)> = stops
        .iter()
        .map(|s| {
            let pos = if s.position.is_finite() {
                s.position.clamp(0.0, 1.0)
            } else {
                0.0
            };
            (pos, unpack_color4f(s.rgba))
        })
        .collect();
    pairs.sort_by(|a, b| a.0.total_cmp(&b.0));
    (
        pairs.iter().map(|p| p.1).collect(),
        pairs.iter().map(|p| p.0).collect(),
    )
}

/// Assemble a clamped, straight-sRGB (D11) `Gradient` spec over prepared
/// (colors, positions) slices — shared by all four gradient builders.
fn clamped_straight_gradient<'a>(colors: &'a [Color4f], pos: &'a [f32]) -> Gradient<'a> {
    Gradient::new(
        gradient::Colors::new(colors, Some(pos), TileMode::Clamp, None::<ColorSpace>),
        straight_srgb(),
    )
}

/// Linear gradient over the LOCAL box (helpers.ts:40-51): the angle's
/// cos/sin sweep the unit box, then start/end map onto (w, h) —
/// `start = ((0.5 − cos·0.5)·w, (0.5 − sin·0.5)·h)`, `end` mirrored.
///
/// SHEAR FIDELITY (flagged for the B.7 visual-parity gate): PixiJS computes
/// `t` in UNIT space — it normalizes x/w and y/h BEFORE projecting onto the
/// gradient axis — so on non-square bounds with diagonal angles today's
/// iso-lines are SHEARED (not perpendicular to the start→end axis). Our
/// px-space endpoints yield true perpendicular iso-lines: the endpoints (and
/// every axis-aligned angle) agree exactly, the diagonal midfield differs.
/// If unit-space parity turns out to matter at B.7, define the gradient in
/// unit space and apply a `scale(w, h)` local matrix instead.
/// The Skia LOCAL matrix for a gradient carrying an explicit 2×3 `transform`.
///
/// The engine `transform` maps NORMALIZED box space [0,1]² → gradient-unit
/// space (row-major `[m00, m01, m02, m10, m11, m12]`). A Skia shader's local
/// matrix maps SHADER (gradient-unit) space → USER (local px) space, so it is
/// the inverse of the px→unit map `T · scale(1/w, 1/h)` — i.e.
/// `scale(w, h) · T⁻¹`. Feeding a CANONICAL unit-space base gradient (linear
/// 0→1 along x, unit circle centered 0.5, …) through this matrix reproduces the
/// authored rotation / shear / scale faithfully. `None` when `T` is singular
/// (degenerate authored matrix) — the caller then falls back to its
/// axis-aligned geometry, never a panic.
fn gradient_transform_local(t: &[f32; 6], w: f32, h: f32) -> Option<Matrix> {
    // Row-major 2×3 → Skia's row-major 3×3 (last row [0, 0, 1]).
    let m = Matrix::new_all(t[0], t[1], t[2], t[3], t[4], t[5], 0.0, 0.0, 1.0);
    let inv = m.invert()?;
    if !inv.is_finite() {
        return None;
    }
    Some(Matrix::scale((w, h)) * inv)
}

fn linear_shader(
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
    let rad = angle.to_radians();
    let (sin, cos) = rad.sin_cos();
    let start = Point::new((0.5 - cos * 0.5) * w, (0.5 - sin * 0.5) * h);
    let end = Point::new((0.5 + cos * 0.5) * w, (0.5 + sin * 0.5) * h);
    gradient::shaders::linear_gradient(
        (start, end),
        &clamped_straight_gradient(&colors, &pos),
        None::<&Matrix>,
    )
}

/// TS-parity radius guard (`|| 0.001` at helpers.ts:54, `|| 1` at
/// GradientPatternCache.ts:71-72), hardened for Rust: JS `||` only catches
/// the falsy 0/NaN, but a non-finite or negative component here would feed
/// NaN (or an inverted axis) into the local matrix — so ALL degenerate
/// values (non-finite or ≤ 0) collapse to the same fallback the zero guard
/// uses, keeping the paint deterministic instead of panicking/garbage.
fn guard_radius(v: f32, fallback: f32) -> f32 {
    if v.is_finite() && v > 0.0 {
        v
    } else {
        fallback
    }
}

/// Radial gradient (helpers.ts:53-65): center and radius are normalized over
/// the bounds, and Pixi's local texture space maps the 0..1 box NON-uniformly
/// onto w×h — so the painted semi-axes are `(radius.x·w, radius.y·h)`. Skia's
/// radial is circular: bake the radius `R = radius.x·w`, then scale the y axis
/// by `(radius.y·h) / (radius.x·w)` around the center via the local matrix
/// (Pixi's `scale: radius.y / radius.x` at helpers.ts:54, re-expressed in px
/// space). Degenerate radius components (zero, negative, non-finite) collapse
/// to helpers.ts:54's `|| 0.001` fallback via `guard_radius`.
fn radial_shader(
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
    // encodes the full ellipse — using both would double-count).
    if let Some(t) = transform {
        if let Some(local) = gradient_transform_local(t, w, h) {
            return gradient::shaders::radial_gradient(
                (Point::new(0.5, 0.5), 0.5),
                &clamped_straight_gradient(&colors, &pos),
                &local,
            );
        }
    }
    let (cx, cy) = (center.0 * w, center.1 * h);
    let rx = guard_radius(radius.0, 0.001);
    let r_px = rx * w;
    let sy = (guard_radius(radius.1, 0.001) * h) / r_px;
    let local = Matrix::translate((cx, cy))
        * Matrix::scale((1.0, sy))
        * Matrix::translate((-cx, -cy));
    gradient::shaders::radial_gradient(
        (Point::new(cx, cy), r_px),
        &clamped_straight_gradient(&colors, &pos),
        &local,
    )
}

/// Angular (sweep) gradient (GradientPatternCache.ts:66-69): today's renderer
/// computes `t = ((atan2(dy, dx) − offsetAngle + π/2) mod 2π) / 2π` — t = 0 at
/// 12 o'clock, sweeping clockwise. Skia's sweep starts at 3 o'clock and, in
/// y-down canvas space, ALSO runs clockwise — so the mapping is ONLY a
/// `(angle − 90)°` rotation of gradient space about the center (no direction
/// flip).
fn angular_shader(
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
    let (cx, cy) = (center.0 * w, center.1 * h);
    let local = Matrix::rotate_deg_pivot(angle - 90.0, Point::new(cx, cy));
    gradient::shaders::sweep_gradient(
        Point::new(cx, cy),
        (0.0, 360.0), // full sweep
        &clamped_straight_gradient(&colors, &pos),
        &local,
    )
}

/// Diamond gradient SkSL (GradientPatternCache.ts:71-75): `t = |x'| + |y'|`
/// in radius space — `x' = (x − cx)/rx`, `y' = (y − cy)/ry` — sampled against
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
    // Compiled once per thread; a compile error is a programmer error — panic
    // with the SkSL error string.
    static DIAMOND_EFFECT: RuntimeEffect = RuntimeEffect::make_for_shader(DIAMOND_SKSL, None)
        .unwrap_or_else(|e| panic!("diamond gradient SkSL failed to compile: {e}"));
}

fn diamond_shader(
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
    let (cx, cy) = (center.0 * w, center.1 * h);
    // Radii in LOCAL px with the `|| 1` guard from GradientPatternCache.ts:71-72
    // (hardened: non-finite / negative also fall back — see `guard_radius`).
    let rx = guard_radius(radius.0 * w, 1.0);
    let ry = guard_radius(radius.1 * h, 1.0);
    // Uniform bytes in declaration order: center (float2) + inv_radius (float2).
    let uniforms: Vec<u8> = [cx, cy, 1.0 / rx, 1.0 / ry]
        .iter()
        .flat_map(|f| f.to_ne_bytes())
        .collect();
    DIAMOND_EFFECT.with(|effect| {
        effect.make_shader(
            Data::new_copy(&uniforms),
            &[ChildPtr::Shader(ramp)],
            None,
        )
    })
}

/// Attach a gradient shader + the fill-level opacity. `set_alpha_f` SETS the
/// paint color's alpha; with a shader attached that alpha multiplies the
/// shader output — stop alphas stay in the shader, opacity rides on the paint.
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

/// Convert one `Paint` data value into a ready-to-draw `skia_safe::Paint`.
///
/// * `opacity` — the fill/stroke-level opacity in [0, 1] (NOT baked into stop
///   colors; see the module's opacity model).
/// * `w` / `h` — the shape's LOCAL bounds; gradient geometry (angle box,
///   normalized centers/radii) is resolved against them.
/// * `flatten_gradients` — the per-effect device-size LOD decision (computed per
///   shape in the paint walk via `gradient_below_perceptible`): when set (the
///   gradient's shape is a near-dot on screen), every gradient kind paints as a
///   SOLID of its first stop (the same degenerate-shader path `apply_gradient`
///   already takes — opacity folded, transparent when stop-less). Solids are
///   unaffected.
/// * `anti_alias` — INTERACTION FAST-MODE gate (B1): `true` at rest (the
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
    // LOD flatten routes through `apply_gradient`'s no-shader branch so the
    // flattened color matches the degenerate-gradient fallback byte-for-byte.
    match paint {
        PaintData::Solid { rgba } => {
            // Straight alpha: final alpha = packed alpha × fill opacity, folded
            // here because set_color4f REPLACES the whole color.
            let c = unpack_color4f(*rgba);
            sk.set_color4f(Color4f::new(c.r, c.g, c.b, c.a * opacity), None);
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

#[cfg(test)]
mod tests {
    use super::*;
    use skia_safe::{surfaces, Rect, Surface};

    const RED: u32 = 0xFF0000FF;
    const BLUE: u32 = 0x0000FFFF;

    fn stops(list: &[(f32, u32)]) -> Vec<GradientStop> {
        list.iter()
            .map(|&(position, rgba)| GradientStop { position, rgba })
            .collect()
    }

    /// Fill a w×h rect on a fresh raster surface with the given paint data —
    /// the same paint-to-surface idiom as `render/paint.rs`'s tests.
    fn paint_rect(paint_data: &PaintData, opacity: f32, w: i32, h: i32) -> Surface {
        let mut surface = surfaces::raster_n32_premul((w, h)).expect("raster surface");
        let paint = skia_paint(paint_data, opacity, w as f32, h as f32, false, true);
        surface
            .canvas()
            .draw_rect(Rect::from_wh(w as f32, h as f32), &paint);
        surface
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

    /// Per-channel closeness — gradients are device-computed (pixel-center
    /// sampling + premul round-trips), so goldens carry a small tolerance.
    fn assert_px_close(got: [u8; 4], want: [u8; 4], tol: i16, ctx: &str) {
        for (i, (&g, &w)) in got.iter().zip(want.iter()).enumerate() {
            let d = (g as i16 - w as i16).abs();
            assert!(
                d <= tol,
                "{ctx}: channel {i} differs by {d} (got {got:?}, want {want:?})"
            );
        }
    }

    #[test]
    fn solid_folds_packed_alpha_with_fill_opacity() {
        // Packed straight alpha 0x80 (128) × opacity 0.5 → final a ≈ 64,
        // color channels unchanged (straight alpha — color does not darken).
        let mut s = paint_rect(&PaintData::Solid { rgba: 0xFF000080 }, 0.5, 16, 16);
        assert_px_close(read_px(&mut s, 8, 8), [255, 0, 0, 64], 2, "a=128 × 0.5");

        // Opacity 1 keeps the packed alpha untouched.
        let mut s = paint_rect(&PaintData::Solid { rgba: 0x00FF0080 }, 1.0, 16, 16);
        assert_px_close(read_px(&mut s, 8, 8), [0, 255, 0, 128], 2, "a=128 × 1");
    }

    #[test]
    fn linear_45deg_red_blue_endpoints_and_midpoint() {
        // helpers.ts:40-51 on a 200×200 box, angle 45°: cos = sin = 0.70711 →
        // start = (29.289, 29.289), end = (170.711, 170.711), axis length 200.
        // t(p) = ((p − start) · dir) / 200 with dir = (0.70711, 0.70711).
        let data = PaintData::Linear {
            stops: stops(&[(0.0, RED), (1.0, BLUE)]),
            angle: 45.0,
            transform: None,
        };
        let mut s = paint_rect(&data, 1.0, 200, 200);

        // (0,0) center (0.5, 0.5): t = −0.204 → clamps to the red end.
        assert_px_close(read_px(&mut s, 0, 0), [255, 0, 0, 255], 3, "t<0 corner");
        // (100,100) center (100.5, 100.5): t = 0.5035 → r = 126.6, b = 128.4.
        assert_px_close(read_px(&mut s, 100, 100), [127, 0, 128, 255], 3, "midpoint");
        // (199,199) center (199.5, 199.5): t = 1.204 → clamps to the blue end.
        assert_px_close(read_px(&mut s, 199, 199), [0, 0, 255, 255], 3, "t>1 corner");
    }

    #[test]
    fn radial_elliptical_rx_ne_ry() {
        // 200×200, center (0.5, 0.5) → (100, 100) px, radius (0.5, 0.25) →
        // semi-axes (100, 50) px (helpers.ts:53-65: radius.x·w / radius.y·h).
        // Gradient-space distance: sqrt(dx² + (dy / 0.5)²) / 100.
        let data = PaintData::Radial {
            stops: stops(&[(0.0, RED), (1.0, BLUE)]),
            center: (0.5, 0.5),
            radius: (0.5, 0.25),
            transform: None,
        };
        let mut s = paint_rect(&data, 1.0, 200, 200);

        // (150,100): center (150.5, 100.5) → dist = sqrt(50.5² + 1²) = 50.51
        // → t = 0.5051 → r = 126.2, b = 128.8 (≈ halfway along x).
        assert_px_close(read_px(&mut s, 150, 100), [126, 0, 129, 255], 3, "+50px along x");
        // (100,125): center (100.5, 125.5) → dist = sqrt(0.5² + 51²) = 51.0
        // → t = 0.510 → ≈ halfway along y at only 25px (ry is half of rx).
        assert_px_close(read_px(&mut s, 100, 125), [125, 0, 130, 255], 3, "+25px along y");
        // (100,150): center (100.5, 150.5) → dist = 101 → t > 1 → blue end.
        // SAME 50px offset as the x probe above — ellipticity pinned: along x
        // it's the midpoint, along y it's already the end color.
        assert_px_close(read_px(&mut s, 100, 150), [0, 0, 255, 255], 3, "+50px along y");
    }

    #[test]
    fn radial_non_square_bounds_uses_px_space_axis_ratio() {
        // 200×100 bounds, center (0.5, 0.5) → (100, 50) px, radius (0.5, 0.25)
        // → painted semi-axes (radius.x·w, radius.y·h) = (100, 25) px. The
        // y-axis scale must be (ry·h)/(rx·w) = 25/100 = 0.25 — the naive
        // ry/rx = 0.5 would paint a 50 px y-semi-axis instead, putting every
        // y probe below at HALF its expected t. Only non-square bounds
        // discriminate the two (on squares h = w and the factors coincide).
        let data = PaintData::Radial {
            stops: stops(&[(0.0, RED), (1.0, BLUE)]),
            center: (0.5, 0.5),
            radius: (0.5, 0.25),
            transform: None,
        };
        let mut s = paint_rect(&data, 1.0, 200, 100);

        // ~+50px along y — probe (100, 95), pixel center (100.5, 95.5) → dy =
        // 45.5 (y = 100 would fall outside the 100px-tall surface): well past
        // the 25 px y-semi-axis, t = sqrt(0.5² + (45.5/0.25)²)/100 ≈ 1.82 →
        // clamped blue end. Naive ry/rx gives t ≈ 0.91 (r ≈ 23, b ≈ 232).
        assert_px_close(read_px(&mut s, 100, 95), [0, 0, 255, 255], 3, "+45.5px along y");
        // +12.5px along y — probe (100, 62), dy = 12.5, dx = 0.5 →
        // t = sqrt(0.5² + (12.5/0.25)²)/100 = 0.5000 → r = 127.5, b = 127.5.
        // Naive ry/rx gives t = 0.25 (r = 191, b = 64) — the discriminator.
        assert_px_close(read_px(&mut s, 100, 62), [127, 0, 128, 255], 3, "+12.5px along y");
        // +50px along x — probe (150, 50), dx = 50.5, dy = 0.5 →
        // t = sqrt(50.5² + (0.5/0.25)²)/100 = 0.5054 → r = 126.1, b = 128.9:
        // the x semi-axis (rx·w = 100 px) is untouched by the y-axis scale.
        assert_px_close(read_px(&mut s, 150, 50), [126, 0, 129, 255], 3, "+50px along x");
    }

    #[test]
    fn non_finite_radius_does_not_panic_and_paints_deterministically() {
        // NaN radius components take the SAME fallback as the zero guard
        // (radial → 0.001 normalized, diamond → 1 px via `guard_radius`): the
        // gradient degenerates to a near-point, so a probe away from center
        // sits past t = 1 → the clamped end color. No panic, no NaN matrix.
        let radial = PaintData::Radial {
            stops: stops(&[(0.0, RED), (1.0, BLUE)]),
            center: (0.5, 0.5),
            radius: (f32::NAN, f32::NAN),
            transform: None,
        };
        let mut s = paint_rect(&radial, 1.0, 16, 16);
        // rx → 0.001 → R = 0.016 px; (12,12) is ~6.4 px out → t ≫ 1 → blue.
        assert_px_close(read_px(&mut s, 12, 12), [0, 0, 255, 255], 2, "radial NaN radius");

        let diamond = PaintData::Diamond {
            stops: stops(&[(0.0, RED), (1.0, BLUE)]),
            center: (0.5, 0.5),
            radius: (f32::NAN, 0.5),
            transform: None,
        };
        let mut s = paint_rect(&diamond, 1.0, 16, 16);
        // rx·w = NaN → 1 px; (12,12): t = 4.5/1 + 4.5/8 = 5.06 → blue end.
        assert_px_close(read_px(&mut s, 12, 12), [0, 0, 255, 255], 2, "diamond NaN rx");
    }

    #[test]
    fn angular_starts_at_12_oclock_clockwise() {
        // GradientPatternCache.ts:66-69: t = 0 at 12 o'clock, clockwise sweep.
        // Skia's sweep starts at 3 o'clock (also clockwise in y-down) → the
        // −90° offset is the ONLY correction, no direction flip.
        let data = PaintData::Angular {
            stops: stops(&[(0.0, RED), (1.0, BLUE)]),
            center: (0.5, 0.5),
            angle: 0.0,
            transform: None,
        };
        let mut s = paint_rect(&data, 1.0, 200, 200);

        // 12 o'clock (100,20): center (100.5, 20.5) → atan2 ≈ −89.64° →
        // t ≈ 0.001 → the red start.
        assert_px_close(read_px(&mut s, 100, 20), [255, 0, 0, 255], 3, "12 o'clock");
        // 3 o'clock (180,100): atan2 ≈ 0.36° → t ≈ 0.251 → quarter sweep:
        // r = 255·0.749 = 191, b = 64. (A counter-clockwise sweep would give
        // t = 0.749 here — this pixel pins the direction.)
        assert_px_close(read_px(&mut s, 180, 100), [191, 0, 64, 255], 3, "3 o'clock");
        // 6 o'clock (100,180): t ≈ 0.499 → the straight-sRGB midpoint.
        assert_px_close(read_px(&mut s, 100, 180), [128, 0, 127, 255], 3, "6 o'clock");

        // The paint-data angle rotates the start: angle = 90° puts t = 0 at
        // 3 o'clock, and 6 o'clock becomes the quarter sweep.
        let rotated = PaintData::Angular {
            stops: stops(&[(0.0, RED), (1.0, BLUE)]),
            center: (0.5, 0.5),
            angle: 90.0,
            transform: None,
        };
        let mut s = paint_rect(&rotated, 1.0, 200, 200);
        assert_px_close(read_px(&mut s, 180, 100), [255, 0, 0, 255], 3, "rotated start");
        assert_px_close(read_px(&mut s, 100, 180), [191, 0, 64, 255], 3, "rotated quarter");
    }

    #[test]
    fn diamond_runtime_effect_manhattan_ramp() {
        // GradientPatternCache.ts:71-75: t = |dx|/rx + |dy|/ry. 200×200,
        // center (100,100) px, rx = ry = 100 px.
        let data = PaintData::Diamond {
            stops: stops(&[(0.0, RED), (1.0, BLUE)]),
            center: (0.5, 0.5),
            radius: (0.5, 0.5),
            transform: None,
        };
        let mut s = paint_rect(&data, 1.0, 200, 200);

        // Center (100,100): pixel center (100.5, 100.5) → t = 0.01 → ≈ red.
        assert_px_close(read_px(&mut s, 100, 100), [252, 0, 3, 255], 3, "center");
        // (150,100): t = (50.5 + 0.5)/100 = 0.51.
        assert_px_close(read_px(&mut s, 150, 100), [125, 0, 130, 255], 3, "axis probe");
        // (125,125): t = (25.5 + 25.5)/100 = 0.51 — the SAME value as the axis
        // probe: |x| + |y| isocontours are diagonal lines (a radial gradient
        // would give t = 0.36 here — this pixel pins the Manhattan metric).
        assert_px_close(read_px(&mut s, 125, 125), [125, 0, 130, 255], 3, "diagonal probe");
        // (150,150): t = 1.01 → clamps to the blue end.
        assert_px_close(read_px(&mut s, 150, 150), [0, 0, 255, 255], 2, "t>1");
    }

    #[test]
    fn transparent_stop_interpolates_straight_not_premul_d11() {
        // D11 golden: red → FULLY TRANSPARENT blue (0x0000FF00). Straight
        // interpolation drags the blue COLOR in: midpoint ≈ rgb(127, 0, 127)
        // at a ≈ 127. Premultiplied interpolation would instead fade red out
        // (≈ rgb(255, 0, 0) at a ≈ 127, blue ≈ 0) — the blue channel is the
        // discriminator.
        let data = PaintData::Linear {
            stops: stops(&[(0.0, RED), (1.0, 0x0000FF00)]),
            angle: 0.0, // left → right: start (0, 100), end (200, 100)
            transform: None,
        };
        let mut s = paint_rect(&data, 1.0, 200, 200);

        // Left edge: t ≈ 0.0025 → opaque red.
        assert_px_close(read_px(&mut s, 0, 100), [254, 0, 1, 254], 3, "left edge");
        // Midpoint (100,100): t = 0.5025 → straight lerp (126.9, 0, 128.1)
        // @ a = 126.9; ±4 covers the premul-store/unpremul-read round-trip.
        assert_px_close(read_px(&mut s, 100, 100), [127, 0, 128, 127], 4, "midpoint");
    }

    #[test]
    fn gradient_fill_opacity_multiplies_shader_alpha() {
        // Opaque stops × fill opacity 0.5: the shader keeps full stop alphas,
        // the paint alpha halves the output everywhere.
        let data = PaintData::Linear {
            stops: stops(&[(0.0, RED), (1.0, BLUE)]),
            angle: 0.0,
            transform: None,
        };
        let mut s = paint_rect(&data, 0.5, 200, 200);

        // (2,100): t = 0.0125 → straight (251.8, 0, 3.2) @ a = 128.
        assert_px_close(read_px(&mut s, 2, 100), [252, 0, 3, 128], 3, "near red end");
        // (197,100): t = 0.9875 → straight (3.2, 0, 251.8) @ a = 128.
        assert_px_close(read_px(&mut s, 197, 100), [3, 0, 252, 128], 3, "near blue end");
    }

    #[test]
    fn stop_positions_are_nan_guarded_clamped_and_sorted() {
        // helpers.ts:34-37 last-line defence: NaN → 0, overshoot 1.5 → 1; and
        // the (blue-first) input order must not matter (sorted by position).
        let data = PaintData::Linear {
            stops: stops(&[(1.5, BLUE), (f32::NAN, RED)]),
            angle: 0.0,
            transform: None,
        };
        let mut s = paint_rect(&data, 1.0, 200, 200);
        assert_px_close(read_px(&mut s, 1, 100), [253, 0, 2, 255], 3, "red @ guarded 0");
        assert_px_close(read_px(&mut s, 198, 100), [2, 0, 253, 255], 3, "blue @ clamped 1");
    }

    #[test]
    fn empty_stop_list_paints_nothing() {
        let data = PaintData::Linear {
            stops: vec![],
            angle: 0.0,
            transform: None,
        };
        let mut s = paint_rect(&data, 1.0, 16, 16);
        assert_eq!(read_px(&mut s, 8, 8), [0, 0, 0, 0]);
    }

    #[test]
    fn flatten_gradients_paints_first_stop_solid_with_opacity_folded() {
        // LOD solid-fills: flatten=true paints the FIRST stop everywhere —
        // both ends of a red→blue ramp read red — and the fill opacity still
        // folds into the alpha (0.5 → a = 128).
        let data = PaintData::Linear {
            stops: stops(&[(0.0, RED), (1.0, BLUE)]),
            angle: 0.0,
            transform: None,
        };
        let mut surface = surfaces::raster_n32_premul((200, 200)).expect("raster surface");
        let paint = skia_paint(&data, 0.5, 200.0, 200.0, true, true);
        surface
            .canvas()
            .draw_rect(Rect::from_wh(200.0, 200.0), &paint);
        assert_px_close(read_px(&mut surface, 2, 100), [255, 0, 0, 128], 2, "left end");
        assert_px_close(read_px(&mut surface, 197, 100), [255, 0, 0, 128], 2, "right end");
    }

    #[test]
    fn linear_90deg_transform_rotates_left_right_to_top_bottom() {
        // A left→right red→blue base (angle 0) with a 90° rotation transform
        // (normalized→unit `t = ny`) renders red at the TOP, blue at the BOTTOM,
        // uniform across x — the axis is now vertical.
        let data = PaintData::Linear {
            stops: stops(&[(0.0, RED), (1.0, BLUE)]),
            angle: 0.0,
            transform: Some([0.0, 1.0, 0.0, -1.0, 0.0, 0.0]),
        };
        let mut s = paint_rect(&data, 1.0, 200, 200);
        // top → red (t ≈ 0.0125), bottom → blue (t ≈ 0.9875).
        assert_px_close(read_px(&mut s, 100, 2), [252, 0, 3, 255], 4, "top = red");
        assert_px_close(read_px(&mut s, 100, 197), [3, 0, 252, 255], 4, "bottom = blue");
        // No horizontal variation — left and right at the same y match (a base
        // left→right gradient would differ strongly here).
        let left = read_px(&mut s, 20, 100);
        let right = read_px(&mut s, 180, 100);
        assert_px_close(left, right, 3, "vertical axis → no horizontal variation");
    }

    #[test]
    fn linear_45deg_transform_moves_axis_diagonal() {
        // Spec case: a 45° rotation transform on a left→right linear moves the
        // red/blue axis DIAGONALLY. `t = (nx + ny)/2` → red at top-left, blue at
        // bottom-right, and the anti-diagonal (top-right ≡ bottom-left) is the
        // midpoint — pinning the axis onto the MAIN diagonal.
        let data = PaintData::Linear {
            stops: stops(&[(0.0, RED), (1.0, BLUE)]),
            angle: 0.0,
            transform: Some([0.5, 0.5, 0.0, -0.5, 0.5, 0.0]),
        };
        let mut s = paint_rect(&data, 1.0, 200, 200);
        // top-left → red, bottom-right → blue.
        assert_px_close(read_px(&mut s, 2, 2), [252, 0, 3, 255], 4, "top-left = red");
        assert_px_close(read_px(&mut s, 197, 197), [3, 0, 252, 255], 4, "bottom-right = blue");
        // The anti-diagonal corners are BOTH the midpoint — the discriminator vs
        // a left→right base (which would give blue top-right, red bottom-left).
        let top_right = read_px(&mut s, 197, 2);
        let bottom_left = read_px(&mut s, 2, 197);
        assert_px_close(top_right, [127, 0, 128, 255], 4, "top-right = midpoint");
        assert_px_close(bottom_left, [127, 0, 128, 255], 4, "bottom-left = midpoint");
    }

    #[test]
    fn linear_shear_transform_bends_isolines() {
        // Spec case: a shear transform bends the iso-lines. `t = nx + 0.5·ny`
        // slants the constant-t lines (the axis-aligned `angle` can't express
        // this — the documented shear gap). Two pixels on the SAME slanted
        // iso-line read the same color; moving straight down crosses iso-lines.
        let data = PaintData::Linear {
            stops: stops(&[(0.0, RED), (1.0, BLUE)]),
            angle: 0.0,
            transform: Some([1.0, 0.5, 0.0, 0.0, 1.0, 0.0]),
        };
        let mut s = paint_rect(&data, 1.0, 200, 200);
        // (100,20) and (50,120) lie on the SAME iso-line px.x + 0.5·px.y ≈ 110.75.
        let a = read_px(&mut s, 100, 20);
        let b = read_px(&mut s, 50, 120);
        assert_px_close(a, b, 4, "same sheared iso-line → same color");
        // Straight down from the first probe crosses iso-lines (slanted, not
        // vertical): the blue channel moves markedly — a perpendicular gradient
        // would hold it constant.
        let down = read_px(&mut s, 100, 120);
        let d_blue = (a[2] as i16 - down[2] as i16).abs();
        assert!(d_blue > 40, "straight-down crosses iso-lines (Δblue {d_blue})");
    }

    #[test]
    fn identity_transform_matches_axis_aligned_linear() {
        // Back-compat / faithfulness guard: the IDENTITY normalized→unit matrix
        // reproduces the angle-0 left→right ramp — the transform path, fed
        // identity, matches the legacy axis-aligned path pixel-for-pixel. (The
        // ABSENT-transform path is structurally unchanged code, so its byte
        // identity is additionally pinned by every existing gradient test + the
        // golden.)
        let base = PaintData::Linear {
            stops: stops(&[(0.0, RED), (1.0, BLUE)]),
            angle: 0.0,
            transform: None,
        };
        let ident = PaintData::Linear {
            stops: stops(&[(0.0, RED), (1.0, BLUE)]),
            angle: 0.0,
            transform: Some([1.0, 0.0, 0.0, 0.0, 1.0, 0.0]),
        };
        let mut sb = paint_rect(&base, 1.0, 200, 200);
        let mut si = paint_rect(&ident, 1.0, 200, 200);
        for &(x, y) in &[(2, 50), (100, 100), (197, 150), (50, 10)] {
            let want = read_px(&mut sb, x, y);
            let got = read_px(&mut si, x, y);
            assert_px_close(got, want, 1, "identity transform diverged from axis-aligned");
        }
    }

    #[test]
    fn skia_blend_maps_all_seventeen_paintable_modes() {
        use skia_safe::BlendMode as Sk;
        let pairs = [
            (BlendMode::Normal, Sk::SrcOver),
            (BlendMode::Multiply, Sk::Multiply),
            (BlendMode::Screen, Sk::Screen),
            (BlendMode::Overlay, Sk::Overlay),
            (BlendMode::Darken, Sk::Darken),
            (BlendMode::Lighten, Sk::Lighten),
            (BlendMode::ColorDodge, Sk::ColorDodge),
            (BlendMode::ColorBurn, Sk::ColorBurn),
            (BlendMode::HardLight, Sk::HardLight),
            (BlendMode::SoftLight, Sk::SoftLight),
            (BlendMode::Difference, Sk::Difference),
            (BlendMode::Exclusion, Sk::Exclusion),
            (BlendMode::Hue, Sk::Hue),
            (BlendMode::Saturation, Sk::Saturation),
            (BlendMode::Color, Sk::Color),
            (BlendMode::Luminosity, Sk::Luminosity),
            (BlendMode::LinearDodge, Sk::Plus),
        ];
        for (ours, theirs) in pairs {
            assert_eq!(skia_blend(ours), theirs, "{ours:?}");
        }
    }

    /// `PassThrough` never appears on a fill/stroke (wire blend byte ≥ 1) —
    /// reaching `skia_blend` with it is a contract violation, debug-asserted.
    #[cfg(debug_assertions)]
    #[test]
    #[should_panic(expected = "pass-through blend on a fill/stroke")]
    fn skia_blend_debug_asserts_on_pass_through() {
        skia_blend(BlendMode::PassThrough);
    }

    /// `LinearBurn` has no native Skia mode — `apply_user_blend` routes it to
    /// the custom blender, so `skia_blend(LinearBurn)` means a caller bypassed
    /// that dispatch. Debug-asserted, same NON-native contract as PassThrough.
    #[cfg(debug_assertions)]
    #[test]
    #[should_panic(expected = "linear-burn has no native Skia mode")]
    fn skia_blend_debug_asserts_on_linear_burn() {
        skia_blend(BlendMode::LinearBurn);
    }

    /// `apply_user_blend` puts a BLENDER on a linear-burn paint (no blend mode),
    /// and a native `SkBlendMode` on every other mode — the blender-OR-blend
    /// invariant. Verified through raster behavior: linear-burn dispatched via
    /// this helper reproduces the separable composite (mid-grey over mid-grey →
    /// black), while a native mode leaves the blender unset.
    #[test]
    fn apply_user_blend_routes_linear_burn_to_the_custom_blender() {
        // Mid-grey src over mid-grey dst with linear-burn → pure black
        // (0.5 + 0.5 − 1 = 0 per channel), the signature check.
        let mut surface = surfaces::raster_n32_premul((8, 8)).expect("raster surface");
        let rect = Rect::from_wh(8.0, 8.0);
        let mut dst = Paint::default();
        dst.set_anti_alias(false);
        dst.set_color4f(Color4f::new(0.5, 0.5, 0.5, 1.0), None);
        surface.canvas().draw_rect(rect, &dst);

        let mut src = Paint::default();
        src.set_anti_alias(false);
        src.set_color4f(Color4f::new(0.5, 0.5, 0.5, 1.0), None);
        apply_user_blend(&mut src, BlendMode::LinearBurn);
        surface.canvas().draw_rect(rect, &src);

        assert_px_close(read_px(&mut surface, 4, 4), [0, 0, 0, 255], 2, "linear-burn → black");

        // A native mode (linear-dodge → Plus) over the same dst does NOT go
        // black: 0.5 + 0.5 clamps to white — the discriminator that the two
        // modes take different dispatch branches.
        let mut surface2 = surfaces::raster_n32_premul((8, 8)).expect("raster surface");
        surface2.canvas().draw_rect(rect, &dst);
        let mut add = Paint::default();
        add.set_anti_alias(false);
        add.set_color4f(Color4f::new(0.5, 0.5, 0.5, 1.0), None);
        apply_user_blend(&mut add, BlendMode::LinearDodge);
        surface2.canvas().draw_rect(rect, &add);
        assert_px_close(read_px(&mut surface2, 4, 4), [255, 255, 255, 255], 2, "linear-dodge → white");
    }
}
