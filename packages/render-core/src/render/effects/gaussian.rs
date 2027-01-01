//! Gaussian sampling and transient storage planning shared by effect executors.
//! Plans describe filter-space pixels, not document IDs or retained scene state.
//! Platform adapters only allocate resources and execute these stages.

use skia_safe::{canvas::SrcRectConstraint, Canvas, FilterMode, Image, Paint, Rect};

/// Upper bounds before the backend applies its own available memory and
/// dimension limits. Skia draws one cell, Metal may pack a page of them.
pub(crate) const MAX_FILTER_BYTES: usize = 32 * 1024 * 1024;
pub(crate) const MAX_FILTER_EDGE: u32 = 4096;

#[cfg_attr(feature = "blood", repr(C))]
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct Rescale {
    pub size: [u32; 2],
    pub origin: [f32; 2],
    pub scale: [f32; 2],
}

#[derive(Clone, Debug, PartialEq)]
pub(crate) struct GaussianPlan {
    pub input: [u32; 2],
    pub sigma: [f32; 2],
    pub anchor: [f32; 2],
    pub stages: Vec<Rescale>,
}

impl GaussianPlan {
    #[cfg(test)]
    pub fn new(input: [u32; 2], sigma: [f32; 2]) -> Option<Self> {
        Self::build(input, sigma, input.map(|n| n as f32 * 0.5), false)
    }

    /// Keep the sampling lattice attached to the source, not a clipped ROI.
    /// The anchor is expressed relative to the input's top-left pixel.
    pub fn with_anchor(input: [u32; 2], sigma: [f32; 2], anchor: [f32; 2]) -> Option<Self> {
        Self::build(input, sigma, anchor, true)
    }

    #[cfg(not(feature = "blood"))]
    fn build(
        input: [u32; 2],
        sigma: [f32; 2],
        anchor: [f32; 2],
        stable_cell: bool,
    ) -> Option<Self> {
        if anchor.iter().any(|v| !v.is_finite())
            || input.contains(&0)
            || input.iter().any(|&n| n > i32::MAX as u32)
            || sigma.iter().any(|n| !n.is_finite() || *n < 0.0)
        {
            return None;
        }
        let target = sigma.map(|s| if s <= 4.0 { 1.0 } else { 4.0 / s });
        let centers = anchor;
        let mut scale = [1.0_f32; 2];
        let mut stages = Vec::new();
        while scale[0] > target[0] || scale[1] > target[1] {
            let mut origin = [0.0; 2];
            let mut size = input;
            for axis in 0..2 {
                scale[axis] = (scale[axis] * 0.5).max(target[axis]);
                if scale[axis] < 1.0 {
                    let start = -centers[axis] * scale[axis];
                    let end = (input[axis] as f32 - centers[axis]) * scale[axis];
                    origin[axis] = start.floor() - 1.0;
                    let extent = end.ceil() - origin[axis] + 1.0;
                    if !extent.is_finite() || extent > i32::MAX as f32 {
                        return None;
                    }
                    // Atlas cells keep a uniform footprint across different
                    // source anchors. The extra transparent fringe is at most
                    // one reduced pixel beyond the varying clipped extent.
                    size[axis] = if stable_cell {
                        (input[axis] as f32 * scale[axis]).ceil() as u32 + 3
                    } else {
                        extent as u32
                    };
                }
            }
            stages.push(Rescale {
                size,
                origin,
                scale,
            });
        }
        let plan = Self {
            input,
            sigma,
            anchor,
            stages,
        };
        if !plan.output_rect().is_finite() {
            return None;
        }
        Some(plan)
    }

    /// Map a destination pixel center to the preceding stage. Only the first
    /// reduction introduces the source anchor. Later stages already use it.
    #[cfg(not(feature = "blood"))]
    pub fn resample(&self, index: usize) -> ([f32; 2], [f32; 2]) {
        let step = self.stages[index];
        let previous = index.checked_sub(1).map(|i| self.stages[i]);
        let inverse = std::array::from_fn(|i| previous.map_or(1.0, |p| p.scale[i]) / step.scale[i]);
        let offset = std::array::from_fn(|i| {
            step.origin[i] * inverse[i]
                + if index == 0 && step.scale[i] < 1.0 {
                    self.anchor[i]
                } else {
                    0.0
                }
                - previous.map_or(0.0, |p| p.origin[i])
        });
        (inverse, offset)
    }

    pub fn output_sigma(&self) -> [f32; 2] {
        let scale = self.output_scale();
        std::array::from_fn(|i| self.sigma[i] * scale[i])
    }

    /// Same shader, storage layout and coefficients; phase is per source cell.
    pub fn compatible(&self, other: &Self) -> bool {
        self.input == other.input
            && self.sigma == other.sigma
            && self.stages.len() == other.stages.len()
            && self
                .stages
                .iter()
                .zip(&other.stages)
                .all(|(a, b)| a.size == b.size && a.scale == b.scale)
    }

    pub fn output_size(&self) -> [u32; 2] {
        self.stages.last().map_or(self.input, |s| s.size)
    }

    pub fn output_scale(&self) -> [f32; 2] {
        self.stages.last().map_or([1.0; 2], |s| s.scale)
    }

    /// All resources owned by one isolated cell: source, every resample,
    /// separable scratch and immutable output. RGBA8 storage, float accumulation.
    #[cfg(not(feature = "blood"))]
    pub fn cell_bytes(&self) -> Option<usize> {
        let bytes = |[w, h]: [u32; 2]| (w as usize).checked_mul(h as usize)?.checked_mul(4);
        let mut total = bytes(self.input)?;
        for stage in &self.stages {
            total = total.checked_add(bytes(stage.size)?)?;
        }
        total.checked_add(bytes(self.output_size())?.checked_mul(2)?)
    }

    /// Filter-space placement of the reconstructed output, preserving phase
    /// about the source anchor through every progressive reduction.
    #[cfg(not(feature = "blood"))]
    pub fn output_rect(&self) -> skia_safe::Rect {
        let scale = self.output_scale();
        let origin = self.stages.last().map_or([0.0; 2], |s| s.origin);
        let shift = std::array::from_fn::<_, 2, _>(|i| {
            if scale[i] == 1.0 {
                0.0
            } else {
                origin[i] / scale[i] + self.anchor[i]
            }
        });
        let size = self.output_size();
        skia_safe::Rect::from_xywh(
            shift[0],
            shift[1],
            size[0] as f32 / scale[0],
            size[1] as f32 / scale[1],
        )
    }

    /// Reconstruct one isolated result. Strict sampling also keeps neighbours
    /// out of the bilinear footprint when the image is an atlas.
    pub fn draw_output(
        &self,
        canvas: &Canvas,
        image: &Image,
        cell: [u32; 2],
        origin: [f32; 2],
        composition: &Paint,
    ) {
        let [w, h] = self.output_size().map(|n| n as f32);
        let src = Rect::from_xywh(cell[0] as f32 * w, cell[1] as f32 * h, w, h);
        let mut dst = self.output_rect();
        dst.offset((origin[0], origin[1]));
        canvas.draw_image_rect_with_sampling_options(
            image,
            Some((&src, SrcRectConstraint::Strict)),
            dst,
            FilterMode::Linear,
            composition,
        );
    }

    /// Uniform rectangular cells on a bounded atlas page. Unused slots count
    /// against the capacity too; count never changes the filtering algorithm.
    #[cfg(not(feature = "blood"))]
    pub fn page(&self, remaining: usize, byte_limit: usize, dimension_limit: u32) -> Option<Page> {
        let bytes = self.cell_bytes()?;
        let largest = self.stages.iter().fold(self.input, |a, s| {
            [a[0].max(s.size[0]), a[1].max(s.size[1])]
        });
        let max_columns = dimension_limit / largest[0];
        let max_rows = dimension_limit / largest[1];
        let capacity = remaining
            .min(byte_limit / bytes)
            .min((max_columns as usize).checked_mul(max_rows as usize)?);
        if capacity == 0 || max_columns == 0 || max_rows == 0 {
            return None;
        }
        // Avoid unused padded slots: full rows are admitted only when all their
        // cells fit the same byte cap. A final partial row is its own page.
        let columns = (capacity as f64).sqrt().floor().max(1.0) as u32;
        let columns = columns
            .min(max_columns)
            .min(u32::try_from(capacity).unwrap_or(u32::MAX));
        let rows = (capacity / columns as usize).min(max_rows as usize).max(1) as u32;
        let count = columns as usize * rows as usize;
        Some(Page {
            columns,
            rows,
            count,
            bytes: bytes.checked_mul(count)?,
        })
    }
    #[cfg_attr(not(feature = "metal"), allow(dead_code))]
    #[cfg(not(feature = "blood"))]
    pub fn valid_page(&self, page: Page, byte_limit: usize, dimension_limit: u32) -> bool {
        let Some(slots) = (page.columns as usize).checked_mul(page.rows as usize) else {
            return false;
        };
        slots > 0
            && slots == page.count
            && page.bytes <= byte_limit
            && self.cell_bytes().and_then(|b| b.checked_mul(slots)) == Some(page.bytes)
            && std::iter::once(self.input)
                .chain(self.stages.iter().map(|s| s.size))
                .all(|s| {
                    s[0].checked_mul(page.columns)
                        .is_some_and(|n| n <= dimension_limit)
                        && s[1]
                            .checked_mul(page.rows)
                            .is_some_and(|n| n <= dimension_limit)
                })
    }
}

#[cfg_attr(feature = "blood", repr(C))]
#[cfg_attr(feature = "blood", derive(Default))]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct Page {
    pub columns: u32,
    pub rows: u32,
    pub count: usize,
    pub bytes: usize,
}

/// Pair adjacent Gaussian weights so hardware bilinear sampling evaluates
/// both samples once. The reduced sigma stays <=4, bounding uniform storage.
#[cfg_attr(not(feature = "metal"), allow(dead_code))]
#[cfg(not(feature = "blood"))]
pub(crate) fn linear_taps(sigma: f32) -> Vec<[f32; 2]> {
    assert!(sigma.is_finite() && (0.0..=4.0).contains(&sigma));
    if sigma == 0.0 {
        return vec![[0.0, 1.0]];
    }
    let radius = (3.0 * sigma).ceil() as usize;
    let mut full: Vec<_> = (-(radius as i32)..=radius as i32)
        .map(|i| (-(i as f64 / sigma as f64).powi(2) * 0.5).exp() as f32)
        .collect();
    let sum: f32 = full.iter().sum();
    for weight in &mut full {
        *weight /= sum;
    }
    let half_size = radius + 1;
    let half_radius = half_size / 2;
    let mut result = vec![[0.0_f32; 2]; half_size];
    let pair = |a: f32, b: f32| {
        let w = a + b;
        [b / w, w]
    };
    let mut index = radius;
    let mut low_index = half_radius.checked_sub(1);
    if radius & 1 == 1 {
        let [offset, weight] = pair(full[index] * 0.5, full[index + 1]);
        result[half_radius] = [offset, weight];
        if let Some(low) = low_index {
            result[low] = [-offset, weight];
            low_index = low.checked_sub(1);
        }
        index += 1;
    } else {
        result[half_radius] = [0.0, full[index]];
    }
    index += 1;
    for high in (half_radius + 1)..half_size {
        let [offset, weight] = pair(full[index], full[index + 1]);
        let offset = offset + (index as i32 - radius as i32) as f32;
        result[high] = [offset, weight];
        if let Some(low) = low_index {
            result[low] = [-offset, weight];
            low_index = low.checked_sub(1);
        }
        index += 2;
    }
    result
}

#[cfg(feature = "blood")]
#[repr(C)]
struct BloodGaussianOutput {
    x: f32,
    y: f32,
    w: f32,
    h: f32,
}

#[cfg(feature = "blood")]
#[repr(C)]
#[derive(Clone, Copy, Default)]
struct BloodTap {
    offset: f32,
    weight: f32,
}

#[cfg(feature = "blood")]
unsafe extern "C" {
    fn crystal_paint_gaussian_plan(
        w: u32,
        h: u32,
        sigma_x: f32,
        sigma_y: f32,
        x: f32,
        y: f32,
        stable_cell: bool,
        stages: *mut Rescale,
        stages_len: usize,
    ) -> i32;
    fn crystal_paint_gaussian_rect(
        w: u32,
        h: u32,
        x: f32,
        y: f32,
        stages: *const Rescale,
        stages_len: usize,
    ) -> BloodGaussianOutput;
    fn crystal_paint_gaussian_resample(
        index: u64,
        x: f32,
        y: f32,
        stages: *const Rescale,
        stages_len: usize,
    ) -> BloodGaussianOutput;
    fn crystal_paint_gaussian_cell_bytes(
        w: u32,
        h: u32,
        stages: *const Rescale,
        stages_len: usize,
    ) -> u64;
    fn crystal_paint_gaussian_page(
        w: u32,
        h: u32,
        stages: *const Rescale,
        stages_len: usize,
        remaining: usize,
        byte_limit: usize,
        dimension_limit: u32,
        page: *mut Page,
    ) -> bool;
    fn crystal_paint_gaussian_valid_page(
        w: u32,
        h: u32,
        stages: *const Rescale,
        stages_len: usize,
        page: *const Page,
        byte_limit: usize,
        dimension_limit: u32,
    ) -> bool;
    fn crystal_paint_gaussian_taps(sigma: f32, result: *mut BloodTap, result_len: usize) -> u64;
}

#[cfg(feature = "blood")]
impl GaussianPlan {
    fn build(
        input: [u32; 2],
        sigma: [f32; 2],
        anchor: [f32; 2],
        stable_cell: bool,
    ) -> Option<Self> {
        // Even 4 / f32::MAX is reached within 128 halvings from 1.
        let empty = Rescale {
            size: [0; 2],
            origin: [0.0; 2],
            scale: [0.0; 2],
        };
        let mut stages = [empty; 128];
        // SAFETY: stages is an exclusive, initialized output of the stated length.
        let count = crate::blood::checked(|| unsafe {
            crystal_paint_gaussian_plan(
                input[0],
                input[1],
                sigma[0],
                sigma[1],
                anchor[0],
                anchor[1],
                stable_cell,
                stages.as_mut_ptr(),
                stages.len(),
            )
        });
        (count >= 0).then(|| Self {
            input,
            sigma,
            anchor,
            stages: stages[..count as usize].to_vec(),
        })
    }

    pub fn resample(&self, index: usize) -> ([f32; 2], [f32; 2]) {
        // SAFETY: the live read-only stage slice spans its stated length.
        let plan = crate::blood::checked(|| unsafe {
            crystal_paint_gaussian_resample(
                index as u64,
                self.anchor[0],
                self.anchor[1],
                self.stages.as_ptr(),
                self.stages.len(),
            )
        });
        ([plan.x, plan.y], [plan.w, plan.h])
    }

    pub fn cell_bytes(&self) -> Option<usize> {
        // SAFETY: the live read-only stage slice spans its stated length.
        let bytes = crate::blood::checked(|| unsafe {
            crystal_paint_gaussian_cell_bytes(
                self.input[0],
                self.input[1],
                self.stages.as_ptr(),
                self.stages.len(),
            )
        });
        (bytes != 0).then_some(bytes as usize)
    }

    pub fn output_rect(&self) -> Rect {
        // SAFETY: the live read-only stage slice spans its stated length.
        let output = crate::blood::checked(|| unsafe {
            crystal_paint_gaussian_rect(
                self.input[0],
                self.input[1],
                self.anchor[0],
                self.anchor[1],
                self.stages.as_ptr(),
                self.stages.len(),
            )
        });
        Rect::from_xywh(output.x, output.y, output.w, output.h)
    }

    pub fn page(&self, remaining: usize, byte_limit: usize, dimension_limit: u32) -> Option<Page> {
        let mut page = Page::default();
        // SAFETY: stages is read-only and page is an exclusive initialized output.
        let present = crate::blood::checked(|| unsafe {
            crystal_paint_gaussian_page(
                self.input[0],
                self.input[1],
                self.stages.as_ptr(),
                self.stages.len(),
                remaining,
                byte_limit,
                dimension_limit,
                &mut page,
            )
        });
        present.then_some(page)
    }

    #[cfg_attr(not(feature = "metal"), allow(dead_code))]
    pub fn valid_page(&self, page: Page, byte_limit: usize, dimension_limit: u32) -> bool {
        // SAFETY: both inputs are live, read-only and span their stated lengths.
        crate::blood::checked(|| unsafe {
            crystal_paint_gaussian_valid_page(
                self.input[0],
                self.input[1],
                self.stages.as_ptr(),
                self.stages.len(),
                &page,
                byte_limit,
                dimension_limit,
            )
        })
    }
}

#[cfg(feature = "blood")]
#[cfg_attr(not(feature = "metal"), allow(dead_code))]
pub(crate) fn linear_taps(sigma: f32) -> Vec<[f32; 2]> {
    assert!(sigma.is_finite() && (0.0..=4.0).contains(&sigma));
    let mut result = [BloodTap::default(); 13];
    // SAFETY: the exclusive output spans its stated length, sufficient for sigma <= 4.
    let count = crate::blood::checked(|| unsafe {
        crystal_paint_gaussian_taps(sigma, result.as_mut_ptr(), result.len())
    });
    result[..count as usize]
        .iter()
        .map(|tap| [tap.offset, tap.weight])
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn invalid_geometry_and_sigma_cannot_reach_an_adapter() {
        for size in [[0, 32], [32, 0], [u32::MAX, 1]] {
            assert!(GaussianPlan::new(size, [1.0; 2]).is_none());
        }
        for sigma in [f32::NAN, f32::INFINITY, -1.0] {
            assert!(GaussianPlan::new([32; 2], [sigma, 1.0]).is_none());
        }
    }

    #[test]
    fn zero_axis_keeps_exact_input_phase_and_identity() {
        let plan = GaussianPlan::new([31, 129], [0.0, 64.0]).unwrap();
        assert!(plan
            .stages
            .iter()
            .all(|s| s.size[0] == 31 && s.scale[0] == 1.0 && s.origin[0] == 0.0));
        assert_eq!(plan.output_rect().left, 0.0);
        assert_eq!(plan.output_rect().width(), 31.0);
        let identity = GaussianPlan::new([31, 129], [0.0; 2]).unwrap();
        assert!(identity.stages.is_empty());
        assert_eq!(
            identity.output_rect(),
            skia_safe::Rect::from_wh(31.0, 129.0)
        );
    }

    #[test]
    fn all_admitted_pages_respect_bytes_and_texture_dimensions() {
        for size in [
            [1, 1],
            [1, 129],
            [31, 129],
            [229, 229],
            [529, 529],
            [4096, 17],
        ] {
            for count in [1, 2, 100, 10_000] {
                let plan = GaussianPlan::new(size, [64.0, 14.0]).unwrap();
                let cap = 8 * 1024 * 1024;
                let mut remaining = count;
                while remaining > 0 {
                    let p = plan.page(remaining, cap, 4096).unwrap();
                    assert!(p.count > 0 && p.count <= remaining);
                    assert!(p.bytes <= cap);
                    assert!(plan.valid_page(p, cap, 4096));
                    for dimensions in
                        std::iter::once(plan.input).chain(plan.stages.iter().map(|s| s.size))
                    {
                        assert!(
                            p.columns * dimensions[0] <= 4096 && p.rows * dimensions[1] <= 4096
                        );
                    }
                    remaining -= p.count;
                }
            }
        }
        let p = GaussianPlan::new([529; 2], [64.0; 2]).unwrap();
        assert!(p.page(1, p.cell_bytes().unwrap() - 1, 4096).is_none());
        assert!(p.page(1, usize::MAX, 528).is_none());
    }

    #[test]
    fn bilinear_taps_preserve_unit_mass_symmetry_and_finite_values() {
        for sigma in [
            0.0_f32,
            f32::MIN_POSITIVE,
            f32::from_bits(1),
            0.01,
            0.75,
            2.0,
            4.0,
        ] {
            let taps = linear_taps(sigma);
            assert!(taps.iter().flatten().all(|x| x.is_finite()));
            assert!((taps.iter().map(|t| t[1]).sum::<f32>() - 1.0).abs() < 0.00001);
            for (a, b) in taps.iter().zip(taps.iter().rev()) {
                assert!((a[0] + b[0]).abs() < 0.00001);
                assert!((a[1] - b[1]).abs() < 0.00001);
            }
        }
    }
}
