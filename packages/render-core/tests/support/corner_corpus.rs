//! The shared reading half of the TypeScript/Rust corner-geometry corpora.
//!
//! `@repo/engine`'s corner kernel is the oracle for BOTH shape families that
//! own corners here — the rectangle and the radial polygon/star — so both
//! corpora carry the same expected-contour shape and are compared the same
//! way. This module is that comparison, held in one place so the two halves
//! cannot drift into agreeing about different things.
//!
//! Expected contours arrive as engine `PathVertex` records (anchor plus
//! anchor-RELATIVE handles) and are rebuilt into a Skia path by exactly the
//! rule `render::geometry::paths::bezier_path` uses, so a matching path is
//! evidence about the geometry rather than about the builder.

#![allow(dead_code)]

use serde::Deserialize;
use skia_safe::{Path, PathBuilder, PathFillType, PathVerb};

#[derive(Deserialize)]
pub struct ExpectedContour {
    pub closed: bool,
    pub vertices: Vec<ExpectedVertex>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExpectedVertex {
    pub x: f32,
    pub y: f32,
    pub handle_in: Option<ExpectedPoint>,
    pub handle_out: Option<ExpectedPoint>,
    pub vertex_type: String,
}

#[derive(Clone, Copy, Deserialize)]
pub struct ExpectedPoint {
    pub x: f32,
    pub y: f32,
}

/// The contour the model describes, as a Skia path.
pub fn expected_path(contour: &ExpectedContour) -> Path {
    assert!(contour.closed, "corpus contours are closed");
    let mut builder = PathBuilder::new_with_fill_type(PathFillType::Winding);
    let Some(first) = contour.vertices.first() else {
        return builder.detach();
    };
    builder.move_to((first.x, first.y));
    for pair in contour.vertices.windows(2) {
        add_expected_segment(&mut builder, &pair[0], &pair[1]);
    }
    if contour.vertices.len() > 1 {
        add_expected_segment(
            &mut builder,
            contour.vertices.last().expect("non-empty"),
            first,
        );
        builder.close();
    }
    builder.detach()
}

fn add_expected_segment(builder: &mut PathBuilder, from: &ExpectedVertex, to: &ExpectedVertex) {
    assert!(
        matches!(from.vertex_type.as_str(), "straight" | "asymmetric")
            && matches!(to.vertex_type.as_str(), "straight" | "asymmetric")
    );
    if from.handle_out.is_none() && to.handle_in.is_none() {
        builder.line_to((to.x, to.y));
        return;
    }
    let out = from.handle_out.unwrap_or(ExpectedPoint { x: 0.0, y: 0.0 });
    let input = to.handle_in.unwrap_or(ExpectedPoint { x: 0.0, y: 0.0 });
    builder.cubic_to(
        (from.x + out.x, from.y + out.y),
        (to.x + input.x, to.y + input.y),
        (to.x, to.y),
    );
}

pub fn path_records(path: &Path) -> Vec<(PathVerb, Vec<(f32, f32)>)> {
    path.iter()
        .map(|record| {
            (
                record.verb(),
                record
                    .points()
                    .iter()
                    .map(|point| (point.x, point.y))
                    .collect(),
            )
        })
        .collect()
}

/// What the comparison actually measured, so a run reports its headroom
/// instead of only whether it stayed inside the tolerance.
#[derive(Default)]
pub struct ErrorStats {
    pub max_abs: f64,
    pub max_relative: f64,
    pub max_tolerance_ratio: f64,
}

/// Compare two paths control point by control point: same fill type, same
/// verbs, same points to within `eps_abs + |want| * eps_rel`.
pub fn assert_paths_close(
    stats: &mut ErrorStats,
    got: &Path,
    want: &Path,
    eps_abs: f64,
    eps_rel: f64,
    name: &str,
) {
    assert_eq!(got.fill_type(), want.fill_type(), "{name}: fill type");
    let got_records = path_records(got);
    let want_records = path_records(want);
    assert_eq!(
        got_records.len(),
        want_records.len(),
        "{name}: record count"
    );
    for (record_index, (got_record, want_record)) in
        got_records.iter().zip(&want_records).enumerate()
    {
        assert_eq!(got_record.0, want_record.0, "{name}: verb {record_index}");
        assert_eq!(
            got_record.1.len(),
            want_record.1.len(),
            "{name}: point count in record {record_index}"
        );
        for (point_index, (got_point, want_point)) in
            got_record.1.iter().zip(&want_record.1).enumerate()
        {
            for (axis, got_value, want_value) in [
                ('x', got_point.0, want_point.0),
                ('y', got_point.1, want_point.1),
            ] {
                let difference = f64::from(got_value - want_value).abs();
                let tolerance = eps_abs + f64::from(want_value).abs() * eps_rel;
                let relative = if want_value == 0.0 {
                    0.0
                } else {
                    difference / f64::from(want_value).abs()
                };
                stats.max_abs = stats.max_abs.max(difference);
                stats.max_relative = stats.max_relative.max(relative);
                stats.max_tolerance_ratio = stats.max_tolerance_ratio.max(difference / tolerance);
                assert!(
                    difference <= tolerance,
                    "{name}: record {record_index} point {point_index}.{axis}: \
                     got {got_value}, want {want_value}, diff {difference}, tolerance {tolerance}"
                );
            }
        }
    }
}

/// Points along the contour the model describes: every anchor, plus `steps`
/// samples across each curved segment. Used to measure a contour against a
/// shape it is only APPROXIMATELY equal to, where a control-point comparison
/// has nothing to say.
pub fn sample_expected_contour(contour: &ExpectedContour, steps: usize) -> Vec<(f64, f64)> {
    let count = contour.vertices.len();
    let mut points = Vec::new();
    for index in 0..count {
        let from = &contour.vertices[index];
        let to = &contour.vertices[(index + 1) % count];
        if !contour.closed && index + 1 == count {
            break;
        }
        let start = (f64::from(from.x), f64::from(from.y));
        let end = (f64::from(to.x), f64::from(to.y));
        if from.handle_out.is_none() && to.handle_in.is_none() {
            points.push(start);
            continue;
        }
        let out = from.handle_out.unwrap_or(ExpectedPoint { x: 0.0, y: 0.0 });
        let input = to.handle_in.unwrap_or(ExpectedPoint { x: 0.0, y: 0.0 });
        let control1 = (start.0 + f64::from(out.x), start.1 + f64::from(out.y));
        let control2 = (end.0 + f64::from(input.x), end.1 + f64::from(input.y));
        for step in 0..steps {
            let t = step as f64 / steps as f64;
            points.push(cubic_at(start, control1, control2, end, t));
        }
    }
    points
}

fn cubic_at(p0: (f64, f64), p1: (f64, f64), p2: (f64, f64), p3: (f64, f64), t: f64) -> (f64, f64) {
    let u = 1.0 - t;
    let (a, b, c, d) = (u * u * u, 3.0 * u * u * t, 3.0 * u * t * t, t * t * t);
    (
        a * p0.0 + b * p1.0 + c * p2.0 + d * p3.0,
        a * p0.1 + b * p1.1 + c * p2.1 + d * p3.1,
    )
}
