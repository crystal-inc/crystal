//! Layer blur: one `save_layer` per visible layer-blur effect (σ = radius/2),
//! wrapping the node's whole painting scope. BackgroundBlur is a different
//! mechanic and lives in `backdrop.rs`: its layer carries a BACKDROP filter, so
//! it blurs what is already on the surface beneath the node rather than the
//! node itself.

use skia_safe::{
    canvas::SaveLayerRec, image_filters, BlurStyle, Canvas, FilterMode, ImageFilter, MaskFilter,
    Matrix, Paint, Path, Rect,
};

use crate::scene::paint_data::{BlendMode, EffectKind, Paint as PaintData};
use crate::scene::shape::{Kind, Shape};

use super::shadow_sigma;

// Skia clamps mask blur at 128 and image blur at 532 device pixels. Evaluate a
// wide Gaussian on a proportionally reduced input so its effective sigma stays
// below the image-filter limit without growing work quadratically with zoom.
const MASK_MAX_DEVICE_SIGMA: f32 = 128.0;
const IMAGE_MAX_DEVICE_SIGMA: f32 = 400.0;

#[cfg(feature = "blood")]
unsafe extern "C" {
    fn crystal_paint_gaussian_downscale(device_sigma: f32, sx: f32, sy: f32, max_sigma: f32)
        -> f32;
}

fn transformed_sigma(canvas: &Canvas, [sx, sy]: [f32; 2]) -> f32 {
    let matrix = canvas.local_to_device_as_3x3();
    matrix
        .map_vector((sx, 0.0))
        .length()
        .max(matrix.map_vector((0.0, sy)).length())
}

/// A Gaussian of `input` (the drawn source when `None`) at any device sigma.
pub(super) fn gaussian_image_filter(
    canvas: &Canvas,
    sigma: [f32; 2],
    input: impl Into<Option<ImageFilter>>,
) -> Option<ImageFilter> {
    let device_sigma = transformed_sigma(canvas, sigma);
    let [sx, sy] = sigma;
    // The two matrix filters cancel in document space. Between them Skia
    // filters fewer pixels with sigma/downscale; the reconstructed Gaussian
    // retains the authored width. Power-of-two reduction keeps the sampling
    // lattice predictable across neighboring tiles.
    #[cfg(not(feature = "blood"))]
    let downscale = {
        if !device_sigma.is_finite() || sigma.iter().any(|s| !s.is_finite() || *s <= 0.0) {
            return None;
        }
        if device_sigma <= IMAGE_MAX_DEVICE_SIGMA {
            return image_filters::blur((sx, sy), None, input, None);
        }
        2.0_f32.powf((device_sigma / IMAGE_MAX_DEVICE_SIGMA).log2().ceil())
    };
    #[cfg(feature = "blood")]
    let downscale = {
        // SAFETY: this export accepts only scalar values.
        let scale = crate::blood::checked(|| unsafe {
            crystal_paint_gaussian_downscale(device_sigma, sx, sy, IMAGE_MAX_DEVICE_SIGMA)
        });
        if scale == 0.0 {
            return None;
        }
        if scale == 1.0 {
            return image_filters::blur((sx, sy), None, input, None);
        }
        scale
    };
    let reduced = image_filters::matrix_transform(
        &Matrix::scale((1.0 / downscale, 1.0 / downscale)),
        FilterMode::Linear,
        input,
    )?;
    let blurred = image_filters::blur((sx / downscale, sy / downscale), None, reduced, None)?;
    image_filters::matrix_transform(
        &Matrix::scale((downscale, downscale)),
        FilterMode::Linear,
        blurred,
    )
}

/// Whether a mask blur keeps its authored width here. Skia clamps a wider one
/// silently, so it would shrink in the document as tiles re-bake at a higher zoom.
pub(super) fn mask_holds_sigma(canvas: &Canvas, sigma: f32) -> bool {
    transformed_sigma(canvas, [sigma; 2]) <= MASK_MAX_DEVICE_SIGMA
}

/// Blur a solid drawing with the analytic mask, or past its limit with the
/// image filter.
pub(super) fn apply_mask_blur(canvas: &Canvas, paint: &mut Paint, sigma: f32) {
    if mask_holds_sigma(canvas, sigma) {
        paint.set_mask_filter(MaskFilter::blur(BlurStyle::Normal, sigma, None));
    } else {
        paint.set_image_filter(gaussian_image_filter(canvas, [sigma; 2], None));
    }
}

/// Keep the analytic mask wherever the backend and device sigma allow it.
pub(crate) fn apply_solid_blur(canvas: &Canvas, path: &Path, paint: &mut Paint, sigma: f32) {
    if crate::platform::RRECT_BLUR_NEEDS_IMAGE_FILTER && path.is_rrect().is_some() {
        paint.set_image_filter(gaussian_image_filter(canvas, [sigma; 2], None));
    } else {
        apply_mask_blur(canvas, paint, sigma);
    }
}

/// LEAF-SOLID LAYER-BLUR FUSION (consumed by the paint walk). For a LEAF whose
/// only drawable is one ordinary solid fill (no strokes, no shadow effects,
/// exactly one visible layer blur) the blur equals a MASK blur of the
/// silhouette times the constant fill color (linearity: blur(c·α) = c·blur(α)). The
/// walk then skips the per-shape `save_layer` (the measured ~250 ms per-layer
/// floor on a dense 480-leaf field) and rides the σ on the fill paint. The
/// fill uses the mask or image filter chosen by `apply_solid_blur`.
/// Shadows are excluded because a layer
/// blur must blur the shadow too; strokes/gradients because coverage-blur ×
/// paint is only exact for a constant color. Returns the authored σ when
/// eligible; `None` keeps the save_layer route.
pub fn fused_leaf_blur_sigma(shape: &Shape, is_container: bool) -> Option<f32> {
    // The fused filter is carried only by draw_shape_fills. Text, images and
    // instances have additional body draws which it cannot filter.
    if is_container
        || !matches!(
            shape.kind,
            Kind::Rect
                | Kind::Frame
                | Kind::Ellipse
                | Kind::Path
                | Kind::Section
                | Kind::Polygon
                | Kind::Star
        )
    {
        return None;
    }
    let mut blur_radius: Option<f32> = None;
    for e in shape.effects.iter().filter(|e| e.visible) {
        // Fusion carries ONE layer blur on the fill paint and nothing else, so
        // any effect the registry marks as blocking it (a shadow that would
        // have to blur too, a frosted backdrop that would stay sharp) sends
        // the node down the layered route instead.
        if crate::render::effects::blocks_blur_fusion(e) {
            return None;
        }
        if e.kind == EffectKind::Blur && e.radius > 0.0 {
            if blur_radius.is_some() {
                return None; // stacked blurs: keep the layered route
            }
            blur_radius = Some(e.radius);
        }
    }
    let radius = blur_radius?;
    if shape.strokes.iter().any(|st| st.visible && st.width > 0.0) {
        return None;
    }
    let mut fills = shape.fills.iter().filter(|fill| fill.visible);
    let fill = fills.next()?;
    // SrcOver includes alpha-dependent products: filtering each fill before
    // compositing is not equivalent to filtering their flattened result. A
    // non-normal fill blend must likewise remain inside the isolated source.
    if fills.next().is_some()
        || fill.blend_mode != BlendMode::Normal
        || !matches!(fill.paint, PaintData::Solid { .. })
    {
        return None;
    }
    // This filter starts at the geometry draw, rather than sampling the
    // already-painted tile. The tile margin must not change its sigma.
    Some(shadow_sigma(radius))
}

/// Push one `save_layer` per visible layer-blur effect of `shape` (σ =
/// radius/2 each, array order = nested order), returning how many layers were
/// pushed so the caller can
/// `restore()` them after painting the node's WHOLE scope (shadows, body,
/// children; see the blur-children note in `paint.rs`). BackgroundBlur takes a
/// different route: its layer carries a backdrop filter, so it reads the tile
/// content already beneath the node (`push_background_blur`) rather than
/// blurring the node's own paint.
///
/// `sigma_cap` (LOCAL units) applies only to scopes still filtered in place.
/// With no detached source, the margin bounds sampling past the tile
/// edge, so σ is capped at margin/3; a giant blur renders slightly tighter
/// but CONTINUOUS instead of seaming at tile boundaries (each side of an edge
/// would otherwise miss different out-of-margin content). `f32::INFINITY` off
/// the tile path (variant snapshots).
///
/// `bounds` (node-LOCAL space, the CTM at this call) bounds the layer
/// allocation: an UNBOUNDED `save_layer` allocates a full-canvas offscreen,
/// on the 768² bleed scratch that made ONE small blurred leaf cost a
/// whole-scratch layer, and a dense field paid it PER SHAPE (measured 91×
/// plain fills; the heavy-mixed effects mule). The caller passes the shape's
/// painted box (box ∪ painted reach) for leaves and clipping frames, their
/// content cannot paint outside it, and `None` for open containers (children
/// may overflow arbitrarily; correctness over the win there).
pub fn push_layer_blurs(
    canvas: &Canvas,
    shape: &Shape,
    sigma_cap: f32,
    bounds: Option<Rect>,
) -> usize {
    let mut pushed = 0;
    for effect in &shape.effects {
        if !effect.visible || effect.kind != EffectKind::Blur || effect.radius <= 0.0 {
            continue; // only a visible, non-zero LAYER blur opens a layer here
        }
        let sigma = shadow_sigma(effect.radius).min(sigma_cap);
        let mut paint = Paint::default();
        paint.set_image_filter(gaussian_image_filter(canvas, [sigma; 2], None));
        let mut rec = SaveLayerRec::default().paint(&paint);
        if let Some(ref b) = bounds {
            rec = rec.bounds(b);
        }
        canvas.save_layer(&rec);
        pushed += 1;
        // Live chain build = re-filter volume (see the drop-shadow note).
        crate::metrics::bump_effect_rebakes(1);
    }
    pushed
}

/// The isolated Gaussian operation at this scope. Stacked operations keep their
/// existing ordered chain until the executor can accept a chain as one program.
pub(crate) fn single_layer_sigma(shape: &Shape) -> Option<f32> {
    let mut sigmas = shape
        .effects
        .iter()
        .filter(|e| e.visible && e.kind == EffectKind::Blur && e.radius > 0.0)
        .map(|e| shadow_sigma(e.radius));
    let sigma = sigmas.next()?;
    if sigmas.next().is_some() || !sigma.is_finite() || sigma <= 0.0 {
        return None;
    }
    Some(sigma)
}
