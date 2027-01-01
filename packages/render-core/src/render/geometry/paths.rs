// Polyline + bezier silhouettes: open line/arrow polylines and the `PathData`
// bezier contour builder (sub-paths of cubic/line segments, even-odd holes,
// geometry-LOD Visvalingam-Whyatt simplification).
//
// BEZIER PATHS: vertex handles are RELATIVE offsets from their anchor (engine
// `PathVertex` model, mirrored from `PathShape.ts`): segment i→i+1 is a cubic
// with cp1 = from + handle_out, cp2 = to + handle_in; both handles absent →
// straight line. A closed sub-path's closing segment runs last→first with the
// same rule, then `close()`.

use skia_safe::{Path, PathBuilder, PathFillType};

use crate::scene::paint_data::{FillRule, PathData, PathVertex, PointsData, SubPath};
use crate::scene::path_simplify::simplified_indices;

/// Open polyline silhouette from line/arrow points (LOCAL coordinates).
#[cfg(not(feature = "blood"))]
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
/// (relative handles; see module note), `close()` per closed sub-path, and
/// the fill rule mapped onto Skia's `PathFillType`.
///
/// GEOMETRY LOD (8c.3): `area_threshold` is the zoom-band doubled-area cutoff;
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

/// One sub-path: moveTo the first vertex, segment to each next vertex, and,
/// when closed, a REAL closing segment last→first (it can carry handles,
/// mirroring `PathShape.ts` `drawSubPathInto`) followed by `close()`.
///
/// GEOMETRY LOD (8c.3): when `area_threshold > 0` AND the sub-path carries
/// precomputed VW weights, the vertices are first FILTERED to those whose weight
/// is `>= area_threshold` (`simplified_indices`: a pure O(n) pass; endpoints /
/// the closed-ring anchor are pinned `INFINITY` and always survive). The dropped
/// vertices take their handles with them, so the surviving anchors bridge
/// directly, exactly what a coarser polyline would do. A closed sub-path stays
/// closed (its closing segment runs survivor-last → survivor-first). With
/// `area_threshold == 0` or empty weights the full vertex list is used (identity).
fn add_sub_path(pb: &mut PathBuilder, sub_path: &SubPath, area_threshold: f32) {
    // Decide the vertices to draw: the full list, or the LOD-filtered subset.
    // The filter only engages when there's a positive threshold AND a weight per
    // vertex (the parser computed them: high-vertex path). Otherwise identity.
    let use_filter = area_threshold > 0.0
        && sub_path.effective_areas.len() == sub_path.vertices.len()
        && !sub_path.effective_areas.is_empty();

    if !use_filter {
        add_vertices(pb, &sub_path.vertices, sub_path.closed);
        return;
    }

    let kept = simplified_indices(&sub_path.effective_areas, area_threshold, sub_path.closed);
    // A degenerate filter result (< 1 vertex) can't draw: fall back to full.
    if kept.is_empty() {
        add_vertices(pb, &sub_path.vertices, sub_path.closed);
        return;
    }
    let verts = bridge_dropped_runs(sub_path, &kept);
    add_vertices(pb, &verts, sub_path.closed);
}

/// The kept vertices, with the handles that face a dropped run resized to a third
/// of the new chord. The original handles were sized for the short segment to the
/// dropped neighbour; kept as they are, the bridging curve flattens into the chord
/// and a rounded shape shrinks. Their direction (the tangent) is kept, so the
/// bridge leaves and meets each kept anchor as the original curve did.
#[cfg(not(feature = "blood"))]
fn bridge_dropped_runs(sub_path: &SubPath, kept: &[usize]) -> Vec<PathVertex> {
    let mut verts: Vec<PathVertex> = kept.iter().map(|&i| sub_path.vertices[i]).collect();
    let (count, total) = (kept.len(), sub_path.vertices.len());
    for k in 0..count {
        let next = if k + 1 < count {
            k + 1
        } else if sub_path.closed {
            0
        } else {
            break;
        };
        let gap = (kept[next] + total - kept[k]) % total;
        if gap == 1 || (count == 1 && !sub_path.closed) {
            continue;
        }
        let chord = (verts[next].x - verts[k].x, verts[next].y - verts[k].y);
        let reach = chord.0.hypot(chord.1) / 3.0;
        verts[k].handle_out = verts[k].handle_out.and_then(|h| toward(h, chord, reach));
        verts[next].handle_in = verts[next]
            .handle_in
            .and_then(|h| toward(h, (-chord.0, -chord.1), reach));
    }
    verts
}

/// The handle at `length` along its own tangent, or none (a straight segment)
/// when that tangent turns away from the chord it now has to span: a dropped
/// run that turned sharply would otherwise bulge past the original contour.
#[cfg(not(feature = "blood"))]
fn toward(handle: (f32, f32), chord: (f32, f32), length: f32) -> Option<(f32, f32)> {
    if handle.0 * chord.0 + handle.1 * chord.1 <= 0.0 {
        return None;
    }
    Some(with_length(handle, length))
}

#[cfg(not(feature = "blood"))]
fn with_length((x, y): (f32, f32), length: f32) -> (f32, f32) {
    let current = x.hypot(y);
    if current <= f32::EPSILON {
        return (x, y);
    }
    (x / current * length, y / current * length)
}

/// Emit `vertices` as one contour: moveTo the first, segment to each next, and
/// (closed) a real closing segment last→first + `close()`. Shared by the full
/// and LOD-filtered draw paths so the segment rule can't drift between them.
#[cfg(not(feature = "blood"))]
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
#[cfg(not(feature = "blood"))]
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

#[cfg(feature = "blood")]
mod blood_path {
    use super::super::corner_kernel::BloodVertex;
    use super::*;

    unsafe extern "C" {
        fn crystal_paint_polyline(coords: *const f32, coords_len: usize, context: u64);
        fn crystal_paint_bezier(
            vertices: *const BloodVertex,
            vertices_len: usize,
            closed: bool,
            context: u64,
        );
        fn crystal_paint_bridge_contour(
            kept: *const u64,
            kept_len: usize,
            original_count: u64,
            closed: bool,
            vertices: *mut BloodVertex,
            vertices_len: usize,
        );
    }

    #[unsafe(no_mangle)]
    unsafe extern "C" fn crystal_paint_skia_move_to(context: u64, x: f32, y: f32) {
        // SAFETY: the calling Rust frame lends this builder exclusively to Blood's callbacks.
        unsafe { &mut *(context as *mut PathBuilder) }.move_to((x, y));
    }

    #[unsafe(no_mangle)]
    unsafe extern "C" fn crystal_paint_skia_line_to(context: u64, x: f32, y: f32) {
        // SAFETY: the calling Rust frame lends this builder exclusively to Blood's callbacks.
        unsafe { &mut *(context as *mut PathBuilder) }.line_to((x, y));
    }

    #[unsafe(no_mangle)]
    unsafe extern "C" fn crystal_paint_skia_cubic_to(
        context: u64,
        x1: f32,
        y1: f32,
        x2: f32,
        y2: f32,
        x: f32,
        y: f32,
    ) {
        // SAFETY: the calling Rust frame lends this builder exclusively to Blood's callbacks.
        unsafe { &mut *(context as *mut PathBuilder) }.cubic_to((x1, y1), (x2, y2), (x, y));
    }

    #[unsafe(no_mangle)]
    unsafe extern "C" fn crystal_paint_skia_close(context: u64) {
        // SAFETY: the calling Rust frame lends this builder exclusively to Blood's callbacks.
        unsafe { &mut *(context as *mut PathBuilder) }.close();
    }

    pub fn polyline_path(points: &PointsData) -> Path {
        let mut builder = PathBuilder::new();
        let coords: Vec<_> = points.points.iter().flat_map(|&(x, y)| [x, y]).collect();
        let context = (&mut builder as *mut PathBuilder) as u64;
        // SAFETY: coords is live and initialized, and the callback context is exclusive.
        crate::blood::checked(|| unsafe {
            crystal_paint_polyline(coords.as_ptr(), coords.len(), context)
        });
        builder.detach()
    }

    pub(super) fn add_vertices(pb: &mut PathBuilder, vertices: &[PathVertex], closed: bool) {
        let vertices: Vec<_> = vertices.iter().map(BloodVertex::from).collect();
        let context = (pb as *mut PathBuilder) as u64;
        // SAFETY: vertices is live and initialized, and the callback context is exclusive.
        crate::blood::checked(|| unsafe {
            crystal_paint_bezier(vertices.as_ptr(), vertices.len(), closed, context)
        });
    }

    pub(super) fn bridge_dropped_runs(sub_path: &SubPath, kept: &[usize]) -> Vec<PathVertex> {
        let mut vertices: Vec<_> = kept.iter().map(|&i| sub_path.vertices[i]).collect();
        let kept: Vec<_> = kept.iter().map(|&i| i as u64).collect();
        let mut bridged: Vec<_> = vertices.iter().map(BloodVertex::from).collect();
        // SAFETY: the input indices and output vertices are live, initialized and disjoint.
        crate::blood::checked(|| unsafe {
            crystal_paint_bridge_contour(
                kept.as_ptr(),
                kept.len(),
                sub_path.vertices.len() as u64,
                sub_path.closed,
                bridged.as_mut_ptr(),
                bridged.len(),
            )
        });
        for (original, result) in vertices.iter_mut().zip(bridged) {
            let result = PathVertex::from(result);
            original.handle_in = result.handle_in;
            original.handle_out = result.handle_out;
        }
        vertices
    }
}

#[cfg(feature = "blood")]
pub use blood_path::polyline_path;
#[cfg(feature = "blood")]
use blood_path::{add_vertices, bridge_dropped_runs};

#[cfg(test)]
mod bridge_tests {
    use super::*;
    use crate::scene::paint_data::VertexType;

    fn curved(x: f32, y: f32, handle_in: (f32, f32), handle_out: (f32, f32)) -> PathVertex {
        PathVertex {
            x,
            y,
            handle_in: Some(handle_in),
            handle_out: Some(handle_out),
            vertex_type: VertexType::Mirrored,
        }
    }

    #[test]
    fn a_bridged_handle_spans_a_third_of_the_new_chord() {
        let sp = SubPath::new(
            false,
            vec![
                curved(0.0, 0.0, (-1.0, 0.0), (1.0, 0.0)),
                curved(5.0, 1.0, (-1.0, 0.0), (1.0, 0.0)),
                curved(9.0, 0.0, (-1.0, 0.0), (1.0, 0.0)),
            ],
        );
        let verts = bridge_dropped_runs(&sp, &[0, 2]);
        assert_eq!(verts[0].handle_out, Some((3.0, 0.0)));
        assert_eq!(verts[1].handle_in, Some((-3.0, 0.0)));
    }

    #[test]
    fn a_handle_turned_away_from_the_new_chord_straightens_the_segment() {
        let sp = SubPath::new(
            false,
            vec![
                curved(0.0, 0.0, (1.0, 0.0), (-1.0, 0.0)),
                curved(5.0, 4.0, (-1.0, 0.0), (1.0, 0.0)),
                curved(9.0, 0.0, (1.0, 0.0), (-1.0, 0.0)),
            ],
        );
        let verts = bridge_dropped_runs(&sp, &[0, 2]);
        assert_eq!(verts[0].handle_out, None);
        assert_eq!(verts[1].handle_in, None);
    }
}
