//! Parametric polygon/star silhouettes.
//!
//! This is the Rust twin of `@repo/engine`'s radial kernel. It derives the
//! contour from scene-owned radial parameters and a signed effective box, then
//! routes the resulting `PathData` through the existing Bezier tessellator and
//! path-area LOD weights. No radial-specific simplifier or path protocol exists.
//!
//! The CORNERS on that contour are not this module's: they come from
//! [`super::corner_kernel`], the one construction a rectangle's corners come
//! from too.

#[cfg(not(feature = "blood"))]
use std::f64::consts::PI;

use skia_safe::Path;

use crate::scene::paint_data::{FillRule, PathData, SubPath};
use crate::scene::path_simplify::{compute_effective_areas, SIMPLIFY_MIN_VERTICES};
use crate::scene::shape::RadialShapeData;

#[cfg(feature = "blood")]
use super::corner_kernel::BloodVertex;
#[cfg(not(feature = "blood"))]
use super::corner_kernel::{round_contour_corners, straight_vertex};
use super::paths::bezier_path;

#[cfg(not(feature = "blood"))]
const MIN_POINT_COUNT: u16 = 3;
#[cfg(not(feature = "blood"))]
const MAX_POINT_COUNT: u16 = 60;
#[cfg(not(feature = "blood"))]
const EPSILON: f64 = 1e-9;

/// Canonical auxiliary radial domain shared by path construction and cache
/// keying. Invalid radius/smoothing become zero, radius is non-negative,
/// smoothing is clamped to `[0, 1]`, and either sign of zero becomes `+0.0`.
#[cfg(not(feature = "blood"))]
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
    #[cfg(feature = "blood")]
    let vertices = radial_vertices(radial, width, height, corner_radius, corner_smoothing)?;
    #[cfg(not(feature = "blood"))]
    let vertices = {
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

        if radius <= 0.0 {
            points
                .into_iter()
                .map(|(x, y)| straight_vertex(x, y))
                .collect()
        } else {
            // Every corner asks for the same radius; the kernel decides what each
            // one can actually have from its share of its two adjacent edges.
            let radii = vec![radius; points.len()];
            round_contour_corners(&points, &radii, smoothing)
        }
    };

    let mut sub_path = SubPath::new(true, vertices);
    if sub_path.vertices.len() > SIMPLIFY_MIN_VERTICES {
        sub_path.effective_areas = compute_effective_areas(&sub_path.vertices, true);
    }
    let data = PathData::new(FillRule::NonZero, vec![sub_path]);
    Some(bezier_path(&data, path_area_threshold))
}

#[cfg(not(feature = "blood"))]
fn valid_radial(radial: &RadialShapeData) -> bool {
    (MIN_POINT_COUNT..=MAX_POINT_COUNT).contains(&radial.point_count)
        && radial
            .inner_ratio
            .is_none_or(|ratio| ratio.is_finite() && (0.0..=1.0).contains(&ratio))
}

#[cfg(not(feature = "blood"))]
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

#[cfg(feature = "blood")]
unsafe extern "C" {
    fn crystal_paint_radial_auxiliary(
        radius: f32,
        smoothing: f32,
        out_radius: *mut f32,
        out_smoothing: *mut f32,
    );
    fn crystal_paint_radial(
        point_count: u16,
        is_star: bool,
        inner_ratio: f32,
        width: f32,
        height: f32,
        corner_radius: f32,
        corner_smoothing: f32,
        output: *mut BloodVertex,
        output_len: usize,
    ) -> u64;
}

#[cfg(feature = "blood")]
pub(super) fn normalize_radial_auxiliary(radius: f32, smoothing: f32) -> (f32, f32) {
    let mut out_radius = 0.0;
    let mut out_smoothing = 0.0;
    // SAFETY: the two exclusive out-parameters are initialized and disjoint.
    crate::blood::checked(|| unsafe {
        crystal_paint_radial_auxiliary(radius, smoothing, &mut out_radius, &mut out_smoothing)
    });
    (out_radius, out_smoothing)
}

#[cfg(feature = "blood")]
fn radial_vertices(
    radial: &RadialShapeData,
    width: f32,
    height: f32,
    corner_radius: f32,
    corner_smoothing: f32,
) -> Option<Vec<crate::scene::paint_data::PathVertex>> {
    // Blood validates the wire count before generating up to two corners per
    // point and four vertices per corner.
    let point_capacity = usize::from(radial.point_count.min(60));
    let corners = point_capacity * if radial.inner_ratio.is_some() { 2 } else { 1 };
    let mut output = vec![BloodVertex::default(); corners * 4];
    // SAFETY: the writable buffer is initialized and spans output.len().
    let count = crate::blood::checked(|| unsafe {
        crystal_paint_radial(
            radial.point_count,
            radial.inner_ratio.is_some(),
            radial.inner_ratio.unwrap_or(0.0),
            width,
            height,
            corner_radius,
            corner_smoothing,
            output.as_mut_ptr(),
            output.len(),
        )
    });
    (count != 0).then(|| {
        output[..count as usize]
            .iter()
            .copied()
            .map(Into::into)
            .collect()
    })
}
