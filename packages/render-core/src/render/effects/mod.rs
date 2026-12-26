// Effects pass: drop shadows, inner shadows, layer blur and background blur,
// all painted per node by the tile walk (`render/paint.rs`). Every kind is
// ordinary tile content. There is no screen-space pass and no effect that
// paints outside the tile pipeline, so a tile bake, a variant snapshot and an
// offscreen export all resolve effects identically.
//
// SIGMA: Crystal currently stores an authored effect `radius` and maps it to
// Gaussian σ = radius / 2. This is the CSS box-shadow blur-radius convention,
// not the unit of CSS `filter: blur()` or SVG `feGaussianBlur stdDeviation`,
// both of which specify σ directly. Audit the model/import/export convention
// before changing authored values; browser comparisons must match σ, not just
// the displayed number. Do not substitute a hand-fitted radius conversion.
//
// SHADOW DRAW APPROACH: each drop shadow paints the SPREAD-ADJUSTED silhouette
// directly, filled with the effect color, with a Gaussian-blur IMAGE FILTER on
// the paint, translated by the effect offset (offset is LOCAL: it rotates
// with the node). We deliberately do NOT
// use `image_filters::drop_shadow_only`: that renders a shadow OF drawn
// content, which would force drawing the body a second time just to derive the
// shadow, for a solid silhouette the two are pixel-equivalent, and painting
// the silhouette lets D3 swap the geometry under the blur. Skia maps the
// filter through the CTM, so σ in local/world units scales correctly with
// zoom. CropRect: NONE everywhere, the tile's device bounds clip naturally,
// and the `painted_outset` AABB padding (step 1b) guarantees every reached
// tile is scheduled.
//
// SPREAD (decision D3): GEOMETRIC outset for the rect/rrect/squircle/ellipse
// families; the silhouette is rebuilt at (w + 2·spread, h + 2·spread) with
// each corner radius GROWN by `r + spread` where r > 0 (the CSS box-shadow
// rule; a sharp r = 0 corner stays sharp). The ellipse
// outset is "radius + spread" (a slightly-off true offset curve: conscious
// approximation, close enough that the difference doesn't show).
// `image_filters::dilate` / `erode` is ONLY the `path`-kind fallback (no
// closed-form offset exists for arbitrary beziers); a morphological dilate
// produces BOXY corners, which is exactly why the rect family doesn't use it.
//
// STROKE-ONLY SHAPES (re-baseline vs TS: parity matrix §3): a shape with no
// visible fill but visible strokes shadows its STROKE GEOMETRY (physically
// based: the shadow is of what is painted). TS today wrongly
// shadows the filled primitive / bbox (applyEffects.ts `drawShadowShape`'s
// default arm). v1 SIMPLIFICATION: only the WIDEST visible stroke's ring is
// shadowed (full fidelity would composite every stroke's ring; the multi-stroke union is
// deferred), spread thickens the ring width by 2·spread, and arrowheads are
// not part of the shadow geometry.
//
// EFFECT ORDER (TS parity: applyEffects.ts): DROP shadow containers are
// inserted before the main graphics one by one, so they stack in ARRAY order
// with the FIRST effect bottom-most; the body paints on top of all of them.
// INNER shadow containers are `container.addChild(sc)`-APPENDED (after the
// graphics AND after ClipRegion's childContainer (added at shape init)) so
// they paint OVER fills, strokes, and a frame's children, in ARRAY order with
// the LAST effect top-most. The paint walk mirrors both placements.
//
// INNER SHADOW (C.2: the SVG-filter chain): one image filter per
// effect, applied to the B.1 SILHOUETTE drawn opaque:
//   1. `drop_shadow_only(offset, σ, WHITE)`: blurred + offset copy of the
//      source alpha (white is neutral; only its alpha is read downstream),
//   2. `color_filter(blend(shadow_color, SrcOut))` (inverse-alpha tint):
//      shadow_color × (1 − copy_alpha), the `feComposite arithmetic k2=-1
//      k3=1` of the standard SVG export (verified 1:1 against
//      react-native-skia's inner-shadow filter),
//   3. spread > 0 → `dilate(spread)`: grows the inverse → CHOKES the lit
//      area (positive spread CONTRACTS the un-shadowed interior; on an rrect
//      the lit corners tighten: the inverse of drop-shadow spread). Skia's
//      dilate is a RECT structuring element (Chebyshev ball), accepted as the
//      chain's native behavior. Negative spread is ignored,
//   4. `blend(SrcIn, None /* dst = source */, chain)`: clip to the source
//      silhouette so nothing paints outside the shape.
// The authored color alpha is HONORED (re-baseline: today's TS hardcodes
// `sg.alpha = 0.5`; a known bug we do NOT mirror). `world_opacity` folds
// into the TINT color (step 2), NOT the source paint alpha: the SrcOut
// inversion is non-linear in source alpha, so a translucent source would
// wrongly tint the deep interior AND double-count opacity at the SrcIn clip.
//
// LAYER BLUR: `radius / 2` σ, wrapped around the node's WHOLE painting scope
// by the paint walk via `save_layer`; see `push_layer_blurs` and the
// blur-children note in `paint.rs`.
//
// BACKGROUND BLUR: the same σ, but the layer carries a BACKDROP filter, so it
// blurs what is already on the surface beneath the node rather than the node
// itself. Scoped to the body only: pushed after the drop shadows (a shadow is
// cast onto the backdrop) and popped before the children (they sit sharp on top
// of the frost). See `push_background_blur`.

mod apply;
mod backdrop;
mod blur;
mod drop_shadow;
mod gaussian_cdf;
mod inner_shadow;
mod reach;
mod registry;
mod wide_shadow;

#[cfg(test)]
mod tests;

pub use apply::{draw_effects_at, push_effect_layers_at};
pub(crate) use backdrop::{max_visible_background_blur_radius, push_background_blur_with_input};
pub(crate) use blur::apply_solid_blur;
pub use blur::{fused_leaf_blur_sigma, push_layer_blurs};
pub use drop_shadow::draw_drop_shadows;
pub use inner_shadow::draw_inner_shadows;
pub(crate) use inner_shadow::warm_inner_shadow_shaders;
pub use reach::{
    body_painted_outset_per_side, content_outset_per_side, painted_outset, painted_outset_per_side,
    subtree_effect_outset_per_side, subtree_sample_outset_per_side,
};
pub(crate) use reach::{filter_sample_reach, PaintReach};
pub use registry::{
    bakes_into_snapshot, blocks_blur_fusion, claims_bleed_margin, definition_for_kind,
    degrades_in_pdf, hidden_without_shadows, reach_contribution, reads_node_image,
    requires_live_backdrop, requires_pdf_raster, shadows_text_glyphs, wraps_subtree,
    BleedContribution, EffectApplication, EffectDefinition, EffectInput, EffectScope, LodGate,
    PdfEmission, ReachContribution, SnapshotFidelity,
};

/// Gaussian σ for a shadow/blur `radius` (see the module SIGMA note:
/// NOT the 0.577·r + 0.5 approximation).
///
/// `#[inline]`: a one-multiply hot helper called per shadow / blur / backdrop;
/// the `mod.rs → concern` split must add ZERO call overhead vs the pre-split
/// in-file version.
#[inline]
fn shadow_sigma(radius: f32) -> f32 {
    radius * 0.5
}

pub(crate) mod gaussian;
pub(crate) mod gaussian_skia;

pub(crate) mod executor;

pub(crate) use blur::single_layer_sigma;
pub(crate) use wide_shadow::warm_wide_shadow;
