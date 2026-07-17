// Blend-mode dispatch for user (fill / stroke / effect) paints: `apply_user_blend`
// picks a native `SkBlendMode` or the custom linear-burn blender, and
// `skia_blend` maps the paintable wire modes onto Skia's native compositing set.

use skia_safe::Paint;

use crate::render::blend::linear_burn_blender;
use crate::scene::paint_data::BlendMode;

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
