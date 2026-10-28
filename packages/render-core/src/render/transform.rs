//! The node-local affine as a `skia_safe::Matrix` — the paint side of the D10
//! transform model, shared by the paint walk and the backdrop pass.
//!
//! THIS MODULE HEADER IS THE ONE PLACE THE FORMULA IS WRITTEN OUT. Every other
//! doc comment that needs it links here instead of restating it. It used to be
//! spelled out in five places; when `skew` was added, two of them were missed
//! and went on describing a model the code no longer had, which is worse than
//! no comment at all — a reader has no way to tell which copy is current.
//!
//! D10 (parity matrix §1):
//! `T(x + w/2, y + h/2) · R(rotation°) · K(skew°) · F(flipH) · T(-w/2, -h/2)`
//! — pivot at the shape's center, position stored as the unrotated top-left.
//! `K` shears the Y axis off perpendicular (see `skew_matrix` below); it sits
//! BETWEEN the rotation and the flip, so a mirror reflects the already-sheared
//! X axis and leaves the Y column alone (a flip preserves the shear).
//! Geometry comes from the gesture-effective values (`Modifiers::effective_local`):
//! a box override replaces x/y/w/h/rotation, a drag translation is already folded
//! into `eff.x`/`eff.y`.
//!
//! The TypeScript twin of this formula is `geometry/affine.ts::transformAffine`,
//! which the engine pins as its only matrix builder.
//!
//! TWIN: `scene/shapes_pool.rs::local_affine` is the tile-indexing twin of this
//! function — the mirror's own dependency-free `Affine`, not a `skia_safe::Matrix`.
//! The two MUST stay in lockstep (pinned by the `world_aabb_matches_skia_*` parity
//! test) or dirty tiles desync from painted pixels. Do NOT merge them — the Affine /
//! Matrix split is deliberate (the indexer must not pull in skia).

use skia_safe::Matrix;

use crate::scene::modifiers::EffectiveLocal;

/// `K(skew°)` — the shear that tilts the Y axis off perpendicular, the factor
/// that turns the shape's box into a parallelogram.
///
/// Its columns are the axes the local frame is defined by BEFORE rotation:
/// X stays `(1, 0)`, Y becomes `(sin s, cos s)`. Left-multiplying by `R(θ)`
/// therefore lands the axes on the model's convention (`Shape::skew`) —
/// `R(θ)·(1, 0) = (cos θ, sin θ)` and `R(θ)·(sin s, cos s) = (cos(θ + 90° − s),
/// sin(θ + 90° − s))`, both UNIT vectors with `90° − s` between them, so
/// `w`/`h` stay the parallelogram's SIDE lengths. The 2×2 determinant is
/// `cos s`, non-zero because the engine rejects `|skew| >= 90°` before the
/// value can be stored.
///
/// Kept a SEPARATE factor rather than folded into a hand-rolled rotate-skew
/// matrix so the `skew == 0` path stays bit-for-bit what it was: `sin 0` and
/// `cos 0` are exactly `0`/`1`, making this the exact identity, and Skia's
/// concat of an exact identity reproduces the other operand bit-for-bit.
/// Evaluating the Y axis at the summed angle `θ + 90 − s` instead would
/// re-round every rotation by ~1e-8 — see the same reasoning in the TS twin
/// `geometry/affine.ts::transformAffine`.
#[inline]
fn skew_matrix(skew_deg: f32) -> Matrix {
    let (sin, cos) = skew_deg.to_radians().sin_cos();
    // Skia's `new_all` is row-major: `(scale_x, skew_x, trans_x, skew_y,
    // scale_y, trans_y, …)` maps `x' = scale_x·x + skew_x·y + trans_x`, so the
    // Y axis `(sin, cos)` is the (skew_x, scale_y) pair, NOT (skew_y, scale_y).
    Matrix::new_all(1.0, sin, 0.0, 0.0, cos, 0.0, 0.0, 0.0, 1.0)
}

/// The node-local transform matrix (see the module doc for the D10 formula).
/// EVERY factor comes from the gesture-effective values, the mirror bit
/// included: a resize that drags a handle past its anchor flips the node, and a
/// preview reading the shape's committed bit instead would only reflect it on
/// release. Skia `a * b` = `Matrix::concat(a, b)` applies `b` FIRST — the
/// rightmost factor is innermost, matching the formula read left-to-right.
///
/// The shear sits BETWEEN the rotation and the flip, and the order is
/// load-bearing: `K·F` shears an already-mirrored X axis (leaving the Y column
/// alone, which is what makes a flip preserve the skew), while `F·K` would
/// mirror the shear itself and turn a flipped skewed node into its own mirror
/// image.
///
/// `#[inline]`: called once per node in the paint walk — inlined so the cross-module
/// extraction adds ZERO call overhead vs the pre-refactor in-file version.
#[inline]
pub(crate) fn local_matrix(eff: &EffectiveLocal) -> Matrix {
    if eff.rotation == 0.0 && eff.skew == 0.0 && !eff.flip_horizontal {
        let half_w = eff.w * 0.5;
        let half_h = eff.h * 0.5;
        let center_x = eff.x + half_w;
        let center_y = eff.y + half_h;
        if [half_w, half_h, center_x, center_y]
            .into_iter()
            .all(|value| value.is_finite() && value != 0.0)
        {
            // R, K and F are identities. Keep the two center translations'
            // rounding: using x/y directly changes large or tiny coordinates.
            return Matrix::translate((center_x + -half_w, center_y + -half_h));
        }
        // Degenerate or nonfinite translations retain Skia's concat semantics.
    }
    let flip_x = if eff.flip_horizontal { -1.0 } else { 1.0 };
    Matrix::translate((eff.x + eff.w * 0.5, eff.y + eff.h * 0.5))
        * Matrix::rotate_deg(eff.rotation)
        * skew_matrix(eff.skew)
        * Matrix::scale((flip_x, 1.0))
        * Matrix::translate((-eff.w * 0.5, -eff.h * 0.5))
}

/// Skia adapter for the scene-owned instance source-pose cancellation policy.
pub(crate) fn instance_source_pose_base_matrix(eff: &EffectiveLocal) -> Matrix {
    let [a, b, c, d, tx, ty] =
        crate::scene::shapes_pool::instance_source_pose_base(eff).coefficients();
    Matrix::new_all(a, c, tx, b, d, ty, 0.0, 0.0, 1.0)
}

#[cfg(test)]
mod tests;
