//! Ignored release-only guard for the radial hot path, plus the committed
//! old-style `PathData` reference shared by the cutover equivalence tests.

use std::hint::black_box;
use std::time::{Duration, Instant};

use serde::Deserialize;

use super::{bezier_path, fit_to_box, SilhouetteCache};
use crate::scene::modifiers::EffectiveLocal;
use crate::scene::paint_data::{FillRule, PathData, PathVertex, SubPath, VertexType};
use crate::scene::path_simplify::{compute_effective_areas, SIMPLIFY_MIN_VERTICES};
use crate::scene::shape::{Kind, RadialShapeData, Shape};

const SAMPLE_COUNT: usize = 7;
const CALLS_PER_SAMPLE: usize = 100_000;
pub(super) const LOW_ZOOM_THRESHOLD: f32 = 32.0;

#[derive(Deserialize)]
struct Corpus {
    cases: Vec<serde_json::Value>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Case {
    input: Input,
    expected: Option<ExpectedContour>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Input {
    point_count: u16,
    inner_ratio: Option<f32>,
    width: f32,
    height: f32,
    corner_radius: f32,
    corner_smoothing: f32,
}

#[derive(Deserialize)]
struct ExpectedContour {
    closed: bool,
    vertices: Vec<ExpectedVertex>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ExpectedVertex {
    x: f32,
    y: f32,
    handle_in: Option<Point>,
    handle_out: Option<Point>,
    vertex_type: String,
}

#[derive(Deserialize)]
struct Point {
    x: f32,
    y: f32,
}

pub(super) struct CommittedRadialReference {
    pub name: String,
    pub radial: RadialShapeData,
    pub width: f32,
    pub height: f32,
    pub corner_radius: f32,
    pub corner_smoothing: f32,
    pub path: PathData,
}

pub(super) fn committed_max_star_reference() -> CommittedRadialReference {
    committed_radial_reference("star-count-60-ratio-0.382")
}

pub(super) fn committed_cutover_references() -> Vec<CommittedRadialReference> {
    [
        "polygon-count-5",
        "star-count-6-ratio-0.382",
        "manual-rounded-square-radius10-smoothing1",
        "box-non-square",
        "lod-rounded-24-points-96-anchors",
        "lod-rounded-25-points-100-anchors",
        "lod-rounded-26-points-104-anchors",
        "star-count-60-ratio-0.382",
    ]
    .into_iter()
    .map(committed_radial_reference)
    .collect()
}

fn committed_radial_reference(case_name: &str) -> CommittedRadialReference {
    let corpus: Corpus = serde_json::from_str(include_str!(
        "../../../tests/fixtures/radial_geometry_corpus.json"
    ))
    .expect("radial geometry corpus");
    let case_value = corpus
        .cases
        .into_iter()
        .find(|case| case.get("name").and_then(serde_json::Value::as_str) == Some(case_name))
        .unwrap_or_else(|| panic!("missing committed radial reference {case_name}"));
    let case: Case = serde_json::from_value(case_value).expect("radial reference schema");
    let expected = case.expected.expect("radial expected contour");
    let vertices = expected
        .vertices
        .into_iter()
        .map(|vertex| PathVertex {
            x: vertex.x,
            y: vertex.y,
            handle_in: vertex.handle_in.map(|point| (point.x, point.y)),
            handle_out: vertex.handle_out.map(|point| (point.x, point.y)),
            vertex_type: match vertex.vertex_type.as_str() {
                "straight" => VertexType::Straight,
                "asymmetric" => VertexType::Asymmetric,
                other => panic!("unexpected radial vertex type {other}"),
            },
        })
        .collect();
    let mut sub_path = SubPath::new(expected.closed, vertices);
    if sub_path.vertices.len() > SIMPLIFY_MIN_VERTICES {
        sub_path.effective_areas = compute_effective_areas(&sub_path.vertices, sub_path.closed);
    }
    CommittedRadialReference {
        name: case_name.to_string(),
        radial: RadialShapeData {
            point_count: case.input.point_count,
            inner_ratio: case.input.inner_ratio,
        },
        width: case.input.width,
        height: case.input.height,
        corner_radius: case.input.corner_radius,
        corner_smoothing: case.input.corner_smoothing,
        path: PathData {
            fill_rule: FillRule::NonZero,
            sub_paths: vec![sub_path],
        },
    }
}

fn median(samples: &mut [Duration; SAMPLE_COUNT]) -> Duration {
    samples.sort_unstable();
    samples[SAMPLE_COUNT / 2]
}

#[test]
#[ignore = "release-only 7×100k radial hot-path budget"]
fn radial_hot_path_benchmark() {
    let reference = committed_max_star_reference();
    let shape = Shape {
        kind: Kind::Star,
        w: reference.width,
        h: reference.height,
        radial: Some(reference.radial),
        ..Shape::default()
    };
    let eff = EffectiveLocal::from_shape(&shape);
    let mut cache = SilhouetteCache::new();

    black_box(fit_to_box(
        bezier_path(&reference.path, LOW_ZOOM_THRESHOLD),
        &shape,
        &eff,
    ));
    black_box(
        cache
            .radial(
                &reference.radial,
                reference.width,
                reference.height,
                reference.corner_radius,
                reference.corner_smoothing,
                LOW_ZOOM_THRESHOLD,
            )
            .unwrap(),
    );

    let old_lod = fit_to_box(
        bezier_path(&reference.path, LOW_ZOOM_THRESHOLD),
        &shape,
        &eff,
    );
    let new_lod = cache
        .radial(
            &reference.radial,
            reference.width,
            reference.height,
            reference.corner_radius,
            reference.corner_smoothing,
            LOW_ZOOM_THRESHOLD,
        )
        .unwrap();
    assert_eq!(old_lod.count_points(), new_lod.count_points());

    let mut old_samples = [Duration::ZERO; SAMPLE_COUNT];
    let mut new_samples = [Duration::ZERO; SAMPLE_COUNT];
    for sample in 0..SAMPLE_COUNT {
        let start = Instant::now();
        for _ in 0..CALLS_PER_SAMPLE {
            black_box(fit_to_box(
                bezier_path(black_box(&reference.path), LOW_ZOOM_THRESHOLD),
                &shape,
                &eff,
            ));
        }
        old_samples[sample] = start.elapsed();

        let start = Instant::now();
        for _ in 0..CALLS_PER_SAMPLE {
            black_box(
                cache
                    .radial(
                        black_box(&reference.radial),
                        reference.width,
                        reference.height,
                        reference.corner_radius,
                        reference.corner_smoothing,
                        LOW_ZOOM_THRESHOLD,
                    )
                    .unwrap(),
            );
        }
        new_samples[sample] = start.elapsed();
        eprintln!(
            "radial hot-path sample {}: old={:?} cached={:?}",
            sample + 1,
            old_samples[sample],
            new_samples[sample]
        );
    }

    let old_median = median(&mut old_samples);
    let new_median = median(&mut new_samples);
    let ratio = new_median.as_secs_f64() / old_median.as_secs_f64();
    eprintln!("radial hot-path medians: old={old_median:?} cached={new_median:?} ratio={ratio:.3}");
    assert_eq!(cache.len(), 1, "cache hits must not allocate entries");
    assert_eq!(cache.radial_build_count(), 1, "cache hits must not rebuild");
    assert!(
        ratio <= 1.5,
        "cached radial median ratio {ratio:.3} exceeds 1.5×"
    );
}
