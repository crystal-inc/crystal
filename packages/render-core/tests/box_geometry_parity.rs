//! Cross-language parity for a RECTANGLE's corners.
//!
//! `@repo/engine`'s corner kernel is the oracle. `packages/engine/__tests__/
//! geometry/boxGeometryParity.test.ts` writes the corpus by asking a real rect
//! node for its contour; this reads it back and holds the renderer to it.
//!
//! There are two things to hold, because a rectangle is painted two ways:
//!
//! * **the radius each corner gets.** `budgeted_corner_radii` must return exactly what
//!   the kernel's budget allows, because every RRect-shaped consumer — the
//!   fill silhouette without smoothing, the outside-stroke ring, the
//!   drop-shadow mask, the dashed slice marker — carries per-corner radii
//!   rather than a contour, and a radius the model does not recognise is a
//!   shape clicked in one place and painted in another.
//! * **the corner itself.** With smoothing the renderer paints the kernel's
//!   contour, so it is compared control point by control point. Without
//!   smoothing it paints the TRUE circular arc that the kernel's cubic
//!   approximates, so what is checked is that the model's cubic sits within
//!   `arcEps` of that arc — the corpus's stated, measured bound on the one
//!   place the model and the paint are allowed to differ.

use std::fs;
use std::path::PathBuf;

use render_core::render::geometry::{budgeted_corner_radii, silhouette};
use render_core::scene::modifiers::EffectiveLocal;
use render_core::scene::shape::{Kind, Shape};
use serde::Deserialize;
use skia_safe::{Path, PathVerb, Rect};

#[path = "support/corner_corpus.rs"]
mod corner_corpus;

use corner_corpus::{
    assert_paths_close, expected_path, path_records, sample_expected_contour, ErrorStats,
    ExpectedContour,
};

/// Samples per curved segment when measuring the model's cubic against the
/// arc the renderer paints for it.
const ARC_SAMPLES: usize = 129;

#[derive(Deserialize)]
struct Corpus {
    meta: Meta,
    cases: Vec<Case>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Meta {
    eps_abs: f64,
    eps_rel: f64,
    arc_eps_abs: f64,
    arc_eps_rel: f64,
    case_count: usize,
    sha256_of_cases: String,
    note: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Case {
    name: String,
    oracle: String,
    input: Input,
    effective_radii: [f32; 4],
    expected: ExpectedContour,
}

#[derive(Deserialize)]
struct Input {
    width: f32,
    height: f32,
    /// `[tl, tr, br, bl]` — the engine corner order, as on the wire.
    radii: [f32; 4],
    smoothing: f32,
}

impl Input {
    /// The shape as it would arrive on the wire, and the silhouette the paint
    /// walk would build for it. Going through `silhouette` rather than the box
    /// builder directly is deliberate: it pins WHICH fields the dispatch reads
    /// and in which corner order, not only the arithmetic underneath.
    fn silhouette(&self) -> Path {
        let shape = Shape {
            kind: Kind::Rect,
            w: self.width,
            h: self.height,
            corner_radius: self.radii,
            corner_smoothing: self.smoothing,
            ..Shape::default()
        };
        let eff = EffectiveLocal::from_shape(&shape);
        silhouette(&shape, &eff).expect("a rect always has a silhouette")
    }
}

fn corpus() -> Corpus {
    let path =
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/box_geometry_corpus.json");
    let json = fs::read_to_string(&path).unwrap_or_else(|error| {
        panic!(
            "read {} ({error}); generate with UPDATE_FIXTURES=1 pnpm --filter=@repo/engine test -- \
             __tests__/geometry/boxGeometryParity.test.ts",
            path.display()
        )
    });
    serde_json::from_str(&json).expect("box corpus schema")
}

/// The distance from `point` to the boundary of the rounded rectangle the
/// renderer paints: the minimum over every boundary feature the point could
/// belong to — the four corner arcs, and the straight part of the four edges
/// between their tangent points.
fn rrect_boundary_distance(point: (f64, f64), w: f64, h: f64, radii: [f64; 4]) -> f64 {
    const SLACK: f64 = 1e-6;
    let (x, y) = point;
    let [tl, tr, br, bl] = radii;
    let mut best = f64::INFINITY;

    // Corner arcs, in engine order. A corner's arc occupies the box its own
    // vertex and its centre span, which is where its two tangent points sit.
    for (corner, centre, radius) in [
        ((0.0, 0.0), (tl, tl), tl),
        ((w, 0.0), (w - tr, tr), tr),
        ((w, h), (w - br, h - br), br),
        ((0.0, h), (bl, h - bl), bl),
    ] {
        if radius <= 0.0 {
            continue;
        }
        let within = x >= corner.0.min(centre.0) - SLACK
            && x <= corner.0.max(centre.0) + SLACK
            && y >= corner.1.min(centre.1) - SLACK
            && y <= corner.1.max(centre.1) + SLACK;
        if within {
            best = best.min(((x - centre.0).hypot(y - centre.1) - radius).abs());
        }
    }

    // Straight edge runs, each valid only between the tangent points of the two
    // corners it joins.
    for (distance, along, low, high) in [
        (y.abs(), x, tl, w - tr),       // top
        ((w - x).abs(), y, tr, h - br), // right
        ((h - y).abs(), x, bl, w - br), // bottom
        (x.abs(), y, tl, h - bl),       // left
    ] {
        if along >= low - SLACK && along <= high + SLACK {
            best = best.min(distance);
        }
    }

    assert!(
        best.is_finite(),
        "({x}, {y}) belongs to no boundary feature of {w}x{h} {radii:?}"
    );
    best
}

#[test]
fn rectangle_geometry_matches_the_complete_ts_corpus() {
    let corpus = corpus();
    let mut stats = ErrorStats::default();
    let mut max_arc_ratio = 0.0f64;
    let mut max_arc_deviation = 0.0f64;
    assert_eq!(corpus.meta.case_count, corpus.cases.len());
    assert_eq!(corpus.meta.sha256_of_cases.len(), 64);
    assert!(corpus
        .meta
        .note
        .contains("effectiveRadii is what budgeted_corner_radii must return"));

    for case in &corpus.cases {
        let name = &case.name;
        assert!(
            matches!(case.oracle.as_str(), "manual" | "typescript"),
            "{name}: unknown oracle"
        );
        let Input {
            width,
            height,
            radii,
            smoothing,
        } = case.input;

        // 1. The radius each corner gets is the kernel's, not a second policy.
        let clamped = budgeted_corner_radii(width, height, radii);
        for (corner, (got, want)) in clamped.iter().zip(&case.effective_radii).enumerate() {
            let difference = f64::from(got - want).abs();
            let tolerance = corpus.meta.eps_abs + f64::from(*want).abs() * corpus.meta.eps_rel;
            assert!(
                difference <= tolerance,
                "{name}: corner {corner} effective radius: got {got}, want {want}"
            );
        }

        // 2. The corner the renderer paints.
        let painted = case.input.silhouette();
        if case.effective_radii.iter().all(|radius| *radius <= 0.0) {
            // No corner survives its budget — a plain box, and nothing curved.
            for (verb, _) in path_records(&painted) {
                assert!(
                    matches!(verb, PathVerb::Move | PathVerb::Line | PathVerb::Close),
                    "{name}: a box with no rounded corner drew a {verb:?}"
                );
            }
            if width > 0.0 && height > 0.0 {
                let (rect, ..) = painted
                    .is_rect()
                    .unwrap_or_else(|| panic!("{name}: expected a plain rect, got {painted:?}"));
                assert_eq!(rect, Rect::from_wh(width, height), "{name}: box");
            }
            continue;
        }

        if smoothing > 0.0 {
            assert_paths_close(
                &mut stats,
                &painted,
                &expected_path(&case.expected),
                corpus.meta.eps_abs,
                corpus.meta.eps_rel,
                name,
            );
            continue;
        }

        // Without smoothing the corner is a true circular arc rather than the
        // kernel's cubic approximation of it, so the two are compared as
        // shapes: the RRect carries the kernel's radii, and every point of the
        // model's contour sits within the corpus's stated bound of it.
        let rrect = painted
            .is_rrect()
            .unwrap_or_else(|| panic!("{name}: expected an rrect-backed path"));
        assert_eq!(rrect.rect(), &Rect::from_wh(width, height), "{name}: box");
        for (corner, want) in [
            (skia_safe::rrect::Corner::UpperLeft, case.effective_radii[0]),
            (
                skia_safe::rrect::Corner::UpperRight,
                case.effective_radii[1],
            ),
            (
                skia_safe::rrect::Corner::LowerRight,
                case.effective_radii[2],
            ),
            (skia_safe::rrect::Corner::LowerLeft, case.effective_radii[3]),
        ] {
            let radii = rrect.radii(corner);
            assert!(
                f64::from(radii.x - want).abs() <= corpus.meta.eps_abs
                    && f64::from(radii.y - want).abs() <= corpus.meta.eps_abs,
                "{name}: {corner:?} painted radius {radii:?}, model radius {want}"
            );
        }

        let largest = case
            .effective_radii
            .iter()
            .fold(0.0f64, |seen, radius| seen.max(f64::from(*radius)));
        let tolerance = corpus.meta.arc_eps_abs + largest * corpus.meta.arc_eps_rel;
        for point in sample_expected_contour(&case.expected, ARC_SAMPLES) {
            let deviation = rrect_boundary_distance(
                point,
                f64::from(width),
                f64::from(height),
                case.effective_radii.map(f64::from),
            );
            max_arc_deviation = max_arc_deviation.max(deviation);
            max_arc_ratio = max_arc_ratio.max(deviation / tolerance);
            assert!(
                deviation <= tolerance,
                "{name}: the model's contour leaves the painted arc at {point:?} \
                 by {deviation} (tolerance {tolerance})"
            );
        }
    }

    eprintln!(
        "box parity: cases={}, max_abs={}, max_relative={}, max_tolerance_ratio={}",
        corpus.cases.len(),
        stats.max_abs,
        stats.max_relative,
        stats.max_tolerance_ratio
    );
    eprintln!(
        "box arc approximation: max_deviation={max_arc_deviation}, max_tolerance_ratio={max_arc_ratio}"
    );
}

#[test]
fn rectangle_corner_budget_is_the_kernels_and_not_half_the_box() {
    // The two cases where the kernel's proportional budget and the renderer's
    // old independent `min(r, w/2, h/2)` clamp disagree. Both are reachable
    // from the properties panel, and both are visible.
    //
    // A lone large radius beside a zero one asks for the whole edge, and its
    // neighbour asks for none of it, so it may have it.
    assert_eq!(
        budgeted_corner_radii(100.0, 300.0, [100.0, 0.0, 0.0, 0.0]),
        [100.0, 0.0, 0.0, 0.0]
    );
    // Two neighbours that together want more than their shared edge split it in
    // proportion rather than each being cut to half of it.
    assert_eq!(
        budgeted_corner_radii(100.0, 200.0, [30.0, 90.0, 90.0, 30.0]),
        [25.0, 75.0, 75.0, 25.0]
    );
    // A radius that fits is untouched, and one bound by the SHORT edge is
    // reduced to half of it, which is where the two policies still agree.
    assert_eq!(
        budgeted_corner_radii(200.0, 100.0, [10.0, 20.0, 30.0, 40.0]),
        [10.0, 20.0, 30.0, 40.0]
    );
    assert_eq!(budgeted_corner_radii(100.0, 300.0, [60.0; 4]), [50.0; 4]);
}

#[test]
fn rectangle_corner_budget_fails_closed_on_a_box_it_cannot_measure() {
    // Nothing here has a corner to round, and none of it may produce a radius
    // that would send an RRect outside its own box.
    for (w, h, radii) in [
        (0.0f32, 120.0f32, [12.0f32; 4]),
        (200.0, 0.0, [12.0; 4]),
        (0.0, 0.0, [12.0; 4]),
        (f32::NAN, 120.0, [12.0; 4]),
        (200.0, f32::INFINITY, [12.0; 4]),
        (-200.0, 120.0, [12.0; 4]),
        (200.0, 120.0, [f32::NAN, -5.0, f32::INFINITY, 12.0]),
    ] {
        for radius in budgeted_corner_radii(w, h, radii) {
            assert!(
                radius.is_finite() && radius >= 0.0,
                "budgeted_corner_radii({w}, {h}, {radii:?}) produced {radius}"
            );
            if w.is_finite() && h.is_finite() {
                assert!(
                    radius <= w.abs().max(h.abs()),
                    "budgeted_corner_radii({w}, {h}, {radii:?}) produced {radius}, outside the box"
                );
            }
        }
    }
}
