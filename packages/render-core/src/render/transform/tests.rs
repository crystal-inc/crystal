use super::*;
use crate::scene::shape::Shape;
use proptest::prelude::*;

// Preserve the original center-pivot composition as an independent oracle.
fn reference(eff: &EffectiveLocal) -> Matrix {
    Matrix::translate((eff.x + eff.w * 0.5, eff.y + eff.h * 0.5))
        * Matrix::rotate_deg(eff.rotation)
        * skew_matrix(eff.skew)
        * Matrix::scale((if eff.flip_horizontal { -1.0 } else { 1.0 }, 1.0))
        * Matrix::translate((-eff.w * 0.5, -eff.h * 0.5))
}

fn same_matrix(actual: Matrix, expected: Matrix) {
    for slot in 0..9 {
        assert!(
            actual[slot].to_bits() == expected[slot].to_bits()
                || (actual[slot].is_nan() && expected[slot].is_nan()),
            "slot {slot}: {:?} != {:?}",
            actual[slot],
            expected[slot]
        );
    }
}

#[test]
fn translation_preserves_center_rounding_and_nonfinite_composition() {
    for (x, y, w, h) in [
        (1.0, -1.0, 1e30, 1e30),
        (-0.0, 0.0, -0.0, 0.0),
        (f32::MAX, -f32::MAX, f32::MAX, -f32::MAX),
        (f32::INFINITY, 1.0, 100.0, 100.0),
        (1.0, f32::NEG_INFINITY, 100.0, 100.0),
        (1.0, 1.0, f32::INFINITY, f32::NAN),
    ] {
        let eff = EffectiveLocal::from_shape(&Shape {
            x,
            y,
            w,
            h,
            ..Default::default()
        });
        same_matrix(local_matrix(&eff), reference(&eff));
    }
    let eff = EffectiveLocal::from_shape(&Shape {
        x: 1.0,
        w: 1e30,
        ..Default::default()
    });
    assert_eq!(
        reference(&eff)[2],
        0.0,
        "the center subtraction rounds away x"
    );
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(4096))]
    #[test]
    fn local_matrix_matches_center_pivot_composition(
        dimensions in any::<[u32; 4]>(),
        rotation in prop_oneof![Just(0_u32), any::<u32>()],
        skew in prop_oneof![Just(0_u32), any::<u32>()],
        flip_horizontal in any::<bool>(),
    ) {
        let [x, y, w, h] = dimensions.map(f32::from_bits);
        let eff = EffectiveLocal::from_shape(&Shape {
            x, y, w, h, rotation: f32::from_bits(rotation),
            skew: f32::from_bits(skew), flip_horizontal, ..Default::default()
        });
        same_matrix(local_matrix(&eff), reference(&eff));
    }
}

#[test]
fn local_matrix_preserves_signed_zero_for_degenerate_boxes() {
    for x in [-1.0, -0.0, 0.0, 1.0] {
        for y in [-1.0, -0.0, 0.0, 1.0] {
            for w in [-2.0, -0.0, 0.0, 2.0] {
                for h in [-2.0, -0.0, 0.0, 2.0] {
                    for rotation in [-0.0, 0.0] {
                        for skew in [-0.0, 0.0] {
                            let eff = EffectiveLocal::from_shape(&Shape {
                                x,
                                y,
                                w,
                                h,
                                rotation,
                                skew,
                                ..Default::default()
                            });
                            same_matrix(local_matrix(&eff), reference(&eff));
                        }
                    }
                }
            }
        }
    }
}

#[test]
fn instance_source_pose_cancellation_matches_normalized_content_with_skew_and_flip() {
    use crate::scene::shapes_pool::{instance_source_pose_base, local_affine};

    for rotation in [0.0, 37.0, 90.0, -73.0] {
        for skew in [0.0, 23.0] {
            for flip_horizontal in [false, true] {
                let eff = EffectiveLocal::from_shape(&Shape {
                    x: 123.5,
                    y: -44.25,
                    w: 100.0,
                    h: 80.0,
                    rotation,
                    skew,
                    flip_horizontal,
                    ..Shape::default()
                });
                let normalized = EffectiveLocal {
                    x: 0.0,
                    y: 0.0,
                    rotation: 0.0,
                    ..eff
                };
                let expected = local_matrix(&normalized);
                let painted = instance_source_pose_base_matrix(&eff) * local_matrix(&eff);
                let resource = instance_source_pose_base(&eff).concat(&local_affine(&eff));
                for (x, y) in [(0.0, 0.0), (100.0, 0.0), (0.0, 80.0), (100.0, 80.0)] {
                    let expected = expected.map_point((x, y));
                    let painted = painted.map_point((x, y));
                    let resource = resource.map_point(x, y);
                    for (actual_x, actual_y) in [(painted.x, painted.y), resource] {
                        assert!((actual_x - expected.x).abs() < 0.001
                            && (actual_y - expected.y).abs() < 0.001,
                            "root pose cancels without losing skew/flip: {eff:?}, {actual_x},{actual_y} != {expected:?}");
                    }
                }
            }
        }
    }
}
