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
}

impl CoverageRegion {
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
        let align = |size: f32, limit: i32| -> Option<i32> {
            let px = size as i32;
            px.checked_add(ALLOCATION_STEP - 1)?
                .checked_div(ALLOCATION_STEP)?
                .checked_mul(ALLOCATION_STEP)?
                .min(limit)
                .checked_mul(SUPERSAMPLE)
        };
        Some(Self {
            device,
            allocation: (
                align(device.width(), viewport.0)?,
                align(device.height(), viewport.1)?,
            ),
        })
    }

    fn pixels(&self) -> Option<usize> {
        usize::try_from(self.allocation.0)
            .ok()?
            .checked_mul(usize::try_from(self.allocation.1).ok()?)
    }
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
        // This route is measured on Metal. Web keeps its existing renderer until
        // coverage format/sample quality has been validated on that backend.
        if ctx.backend() != gpu::ganesh::BackendApi::Metal
            || ctx.abandoned()
            || ctx.max_surface_sample_count_for_color_type(ColorType::Alpha8) < SAMPLES
            || region.allocation.0 > ctx.max_render_target_size()
            || region.allocation.1 > ctx.max_render_target_size()
        {
            self.clear();
            draw_strokes(canvas, batches);
            return;
        }
        let reuse = self
            .surface
            .as_ref()
            .is_some_and(|s| (s.width(), s.height()) == region.allocation);
        if !reuse {
            self.clear();
        }
        let copies = batches.iter().filter(|b| !b.path.is_empty()).count();
        // Alpha8 color + stencil use one byte per MSAA sample each. Stencil
        // attachments can be lazy, even on a reused target: always reserve their
        // possible cost. On reuse the color/resolve already belongs to the
        // surface; each subsequent batch can require a copy-on-write resolve.
        let planes = if reuse {
            SAMPLES + copies.saturating_sub(1)
        } else {
            SAMPLES * 2 + copies
        };
        let bytes = region.pixels().and_then(|px| px.checked_mul(planes));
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
                &ImageInfo::new(
                    region.allocation,
                    ColorType::Alpha8,
                    AlphaType::Premul,
                    None,
                ),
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
