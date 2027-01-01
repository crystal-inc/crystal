//! The exact local bounds of an authored path's contour, computed once when the
//! path is decoded (`PathData::new`), never per frame.
//!
//! An authored path's vertices are not bound to its node's box: an imported
//! icon, a path edited past its frame, or a boolean result can all reach
//! outside `[0, 0, w, h]`. The renderer covers what a node PAINTS, so the tile
//! index, the per-tile cull, the retained body picture and export framing read
//! these bounds (through `render::geometry::contour_paint_extent`) rather than
//! assuming the box.
//!
//! The bounds are TIGHT: each cubic contributes its anchors and its interior
//! extrema, not its control points, so a path whose curve fits its box keeps
//! exactly its box even when a handle reaches past it. The segment rule mirrors
//! `render::geometry::paths::add_segment` (relative handles; both facing
//! handles absent → a straight line; one absent → that control point sits on
//! its anchor). Geometry LOD can bridge dropped vertices with re-sized handles
//! at far zoom-out; that curve can deviate from the full contour by a sub-pixel
//! amount, which the 1px outset of the retained picture and tile bleed absorb.

use super::paint_data::{PathVertex, SubPath};

#[cfg(feature = "blood")]
#[repr(C)]
struct ContourVertex {
    x: f32,
    y: f32,
    in_x: f32,
    in_y: f32,
    out_x: f32,
    out_y: f32,
    has_in: bool,
    has_out: bool,
}

#[cfg(feature = "blood")]
impl From<&PathVertex> for ContourVertex {
    fn from(vertex: &PathVertex) -> Self {
        let (in_x, in_y) = vertex.handle_in.unwrap_or_default();
        let (out_x, out_y) = vertex.handle_out.unwrap_or_default();
        Self {
            x: vertex.x,
            y: vertex.y,
            in_x,
            in_y,
            out_x,
            out_y,
            has_in: vertex.handle_in.is_some(),
            has_out: vertex.handle_out.is_some(),
        }
    }
}

#[cfg(feature = "blood")]
#[repr(C)]
struct ContourPart {
    vertices: u64,
    closed: bool,
}

#[cfg(feature = "blood")]
unsafe extern "C" {
    fn crystal_scene_contour_bounds(
        parts: *const ContourPart,
        part_count: usize,
        vertices: *const ContourVertex,
        vertex_count: usize,
        out: *mut f32,
        out_len: usize,
    ) -> bool;
}

#[cfg(feature = "blood")]
pub(crate) fn contour_bounds(sub_paths: &[SubPath]) -> Option<[f32; 4]> {
    let parts: Vec<_> = sub_paths
        .iter()
        .map(|path| ContourPart {
            vertices: path.vertices.len() as u64,
            closed: path.closed,
        })
        .collect();
    let vertices: Vec<_> = sub_paths
        .iter()
        .flat_map(|path| path.vertices.iter().map(ContourVertex::from))
        .collect();
    let mut bounds = [0.0; 4];
    // SAFETY: the part counts describe the flattened vertex slice exactly,
    // and the separately owned output contains four initialized floats.
    let present = crate::blood::checked(|| unsafe {
        crystal_scene_contour_bounds(
            parts.as_ptr(),
            parts.len(),
            vertices.as_ptr(),
            vertices.len(),
            bounds.as_mut_ptr(),
            bounds.len(),
        )
    });
    present.then_some(bounds)
}

/// `[left, top, right, bottom]` of every sub-path's drawn contour, or `None`
/// when there is no vertex or a coordinate is not finite (a contour Skia
/// would not draw either).
#[cfg(not(feature = "blood"))]
pub(crate) fn contour_bounds(sub_paths: &[SubPath]) -> Option<[f32; 4]> {
    let mut acc = Accumulator::default();
    for sub_path in sub_paths {
        let vertices = &sub_path.vertices;
        let Some(first) = vertices.first() else {
            continue;
        };
        acc.point(first.x.into(), first.y.into());
        for pair in vertices.windows(2) {
            acc.segment(&pair[0], &pair[1]);
        }
        if sub_path.closed && vertices.len() > 1 {
            acc.segment(vertices.last().expect("non-empty"), first);
        }
    }
    acc.finish()
}

#[cfg(not(feature = "blood"))]
#[derive(Default)]
struct Accumulator {
    rect: Option<[f64; 4]>,
    non_finite: bool,
}

#[cfg(not(feature = "blood"))]
impl Accumulator {
    fn point(&mut self, x: f64, y: f64) {
        if !x.is_finite() || !y.is_finite() {
            self.non_finite = true;
            return;
        }
        self.rect = Some(match self.rect {
            None => [x, y, x, y],
            Some([l, t, r, b]) => [l.min(x), t.min(y), r.max(x), b.max(y)],
        });
    }

    fn segment(&mut self, from: &PathVertex, to: &PathVertex) {
        let (x3, y3) = (f64::from(to.x), f64::from(to.y));
        self.point(x3, y3);
        if from.handle_out.is_none() && to.handle_in.is_none() {
            return;
        }
        let (x0, y0) = (f64::from(from.x), f64::from(from.y));
        let (ox, oy) = from.handle_out.unwrap_or((0.0, 0.0));
        let (ix, iy) = to.handle_in.unwrap_or((0.0, 0.0));
        let (x1, y1) = (x0 + f64::from(ox), y0 + f64::from(oy));
        let (x2, y2) = (x3 + f64::from(ix), y3 + f64::from(iy));
        let xs = [x0, x1, x2, x3];
        let ys = [y0, y1, y2, y3];
        for t in cubic_extrema(xs)
            .into_iter()
            .chain(cubic_extrema(ys))
            .flatten()
        {
            self.point(cubic_at(xs, t), cubic_at(ys, t));
        }
    }

    fn finish(self) -> Option<[f32; 4]> {
        if self.non_finite {
            return None;
        }
        self.rect.map(|[l, t, r, b]| {
            // Round outward so the f32 rect still contains the f64 contour.
            [
                next_down(l as f32, l),
                next_down(t as f32, t),
                next_up(r as f32, r),
                next_up(b as f32, b),
            ]
        })
    }
}

#[cfg(not(feature = "blood"))]
fn next_down(v: f32, exact: f64) -> f32 {
    if f64::from(v) <= exact {
        v
    } else {
        f32::from_bits(if v > 0.0 {
            v.to_bits() - 1
        } else {
            v.to_bits() + 1
        })
    }
}

#[cfg(not(feature = "blood"))]
fn next_up(v: f32, exact: f64) -> f32 {
    if f64::from(v) >= exact {
        v
    } else {
        -next_down(-v, -exact)
    }
}

#[cfg(not(feature = "blood"))]
fn cubic_at([p0, p1, p2, p3]: [f64; 4], t: f64) -> f64 {
    let u = 1.0 - t;
    u * u * u * p0 + 3.0 * u * u * t * p1 + 3.0 * u * t * t * p2 + t * t * t * p3
}

/// Parameters in `(0, 1)` where the cubic's derivative on one axis is zero.
#[cfg(not(feature = "blood"))]
fn cubic_extrema([p0, p1, p2, p3]: [f64; 4]) -> [Option<f64>; 2] {
    // B'(t)/3 = a t² + b t + c
    let a = -p0 + 3.0 * p1 - 3.0 * p2 + p3;
    let b = 2.0 * (p0 - 2.0 * p1 + p2);
    let c = p1 - p0;
    let inside = |t: f64| (t > 0.0 && t < 1.0).then_some(t);
    if a.abs() < 1e-12 {
        if b.abs() < 1e-12 {
            return [None, None];
        }
        return [inside(-c / b), None];
    }
    let disc = b * b - 4.0 * a * c;
    if disc < 0.0 {
        return [None, None];
    }
    let root = disc.sqrt();
    [
        inside((-b + root) / (2.0 * a)),
        inside((-b - root) / (2.0 * a)),
    ]
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::scene::paint_data::VertexType;

    fn v(
        x: f32,
        y: f32,
        handle_in: Option<(f32, f32)>,
        handle_out: Option<(f32, f32)>,
    ) -> PathVertex {
        PathVertex {
            x,
            y,
            handle_in,
            handle_out,
            vertex_type: VertexType::Mirrored,
        }
    }

    #[test]
    fn straight_contours_are_bounded_by_their_anchors() {
        let sp = SubPath::new(
            true,
            vec![
                v(-5.0, 2.0, None, None),
                v(30.0, -7.5, None, None),
                v(4.0, 40.0, None, None),
            ],
        );
        assert_eq!(contour_bounds(&[sp]), Some([-5.0, -7.5, 30.0, 40.0]));
    }

    #[test]
    fn a_curve_is_bounded_by_its_extrema_not_its_handles() {
        // A cubic arch from (0,10) to (20,10) with handles straight up by 10:
        // the control polygon reaches y = 0, the curve only y = 2.5.
        let sp = SubPath::new(
            false,
            vec![
                v(0.0, 10.0, None, Some((0.0, -10.0))),
                v(20.0, 10.0, Some((0.0, -10.0)), None),
            ],
        );
        let [l, t, r, b] = contour_bounds(&[sp]).unwrap();
        assert_eq!((l, r, b), (0.0, 20.0, 10.0));
        assert!((t - 2.5).abs() < 1e-5, "{t}");
    }

    #[test]
    fn the_closing_segment_counts() {
        let sp = SubPath::new(
            true,
            vec![
                v(0.0, 0.0, Some((-8.0, 0.0)), None),
                v(10.0, 0.0, None, Some((0.0, 0.0))),
            ],
        );
        let [l, ..] = contour_bounds(&[sp]).unwrap();
        assert!(l < -1.0, "the closing cubic bulges left: {l}");
    }

    #[test]
    fn no_vertices_or_a_non_finite_one_has_no_bounds() {
        assert_eq!(contour_bounds(&[]), None);
        assert_eq!(contour_bounds(&[SubPath::new(true, vec![])]), None);
        let sp = SubPath::new(
            false,
            vec![v(0.0, 0.0, None, None), v(f32::NAN, 1.0, None, None)],
        );
        assert_eq!(contour_bounds(&[sp]), None);
    }
}
