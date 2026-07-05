//! Layer blur: one `save_layer` per visible layer-blur effect (σ = radius/2),
//! wrapping the node's whole painting scope. BackgroundBlur is NOT here — it is
//! the screen-space backdrop pass (`backdrop.rs`).

use skia_safe::{canvas::SaveLayerRec, image_filters, Canvas, Paint, Rect};

use crate::scene::paint_data::EffectKind;
use crate::scene::shape::Shape;

use super::shadow_sigma;

/// Push one `save_layer` per visible layer-blur effect of `shape` (σ =
/// radius/2 each, array order = nested order — PixiJS applies its filter list
/// sequentially), returning how many layers were pushed so the caller can
/// `restore()` them after painting the node's WHOLE scope (shadows, body,
/// children — see the blur-children note in `paint.rs`). BackgroundBlur is
/// NOT a per-node tile effect (it reads the composited backdrop beneath the
/// node, which a single tile never holds) — it is painted in the separate
/// SCREEN-SPACE `draw_backdrop_pass` after the tile blit (C.6, see below).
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
            continue; // BackgroundBlur → draw_backdrop_pass (screen-space, C.6)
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
