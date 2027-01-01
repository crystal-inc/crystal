//! The ONE corner construction in the renderer: the Rust twin of
//! `@repo/engine`'s `src/geometry/cornerKernel.ts`.
//!
//! TypeScript is the oracle. This is a TRANSCRIPTION of that file, not a
//! reinterpretation of it: the same quantities in the same order, so a reader
//! can hold the two side by side. `tests/box_geometry_parity.rs` and
//! `tests/radial_geometry_parity.rs` hold them to it from committed corpora the
//! model writes.
//!
//! ## The construction
//!
//! A corner is two edges meeting at a vertex with interior angle `alpha`,
//! turning by `theta = PI - alpha`. Rounding it lays a circle of radius `r`
//! tangent to both edges; tangency puts each contact point a SETBACK of
//! `r / tan(alpha/2)` back along its edge, and the arc between them sweeps
//! exactly the turn.
//!
//! Smoothing spends part of that sweep on a pair of zero-curvature transitions
//! instead: the "Desperately seeking squircles" corner, whose curvature rises
//! from nothing at the straight edge rather than jumping to `1/r` the instant
//! the arc begins. `smoothing` is the fraction of the turn given away, split
//! evenly into a tilt at each end, and the corner reaches `1 + smoothing`
//! setbacks along each edge to make room.
//!
//! Everything is stated in terms of `alpha`, so a hexagon's 120° corner, a
//! star's spike and a rectangle's right angle are the same corner drawn at
//! their own angles. The right-angle-only form this replaced lived in a
//! `squircle` module of its own and could serve only the rectangle.
//!
//! ## The budget
//!
//! A corner may consume at most its own share of each edge it sits on: the two
//! corners of an edge split it in proportion to what they ASK for, so a corner
//! that wants more than its share is reduced to it and the two meet at most
//! exactly. [`contour_corner_radii`] publishes the result of that allocation,
//! because a rectangle painted as a Skia `RRect` carries per-corner radii
//! rather than a contour and has to arrive at the same ones.

#[cfg(not(feature = "blood"))]
use std::f64::consts::PI;

use crate::scene::paint_data::{PathVertex, VertexType};

/// Lengths and angles below this are indistinguishable from zero.
#[cfg(not(feature = "blood"))]
const EPSILON: f64 = 1e-9;

/// The corner's local frame: unit directions back along each edge, the interior
/// angle they meet at, and the two derived quantities the construction needs.
/// `None` for a degenerate corner (a zero-length edge, collinear neighbours or
/// a collapsed spike) none of which has a corner to round.
#[cfg(not(feature = "blood"))]
struct CornerFrame {
    e_in: (f64, f64),
    e_out: (f64, f64),
    alpha: f64,
    tan_half_alpha: f64,
    sin_alpha: f64,
}

/// A length the construction can work with: finite, and long enough to be told
/// apart from zero. Anything else, including a NaN that fails every
/// comparison, leaves the corner sharp.
#[cfg(not(feature = "blood"))]
fn is_usable_length(value: f64) -> bool {
    value.is_finite() && value > EPSILON
}

#[cfg(not(feature = "blood"))]
fn corner_frame(
    previous: (f64, f64),
    current: (f64, f64),
    next: (f64, f64),
) -> Option<CornerFrame> {
    let incoming = (previous.0 - current.0, previous.1 - current.1);
    let outgoing = (next.0 - current.0, next.1 - current.1);
    let incoming_length = incoming.0.hypot(incoming.1);
    let outgoing_length = outgoing.0.hypot(outgoing.1);
    if !is_usable_length(incoming_length) || !is_usable_length(outgoing_length) {
        return None;
    }

    let e_in = (incoming.0 / incoming_length, incoming.1 / incoming_length);
    let e_out = (outgoing.0 / outgoing_length, outgoing.1 / outgoing_length);
    let cosine = (e_in.0 * e_out.0 + e_in.1 * e_out.1).clamp(-1.0, 1.0);
    let alpha = cosine.acos();
    if alpha < EPSILON || PI - alpha < EPSILON {
        return None;
    }

    // For a unit pair `|cross|` IS `sin(alpha)`, and the half-angle identity
    // reaches `tan(alpha/2)` without going through `acos` first.
    let sin_alpha = (e_in.0 * e_out.1 - e_in.1 * e_out.0).abs();
    Some(CornerFrame {
        e_in,
        e_out,
        alpha,
        tan_half_alpha: sin_alpha / (1.0 + cosine),
        sin_alpha,
    })
}

#[cfg(not(feature = "blood"))]
fn as_radius(value: f64) -> f64 {
    if value.is_finite() {
        value.max(0.0)
    } else {
        0.0
    }
}

#[cfg(not(feature = "blood"))]
fn as_unit_interval(value: f64) -> f64 {
    if value.is_finite() {
        value.clamp(0.0, 1.0)
    } else {
        0.0
    }
}

/// How far back along each edge a corner of `radius` wants to start before any
/// budget applies: the tangent setback `radius / tan(alpha/2)`.
#[cfg(not(feature = "blood"))]
fn corner_setback_demand(
    previous: (f64, f64),
    current: (f64, f64),
    next: (f64, f64),
    radius: f64,
) -> f64 {
    match corner_frame(previous, current, next) {
        Some(frame) => as_radius(radius) / frame.tan_half_alpha,
        None => 0.0,
    }
}

/// The vertices replacing one corner, or `None` when it must stay sharp.
///
/// No smoothing gives the two tangent points of the arc; partial smoothing
/// gives a zero-curvature onset, the arc's two ends and the outset; full
/// smoothing gives three, the arc having closed to a single apex.
#[cfg(not(feature = "blood"))]
fn rounded_corner_vertices(
    previous: (f64, f64),
    current: (f64, f64),
    next: (f64, f64),
    radius: f64,
    smoothing: f64,
    budget: f64,
) -> Option<Vec<PathVertex>> {
    let frame = corner_frame(previous, current, next)?;
    let CornerFrame {
        e_in,
        e_out,
        alpha,
        tan_half_alpha,
        sin_alpha,
    } = frame;

    let budget = as_radius(budget);
    let setback = (as_radius(radius) / tan_half_alpha).min(budget);
    if !is_usable_length(setback) {
        return None;
    }

    let effective_radius = setback * tan_half_alpha;
    let turn = PI - alpha;

    let smoothing = as_unit_interval(smoothing).min(budget / setback - 1.0);
    let tilt = if smoothing > 0.0 {
        turn * smoothing / 2.0
    } else {
        0.0
    };
    let reach = setback * (1.0 + smoothing.max(0.0));

    let arc_measure = turn - 2.0 * tilt;
    let kappa = (4.0 / 3.0) * (arc_measure / 4.0).tan() * effective_radius;

    let along_arc_end = effective_radius * (1.0 + (alpha + tilt).cos()) / sin_alpha;
    let across_arc_end = effective_radius * (1.0 - tilt.cos()) / sin_alpha;
    let tangent_along = -(alpha + tilt).sin() / sin_alpha;
    let tangent_across = tilt.sin() / sin_alpha;

    let combine = |along: f64, across: f64| {
        (
            e_in.0 * along + e_out.0 * across,
            e_in.1 * along + e_out.1 * across,
        )
    };
    let at = |along: f64, across: f64| {
        let offset = combine(along, across);
        (current.0 + offset.0, current.1 + offset.1)
    };

    if tilt <= EPSILON {
        let entering = at(setback, 0.0);
        let leaving = at(0.0, setback);
        return Some(vec![
            vertex(entering, None, Some((-e_in.0 * kappa, -e_in.1 * kappa))),
            vertex(leaving, Some((-e_out.0 * kappa, -e_out.1 * kappa)), None),
        ]);
    }

    // The bridge's ACROSS component is `across_arc_end` again, not a second
    // quantity: `tan(tilt/2)*sin(tilt)` and `1 - cos(tilt)` are the same number.
    let bridge_along = effective_radius * (tilt / 2.0).tan() * -tangent_along;
    // A floating-point floor: the transition length is positive for every
    // corner this construction accepts.
    let transition = ((reach - along_arc_end - bridge_along) * 2.0 / 3.0).max(0.0);

    let onset = at(reach, 0.0);
    let outset = at(0.0, reach);
    let arc_start = at(along_arc_end, across_arc_end);
    let arc_end = at(across_arc_end, along_arc_end);

    let onset_handle = (-e_in.0 * transition, -e_in.1 * transition);
    let outset_handle = (-e_out.0 * transition, -e_out.1 * transition);
    let arc_start_in = combine(bridge_along, -across_arc_end);
    let arc_end_out = combine(-across_arc_end, bridge_along);
    let arc_start_out = combine(tangent_along * kappa, tangent_across * kappa);
    let arc_end_in = combine(tangent_across * kappa, tangent_along * kappa);

    if arc_measure <= EPSILON {
        return Some(vec![
            vertex(onset, None, Some(onset_handle)),
            vertex(arc_start, Some(arc_start_in), Some(arc_end_out)),
            vertex(outset, Some(outset_handle), None),
        ]);
    }

    Some(vec![
        vertex(onset, None, Some(onset_handle)),
        vertex(arc_start, Some(arc_start_in), Some(arc_start_out)),
        vertex(arc_end, Some(arc_end_in), Some(arc_end_out)),
        vertex(outset, Some(outset_handle), None),
    ])
}

/// How each corner of a closed ring is allowed to spend the edges it sits on:
/// what it ASKS for along each edge, and the most it MAY have there.
///
/// Edge `i` runs from corner `i` to corner `i + 1`; the two split it in
/// proportion to what they ask for, and share it evenly when neither asks. A
/// corner's own budget is the smaller of its two shares, so it can never
/// outgrow either edge it sits on. A ring too short to have corners asks for
/// and budgets nothing.
#[cfg(not(feature = "blood"))]
fn allocate_contour_edges(points: &[(f64, f64)], radii: &[f64]) -> (Vec<f64>, Vec<f64>) {
    let count = points.len();
    if count < 3 {
        return (vec![0.0; count], vec![0.0; count]);
    }

    let mut demands = Vec::with_capacity(count);
    let mut edge_lengths = Vec::with_capacity(count);
    for index in 0..count {
        let previous = points[(index + count - 1) % count];
        let current = points[index];
        let next = points[(index + 1) % count];
        demands.push(corner_setback_demand(
            previous,
            current,
            next,
            radii.get(index).copied().unwrap_or(0.0),
        ));
        edge_lengths.push((next.0 - current.0).hypot(next.1 - current.1));
    }

    let mut shares = Vec::with_capacity(count);
    for index in 0..count {
        let here = demands[index];
        let there = demands[(index + 1) % count];
        let total = here + there;
        shares.push(if total > 0.0 {
            (here / total) * edge_lengths[index]
        } else {
            edge_lengths[index] / 2.0
        });
    }

    let budgets = (0..count)
        .map(|index| {
            // The corner's own share of the edge BEFORE it is whatever that
            // edge did not give to the corner at its far end.
            let previous_edge = (index + count - 1) % count;
            (edge_lengths[previous_edge] - shares[previous_edge]).min(shares[index])
        })
        .collect();
    (demands, budgets)
}

/// The radius each corner of a closed ring ACTUALLY gets: what it asked for, or
/// as much of it as its share of the two adjacent edges affords, whichever is
/// smaller. Corners that cannot be rounded at all come back as `0`.
///
/// Published for the consumer that needs the radius rather than the contour:
/// `boxes::budgeted_corner_radii`, because a box without corner smoothing is
/// painted as a Skia `RRect`, which carries per-corner radii. Working it out
/// from the budget would mean restating the rule this kernel exists to state
/// once, which is how the renderer came to disagree with the model.
///
/// A corner's setback and its radius differ by `tan(alpha/2)`, which is why
/// this is derived as the FRACTION of its demand the corner can afford rather
/// than by re-deriving the corner's frame: the fraction is the same in either
/// unit.
#[cfg(not(feature = "blood"))]
pub(super) fn contour_corner_radii(points: &[(f64, f64)], radii: &[f64]) -> Vec<f64> {
    let (demands, budgets) = allocate_contour_edges(points, radii);
    demands
        .iter()
        .enumerate()
        .map(|(index, &demand)| {
            if !is_usable_length(demand) {
                return 0.0;
            }
            let setback = demand.min(as_radius(budgets[index]));
            if !is_usable_length(setback) {
                return 0.0;
            }
            as_radius(radii.get(index).copied().unwrap_or(0.0)) * (setback / demand)
        })
        .collect()
}

/// Round every corner of a closed ring, giving each its proportional share of
/// the two edges it sits between. Corners that cannot be rounded come back as
/// single sharp vertices, so the ring always survives as a closed contour.
#[cfg(not(feature = "blood"))]
pub(super) fn round_contour_corners(
    points: &[(f64, f64)],
    radii: &[f64],
    smoothing: f64,
) -> Vec<PathVertex> {
    let count = points.len();
    if count == 0 {
        return Vec::new();
    }
    if count < 3 {
        return points.iter().map(|&(x, y)| straight_vertex(x, y)).collect();
    }

    let (_, budgets) = allocate_contour_edges(points, radii);
    let mut vertices = Vec::with_capacity(count * 4);
    for index in 0..count {
        let previous = points[(index + count - 1) % count];
        let current = points[index];
        let next = points[(index + 1) % count];
        match rounded_corner_vertices(
            previous,
            current,
            next,
            radii.get(index).copied().unwrap_or(0.0),
            smoothing,
            budgets[index],
        ) {
            Some(rounded) => vertices.extend(rounded),
            None => vertices.push(straight_vertex(current.0, current.1)),
        }
    }
    vertices
}

#[cfg(not(feature = "blood"))]
fn vertex(
    position: (f64, f64),
    handle_in: Option<(f64, f64)>,
    handle_out: Option<(f64, f64)>,
) -> PathVertex {
    PathVertex {
        x: position.0 as f32,
        y: position.1 as f32,
        handle_in: handle_in.map(|(x, y)| (x as f32, y as f32)),
        handle_out: handle_out.map(|(x, y)| (x as f32, y as f32)),
        vertex_type: VertexType::Asymmetric,
    }
}

#[cfg(not(feature = "blood"))]
pub(super) fn straight_vertex(x: f64, y: f64) -> PathVertex {
    PathVertex {
        x: x as f32,
        y: y as f32,
        handle_in: None,
        handle_out: None,
        vertex_type: VertexType::Straight,
    }
}

#[cfg(feature = "blood")]
#[repr(C)]
#[derive(Clone, Copy, Default)]
pub(super) struct BloodVertex {
    x: f32,
    y: f32,
    in_x: f32,
    in_y: f32,
    out_x: f32,
    out_y: f32,
    handles: u8,
}

#[cfg(feature = "blood")]
impl From<BloodVertex> for PathVertex {
    fn from(v: BloodVertex) -> Self {
        Self {
            x: v.x,
            y: v.y,
            handle_in: (v.handles & 1 != 0).then_some((v.in_x, v.in_y)),
            handle_out: (v.handles & 2 != 0).then_some((v.out_x, v.out_y)),
            vertex_type: if v.handles == 0 {
                VertexType::Straight
            } else {
                VertexType::Asymmetric
            },
        }
    }
}

#[cfg(feature = "blood")]
impl From<&PathVertex> for BloodVertex {
    fn from(v: &PathVertex) -> Self {
        let (in_x, in_y) = v.handle_in.unwrap_or_default();
        let (out_x, out_y) = v.handle_out.unwrap_or_default();
        Self {
            x: v.x,
            y: v.y,
            in_x,
            in_y,
            out_x,
            out_y,
            handles: u8::from(v.handle_in.is_some()) | (u8::from(v.handle_out.is_some()) << 1),
        }
    }
}

#[cfg(feature = "blood")]
unsafe extern "C" {
    fn crystal_paint_contour_radii(
        coords: *const f64,
        coords_len: usize,
        radii: *const f64,
        radii_len: usize,
        output: *mut f64,
        output_len: usize,
    );
    fn crystal_paint_round_contour(
        coords: *const f64,
        coords_len: usize,
        radii: *const f64,
        radii_len: usize,
        smoothing: f64,
        output: *mut BloodVertex,
        output_len: usize,
    ) -> u64;
}

#[cfg(feature = "blood")]
pub(super) fn contour_corner_radii(points: &[(f64, f64)], radii: &[f64]) -> Vec<f64> {
    let coords: Vec<_> = points.iter().flat_map(|&(x, y)| [x, y]).collect();
    let mut output = vec![0.0; points.len()];
    // SAFETY: all buffers span their stated lengths and output is disjoint.
    crate::blood::checked(|| unsafe {
        crystal_paint_contour_radii(
            coords.as_ptr(),
            coords.len(),
            radii.as_ptr(),
            radii.len(),
            output.as_mut_ptr(),
            output.len(),
        )
    });
    output
}

#[cfg(feature = "blood")]
pub(super) fn round_contour_corners(
    points: &[(f64, f64)],
    radii: &[f64],
    smoothing: f64,
) -> Vec<PathVertex> {
    let coords: Vec<_> = points.iter().flat_map(|&(x, y)| [x, y]).collect();
    let mut output = vec![BloodVertex::default(); points.len() * 4];
    // SAFETY: all buffers span their stated lengths and output is disjoint.
    let count = crate::blood::checked(|| unsafe {
        crystal_paint_round_contour(
            coords.as_ptr(),
            coords.len(),
            radii.as_ptr(),
            radii.len(),
            smoothing,
            output.as_mut_ptr(),
            output.len(),
        )
    });
    output[..count as usize]
        .iter()
        .copied()
        .map(Into::into)
        .collect()
}
