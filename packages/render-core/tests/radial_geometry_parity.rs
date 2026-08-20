//! Cross-language parity and independent invariants for polygon/star geometry.
//!
//! The corners on these contours come from the same kernel a rectangle's do, so
//! this and `box_geometry_parity.rs` read their corpora through one comparison
//! (`support/corner_corpus.rs`) rather than two copies of it.

use std::fs;
use std::path::PathBuf;

use render_core::render::geometry::radial_path;
use render_core::scene::shape::RadialShapeData;
use serde::Deserialize;
use skia_safe::{Path, PathVerb};

#[path = "support/corner_corpus.rs"]
mod corner_corpus;

use corner_corpus::{assert_paths_close, expected_path, path_records, ErrorStats, ExpectedContour};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Corpus {
    meta: Meta,
    cases: Vec<Case>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Meta {
    eps_abs: f64,
    eps_rel: f64,
    case_count: usize,
    sha256_of_cases: String,
    simplify_min_vertices: usize,
    note: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Case {
    name: String,
    oracle: String,
    input: Input,
    expected: Option<ExpectedContour>,
    lod_expectation: Option<String>,
}

#[derive(Clone, Deserialize)]
#[serde(untagged)]
enum NumberToken {
    Number(f32),
    Token(String),
}

impl NumberToken {
    fn value(&self) -> f32 {
        match self {
            Self::Number(value) => *value,
            Self::Token(token) if token == "NaN" => f32::NAN,
            Self::Token(token) if token == "+Infinity" => f32::INFINITY,
            Self::Token(token) if token == "-Infinity" => f32::NEG_INFINITY,
            Self::Token(token) => panic!("unknown number token {token}"),
        }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Input {
    point_count: u16,
    inner_ratio: Option<NumberToken>,
    width: NumberToken,
    height: NumberToken,
    corner_radius: NumberToken,
    corner_smoothing: NumberToken,
    path_area_threshold: f32,
}

impl Input {
    fn radial(&self) -> RadialShapeData {
        RadialShapeData {
            point_count: self.point_count,
            inner_ratio: self.inner_ratio.as_ref().map(NumberToken::value),
        }
    }

    fn path(&self, threshold: f32) -> Option<Path> {
        radial_path(
            &self.radial(),
            self.width.value(),
            self.height.value(),
            self.corner_radius.value(),
            self.corner_smoothing.value(),
            threshold,
        )
    }
}

fn corpus() -> Corpus {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("tests/fixtures/radial_geometry_corpus.json");
    let json = fs::read_to_string(&path).unwrap_or_else(|error| {
        panic!(
            "read {} ({error}); generate with UPDATE_FIXTURES=1 pnpm --filter=@repo/engine test -- \
             __tests__/geometry/radialShapeParity.test.ts",
            path.display()
        )
    });
    serde_json::from_str(&json).expect("radial corpus schema")
}

#[test]
fn radial_geometry_matches_the_complete_ts_corpus() {
    let corpus = corpus();
    let mut stats = ErrorStats::default();
    let mut lod_evidence = Vec::new();
    assert_eq!(corpus.meta.case_count, 72);
    assert_eq!(corpus.meta.case_count, corpus.cases.len());
    assert_eq!(corpus.meta.simplify_min_vertices, 100);
    assert_eq!(corpus.meta.sha256_of_cases.len(), 64);
    assert!(corpus.meta.note.contains("strict >100"));

    for test_case in &corpus.cases {
        assert!(
            matches!(
                test_case.oracle.as_str(),
                "manual" | "typescript" | "invalid" | "lod-gate"
            ),
            "{}: unknown oracle",
            test_case.name
        );
        let full = test_case.input.path(0.0);
        let Some(expected) = &test_case.expected else {
            assert!(
                full.is_none(),
                "{}: invalid input produced a path",
                test_case.name
            );
            continue;
        };
        let full = full.unwrap_or_else(|| panic!("{}: valid input returned None", test_case.name));
        assert_paths_close(
            &mut stats,
            &full,
            &expected_path(expected),
            corpus.meta.eps_abs,
            corpus.meta.eps_rel,
            &test_case.name,
        );

        if let Some(expectation) = &test_case.lod_expectation {
            let lod = test_case
                .input
                .path(test_case.input.path_area_threshold)
                .expect("valid LOD case");
            match expectation.as_str() {
                "unchanged" => assert_paths_close(
                    &mut stats,
                    &lod,
                    &full,
                    corpus.meta.eps_abs,
                    corpus.meta.eps_rel,
                    &format!("{} LOD identity", test_case.name),
                ),
                "simplified" => {
                    assert!(
                        lod.count_points() < full.count_points(),
                        "{}: above-gate path was not simplified",
                        test_case.name
                    );
                }
                other => panic!("{}: unknown LOD expectation {other}", test_case.name),
            }
            lod_evidence.push((
                expected.vertices.len(),
                full.count_points(),
                lod.count_points(),
                expectation.clone(),
            ));
        }
    }
    eprintln!(
        "radial parity: cases={}, max_abs={}, max_relative={}, max_tolerance_ratio={}",
        corpus.cases.len(),
        stats.max_abs,
        stats.max_relative,
        stats.max_tolerance_ratio
    );
    eprintln!("radial LOD evidence: {lod_evidence:?}");
}

fn assert_all_path_points_finite(path: &Path) {
    for record in path.iter() {
        for point in record.points() {
            assert!(point.x.is_finite() && point.y.is_finite());
        }
    }
}

#[test]
fn radial_geometry_independent_invariants_hold_without_fixture_expectations() {
    let polygon = RadialShapeData {
        point_count: 3,
        inner_ratio: None,
    };
    let triangle = radial_path(&polygon, 120.0, 80.0, 0.0, 0.0, 0.0).expect("triangle");
    let records = path_records(&triangle);
    assert_eq!(records.first().expect("move").0, PathVerb::Move);
    assert_eq!(records.last().expect("close").0, PathVerb::Close);
    assert_eq!(records[0].1[0], (60.0, 0.0));
    assert_eq!(records[1].1.last().copied(), Some((120.0, 80.0)));
    assert_eq!(records[2].1.last().copied(), Some((0.0, 80.0)));

    for &(width, height) in &[
        (0.0, 0.0),
        (0.0, 80.0),
        (120.0, 0.0),
        (-120.0, 80.0),
        (120.0, -80.0),
        (-120.0, -80.0),
    ] {
        let path = radial_path(&polygon, width, height, 8.0, 0.5, 0.0).expect("finite box");
        assert_all_path_points_finite(&path);
        assert_eq!(
            path_records(&path).last().expect("close").0,
            PathVerb::Close
        );
        let bounds = path.bounds();
        assert!(bounds.left >= width.min(0.0) - 1e-4);
        assert!(bounds.right <= width.max(0.0) + 1e-4);
        assert!(bounds.top >= height.min(0.0) - 1e-4);
        assert!(bounds.bottom <= height.max(0.0) + 1e-4);
    }

    let square = RadialShapeData {
        point_count: 4,
        inner_ratio: None,
    };
    let square_path = radial_path(&square, 100.0, 100.0, 0.0, 0.0, 0.0).expect("square");
    let square_records = path_records(&square_path);
    assert_eq!(square_records[0].1[0], (50.0, 0.0));
    assert_eq!(square_records[1].1.last().copied(), Some((100.0, 50.0)));
    assert_eq!(square_records[2].1.last().copied(), Some((50.0, 100.0)));
    assert_eq!(square_records[3].1.last().copied(), Some((0.0, 50.0)));
}

#[test]
fn radial_geometry_normalizes_auxiliary_values_and_rejects_invalid_domain() {
    let polygon = RadialShapeData {
        point_count: 5,
        inner_ratio: None,
    };
    let sharp = radial_path(&polygon, 100.0, 80.0, 0.0, 0.0, 0.0).expect("sharp");
    for radius in [-10.0, f32::NAN, f32::INFINITY, f32::NEG_INFINITY] {
        let normalized =
            radial_path(&polygon, 100.0, 80.0, radius, 0.8, 0.0).expect("normalized radius");
        assert_eq!(path_records(&normalized), path_records(&sharp));
    }
    let smoothing_zero = radial_path(&polygon, 100.0, 80.0, 8.0, 0.0, 0.0).unwrap();
    for smoothing in [f32::NAN, f32::INFINITY, f32::NEG_INFINITY, -1.0] {
        let normalized = radial_path(&polygon, 100.0, 80.0, 8.0, smoothing, 0.0).unwrap();
        assert_eq!(path_records(&normalized), path_records(&smoothing_zero));
    }
    let smoothing_one = radial_path(&polygon, 100.0, 80.0, 8.0, 1.0, 0.0).unwrap();
    let above_one = radial_path(&polygon, 100.0, 80.0, 8.0, 2.0, 0.0).unwrap();
    assert_eq!(path_records(&above_one), path_records(&smoothing_one));

    for point_count in [0, 2, 61, u16::MAX] {
        assert!(radial_path(
            &RadialShapeData {
                point_count,
                inner_ratio: None
            },
            100.0,
            80.0,
            0.0,
            0.0,
            0.0,
        )
        .is_none());
    }
    for ratio in [-0.1, 1.1, f32::NAN, f32::INFINITY, f32::NEG_INFINITY] {
        assert!(radial_path(
            &RadialShapeData {
                point_count: 5,
                inner_ratio: Some(ratio)
            },
            100.0,
            80.0,
            0.0,
            0.0,
            0.0,
        )
        .is_none());
    }
    for (width, height) in [
        (f32::NAN, 80.0),
        (f32::INFINITY, 80.0),
        (f32::NEG_INFINITY, 80.0),
        (100.0, f32::NAN),
        (100.0, f32::INFINITY),
        (100.0, f32::NEG_INFINITY),
    ] {
        assert!(radial_path(&polygon, width, height, 0.0, 0.0, 0.0).is_none());
    }
}
