//! Single-cell execution on the destination's Skia backend. All intermediates
//! are Skia-owned and die with this draw. No readback or external texture.
use super::gaussian::{GaussianPlan, MAX_FILTER_BYTES, MAX_FILTER_EDGE};
use skia_safe::{
    image_filters, AlphaType, Canvas, Color, ColorType, FilterMode, Image, ImageInfo, Matrix,
    Paint, Picture, TileMode,
};

fn raster(canvas: &Canvas, [w, h]: [u32; 2], draw: impl FnOnce(&Canvas)) -> Option<Image> {
    let info = ImageInfo::new(
        (w as i32, h as i32),
        ColorType::RGBA8888,
        AlphaType::Premul,
        None,
    );
    let mut surface = canvas.new_surface(&info, None)?;
    let target = surface.canvas();
    target.clear(Color::TRANSPARENT);
    draw(target);
    // This surface is never written again.
    surface.make_temporary_image()
}

fn reduce(canvas: &Canvas, plan: &GaussianPlan, picture: &Picture) -> Option<Image> {
    let mut image = raster(canvas, plan.input, |target| {
        target.draw_picture(picture, None, None);
    })?;
    for (index, step) in plan.stages.iter().enumerate() {
        // Image shader local matrices map forward. The plan maps the other
        // direction, from destination pixel centers to source coordinates.
        let ([x, y], [dx, dy]) = plan.resample(index);
        let placement = Matrix::scale((1.0 / x, 1.0 / y)) * Matrix::translate((-dx, -dy));
        let shader = image.to_shader(
            (TileMode::Decal, TileMode::Decal),
            FilterMode::Linear,
            &placement,
        )?;
        let mut paint = Paint::default();
        paint.set_shader(shader);
        image = raster(canvas, step.size, |target| {
            target.draw_paint(&paint);
        })?;
    }
    Some(image)
}

fn filter(canvas: &Canvas, plan: &GaussianPlan, picture: &Picture) -> Option<Image> {
    let (bytes, edge) =
        canvas
            .direct_context()
            .map_or((MAX_FILTER_BYTES, MAX_FILTER_EDGE), |ctx| {
                let used = ctx
                    .resource_cache_usage()
                    .resource_bytes
                    .saturating_sub(ctx.resource_cache_purgeable_bytes());
                (
                    MAX_FILTER_BYTES.min(ctx.resource_cache_limit().saturating_sub(used)),
                    MAX_FILTER_EDGE.min(ctx.max_render_target_size().max(0) as u32),
                )
            });
    let output = plan.output_size();
    let input = plan
        .page(1, bytes, edge)
        .and_then(|_| reduce(canvas, plan, picture));
    let input = match input {
        Some(image) => image,
        None => {
            // Under pressure raster directly on the final lattice. This loses
            // progressive antialiasing but preserves the anchor, extent and
            // authored sigma. Charge input, filter scratch and result.
            let [w, h] = output;
            if w.max(h) > edge || (w as usize).checked_mul(h as usize)?.checked_mul(12)? > bytes {
                return None;
            }
            let rect = plan.output_rect();
            let [sx, sy] = plan.output_scale();
            let placement = Matrix::scale((sx, sy)) * Matrix::translate((-rect.left, -rect.top));
            raster(canvas, output, |target| {
                target.draw_picture(picture, Some(&placement), None);
            })?
        }
    };
    let [sx, sy] = plan.output_sigma();
    let mut paint = Paint::default();
    paint.set_image_filter(image_filters::blur((sx, sy), TileMode::Decal, None, None)?);
    raster(canvas, output, |target| {
        target.draw_image(&input, (0.0, 0.0), Some(&paint));
    })
}

/// Composite only after the whole image is ready. If even the smallest cell
/// cannot be allocated, replay the same halo through Skia's ordinary image
/// filter. Its internal layer then replaces the in-place layer the walk would
/// have opened, without re-culling the source or clamping to the tile margin.
pub(crate) fn draw(
    canvas: &Canvas,
    plan: &GaussianPlan,
    picture: &Picture,
    origin: [f32; 2],
    mut composition: Paint,
) -> bool {
    if let Some(image) = filter(canvas, plan, picture) {
        plan.draw_output(canvas, &image, [0, 0], origin, &composition);
    } else {
        let Some(filter) = super::blur::gaussian_image_filter(canvas, plan.sigma, None) else {
            return false;
        };
        composition.set_image_filter(filter);
        canvas.save();
        canvas.translate((origin[0], origin[1]));
        canvas.draw_picture(picture, None, Some(&composition));
        canvas.restore();
    }
    true
}
