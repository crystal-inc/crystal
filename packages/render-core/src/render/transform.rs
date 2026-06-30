//! The node-local affine as a `skia_safe::Matrix` — the paint side of the D10
//! transform model, shared by the paint walk and the backdrop pass.
//!
//! D10 (parity matrix §1): `T(x + w/2, y + h/2) · R(rotation°) · F(flipH) · T(-w/2, -h/2)`
//! — pivot at the shape's center, position stored as the unrotated top-left.
//! Geometry comes from the gesture-effective values (`Modifiers::effective_local`):
//! a box override replaces x/y/w/h/rotation, a drag translation is already folded
//! into `eff.x`/`eff.y`.
//!
//! TWIN: `scene/shapes_pool.rs::local_affine` is the tile-indexing twin of this
//! function — the mirror's own dependency-free `Affine`, not a `skia_safe::Matrix`.
//! The two MUST stay in lockstep (pinned by the `world_aabb_matches_skia_*` parity
//! test) or dirty tiles desync from painted pixels. Do NOT merge them — the Affine /
//! Matrix split is deliberate (the indexer must not pull in skia).

use skia_safe::Matrix;

use crate::scene::modifiers::EffectiveLocal;

/// The node-local transform matrix (see the module doc for the D10 formula).
/// `flip_horizontal` is the shape's own flip (no flip overlay exists). Skia
/// `a * b` = `Matrix::concat(a, b)` applies `b` FIRST — the rightmost factor is
/// innermost, matching the formula read left-to-right.
///
/// `#[inline]`: called once per node in the paint walk — inlined so the cross-module
/// extraction adds ZERO call overhead vs the pre-refactor in-file version.
#[inline]
pub(crate) fn local_matrix(eff: &EffectiveLocal, flip_horizontal: bool) -> Matrix {
    let flip_x = if flip_horizontal { -1.0 } else { 1.0 };
    Matrix::translate((eff.x + eff.w * 0.5, eff.y + eff.h * 0.5))
        * Matrix::rotate_deg(eff.rotation)
        * Matrix::scale((flip_x, 1.0))
        * Matrix::translate((-eff.w * 0.5, -eff.h * 0.5))
}
