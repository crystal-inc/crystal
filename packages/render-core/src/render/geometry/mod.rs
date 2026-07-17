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

use skia_safe::Path;

use crate::scene::modifiers::EffectiveLocal;
use crate::scene::shape::{Kind, Shape};

mod boxes;
mod cache;
mod paths;
mod squircle;

#[cfg(test)]
mod tests;

pub use boxes::{clamp_radii, ellipse_path, rounded_rect_path, rrect_with_radii};
pub use cache::{SilhouetteCache, SilhouetteKey};
pub use paths::{bezier_path, polyline_path};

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
/// * Line / Arrow → open polyline from `points`.
/// * Path → bezier path from `path`.
///
/// GEOMETRY LOD (8c.3): `path_area_threshold` is the zoom-band doubled-area
/// cutoff for Visvalingam-Whyatt path simplification, consumed ONLY by the
/// `Path` kind (every other kind is analytic / a fixed contour and ignores it).
/// `0.0` is the identity (no simplification → byte-identical full path), so
/// normal/golden zoom is unchanged. Callers that don't simplify (strokes,
/// effects, clips, snapshots) pass `0.0` via [`silhouette`]; the paint fill walk
/// passes the held band threshold via [`silhouette_lod`].
pub fn silhouette_lod(shape: &Shape, eff: &EffectiveLocal, path_area_threshold: f32) -> Option<Path> {
    match shape.kind {
        // Slice radii are always 0 on the wire, so this is its plain
        // outline rect (see the doc note above). Instance (C.7) carries no own
        // fills/strokes/effects — its body is the variant snapshot drawn as an
        // image — but a rect silhouette is the harmless rounded-box outline its
        // (empty) fill/stroke passes skip over anyway.
        Kind::Rect | Kind::Frame | Kind::Section | Kind::Image | Kind::Slice | Kind::Instance => {
            // Memoized: the rounded-rect/squircle build is the dominant per-tile CPU
            // cost, and its LOCAL-space key is stable across zoom (see the cache).
            Some(cached_rounded_rect(
                eff.w,
                eff.h,
                eff.corner_radius,
                shape.corner_smoothing,
            ))
        }
        Kind::Ellipse => Some(ellipse_path(eff.w, eff.h)),
        Kind::Line | Kind::Arrow => shape.points.as_ref().map(polyline_path),
        // Polygon / star (task 4.3) carry their DERIVED radial contour in the
        // SAME path section a `path` node uses — one path tessellation, no
        // re-derivation of vertices/radii/smoothing in render-core.
        Kind::Path | Kind::Polygon | Kind::Star => shape
            .path
            .as_ref()
            .map(|p| bezier_path(p, path_area_threshold)),
        // Text (phase 5) has no box silhouette — its glyphs are painted by the
        // text render pass, not as a fill/stroke body. Group is body-less by
        // definition (a pass-through container with no fill/stroke/clip on the
        // wire), so it likewise has no box silhouette — its children paint their
        // own; any consumer (fills/strokes/clip/shadow) skips a group anyway.
        Kind::Text | Kind::Group => None,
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
