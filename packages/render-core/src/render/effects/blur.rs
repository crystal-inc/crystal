//! Layer blur: one `save_layer` per visible layer-blur effect (σ = radius/2),
//! wrapping the node's whole painting scope. BackgroundBlur is a different
//! mechanic and lives in `backdrop.rs`: its layer carries a BACKDROP filter, so
//! it blurs what is already on the surface beneath the node rather than the
//! node itself.

use skia_safe::{canvas::SaveLayerRec, image_filters, Canvas, Paint, Rect};

use crate::scene::paint_data::{BlendMode, EffectKind, Paint as PaintData};
use crate::scene::shape::{Kind, Shape};

use super::shadow_sigma;

/// LEAF-SOLID LAYER-BLUR FUSION (consumed by the paint walk). For a LEAF whose
/// only drawable is one ordinary solid fill — no strokes, no shadow effects,
/// exactly one visible layer blur — the blur equals a MASK blur of the
/// silhouette times the constant fill color (linearity: blur(c·α) = c·blur(α)). The
/// walk then skips the per-shape `save_layer` (the measured ~250 ms per-layer
/// floor on a dense 480-leaf field) and rides the σ on the fill paint as a
/// mask filter — where the rect family hits Ganesh's analytic nine-patch,
/// exactly like the mask-filter shadows. Shadows are excluded because a layer
/// blur must blur the shadow too; strokes/gradients because coverage-blur ×
/// paint is only exact for a constant color. Returns the authored σ when
/// eligible; `None` keeps the save_layer route.
pub fn fused_leaf_blur_sigma(shape: &Shape, is_container: bool) -> Option<f32> {
    // The mask filter is carried only by draw_shape_fills. Text, images and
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
        // any effect the registry marks as blocking it — a shadow that would
        // have to blur too, a frosted backdrop that would stay sharp — sends
        // the node down the layered route instead.
        if crate::render::effects::blocks_blur_fusion(e) {
            return None;
        }
        if e.kind == EffectKind::Blur && e.radius > 0.0 {
            if blur_radius.is_some() {
                return None; // stacked blurs — keep the layered route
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
    // This mask is generated from geometry, like a drop shadow. It does not
    // sample the scratch's painted pixels, so the tile input margin must not
    // change its sigma (and therefore its appearance at different zooms).
    Some(shadow_sigma(radius))
}

/// Push one `save_layer` per visible layer-blur effect of `shape` (σ =
/// radius/2 each, array order = nested order), returning how many layers were
/// pushed so the caller can
/// `restore()` them after painting the node's WHOLE scope (shadows, body,
/// children — see the blur-children note in `paint.rs`). BackgroundBlur takes a
/// different route: its layer carries a backdrop filter, so it reads the tile
/// content already beneath the node (`push_background_blur`) rather than
/// blurring the node's own paint.
///
/// `sigma_cap` (LOCAL units) is the Penpot `EFFECT_BLEED_PX` rule: on the tile
/// path the bleed margin bounds how far the blur may SAMPLE past the tile
/// edge, so σ is capped at margin/3 — a giant blur renders slightly tighter
/// but CONTINUOUS instead of seaming at tile boundaries (each side of an edge
/// would otherwise miss different out-of-margin content). `f32::INFINITY` off
/// the tile path (variant snapshots).
///
/// `bounds` (node-LOCAL space, the CTM at this call) bounds the layer
/// allocation: an UNBOUNDED `save_layer` allocates a full-canvas offscreen —
/// on the 768² bleed scratch that made ONE small blurred leaf cost a
/// whole-scratch layer, and a dense field paid it PER SHAPE (measured 91×
/// plain fills; the heavy-mixed effects mule). The caller passes the shape's
/// painted box (box ∪ painted reach) for leaves and clipping frames — their
/// content cannot paint outside it — and `None` for open containers (children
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
        paint.set_image_filter(image_filters::blur((sigma, sigma), None, None, None));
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
pub(crate) fn single_layer_sigma(shape: &Shape, sigma_cap: f32) -> Option<f32> {
    let mut sigmas = shape.effects.iter().filter(|e| e.visible
        && e.kind == EffectKind::Blur && e.radius > 0.0)
        .map(|e| shadow_sigma(e.radius).min(sigma_cap));
    let sigma = sigmas.next()?;
    if sigmas.next().is_some() || !sigma.is_finite() || sigma <= 0.0 { return None; }
    Some(sigma)
}
