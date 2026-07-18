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

use std::collections::HashMap;

use skia_safe::{Path, PathBuilder, PathFillType, RRect, Rect, Vector};

use crate::scene::modifiers::EffectiveLocal;
use crate::scene::paint_data::{FillRule, PathData, PathVertex, PointsData, SubPath};
use crate::scene::path_simplify::simplified_indices;
use crate::scene::shape::{Kind, Shape};

/// Per-edge corner-radius clamp (corner order `[tl, tr, br, bl]`):
/// every corner on an edge shorter than twice its radius is clamped to half
/// that edge — each corner independently, against BOTH of its adjacent edges.
/// Net per corner: `min(r, w/2, h/2)`, with negatives floored to 0. No CSS
/// proportional scaling.
pub fn clamp_radii(w: f32, h: f32, radii: [f32; 4]) -> [f32; 4] {
    let [mut tl, mut tr, mut br, mut bl] = radii.map(|r| r.max(0.0));
    // Top edge (length w) clamps tl + tr; bottom edge clamps bl + br.
    let half_w = w / 2.0;
    tl = tl.min(half_w);
    tr = tr.min(half_w);
    br = br.min(half_w);
    bl = bl.min(half_w);
    // Left edge (length h) clamps tl + bl; right edge clamps tr + br.
    let half_h = h / 2.0;
    tl = tl.min(half_h);
    bl = bl.min(half_h);
    tr = tr.min(half_h);
    br = br.min(half_h);
    [tl, tr, br, bl]
}

/// Build the Skia `RRect` for `rect` with engine-order `[tl, tr, br, bl]`
/// radii (callers pass ALREADY-clamped radii — see `clamp_radii`).
/// Single construction point shared by the fill silhouette and the stroke
/// pass's outside-ring builder (`render/strokes.rs`), so the Skia corner-order
/// mapping can't drift between the two.
pub fn rrect_with_radii(rect: Rect, radii: [f32; 4]) -> RRect {
    let [tl, tr, br, bl] = radii;
    // Skia radii order matches the engine's [tl, tr, br, bl] tuple.
    RRect::new_rect_radii(
        rect,
        &[
            Vector::new(tl, tl),
            Vector::new(tr, tr),
            Vector::new(br, br),
            Vector::new(bl, bl),
        ],
    )
}

/// Rounded-rect silhouette at LOCAL (0, 0, w, h). Radii go through the
/// per-edge clamp. `smoothing == 0` → a plain rect (all radii 0) or an
/// `RRect`-backed path; `smoothing > 0` → the squircle path.
pub fn rounded_rect_path(w: f32, h: f32, radii: [f32; 4], smoothing: f32) -> Path {
    let radii = clamp_radii(w, h, radii);
    if radii.iter().all(|&r| r <= 0.0) {
        return PathBuilder::new()
            .add_rect(Rect::from_wh(w, h), None, None)
            .detach();
    }
    if smoothing > 0.0 {
        return squircle_path(w, h, radii, smoothing);
    }
    let rrect = rrect_with_radii(Rect::from_wh(w, h), radii);
    PathBuilder::new().add_rrect(rrect, None, None).detach()
}

/// Ellipse silhouette inscribed in LOCAL (0, 0, w, h).
pub fn ellipse_path(w: f32, h: f32) -> Path {
    PathBuilder::new()
        .add_oval(Rect::from_wh(w, h), None, None)
        .detach()
}

/// Open polyline silhouette from line/arrow points (LOCAL coordinates).
pub fn polyline_path(points: &PointsData) -> Path {
    let mut pb = PathBuilder::new();
    let mut iter = points.points.iter();
    if let Some(&(x, y)) = iter.next() {
        pb.move_to((x, y));
        for &(x, y) in iter {
            pb.line_to((x, y));
        }
    }
    pb.detach()
}

/// Bezier-path silhouette from `PathData`: sub-paths of cubic/line segments
/// (relative handles — see module note), `close()` per closed sub-path, and
/// the fill rule mapped onto Skia's `PathFillType`.
///
/// GEOMETRY LOD (8c.3): `area_threshold` is the zoom-band doubled-area cutoff —
/// a vertex whose precomputed Visvalingam-Whyatt weight is below it is DROPPED
/// (sub-pixel detail at the current zoom). `0.0` is the IDENTITY (no
/// simplification → byte-identical to the full path), so at normal/golden zoom
/// the output is unchanged. A sub-path with EMPTY weights (below the simplify
/// gate) is also drawn in full regardless of the threshold.
pub fn bezier_path(data: &PathData, area_threshold: f32) -> Path {
    let mut pb = PathBuilder::new_with_fill_type(match data.fill_rule {
        FillRule::NonZero => PathFillType::Winding,
        FillRule::EvenOdd => PathFillType::EvenOdd,
    });
    for sub_path in &data.sub_paths {
        add_sub_path(&mut pb, sub_path, area_threshold);
    }
    pb.detach()
}

/// One sub-path: moveTo the first vertex, segment to each next vertex, and —
/// when closed — a REAL closing segment last→first (it can carry handles,
/// mirroring `PathShape.ts` `drawSubPathInto`) followed by `close()`.
///
/// GEOMETRY LOD (8c.3): when `area_threshold > 0` AND the sub-path carries
/// precomputed VW weights, the vertices are first FILTERED to those whose weight
/// is `>= area_threshold` (`simplified_indices` — a pure O(n) pass; endpoints /
/// the closed-ring anchor are pinned `INFINITY` and always survive). The dropped
/// vertices take their handles with them, so the surviving anchors bridge
/// directly — exactly what a coarser polyline would do. A closed sub-path stays
/// closed (its closing segment runs survivor-last → survivor-first). With
/// `area_threshold == 0` or empty weights the full vertex list is used (identity).
fn add_sub_path(pb: &mut PathBuilder, sub_path: &SubPath, area_threshold: f32) {
    // Decide the vertices to draw: the full list, or the LOD-filtered subset.
    // The filter only engages when there's a positive threshold AND a weight per
    // vertex (the parser computed them — high-vertex path). Otherwise identity.
    let use_filter = area_threshold > 0.0
        && sub_path.effective_areas.len() == sub_path.vertices.len()
        && !sub_path.effective_areas.is_empty();

    if !use_filter {
        add_vertices(pb, &sub_path.vertices, sub_path.closed);
        return;
    }

    let kept = simplified_indices(&sub_path.effective_areas, area_threshold);
    // A degenerate filter result (< 1 vertex) can't draw — fall back to full.
    if kept.is_empty() {
        add_vertices(pb, &sub_path.vertices, sub_path.closed);
        return;
    }
    let verts: Vec<PathVertex> = kept.iter().map(|&i| sub_path.vertices[i]).collect();
    add_vertices(pb, &verts, sub_path.closed);
}

/// Emit `vertices` as one contour: moveTo the first, segment to each next, and
/// (closed) a real closing segment last→first + `close()`. Shared by the full
/// and LOD-filtered draw paths so the segment rule can't drift between them.
fn add_vertices(pb: &mut PathBuilder, vertices: &[PathVertex], closed: bool) {
    let Some(first) = vertices.first() else {
        return;
    };
    pb.move_to((first.x, first.y));
    for pair in vertices.windows(2) {
        add_segment(pb, &pair[0], &pair[1]);
    }
    if closed && vertices.len() > 1 {
        add_segment(pb, vertices.last().expect("non-empty"), first);
        pb.close();
    }
}

/// One segment: a straight line when BOTH facing handles are absent,
/// otherwise a cubic with each missing handle degrading its control point
/// onto the anchor (handles are anchor-relative offsets).
fn add_segment(pb: &mut PathBuilder, from: &PathVertex, to: &PathVertex) {
    if from.handle_out.is_none() && to.handle_in.is_none() {
        pb.line_to((to.x, to.y));
        return;
    }
    let (out_x, out_y) = from.handle_out.unwrap_or((0.0, 0.0));
    let (in_x, in_y) = to.handle_in.unwrap_or((0.0, 0.0));
    pb.cubic_to(
        (from.x + out_x, from.y + out_y),
        (to.x + in_x, to.y + in_y),
        (to.x, to.y),
    );
}

// ── squircle (corner smoothing) — 1:1 port of helpers.ts ──────────────

/// Per-corner squircle parameters (figure 11.1 of the "Desperately seeking
/// squircles" blog post):
/// `a`/`b` shape the zero-curvature Bezier onset, `c`/`d` bridge the Bezier to
/// the circular arc, `p` is the total edge length the corner consumes on each
/// side, and `arc_measure` the remaining circular-arc sweep in degrees.
struct CornerParams {
    a: f32,
    b: f32,
    c: f32,
    d: f32,
    p: f32,
    arc_measure: f32,
}

/// Port of `computeCornerParams` (helpers.ts): clamp smoothing to the budget
/// (`maxSmoothing = budget/r − 1` — large radii absorb the
/// smoothing), then derive the transition lengths from
/// `arcMeasure = 90·(1 − cs)`.
fn compute_corner_params(r: f32, smoothing: f32, budget: f32) -> CornerParams {
    if r <= 0.0 {
        return CornerParams {
            a: 0.0,
            b: 0.0,
            c: 0.0,
            d: 0.0,
            p: 0.0,
            arc_measure: 90.0,
        };
    }

    let max_smoothing = (budget / r - 1.0).max(0.0);
    let cs = smoothing.min(max_smoothing);

    let p = ((1.0 + cs) * r).min(budget);

    let arc_measure = 90.0 * (1.0 - cs);
    let tilt_angle = 45.0 * cs;

    let arc_section_length = (arc_measure / 2.0).to_radians().sin() * r * std::f32::consts::SQRT_2;
    let p3_to_p4 = r * (tilt_angle / 2.0).to_radians().tan();

    let c = p3_to_p4 * tilt_angle.to_radians().cos();
    let d = c * tilt_angle.to_radians().tan();
    let b = (p - arc_section_length - c - d) / 3.0;
    let a = 2.0 * b;

    CornerParams {
        a,
        b,
        c,
        d,
        p,
        arc_measure,
    }
}

/// Port of `drawSmoothedCorner` (helpers.ts): Bezier transition → circular
/// arc (kappa-cubic, `kappa = 4/3·tan(θ/4)`) → mirrored Bezier transition.
/// Direction vectors define a clockwise traversal (Y-down):
/// TR in=(1,0) out=(0,1) · BR in=(0,1) out=(−1,0) · BL in=(−1,0) out=(0,−1) ·
/// TL in=(0,−1) out=(1,0).
#[allow(clippy::too_many_arguments)]
fn draw_smoothed_corner(
    pb: &mut PathBuilder,
    corner_x: f32,
    corner_y: f32,
    r: f32,
    params: &CornerParams,
    in_dx: f32,
    in_dy: f32,
    out_dx: f32,
    out_dy: f32,
) {
    if r <= 0.0 {
        pb.line_to((corner_x, corner_y));
        return;
    }

    let &CornerParams {
        a,
        b,
        c,
        d,
        p,
        arc_measure,
    } = params;

    // Start point: p before the corner on the incoming edge.
    let start_x = corner_x - in_dx * p;
    let start_y = corner_y - in_dy * p;
    pb.line_to((start_x, start_y));

    // End point: p after the corner on the outgoing edge.
    let end_x = corner_x + out_dx * p;
    let end_y = corner_y + out_dy * p;

    if arc_measure >= 90.0 {
        // No smoothing left after the budget clamp — plain quarter arc.
        pb.arc_to_tangent((corner_x, corner_y), (end_x, end_y), r);
        return;
    }

    // First Bezier: flat edge → arc onset. CP1 + CP2 are collinear with the
    // start along the edge (zero curvature at the junction).
    let b1_end_x = start_x + in_dx * (a + b + c) + out_dx * d;
    let b1_end_y = start_y + in_dy * (a + b + c) + out_dy * d;
    pb.cubic_to(
        (start_x + in_dx * a, start_y + in_dy * a),
        (start_x + in_dx * (a + b), start_y + in_dy * (a + b)),
        (b1_end_x, b1_end_y),
    );

    // Circular arc section, approximated as a kappa cubic for smoothness.
    if arc_measure > 0.01 {
        let cx = corner_x + r * (out_dx - in_dx);
        let cy = corner_y + r * (out_dy - in_dy);

        let base_angle_in = (-out_dy).atan2(-out_dx);
        let mut base_angle_out = in_dy.atan2(in_dx);
        if base_angle_out <= base_angle_in {
            base_angle_out += 2.0 * std::f32::consts::PI;
        }

        let tilt_rad = ((90.0 - arc_measure) / 2.0).to_radians();
        let arc_start = base_angle_in + tilt_rad;
        let arc_end = base_angle_out - tilt_rad;
        let theta = arc_end - arc_start;
        let kappa = (4.0 / 3.0) * (theta / 4.0).tan();

        let arc_end_x = cx + r * arc_end.cos();
        let arc_end_y = cy + r * arc_end.sin();

        // Tangent directions (perpendicular to the radius, in arc direction).
        let t0x = -arc_start.sin();
        let t0y = arc_start.cos();
        let t1x = -arc_end.sin();
        let t1y = arc_end.cos();

        pb.cubic_to(
            (b1_end_x + kappa * r * t0x, b1_end_y + kappa * r * t0y),
            (arc_end_x - kappa * r * t1x, arc_end_y - kappa * r * t1y),
            (arc_end_x, arc_end_y),
        );
    }

    // Second Bezier: arc → flat edge (mirror of the first).
    pb.cubic_to(
        (end_x - out_dx * (a + b), end_y - out_dy * (a + b)),
        (end_x - out_dx * a, end_y - out_dy * a),
        (end_x, end_y),
    );
}

/// Port of the `smoothing > 0` branch of `drawRoundedRect` (helpers.ts).
/// Each corner's smoothing budget is the proportional share of each adjacent
/// edge (`r1/(r1+r2)·len`), taking the smaller of the two edges.
fn squircle_path(w: f32, h: f32, radii: [f32; 4], smoothing: f32) -> Path {
    let [tl, tr, br, bl] = radii;

    let edge_budget = |r1: f32, r2: f32, len: f32| {
        let total = r1 + r2;
        if total <= 0.0 {
            len / 2.0
        } else {
            (r1 / total) * len
        }
    };

    let tr_params =
        compute_corner_params(tr, smoothing, edge_budget(tr, tl, w).min(edge_budget(tr, br, h)));
    let br_params =
        compute_corner_params(br, smoothing, edge_budget(br, tr, h).min(edge_budget(br, bl, w)));
    let bl_params =
        compute_corner_params(bl, smoothing, edge_budget(bl, br, w).min(edge_budget(bl, tl, h)));
    let tl_params =
        compute_corner_params(tl, smoothing, edge_budget(tl, bl, h).min(edge_budget(tl, tr, w)));

    let mut pb = PathBuilder::new();
    pb.move_to((tl_params.p, 0.0));
    draw_smoothed_corner(&mut pb, w, 0.0, tr, &tr_params, 1.0, 0.0, 0.0, 1.0);
    draw_smoothed_corner(&mut pb, w, h, br, &br_params, 0.0, 1.0, -1.0, 0.0);
    draw_smoothed_corner(&mut pb, 0.0, h, bl, &bl_params, -1.0, 0.0, 0.0, -1.0);
    draw_smoothed_corner(&mut pb, 0.0, 0.0, tl, &tl_params, 0.0, -1.0, 1.0, 0.0);
    pb.close();
    pb.detach()
}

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

/// Cache key for the rounded-rect/squircle silhouette family: the f32 bit
/// patterns of (w, h, radii[4], smoothing). Bit-exact keying — two calls with
/// byte-identical inputs share one path; any wobble rebuilds (cheap, correct).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub struct SilhouetteKey([u32; 7]);

impl SilhouetteKey {
    pub fn new(w: f32, h: f32, radii: [f32; 4], smoothing: f32) -> Self {
        Self([
            w.to_bits(),
            h.to_bits(),
            radii[0].to_bits(),
            radii[1].to_bits(),
            radii[2].to_bits(),
            radii[3].to_bits(),
            smoothing.to_bits(),
        ])
    }
}

/// Safety-valve cap on the distinct silhouette keys retained (see `rounded_rect`).
const SILHOUETTE_CACHE_CAP: usize = 4096;

/// Keyed cache over `rounded_rect_path` (the only parametric silhouette
/// family worth caching — squircle tessellation is the expensive build).
/// Bounded by `SILHOUETTE_CACHE_CAP` (clear-on-overflow). The `build_*` functions
/// stay pure; callers opt into caching via the thread-local below.
#[derive(Default)]
pub struct SilhouetteCache {
    map: HashMap<SilhouetteKey, Path>,
}

impl SilhouetteCache {
    pub fn new() -> Self {
        Self::default()
    }

    /// The cached rounded-rect/squircle path for these parameters, building
    /// it on first request. Returns a clone (Skia paths are copy-on-write —
    /// the clone shares the immutable path data).
    pub fn rounded_rect(&mut self, w: f32, h: f32, radii: [f32; 4], smoothing: f32) -> Path {
        // Bound the memo. Keys are LOCAL-space geometries (scale-independent), so a
        // doc has at most a few thousand distinct ones — the cap is a safety valve,
        // almost never hit. Clear-on-overflow (vs a full LRU) keeps it simple; the
        // rebuild after a rare clear is cheap and self-heals on the next frame.
        if self.map.len() >= SILHOUETTE_CACHE_CAP {
            self.map.clear();
        }
        self.map
            .entry(SilhouetteKey::new(w, h, radii, smoothing))
            .or_insert_with(|| rounded_rect_path(w, h, radii, smoothing))
            .clone()
    }

    pub fn len(&self) -> usize {
        self.map.len()
    }

    pub fn is_empty(&self) -> bool {
        self.map.is_empty()
    }
}

thread_local! {
    /// Process-wide (per render thread) silhouette memo. Keys are LOCAL-space
    /// geometries — scale-INDEPENDENT — so an entry is correct forever (a path for
    /// 200×120 r8 is always that path) and, crucially, STABLE across a zoom: the
    /// fill/clip silhouette of a shape spanning N tiles is built ONCE and reused for
    /// every tile and every frame of the zoom, instead of rebuilt per-shape-per-tile
    /// (the dominant CPU cost in `tile_paint`). Render-core is single-threaded per
    /// surface (same pattern as `metrics`/`STATE`), so a thread-local + `RefCell` is
    /// safe and needs no signature threading through the paint walk.
    static SILHOUETTE_CACHE: std::cell::RefCell<SilhouetteCache> =
        std::cell::RefCell::new(SilhouetteCache::new());
}

/// The memoized rounded-rect/squircle silhouette (via the thread-local cache). The
/// build is a pure function of the params, so the cache only ever returns the
/// correct path; the win is skipping the squircle trig rebuild on a cache hit.
fn cached_rounded_rect(w: f32, h: f32, radii: [f32; 4], smoothing: f32) -> Path {
    SILHOUETTE_CACHE.with(|c| c.borrow_mut().rounded_rect(w, h, radii, smoothing))
}

/// Test-only: clear the thread-local silhouette memo so a cache-sensitive test
/// (or a fresh measurement) starts from an empty cache.
#[cfg(test)]
pub fn clear_silhouette_cache_for_test() {
    SILHOUETTE_CACHE.with(|c| c.borrow_mut().map.clear());
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::scene::paint_data::{ArrowheadKind, VertexType};
    use skia_safe::{surfaces, Color, Paint, Point};

    // ── helpers ──────────────────────────────────────────────────────────

    /// All on-curve + control points of a path, in verb order. Segment recs
    /// repeat their start point — harmless for proximity assertions.
    fn path_points(path: &Path) -> Vec<Point> {
        let mut pts = Vec::new();
        for rec in path.iter() {
            pts.extend_from_slice(rec.points());
        }
        pts
    }

    /// The verb sequence of a path.
    fn path_verbs(path: &Path) -> Vec<skia_safe::PathVerb> {
        path.iter().map(|rec| rec.verb()).collect()
    }

    /// Assert the path carries a point within `tol` of `(x, y)`.
    fn assert_has_point(path: &Path, x: f32, y: f32, tol: f32) {
        let pts = path_points(path);
        assert!(
            pts.iter()
                .any(|p| (p.x - x).abs() <= tol && (p.y - y).abs() <= tol),
            "no point within {tol} of ({x}, {y}); points: {pts:?}"
        );
    }

    /// Rasterize `path` filled white into a `w`×`h` RGBA buffer (unpremul).
    fn rasterize(path: &Path, w: i32, h: i32) -> Vec<u8> {
        let mut surface = surfaces::raster_n32_premul((w, h)).expect("raster surface");
        surface.canvas().clear(Color::TRANSPARENT);
        let mut paint = Paint::default();
        paint.set_anti_alias(true);
        paint.set_color(Color::WHITE);
        surface.canvas().draw_path(path, &paint);
        let image = surface.image_snapshot();
        let info = skia_safe::ImageInfo::new(
            (w, h),
            skia_safe::ColorType::RGBA8888,
            skia_safe::AlphaType::Unpremul,
            None,
        );
        let mut buf = vec![0u8; (w * h * 4) as usize];
        assert!(image.read_pixels(
            &info,
            &mut buf,
            (w * 4) as usize,
            (0, 0),
            skia_safe::image::CachingHint::Allow,
        ));
        buf
    }

    fn straight(x: f32, y: f32) -> PathVertex {
        PathVertex {
            x,
            y,
            handle_in: None,
            handle_out: None,
            vertex_type: VertexType::Straight,
        }
    }

    // ── (a) rect / rrect ─────────────────────────────────────────────────

    #[test]
    fn zero_radii_builds_a_plain_rect() {
        let path = rounded_rect_path(200.0, 100.0, [0.0; 4], 0.0);
        let (rect, ..) = path.is_rect().expect("plain rect");
        assert_eq!(rect, Rect::from_wh(200.0, 100.0));
    }

    #[test]
    fn rect_with_radii_is_an_rrect() {
        let path = rounded_rect_path(200.0, 100.0, [10.0; 4], 0.0);
        let rrect = path.is_rrect().expect("rrect-backed path");
        assert_eq!(rrect.bounds(), &Rect::from_wh(200.0, 100.0));
        assert_eq!(rrect.radii(skia_safe::rrect::Corner::UpperLeft).x, 10.0);
        assert_eq!(rrect.radii(skia_safe::rrect::Corner::LowerRight).y, 10.0);
    }

    #[test]
    fn rrect_honors_per_corner_radii() {
        let path = rounded_rect_path(200.0, 100.0, [10.0, 20.0, 30.0, 40.0], 0.0);
        let rrect = path.is_rrect().expect("rrect-backed path");
        assert_eq!(rrect.radii(skia_safe::rrect::Corner::UpperLeft).x, 10.0);
        assert_eq!(rrect.radii(skia_safe::rrect::Corner::UpperRight).x, 20.0);
        assert_eq!(rrect.radii(skia_safe::rrect::Corner::LowerRight).x, 30.0);
        assert_eq!(rrect.radii(skia_safe::rrect::Corner::LowerLeft).x, 40.0);
    }

    // ── (b) per-edge radius clamp ──────────────────────────────────

    #[test]
    fn radii_clamp_limits_each_corner_to_half_of_each_adjacent_edge() {
        // Tall rect: the 100-wide TOP edge clamps both its corners to 50 even
        // though the 300-tall side edges would allow 150 (matrix §1 case —
        // 60/60 on a 100-long edge → effective 50/50).
        assert_eq!(
            clamp_radii(100.0, 300.0, [60.0, 60.0, 60.0, 60.0]),
            [50.0; 4]
        );
        // Radii that fit pass through untouched.
        assert_eq!(
            clamp_radii(200.0, 100.0, [10.0, 20.0, 30.0, 40.0]),
            [10.0, 20.0, 30.0, 40.0]
        );
        // Negative radii floor to 0.
        assert_eq!(clamp_radii(100.0, 100.0, [-5.0, 0.0, 10.0, 0.0])[0], 0.0);
    }

    #[test]
    fn radii_clamp_is_per_corner_not_css_proportional() {
        // The CSS rule scales radii by a SHARED factor only when a pair
        // overflows its edge. [100, 0, 0, 0] on 100×300 does NOT overflow any
        // edge under CSS (100 + 0 ≤ 100 and 100 + 0 ≤ 300) so CSS keeps 100;
        // the per-edge clamp limits the single corner to min(100, w/2, h/2) = 50.
        assert_eq!(
            clamp_radii(100.0, 300.0, [100.0, 0.0, 0.0, 0.0]),
            [50.0, 0.0, 0.0, 0.0]
        );
    }

    #[test]
    fn clamped_radii_paint_without_overlap() {
        // 100×300 with r=60 on both top corners → effective 50/50: the two
        // arcs meet exactly at the top-edge midpoint (50, 0), so (50, 1) is
        // INSIDE. With v1's unclamped/overlapping radii the arcs would
        // self-intersect past the midpoint.
        let path = rounded_rect_path(100.0, 300.0, [60.0, 60.0, 0.0, 0.0], 0.0);
        assert!(path.contains((50.0, 1.0)));
        // Deep inside the clamped TL arc's cut → outside the silhouette.
        assert!(!path.contains((2.0, 2.0)));

        // CSS-discriminator pixel: with the per-edge clamp (tl = 50) the left
        // edge below y = 50 is straight, so (1, 60) is inside. CSS would keep
        // tl = 100, whose arc at y = 60 only starts at x ≈ 8.35 → outside.
        let path = rounded_rect_path(100.0, 300.0, [100.0, 0.0, 0.0, 0.0], 0.0);
        assert!(path.contains((1.0, 60.0)));
    }

    // ── (c) squircle (corner smoothing) ──────────────────────────────────

    #[test]
    fn smoothing_zero_is_identical_to_plain_rrect() {
        let path = rounded_rect_path(100.0, 100.0, [20.0; 4], 0.0);
        assert!(path.is_rrect().is_some());
    }

    #[test]
    fn squircle_passes_through_hand_computed_control_points() {
        // w = h = 100, r = 20, cs = 0.6, budget = 50 (uniform radii). From the
        // TS math (helpers.ts computeCornerParams / drawSmoothedCorner):
        //   maxSmoothing = 50/20 − 1 = 1.5 → cs = 0.6
        //   p = (1 + 0.6)·20 = 32      arcMeasure = 90·0.4 = 36°, tilt = 27°
        //   arcSectionLength = sin(18°)·20·√2 = 8.74032
        //   c = 20·tan(13.5°)·cos(27°) = 4.27823     d = c·tan(27°) = 2.17987
        //   b = (32 − 8.74032 − 4.27823 − 2.17987)/3 = 5.60053   a = 11.20105
        // First (top-right) corner, traversed from moveTo (tl.p, 0) = (32, 0):
        //   lineTo (68, 0)
        //   cubic cp1 (79.20105, 0) cp2 (84.80158, 0) end (89.07981, 2.17987)
        //   arc cubic cp1 (92.84305, 4.09734) cp2 (95.90266, 7.15695)
        //             end (97.82013, 10.92019)
        let path = rounded_rect_path(100.0, 100.0, [20.0; 4], 0.6);
        let tol = 2e-2;
        assert_has_point(&path, 32.0, 0.0, tol); // moveTo
        assert_has_point(&path, 68.0, 0.0, tol); // transition start
        assert_has_point(&path, 79.20105, 0.0, tol); // bezier 1 cp1
        assert_has_point(&path, 84.80158, 0.0, tol); // bezier 1 cp2
        assert_has_point(&path, 89.07981, 2.17987, tol); // bezier 1 end
        assert_has_point(&path, 92.84305, 4.09734, tol); // arc cubic cp1
        assert_has_point(&path, 95.90266, 7.15695, tol); // arc cubic cp2
        assert_has_point(&path, 97.82013, 10.92019, tol); // arc cubic end
    }

    #[test]
    fn squircle_transition_cuts_inside_the_plain_rrect() {
        // At x = 84 the plain-rrect top boundary sits at y ≈ 0.404 while the
        // squircle's first transition bezier sits at y ≈ 0.612 — the smoothed
        // corner removes more material along the edge approach. Point
        // (84, 0.5) is therefore inside the rrect but OUTSIDE the squircle.
        let rrect = rounded_rect_path(100.0, 100.0, [20.0; 4], 0.0);
        let squircle = rounded_rect_path(100.0, 100.0, [20.0; 4], 0.6);
        assert!(rrect.contains((84.0, 0.5)));
        assert!(!squircle.contains((84.0, 0.5)));
        // Deep interior is inside both.
        assert!(rrect.contains((50.0, 50.0)));
        assert!(squircle.contains((50.0, 50.0)));
    }

    /// The alpha channel of an RGBA buffer at (x, y).
    fn alpha_at(buf: &[u8], w: usize, x: usize, y: usize) -> u8 {
        buf[(y * w + x) * 4 + 3]
    }

    /// Point-tolerance raster comparison: wherever the two coverage buffers
    /// disagree by more than AA noise, the pixel must sit on the shape's own
    /// AA boundary band (its 5×5 neighborhood spans empty→full coverage).
    /// Byte equality is unachievable BY CONSTRUCTION: Skia rasterizes conic
    /// arcs (the crate's SVG `a` commands) and kappa cubics (our arc section)
    /// through different curve walkers — identical geometry already differs
    /// by up to ~70 alpha on edge pixels. An interior/exterior pixel that
    /// disagrees is a REAL shape divergence and fails.
    fn assert_rasters_agree_within_boundary_band(a: &[u8], b: &[u8], w: usize, h: usize) {
        for y in 0..h {
            for x in 0..w {
                let diff = (alpha_at(a, w, x, y) as i32 - alpha_at(b, w, x, y) as i32).abs();
                if diff <= 24 {
                    continue;
                }
                let mut has_empty = false;
                let mut has_full = false;
                for ny in y.saturating_sub(2)..(y + 3).min(h) {
                    for nx in x.saturating_sub(2)..(x + 3).min(w) {
                        let v = alpha_at(a, w, nx, ny);
                        has_empty |= v <= 16;
                        has_full |= v >= 240;
                    }
                }
                assert!(
                    has_empty && has_full,
                    "raster diff {diff} at ({x}, {y}) lies OFF the boundary band — real shape divergence"
                );
            }
        }
    }

    #[test]
    fn squircle_matches_reference_crate_raster() {
        // Cross-verification against the `figma_squircle` crate (the Rust
        // port of the squircle JS reference). Uniform radii only — the
        // crate's uniform budget (min(w,h)/2) matches our per-edge budget for
        // equal corners, so the shapes must agree to sub-pixel tolerance.
        // Non-uniform radii use a different budget-distribution heuristic in
        // the crate, so the TS port (pinned by the control-point test above)
        // is the contract there.
        for (size, r, cs) in [(100.0f32, 20.0f32, 0.6f32), (100.0, 40.0, 1.0)] {
            let ours = rounded_rect_path(size, size, [r; 4], cs);
            let svg = figma_squircle::get_svg_path(
                figma_squircle::FigmaSquircleParams::default()
                    .size(size)
                    .corner_radius(r)
                    .corner_smoothing(cs),
            );
            let theirs =
                skia_safe::utils::parse_path::from_svg(&svg).expect("crate svg parses");

            let a = rasterize(&ours, size as i32, size as i32);
            let b = rasterize(&theirs, size as i32, size as i32);
            assert_rasters_agree_within_boundary_band(&a, &b, size as usize, size as usize);
        }
    }

    // ── (d) ellipse ──────────────────────────────────────────────────────

    #[test]
    fn ellipse_path_is_an_oval_in_the_local_box() {
        let path = ellipse_path(80.0, 40.0);
        assert_eq!(path.is_oval(), Some(Rect::from_wh(80.0, 40.0)));
    }

    // ── (e) polyline ─────────────────────────────────────────────────────

    #[test]
    fn polyline_path_connects_points_without_closing() {
        let data = PointsData {
            start_arrowhead: ArrowheadKind::None,
            end_arrowhead: ArrowheadKind::None,
            points: vec![(0.0, 0.0), (50.0, 30.0), (100.0, 0.0)],
        };
        let path = polyline_path(&data);
        assert_eq!(path.count_points(), 3);
        assert_eq!(
            path_verbs(&path),
            vec![
                skia_safe::PathVerb::Move,
                skia_safe::PathVerb::Line,
                skia_safe::PathVerb::Line,
            ]
        );
        assert_has_point(&path, 50.0, 30.0, 1e-6);
    }

    #[test]
    fn empty_polyline_yields_an_empty_path() {
        let data = PointsData {
            start_arrowhead: ArrowheadKind::None,
            end_arrowhead: ArrowheadKind::None,
            points: vec![],
        };
        assert!(polyline_path(&data).is_empty());
    }

    // ── (f) bezier path ──────────────────────────────────────────────────

    #[test]
    fn bezier_segment_uses_relative_handles_as_cubic_control_points() {
        // from (0,0) handle_out (10,5); to (60,0) handle_in (−10,5):
        // cubic cp1 = (10,5), cp2 = (50,5) — handles are anchor-RELATIVE.
        let data = PathData {
            fill_rule: FillRule::NonZero,
            sub_paths: vec![SubPath::new(
                false,
                vec![
                    PathVertex {
                        x: 0.0,
                        y: 0.0,
                        handle_in: None,
                        handle_out: Some((10.0, 5.0)),
                        vertex_type: VertexType::Asymmetric,
                    },
                    PathVertex {
                        x: 60.0,
                        y: 0.0,
                        handle_in: Some((-10.0, 5.0)),
                        handle_out: None,
                        vertex_type: VertexType::Asymmetric,
                    },
                ],
            )],
        };
        let path = bezier_path(&data, 0.0);
        assert_has_point(&path, 10.0, 5.0, 1e-6);
        assert_has_point(&path, 50.0, 5.0, 1e-6);
        assert_has_point(&path, 60.0, 0.0, 1e-6);
        assert_eq!(
            path_verbs(&path),
            vec![skia_safe::PathVerb::Move, skia_safe::PathVerb::Cubic]
        );
    }

    #[test]
    fn one_null_handle_degrades_the_cubic_toward_a_line() {
        // Only `to.handle_in` set → still a cubic, with cp1 collapsed onto
        // the `from` anchor (PathShape.ts: missing handle contributes 0).
        let data = PathData {
            fill_rule: FillRule::NonZero,
            sub_paths: vec![SubPath::new(
                false,
                vec![
                    straight(0.0, 0.0),
                    PathVertex {
                        x: 60.0,
                        y: 0.0,
                        handle_in: Some((-20.0, 10.0)),
                        handle_out: None,
                        vertex_type: VertexType::Asymmetric,
                    },
                ],
            )],
        };
        let path = bezier_path(&data, 0.0);
        assert_eq!(
            path_verbs(&path),
            vec![skia_safe::PathVerb::Move, skia_safe::PathVerb::Cubic]
        );
        assert_has_point(&path, 0.0, 0.0, 1e-6); // cp1 == from anchor
        assert_has_point(&path, 40.0, 10.0, 1e-6); // cp2 = to + handle_in
    }

    #[test]
    fn closed_sub_path_closes_through_the_last_segment() {
        // Closing segment last→first is a REAL segment (can carry handles),
        // followed by close() — mirrors PathShape.ts drawSubPathInto.
        let data = PathData {
            fill_rule: FillRule::NonZero,
            sub_paths: vec![SubPath::new(
                true,
                vec![
                    straight(0.0, 0.0),
                    straight(100.0, 0.0),
                    straight(100.0, 100.0),
                    straight(0.0, 100.0),
                ],
            )],
        };
        let path = bezier_path(&data, 0.0);
        assert!(path.is_last_contour_closed());
        assert!(path.contains((50.0, 50.0)));
    }

    // ── (f') polygon / star reuse the path silhouette (task 4.3) ─────────
    #[test]
    fn polygon_and_star_reuse_the_path_silhouette() {
        // A closed triangle contour — the transported radial contour. Polygon
        // and star carry it in the SAME path section a `path` node uses, so
        // their silhouette must be byte-identical to a `path` node's over the
        // same data: render-core never re-derives radial geometry.
        let contour = PathData {
            fill_rule: FillRule::NonZero,
            sub_paths: vec![SubPath::new(
                true,
                vec![
                    straight(50.0, 0.0),
                    straight(100.0, 100.0),
                    straight(0.0, 100.0),
                ],
            )],
        };
        let mk = |kind: Kind| Shape {
            id: 1,
            kind,
            w: 100.0,
            h: 100.0,
            path: Some(contour.clone()),
            ..Shape::default()
        };
        let path_shape = mk(Kind::Path);
        let poly_shape = mk(Kind::Polygon);
        let star_shape = mk(Kind::Star);
        let sil_path =
            silhouette(&path_shape, &EffectiveLocal::from_shape(&path_shape)).expect("path silhouette");
        let sil_poly =
            silhouette(&poly_shape, &EffectiveLocal::from_shape(&poly_shape)).expect("polygon silhouette");
        let sil_star =
            silhouette(&star_shape, &EffectiveLocal::from_shape(&star_shape)).expect("star silhouette");
        // Same verbs AND control points as the path kind — no re-derivation.
        assert_eq!(path_verbs(&sil_poly), path_verbs(&sil_path));
        assert_eq!(path_verbs(&sil_star), path_verbs(&sil_path));
        assert_eq!(path_points(&sil_poly), path_points(&sil_path));
        assert_eq!(path_points(&sil_star), path_points(&sil_path));
        // And it is a real filled region (inside the triangle vs. a bare corner).
        assert!(sil_poly.contains((50.0, 66.0)));
        assert!(!sil_poly.contains((2.0, 2.0)));
    }

    #[test]
    fn evenodd_fill_rule_maps_to_skia_and_punches_holes() {
        let ring = |closed_square: [f32; 2], size: f32| {
            SubPath::new(
                true,
                vec![
                    straight(closed_square[0], closed_square[1]),
                    straight(closed_square[0] + size, closed_square[1]),
                    straight(closed_square[0] + size, closed_square[1] + size),
                    straight(closed_square[0], closed_square[1] + size),
                ],
            )
        };
        let evenodd = PathData {
            fill_rule: FillRule::EvenOdd,
            sub_paths: vec![ring([0.0, 0.0], 100.0), ring([25.0, 25.0], 50.0)],
        };
        let path = bezier_path(&evenodd, 0.0);
        assert_eq!(path.fill_type(), PathFillType::EvenOdd);
        assert!(path.contains((10.0, 50.0))); // between the rings
        assert!(!path.contains((50.0, 50.0))); // inside the inner ring → hole

        // Same geometry, nonzero rule: both rings wind the same way, so the
        // inner region stays filled.
        let nonzero = PathData {
            fill_rule: FillRule::NonZero,
            sub_paths: vec![ring([0.0, 0.0], 100.0), ring([25.0, 25.0], 50.0)],
        };
        let path = bezier_path(&nonzero, 0.0);
        assert_eq!(path.fill_type(), PathFillType::Winding);
        assert!(path.contains((50.0, 50.0)));
    }

    // ── (g) geometry LOD: Visvalingam-Whyatt path simplification (8c.3) ───────

    /// Build an OPEN high-vertex polyline: a sine ripple sampled at `n` points
    /// along x — many near-collinear interior vertices (small effective area) the
    /// VW filter can shed when zoomed out. Carries the precomputed weights so the
    /// `bezier_path` LOD filter engages (as the parser would for a >100-vertex
    /// path).
    fn ripple_subpath(n: usize) -> SubPath {
        use crate::scene::path_simplify::compute_effective_areas;
        let verts: Vec<PathVertex> = (0..n)
            .map(|i| {
                let t = i as f32;
                straight(t, (t * 0.35).sin() * 4.0)
            })
            .collect();
        let mut sp = SubPath::new(false, verts);
        sp.effective_areas = compute_effective_areas(&sp.vertices, sp.closed);
        sp
    }

    #[test]
    fn zero_threshold_path_is_byte_identical_to_the_full_path() {
        // The IDENTITY guarantee: at threshold 0 the LOD path equals the path
        // built ignoring the weights entirely (the normal-zoom / golden case).
        let sp = ripple_subpath(150);
        let with_weights = PathData {
            fill_rule: FillRule::NonZero,
            sub_paths: vec![sp.clone()],
        };
        // Same vertices, but NO weights → the no-filter branch.
        let no_weights = PathData {
            fill_rule: FillRule::NonZero,
            sub_paths: vec![SubPath::new(sp.closed, sp.vertices.clone())],
        };
        let a = bezier_path(&with_weights, 0.0);
        let b = bezier_path(&no_weights, 0.0);
        assert_eq!(a.count_points(), b.count_points());
        assert_eq!(path_points(&a), path_points(&b));
    }

    #[test]
    fn positive_threshold_drops_subthreshold_vertices() {
        // A real (positive) threshold sheds the low-area ripple vertices, so the
        // LOD path has STRICTLY fewer points than the full path — fewer segments
        // to tessellate. Endpoints survive (the path doesn't shorten).
        let sp = ripple_subpath(150);
        let data = PathData {
            fill_rule: FillRule::NonZero,
            sub_paths: vec![sp.clone()],
        };
        let full = bezier_path(&data, 0.0);
        let simplified = bezier_path(&data, 8.0);
        assert!(
            simplified.count_points() < full.count_points(),
            "LOD must drop vertices: full={} simplified={}",
            full.count_points(),
            simplified.count_points()
        );
        // Endpoints preserved: the first and last anchor still appear.
        let first = sp.vertices.first().unwrap();
        let last = sp.vertices.last().unwrap();
        assert_has_point(&simplified, first.x, first.y, 1e-4);
        assert_has_point(&simplified, last.x, last.y, 1e-4);
    }

    #[test]
    fn empty_weights_ignore_the_threshold() {
        // A path below the simplify gate carries NO weights — even a positive
        // threshold leaves it at full detail (the parser never simplified it).
        let data = PathData {
            fill_rule: FillRule::NonZero,
            sub_paths: vec![SubPath::new(false, ripple_subpath(20).vertices)],
        };
        let full = bezier_path(&data, 0.0);
        let with_threshold = bezier_path(&data, 100.0);
        assert_eq!(full.count_points(), with_threshold.count_points());
    }

    #[test]
    fn simplified_path_stays_visually_close_to_the_full_path() {
        // The dropped detail is sub-pixel by construction (low-area ripple), so a
        // raster of the simplified FILL must agree with the full one within an AA
        // boundary band — the same "looks identical" contract the squircle test
        // uses. Close a tall ripple band into a fillable region.
        use crate::scene::path_simplify::compute_effective_areas;
        let n = 200usize;
        let mut verts: Vec<PathVertex> = (0..n)
            .map(|i| {
                let t = i as f32 * 0.5;
                straight(t, 20.0 + (t * 0.6).sin() * 1.0) // ±1px ripple on the top edge
            })
            .collect();
        // Close the band: down the right edge, along the bottom, up the left.
        verts.push(straight((n - 1) as f32 * 0.5, 80.0));
        verts.push(straight(0.0, 80.0));
        let mut sp = SubPath::new(true, verts);
        sp.effective_areas = compute_effective_areas(&sp.vertices, sp.closed);
        let data = PathData {
            fill_rule: FillRule::NonZero,
            sub_paths: vec![sp],
        };

        let full = bezier_path(&data, 0.0);
        let simplified = bezier_path(&data, 4.0);
        assert!(simplified.count_points() < full.count_points());

        let (w, h) = (110, 90);
        let a = rasterize(&full, w, h);
        let b = rasterize(&simplified, w, h);
        assert_rasters_agree_within_boundary_band(&a, &b, w as usize, h as usize);
    }

    #[test]
    fn measure_tessellation_reduction_on_a_high_vertex_path() {
        // SYNTHETIC MEASUREMENT (8c.3): a 2000-vertex pen-drawn-style stroke (a
        // dense noisy spline). At a far-zoom-out factor the device-area threshold
        // sheds the sub-pixel detail. Reports the vertex-count (≈ tessellation
        // segment) reduction + the path-build time win — the per-frame work the
        // LOD filter saves on vector-heavy docs. Run with `--nocapture` to read it.
        use crate::render::lod::{path_simplify_threshold, LodFlags, PATH_SIMPLIFY_DEVICE_AREA};
        use std::time::Instant;

        let n = 2000usize;
        // A wandering polyline: small steps with a slowly turning direction +
        // high-frequency jitter — many low-area interior vertices, like a hand
        // (or pressure-sampled) pen stroke.
        let mut verts: Vec<PathVertex> = Vec::with_capacity(n);
        let (mut x, mut y, mut ang) = (0.0f32, 0.0f32, 0.0f32);
        for i in 0..n {
            let t = i as f32;
            ang += 0.05 * (t * 0.013).sin();
            x += ang.cos() * 2.0 + (t * 0.7).sin() * 0.15;
            y += ang.sin() * 2.0 + (t * 0.9).cos() * 0.15;
            verts.push(straight(x, y));
        }
        let mut sp = SubPath::new(false, verts);
        sp.effective_areas =
            crate::scene::path_simplify::compute_effective_areas(&sp.vertices, sp.closed);
        let data = PathData {
            fill_rule: FillRule::NonZero,
            sub_paths: vec![sp],
        };

        // Far zoom-out: simplification ON. Threshold from the held band machinery.
        let on = LodFlags {
            simplify_paths: true,
            ..LodFlags::default()
        };
        let factor = 0.1f32; // 0.1× zoom, dpr 1
        let threshold = path_simplify_threshold(on, factor);
        assert!(threshold > 0.0);
        assert_eq!(threshold, PATH_SIMPLIFY_DEVICE_AREA / (factor * factor));

        // Time the build BOTH ways (the build IS the tessellation feed — Skia
        // tessellates the contour at fill time, proportional to point count).
        let iters = 200;
        let t0 = Instant::now();
        let mut full_pts = 0usize;
        for _ in 0..iters {
            full_pts = bezier_path(&data, 0.0).count_points();
        }
        let full_ns = t0.elapsed().as_nanos() / iters as u128;

        let t1 = Instant::now();
        let mut simp_pts = 0usize;
        for _ in 0..iters {
            simp_pts = bezier_path(&data, threshold).count_points();
        }
        let simp_ns = t1.elapsed().as_nanos() / iters as u128;

        let vtx_reduction = 100.0 * (1.0 - simp_pts as f32 / full_pts as f32);
        eprintln!(
            "[8c.3 measure] n={n} factor={factor} threshold={threshold:.1} \
             full_pts={full_pts} simplified_pts={simp_pts} \
             vertex_reduction={vtx_reduction:.1}% \
             build_full={full_ns}ns build_simplified={simp_ns}ns"
        );
        // The synthetic stroke must shed a substantial fraction at 0.1× zoom.
        assert!(
            vtx_reduction > 30.0,
            "expected a meaningful tessellation cut, got {vtx_reduction:.1}%"
        );
    }

    // ── silhouette dispatch ──────────────────────────────────────────────

    fn shape_of(kind: Kind, w: f32, h: f32) -> Shape {
        Shape {
            id: 1,
            kind,
            w,
            h,
            ..Shape::default()
        }
    }

    #[test]
    fn silhouette_dispatches_rect_family_to_rounded_rect() {
        for kind in [Kind::Rect, Kind::Frame, Kind::Section, Kind::Image] {
            let mut s = shape_of(kind.clone(), 120.0, 80.0);
            s.corner_radius = [8.0; 4];
            let eff = EffectiveLocal::from_shape(&s);
            let path = silhouette(&s, &eff).expect("rect family has a silhouette");
            let rrect = path.is_rrect().unwrap_or_else(|| panic!("{kind:?} → rrect"));
            assert_eq!(rrect.bounds(), &Rect::from_wh(120.0, 80.0));
        }
    }

    #[test]
    fn silhouette_lod_memoizes_the_rounded_rect_family() {
        // The fill/clip silhouette of a rect-family shape is memoized by its
        // LOCAL-space key, so repeated calls (same shape across N tiles / N frames of
        // a zoom) reuse one built path instead of rebuilding the squircle each time.
        clear_silhouette_cache_for_test();
        let mut s = shape_of(Kind::Rect, 200.0, 120.0);
        s.corner_radius = [8.0; 4];
        let eff = EffectiveLocal::from_shape(&s);
        let _ = silhouette_lod(&s, &eff, 0.0).unwrap();
        let _ = silhouette_lod(&s, &eff, 0.0).unwrap(); // same key → cache HIT
        let mut other = shape_of(Kind::Rect, 100.0, 50.0);
        other.corner_radius = [4.0; 4];
        let eff2 = EffectiveLocal::from_shape(&other);
        let _ = silhouette_lod(&other, &eff2, 0.0).unwrap(); // distinct key
        // Two repeated calls + one distinct geometry → exactly TWO retained entries.
        SILHOUETTE_CACHE.with(|c| assert_eq!(c.borrow().len(), 2));
    }

    #[test]
    fn silhouette_uses_effective_geometry_not_the_base_shape() {
        // A gesture box-override changes w/h/radii — the silhouette must read
        // the EFFECTIVE values (D10: placement on the matrix, body from eff).
        let s = shape_of(Kind::Rect, 50.0, 50.0);
        let eff = EffectiveLocal {
            x: 0.0,
            y: 0.0,
            w: 200.0,
            h: 100.0,
            rotation: 0.0,
            corner_radius: [12.0; 4],
        };
        let path = silhouette(&s, &eff).expect("rect silhouette");
        let rrect = path.is_rrect().expect("override radii → rrect");
        assert_eq!(rrect.bounds(), &Rect::from_wh(200.0, 100.0));
    }

    #[test]
    fn silhouette_slice_is_its_outline_rect() {
        // Slice has no fill — the rect IS the dashed marker outline that
        // stroke consumers draw. Returning the rect (not None) keeps one
        // dispatch for B.3's stroke pass.
        let s = shape_of(Kind::Slice, 64.0, 32.0);
        let eff = EffectiveLocal::from_shape(&s);
        let path = silhouette(&s, &eff).expect("slice outline rect");
        let (rect, ..) = path.is_rect().expect("plain rect");
        assert_eq!(rect, Rect::from_wh(64.0, 32.0));
    }

    #[test]
    fn silhouette_ellipse_line_and_path_dispatch() {
        let s = shape_of(Kind::Ellipse, 80.0, 40.0);
        let eff = EffectiveLocal::from_shape(&s);
        assert_eq!(
            silhouette(&s, &eff).expect("ellipse").is_oval(),
            Some(Rect::from_wh(80.0, 40.0))
        );

        let mut line = shape_of(Kind::Line, 100.0, 0.0);
        line.points = Some(PointsData {
            start_arrowhead: ArrowheadKind::None,
            end_arrowhead: ArrowheadKind::None,
            points: vec![(0.0, 0.0), (100.0, 0.0)],
        });
        let eff = EffectiveLocal::from_shape(&line);
        assert_eq!(silhouette(&line, &eff).expect("line").count_points(), 2);

        // Missing section data → no silhouette (nothing to draw).
        let line = shape_of(Kind::Arrow, 100.0, 0.0);
        let eff = EffectiveLocal::from_shape(&line);
        assert!(silhouette(&line, &eff).is_none());
        let path_shape = shape_of(Kind::Path, 100.0, 100.0);
        let eff = EffectiveLocal::from_shape(&path_shape);
        assert!(silhouette(&path_shape, &eff).is_none());
    }

    // ── cache ────────────────────────────────────────────────────────────

    #[test]
    fn cache_reuses_identical_parameters_and_splits_on_any_change() {
        let mut cache = SilhouetteCache::new();
        assert!(cache.is_empty());

        let a = cache.rounded_rect(100.0, 100.0, [20.0; 4], 0.6);
        let b = cache.rounded_rect(100.0, 100.0, [20.0; 4], 0.6);
        assert_eq!(cache.len(), 1);
        assert_eq!(a.bounds(), b.bounds());

        // Smoothing participates in the key.
        cache.rounded_rect(100.0, 100.0, [20.0; 4], 0.0);
        assert_eq!(cache.len(), 2);
        // So do radii and size.
        cache.rounded_rect(100.0, 100.0, [21.0, 20.0, 20.0, 20.0], 0.6);
        cache.rounded_rect(101.0, 100.0, [20.0; 4], 0.6);
        assert_eq!(cache.len(), 4);
    }
}
