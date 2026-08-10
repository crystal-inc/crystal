// Shape silhouettes: the SINGLE source of LOCAL-space outline geometry for
// every shape kind. Fills (B.2), strokes (B.3), frame clips, and (later)
// shadows all consume the same `skia_safe::Path` built here, so the painted
// fill, the stroke outline, and the clip region can never drift apart.
//
// COORDINATE SPACE: all paths are LOCAL — `(0, 0, w, h)` of the
// gesture-effective size (`EffectiveLocal`). D10 puts placement on the canvas
// matrix; a silhouette never carries x/y/rotation.
//
// CORNER RADIUS — PER-EDGE CLAMP (parity matrix §1): "if an edge
// length is less than twice the corner radius, the corner radius for each
// vertex of the edge is clamped to half the edge length". Each corner is
// clamped INDEPENDENTLY against half of EACH adjacent edge — NOT the CSS rule
// (which scales all radii by one shared factor, preserving their ratio). The
// discriminating case: `[100, 0, 0, 0]` on a 100×300 rect — CSS keeps 100
// (the top edge fits `100 + 0`), the per-edge clamp gives `min(100, w/2, h/2) = 50`.
//
// CORNER SMOOTHING (squircle): the continuous-curvature corner from the
// "Desperately seeking squircles" blog post — Bezier transition → circular
// arc → Bezier transition per corner. Ported 1:1 from the TS implementation
// (`packages/renderer/src/shapes/helpers.ts` — `computeCornerParams` +
// `drawSmoothedCorner`): arcMeasure = 90·(1−cs), generalized kappa
// 4/3·tan(θ/4), per-corner smoothing budget = the proportional share of each
// adjacent edge. Cross-verified against the `figma_squircle` crate (the JS
// reference port) in a raster-comparison DEV test.
//
// BEZIER PATHS: vertex handles are RELATIVE offsets from their anchor (engine
// `PathVertex` model, mirrored from `PathShape.ts`): segment i→i+1 is a cubic
// with cp1 = from + handle_out, cp2 = to + handle_in; both handles absent →
// straight line. A closed sub-path's closing segment runs last→first with the
// same rule, then `close()`.
//
// This module is the dispatch + re-export hub; the actual builders live in the
// concern files: `boxes` (rect/rrect/ellipse + the per-edge clamp), `squircle`
// (the continuous-curvature corner), `paths` (polyline + bezier), and `cache`
// (the keyed silhouette memo + its thread-local).

use skia_safe::{Matrix, Path};

use crate::scene::modifiers::EffectiveLocal;
use crate::scene::shape::Shape;

mod boxes;
mod cache;
mod paths;
mod radial;
mod registry;
mod squircle;

#[cfg(test)]
mod tests;

pub use boxes::{clamp_radii, ellipse_path, rounded_rect_path, rrect_with_radii};
pub use cache::{SilhouetteCache, SilhouetteKey};
pub use paths::{bezier_path, polyline_path};
pub use radial::radial_path;
pub use registry::{geometry_definition, GeometryBuilder, GeometryDefinition, GeometryOwnership};

#[cfg(test)]
pub use cache::clear_silhouette_cache_for_test;

use cache::cached_rounded_rect;

/// Dispatching entry: the LOCAL silhouette for `shape` at the
/// gesture-effective geometry, or `None` when the kind has no silhouette data
/// (a line/arrow without points, a path without path data).
///
/// * Rect / Frame / Section / Image → rounded rect (image fills its box).
/// * Slice → its plain outline rect. A slice has NO fill — consumers only
///   ever stroke this path (the dashed marker outline IS the slice).
/// * Ellipse → ellipse.
/// * Line / Arrow → open polyline from `points`, scaled to the effective box.
/// * Polygon / Star → bezier path from `path`, scaled to the effective box.
/// * Path → bezier path from `path`, as authored.
///
/// BAKED CONTOURS AND THE GESTURE BOX: the analytic kinds above read `eff.w/h`
/// directly, so a resize preview is free for them. The kinds that arrive as
/// baked vertices do not — see [`box_scale`] for which of them the box owns and
/// why.
///
/// GEOMETRY LOD (8c.3): `path_area_threshold` is the zoom-band doubled-area
/// cutoff for Visvalingam-Whyatt path simplification, consumed by definitions
/// that declare `supports_lod` (currently authored path, polygon, and star).
/// `0.0` is the identity (no simplification → byte-identical full path), so
/// normal/golden zoom is unchanged. Callers that don't simplify (strokes,
/// effects, clips, snapshots) pass `0.0` via [`silhouette`]; the paint fill walk
/// passes the held band threshold via [`silhouette_lod`].
pub fn silhouette_lod(
    shape: &Shape,
    eff: &EffectiveLocal,
    path_area_threshold: f32,
) -> Option<Path> {
    let definition = geometry_definition(&shape.kind);
    match definition.builder {
        GeometryBuilder::RoundedBox => {
            // Instance (C.7) carries no own fills/strokes/effects — its body is
            // the variant snapshot drawn as an image — but preserving the
            // harmless rounded-box silhouette keeps this extraction exact.
            // Memoized: the rounded-rect/squircle build is the dominant per-tile CPU
            // cost, and its LOCAL-space key is stable across zoom (see the cache).
            Some(cached_rounded_rect(
                eff.w,
                eff.h,
                eff.corner_radius,
                shape.corner_smoothing,
            ))
        }
        GeometryBuilder::Ellipse => Some(ellipse_path(eff.w, eff.h)),
        // The engine rescales a polyline's points to the new box when the box
        // changes, so the baked points follow it here too (see `box_scale`).
        GeometryBuilder::Polyline => shape
            .points
            .as_ref()
            .map(|p| fit_for_ownership(polyline_path(p), definition.ownership, shape, eff)),
        GeometryBuilder::Path => shape.path.as_ref().map(|p| {
            // Polygon/star and authored path share tessellation and LOD. Their
            // ownership is the deliberate distinction: only the transported,
            // box-derived radial contours are refitted to the live box.
            let threshold = if definition.supports_lod {
                path_area_threshold
            } else {
                0.0
            };
            fit_for_ownership(bezier_path(p, threshold), definition.ownership, shape, eff)
        }),
        GeometryBuilder::Slice => {
            // Slice radii are always 0 on the wire, so the generic silhouette
            // stays its plain outline. The visible screen-stable marker remains
            // owned by the dedicated slice paint pass.
            Some(cached_rounded_rect(
                eff.w,
                eff.h,
                eff.corner_radius,
                shape.corner_smoothing,
            ))
        }
        // Text glyph geometry, body-less groups, and other explicitly absent
        // generic silhouettes remain outside this builder dispatch.
        GeometryBuilder::None => None,
    }
}

/// Apply effective-box refit only when the registry says the box owns the
/// contour. This is the capability replacement for the old per-kind split.
fn fit_for_ownership(
    path: Path,
    ownership: GeometryOwnership,
    shape: &Shape,
    eff: &EffectiveLocal,
) -> Path {
    match ownership {
        GeometryOwnership::BoxDerived => fit_to_box(path, shape, eff),
        GeometryOwnership::Authored
        | GeometryOwnership::NonGeometric
        | GeometryOwnership::Special => path,
    }
}

/// The factor a BAKED local contour has to be scaled by to sit in the
/// gesture-effective box, or `None` when it already does.
///
/// WHY A BAKED CONTOUR NEEDS THIS AT ALL. A polygon's or star's outline is
/// DERIVED from its box: the engine walks `pointCount` vertices round a unit
/// box and scales that into `[0,w]×[0,h]`, and the same is true of a line's
/// points, which the engine rescales by the size ratio whenever the box moves.
/// Neither derivation is repeated here — render-core is read-only over the
/// document and receives the finished vertices — so the vertices in the mirror
/// are the ones the CURRENT COMMITTED box produced. That is fine at rest,
/// where `eff` equals the shape. It is not fine during a resize / scale
/// gesture: those preview through a BOX OVERRIDE and never touch the document,
/// so `eff.w/h` move under the cursor while `shape.w/h` and the baked vertices
/// stay at the committed size. Refitting the contour to `eff` is what makes the
/// preview move; without it the shape holds its committed size for the whole
/// drag and only jumps to the new one on release.
///
/// WHICH KINDS ASK FOR IT is the caller's decision and it follows one rule: the
/// box owns the geometry iff the engine itself re-derives that geometry when
/// the box changes. Polygon, star, line and arrow do; an authored `path` does
/// not, and scaling one would show a drag the release then undoes.
///
/// EXACTNESS. For sharp corners this is exactly what the engine commits — the
/// derivation is a linear map of a unit contour, so scaling the result and
/// re-deriving at the new size are the same contour. A ROUNDED polygon is the
/// one approximation: its fillets were cut at the committed size and a
/// non-uniform scale turns them elliptical, where the commit re-cuts them
/// circular at the new size. The corner therefore settles on release. Making
/// that exact means re-deriving, which means carrying the radial parameters on
/// the wire — a protocol change, deliberately not taken here.
///
/// A zero committed extent carries no ratio (mirroring the engine's own
/// commit-time guard), and a non-finite ratio is refused rather than allowed to
/// poison the path: either leaves that axis alone.
fn box_scale(shape: &Shape, eff: &EffectiveLocal) -> Option<(f32, f32)> {
    let axis = |base: f32, effective: f32| {
        if base == 0.0 {
            return 1.0;
        }
        let ratio = effective / base;
        if ratio.is_finite() {
            ratio
        } else {
            1.0
        }
    };
    let sx = axis(shape.w, eff.w);
    let sy = axis(shape.h, eff.h);
    // Exact `1.0` on both axes is the resting state (no gesture, or one that
    // moved/turned the node without resizing it). Returning `None` keeps that
    // path byte-identical to the pre-refit output rather than routing it
    // through an identity matrix.
    if sx == 1.0 && sy == 1.0 {
        None
    } else {
        Some((sx, sy))
    }
}

/// Scale a baked local contour into the gesture-effective box. Identity — and
/// the same `Path` — when the box has not moved. See [`box_scale`].
fn fit_to_box(path: Path, shape: &Shape, eff: &EffectiveLocal) -> Path {
    match box_scale(shape, eff) {
        Some((sx, sy)) => path.with_transform(&Matrix::scale((sx, sy))),
        None => path,
    }
}

/// The full-detail silhouette — `silhouette_lod` with NO path simplification
/// (`path_area_threshold == 0`). The default for every consumer except the paint
/// fill walk: strokes, frame clips, drop/inner shadow geometry, and snapshots all
/// need the EXACT contour (simplifying a clip or a shadow silhouette would shift
/// the masked/cast region), so they keep the full path at every zoom.
pub fn silhouette(shape: &Shape, eff: &EffectiveLocal) -> Option<Path> {
    silhouette_lod(shape, eff, 0.0)
}
