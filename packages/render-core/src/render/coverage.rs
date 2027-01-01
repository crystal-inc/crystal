//! Rasterization of ordered, solid-color device-space strokes. Geometry and
//! ordering belong to the caller; this module owns coverage, scratch and fallback.
//! Metal's single-sample target makes large disconnected AA paths fall back to
//! CPU masks. A supersampled MSAA coverage target keeps that work on the GPU.

use crate::budget::VramBudget;
use skia_safe::{
    gpu::{self, Budgeted, SurfaceOrigin},
    AlphaType, BlendMode, Canvas, Color, ColorType, FilterMode, ImageInfo, Paint, PaintStyle, Path,
    Rect, SamplingOptions, StrokeRec, Surface,
};

const SUPERSAMPLE: i32 = 2;
const SAMPLES: usize = 4;
const ALLOCATION_STEP: i32 = 128;
/// How many times larger than its region a mask may stay.
const MASK_SLACK: usize = 4;

#[cfg(not(feature = "blood"))]
fn pixels((w, h): (i32, i32)) -> usize {
    usize::try_from(w).unwrap_or(0) * usize::try_from(h).unwrap_or(0)
}

pub(crate) struct StrokeBatch {
    path: Path,
    paint: Paint,
}

impl StrokeBatch {
    pub(crate) fn new(path: Path, color: Color, width: f32) -> Self {
        let mut paint = Paint::default();
        paint.set_anti_alias(true);
        paint.set_style(PaintStyle::Stroke);
        paint.set_stroke_width(width);
        paint.set_color(color);
        Self { path, paint }
    }
}

pub(crate) fn draw_strokes(canvas: &Canvas, batches: &[StrokeBatch]) {
    for batch in batches {
        if !batch.path.is_empty() {
            // Materialize the stroke before rasterization: Skia's CPU hairline
            // shortcut draws segments separately at <= 1 device px, blending
            // overlapping members more than once. A filled stroke preserves
            // the batch's coverage semantics at every width (as on Metal).
            let mut outline = skia_safe::PathBuilder::new();
            if skia_safe::path_utils::fill_path_with_paint(
                &batch.path,
                &batch.paint,
                &mut outline,
                None,
                None,
            ) {
                let mut fill = batch.paint.clone();
                fill.set_style(PaintStyle::Fill);
                canvas.draw_path(&outline.detach(), &fill);
            } else {
                canvas.draw_path(&batch.path, &batch.paint);
            }
        }
    }
}

struct CoverageRegion {
    device: Rect,
    allocation: (i32, i32),
    /// The allocation of a region that fills the view.
    largest: (i32, i32),
}

impl CoverageRegion {
    #[cfg(not(feature = "blood"))]
    fn for_strokes(batches: &[StrokeBatch], viewport: (i32, i32)) -> Option<Self> {
        let mut bounds: Option<Rect> = None;
        for batch in batches.iter().filter(|b| !b.path.is_empty()) {
            let path_bounds = batch.path.bounds();
            // Derive padding from the SAME paint used below, including its joins
            // and caps. The extra physical pixel covers the AA/filter footprint.
            let padding =
                StrokeRec::inflation_radius_from_paint_and_style(&batch.paint, batch.paint.style())
                    + 1.0;
            let b = Rect::new(
                path_bounds.left - padding,
                path_bounds.top - padding,
                path_bounds.right + padding,
                path_bounds.bottom + padding,
            );
            if !b.is_finite() {
                return None;
            }
            bounds = Some(match bounds {
                None => b,
                Some(a) => Rect::new(
                    a.left.min(b.left),
                    a.top.min(b.top),
                    a.right.max(b.right),
                    a.bottom.max(b.bottom),
                ),
            });
        }
        let b = bounds?;
        let device = Rect::new(
            b.left.floor().max(0.0),
            b.top.floor().max(0.0),
            b.right.ceil().min(viewport.0 as f32),
            b.bottom.ceil().min(viewport.1 as f32),
        );
        if device.is_empty() {
            return None;
        }
        // Always beyond the region on both axes: a mask that ends with it on one
        // of them is read by another shader, and compiling one takes a while.
        let align = |size: f32| -> Option<i32> {
            (size as i32 / ALLOCATION_STEP + 1).checked_mul(ALLOCATION_STEP * SUPERSAMPLE)
        };
        Some(Self {
            device,
            allocation: (align(device.width())?, align(device.height())?),
            largest: (align(viewport.0 as f32)?, align(viewport.1 as f32)?),
        })
    }

    /// The mask to draw this region in, given the one at hand: that one while it
    /// fits and is not far too large. A zoom changes the region with every picture,
    /// so one that has to grow gets room to go on growing.
    #[cfg(not(feature = "blood"))]
    fn mask_size(&self, held: Option<(i32, i32)>) -> (i32, i32) {
        let (w, h) = self.allocation;
        let Some(held) = held else {
            return self.allocation;
        };
        if pixels(held) > MASK_SLACK * pixels(self.allocation) {
            self.allocation
        } else if held.0 >= w && held.1 >= h {
            held
        } else {
            let room = |now: i32, needed: i32, most: i32| {
                now.max(needed).max((needed + needed / 2).min(most))
            };
            (
                room(held.0, w, self.largest.0),
                room(held.1, h, self.largest.1),
            )
        }
    }
}

#[cfg(not(feature = "blood"))]
fn coverage_bytes(size: (i32, i32), copies: usize, reuse: bool) -> Option<usize> {
    let planes = if reuse {
        SAMPLES + copies.saturating_sub(1)
    } else {
        SAMPLES * 2 + copies
    };
    pixels(size).checked_mul(planes)
}

#[cfg(feature = "blood")]
#[repr(C)]
struct BloodCoverageStroke {
    left: f32,
    top: f32,
    right: f32,
    bottom: f32,
    inflation: f32,
}

#[cfg(feature = "blood")]
#[repr(C)]
#[derive(Default)]
struct BloodCoverageRegion {
    device: [f32; 4],
    allocation: [i32; 2],
    largest: [i32; 2],
}

#[cfg(feature = "blood")]
#[repr(C)]
struct BloodCoverageSize {
    w: i32,
    h: i32,
}

#[cfg(feature = "blood")]
unsafe extern "C" {
    fn crystal_paint_coverage_region(
        strokes: *const BloodCoverageStroke,
        strokes_len: usize,
        width: i32,
        height: i32,
        step: i32,
        supersample: i32,
        result: *mut BloodCoverageRegion,
    ) -> bool;
    fn crystal_paint_coverage_size(
        w: i32,
        h: i32,
        max_w: i32,
        max_h: i32,
        held_w: i32,
        held_h: i32,
        has_held: bool,
        slack: u64,
    ) -> BloodCoverageSize;
    fn crystal_paint_coverage_bytes(w: i32, h: i32, samples: u64, copies: u64, reuse: bool) -> u64;
}

#[cfg(feature = "blood")]
impl CoverageRegion {
    fn for_strokes(batches: &[StrokeBatch], (w, h): (i32, i32)) -> Option<Self> {
        let input: Vec<_> = batches
            .iter()
            .filter(|batch| !batch.path.is_empty())
            .map(|batch| {
                let bounds = batch.path.bounds();
                BloodCoverageStroke {
                    left: bounds.left,
                    top: bounds.top,
                    right: bounds.right,
                    bottom: bounds.bottom,
                    inflation: StrokeRec::inflation_radius_from_paint_and_style(
                        &batch.paint,
                        batch.paint.style(),
                    ),
                }
            })
            .collect();
        let mut result = BloodCoverageRegion::default();
        // SAFETY: input and result are initialized and disjoint, and the slice spans its length.
        let present = crate::blood::checked(|| unsafe {
            crystal_paint_coverage_region(
                input.as_ptr(),
                input.len(),
                w,
                h,
                ALLOCATION_STEP,
                SUPERSAMPLE,
                &mut result,
            )
        });
        present.then(|| {
            let [l, t, r, b] = result.device;
            Self {
                device: Rect::new(l, t, r, b),
                allocation: (result.allocation[0], result.allocation[1]),
                largest: (result.largest[0], result.largest[1]),
            }
        })
    }

    fn mask_size(&self, held: Option<(i32, i32)>) -> (i32, i32) {
        let (w, h) = self.allocation;
        let (max_w, max_h) = self.largest;
        let (held_w, held_h) = held.unwrap_or_default();
        // SAFETY: this export accepts only scalar values.
        let size = crate::blood::checked(|| unsafe {
            crystal_paint_coverage_size(
                w,
                h,
                max_w,
                max_h,
                held_w,
                held_h,
                held.is_some(),
                MASK_SLACK as u64,
            )
        });
        (size.w, size.h)
    }
}

#[cfg(feature = "blood")]
fn coverage_bytes((w, h): (i32, i32), copies: usize, reuse: bool) -> Option<usize> {
    // SAFETY: this export accepts only scalar values.
    let bytes = crate::blood::checked(|| unsafe {
        crystal_paint_coverage_bytes(w, h, SAMPLES as u64, copies as u64, reuse)
    });
    (bytes != 0).then_some(bytes as usize)
}

/// Owned by a single RenderState/context, never by a swapchain drawable. There
/// is no retained geometry or cached image: every invocation clears and repaints.
#[derive(Default)]
pub(crate) struct CoverageRasterizer {
    surface: Option<Surface>,
}

impl CoverageRasterizer {
    pub(crate) fn clear(&mut self) {
        self.surface = None;
    }

    #[cfg(test)]
    pub(crate) fn has_surface(&self) -> bool {
        self.surface.is_some()
    }

    /// Draw ordered batches onto an identity-matrix device-space canvas. All
    /// batches take the same route, so allocation failure cannot partly composite
    /// a selection and then draw it a second time through the fallback.
    pub(crate) fn draw(
        &mut self,
        ctx: &mut gpu::DirectContext,
        canvas: &Canvas,
        viewport: (i32, i32),
        budget: VramBudget,
        batches: &[StrokeBatch],
    ) {
        let region = CoverageRegion::for_strokes(batches, viewport);
        let Some(region) = region else {
            self.clear();
            draw_strokes(canvas, batches);
            return;
        };
        let held = self.surface.as_ref().map(|s| (s.width(), s.height()));
        let size = region.mask_size(held);
        // This route is measured on Metal. Web keeps its existing renderer until
        // coverage format/sample quality has been validated on that backend.
        if ctx.backend() != gpu::ganesh::BackendApi::Metal
            || ctx.abandoned()
            || ctx.max_surface_sample_count_for_color_type(ColorType::Alpha8) < SAMPLES
            || size.0 > ctx.max_render_target_size()
            || size.1 > ctx.max_render_target_size()
        {
            self.clear();
            draw_strokes(canvas, batches);
            return;
        }
        let reuse = held == Some(size);
        if !reuse {
            self.clear();
        }
        let copies = batches.iter().filter(|b| !b.path.is_empty()).count();
        // Alpha8 color + stencil use one byte per MSAA sample each. Stencil
        // attachments can be lazy, even on a reused target: always reserve their
        // possible cost. On reuse the color/resolve already belongs to the
        // surface; each subsequent batch can require a copy-on-write resolve.
        let bytes = coverage_bytes(size, copies, reuse);
        let usage = ctx.resource_cache_usage().resource_bytes;
        if !bytes.is_some_and(|bytes| {
            budget.admits_gpu_allocation(usage, ctx.resource_cache_purgeable_bytes(), bytes)
        }) {
            self.clear();
            draw_strokes(canvas, batches);
            return;
        }
        if !reuse {
            self.surface = gpu::surfaces::render_target(
                ctx,
                Budgeted::Yes,
                &ImageInfo::new(size, ColorType::Alpha8, AlphaType::Premul, None),
                Some(SAMPLES),
                SurfaceOrigin::TopLeft,
                None,
                false,
                None,
            );
        }
        let Some(surface) = self.surface.as_mut() else {
            draw_strokes(canvas, batches);
            return;
        };
        let scale = SUPERSAMPLE as f32;
        let source = Rect::from_wh(
            region.device.width() * scale,
            region.device.height() * scale,
        );
        for batch in batches.iter().filter(|b| !b.path.is_empty()) {
            let target = surface.canvas();
            target.clear(Color::TRANSPARENT);
            target.save();
            target.translate((-region.device.left * scale, -region.device.top * scale));
            target.scale((scale, scale));
            let mut coverage_paint = batch.paint.clone();
            coverage_paint.set_color(Color::WHITE);
            target.draw_path(&batch.path, &coverage_paint);
            target.restore();
            let image = surface.image_snapshot();
            let color = batch.paint.color();
            let mut tint = Paint::default();
            // The mask stores geometric coverage only. Apply RGBA exactly once
            // at composition, keeping opacity out of geometry/stencil decisions.
            tint.set_color_filter(skia_safe::color_filters::blend(color, BlendMode::SrcIn));
            canvas.draw_image_rect_with_sampling_options(
                &image,
                Some((&source, skia_safe::canvas::SrcRectConstraint::Strict)),
                region.device,
                SamplingOptions::new(FilterMode::Linear, skia_safe::MipmapMode::None),
                &tint,
            );
        }
    }
}

#[cfg(all(test, feature = "metal", target_os = "macos"))]
#[path = "coverage_tests_metal.rs"]
mod tests_metal;
