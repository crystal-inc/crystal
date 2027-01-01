// Shape silhouettes: the SINGLE source of LOCAL-space outline geometry for
// every shape kind. Fills (B.2), strokes (B.3), frame clips, and (later)
// shadows all consume the same `skia_safe::Path` built here, so the painted
// fill, the stroke outline, and the clip region can never drift apart.
//
// COORDINATE SPACE: all paths are LOCAL; `(0, 0, w, h)` of the
// gesture-effective size (`EffectiveLocal`). D10 puts placement on the canvas
// matrix; a silhouette never carries x/y/rotation.
//
// CORNERS: ONE CONSTRUCTION, SHARED WITH THE MODEL. Every rounded or smoothed
// corner in here comes from `corner_kernel`, the Rust twin of
// `@repo/engine`'s `src/geometry/cornerKernel.ts`, and so does every corner of
// a polygon or a star. TypeScript is the oracle; `tests/box_geometry_parity.rs`
// and `tests/radial_geometry_parity.rs` hold this side to corpora the model
// writes. The renderer owns no corner mathematics of its own: the
// right-angle-only `squircle` module that used to, and that documented itself
// as a 1:1 port of a `packages/renderer/src/shapes/helpers.ts` which no longer
// exists, is gone.
//
// CORNER RADIUS (THE BUDGET): the two corners of an edge split it in
// PROPORTION to what they ask for, and a corner is reduced to the smaller of
// its two shares. So a radius past its share is genuinely reduced and never
// drawn past the edge it sits on, while a lone large radius beside a zero one
// may take the whole edge. The discriminating case: `[100, 0, 0, 0]` on a
// 100×300 rect keeps 100, the top edge fits `100 + 0`, where the older
// independent clamp gave `min(100, w/2, h/2) = 50`.
//
// CORNER SMOOTHING (squircle): the continuous-curvature corner from the
// "Desperately seeking squircles" blog post, Bezier transition → circular
// arc → Bezier transition per corner, stated in the kernel for ANY interior
// angle rather than for right angles alone. Cross-verified against the
// `figma_squircle` crate (the JS reference port) in a raster-comparison test.
//
// BEZIER PATHS: vertex handles are RELATIVE offsets from their anchor (engine
// `PathVertex` model, mirrored from `PathShape.ts`): segment i→i+1 is a cubic
// with cp1 = from + handle_out, cp2 = to + handle_in; both handles absent →
// straight line. A closed sub-path's closing segment runs last→first with the
// same rule, then `close()`.
//
// This module is the dispatch + re-export hub; the actual builders live in the
// concern files: `corner_kernel` (the one corner construction), `boxes`
// (rect/rrect/ellipse + the corner budget), `radial` (polygon/star), `paths`
// (polyline + bezier), and `cache` (the keyed silhouette memo + its
// thread-local).

use skia_safe::{Matrix, Path};

use crate::scene::modifiers::EffectiveLocal;
use crate::scene::shape::{Kind, Shape};

mod boxes;
mod cache;
mod corner_kernel;
mod paths;
mod radial;
mod registry;

#[cfg(test)]
mod radial_benchmark;

#[cfg(test)]
mod tests;

pub use boxes::{budgeted_corner_radii, ellipse_path, rounded_rect_path, rrect_with_radii};
pub use cache::{SilhouetteCache, SilhouetteKey};
pub use paths::{bezier_path, polyline_path};
pub use radial::radial_path;
pub use registry::{geometry_definition, GeometryBuilder, GeometryDefinition, GeometryOwnership};

/// A polyline is stroke-only: filling its open outline would implicitly close
/// it. Both body paint and effect casting use this geometry rule.
#[inline]
pub(crate) fn body_is_stroke_only(kind: &Kind) -> bool {
    geometry_definition(kind).builder == GeometryBuilder::Polyline
}

/// Whether the shared silhouette represents a closed contour. Authored paths
/// carry closure per subpath; parametric kinds declare it through the builder.
pub(crate) fn silhouette_is_closed(shape: &Shape) -> bool {
    match geometry_definition(&shape.kind).builder {
        GeometryBuilder::Polyline => false,
        GeometryBuilder::Path => shape.path.as_ref().is_some_and(|path| {
            !path.sub_paths.is_empty() && path.sub_paths.iter().all(|sub| sub.closed)
        }),
        _ => true,
    }
}

/// The thinnest the silhouette can be anywhere, in local units: the short side
/// of a box or an ellipse, and 0 for an authored contour, a polyline or a
/// radial shape, whose parts can be thin however large their box is. A kind
/// with no silhouette has no edge of its own: infinitely thick.
pub(crate) fn silhouette_min_thickness(shape: &Shape, eff: &EffectiveLocal) -> f32 {
    match geometry_definition(&shape.kind).builder {
        GeometryBuilder::RoundedBox | GeometryBuilder::Ellipse | GeometryBuilder::Slice => {
            eff.w.min(eff.h)
        }
        GeometryBuilder::Path | GeometryBuilder::Polyline | GeometryBuilder::Radial => 0.0,
        GeometryBuilder::None => f32::INFINITY,
    }
}

#[cfg(test)]
pub use cache::clear_silhouette_cache_for_test;

use cache::{cached_radial, cached_rounded_rect};

/// Dispatching entry: the LOCAL silhouette for `shape` at the
/// gesture-effective geometry, or `None` when the kind has no silhouette data
/// (a line/arrow without points, a path without path data).
///
/// * Rect / Frame / Section / Image → rounded rect (image fills its box).
/// * Slice → its plain outline rect. A slice has NO fill: consumers only
///   ever stroke this path (the dashed marker outline IS the slice).
/// * Ellipse → ellipse.
/// * Line / Arrow → open polyline from `points`, scaled to the effective box.
/// * Polygon / Star → parametric radial path from `radial` and the effective box.
/// * Path → bezier path from `path`, as authored.
///
/// BAKED CONTOURS AND THE GESTURE BOX: the analytic kinds above read `eff.w/h`
/// directly, so a resize preview is free for them. The kinds that arrive as
/// baked vertices do not; see [`box_scale`] for which of them the box owns and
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
            // Instance (C.7) carries no own fills/strokes/effects (its body is
            // the variant snapshot drawn as an image) but preserving the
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
            let threshold = if definition.supports_lod {
                path_area_threshold
            } else {
                0.0
            };
            fit_for_ownership(bezier_path(p, threshold), definition.ownership, shape, eff)
        }),
        GeometryBuilder::Radial => {
            let radial = shape.radial.as_ref()?;
            let radius = eff.corner_radius[0];
            if !eff
                .corner_radius
                .iter()
                .all(|candidate| *candidate == radius)
            {
                return None;
            }
            let threshold = if definition.supports_lod {
                path_area_threshold
            } else {
                0.0
            };
            cached_radial(
                radial,
                eff.w,
                eff.h,
                radius,
                shape.corner_smoothing,
                threshold,
            )
        }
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
        GeometryOwnership::NonGeometric | GeometryOwnership::Special => path,
    }
}

/// The factor a BAKED local contour has to be scaled by to sit in the
/// gesture-effective box, or `None` when it already does.
///
/// WHY A BAKED CONTOUR NEEDS THIS AT ALL. Path vertices and line/arrow points are committed at
/// the document box but a gesture previews through an effective box override.
///
/// WHICH KINDS ASK FOR IT is the caller's decision and it follows one rule: the
/// box owns baked geometry iff the engine itself rescales it when the box
/// changes. Path, line and arrow do. Polygon/star are no
/// longer baked and derive directly from the live effective box above.
///
/// A zero committed extent carries no ratio (mirroring the engine's own
/// commit-time guard), and a non-finite ratio is refused rather than allowed to
/// poison the path: either leaves that axis alone.
fn box_scale(shape: &Shape, eff: &EffectiveLocal) -> Option<(f32, f32)> {
    committed_scale((shape.w, shape.h), eff.w, eff.h)
}

/// [`box_scale`] from the committed extents to an effective size.
#[cfg(not(feature = "blood"))]
fn committed_scale((base_w, base_h): (f32, f32), w: f32, h: f32) -> Option<(f32, f32)> {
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
    let sx = axis(base_w, w);
    let sy = axis(base_h, h);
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

/// Scale a baked local contour into the gesture-effective box. Identity, and
/// the same `Path`, when the box has not moved. See [`box_scale`].
fn fit_to_box(path: Path, shape: &Shape, eff: &EffectiveLocal) -> Path {
    match box_scale(shape, eff) {
        Some((sx, sy)) => path.with_transform(&Matrix::scale((sx, sy))),
        None => path,
    }
}

/// The LOCAL rect `[left, top, right, bottom]` a node's own contour paints in at
/// the effective size `w × h`, before strokes and effects: its box united with
/// the contour wherever the contour is authored rather than derived from the
/// box. Every non-text consumer that clips, culls, indexes, invalidates or
/// frames a node reads this (through `render::paint_extent::body_paint_extent`).
///
/// * Path → the decoded contour's bounds (`PathData::bounds`, computed once at
///   decode), refit to the effective box exactly as [`silhouette_lod`] refits
///   the contour. Vertices are not bound to the box: an imported icon or a
///   path dragged past its frame paints outside it.
/// * Line / Arrow → the bounds of its points, refit the same way (O(points),
///   two for an ordinary line).
/// * Every other kind (box, ellipse, polygon/star, slice, instance) → the box:
///   their contour is derived from it and never leaves it. A radial contour is
///   normalised into `[0, w] × [0, h]` and its rounded or smoothed corners cut
///   inside the polygon's own angles.
///
/// It never shrinks the node: a contour inside its box returns exactly the box,
/// so nothing changes for the common case.
pub(crate) fn contour_paint_extent(shape: &Shape, w: f32, h: f32) -> [f32; 4] {
    contour_paint_extent_of(
        &Contour {
            kind: &shape.kind,
            path: shape.path.as_ref(),
            points: shape.points.as_ref(),
            committed: (shape.w, shape.h),
        },
        w,
        h,
    )
}

/// The parts of a node [`contour_paint_extent`] reads, for a caller that
/// resolves them per occurrence (an instance override's path or points)
/// rather than from one stored `Shape`.
pub(crate) struct Contour<'a> {
    pub kind: &'a Kind,
    pub path: Option<&'a crate::scene::paint_data::PathData>,
    pub points: Option<&'a crate::scene::paint_data::PointsData>,
    /// The box the vertices were authored at (see [`box_scale`]).
    pub committed: (f32, f32),
}

/// [`contour_paint_extent`] over resolved parts.
#[cfg(not(feature = "blood"))]
pub(crate) fn contour_paint_extent_of(contour: &Contour, w: f32, h: f32) -> [f32; 4] {
    let w = if w.is_finite() { w } else { 0.0 };
    let h = if h.is_finite() { h } else { 0.0 };
    let base = [0.0, 0.0, w, h];
    let bounds = match geometry_definition(contour.kind).builder {
        GeometryBuilder::Path => contour.path.and_then(|path| path.bounds()),
        GeometryBuilder::Polyline => contour.points.and_then(points_bounds),
        _ => None,
    };
    let Some([l, t, r, b]) = bounds else {
        return base;
    };
    let (sx, sy) = committed_scale(contour.committed, w, h).unwrap_or((1.0, 1.0));
    let (x0, x1) = ordered(l * sx, r * sx);
    let (y0, y1) = ordered(t * sy, b * sy);
    if ![x0, y0, x1, y1].iter().all(|v| v.is_finite()) {
        return base;
    }
    let (bl, br) = ordered(0.0, w);
    let (bt, bb) = ordered(0.0, h);
    if x0 >= bl && y0 >= bt && x1 <= br && y1 <= bb {
        // The common case: the box, bit for bit (a mirrored box stays as given).
        return base;
    }
    [x0.min(bl), y0.min(bt), x1.max(br), y1.max(bb)]
}

#[cfg(not(feature = "blood"))]
fn ordered(a: f32, b: f32) -> (f32, f32) {
    if a <= b {
        (a, b)
    } else {
        (b, a)
    }
}

#[cfg(not(feature = "blood"))]
fn points_bounds(points: &crate::scene::paint_data::PointsData) -> Option<[f32; 4]> {
    points
        .points
        .iter()
        .filter(|(x, y)| x.is_finite() && y.is_finite())
        .fold(None, |acc, &(x, y)| {
            Some(match acc {
                None => [x, y, x, y],
                Some([l, t, r, b]) => [l.min(x), t.min(y), r.max(x), b.max(y)],
            })
        })
}

#[cfg(feature = "blood")]
unsafe extern "C" {
    fn crystal_paint_contour_scale(
        base_w: f32,
        base_h: f32,
        w: f32,
        h: f32,
        sx: *mut f32,
        sy: *mut f32,
    ) -> bool;
    fn crystal_paint_contour_extent(
        base_w: f32,
        base_h: f32,
        w: f32,
        h: f32,
        path_bounds: *const f32,
        path_bounds_len: usize,
        points: *const f32,
        points_len: usize,
        result: *mut f32,
        result_len: usize,
    );
}

#[cfg(feature = "blood")]
fn committed_scale((base_w, base_h): (f32, f32), w: f32, h: f32) -> Option<(f32, f32)> {
    let mut sx = 0.0;
    let mut sy = 0.0;
    // SAFETY: the two output floats are initialized and disjoint.
    let scaled = crate::blood::checked(|| unsafe {
        crystal_paint_contour_scale(base_w, base_h, w, h, &mut sx, &mut sy)
    });
    scaled.then_some((sx, sy))
}

#[cfg(feature = "blood")]
pub(crate) fn contour_paint_extent_of(contour: &Contour, w: f32, h: f32) -> [f32; 4] {
    let builder = geometry_definition(contour.kind).builder;
    let bounds = if builder == GeometryBuilder::Path {
        contour.path.and_then(|path| path.bounds())
    } else {
        None
    };
    let points = if builder == GeometryBuilder::Polyline {
        contour
            .points
            .into_iter()
            .flat_map(|data| &data.points)
            .flat_map(|&(x, y)| [x, y])
            .collect()
    } else {
        Vec::new()
    };
    let bounds = bounds.as_ref().map_or(&[][..], |v| v.as_slice());
    let mut result = [0.0; 4];
    // SAFETY: the live slices are disjoint from the initialized output slice.
    crate::blood::checked(|| unsafe {
        crystal_paint_contour_extent(
            contour.committed.0,
            contour.committed.1,
            w,
            h,
            bounds.as_ptr(),
            bounds.len(),
            points.as_ptr(),
            points.len(),
            result.as_mut_ptr(),
            result.len(),
        )
    });
    result
}

/// The full-detail silhouette: `silhouette_lod` with NO path simplification
/// (`path_area_threshold == 0`). The default for every consumer except the paint
/// fill walk: strokes, frame clips, drop/inner shadow geometry, and snapshots all
/// need the EXACT contour (simplifying a clip or a shadow silhouette would shift
/// the masked/cast region), so they keep the full path at every zoom.
pub fn silhouette(shape: &Shape, eff: &EffectiveLocal) -> Option<Path> {
    silhouette_lod(shape, eff, 0.0)
}
