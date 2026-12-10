// Gradient ramp assembly + local-space geometry helpers shared by all four
// gradient shader builders: stop clamping/sorting, the clamped straight-sRGB
// (D11) `Gradient` spec, the authored-2×3 → Skia local matrix, and the radius
// degeneracy guard.

use skia_safe::{
    gradient::{self, Gradient},
    Color4f, ColorSpace, Matrix, TileMode,
};

use crate::scene::paint_data::GradientStop;

use super::color::{straight_srgb, unpack_color4f};

/// Stops → parallel (colors, positions) arrays for the Skia gradient API.
/// Positions are NaN-guarded + clamped to [0, 1] as a last-line defence so a
/// drag-overshot stop like 1.00191 never bricks the pipeline, then sorted ascending (Skia requires
/// monotonic positions where Canvas2D tolerated any order).
pub(super) fn ramp_stops(stops: &[GradientStop]) -> (Vec<Color4f>, Vec<f32>) {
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
/// (colors, positions) slices — shared by all four gradient builders, and by
/// the shader warm-up and test reference frame. The warm-up draws two opaque
/// stops, so it compiles that program only; gradients with more stops or
/// translucent ones compile others on first use.
pub(crate) fn clamped_straight_gradient<'a>(colors: &'a [Color4f], pos: &'a [f32]) -> Gradient<'a> {
    Gradient::new(
        gradient::Colors::new(colors, Some(pos), TileMode::Clamp, None::<ColorSpace>),
        straight_srgb(),
    )
}

/// Linear gradient over the LOCAL box (helpers.ts:40-51): the angle's
/// cos/sin sweep the unit box, then start/end map onto (w, h) —
/// `start = ((0.5 − cos·0.5)·w, (0.5 − sin·0.5)·h)`, `end` mirrored.
///
/// On non-square bounds, px-space endpoints keep diagonal iso-lines
/// perpendicular to the start→end axis. Axis-aligned angles map exactly.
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
pub(super) fn gradient_transform_local(t: &[f32; 6], w: f32, h: f32) -> Option<Matrix> {
    // Row-major 2×3 → Skia's row-major 3×3 (last row [0, 0, 1]).
    let m = Matrix::new_all(t[0], t[1], t[2], t[3], t[4], t[5], 0.0, 0.0, 1.0);
    let inv = m.invert()?;
    if !inv.is_finite() {
        return None;
    }
    Some(Matrix::scale((w, h)) * inv)
}

/// Radius guard matching the TS projection defaults, hardened for Rust: JS `||` only catches
/// the falsy 0/NaN, but a non-finite or negative component here would feed
/// NaN (or an inverted axis) into the local matrix — so ALL degenerate
/// values (non-finite or ≤ 0) collapse to the same fallback the zero guard
/// uses, keeping the paint deterministic instead of panicking/garbage.
pub(super) fn guard_radius(v: f32, fallback: f32) -> f32 {
    if v.is_finite() && v > 0.0 {
        v
    } else {
        fallback
    }
}
