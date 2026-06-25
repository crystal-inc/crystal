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

use skia_safe::{
    canvas::SaveLayerRec, color_filters, image_filters, BlendMode as SkBlendMode, Canvas, Color,
    Color4f, ImageFilter, Matrix, Paint, PaintStyle, Path, PathBuilder, PathOp, TileMode,
};

use crate::render::arrows::ARROWHEAD_LENGTH;
use crate::render::geometry::{ellipse_path, rounded_rect_path, silhouette};
use crate::render::paint::Viewport;
use crate::render::paints::unpack_color4f;
use crate::render::strokes::silhouette_is_closed;
use crate::scene::modifiers::{EffectiveLocal, Modifiers};
use crate::scene::paint_data::{ArrowheadKind, EffectKind, StrokePosition};
use crate::scene::shape::{Kind, Shape};
use crate::scene::shapes_pool::{ShapesPool, ROOT_PARENT};

/// Figma's Gaussian σ for a shadow/blur `radius` (see the module SIGMA note —
/// NOT Penpot's 0.577·r + 0.5).
fn shadow_sigma(radius: f32) -> f32 {
    radius * 0.5
}

/// The geometry a drop shadow is cast from, with the D3 spread route decided
/// per kind family.
enum ShadowGeometry {
    /// Spread is baked into the path geometrically (rect/rrect/squircle/
    /// ellipse families + stroke rings).
    Geometric(Path),
    /// `path`-kind fallback: the silhouette plus a morphological spread to
    /// apply as an image filter (dilate when positive, erode when negative).
    Morphology(Path, f32),
}

/// Build the shadow silhouette for one drop shadow (D3 + the stroke-geometry
/// re-baseline). `None` = this shape paints nothing that casts a shadow (or
/// the spread shrank it away).
fn shadow_geometry(shape: &Shape, eff: &EffectiveLocal, spread: f32) -> Option<ShadowGeometry> {
    // Line/arrow suppress fills entirely (B.5 — stroke-only kinds), so any
    // fill data they carry casts nothing.
    let has_visible_fill =
        !matches!(shape.kind, Kind::Line | Kind::Arrow) && shape.fills.iter().any(|f| f.visible);

    if has_visible_fill {
        return match shape.kind {
            // Instance (C.7) is grouped with the rect family for exhaustiveness;
            // it carries no own fills/effects on the wire, so this arm is dead
            // for it (the `has_visible_fill` guard is false).
            Kind::Rect
            | Kind::Frame
            | Kind::Section
            | Kind::Image
            | Kind::Slice
            | Kind::Instance => {
                let w = eff.w + 2.0 * spread;
                let h = eff.h + 2.0 * spread;
                if w <= 0.0 || h <= 0.0 {
                    return None; // negative spread swallowed the whole shape
                }
                // CSS box-shadow corner rule (Figma copied it): rounded
                // corners grow by the spread, sharp corners stay sharp. The
                // grown radii go through the normal Figma per-edge clamp
                // inside `rounded_rect_path`, against the OUTSET box.
                let radii = eff
                    .corner_radius
                    .map(|r| if r > 0.0 { (r + spread).max(0.0) } else { 0.0 });
                let path = rounded_rect_path(w, h, radii, shape.corner_smoothing)
                    .with_offset((-spread, -spread));
                Some(ShadowGeometry::Geometric(path))
            }
            Kind::Ellipse => {
                let w = eff.w + 2.0 * spread;
                let h = eff.h + 2.0 * spread;
                if w <= 0.0 || h <= 0.0 {
                    return None;
                }
                Some(ShadowGeometry::Geometric(
                    ellipse_path(w, h).with_offset((-spread, -spread)),
                ))
            }
            // Arbitrary beziers have no closed-form offset — morphology
            // fallback (the ONLY dilate route, see the module D3 note). Text
            // (phase 5) has no fill silhouette, so `silhouette` returns None and
            // this short-circuits to None — no fill shadow.
            Kind::Path | Kind::Text => Some(ShadowGeometry::Morphology(silhouette(shape, eff)?, spread)),
            Kind::Line | Kind::Arrow => unreachable!("fills suppressed on stroke-only kinds"),
        };
    }

    // No visible fill → shadow the stroke geometry (re-baseline; v1: widest
    // visible stroke only — see the module STROKE-ONLY note).
    let widest = shape
        .strokes
        .iter()
        .filter(|s| s.visible && s.width > 0.0)
        .max_by(|a, b| a.width.total_cmp(&b.width))?;
    let base = silhouette(shape, eff)?;
    // Spread thickens the ring by `spread` on each side (Figma research:
    // stroke ring thickened by 2·spread).
    let ring_width = widest.width + 2.0 * spread;
    if ring_width <= 0.0 {
        return None;
    }
    // Open contours degrade inside/outside to center — same rule as the
    // stroke pass itself (matrix §3).
    let position = if silhouette_is_closed(shape) {
        widest.position
    } else {
        StrokePosition::Center
    };
    let ring = match position {
        StrokePosition::Center => stroke_fill_path(&base, ring_width)?,
        // Same construction as the stroke pass's clip/erase routes, but as
        // path ops so the result is a fillable silhouette: a doubled-width
        // band intersected with (inside) / subtracted by (outside) the body.
        StrokePosition::Inside => {
            stroke_fill_path(&base, 2.0 * ring_width)?.op(&base, PathOp::Intersect)?
        }
        StrokePosition::Outside => {
            stroke_fill_path(&base, 2.0 * ring_width)?.op(&base, PathOp::Difference)?
        }
    };
    Some(ShadowGeometry::Geometric(ring))
}

/// The fill path of `path` stroked at `width` (centered) — Skia's
/// `fill_path_with_paint`. `None` when Skia reports a hairline (nothing
/// fillable at this width).
fn stroke_fill_path(path: &Path, width: f32) -> Option<Path> {
    let mut paint = Paint::default();
    paint.set_style(PaintStyle::Stroke);
    paint.set_stroke_width(width);
    let mut dst = PathBuilder::new();
    skia_safe::path_utils::fill_path_with_paint(path, &paint, &mut dst, None, None)
        .then(|| dst.detach())
}

/// Draw every VISIBLE dropShadow of `shape` into `canvas` (whose matrix
/// already carries the tile transform AND the shape's world matrix), in LOCAL
/// space, UNDER the body — the caller invokes this BEFORE fills/strokes.
/// Shadows paint in ARRAY order, bottom-most first (TS parity — see the
/// module EFFECT ORDER note). InnerShadow paints in its own pass
/// (`draw_inner_shadows`, OVER the body); blur/backgroundBlur are not
/// shadows and are handled elsewhere.
///
/// Opacity chain: shadow alpha = effect color's packed alpha × the
/// accumulated `world_opacity` — the same ancestor chain fills use (TS: the
/// shadow container is a child of the node container, so PixiJS multiplies
/// the node's alpha onto it).
pub fn draw_drop_shadows(canvas: &Canvas, shape: &Shape, eff: &EffectiveLocal, world_opacity: f32) {
    for effect in &shape.effects {
        if !effect.visible || effect.kind != EffectKind::DropShadow {
            continue; // InnerShadow → its own over-body pass; blur kinds are not shadows
        }
        let Some(geometry) = shadow_geometry(shape, eff, effect.spread) else {
            continue;
        };
        let (path, morphology) = match geometry {
            ShadowGeometry::Geometric(p) => (p, None),
            ShadowGeometry::Morphology(p, spread) => {
                let filter = if spread > 0.0 {
                    image_filters::dilate((spread, spread), None, None)
                } else if spread < 0.0 {
                    image_filters::erode((-spread, -spread), None, None)
                } else {
                    None
                };
                (p, filter)
            }
        };

        let mut paint = Paint::new(unpack_color4f(effect.rgba), None);
        paint.set_anti_alias(true);
        paint.set_alpha_f(paint.alpha_f() * world_opacity);
        // Morphology (path-kind spread) runs FIRST, then the Gaussian — the
        // CSS/Figma order (spread expands the silhouette the blur sees).
        let filter = if effect.radius > 0.0 {
            let sigma = shadow_sigma(effect.radius);
            image_filters::blur((sigma, sigma), None, morphology, None)
        } else {
            morphology
        };
        paint.set_image_filter(filter);

        canvas.save();
        canvas.translate(effect.offset);
        canvas.draw_path(&path, &paint);
        canvas.restore();
        // PAINT BREAKDOWN: one drop-shadow filter pass drawn.
        crate::metrics::with_paint(|p| p.drop_shadows = p.drop_shadows.saturating_add(1));
        // METRICS (8d.1): no longer bumped here. `effect_rebakes` now counts ACTUAL
        // snapshot re-BAKES in the effect-leaf cache pre-pass (`engine::bake_effect_
        // leaves`), not every live filter build. A leaf painted live here is either
        // ineligible to cache (container / image / text / over the 4096² cap /
        // gesturing) or a variant-snapshot bake — neither is a cache re-bake, so it
        // must not inflate the counter the cache is measured against.
    }
}

/// The Figma SVG-filter chain for ONE inner shadow (see the module INNER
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
    //    positive spread chokes (Penpot parity — negative is ignored).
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
        paint.set_image_filter(filter);
        canvas.draw_path(&path, &paint);
        // PAINT BREAKDOWN: one inner-shadow filter pass drawn.
        crate::metrics::with_paint(|p| p.inner_shadows = p.inner_shadows.saturating_add(1));
        // METRICS (8d.1): no longer bumped here — see the drop-shadow note above.
        // `effect_rebakes` counts actual snapshot re-bakes, not live filter builds.
    }
}

/// Push one `save_layer` per visible layer-blur effect of `shape` (σ =
/// radius/2 each, array order = nested order — PixiJS applies its filter list
/// sequentially), returning how many layers were pushed so the caller can
/// `restore()` them after painting the node's WHOLE scope (shadows, body,
/// children — see the blur-children note in `paint.rs`). BackgroundBlur is
/// NOT a per-node tile effect (it reads the composited backdrop beneath the
/// node, which a single tile never holds) — it is painted in the separate
/// SCREEN-SPACE `draw_backdrop_pass` after the tile blit (C.6, see below).
pub fn push_layer_blurs(canvas: &Canvas, shape: &Shape) -> usize {
    let mut pushed = 0;
    for effect in &shape.effects {
        if !effect.visible || effect.kind != EffectKind::Blur || effect.radius <= 0.0 {
            continue; // BackgroundBlur → draw_backdrop_pass (screen-space, C.6)
        }
        let sigma = shadow_sigma(effect.radius);
        let mut paint = Paint::default();
        paint.set_image_filter(image_filters::blur((sigma, sigma), None, None, None));
        canvas.save_layer(&SaveLayerRec::default().paint(&paint));
        pushed += 1;
    }
    pushed
}

// ── BACKGROUND BLUR — the screen-space backdrop pass (C.6) ────────────────────
//
// `backgroundBlur` (frosted glass) is categorically different from every other
// effect in this file: drop/inner shadow + layer blur are functions of the NODE
// (its silhouette, fills, strokes), painted per-tile in isolation. A backdrop
// filter reads what is ALREADY PAINTED BENEATH the node — the composited scene,
// which may span many tiles and many other nodes — blurs THAT, then draws the
// node's own (translucent) fill over the blurred result. A single tile surface
// never holds the composited backdrop, so backgroundBlur CANNOT be a per-tile
// effect (the reason it was deferred at phase 4 and skipped by the tile walk).
//
// THE FIX (binding contract: `docs/renderer-v2-backdrop-pass-design.md`): a
// SEPARATE screen-space pass run AFTER `blit_visible` (the screen holds the
// composited tiles) and BEFORE `blit_chrome` / `flush_and_submit`, on the screen
// canvas. For each backdrop node, set the canvas matrix to device × world, clip
// to the node's silhouette, `save_layer` with a backdrop blur image-filter (which
// blurs the pixels already on screen inside the clip), then draw the node's own
// translucent body over the blurred backdrop. This is EXCLUDED from the L2 tile
// cache (there is nothing of the node in any tile), so it does not entangle the
// tile pipeline — the same screen-space slot `blit_chrome` already occupies.
//
// σ = radius / 2 — the SAME Figma mapping the other blurs use (`shadow_sigma`).
//
// v1 SIMPLIFICATIONS (stated honestly, per the design doc §5):
//   * Backdrop nodes are assumed to be ON TOP of the content they frost (the
//     typical frosted-glass overlay: a translucent panel/toolbar over a scene).
//     A backdrop node sitting UNDER other normal nodes will blur the full
//     composited backdrop including content conceptually above it. Full
//     interleaving with normal nodes is deferred past v1.
//   * The pass runs every frame unconditionally (the screen is recomposited each
//     frame), so "anything beneath changed" can never strand a stale panel — no
//     per-node backdrop-dirty bookkeeping in v1.
//   * Drop/inner shadows of a backdrop node are NOT painted in v1 (its tile fill
//     IS skipped — see the wiring in `engine.rs`); the node's fill+stroke body is
//     drawn over the blurred backdrop here.

/// The largest visible `backgroundBlur` radius on `shape`, or `None` if it has
/// no visible backgroundBlur effect (the cheap predicate the backdrop pass gates
/// on). Mirrors the "widest blur wins" rule the layer-blur path uses implicitly.
fn max_visible_background_blur_radius(shape: &Shape) -> Option<f32> {
    shape
        .effects
        .iter()
        .filter(|e| e.visible && e.kind == EffectKind::BackgroundBlur && e.radius > 0.0)
        .map(|e| e.radius)
        .fold(None, |acc, r| Some(acc.map_or(r, |a: f32| a.max(r))))
}

/// Whether `shape` is a backdrop node (has a visible, non-zero `backgroundBlur`)
/// — the membership test the tile walk uses to SKIP painting the node's fill into
/// any tile (it is painted in `draw_backdrop_pass` instead), and the backdrop
/// pass uses to select the nodes to draw.
pub fn is_backdrop_node(shape: &Shape) -> bool {
    max_visible_background_blur_radius(shape).is_some()
}

/// The node-local transform (D10 — the SAME formula as `paint.rs::local_matrix`
/// and `shapes_pool.rs::local_affine`): pivot at the shape's center, position the
/// unrotated top-left, rotation in degrees, flip-h on the shape's own axis.
/// Replicated here (the paint-side `local_matrix` is private) so the backdrop
/// pass composes a node's world matrix without reaching into the scene mirror.
fn backdrop_local_matrix(eff: &EffectiveLocal, flip_horizontal: bool) -> Matrix {
    let flip_x = if flip_horizontal { -1.0 } else { 1.0 };
    Matrix::translate((eff.x + eff.w * 0.5, eff.y + eff.h * 0.5))
        * Matrix::rotate_deg(eff.rotation)
        * Matrix::scale((flip_x, 1.0))
        * Matrix::translate((-eff.w * 0.5, -eff.h * 0.5))
}

/// The composed WORLD matrix of `id` — its parent chain (root-down) × its own
/// local matrix, with each node's gesture overlay folded in via `modifiers`.
/// Mirrors `shapes_pool.rs::parent_world_affine` + `local_affine`, but builds a
/// `skia_safe::Matrix` directly (the screen pass draws with Skia, not the mirror's
/// dep-free `Affine`). A malformed parent cycle is bounded by the same hop cap.
fn backdrop_world_matrix(pool: &ShapesPool, id: u32, modifiers: &Modifiers) -> Option<Matrix> {
    let mut chain: Vec<u32> = Vec::new();
    let mut current = pool.get(id)?;
    chain.push(id);
    let mut hops = 0usize;
    while current.parent != ROOT_PARENT && hops < 10_000 {
        let Some(parent) = pool.get(current.parent) else {
            break; // unknown ancestor (forward reference) — treat as root
        };
        chain.push(parent.id);
        current = parent;
        hops += 1;
    }
    // chain is leaf→root; compose root-down so the nearest ancestor applies last.
    let mut world = Matrix::default();
    for &node_id in chain.iter().rev() {
        let Some(shape) = pool.get(node_id) else {
            continue;
        };
        let eff = modifiers.effective_local(shape);
        world = world * backdrop_local_matrix(&eff, shape.flip_horizontal);
    }
    Some(world)
}

/// Draw one backdrop node's frosted-glass effect onto `canvas` (the SCREEN
/// canvas, whose matrix is identity/device on entry). `device` is the
/// world→screen device CTM (`T(pan_device) · S(factor)`); `world_opacity` is the
/// node's accumulated ancestor opacity (the backdrop pass has no parent-walk for
/// opacity in v1 — the node's own `opacity` rides the body, ancestors are assumed
/// opaque, matching the "panel on top" simplification).
///
/// Sequence (design doc §2): set the canvas matrix to `device × world`, clip to
/// the node's silhouette (rect / rrect / squircle / ellipse — the SAME outline
/// the fills use, so a rounded panel frosts a rounded region), `save_layer` with
/// a backdrop blur image-filter (blurs the screen pixels inside the clip), then
/// draw the node's own body (fills + strokes) over the blurred backdrop. The
/// body MUST be translucent for the effect to show (Figma: fill opacity 1–99%).
fn draw_one_backdrop(
    canvas: &Canvas,
    shape: &Shape,
    eff: &EffectiveLocal,
    world: &Matrix,
    device: &Matrix,
    radius: f32,
    world_opacity: f32,
) {
    let Some(path) = silhouette(shape, eff) else {
        return; // no fillable silhouette (e.g. a line) — nothing to frost
    };
    let sigma = shadow_sigma(radius);
    let Some(blur) = image_filters::blur((sigma, sigma), None, None, None) else {
        return; // blur filter failed to build — paint nothing rather than wrong
    };

    canvas.save();
    // device × world: everything below is in the node's LOCAL space, like the
    // tile paint walk — the silhouette + body geometry are at (0, 0, w, h).
    canvas.concat(device);
    canvas.concat(world);
    canvas.clip_path(&path, skia_safe::ClipOp::Intersect, true);

    // The backdrop blur: a save_layer initialized WITH the prior screen content
    // (the `backdrop` filter implies INIT_WITH_PREVIOUS) and that content blurred
    // inside the clip. Mirror tile-mode gives cleaner clip edges than the default
    // Clamp (no smeared border). The layer's bounds are the silhouette's local
    // bounds — the clip already constrains the blur read.
    let bounds = *path.bounds();
    let rec = SaveLayerRec::default()
        .bounds(&bounds)
        .backdrop(&blur)
        .backdrop_tile_mode(TileMode::Mirror);
    canvas.save_layer(&rec);

    // Draw the node's OWN body over the blurred backdrop: fills (in array order,
    // each with its blend mode) then strokes — the same fills/strokes sequence
    // the tile walk paints, but here over the frosted region. Translucent fills
    // let the blur show through.
    draw_backdrop_body(canvas, shape, eff, world_opacity);

    canvas.restore(); // pop the save_layer (composites the frosted body)
    canvas.restore(); // pop the clip + matrix scope
}

/// Draw a backdrop node's fills (array order, per-fill blend) then strokes over
/// the blurred backdrop, in LOCAL space, at `world_opacity`. Mirrors the tile
/// walk's fill→stroke body sequence; lines/arrows are not backdrop nodes (their
/// silhouette is open), so this only runs for fillable kinds.
fn draw_backdrop_body(canvas: &Canvas, shape: &Shape, eff: &EffectiveLocal, world_opacity: f32) {
    use crate::render::paints::{skia_blend, skia_paint};
    if let Some(path) = silhouette(shape, eff) {
        for fill in shape.fills.iter().filter(|f| f.visible) {
            // flatten_gradients = false: the backdrop pass is far-zoom-rare and
            // wants the true fill (LOD flatten is a tile-walk concern).
            let mut paint = skia_paint(&fill.paint, fill.opacity, eff.w, eff.h, false, true);
            paint.set_blend_mode(skia_blend(fill.blend_mode));
            paint.set_alpha_f(paint.alpha_f() * world_opacity);
            canvas.draw_path(&path, &paint);
        }
    }
    // Backdrop pass is far-zoom-rare + screen-space — always full-fidelity (AA on).
    crate::render::strokes::draw_shape_strokes(canvas, shape, eff, world_opacity, false, true);
}

/// The SCREEN-SPACE backdrop pass (C.6). Walks every backdrop node in `pool` (a
/// node with a visible `backgroundBlur`) in `ids` order and frosts the composited
/// screen beneath it. Run AFTER `blit_visible` (the screen holds the composited
/// tiles) and BEFORE `blit_chrome` / `flush_and_submit`, on the screen canvas.
///
/// `device` = the world→screen device CTM (`T(pan·factor) · S(factor)`) the blit
/// used, so the frosted region lines up with the painted tiles by construction.
/// `ids` is the backdrop-node id list in DOCUMENT order (the caller passes the
/// pool's backdrop bucket sorted, so the v1 "panels on top, in z-order" rule
/// holds). Each node's own `opacity` rides its body; ancestors are assumed opaque
/// (the v1 simplification). A node missing from the pool, invisible, or with a
/// zero-radius/zero-size box is skipped. Returns how many backdrop nodes actually
/// drew (telemetry / test hook).
pub fn draw_backdrop_pass(
    canvas: &Canvas,
    pool: &ShapesPool,
    modifiers: &Modifiers,
    viewport: &Viewport,
    ids: &[u32],
) -> u32 {
    let factor = viewport.factor();
    if factor <= 0.0 {
        return 0;
    }
    // World→screen device CTM: scale by the device factor, then translate by the
    // pan in device pixels (pan is world units × factor — same math as the blit).
    let device = Matrix::translate((viewport.tx * factor, viewport.ty * factor))
        * Matrix::scale((factor, factor));

    let mut drawn = 0u32;
    for &id in ids {
        let Some(shape) = pool.get(id) else {
            continue;
        };
        if !shape.visible {
            continue;
        }
        let Some(radius) = max_visible_background_blur_radius(shape) else {
            continue;
        };
        let eff = modifiers.effective_local(shape);
        if eff.w <= 0.0 || eff.h <= 0.0 {
            continue;
        }
        let Some(world) = backdrop_world_matrix(pool, id, modifiers) else {
            continue;
        };
        draw_one_backdrop(canvas, shape, &eff, &world, &device, radius, shape.opacity);
        drawn += 1;
    }
    drawn
}

/// How far this shape's PAINT reaches outside its transform box, in
/// local/world units (ancestor scale is 1 on the wire). ENGINE PARITY
/// (`bounds.ts getNodeRotatedVisualBounds`): **stroke outset + effect
/// padding, SUMMED** — a stroke-ring shadow reaches
/// `stroke_outset + offset + radius + spread` past the box, so a max of the
/// two categories under-covers it; the engine sums for exactly this reason.
///
/// * **stroke outset** — inside → 0, center → w/2, outside → w, max over
///   visible strokes (engine: `bounds.ts getNodeStrokeOutset`);
/// * **effect padding** — `radius + spread + max(|off.x|, |off.y|)`, max over
///   ALL visible effects, blur included (EXACTLY the engine
///   `getEffectPadding` formula — parity required by matrix §4 / spec §14.7);
/// * **arrowhead reach** — heads draw past the polyline bbox (wings reach
///   `ARROWHEAD_LENGTH` back from the tip at ±30°, lateral ≈ 6: 10·sin 30° =
///   5 off-axis + half the fixed `ARROWHEAD_STROKE_WIDTH` = 2 wing stroke;
///   circle dots r = `ARROWHEAD_LENGTH / 2`), so any present head on a shape
///   with a visible stroke contributes a conservative `ARROWHEAD_LENGTH`.
///   The engine has no arrowhead concept, so this component has no parity
///   anchor — it competes by MAX against the sum: heads are excluded from
///   shadow geometry in v1 (they cast no shadow), so their reach is
///   independent of effects and never needs to stack on the padding.
///
/// This is the ONE shared reach function used by BOTH twins — tile indexing
/// (`wasm_api::update_subtree_tiles`) and the per-tile paint cull
/// (`paint.rs::paint_subtree`) — so the dirty footprint and the painted
/// pixels can't drift apart (closes the KNOWN CULLING GAP, C.1 step 1b).
///
/// KNOWN v1 LIMIT (documented, engine has the same shape): the padding is
/// PER-NODE. A layer blur on a container pads the container's own box only —
/// a child protruding far outside a blurred non-clipping frame can bleed its
/// blur past the padded bounds. Engine parity over completeness.
pub fn painted_outset(shape: &Shape) -> f32 {
    let mut stroke_outset: f32 = 0.0;
    let mut has_paintable_stroke = false;
    for stroke in shape.strokes.iter().filter(|s| s.visible) {
        if stroke.width > 0.0 {
            has_paintable_stroke = true;
        }
        let outset = match stroke.position {
            StrokePosition::Outside => stroke.width,
            StrokePosition::Center => stroke.width * 0.5,
            StrokePosition::Inside => 0.0,
        };
        stroke_outset = stroke_outset.max(outset);
    }

    let mut effect_padding: f32 = 0.0;
    for effect in shape.effects.iter().filter(|e| e.visible) {
        // C.2 DECISION (engine parity): ALL visible effect kinds pad, INCLUDING
        // InnerShadow — the engine's `getEffectPadding` (bounds.ts) iterates
        // every visible effect with no kind filter. An inner shadow never
        // paints OUTSIDE the silhouette (SrcIn-clipped), so this is harmless
        // over-padding: a few extra tiles may be scheduled/cull-passed, but no
        // pixel is missed. We KEEP parity over a micro-optimization so the
        // dirty footprint can't drift from the engine's bounds.
        let offset_reach = effect.offset.0.abs().max(effect.offset.1.abs());
        effect_padding = effect_padding.max(effect.radius + effect.spread + offset_reach);
    }

    // SUM, not max (engine parity — see the doc comment): the shadow of a
    // stroke ring lands `stroke_outset + effect_padding` past the box.
    let mut reach = stroke_outset + effect_padding;

    // Text strokes (B.9) paint a stroked foreground over the glyphs, reaching
    // ~stroke width outside the glyph edges. Fold the max visible stroke width
    // into the reach so a stroked heading's overhang tiles are scheduled dirty
    // (the glyph paint can extend up to stroke.width beyond the transform box
    // on each side). A text stroke isn't a normal `getNodeStrokeOutset` path,
    // so it's an extra reach term maxed against the base (consistent with how
    // arrowhead reach is folded in below).
    let text_stroke_reach = if matches!(shape.kind, Kind::Text) {
        shape
            .strokes
            .iter()
            .filter(|s| s.visible)
            .map(|s| s.width)
            .fold(0.0_f32, f32::max)
    } else {
        0.0
    };
    reach = reach.max(text_stroke_reach);

    if has_paintable_stroke {
        if let Some(points) = &shape.points {
            if points.start_arrowhead != ArrowheadKind::None
                || points.end_arrowhead != ArrowheadKind::None
            {
                reach = reach.max(ARROWHEAD_LENGTH);
            }
        }
    }

    reach
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::render::paint::{paint_tile, Viewport};
    use crate::scene::modifiers::Modifiers;
    use crate::scene::paint_data::{
        BlendMode, Effect, Fill, FillRule, Paint as PaintData, PathData, PathVertex, PointsData,
        Stroke, SubPath, VertexType,
    };
    use crate::scene::shapes_pool::ShapesPool;
    use crate::testing::{assert_image_close, golden_update_requested};
    use skia_safe::{surfaces, Color, EncodedImageFormat, Rect, Surface};
    use std::path::PathBuf;

    const BLACK: u32 = 0x000000FF;
    const RED: u32 = 0xFF0000FF;

    fn solid_fill(rgba: u32) -> Fill {
        Fill {
            visible: true,
            blend_mode: BlendMode::Normal,
            opacity: 1.0,
            paint: PaintData::Solid { rgba },
        }
    }

    fn solid_stroke(rgba: u32, width: f32, position: StrokePosition) -> Stroke {
        Stroke {
            visible: true,
            blend_mode: BlendMode::Normal,
            position,
            opacity: 1.0,
            width,
            paint: PaintData::Solid { rgba },
        }
    }

    fn drop_shadow(rgba: u32, offset: (f32, f32), radius: f32, spread: f32) -> Effect {
        Effect {
            kind: EffectKind::DropShadow,
            visible: true,
            rgba,
            offset,
            radius,
            spread,
        }
    }

    fn layer_blur(radius: f32) -> Effect {
        Effect {
            kind: EffectKind::Blur,
            visible: true,
            rgba: 0,
            offset: (0.0, 0.0),
            radius,
            spread: 0.0,
        }
    }

    fn inner_shadow(rgba: u32, offset: (f32, f32), radius: f32, spread: f32) -> Effect {
        Effect {
            kind: EffectKind::InnerShadow,
            visible: true,
            rgba,
            offset,
            radius,
            spread,
        }
    }

    /// Rasterize ONLY the shape's inner shadows over a fully-opaque body of
    /// `body_rgba` onto a transparent 384² surface, translated to the shape's
    /// world position (local-space contract). The body is drawn first (so the
    /// "inner shadow over the fill" relation is observable), then the inner
    /// shadows — mirroring the paint walk's body → children → inner-shadow
    /// order for a leaf shape.
    fn inner_shadow_over_body_surface(shape: &Shape, body_rgba: u32, world_opacity: f32) -> Surface {
        let mut surface = surfaces::raster_n32_premul((384, 384)).expect("raster surface");
        surface.canvas().clear(Color::TRANSPARENT);
        let eff = EffectiveLocal::from_shape(shape);
        surface.canvas().save();
        surface.canvas().translate((shape.x, shape.y));
        if body_rgba != 0 {
            if let Some(path) = silhouette(shape, &eff) {
                let mut paint = Paint::new(unpack_color4f(body_rgba), None);
                paint.set_anti_alias(true);
                paint.set_alpha_f(paint.alpha_f() * world_opacity);
                surface.canvas().draw_path(&path, &paint);
            }
        }
        draw_inner_shadows(surface.canvas(), shape, &eff, world_opacity);
        surface.canvas().restore();
        surface
    }

    fn filled_rect(x: f32, y: f32, w: f32, h: f32, fill: u32) -> Shape {
        Shape {
            id: 1,
            kind: Kind::Rect,
            x,
            y,
            w,
            h,
            fills: if fill == 0 { vec![] } else { vec![solid_fill(fill)] },
            ..Shape::default()
        }
    }

    /// Rasterize ONLY the shape's drop shadows onto a transparent 384² surface,
    /// translated to the shape's world position (local-space contract:
    /// placement on the canvas matrix, geometry at (0, 0, w, h)).
    fn shadow_surface(shape: &Shape, world_opacity: f32) -> Surface {
        let mut surface = surfaces::raster_n32_premul((384, 384)).expect("raster surface");
        surface.canvas().clear(Color::TRANSPARENT);
        let eff = EffectiveLocal::from_shape(shape);
        surface.canvas().save();
        surface.canvas().translate((shape.x, shape.y));
        draw_drop_shadows(surface.canvas(), shape, &eff, world_opacity);
        surface.canvas().restore();
        surface
    }

    /// Paint one tile of `pool` into a fresh 512² surface.
    fn tile_surface(pool: &ShapesPool, tile: (i32, i32), vp: &Viewport) -> Surface {
        let mut surface = surfaces::raster_n32_premul((512, 512)).expect("raster surface");
        paint_tile(
            surface.canvas(),
            tile,
            pool,
            &Modifiers::new(),
            vp,
            &crate::render::images::EmptyImageProvider,
            &crate::render::instances::EmptyInstanceProvider,
            &crate::text::fonts::FontStore::new(),
            &crate::render::text::EmptyTextLayoutProvider,
            &crate::render::effect_cache::EmptyEffectSnapshotProvider,
            // Seed from the test scale (no hysteresis) — matches the old raw
            // per-tile `scale >= LOD_SHADOWS` check the shadow-LOD tests rely on.
            crate::render::lod::lod_flags_for(vp.scale),
            false, // fast_mode off — full fidelity
            None,
        );
        surface
    }

    fn test_viewport() -> Viewport {
        Viewport {
            tx: 0.0,
            ty: 0.0,
            scale: 1.0,
            dpr: 1.0,
            surface_w: 512.0,
            surface_h: 512.0,
        }
    }

    /// Read one RGBA pixel (unpremultiplied) from the surface.
    fn read_px(surface: &mut Surface, x: i32, y: i32) -> [u8; 4] {
        let image = surface.image_snapshot();
        let info = skia_safe::ImageInfo::new(
            (1, 1),
            skia_safe::ColorType::RGBA8888,
            skia_safe::AlphaType::Unpremul,
            None,
        );
        let mut px = [0u8; 4];
        assert!(image.read_pixels(
            &info,
            &mut px,
            4,
            (x, y),
            skia_safe::image::CachingHint::Allow
        ));
        px
    }

    /// Per-channel closeness (±tol) — blur kernels are device-approximated.
    fn assert_px_close(got: [u8; 4], want: [u8; 4], tol: i16, ctx: &str) {
        for (i, (&g, &w)) in got.iter().zip(want.iter()).enumerate() {
            let d = (g as i16 - w as i16).abs();
            assert!(
                d <= tol,
                "{ctx}: channel {i} differs by {d} (got {got:?}, want {want:?})"
            );
        }
    }

    // ── (a) σ = radius / 2 (Figma) ───────────────────────────────────────

    #[test]
    fn drop_shadow_sigma_is_figma_radius_half_not_penpot() {
        // Rect (100,100) 100×100, black shadow radius 8 → σ = 4, no offset,
        // no spread. The blurred step edge follows the Gaussian CDF:
        // alpha(d outside) = Φ(−d/σ). Probes on the left-edge mid-height
        // profile (the y-factor is ≈ 1 there).
        let mut s = filled_rect(100.0, 100.0, 100.0, 100.0, RED);
        s.effects = vec![drop_shadow(BLACK, (0.0, 0.0), 8.0, 0.0)];
        let mut surface = shadow_surface(&s, 1.0);

        // (99,150): d = 0.5 → Φ(−0.125) = 0.450 → α ≈ 115.
        assert_px_close(read_px(&mut surface, 99, 150), [0, 0, 0, 115], 8, "near edge");
        // (95,150): d = 4.5 → Φ(−1.125) = 0.130 → α ≈ 33. ANTI-PENPOT
        // DISCRIMINATOR: Penpot's σ = 0.577·8 + 0.5 = 5.116 predicts
        // Φ(−0.880) = 0.190 → α ≈ 48 — outside this pin's ±7 band.
        assert_px_close(read_px(&mut surface, 95, 150), [0, 0, 0, 33], 7, "σ = r/2 falloff");
        // (87,150): d = 12.5 ≈ 3.1σ → essentially zero.
        assert_px_close(read_px(&mut surface, 87, 150), [0, 0, 0, 0], 2, "3σ out");
        // Deep inside the silhouette (≫ 3σ from every edge): full shadow.
        assert_px_close(read_px(&mut surface, 150, 150), [0, 0, 0, 255], 2, "core");
    }

    // ── (b) spread (D3): geometric for rect/rrect/ellipse, dilate for path ─

    #[test]
    fn spread_grows_rrect_corners_geometrically_not_boxy() {
        // Rrect (200,200) 100×100 r=10, spread 6, radius 0 (no blur → crisp
        // geometry). D3: shadow silhouette = rect outset by 6 with corner
        // radii 10 + 6 = 16 — TL arc center stays at local (10,10).
        let mut s = filled_rect(200.0, 200.0, 100.0, 100.0, RED);
        s.corner_radius = [10.0; 4];
        s.effects = vec![drop_shadow(BLACK, (0.0, 0.0), 0.0, 6.0)];
        let mut surface = shadow_surface(&s, 1.0);

        // CORNER DISCRIMINATOR (197,197): center local (−2.5,−2.5), distance
        // from the arc center (10,10) = 12.5·√2 ≈ 17.68 > 16 → OUTSIDE the
        // geometric r=16 corner. A morphological dilate (Chebyshev ball)
        // reaches (−3.07,−3.07) on this diagonal → would cover it (boxy
        // corner). Must be exactly empty.
        assert_eq!(read_px(&mut surface, 197, 197), [0, 0, 0, 0], "geometric corner");
        // Mid-edge outset: local x = −2.5 ∈ (−6, 0) → covered.
        assert_px_close(read_px(&mut surface, 197, 250), [0, 0, 0, 255], 2, "edge outset");
        // Past the 6-unit outset: local x = −6.5 → empty.
        assert_eq!(read_px(&mut surface, 193, 250), [0, 0, 0, 0], "past outset");
        // Body region is full shadow (no blur).
        assert_px_close(read_px(&mut surface, 250, 250), [0, 0, 0, 255], 2, "core");
    }

    #[test]
    fn spread_on_ellipse_outsets_the_radius() {
        // 100×100 ellipse (circle r=50, center (150,150)), spread 6 → shadow
        // circle r = 56 (the conscious radius-outset approximation).
        let mut s = filled_rect(100.0, 100.0, 100.0, 100.0, RED);
        s.kind = Kind::Ellipse;
        s.effects = vec![drop_shadow(BLACK, (0.0, 0.0), 0.0, 6.0)];
        let mut surface = shadow_surface(&s, 1.0);

        // Diagonal pixel (190,190): dist = 40.5·√2 ≈ 57.28 > 56 → empty.
        // A dilate would reach 50 + 6·√2 ≈ 58.49 here → covered. A
        // bbox-shaped shadow (TS's polyline/none arm) would cover it too.
        assert_eq!(read_px(&mut surface, 190, 190), [0, 0, 0, 0], "circular outset");
        // Diagonal (188,188): dist ≈ 54.45 ∈ (50, 56) → covered.
        assert_px_close(read_px(&mut surface, 188, 188), [0, 0, 0, 255], 2, "outset ring");
        // Axis probe (95,150): dist ≈ 54.5 < 56 → covered.
        assert_px_close(read_px(&mut surface, 95, 150), [0, 0, 0, 255], 2, "axis outset");
        // Axis probe (93,150): dist ≈ 56.5 > 56 → empty.
        assert_eq!(read_px(&mut surface, 93, 150), [0, 0, 0, 0], "past axis outset");
    }

    #[test]
    fn spread_on_path_kind_falls_back_to_dilate() {
        // `path` kind: no closed-form outset — spread routes through
        // image_filters::dilate (the ONLY dilate route). Closed 60×60 square
        // sub-path at (100,100), spread 6, radius 0.
        let square = SubPath {
            closed: true,
            vertices: [(0.0, 0.0), (60.0, 0.0), (60.0, 60.0), (0.0, 60.0)]
                .iter()
                .map(|&(x, y)| PathVertex {
                    x,
                    y,
                    handle_in: None,
                    handle_out: None,
                    vertex_type: VertexType::Straight,
                })
                .collect(),
            effective_areas: Vec::new(),
        };
        let mut s = filled_rect(100.0, 100.0, 60.0, 60.0, RED);
        s.kind = Kind::Path;
        s.path = Some(PathData {
            fill_rule: FillRule::NonZero,
            sub_paths: vec![square],
        });
        s.effects = vec![drop_shadow(BLACK, (0.0, 0.0), 0.0, 6.0)];
        let mut surface = shadow_surface(&s, 1.0);

        // Mid-edge: 4.5 outside the square, within the 6-unit dilate → covered.
        assert_px_close(read_px(&mut surface, 95, 130), [0, 0, 0, 255], 6, "dilated edge");
        // 7.5 outside → past the dilate radius → empty.
        assert_px_close(read_px(&mut surface, 92, 130), [0, 0, 0, 0], 2, "past dilate");
        // Corner (95,95): Chebyshev (4.5, 4.5) < 6 → covered — documents the
        // BOXY corner the morphological fallback produces (rect-family kinds
        // avoid exactly this via the geometric route).
        assert_px_close(read_px(&mut surface, 95, 95), [0, 0, 0, 255], 6, "boxy corner");
    }

    // ── (c) stroke-only shapes shadow their stroke geometry (re-baseline) ─

    #[test]
    fn stroke_only_shape_shadows_the_stroke_ring_not_the_bbox() {
        // Rect (100,100) 100×100, NO fill, center stroke w=8, shadow offset
        // (20,0), radius 0. The shadow is the translated RING — the interior
        // must stay EMPTY (TS today wrongly fills the whole primitive/bbox;
        // re-baseline, matrix §3).
        let mut s = filled_rect(100.0, 100.0, 100.0, 100.0, 0);
        s.strokes = vec![solid_stroke(0xFFFFFFFF, 8.0, StrokePosition::Center)];
        s.effects = vec![drop_shadow(BLACK, (20.0, 0.0), 0.0, 0.0)];
        let mut surface = shadow_surface(&s, 1.0);

        // Translated left band x ∈ [116, 124].
        assert_px_close(read_px(&mut surface, 118, 150), [0, 0, 0, 255], 2, "ring band");
        // RE-BASELINE DISCRIMINATOR: the translated interior is EMPTY.
        assert_eq!(read_px(&mut surface, 170, 150), [0, 0, 0, 0], "interior empty");
        // Translated right band x ∈ [216, 224].
        assert_px_close(read_px(&mut surface, 218, 150), [0, 0, 0, 255], 2, "right band");
        // Before the band → empty.
        assert_eq!(read_px(&mut surface, 110, 150), [0, 0, 0, 0], "before band");
    }

    #[test]
    fn stroke_only_outside_alignment_ring_excludes_the_interior() {
        // Outside stroke w=8 → ring strictly outside the outline: translated
        // left band x ∈ [112, 120]; just inside the outline → empty.
        let mut s = filled_rect(100.0, 100.0, 100.0, 100.0, 0);
        s.strokes = vec![solid_stroke(0xFFFFFFFF, 8.0, StrokePosition::Outside)];
        s.effects = vec![drop_shadow(BLACK, (20.0, 0.0), 0.0, 0.0)];
        let mut surface = shadow_surface(&s, 1.0);

        assert_px_close(read_px(&mut surface, 114, 150), [0, 0, 0, 255], 2, "outside band");
        assert_eq!(read_px(&mut surface, 122, 150), [0, 0, 0, 0], "inside outline empty");
    }

    #[test]
    fn shadow_alpha_folds_color_alpha_and_world_opacity() {
        // rgba 0x00FF0080 (green, packed α 128/255) × world 0.5 → 0.251 → 64.
        let mut s = filled_rect(100.0, 100.0, 100.0, 100.0, RED);
        s.effects = vec![drop_shadow(0x00FF0080, (0.0, 0.0), 0.0, 0.0)];
        let mut surface = shadow_surface(&s, 0.5);
        assert_px_close(
            read_px(&mut surface, 150, 150),
            [0, 255, 0, 64],
            3,
            "color α × world opacity",
        );
    }

    // ── shadows draw UNDER the body, in effect-array order ───────────────

    #[test]
    fn shadows_paint_under_the_body_in_array_order() {
        // TS parity (applyEffects.ts): each shadow container is inserted
        // before the main graphics — stacking [shadow0, shadow1, body], so
        // the FIRST effect is bottom-most and the body covers both. Red rect
        // with shadow A (blue, offset (120,0)) then B (green, offset (60,0)),
        // radius 0 each.
        let mut pool = ShapesPool::new();
        let mut s = filled_rect(100.0, 100.0, 100.0, 100.0, RED);
        s.effects = vec![
            drop_shadow(0x0000FFFF, (120.0, 0.0), 0.0, 0.0),
            drop_shadow(0x00FF00FF, (60.0, 0.0), 0.0, 0.0),
        ];
        pool.upsert(s);
        let mut surface = tile_surface(&pool, (0, 0), &test_viewport());

        // Overlap of A and B (x ∈ [220,260]): B is LATER in the array → on
        // top of A → green.
        assert_px_close(read_px(&mut surface, 240, 150), [0, 255, 0, 255], 2, "B over A");
        // A-only region (x ∈ (260,320]) → blue.
        assert_px_close(read_px(&mut surface, 280, 150), [0, 0, 255, 255], 2, "A only");
        // B-only region outside the body (x ∈ (200,220)) → green.
        assert_px_close(read_px(&mut surface, 210, 150), [0, 255, 0, 255], 2, "B only");
        // The body paints OVER its shadows.
        assert_px_close(read_px(&mut surface, 150, 150), [255, 0, 0, 255], 2, "body on top");
    }

    // ── (d) layer blur: σ = r/2, wraps the node AND its children ─────────

    #[test]
    fn layer_blur_sigma_is_radius_half() {
        // Red rect, blur radius 8 → σ = 4: same Gaussian-CDF profile as the
        // shadow test, but on the body's own edge.
        let mut pool = ShapesPool::new();
        let mut s = filled_rect(100.0, 100.0, 100.0, 100.0, RED);
        s.effects = vec![layer_blur(8.0)];
        pool.upsert(s);
        let mut surface = tile_surface(&pool, (0, 0), &test_viewport());

        assert_px_close(read_px(&mut surface, 99, 150), [255, 0, 0, 115], 8, "near edge");
        // Anti-Penpot discriminator (see the shadow sigma test): 33 vs 48.
        assert_px_close(read_px(&mut surface, 95, 150), [255, 0, 0, 33], 7, "σ = r/2");
        assert_px_close(read_px(&mut surface, 150, 150), [255, 0, 0, 255], 2, "core");
    }

    #[test]
    fn layer_blur_on_a_container_blurs_its_children() {
        // BLUR-CHILDREN DECISION pin (TS evidence in the paint.rs module
        // note): a frame's blur applies to its children too. Non-clipping
        // frame with blur 8; child rect LOCAL (150,0) → world (250,100),
        // entirely OUTSIDE the frame body — its edge must still blur.
        let mut pool = ShapesPool::new();
        let mut f = filled_rect(100.0, 100.0, 100.0, 100.0, 0);
        f.kind = Kind::Frame;
        f.effects = vec![layer_blur(8.0)];
        pool.upsert(f);
        let mut child = filled_rect(150.0, 0.0, 50.0, 50.0, RED);
        child.id = 2;
        child.parent = 1;
        pool.upsert(child);
        let mut surface = tile_surface(&pool, (0, 0), &test_viewport());

        // 4.5 px past the child's right edge (world 300): a HARD edge (child
        // excluded from the blur layer) would read 0 here; the blurred edge
        // reads Φ(−1.125) ≈ 33.
        assert_px_close(read_px(&mut surface, 304, 125), [255, 0, 0, 33], 8, "child blurred");
        // Child core (≥ 5σ from its edges) stays solid.
        assert_px_close(read_px(&mut surface, 275, 125), [255, 0, 0, 255], 3, "child core");
    }

    // ── (e) LOD: shadows off below LOD_SHADOWS, blur stays ───────────────

    #[test]
    fn lod_drops_shadows_below_threshold_and_keeps_blur() {
        let mut pool = ShapesPool::new();
        // A: shadowed rect — crisp shadow offset (0,40).
        let mut a = filled_rect(100.0, 100.0, 100.0, 100.0, RED);
        a.effects = vec![drop_shadow(BLACK, (0.0, 40.0), 0.0, 0.0)];
        pool.upsert(a);
        // B: blurred rect — radius 40 → σ 20 world.
        let mut b = filled_rect(300.0, 100.0, 100.0, 100.0, RED);
        b.id = 2;
        b.effects = vec![layer_blur(40.0)];
        pool.upsert(b);

        // scale 0.2 < LOD_SHADOWS (0.25): the shadow is SKIPPED…
        let vp = Viewport { scale: 0.2, ..test_viewport() };
        let mut surface = tile_surface(&pool, (0, 0), &vp);
        // Shadow-only region: device y ∈ (40, 48) below the body (20..40).
        assert_eq!(read_px(&mut surface, 30, 44), [0, 0, 0, 0], "shadow off at 0.2");
        // …but the blur STAYS: B device (60,20)-(80,40), σ_dev = 20·0.2 = 4 →
        // 4.5 px left of the edge reads Φ(−1.125) ≈ 33, not 0 (no blur) and
        // not 255.
        assert_px_close(read_px(&mut surface, 55, 30), [255, 0, 0, 33], 8, "blur stays");

        // scale 0.25 == LOD_SHADOWS: strict `<` → shadows are ON again.
        let vp = Viewport { scale: 0.25, ..test_viewport() };
        let mut surface = tile_surface(&pool, (0, 0), &vp);
        // Shadow-only region at 0.25: body (25,25)-(50,50), shadow y ∈ (50,60).
        assert_px_close(read_px(&mut surface, 37, 55), [0, 0, 0, 255], 2, "shadow on at 0.25");
    }

    // ── tile-boundary continuity (CropRect: None + AABB padding) ─────────

    #[test]
    fn shadow_is_continuous_across_a_tile_boundary() {
        // Shadowed rect straddling the x = 512 tile seam: rect (470,100)
        // 100×100, shadow radius 16 (σ 8), no offset. The shadow band above
        // the top edge must read the SAME value on both sides of the seam —
        // adjacent world pixels (511.5, 90.5) in tile (0,0) and (512.5, 90.5)
        // in tile (1,0).
        let mut pool = ShapesPool::new();
        let mut s = filled_rect(470.0, 100.0, 100.0, 100.0, RED);
        s.effects = vec![drop_shadow(BLACK, (0.0, 0.0), 16.0, 0.0)];
        pool.upsert(s);

        let vp = test_viewport();
        let mut t0 = tile_surface(&pool, (0, 0), &vp);
        let mut t1 = tile_surface(&pool, (1, 0), &vp);
        // d = 9.5 above the edge → Φ(−9.5/8) ≈ 0.118 → α ≈ 30.
        let a = read_px(&mut t0, 511, 90);
        let b = read_px(&mut t1, 0, 90);
        assert!(a[3] > 15, "tile 0 lost the shadow at the seam: {a:?}");
        assert!(b[3] > 15, "tile 1 lost the shadow at the seam: {b:?}");
        for c in 0..4 {
            let d = (a[c] as i16 - b[c] as i16).abs();
            assert!(d <= 3, "seam discontinuity on channel {c}: {a:?} vs {b:?}");
        }
    }

    // ── step 1b: painted-reach cull (paint-side twin) ─────────────────────

    #[test]
    fn painted_reach_unculls_stroke_and_shadow_overhang() {
        // Both shapes' BODIES miss tile (0,0) entirely — only their painted
        // reach (outside stroke band / offset shadow) crosses back into it.
        // Pre-C.1 the body-rect cull skipped them (the KNOWN CULLING GAP).
        let mut pool = ShapesPool::new();
        // Body at x ∈ [516, 616]; outside stroke w=8 → band x ∈ [508, 516].
        let mut stroked = filled_rect(516.0, 100.0, 100.0, 100.0, 0);
        stroked.strokes = vec![solid_stroke(RED, 8.0, StrokePosition::Outside)];
        pool.upsert(stroked);
        // Body at x ∈ [530, 630]; shadow offset (−30,0) → x ∈ [500, 600].
        let mut shadowed = filled_rect(530.0, 300.0, 100.0, 100.0, RED);
        shadowed.id = 2;
        shadowed.effects = vec![drop_shadow(BLACK, (-30.0, 0.0), 0.0, 0.0)];
        pool.upsert(shadowed);

        let mut surface = tile_surface(&pool, (0, 0), &test_viewport());
        assert_px_close(read_px(&mut surface, 510, 150), [255, 0, 0, 255], 2, "stroke overhang");
        assert_px_close(read_px(&mut surface, 505, 350), [0, 0, 0, 255], 2, "shadow overhang");
    }

    // ── step 1b: painted_outset (the shared reach function) ──────────────

    #[test]
    fn painted_outset_matches_the_engine_formulas() {
        // Effect padding (engine getEffectPadding): radius + spread +
        // max(|off.x|, |off.y|). The task's hand-pinned case: 10×10 rect,
        // dropShadow r=8 offset (0,4) spread 2 → 8 + 2 + 4 = 14, and the
        // world AABB widens to (86, 86, 38, 38) for a shape at (100,100).
        let mut s = filled_rect(100.0, 100.0, 10.0, 10.0, RED);
        s.effects = vec![drop_shadow(BLACK, (0.0, 4.0), 8.0, 2.0)];
        assert_eq!(painted_outset(&s), 14.0);
        let mut pool = ShapesPool::new();
        pool.upsert(s);
        let aabb = pool
            .world_aabb(1, &Modifiers::new())
            .unwrap()
            .outset(14.0);
        assert_eq!((aabb.x, aabb.y, aabb.w, aabb.h), (86.0, 86.0, 38.0, 38.0));

        // Blur pads too (engine formula iterates ALL visible effects).
        let mut s = filled_rect(0.0, 0.0, 10.0, 10.0, RED);
        s.effects = vec![layer_blur(10.0)];
        assert_eq!(painted_outset(&s), 10.0);

        // Stroke outset (engine getNodeStrokeOutset): inside → 0,
        // center → w/2, outside → w; max over VISIBLE strokes.
        let mut s = filled_rect(0.0, 0.0, 10.0, 10.0, RED);
        s.strokes = vec![solid_stroke(RED, 6.0, StrokePosition::Inside)];
        assert_eq!(painted_outset(&s), 0.0);
        s.strokes = vec![solid_stroke(RED, 6.0, StrokePosition::Center)];
        assert_eq!(painted_outset(&s), 3.0);
        s.strokes = vec![solid_stroke(RED, 6.0, StrokePosition::Outside)];
        assert_eq!(painted_outset(&s), 6.0);
        let mut hidden = solid_stroke(RED, 50.0, StrokePosition::Outside);
        hidden.visible = false;
        s.strokes = vec![hidden, solid_stroke(RED, 6.0, StrokePosition::Center)];
        assert_eq!(painted_outset(&s), 3.0);

        // Stroke outset + effect padding SUM (engine parity — bounds.ts
        // getNodeRotatedVisualBounds line 163): the shadow of a stroke ring
        // reaches stroke_outset + offset + radius + spread past the box, so
        // max(20, 14) = 20 would under-cover the band at 20 + 14 = 34.
        let mut s = filled_rect(0.0, 0.0, 10.0, 10.0, RED);
        s.strokes = vec![solid_stroke(RED, 20.0, StrokePosition::Outside)];
        s.effects = vec![drop_shadow(BLACK, (0.0, 4.0), 8.0, 2.0)];
        assert_eq!(painted_outset(&s), 34.0);
    }

    #[test]
    fn painted_outset_covers_arrowhead_reach() {
        // Arrow with a head + a visible stroke → at least ARROWHEAD_LENGTH
        // (the wings/dots draw past the polyline bbox — the documented
        // culling gap, closed in C.1 step 1b).
        let mut s = filled_rect(0.0, 0.0, 100.0, 0.0, 0);
        s.kind = Kind::Arrow;
        s.points = Some(PointsData {
            start_arrowhead: ArrowheadKind::None,
            end_arrowhead: ArrowheadKind::Arrow,
            points: vec![(0.0, 0.0), (100.0, 0.0)],
        });
        s.strokes = vec![solid_stroke(RED, 2.0, StrokePosition::Center)];
        assert_eq!(painted_outset(&s), ARROWHEAD_LENGTH);

        // No visible stroke → heads never paint → no arrowhead reach.
        let mut bare = s.clone();
        bare.strokes.clear();
        assert_eq!(painted_outset(&bare), 0.0);

        // No heads → just the stroke band.
        let mut headless = s.clone();
        headless.points.as_mut().unwrap().end_arrowhead = ArrowheadKind::None;
        assert_eq!(painted_outset(&headless), 1.0);
    }

    #[test]
    fn stroke_ring_shadow_band_is_not_culled_by_a_max_reach() {
        // Stroke-only rect (NO fill): outside stroke w=8 → right ring band at
        // x ∈ [488, 496]; dropShadow offset (20,0) r=0 spread 0 translates it
        // to x ∈ [508, 516] — up to stroke_outset + offset = 28 past the box
        // edge (488). The former max(8, 20) = 20 reach pinned the outset AABB
        // at 488 + 20 = 508 < 512, silently culling the shape from tile (1,0)
        // and clipping the band's outer region. The engine-parity SUM (28)
        // schedules it.
        let mut pool = ShapesPool::new();
        let mut s = filled_rect(388.0, 100.0, 100.0, 100.0, 0);
        s.strokes = vec![solid_stroke(0xFFFFFFFF, 8.0, StrokePosition::Outside)];
        s.effects = vec![drop_shadow(BLACK, (20.0, 0.0), 0.0, 0.0)];
        assert_eq!(painted_outset(&s), 28.0);
        pool.upsert(s);

        // World (514.5, 150.5): inside the band's OUTER region (+26 past the
        // box edge, between the old +20 reach and the true +28), inside
        // tile (1,0). Under the max it read transparent.
        let mut surface = tile_surface(&pool, (1, 0), &test_viewport());
        assert_px_close(read_px(&mut surface, 2, 150), [0, 0, 0, 255], 2, "outer band paints");
    }

    #[test]
    fn text_stroke_extends_painted_outset() {
        // B.12: a Kind::Text node paints its strokes as a stroked foreground
        // over the glyphs, reaching ~stroke width past the box. The reach must
        // fold that in so the tile scheduler doesn't under-cull a stroked
        // heading's overhang. Same shape, with/without a visible stroke.
        let plain = Shape {
            id: 1,
            kind: Kind::Text,
            x: 100.0,
            y: 100.0,
            w: 200.0,
            h: 40.0,
            ..Shape::default()
        };
        let mut stroked = plain.clone();
        stroked.strokes = vec![solid_stroke(BLACK, 8.0, StrokePosition::Center)];

        assert_eq!(painted_outset(&plain), 0.0, "no stroke → no reach");
        assert!(
            painted_outset(&stroked) > painted_outset(&plain),
            "visible text stroke must widen painted_outset (got {} vs {})",
            painted_outset(&stroked),
            painted_outset(&plain),
        );
    }

    // ── (C.2) inner shadow: Figma SVG-filter chain, alpha honored, choke ──

    #[test]
    fn inner_shadow_darkens_inside_the_offset_edge_alpha_honored() {
        // Rect (100,100) 100×100, inner shadow radius 8 → σ = 4, offset (0,2),
        // black α ≈ 0.8. The chain inverts the offset+blurred SOURCE alpha
        // (white copy of the alpha, shifted DOWN by 2, then SrcOut tint →
        // shadow = color × (1 − copy)). The +2 offset pushes the copy down, so
        // the region just inside the TOP edge loses copy coverage → 1 − copy is
        // large → the shadow is STRONGEST at the top (the edge the offset comes
        // FROM), and weaker at the bottom interior edge.
        let mut s = filled_rect(100.0, 100.0, 100.0, 100.0, RED);
        s.effects = vec![inner_shadow(0x000000CC, (0.0, 2.0), 8.0, 0.0)]; // α = 0xCC = 204/255 ≈ 0.8
        let mut surface = inner_shadow_over_body_surface(&s, 0, 1.0);

        // local y = 2 (world 102): the offset+blurred inverse near the top edge
        // reads α ≈ 93 with the honored 0.8 tint.
        // ALPHA DISCRIMINATOR: the chain is LINEAR in the tint alpha (the
        // color_filter SrcOut multiplies it), so today's TS hardcoded 0.5 would
        // read 93 × (0.5/0.8) ≈ 58 here — outside this ±10 band. The honored
        // 0.8 reads ≈ 93.
        assert_px_close(read_px(&mut surface, 150, 102), [0, 0, 0, 93], 10, "top band α honored");
        // 2 px deeper (world 104): the Gaussian band falls off → α ≈ 58.
        assert_px_close(read_px(&mut surface, 150, 104), [0, 0, 0, 58], 8, "Gaussian profile inside");
        // Center (local 50,50): copy_alpha ≈ 1 → inverse ≈ 0 → transparent.
        assert_eq!(read_px(&mut surface, 150, 150), [0, 0, 0, 0], "center transparent");
        // OUTSIDE the silhouette (world 95 < 100): SrcIn clips → nothing.
        assert_eq!(read_px(&mut surface, 95, 150), [0, 0, 0, 0], "outside silhouette clipped");
        // OFFSET ASYMMETRY: world 198 (local y = 98, 2 px above the bottom
        // edge) reads ≈ 42 — present, but markedly weaker than the top's 93.
        // The directional +2 offset is observable.
        let bottom = read_px(&mut surface, 150, 198);
        assert!(bottom[3] < 70, "bottom interior edge weaker than the top (offset direction): {bottom:?}");
    }

    #[test]
    fn inner_shadow_spread_chokes_the_lit_area() {
        // CHOKE (D3 inner): positive spread DILATES the inverse → grows the
        // shadowed band inward → CONTRACTS the lit (un-shadowed) interior. Same
        // rect, NO offset (symmetric), radius 8 (σ 4), black opaque. Compare a
        // pixel ≈ 7 px inside the top edge — near-lit at spread 0, clearly
        // shadowed once the band dilates 4 px inward.
        let base = filled_rect(100.0, 100.0, 100.0, 100.0, RED);

        // world 107 (local y = 7, ≈ 1.75σ in): at spread 0 the inverse band has
        // nearly fallen off → α ≈ 9 (near-lit).
        let mut s0 = base.clone();
        s0.effects = vec![inner_shadow(0x000000FF, (0.0, 0.0), 8.0, 0.0)];
        let mut surf0 = inner_shadow_over_body_surface(&s0, 0, 1.0);
        let lit = read_px(&mut surf0, 150, 107);
        assert!(lit[3] <= 20, "spread 0: pixel is near-lit (band fell off): {lit:?}");

        // spread 4: the inverse dilates 4 px inward, shifting the band's
        // strong region ≈ 4 px deeper, so the SAME pixel now reads α ≈ 53 →
        // the lit area is choked.
        let mut s4 = base.clone();
        s4.effects = vec![inner_shadow(0x000000FF, (0.0, 0.0), 8.0, 4.0)];
        let mut surf4 = inner_shadow_over_body_surface(&s4, 0, 1.0);
        let choked = read_px(&mut surf4, 150, 107);
        assert!(
            choked[3] >= lit[3] + 25,
            "spread 4 must choke the lit area (darker at the same pixel): \
             lit {lit:?} vs choked {choked:?}"
        );
    }

    #[test]
    fn inner_shadow_on_rrect_clips_to_the_rounded_corner() {
        // Rrect (100,100) 100×100 r=10, inner shadow radius 0 (crisp), spread 4,
        // black opaque, no offset. With radius 0 the inverse is the source
        // silhouette's complement dilated 4 px inward then SrcIn-clipped — a
        // 4-px crisp band hugging the ROUNDED outline. The corner curvature is
        // preserved by the SrcIn clip to the rrect silhouette.
        let mut s = filled_rect(100.0, 100.0, 100.0, 100.0, RED);
        s.corner_radius = [10.0; 4];
        s.effects = vec![inner_shadow(0x000000FF, (0.0, 0.0), 0.0, 4.0)];
        let mut surface = inner_shadow_over_body_surface(&s, 0, 1.0);

        // Just OUTSIDE the rounded TL corner (world 102,102): local (2,2),
        // distance from the arc center (10,10) ≈ 11.3 > 10 → outside the rrect
        // silhouette → SrcIn clips → transparent (the corner is ROUND, not
        // square — a rect silhouette would paint here).
        assert_eq!(read_px(&mut surface, 102, 102), [0, 0, 0, 0], "rounded corner clipped");
        // Mid-top-edge band, 2 px inside (world 150,102): inside the 4-px choke
        // band → shadowed.
        let band = read_px(&mut surface, 150, 102);
        assert!(band[3] >= 200, "top-edge band is shadowed: {band:?}");
        // Center stays lit (≫ 4 px from every edge).
        assert_eq!(read_px(&mut surface, 150, 150), [0, 0, 0, 0], "center lit");
    }

    #[test]
    fn inner_shadow_paints_over_the_fill() {
        // ORDER (e): an inner shadow paints OVER the body fill — a fill pixel
        // near the offset edge is DARKENED by the shadow, not the other way
        // round. Red body, black inner shadow radius 8 offset (0,2) α 0.8;
        // over-body surface composites body first, then the shadow.
        let mut s = filled_rect(100.0, 100.0, 100.0, 100.0, RED);
        s.effects = vec![inner_shadow(0x000000CC, (0.0, 2.0), 8.0, 0.0)];
        let mut surface = inner_shadow_over_body_surface(&s, RED, 1.0);

        // Top band (world 150,102): red under black α ≈ 0.4 → SrcOver:
        // r = 255·(1−0.4) = 153, fully opaque. The shadow darkened the fill.
        let px = read_px(&mut surface, 150, 102);
        assert!(px[0] < 200 && px[0] > 100, "fill darkened by the shadow: {px:?}");
        assert_eq!(px[3], 255, "body keeps full alpha");
        // Center fill is untouched red (shadow ≈ 0 there).
        assert_px_close(read_px(&mut surface, 150, 150), [255, 0, 0, 255], 3, "center fill intact");
    }

    #[test]
    fn inner_shadow_folds_world_opacity_into_the_tint() {
        // world_opacity rides on the TINT color, not the source paint alpha
        // (the SrcOut inversion is non-linear in source alpha). Black opaque
        // inner shadow radius 8 offset (0,2), world 0.5 → at local y=2 the
        // α = (1.0 × 0.5) × Φ(0) = 0.25 → 64.
        let mut s = filled_rect(100.0, 100.0, 100.0, 100.0, RED);
        s.effects = vec![inner_shadow(0x000000FF, (0.0, 2.0), 8.0, 0.0)];
        let mut surface = inner_shadow_over_body_surface(&s, 0, 0.5);
        assert_px_close(read_px(&mut surface, 150, 102), [0, 0, 0, 64], 8, "world opacity in tint");
    }

    #[test]
    fn inner_shadows_paint_over_the_body_in_array_order() {
        // TS parity (applyEffects.ts): inner shadow containers are APPENDED, so
        // they paint OVER the body AND in ARRAY order with the LAST top-most.
        // Two crisp inner shadows (radius 0) on a red rect: A = green choke 30
        // (no offset), B = blue choke 10. Both hug the edges; in their overlap
        // band (the inner 10-px ring) B is later → on top → blue.
        let mut pool = ShapesPool::new();
        let mut s = filled_rect(100.0, 100.0, 100.0, 100.0, RED);
        s.effects = vec![
            inner_shadow(0x00FF00FF, (0.0, 0.0), 0.0, 30.0),
            inner_shadow(0x0000FFFF, (0.0, 0.0), 0.0, 10.0),
        ];
        pool.upsert(s);
        let mut surface = tile_surface(&pool, (0, 0), &test_viewport());

        // 5 px inside the top edge (world 150,105): inside BOTH bands → B
        // (blue) is array-last → top-most.
        assert_px_close(read_px(&mut surface, 150, 105), [0, 0, 255, 255], 3, "B over A");
        // 20 px inside (world 150,120): inside A (choke 30) but OUTSIDE B
        // (choke 10) → green only.
        assert_px_close(read_px(&mut surface, 150, 120), [0, 255, 0, 255], 3, "A only");
        // Center (≫ 30 px from edges) → bare red body, no shadow.
        assert_px_close(read_px(&mut surface, 150, 150), [255, 0, 0, 255], 3, "body shows in center");
    }

    #[test]
    fn lod_drops_inner_shadows_below_threshold() {
        // Inner shadows are shadows → OFF below LOD_SHADOWS, like drops
        // (matrix: "drop/inner znikają, blur zostaje"). Red rect with a strong
        // crisp inner shadow (choke 30, no offset, opaque black).
        let mut pool = ShapesPool::new();
        let mut s = filled_rect(100.0, 100.0, 100.0, 100.0, RED);
        s.effects = vec![inner_shadow(0x000000FF, (0.0, 0.0), 0.0, 30.0)];
        pool.upsert(s);

        // scale 0.2 < LOD_SHADOWS (0.25): the inner shadow is SKIPPED — the
        // body's near-edge pixel reads BARE red. Body at scale 0.2 spans device
        // (20,20)-(40,40); 2 px inside the top edge = device (30,24) ← local
        // (50,20) world.
        let vp = Viewport { scale: 0.2, ..test_viewport() };
        let mut surface = tile_surface(&pool, (0, 0), &vp);
        assert_px_close(read_px(&mut surface, 30, 24), [255, 0, 0, 255], 4, "inner shadow off at 0.2");

        // scale 0.25 == LOD_SHADOWS: strict `>=` → inner shadows ON. Body spans
        // device (25,25)-(50,50); near the top edge it is shadowed (dark).
        let vp = Viewport { scale: 0.25, ..test_viewport() };
        let mut surface = tile_surface(&pool, (0, 0), &vp);
        let on = read_px(&mut surface, 37, 27);
        assert!(on[0] < 120, "inner shadow on at 0.25 (edge darkened): {on:?}");
    }

    // ── golden: composite effects scene ──────────────────────────────────

    fn golden_path() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("golden")
            .join("effects_paint.png")
    }

    /// Composite scene covering every C.1 surface: Figma-σ shadow, geometric
    /// rrect spread, ellipse spread, stroke-ring shadow, layer blur, blurred
    /// container with a protruding child, path-kind dilate spread, and the
    /// two-shadow array order. All within tile (0,0) at scale 1.
    fn build_effects_scene() -> ShapesPool {
        let mut pool = ShapesPool::new();

        let mut a = filled_rect(30.0, 30.0, 100.0, 80.0, 0xFFFFFFFF);
        a.id = 1;
        a.effects = vec![drop_shadow(0x0000007F, (0.0, 4.0), 8.0, 0.0)];
        pool.upsert(a);

        let mut b = filled_rect(200.0, 40.0, 100.0, 80.0, RED);
        b.id = 2;
        b.corner_radius = [10.0; 4];
        b.effects = vec![drop_shadow(BLACK, (10.0, 10.0), 0.0, 6.0)];
        pool.upsert(b);

        let mut c = filled_rect(360.0, 40.0, 100.0, 80.0, 0x33CC66FF);
        c.id = 3;
        c.kind = Kind::Ellipse;
        c.effects = vec![drop_shadow(BLACK, (0.0, 6.0), 4.0, 6.0)];
        pool.upsert(c);

        let mut d = filled_rect(40.0, 200.0, 100.0, 80.0, 0);
        d.id = 4;
        d.strokes = vec![solid_stroke(0x0D99FFFF, 6.0, StrokePosition::Center)];
        d.effects = vec![drop_shadow(BLACK, (8.0, 8.0), 4.0, 0.0)];
        pool.upsert(d);

        let mut e = filled_rect(220.0, 200.0, 100.0, 80.0, RED);
        e.id = 5;
        e.effects = vec![layer_blur(8.0)];
        pool.upsert(e);

        let mut f = filled_rect(360.0, 200.0, 80.0, 80.0, 0xE8E8E8FF);
        f.id = 6;
        f.kind = Kind::Frame;
        f.effects = vec![layer_blur(6.0)];
        pool.upsert(f);
        let mut child = filled_rect(60.0, 20.0, 50.0, 40.0, 0x0D99FFFF);
        child.id = 7;
        child.parent = 6;
        pool.upsert(child);

        let square = SubPath {
            closed: true,
            vertices: [(0.0, 0.0), (80.0, 0.0), (80.0, 80.0), (0.0, 80.0)]
                .iter()
                .map(|&(x, y)| PathVertex {
                    x,
                    y,
                    handle_in: None,
                    handle_out: None,
                    vertex_type: VertexType::Straight,
                })
                .collect(),
            effective_areas: Vec::new(),
        };
        let mut g = filled_rect(60.0, 360.0, 80.0, 80.0, 0xFFAA00FF);
        g.id = 8;
        g.kind = Kind::Path;
        g.path = Some(PathData {
            fill_rule: FillRule::NonZero,
            sub_paths: vec![square],
        });
        g.effects = vec![drop_shadow(BLACK, (6.0, 6.0), 0.0, 6.0)];
        pool.upsert(g);

        let mut h = filled_rect(240.0, 360.0, 80.0, 80.0, 0xFFFFFFFF);
        h.id = 9;
        h.effects = vec![
            drop_shadow(0x0000FFFF, (90.0, 0.0), 0.0, 0.0),
            drop_shadow(0x00FF00FF, (45.0, 0.0), 0.0, 0.0),
        ];
        pool.upsert(h);

        pool
    }

    #[test]
    fn effects_scene_matches_golden() {
        let pool = build_effects_scene();
        let mut surface = tile_surface(&pool, (0, 0), &test_viewport());
        let image = surface.image_snapshot();
        let png = image
            .encode(None, EncodedImageFormat::PNG, None)
            .expect("png")
            .as_bytes()
            .to_vec();

        let path = golden_path();
        if golden_update_requested() {
            std::fs::create_dir_all(path.parent().unwrap()).expect("create golden dir");
            std::fs::write(&path, &png).expect("write golden");
            eprintln!("effects_scene_matches_golden: wrote baseline to {}", path.display());
            return;
        }
        // A missing golden FAILS (it is committed); regenerate explicitly with
        // UPDATE_GOLDEN=1 — never silently.
        assert!(
            path.exists(),
            "missing golden {} — run with UPDATE_GOLDEN=1 to (re)generate",
            path.display()
        );
        let expected = std::fs::read(&path).expect("read golden");
        assert_image_close(&png, &expected, 2, 0.01);
    }

    // ── golden: inner-shadow scene (C.2) ─────────────────────────────────

    fn inner_shadow_golden_path() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("golden")
            .join("inner_shadow.png")
    }

    /// Dedicated inner-shadow scene — every C.2 surface, each shape's body a
    /// solid fill so the recessed look reads clearly. All within tile (0,0) at
    /// scale 1. Kept SEPARATE from `effects_paint.png` (which has no inner
    /// shadows) so the drop-shadow golden stays binary-identical.
    fn build_inner_shadow_scene() -> ShapesPool {
        let mut pool = ShapesPool::new();

        // A: light rect, soft inner shadow pushed DOWN — recessed top edge.
        let mut a = filled_rect(30.0, 30.0, 120.0, 100.0, 0xE8E8E8FF);
        a.id = 1;
        a.effects = vec![inner_shadow(0x000000B0, (0.0, 6.0), 12.0, 0.0)];
        pool.upsert(a);

        // B: rrect r=18, inner shadow offset down-right + choke — band hugs the
        // rounded corners.
        let mut b = filled_rect(190.0, 30.0, 120.0, 100.0, 0xFFFFFFFF);
        b.id = 2;
        b.corner_radius = [18.0; 4];
        b.effects = vec![inner_shadow(0x1A1A40CC, (4.0, 4.0), 10.0, 4.0)];
        pool.upsert(b);

        // C: ellipse with a soft uniform inner shadow — a recessed disc.
        let mut c = filled_rect(350.0, 30.0, 110.0, 100.0, 0x33CC66FF);
        c.id = 3;
        c.kind = Kind::Ellipse;
        c.effects = vec![inner_shadow(0x003311CC, (0.0, 0.0), 14.0, 0.0)];
        pool.upsert(c);

        // D: crisp choke (radius 0, spread 8) — sharp inset ring inside a flat
        // colored rect.
        let mut d = filled_rect(40.0, 190.0, 120.0, 100.0, 0xFFAA00FF);
        d.id = 4;
        d.effects = vec![inner_shadow(0x553300FF, (0.0, 0.0), 0.0, 8.0)];
        pool.upsert(d);

        // E: two stacked inner shadows (array order) — outer green choke, inner
        // blue choke; the LAST sits top-most in the inner ring.
        let mut e = filled_rect(200.0, 190.0, 120.0, 100.0, 0xFF3344FF);
        e.id = 5;
        e.effects = vec![
            inner_shadow(0x00AA00C0, (0.0, 0.0), 4.0, 22.0),
            inner_shadow(0x0033FFC0, (0.0, 0.0), 4.0, 8.0),
        ];
        pool.upsert(e);

        // F: a drop shadow AND an inner shadow on the same shape — drop UNDER
        // the body, inner OVER it (the full effect-order stack in one shape).
        let mut f = filled_rect(360.0, 190.0, 110.0, 100.0, 0x6699FFFF);
        f.id = 6;
        f.corner_radius = [10.0; 4];
        f.effects = vec![
            drop_shadow(0x00000080, (6.0, 6.0), 8.0, 0.0),
            inner_shadow(0x001133D0, (0.0, 5.0), 10.0, 0.0),
        ];
        pool.upsert(f);

        // G: translucent inner shadow over a saturated fill — alpha honored
        // (re-baseline; TS would clamp to 0.5).
        let mut g = filled_rect(60.0, 350.0, 120.0, 100.0, 0x9933CCFF);
        g.id = 7;
        g.effects = vec![inner_shadow(0x00000066, (3.0, 3.0), 16.0, 0.0)];
        pool.upsert(g);

        // H: inner shadow inside a non-clipping frame — the inner shadow is the
        // frame's OWN silhouette, drawn after its child (a small inset rect).
        let mut h = filled_rect(230.0, 350.0, 130.0, 100.0, 0xDDDDDDFF);
        h.id = 8;
        h.kind = Kind::Frame;
        h.effects = vec![inner_shadow(0x000000A0, (0.0, 0.0), 0.0, 6.0)];
        pool.upsert(h);
        let mut child = filled_rect(20.0, 20.0, 60.0, 50.0, 0xFF6600FF);
        child.id = 9;
        child.parent = 8;
        pool.upsert(child);

        pool
    }

    #[test]
    fn inner_shadow_scene_matches_golden() {
        let pool = build_inner_shadow_scene();
        let mut surface = tile_surface(&pool, (0, 0), &test_viewport());
        let image = surface.image_snapshot();
        let png = image
            .encode(None, EncodedImageFormat::PNG, None)
            .expect("png")
            .as_bytes()
            .to_vec();

        let path = inner_shadow_golden_path();
        if golden_update_requested() {
            std::fs::create_dir_all(path.parent().unwrap()).expect("create golden dir");
            std::fs::write(&path, &png).expect("write golden");
            eprintln!("inner_shadow_scene_matches_golden: wrote baseline to {}", path.display());
            return;
        }
        assert!(
            path.exists(),
            "missing golden {} — run with UPDATE_GOLDEN=1 to (re)generate",
            path.display()
        );
        let expected = std::fs::read(&path).expect("read golden");
        assert_image_close(&png, &expected, 2, 0.01);
    }

    // ── (C.6) backgroundBlur: the screen-space backdrop pass ─────────────────

    fn background_blur(radius: f32) -> Effect {
        Effect {
            kind: EffectKind::BackgroundBlur,
            visible: true,
            rgba: 0,
            offset: (0.0, 0.0),
            radius,
            spread: 0.0,
        }
    }

    /// A node with a TRANSLUCENT fill (Figma requires fill opacity 1–99% for the
    /// frosted effect to be visible) and a visible backgroundBlur.
    fn backdrop_node(x: f32, y: f32, w: f32, h: f32, fill_rgba: u32, radius: f32) -> Shape {
        let mut s = filled_rect(x, y, w, h, fill_rgba);
        s.effects = vec![background_blur(radius)];
        s
    }

    /// Paint a 384² screen with a SHARP vertical color boundary (left half blue,
    /// right half red) at world x = `seam`, then run the backdrop pass over
    /// `pool`. Returns the surface for pixel probing. Identity viewport (factor 1,
    /// no pan) so world == device.
    fn backdrop_over_split(pool: &ShapesPool, seam: f32) -> Surface {
        let mut surface = surfaces::raster_n32_premul((384, 384)).expect("raster surface");
        let canvas = surface.canvas();
        canvas.clear(Color::TRANSPARENT);
        // Left half blue, right half red — the SHARP backdrop the blur must smear.
        let mut blue = Paint::default();
        blue.set_color(Color::BLUE);
        canvas.draw_rect(Rect::new(0.0, 0.0, seam, 384.0), &blue);
        let mut red = Paint::default();
        red.set_color(Color::RED);
        canvas.draw_rect(Rect::new(seam, 0.0, 384.0, 384.0), &red);

        let ids: Vec<u32> = pool.effect_node_ids().collect();
        draw_backdrop_pass(canvas, pool, &Modifiers::new(), &test_viewport(), &ids);
        surface
    }

    #[test]
    fn max_visible_background_blur_radius_picks_widest_visible() {
        let mut s = filled_rect(0.0, 0.0, 10.0, 10.0, RED);
        assert_eq!(max_visible_background_blur_radius(&s), None, "no effect → None");
        s.effects = vec![layer_blur(4.0)];
        assert_eq!(max_visible_background_blur_radius(&s), None, "layer blur is not backgroundBlur");
        let mut hidden = background_blur(20.0);
        hidden.visible = false;
        s.effects = vec![hidden, background_blur(8.0), background_blur(12.0)];
        assert_eq!(
            max_visible_background_blur_radius(&s),
            Some(12.0),
            "widest VISIBLE backgroundBlur wins; hidden ignored",
        );
        assert!(is_backdrop_node(&s), "a node with a visible backgroundBlur is a backdrop node");
        s.effects = vec![drop_shadow(BLACK, (0.0, 0.0), 4.0, 0.0)];
        assert!(!is_backdrop_node(&s), "a shadow-only node is not a backdrop node");
    }

    #[test]
    fn backdrop_pass_blurs_the_screen_beneath_a_translucent_node() {
        // A translucent node (50% white fill) over a SHARP blue|red seam at x=192,
        // backgroundBlur radius 40 → σ = 20. After the pass, the seam UNDER the
        // node must be a SMOOTH gradient (blue and red bleed across it) instead of
        // a hard edge — that is the whole observable effect.
        let mut pool = ShapesPool::new();
        // Node covers x ∈ [92, 292], straddling the seam; alpha 0x80 = 50%.
        pool.upsert(backdrop_node(92.0, 92.0, 200.0, 200.0, 0xFFFFFF80, 40.0));
        let mut surface = backdrop_over_split(&pool, 192.0);

        // ON the seam, deep inside the node (y=192): the blurred backdrop mixes
        // blue + red → both channels are substantial (a sharp seam would be pure
        // blue OR pure red here). The 50% white fill lifts both channels further.
        let on_seam = read_px(&mut surface, 192, 192);
        assert!(
            on_seam[0] > 60 && on_seam[2] > 60,
            "seam under the node mixes red+blue (blurred): {on_seam:?}",
        );

        // 30 px LEFT of the seam (x=162), inside the node: a sharp backdrop would
        // be pure blue (R≈0); the blur bleeds red in → R is clearly non-zero.
        let left = read_px(&mut surface, 162, 192);
        assert!(left[0] > 25, "blur bled red into the blue side under the node: {left:?}");

        // 30 px RIGHT of the seam (x=222), inside the node: blur bleeds blue in.
        let right = read_px(&mut surface, 222, 192);
        assert!(right[2] > 25, "blur bled blue into the red side under the node: {right:?}");
    }

    #[test]
    fn backdrop_pass_leaves_the_screen_outside_the_node_sharp() {
        // The pass must ONLY affect the region under the node — outside its
        // silhouette the seam stays a hard edge.
        let mut pool = ShapesPool::new();
        pool.upsert(backdrop_node(92.0, 92.0, 200.0, 200.0, 0xFFFFFF80, 40.0));
        let mut surface = backdrop_over_split(&pool, 192.0);

        // Far ABOVE the node (y=20, well outside [92,292] vertically), 5 px left
        // of the seam: untouched → pure blue.
        let outside_blue = read_px(&mut surface, 187, 20);
        assert_eq!(outside_blue, [0, 0, 255, 255], "outside the node, left of seam stays pure blue");
        // 5 px right of the seam, above the node: pure red.
        let outside_red = read_px(&mut surface, 197, 20);
        assert_eq!(outside_red, [255, 0, 0, 255], "outside the node, right of seam stays pure red");
    }

    #[test]
    fn backdrop_pass_is_a_noop_without_a_backdrop_node() {
        // A scene whose only effect node is a plain layer blur (not background)
        // draws ZERO backdrops — the regression guard that the pass is selective.
        let mut pool = ShapesPool::new();
        let mut s = filled_rect(92.0, 92.0, 200.0, 200.0, 0xFFFFFF80);
        s.effects = vec![layer_blur(40.0)];
        pool.upsert(s);

        let mut surface = surfaces::raster_n32_premul((384, 384)).expect("raster surface");
        surface.canvas().clear(Color::TRANSPARENT);
        let ids: Vec<u32> = pool.effect_node_ids().collect();
        let drawn = draw_backdrop_pass(
            surface.canvas(),
            &pool,
            &Modifiers::new(),
            &test_viewport(),
            &ids,
        );
        assert_eq!(drawn, 0, "a layer-blur-only scene has no backdrop nodes");
    }

    #[test]
    fn backdrop_pass_respects_pan_and_zoom() {
        // Under a 2× zoom + a world pan, the frosted region must follow the node
        // to its on-screen position (the device CTM lines it up with the blit).
        let mut pool = ShapesPool::new();
        // Small node at world (40,40) 40×40, radius 20.
        pool.upsert(backdrop_node(40.0, 40.0, 40.0, 40.0, 0xFFFFFF80, 20.0));

        let mut surface = surfaces::raster_n32_premul((512, 512)).expect("raster surface");
        let canvas = surface.canvas();
        canvas.clear(Color::TRANSPARENT);
        // Sharp blue|red seam at DEVICE x=180 (independent of the node's world pos).
        let mut blue = Paint::default();
        blue.set_color(Color::BLUE);
        canvas.draw_rect(Rect::new(0.0, 0.0, 180.0, 512.0), &blue);
        let mut red = Paint::default();
        red.set_color(Color::RED);
        canvas.draw_rect(Rect::new(180.0, 0.0, 512.0, 512.0), &red);

        // factor 2 (scale 2, dpr 1), pan world (50, 50). Node world (40..80, 40..80)
        // → device: x = (40+50)*2 = 180 .. (80+50)*2 = 260; y = 180 .. 260. So the
        // node's device box is [180,260]² — its LEFT edge sits ON the seam (180).
        let vp = Viewport { tx: 50.0, ty: 50.0, scale: 2.0, dpr: 1.0, surface_w: 512.0, surface_h: 512.0 };
        let ids: Vec<u32> = pool.effect_node_ids().collect();
        let drawn = draw_backdrop_pass(canvas, &pool, &Modifiers::new(), &vp, &ids);
        assert_eq!(drawn, 1, "the backdrop node drew at its panned/zoomed position");

        // Inside the node, just RIGHT of the seam (device x=190, y=220): the node
        // covers it (red backdrop) and the blur bleeds blue from the seam → B>0.
        // Without the pan/zoom-aware CTM the node would be elsewhere and this
        // pixel would stay pure red (B==0).
        let inside = read_px(&mut surface, 190, 220);
        assert!(inside[2] > 20, "frosted region tracks pan+zoom (blue bled in): {inside:?}");
    }
}
