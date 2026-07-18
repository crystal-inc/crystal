//! Inner shadows (C.2): the SVG-filter chain (blurred+offset source-alpha
//! copy → SrcOut inverse tint → optional dilate choke → SrcIn clip), painted
//! OVER the body. See the `effects` module doc for the full chain provenance.

use skia_safe::{
    color_filters, image_filters, BlendMode as SkBlendMode, Canvas, Color, Color4f, ImageFilter,
    Paint,
};

use crate::render::geometry::silhouette;
use crate::render::paints::{apply_user_blend, unpack_color4f};
use crate::scene::modifiers::EffectiveLocal;
use crate::scene::paint_data::EffectKind;
use crate::scene::shape::{Kind, Shape};

use super::shadow_sigma;

/// The SVG-filter chain for ONE inner shadow (see the module INNER
/// SHADOW note): blurred+offset white copy of the source alpha → SrcOut
/// inverse tint with the authored color (× `world_opacity`) → optional
/// dilate choke → SrcIn clip to the source. `None` when any stage of the
/// chain fails to build (paint nothing rather than something wrong).
fn inner_shadow_filter(
    effect: &crate::scene::paint_data::Effect,
    world_opacity: f32,
) -> Option<ImageFilter> {
    let sigma = shadow_sigma(effect.radius);
    // 1. Blurred + offset copy of the SOURCE alpha. White is neutral — the
    //    SrcOut stage reads only this copy's alpha.
    let blurred =
        image_filters::drop_shadow_only(effect.offset, (sigma, sigma), Color::WHITE, None, None, None)?;
    // 2. Inverse-alpha tint: shadow_color × (1 − copy_alpha). The authored
    //    alpha is HONORED here (re-baseline vs TS's hardcoded 0.5), and
    //    world_opacity folds in with float precision (Color4f overload) —
    //    NOT into the source paint alpha (see the module note: SrcOut is
    //    non-linear in source alpha).
    let mut tint = unpack_color4f(effect.rgba);
    tint.a *= world_opacity;
    let tinted = image_filters::color_filter(
        color_filters::blend_with_color_space(tint, None, SkBlendMode::SrcOut)?,
        blurred,
        None,
    )?;
    // 3. Spread = CHOKE: dilating the INVERSE contracts the lit area. Only
    //    positive spread chokes (negative is ignored).
    let choked = if effect.spread > 0.0 {
        image_filters::dilate((effect.spread, effect.spread), tinted, None)?
    } else {
        tinted
    };
    // 4. Clip the result to the source silhouette (dst = source via the None
    //    background): inner shadows never paint outside the shape.
    image_filters::blend(SkBlendMode::SrcIn, None, choked, None)
}

/// Draw every VISIBLE innerShadow of `shape` into `canvas` (whose matrix
/// already carries the tile transform AND the shape's world matrix), in LOCAL
/// space, ON TOP of the body — the caller invokes this AFTER fills/strokes
/// AND after the children walk (TS parity: applyEffects.ts appends each
/// innerShadow container via `addChild`, landing after the graphics and after
/// ClipRegion's childContainer — see the module EFFECT ORDER note). Effects
/// paint in ARRAY order, last one top-most.
///
/// The chain consumes the SOURCE's alpha, so the silhouette is drawn fully
/// OPAQUE (white — the filter replaces its color); `world_opacity` rides on
/// the tint color inside `inner_shadow_filter` instead of the paint alpha.
///
/// GEOMETRY: the B.1 fill silhouette, painted regardless of the fill list
/// (TS parity — applyEffects.ts draws the primitive even on an unfilled
/// shape). Line/arrow skip: their silhouette is an OPEN polyline with no
/// interior (B.5 — fills are suppressed on stroke-only kinds), and the
/// stroke-ring inner shadow is out of v1 scope like the drop-shadow pass's
/// multi-stroke union.
pub fn draw_inner_shadows(
    canvas: &Canvas,
    shape: &Shape,
    eff: &EffectiveLocal,
    world_opacity: f32,
) {
    if matches!(shape.kind, Kind::Line | Kind::Arrow) {
        return;
    }
    if !shape
        .effects
        .iter()
        .any(|e| e.visible && e.kind == EffectKind::InnerShadow)
    {
        return; // cheap skip before building the silhouette
    }
    let Some(path) = silhouette(shape, eff) else {
        return;
    };
    for effect in &shape.effects {
        if !effect.visible || effect.kind != EffectKind::InnerShadow {
            continue;
        }
        let Some(filter) = inner_shadow_filter(effect, world_opacity) else {
            continue;
        };
        let mut paint = Paint::new(Color4f::new(1.0, 1.0, 1.0, 1.0), None);
        paint.set_anti_alias(true);
        apply_user_blend(&mut paint, effect.blend_mode);
        paint.set_image_filter(filter);
        canvas.draw_path(&path, &paint);
        // PAINT BREAKDOWN: one inner-shadow filter pass drawn.
        crate::metrics::with_paint(|p| p.inner_shadows = p.inner_shadows.saturating_add(1));
        // Live chain build = re-filter volume (see the drop-shadow note).
        crate::metrics::bump_effect_rebakes(1);
    }
}
