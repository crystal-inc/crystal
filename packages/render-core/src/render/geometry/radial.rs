//! Parametric polygon/star silhouettes.
//!
//! This is the Rust twin of `@repo/engine`'s radial kernel. It derives the
//! contour from scene-owned radial parameters and a signed effective box, then
//! routes the resulting `PathData` through the existing Bezier tessellator and
//! path-area LOD weights. No radial-specific simplifier or path protocol exists.

use std::f64::consts::PI;

use skia_safe::Path;

use crate::scene::paint_data::{FillRule, PathData, PathVertex, SubPath, VertexType};
use crate::scene::path_simplify::{compute_effective_areas, SIMPLIFY_MIN_VERTICES};
use crate::scene::shape::RadialShapeData;

use super::paths::bezier_path;

const MIN_POINT_COUNT: u16 = 3;
const MAX_POINT_COUNT: u16 = 60;
const EPSILON: f64 = 1e-9;

/// Canonical auxiliary radial domain shared by path construction and cache
/// keying. Invalid radius/smoothing become zero, radius is non-negative,
/// smoothing is clamped to `[0, 1]`, and either sign of zero becomes `+0.0`.
pub(super) fn normalize_radial_auxiliary(radius: f32, smoothing: f32) -> (f32, f32) {
    let radius = if radius.is_finite() {
        radius.max(0.0)
    } else {
        0.0
    };
    let smoothing = if smoothing.is_finite() {
        smoothing.clamp(0.0, 1.0)
    } else {
        0.0
    };
    (
        if radius == 0.0 { 0.0 } else { radius },
        if smoothing == 0.0 { 0.0 } else { smoothing },
    )
}

/// Build a closed polygon/star path in the signed box `[0,width] x [0,height]`.
///
/// Finite negative dimensions preserve mirror behavior and finite zero
/// dimensions preserve degenerate contours. Non-finite dimensions and invalid
/// radial parameters fail closed. Radius and smoothing follow the canonical TS
/// normalization: invalid/negative radius becomes zero; invalid smoothing
/// becomes zero and finite smoothing is clamped to `[0,1]`.
pub fn radial_path(
    radial: &RadialShapeData,
    width: f32,
    height: f32,
    corner_radius: f32,
    corner_smoothing: f32,
    path_area_threshold: f32,
) -> Option<Path> {
    if !width.is_finite() || !height.is_finite() || !valid_radial(radial) {
        return None;
    }

    let normalized = normalized_points(radial);
    let points: Vec<(f64, f64)> = normalized
        .into_iter()
        .map(|(x, y)| (x * f64::from(width), y * f64::from(height)))
        .collect();
    let (radius, smoothing) = normalize_radial_auxiliary(corner_radius, corner_smoothing);
    let radius = f64::from(radius);
    let smoothing = f64::from(smoothing);

    let vertices = if radius <= 0.0 {
        points
            .into_iter()
            .map(|(x, y)| straight_vertex(x, y))
            .collect()
    } else {
        // Every corner asks for the same radius; the kernel decides what each
        // one can actually have from its share of its two adjacent edges.
        let radii = vec![radius; points.len()];
        round_contour_corners(&points, &radii, smoothing)
    };

    let mut sub_path = SubPath::new(true, vertices);
    if sub_path.vertices.len() > SIMPLIFY_MIN_VERTICES {
        sub_path.effective_areas = compute_effective_areas(&sub_path.vertices, true);
    }
    let data = PathData {
        fill_rule: FillRule::NonZero,
        sub_paths: vec![sub_path],
    };
    Some(bezier_path(&data, path_area_threshold))
}

fn valid_radial(radial: &RadialShapeData) -> bool {
    (MIN_POINT_COUNT..=MAX_POINT_COUNT).contains(&radial.point_count)
        && radial
            .inner_ratio
            .is_none_or(|ratio| ratio.is_finite() && (0.0..=1.0).contains(&ratio))
}

fn normalized_points(radial: &RadialShapeData) -> Vec<(f64, f64)> {
    let is_star = radial.inner_ratio.is_some();
    let vertex_count = usize::from(radial.point_count) * if is_star { 2 } else { 1 };
    let mut raw = Vec::with_capacity(vertex_count);
    let step = 2.0 * PI / f64::from(radial.point_count);

    for index in 0..radial.point_count {
        let outer_theta = -PI / 2.0 + f64::from(index) * step;
        raw.push((outer_theta.cos(), outer_theta.sin()));
        if let Some(inner_ratio) = radial.inner_ratio {
            let inner_theta = outer_theta + step / 2.0;
            raw.push((
                inner_theta.cos() * f64::from(inner_ratio),
                inner_theta.sin() * f64::from(inner_ratio),
            ));
        }
    }

    let (mut min_x, mut min_y) = (f64::INFINITY, f64::INFINITY);
    let (mut max_x, mut max_y) = (f64::NEG_INFINITY, f64::NEG_INFINITY);
    for &(x, y) in &raw {
        min_x = min_x.min(x);
        min_y = min_y.min(y);
        max_x = max_x.max(x);
        max_y = max_y.max(y);
    }
    let span_x = max_x - min_x;
    let span_y = max_y - min_y;
    let dx = if span_x > EPSILON { span_x } else { EPSILON };
    let dy = if span_y > EPSILON { span_y } else { EPSILON };
    raw.into_iter()
        .map(|(x, y)| ((x - min_x) / dx, (y - min_y) / dy))
        .collect()
}

/// The corner's local frame: unit directions back along each edge, the interior
/// angle they meet at, and the two derived quantities the construction needs.
/// `None` for a degenerate corner — a zero-length edge, collinear neighbours or
/// a collapsed spike — none of which has a corner to round.
struct CornerFrame {
    e_in: (f64, f64),
    e_out: (f64, f64),
    alpha: f64,
    tan_half_alpha: f64,
    sin_alpha: f64,
}

/// A length the construction can work with: finite, and long enough to be told
/// apart from zero. Anything else — including a NaN that fails every
/// comparison — leaves the corner sharp.
fn is_usable_length(value: f64) -> bool {
    value.is_finite() && value > EPSILON
}

fn corner_frame(previous: (f64, f64), current: (f64, f64), next: (f64, f64)) -> Option<CornerFrame> {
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

fn as_radius(value: f64) -> f64 {
    if value.is_finite() {
        value.max(0.0)
    } else {
        0.0
    }
}

fn as_unit_interval(value: f64) -> f64 {
    if value.is_finite() {
        value.clamp(0.0, 1.0)
    } else {
        0.0
    }
}

/// How far back along each edge a corner of `radius` wants to start before any
/// budget applies: the tangent setback `radius / tan(alpha/2)`.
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
/// Rust twin of `@repo/engine`'s `roundedCornerVertices`. No smoothing gives the
/// two tangent points of the arc; partial smoothing gives a zero-curvature
/// onset, the arc's two ends and the outset; full smoothing gives three, the
/// arc having closed to a single apex.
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

/// Round every corner of a closed ring, giving each its proportional share of
/// the two edges it sits between. Rust twin of `roundContourCorners`.
fn round_contour_corners(
    points: &[(f64, f64)],
    radii: &[f64],
    smoothing: f64,
) -> Vec<PathVertex> {
    let count = points.len();
    if count == 0 {
        return Vec::new();
    }
    if count < 3 {
        return points
            .iter()
            .map(|&(x, y)| straight_vertex(x, y))
            .collect();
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

    // Edge `i` runs from corner `i` to corner `i + 1`; the two split it in
    // proportion to what they ask for, and share it evenly when neither asks.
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

    let mut vertices = Vec::with_capacity(count * 4);
    for index in 0..count {
        let previous = points[(index + count - 1) % count];
        let current = points[index];
        let next = points[(index + 1) % count];
        let previous_edge = (index + count - 1) % count;
        let incoming_share = edge_lengths[previous_edge] - shares[previous_edge];
        match rounded_corner_vertices(
            previous,
            current,
            next,
            radii.get(index).copied().unwrap_or(0.0),
            smoothing,
            incoming_share.min(shares[index]),
        ) {
            Some(rounded) => vertices.extend(rounded),
            None => vertices.push(straight_vertex(current.0, current.1)),
        }
    }
    vertices
}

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

fn straight_vertex(x: f64, y: f64) -> PathVertex {
    PathVertex {
        x: x as f32,
        y: y as f32,
        handle_in: None,
        handle_out: None,
        vertex_type: VertexType::Straight,
    }
}
