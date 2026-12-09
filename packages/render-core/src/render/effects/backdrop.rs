//! Background blur — the frosted-glass layer a node pushes over the content
//! already painted beneath it. Unlike the other effects in this module it is not
//! a function of the node's own pixels: it reads what is UNDER the node. The
//! paint walk gives it exactly that for free, because it reaches a node only
//! after everything behind it is on the surface.

use skia_safe::{canvas::SaveLayerRec, image_filters, Canvas, ClipOp, TileMode};

use crate::render::geometry::silhouette;
use crate::scene::modifiers::EffectiveLocal;
use crate::scene::paint_data::EffectKind;
use crate::scene::shape::Shape;

use super::shadow_sigma;

// ── BACKGROUND BLUR ───────────────────────────────────────────────────────────
//
// A backdrop filter blurs the COMPOSITED CONTENT BENEATH the node and draws the
// node's own translucent body over the result. The paint walk already visits
// nodes in paint order, so at the moment it reaches a backdrop node the tile
// surface holds precisely what is behind it — the blur input is simply there.
//
// So this is an ordinary in-tile effect, pushed like the layer-blur layers next
// to it: clip to the node's silhouette, `save_layer` with a backdrop blur image
// filter, paint the body into that layer, restore. Being ordinary tile content
// is what makes it behave: it is baked into the tile texture, invalidated by the
// same dirty-tile bookkeeping as every other effect, and rendered identically by
// a tile paint and an offscreen export — both of which hold the content behind
// the node. A variant snapshot does NOT: it is an isolated surface with nothing
// behind it, which is why a variant whose subtree carries this effect is kept off
// the snapshot path entirely (`SnapshotFidelity::RequiresLiveBackdrop`).
//
// PAINT ORDER. Drop shadows stay OUTSIDE the layer (a shadow is cast onto the
// backdrop, and clipping it to the silhouette would erase it). Children stay
// outside too, so a frosted frame's children sit sharp on top of the frost
// rather than being blurred by their own parent.
//
// σ = radius / 2 — the SAME mapping the other blurs use (`shadow_sigma`) — and
// capped by the caller's tile bleed margin exactly like a layer blur, so the
// blur can never sample past the content the tile actually baked. That bound is
// the one real limitation: a σ wide enough to reach beyond the bleed margin
// samples the clamped edge instead of the true neighbouring content. It is the
// same trade the layer-blur path already makes, and it degrades continuously
// rather than seaming at the tile boundary.

/// The largest visible `backgroundBlur` radius on `shape`, or `None` if it has
/// no visible backgroundBlur effect. Mirrors the "widest blur wins" rule the
/// layer-blur path uses implicitly.
fn max_visible_background_blur_radius(shape: &Shape) -> Option<f32> {
    shape
        .effects
        .iter()
        .filter(|e| e.visible && e.kind == EffectKind::BackgroundBlur && e.radius > 0.0)
        .map(|e| e.radius)
        .fold(None, |acc, r| Some(acc.map_or(r, |a: f32| a.max(r))))
}

/// Push the frosted-glass layer for `shape`'s visible backgroundBlur and return
/// how many canvas saves the caller must restore (0 when the node has none).
///
/// Call it AFTER the node's drop shadows and BEFORE its body; restore before
/// walking children. `sigma_cap` is the caller's local-space blur cap (the tile
/// bleed margin), shared with the layer-blur path.
pub fn push_background_blur(
    canvas: &Canvas,
    shape: &Shape,
    eff: &EffectiveLocal,
    sigma_cap: f32,
) -> usize {
    let Some(radius) = max_visible_background_blur_radius(shape) else {
        return 0;
    };
    // No fillable silhouette (e.g. a line) — nothing to frost.
    let Some(path) = silhouette(shape, eff) else {
        return 0;
    };
    let sigma = shadow_sigma(radius).min(sigma_cap);
    // A non-finite cap (or radius) must not reach Skia as a blur σ.
    if !sigma.is_finite() || sigma <= 0.0 {
        return 0;
    }
    let Some(blur) = image_filters::blur((sigma, sigma), None, None, None) else {
        return 0; // filter failed to build — paint the plain body rather than wrong pixels
    };

    canvas.save();
    canvas.clip_path(&path, ClipOp::Intersect, true);
    // A `backdrop` filter implies INIT_WITH_PREVIOUS: the layer starts as the
    // surface content already beneath the node, blurred, inside the clip. Mirror
    // tiling gives cleaner clip edges than the default clamp (no smeared border).
    let bounds = *path.bounds();
    let rec = SaveLayerRec::default()
        .bounds(&bounds)
        .backdrop(&blur)
        .backdrop_tile_mode(TileMode::Mirror);
    canvas.save_layer(&rec);
    // A filtered re-bake, counted like every other one so the diagnostic does not
    // read ~0 on a scene doing real filter work.
    crate::metrics::bump_effect_rebakes(1);
    2
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::scene::paint_data::{BlendMode, Effect};
    use crate::scene::shape::Kind;

    fn background_blur(radius: f32) -> Effect {
        Effect {
            program: None,
            kind: EffectKind::BackgroundBlur,
            blend_mode: BlendMode::Normal,
            visible: true,
            rgba: 0,
            offset: (0.0, 0.0),
            radius,
            spread: 0.0,
        }
    }

    #[test]
    fn max_visible_background_blur_radius_picks_widest_visible() {
        let mut s = Shape {
            id: 1,
            kind: Kind::Rect,
            w: 10.0,
            h: 10.0,
            ..Shape::default()
        };
        assert_eq!(
            max_visible_background_blur_radius(&s),
            None,
            "no effect → None"
        );
        s.effects = vec![Effect {
            program: None,
            kind: EffectKind::Blur,
            blend_mode: BlendMode::Normal,
            visible: true,
            rgba: 0,
            offset: (0.0, 0.0),
            radius: 4.0,
            spread: 0.0,
        }];
        assert_eq!(
            max_visible_background_blur_radius(&s),
            None,
            "layer blur is not backgroundBlur"
        );
        let mut hidden = background_blur(20.0);
        hidden.visible = false;
        s.effects = vec![hidden, background_blur(8.0), background_blur(12.0)];
        assert_eq!(
            max_visible_background_blur_radius(&s),
            Some(12.0),
            "widest VISIBLE backgroundBlur wins; hidden ignored",
        );
        s.effects = vec![Effect {
            program: None,
            kind: EffectKind::DropShadow,
            blend_mode: BlendMode::Normal,
            visible: true,
            rgba: 0x000000FF,
            offset: (0.0, 0.0),
            radius: 4.0,
            spread: 0.0,
        }];
        assert_eq!(
            max_visible_background_blur_radius(&s),
            None,
            "a shadow-only node has no backgroundBlur radius",
        );
    }
}
