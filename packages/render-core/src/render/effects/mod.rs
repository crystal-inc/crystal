// Effects pass (C.1 + C.2): drop shadows, inner shadows + layer blur, painted
// per node by the tile walk (`render/paint.rs`). Background blur is post-flip
// (design doc C.6) — SILENTLY skipped at the paint site until its task lands.
//
// SIGMA (provenance — anti-Penpot warning): Figma's shadow/blur `radius` maps
// to a Gaussian σ of **radius / 2** — Figma's own SVG export writes
// `feGaussianBlur stdDeviation = radius / 2`. Penpot uses σ = 0.577·r + 0.5
// (their hand-fitted approximation, render-wasm/src/render/shadows.rs) —
// copying Penpot's shadow math FAILS our Figma-parity goldens. Do not "fix"
// this to match Penpot.
//
// SHADOW DRAW APPROACH: each drop shadow paints the SPREAD-ADJUSTED silhouette
// directly, filled with the effect color, with a Gaussian-blur IMAGE FILTER on
// the paint, translated by the effect offset (offset is LOCAL — it rotates
// with the node, like today's PixiJS shadow container). We deliberately do NOT
// use `image_filters::drop_shadow_only`: that renders a shadow OF drawn
// content, which would force drawing the body a second time just to derive the
// shadow — for a solid silhouette the two are pixel-equivalent, and painting
// the silhouette lets D3 swap the geometry under the blur. Skia maps the
// filter through the CTM, so σ in local/world units scales correctly with
// zoom. CropRect: NONE everywhere — the tile's device bounds clip naturally,
// and the `painted_outset` AABB padding (step 1b) guarantees every reached
// tile is scheduled.
//
// SPREAD (decision D3): GEOMETRIC outset for the rect/rrect/squircle/ellipse
// families — the silhouette is rebuilt at (w + 2·spread, h + 2·spread) with
// each corner radius GROWN by `r + spread` where r > 0 (the CSS box-shadow
// rule, which Figma copied; a sharp r = 0 corner stays sharp). The ellipse
// outset is "radius + spread" (a slightly-off true offset curve — conscious
// approximation, matches Figma's own behavior closely enough for parity).
// `image_filters::dilate` / `erode` is ONLY the `path`-kind fallback (no
// closed-form offset exists for arbitrary beziers); a morphological dilate
// produces BOXY corners, which is exactly why the rect family doesn't use it.
//
// STROKE-ONLY SHAPES (re-baseline vs TS — parity matrix §3): a shape with no
// visible fill but visible strokes shadows its STROKE GEOMETRY (Figma is
// "physically based" — the shadow is of what is painted). TS today wrongly
// shadows the filled primitive / bbox (applyEffects.ts `drawShadowShape`'s
// default arm). v1 SIMPLIFICATION: only the WIDEST visible stroke's ring is
// shadowed (Figma composites every stroke's ring; the multi-stroke union is
// deferred), spread thickens the ring width by 2·spread, and arrowheads are
// not part of the shadow geometry.
//
// EFFECT ORDER (TS parity — applyEffects.ts): DROP shadow containers are
// inserted before the main graphics one by one, so they stack in ARRAY order
// with the FIRST effect bottom-most; the body paints on top of all of them.
// INNER shadow containers are `container.addChild(sc)`-APPENDED — after the
// graphics AND after ClipRegion's childContainer (added at shape init) — so
// they paint OVER fills, strokes, and a frame's children, in ARRAY order with
// the LAST effect top-most. The paint walk mirrors both placements.
//
// INNER SHADOW (C.2 — the Figma SVG-filter chain): one image filter per
// effect, applied to the B.1 SILHOUETTE drawn opaque:
//   1. `drop_shadow_only(offset, σ, WHITE)` — blurred + offset copy of the
//      source alpha (white is neutral; only its alpha is read downstream),
//   2. `color_filter(blend(shadow_color, SrcOut))` — inverse-alpha tint:
//      shadow_color × (1 − copy_alpha), the `feComposite arithmetic k2=-1
//      k3=1` of Figma's own SVG export (verified 1:1 against Penpot
//      render-wasm shadows.rs::get_inner_shadow_filter and react-native-skia),
//   3. spread > 0 → `dilate(spread)` — grows the inverse → CHOKES the lit
//      area (positive spread CONTRACTS the un-shadowed interior; on an rrect
//      the lit corners tighten — the inverse of drop-shadow spread). Skia's
//      dilate is a RECT structuring element (Chebyshev ball), accepted as the
//      chain's native behavior. Negative spread is ignored (Penpot parity),
//   4. `blend(SrcIn, None /* dst = source */, chain)` — clip to the source
//      silhouette so nothing paints outside the shape.
// The authored color alpha is HONORED (re-baseline: today's TS hardcodes
// `sg.alpha = 0.5` — a known bug we do NOT mirror). `world_opacity` folds
// into the TINT color (step 2), NOT the source paint alpha — the SrcOut
// inversion is non-linear in source alpha, so a translucent source would
// wrongly tint the deep interior AND double-count opacity at the SrcIn clip.
//
// LAYER BLUR: `radius / 2` σ, wrapped around the node's WHOLE painting scope
// by the paint walk via `save_layer` — see `push_layer_blurs` and the
// blur-children note in `paint.rs`.

mod backdrop;
mod blur;
mod drop_shadow;
mod inner_shadow;
mod reach;

#[cfg(test)]
mod tests;

pub use backdrop::{draw_backdrop_pass, is_backdrop_node};
pub use blur::push_layer_blurs;
pub use drop_shadow::draw_drop_shadows;
pub use inner_shadow::draw_inner_shadows;
pub use reach::painted_outset;

/// Figma's Gaussian σ for a shadow/blur `radius` (see the module SIGMA note —
/// NOT Penpot's 0.577·r + 0.5).
///
/// `#[inline]`: a one-multiply hot helper called per shadow / blur / backdrop —
/// the `mod.rs → concern` split must add ZERO call overhead vs the pre-split
/// in-file version.
#[inline]
fn shadow_sigma(radius: f32) -> f32 {
    radius * 0.5
}
