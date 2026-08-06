//! Background blur — the screen-space backdrop pass (C.6). Categorically
//! different from the per-tile node effects: it reads the composited screen
//! beneath the node, blurs THAT, then draws the node's translucent body over it.
//! Run after `blit_visible`, before `blit_chrome`. See the section doc below for
//! the binding contract + v1 simplifications.

use skia_safe::{canvas::SaveLayerRec, image_filters, Canvas, Matrix, TileMode};

use crate::render::geometry::silhouette;
use crate::render::transform::local_matrix;
use crate::render::Viewport;
use crate::scene::modifiers::{EffectiveLocal, Modifiers};
use crate::scene::paint_data::EffectKind;
use crate::scene::shape::Shape;
use crate::scene::shapes_pool::{ShapesPool, ROOT_PARENT};

use super::shadow_sigma;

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
// σ = radius / 2 — the SAME mapping the other blurs use (`shadow_sigma`).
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

/// Whether `id` — AND every one of its ancestors — is visible (P0 audit fix
/// #5). The tile paint walk gets this cascade for free: `paint_subtree`
/// early-returns on an invisible node BEFORE recursing into its children, so
/// an invisible ancestor's entire subtree is never visited (`walk.rs`'s
/// `if !s.visible { return; }`). The backdrop pass is a SEPARATE screen-space
/// pass — it iterates the flat backdrop-node bucket directly (`blit_backdrop`
/// in `engine/compose.rs`), not a top-down tree walk — so it must replicate
/// the same cascade explicitly by walking `id` → root and checking `visible`
/// at every level. Returns `false` as soon as `id` itself or any ancestor is
/// invisible; an unknown ancestor (forward reference) is treated as root
/// (same convention as `backdrop_world_matrix`/`parent_world_affine`). The hop
/// cap guards a malformed parent cycle.
///
/// NOTE (scope): this covers `visible` only — ancestor `clip_content`
/// cascading (a backdrop node clipped by a clipping ancestor frame) is a
/// related but separate gap, not covered here.
fn is_effectively_visible(pool: &ShapesPool, id: u32) -> bool {
    let Some(mut current) = pool.get(id) else {
        return false;
    };
    if !current.visible {
        return false;
    }
    let mut hops = 0usize;
    while current.parent != ROOT_PARENT && hops < 10_000 {
        let Some(parent) = pool.get(current.parent) else {
            break; // unknown ancestor (forward reference) — treat as root
        };
        if !parent.visible {
            return false;
        }
        current = parent;
        hops += 1;
    }
    true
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
        world = world * local_matrix(&eff, shape.flip_horizontal);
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
/// body MUST be translucent for the effect to show (fill opacity 1–99%).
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
    use crate::render::paints::{apply_user_blend, skia_paint};
    if let Some(path) = silhouette(shape, eff) {
        for fill in shape.fills.iter().filter(|f| f.visible) {
            // flatten_gradients = false: the backdrop pass is far-zoom-rare and
            // wants the true fill (LOD flatten is a tile-walk concern).
            let mut paint = skia_paint(&fill.paint, fill.opacity, eff.w, eff.h, false, true);
            apply_user_blend(&mut paint, fill.blend_mode);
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

    draw_backdrop_pass_with_device(canvas, pool, modifiers, &device, ids)
}

/// Shared backdrop loop for callers that already own the world→device matrix.
/// The live viewport pass above and detached raster export both delegate here,
/// so selection, visibility, blur/body math, and draw order cannot drift.
/// `ids` is consumed in caller-provided order; live composition and export both
/// provide their established deterministic sorted-id sequence.
pub(crate) fn draw_backdrop_pass_with_device(
    canvas: &Canvas,
    pool: &ShapesPool,
    modifiers: &Modifiers,
    device: &Matrix,
    ids: &[u32],
) -> u32 {
    let mut drawn = 0u32;
    for &id in ids {
        let Some(shape) = pool.get(id) else {
            continue;
        };
        // ANCESTOR VISIBILITY CASCADE (P0 audit fix #5): supersedes a bare
        // `!shape.visible` check — `is_effectively_visible` walks the FULL
        // parent chain, so a node hidden by an invisible ANCESTOR (a
        // collapsed panel, a hidden frame) is rejected too, matching what the
        // tile paint walk already does structurally for every other effect.
        if !is_effectively_visible(pool, id) {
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
        draw_one_backdrop(canvas, shape, &eff, &world, device, radius, shape.opacity);
        drawn += 1;
    }
    drawn
}

// Unit test for the file-private `max_visible_background_blur_radius`. Lives
// INLINE (not in `effects/tests.rs`) because that helper is private to this
// concern file, and only a descendant module can reach it — the consolidated
// `effects::tests` is a sibling, not a child, of `backdrop`. Self-contained so
// it needs none of the shared render fixtures.
#[cfg(test)]
mod tests {
    use super::*;
    use crate::scene::paint_data::{BlendMode, Effect};
    use crate::scene::shape::Kind;

    fn background_blur(radius: f32) -> Effect {
        Effect {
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
        assert_eq!(max_visible_background_blur_radius(&s), None, "no effect → None");
        s.effects = vec![Effect {
            kind: EffectKind::Blur,
            blend_mode: BlendMode::Normal,
            visible: true,
            rgba: 0,
            offset: (0.0, 0.0),
            radius: 4.0,
            spread: 0.0,
        }];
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
        s.effects = vec![Effect {
            kind: EffectKind::DropShadow,
            blend_mode: BlendMode::Normal,
            visible: true,
            rgba: 0x000000FF,
            offset: (0.0, 0.0),
            radius: 4.0,
            spread: 0.0,
        }];
        assert!(!is_backdrop_node(&s), "a shadow-only node is not a backdrop node");
    }
}
