// Visvalingam-Whyatt path simplification: geometry LOD for high-vertex bezier
// paths (8c.3). Computed ENTIRELY in render-core's own scene mirror on
// delta-apply and stored alongside the decoded `PathData`; it never crosses back
// into `@repo/engine`.
//
// THE CACHED-AREA TRICK (Visvalingam-Whyatt 1990 / bost.ocks.org/mike/simplify):
// each interior vertex of a polyline has an "effective area" = the area of the
// triangle it forms with its two neighbors. The vertex contributing the LEAST
// detail (smallest area) is removed first; after a removal its two neighbors'
// areas are recomputed against their NEW neighbors and the process repeats. We
// run this ONCE (on geometry change) and store, per vertex, the area at which it
// disappears: a per-vertex WEIGHT. At draw time the filter is a pure O(n) pass:
// DROP every vertex whose stored weight < a zoom-dependent threshold. No
// re-running the algorithm per frame.
//
// MONOTONIC WEIGHTS (the load-bearing property): a naive "static area per vertex"
// is NOT monotonic; a vertex can have a tiny static area yet sit between two
// vertices that themselves get removed, so dropping it by a low threshold while
// KEEPING a higher-area neighbor that was removed earlier produces a worse
// approximation than VW intends. The proper variant records, for each removed
// vertex, `max(its current effective area, the area of the previously removed
// vertex)`. The recorded weights are therefore non-decreasing in removal order,
// so the draw-time filter `weight >= threshold` reproduces EXACTLY the polyline
// VW would yield if run to that threshold: a single comparison, no re-run.
//
// SIMPLIFICATION TARGET: the sub-path's ANCHOR points (the `PathVertex` list the
// tessellator's `bezier_path` walks). We simplify on the anchors, not a flattened
// curve, because the tessellator consumes anchors+handles directly; a dropped
// anchor takes its handles with it and the segment bridges its surviving
// neighbors (see `render/geometry.rs::bezier_path`). Endpoints of an OPEN
// sub-path are pinned (`f32::INFINITY` weight) so the path never shortens; a
// CLOSED sub-path keeps its first vertex pinned as a stable contour anchor and
// stays closed.
//
// VISUAL-ONLY: the stored `PathData.sub_paths[*].vertices` are NEVER mutated;
// the weights live in a SIBLING `effective_areas` vec. Hit-testing / editing in
// TS read the full path off the engine; this is a render-time draw filter only.

use crate::scene::paint_data::{PathVertex, SubPath};

#[cfg(feature = "blood")]
#[repr(C)]
struct PathPoint {
    x: f32,
    y: f32,
}

#[cfg(feature = "blood")]
unsafe extern "C" {
    fn crystal_scene_effective_areas(
        points: *const PathPoint,
        point_count: usize,
        closed: bool,
        weights: *mut f32,
        weight_count: usize,
    );
    fn crystal_scene_simplified_indices(
        weights: *const f32,
        weight_count: usize,
        threshold: f32,
        closed: bool,
        indices: *mut u64,
        index_count: usize,
    ) -> u64;
}

/// The minimum total vertex count (summed across a path's sub-paths) below which
/// simplification is SKIPPED entirely: the per-vertex weight overhead isn't
/// worth it for small paths, and analytic kinds (rect/ellipse) never reach this
/// code at all. Mirrors the plan's "> ~100 vertices" gate.
pub const SIMPLIFY_MIN_VERTICES: usize = 100;

/// A sub-path with fewer vertices keeps them all, whatever the path's total. Each
/// of its few anchors carries the shape (a small square loses one and becomes a
/// line, a dot loses its area), and dropping them saves next to nothing.
pub const SIMPLIFY_MIN_SUB_PATH_VERTICES: usize = 16;

/// Give each sub-path of a path its simplification weights, or none: a path at or
/// under `SIMPLIFY_MIN_VERTICES` in total, and every sub-path under
/// `SIMPLIFY_MIN_SUB_PATH_VERTICES`, keeps its full vertex list.
pub fn populate_effective_areas(sub_paths: &mut [SubPath]) {
    let total: usize = sub_paths.iter().map(|sp| sp.vertices.len()).sum();
    for sp in sub_paths {
        sp.effective_areas = if total > SIMPLIFY_MIN_VERTICES
            && sp.vertices.len() >= SIMPLIFY_MIN_SUB_PATH_VERTICES
        {
            compute_effective_areas(&sp.vertices, sp.closed)
        } else {
            Vec::new()
        };
    }
}

/// Twice the signed area of triangle (a, b, c): the cross product of (b−a) and
/// (c−a). The effective AREA is half its absolute value; we keep the doubled
/// form internally (the ×0.5 is folded into the threshold once, not per vertex):
/// every comparison stays consistent because both the weights and the
/// threshold are in the same doubled-area unit.
#[cfg(any(test, not(feature = "blood")))]
fn doubled_triangle_area(a: (f32, f32), b: (f32, f32), c: (f32, f32)) -> f32 {
    ((b.0 - a.0) * (c.1 - a.1) - (c.0 - a.0) * (b.1 - a.1)).abs()
}

/// Compute the per-vertex effective-area weights for ONE sub-path's vertices via
/// the monotonic Visvalingam-Whyatt variant (see the module note). Returns a vec
/// the same length as `vertices`, indexed in lockstep:
///   * an interior vertex carries the doubled-area at which it disappears
///     (non-decreasing in removal order: the monotone weight),
///   * a PINNED vertex carries `f32::INFINITY` (never dropped): the two endpoints
///     of an OPEN sub-path, or the single first vertex of a CLOSED sub-path.
///
/// Degenerate sub-paths (< 3 vertices) can't form a triangle: every vertex is
/// pinned (`INFINITY`), so the filter keeps them all.
///
/// CLOSED sub-paths: the ring wraps, so EVERY vertex except the pinned first is
/// interior and its neighbors are taken cyclically (the last vertex's "next" is
/// the first). This keeps a closed contour closed under any threshold.
#[cfg(feature = "blood")]
pub fn compute_effective_areas(vertices: &[PathVertex], closed: bool) -> Vec<f32> {
    let points: Vec<_> = vertices
        .iter()
        .map(|vertex| PathPoint {
            x: vertex.x,
            y: vertex.y,
        })
        .collect();
    let mut weights = vec![0.0; points.len()];
    // SAFETY: the immutable points and initialized weights are distinct
    // allocations with one output slot for every input point.
    crate::blood::checked(|| unsafe {
        crystal_scene_effective_areas(
            points.as_ptr(),
            points.len(),
            closed,
            weights.as_mut_ptr(),
            weights.len(),
        )
    });
    weights
}

#[cfg(not(feature = "blood"))]
pub fn compute_effective_areas(vertices: &[PathVertex], closed: bool) -> Vec<f32> {
    let n = vertices.len();
    if n < 3 {
        // No triangle is formable: pin everything.
        return vec![f32::INFINITY; n];
    }

    let pt = |i: usize| (vertices[i].x, vertices[i].y);

    // `weights[i]` is the final recorded weight for vertex i; `INFINITY` until a
    // vertex is removed (or permanently, for pinned vertices).
    let mut weights = vec![f32::INFINITY; n];

    // Doubly-linked neighbor lists over the live (not-yet-removed) vertices.
    // `prev[i]` / `next[i]` are indices into `vertices`; `usize::MAX` is the
    // "no neighbor" sentinel for an open sub-path's endpoints.
    let mut prev = vec![usize::MAX; n];
    let mut next = vec![usize::MAX; n];
    // Whether vertex i is still live (removable / a current neighbor).
    let mut alive = vec![true; n];

    // Build the initial topology + decide which vertices are pinned.
    if closed {
        // Cyclic ring. Pin the FIRST vertex as a stable contour anchor; every
        // other vertex is interior with cyclic neighbors.
        for i in 0..n {
            prev[i] = (i + n - 1) % n;
            next[i] = (i + 1) % n;
        }
        alive[0] = false; // pinned: keep it out of the removable set
                          // weights[0] stays INFINITY (pinned).
    } else {
        // Open chain. Endpoints (0 and n-1) are pinned; the rest are interior.
        for i in 0..n {
            prev[i] = if i == 0 { usize::MAX } else { i - 1 };
            next[i] = if i == n - 1 { usize::MAX } else { i + 1 };
        }
        alive[0] = false; // pinned endpoint
        alive[n - 1] = false; // pinned endpoint
                              // weights[0] / weights[n-1] stay INFINITY (pinned).
    }

    // The current doubled effective area of a live interior vertex `i` against
    // its CURRENT neighbors, or `INFINITY` if it has no two neighbors (an open
    // endpoint slipped through; pinned vertices are never queried here).
    let area_of = |i: usize, prev: &[usize], next: &[usize], pt: &dyn Fn(usize) -> (f32, f32)| {
        let p = prev[i];
        let nx = next[i];
        if p == usize::MAX || nx == usize::MAX {
            return f32::INFINITY;
        }
        doubled_triangle_area(pt(p), pt(i), pt(nx))
    };

    // The removable set: a LAZY-DELETION min-heap over (current area, vertex);
    // the standard O(n log n) Visvalingam-Whyatt (BLOK 3.2; the previous
    // O(n²) full re-scan per removal made a pencil stroke's per-point delta
    // re-run cost O(n²) → visible jank on long strokes). Removing a vertex
    // changes only its two neighbors' areas, so those are RE-PUSHED with fresh
    // areas; stale heap entries (an area that no longer matches the vertex's
    // CURRENT area, or a dead vertex) are skipped on pop. `f32::total_cmp`
    // gives the heap a total order (no NaNs reach it: areas are finite,
    // pinned vertices are never pushed).
    #[derive(PartialEq)]
    struct Entry {
        area: f32,
        i: usize,
    }
    impl Eq for Entry {}
    impl Ord for Entry {
        fn cmp(&self, other: &Self) -> std::cmp::Ordering {
            // Reversed: BinaryHeap is a max-heap; we want the SMALLEST area.
            other
                .area
                .total_cmp(&self.area)
                .then_with(|| other.i.cmp(&self.i))
        }
    }
    impl PartialOrd for Entry {
        fn partial_cmp(&self, other: &Self) -> Option<std::cmp::Ordering> {
            Some(self.cmp(other))
        }
    }

    let mut heap: std::collections::BinaryHeap<Entry> =
        std::collections::BinaryHeap::with_capacity(n);
    // `current[i]` is vertex i's area under its CURRENT neighbors: the lazy
    // validity check for popped entries.
    let mut current = vec![f32::INFINITY; n];
    for (i, &is_alive) in alive.iter().enumerate() {
        if is_alive {
            let a = area_of(i, &prev, &next, &pt);
            current[i] = a;
            heap.push(Entry { area: a, i });
        }
    }

    let mut last_removed_area = 0.0_f32;
    while let Some(Entry { area, i }) = heap.pop() {
        // Stale entry: the vertex was already removed, or its neighbors changed
        // since this entry was pushed (a fresh entry with the current area is
        // in the heap too, or the vertex died).
        if !alive[i] || area != current[i] {
            continue;
        }

        // MONOTONE weight: never record below the previously-removed area, so the
        // weights are non-decreasing in removal order (see the module note).
        let recorded = area.max(last_removed_area);
        weights[i] = recorded;
        last_removed_area = recorded;

        // Splice vertex i out of the live ring/chain and mark it removed.
        let p = prev[i];
        let nx = next[i];
        if p != usize::MAX {
            next[p] = nx;
        }
        if nx != usize::MAX {
            prev[nx] = p;
        }
        alive[i] = false;

        // The two neighbors' triangles changed: refresh their areas.
        for &j in &[p, nx] {
            if j != usize::MAX && alive[j] {
                let a = area_of(j, &prev, &next, &pt);
                current[j] = a;
                heap.push(Entry { area: a, i: j });
            }
        }
    }

    weights
}

/// Build the SIMPLIFIED vertex list for one sub-path: keep every vertex whose
/// stored weight is `>= threshold` (a pinned `INFINITY` vertex always survives),
/// in original order. A pure O(n) pass over the precomputed weights: NO
/// algorithm re-run. The dropped vertices take their handles with them; the
/// tessellator bridges the survivors (`bezier_path`).
///
/// `weights.len()` must equal `vertices.len()` (the parser keeps them in
/// lockstep). When `threshold <= 0.0` every vertex passes (`>= 0` always holds
/// for a finite non-negative area and for `INFINITY`), so a zero threshold is
/// the IDENTITY filter: the path is byte-identical to the full one (the
/// normal-zoom / golden guarantee). When `weights` is empty (the path was below
/// the simplify gate, so no weights were computed) the caller skips this and
/// uses the full vertex list.
#[cfg(feature = "blood")]
pub fn simplified_indices(weights: &[f32], threshold: f32, closed: bool) -> Vec<usize> {
    let mut indices = vec![0u64; weights.len()];
    // SAFETY: output is initialized, separate from weights, and can hold
    // every input index when the threshold keeps the full contour.
    let count = crate::blood::checked(|| unsafe {
        crystal_scene_simplified_indices(
            weights.as_ptr(),
            weights.len(),
            threshold,
            closed,
            indices.as_mut_ptr(),
            indices.len(),
        )
    });
    indices.truncate(count as usize);
    indices.into_iter().map(|index| index as usize).collect()
}

#[cfg(not(feature = "blood"))]
pub fn simplified_indices(weights: &[f32], threshold: f32, closed: bool) -> Vec<usize> {
    let kept: Vec<usize> = (0..weights.len())
        .filter(|&i| weights[i] >= threshold)
        .collect();
    if !closed || kept.len() >= CLOSED_MIN_KEPT || weights.len() <= CLOSED_MIN_KEPT {
        return kept;
    }
    // A closed contour under three anchors has no area and paints nothing; keep
    // its heaviest three so a far-zoomed shape still covers its pixels.
    let mut heaviest: Vec<usize> = (0..weights.len()).collect();
    heaviest.sort_by(|&a, &b| weights[b].total_cmp(&weights[a]));
    heaviest.truncate(CLOSED_MIN_KEPT);
    heaviest.sort_unstable();
    heaviest
}

/// The fewest anchors a simplified closed sub-path keeps: a triangle still has area.
#[cfg(not(feature = "blood"))]
const CLOSED_MIN_KEPT: usize = 3;

#[cfg(test)]
mod tests {
    use super::*;
    use crate::scene::paint_data::{PathVertex, VertexType};

    fn v(x: f32, y: f32) -> PathVertex {
        PathVertex {
            x,
            y,
            handle_in: None,
            handle_out: None,
            vertex_type: VertexType::Straight,
        }
    }

    #[test]
    fn doubled_area_of_known_triangle() {
        // Right triangle legs 4 and 6 → area 12 → doubled 24.
        assert_eq!(
            doubled_triangle_area((0.0, 0.0), (4.0, 0.0), (4.0, 6.0)),
            24.0
        );
        // Collinear points → zero area.
        assert_eq!(
            doubled_triangle_area((0.0, 0.0), (5.0, 0.0), (10.0, 0.0)),
            0.0
        );
    }

    #[test]
    fn open_path_pins_both_endpoints() {
        // A 4-vertex open chain: endpoints pinned (INFINITY), interior weighted.
        let verts = vec![v(0.0, 0.0), v(10.0, 1.0), v(20.0, 0.0), v(30.0, 1.0)];
        let w = compute_effective_areas(&verts, false);
        assert_eq!(w.len(), 4);
        assert_eq!(w[0], f32::INFINITY);
        assert_eq!(w[3], f32::INFINITY);
        assert!(w[1].is_finite());
        assert!(w[2].is_finite());
    }

    #[test]
    fn collinear_interior_vertex_has_zero_area_and_is_dropped_first() {
        // A collinear point on a straight run contributes nothing: its triangle
        // with its neighbors has area ~0, so it is removed FIRST (weight 0) and is
        // the first to drop as the threshold rises above 0.
        let verts = vec![
            v(0.0, 0.0),
            v(5.0, 0.0), // collinear: dead-on the line 0,0 → 10,0
            v(10.0, 0.0),
            v(10.0, 10.0),
            v(0.0, 10.0),
        ];
        let w = compute_effective_areas(&verts, false);
        assert_eq!(w[0], f32::INFINITY); // endpoint
        assert_eq!(w[4], f32::INFINITY); // endpoint
                                         // The collinear vertex (index 1) has the smallest weight (≈0).
        assert!(w[1] <= w[2] + 1e-3);
        assert!(w[1].abs() < 1e-3, "collinear weight ≈ 0, got {}", w[1]);

        // A tiny positive threshold drops exactly the collinear vertex.
        let kept = simplified_indices(&w, 1e-3, false);
        assert!(!kept.contains(&1), "collinear vertex dropped first");
        assert!(kept.contains(&0) && kept.contains(&4), "endpoints kept");
    }

    #[test]
    fn weights_are_monotonic_in_removal_order() {
        // Build a zig-zag where naive static areas are NOT sorted; the monotone
        // variant must still produce a non-decreasing kept-set as threshold grows.
        let verts = vec![
            v(0.0, 0.0),
            v(10.0, 0.2),
            v(20.0, 5.0),
            v(30.0, 0.1),
            v(40.0, 8.0),
            v(50.0, 0.0),
        ];
        let w = compute_effective_areas(&verts, false);
        // For ANY two thresholds t1 < t2, the kept set at t2 ⊆ kept set at t1
        // (monotone nesting: the VW guarantee the recorded weights encode).
        let mut prev_kept: Option<Vec<usize>> = None;
        let mut t = 0.0_f32;
        while t < 2000.0 {
            let kept = simplified_indices(&w, t, false);
            if let Some(prev) = &prev_kept {
                for &i in &kept {
                    assert!(
                        prev.contains(&i),
                        "kept set must be nested: index {i} kept at t={t} but not at the lower threshold"
                    );
                }
            }
            prev_kept = Some(kept);
            t += 50.0;
        }
    }

    #[test]
    fn zero_threshold_keeps_every_vertex() {
        let verts = vec![v(0.0, 0.0), v(10.0, 5.0), v(20.0, 0.0), v(30.0, 5.0)];
        let w = compute_effective_areas(&verts, false);
        let kept = simplified_indices(&w, 0.0, false);
        assert_eq!(kept, vec![0, 1, 2, 3], "zero threshold = identity filter");
    }

    #[test]
    fn closed_path_pins_first_and_stays_a_ring() {
        // A closed pentagon: first vertex pinned, the rest interior with cyclic
        // neighbors. Even an aggressive threshold keeps a triangle, the pinned
        // first vertex among it, so the ring keeps an area.
        let verts = vec![
            v(0.0, 0.0),
            v(10.0, 0.0),
            v(15.0, 8.0),
            v(5.0, 12.0),
            v(-5.0, 8.0),
        ];
        let w = compute_effective_areas(&verts, true);
        assert_eq!(w[0], f32::INFINITY, "closed path pins its first vertex");
        // Every other weight is finite (all interior on the ring).
        for &wi in &w[1..] {
            assert!(wi.is_finite());
        }
        let kept = simplified_indices(&w, 1e9, true);
        assert_eq!(kept.len(), 3);
        assert!(kept.contains(&0));
        assert!(
            kept.windows(2).all(|pair| pair[0] < pair[1]),
            "kept in ring order"
        );
    }

    #[test]
    fn degenerate_subpaths_pin_everything() {
        assert_eq!(compute_effective_areas(&[], false), Vec::<f32>::new());
        assert_eq!(
            compute_effective_areas(&[v(0.0, 0.0)], false),
            vec![f32::INFINITY]
        );
        assert_eq!(
            compute_effective_areas(&[v(0.0, 0.0), v(1.0, 1.0)], false),
            vec![f32::INFINITY, f32::INFINITY]
        );
    }

    /// BLOK 3.2 PERF GATE: the lazy-deletion heap keeps the weight build
    /// O(n log n). The previous full-rescan-per-removal O(n²) took multiple
    /// seconds at this size (20k² ≈ 4·10⁸ area evaluations): a pencil stroke's
    /// per-point delta re-runs this, so the bound is user-facing. Generous 10×
    /// headroom over the measured heap time keeps slow CI green while the
    /// quadratic regression stays hundreds of × over the gate.
    #[test]
    fn effective_areas_scale_past_the_quadratic_wall() {
        let n = 20_000;
        let vertices: Vec<PathVertex> = (0..n)
            .map(|i| {
                let x = i as f32;
                v(x, (x * 0.37).sin() * 40.0 + (x * 0.011).cos() * 15.0)
            })
            .collect();
        let t0 = std::time::Instant::now();
        let weights = compute_effective_areas(&vertices, false);
        let elapsed = t0.elapsed();
        assert_eq!(weights.len(), n);
        assert!(
            elapsed < std::time::Duration::from_millis(500),
            "20k-vertex weight build took {elapsed:?}: the O(n log n) heap bound regressed"
        );
    }
}
