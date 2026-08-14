//! Tile-paint + variant-snapshot entry points: build the `PaintPass`, set up the
//! world→tile-device transform (or the snapshot base matrix), and drive the
//! roots→children walk.

use std::collections::HashSet;

use skia_safe::{Canvas, Color, Matrix, Rect};

use crate::render::images::ImageProvider;
use crate::render::instances::InstanceProvider;
use crate::render::lod::{path_simplify_threshold, LodFlags};
use crate::render::text::TextLayoutProvider;
use crate::render::viewport::Viewport;
use crate::scene::modifiers::Modifiers;
use crate::scene::shapes_pool::{ShapeSource, ShapesPool, ROOT_PARENT};
use crate::text::fonts::FontStore;
use crate::tiles::grid::{Tile, TILE_SIZE};

use super::cull::{is_subpixel_leaf, tile_world_rect};
use super::walk::{paint_subtree, PaintWalkError};
use super::PaintPass;

/// Paint one tile of the scene into `canvas`.
///
/// Clears the tile to transparent, sets up the world→tile-device transform
/// (`translate(-tile_origin) ∘ scale(scale·dpr)`, NO pan), then walks the pool
/// roots→children DFS painting each shape's fill list — composing each shape's
/// WORLD matrix hierarchically (D10) from its ancestors' local matrices + the
/// `modifiers` drag overlay — gated by mapped-AABB intersection with the tile
/// and honoring frame `clip_content`. The LOD flags (`solid_fills`,
/// `show_shadows`, greeking) are HELD — computed once per frame in `render()`
/// with hysteresis (matrix §14 — Rust-owned) and threaded in via `lod`, so a
/// scale jittering at a threshold doesn't flip them per frame.
///
/// TILE-LOCAL WALK (C.8): `relevant` is the prune set (`grid.ids_in(tile)` ∪
/// ancestors — see `relevant_ids_for_tile`); the DFS only descends into subtrees
/// containing a candidate, so per-tile cost stops scaling with total scene size.
/// `None` walks the full pool (the pre-C.8 behavior; used by the unit tests,
/// which have no grid). The per-node DRAW gate (reach-inflated AABB ∩ tile) is
/// unchanged, so pruning is a pure optimization — same pixels, fewer visits.
#[allow(clippy::too_many_arguments)]
pub fn paint_tile(
    canvas: &Canvas,
    tile: Tile,
    margin_px: i32,
    pool: &ShapesPool,
    modifiers: &Modifiers,
    viewport: &Viewport,
    images: &dyn ImageProvider,
    instances: &dyn InstanceProvider,
    fonts: &FontStore,
    text_layout: &dyn TextLayoutProvider,
    lod: LodFlags,
    fast_mode: bool,
    relevant: Option<&HashSet<u32>>,
) {
    let factor = viewport.factor();
    let (col, row) = tile;

    // A fresh tile cell starts fully transparent so the compose blit composites
    // it over whatever is already on screen.
    canvas.clear(Color::TRANSPARENT);

    canvas.save();
    // Map world → this tile's device cell. (No pan — see module note.)
    canvas.translate((-(col as f32) * TILE_SIZE, -(row as f32) * TILE_SIZE));
    canvas.scale((factor, factor));

    let pass = PaintPass {
        pool,
        modifiers,
        // ADAPTIVE BLEED (P1): the cull rect covers the tile PLUS the bleed
        // margin — content in the margin band must paint into the scratch so
        // an edge-crossing layer blur samples it (margin 0 = the exact tile).
        tile_world: tile_world_rect(tile, factor)
            .with_outset((margin_px as f32 / factor, margin_px as f32 / factor)),
        factor,
        // HELD LOD flags (computed once per frame in `render()` WITH hysteresis,
        // see render/lod.rs). The held flags replace the old raw per-tile
        // `scale </>= threshold` checks so a flag flip is stable across the
        // dead-band (no shadow on↔off / glyphs↔bar thrash). Gradient flatten is NOT
        // among them — it is a per-shape, per-effect device-size decision in the
        // paint walk (`gradient_below_perceptible`), not a global zoom flag.
        // Drop/inner shadows draw when the held flag is on, off below. Layer blur
        // is NOT gated (changes the shape's own appearance — TS parity).
        // Penpot's margin/3 rule: the blur may sample at most `margin_px` past
        // the tile edge, so its σ (device) is capped at margin/3 — converted to
        // LOCAL units here (the CTM scales σ by `factor`). Margin 0 = direct
        // path (only sub-pixel blurs) → uncapped.
        blur_sigma_cap: if margin_px > 0 {
            (margin_px as f32 / 3.0) / factor
        } else {
            f32::INFINITY
        },
        show_shadows: lod.show_shadows,
        screen_scale: viewport.scale,
        paint_slice_guides: true,
        images,
        instances,
        relevant,
        fonts,
        text_layout,
        // PATH GEOMETRY LOD (8c.3): derive the world-space doubled-area threshold
        // from the held `simplify_paths` flag + this frame's device factor. 0.0
        // when the flag is off (normal/golden zoom) → the fill silhouette draws
        // the full path. A snapshot bake passes `factor = bake_factor` (full
        // detail), so its variants never simplify.
        path_simplify_area: path_simplify_threshold(lod, factor),
        // INTERACTION FAST-MODE (B1): threaded from `render()` — true ONLY while a
        // pan/zoom/drag is in flight, so this tile's raster skips shadows/blur/AA.
        fast_mode,
        // B.1a — no override lens at the tile ROOT: an override context is entered
        // only INSIDE an instance's subtree (the walk's inline-instance branch) or
        // for a `snapshot_variant` bake. Ordinary tile content has no instance in
        // scope, so top-level nodes resolve no `visible` refs.
        overrides: None,
    };

    let identity = Matrix::new_identity();
    for &root in pool.children_of(ROOT_PARENT) {
        // TILE-LOCAL PRUNE (C.8): skip a root subtree with no candidate inside it
        // (mirrors the per-child prune in `paint_subtree`). `None` walks all roots.
        if let Some(relevant) = relevant {
            if !relevant.contains(&root) {
                continue;
            }
        }
        // SUB-PIXEL LEAF SKIP (8c.2) — mirrors the per-child prune in
        // `paint_subtree`: a root-level leaf below one device pixel is dropped
        // before it's visited.
        if let Some(root_shape) = pool.get(root) {
            if is_subpixel_leaf(root_shape, pool, factor) {
                continue;
            }
        }
        let mut active = HashSet::new();
        let _ = paint_subtree(canvas, &pass, root, &identity, 1.0, 0, &mut active);
    }

    canvas.restore();
}

/// Render ONE variant subtree into `canvas` for an instance snapshot (C.7,
/// §14.5). CTX-AGNOSTIC: the caller provides the canvas (a GPU offscreen surface
/// in `wasm_api`, a raster surface in tests), so this never touches the GPU
/// context — the snapshot cache + surface allocation live in `wasm_api`.
///
/// The variant's body is rendered at the surface ORIGIN: `snapshot_base_matrix`
/// cancels the variant's stored `(x, y)` and applies the bake `factor`, so the
/// variant occupies `(0, 0, w·factor, h·factor)` in surface space and its
/// descendants ride along. The walk reuses the SAME `paint_subtree` as a tile
/// paint, so nested fills/strokes/effects/clips/images all render correctly.
///
/// NESTED INSTANCES: an instance INSIDE the variant subtree gets an
/// `EmptyInstanceProvider` here, so it has no snapshot of its own to blit and
/// the walk paints its variant subtree inline instead — correct content, one
/// bake deep rather than a cache per level. Nested IMAGES render normally via
/// the passed `images`.
/// NO LOD / pan: a snapshot is the variant's full content at bake scale.
#[allow(clippy::too_many_arguments)]
pub fn snapshot_variant(
    canvas: &Canvas,
    pool: &ShapesPool,
    modifiers: &Modifiers,
    images: &dyn ImageProvider,
    fonts: &FontStore,
    variant_id: u32,
    variant_x: f32,
    variant_y: f32,
    factor: f32,
    // B.1a — the per-instance override lens for THIS bake. `Some(ctx)` bakes the
    // variant subtree with the group's component-property overrides applied (a
    // hidden child is skipped in the snapshot); `None` bakes the variant as-is
    // (the zero-override / shared-per-variant snapshot, today's behavior).
    overrides: Option<&super::OverrideContext>,
    text_layout: &dyn crate::render::text::TextLayoutProvider,
) {
    canvas.clear(Color::TRANSPARENT);
    let pass = PaintPass {
        pool,
        modifiers,
        // A snapshot has no tile cell — the variant's whole content is wanted,
        // so the cull rect spans everything.
        tile_world: Rect::new(f32::MIN, f32::MIN, f32::MAX, f32::MAX),
        // A snapshot bakes the variant at full detail; the bake `factor` keeps
        // every variant element above 1 px, so the sub-pixel skip is inert here
        // (and stays scale-correct rather than disabled).
        factor,
        // A snapshot bakes the WHOLE padded subtree in one surface — no tile
        // boundary to seam at, so the blur σ is never capped here.
        blur_sigma_cap: f32::INFINITY,
        // A snapshot bakes the variant's full detail (no LOD skip): it's a
        // fixed-resolution intermediate, not a zoom-dependent tile. The per-shape
        // gradient flatten in the walk is inert here — the snapshot `factor` keeps
        // every variant element well above the near-dot threshold.
        show_shadows: true,
        screen_scale: 1.0,
        paint_slice_guides: true,
        images,
        instances: &crate::render::instances::EmptyInstanceProvider,
        // A snapshot wants the WHOLE variant subtree (no tile prune).
        relevant: None,
        fonts,
        // The SAME layouts a tile paint uses. A bake that cannot see them draws a
        // component's card without its caption, and the promotion threshold then
        // decides whether a label exists — which is not a decision a cache is
        // allowed to make. The caller lays text out first and passes it here.
        text_layout,
        // A snapshot bakes the variant's full path detail (no geometry LOD) —
        // 0.0 is the identity threshold (8c.3).
        path_simplify_area: 0.0,
        // A snapshot IS the crisp result a settled tile blits — always full fidelity
        // (shadows / blur / AA on), never the fast-mode path.
        fast_mode: false,
        // B.1a — the group's per-instance override lens, applied to the whole
        // variant subtree so the baked snapshot honors this group's hidden children.
        overrides,
    };
    let base = crate::render::instances::snapshot_base_matrix(variant_x, variant_y, factor);
    canvas.save();
    canvas.concat(&base);
    let mut active = HashSet::new();
    let _ = paint_subtree(canvas, &pass, variant_id, &base, 1.0, 0, &mut active);
    canvas.restore();
}

/// Render node `id`'s subtree into `canvas` for an OFFSCREEN EXPORT (X2 — PNG/JPG
/// bake). CTX-AGNOSTIC exactly like `snapshot_variant`: the caller owns the surface
/// (a GPU offscreen target in `wasm_api`, a raster surface in tests), so this never
/// touches the GPU context. It reuses the SAME `paint_subtree` walk — the one hot
/// paint core — so every fill/stroke/effect/clip/image renders identically to the
/// on-screen canvas.
///
/// Differs from `snapshot_variant` in exactly what an export needs over a snapshot:
///   * the caller supplies the full world→surface `base` matrix (`S(scale) ·
///     T(-origin) · parent_world` — see `engine::export`), so the node lands at its
///     WORLD placement clipped to `origin`-relative export pixels, ancestor
///     transforms included;
///   * the LIVE `instances` + `text_layout` providers are passed IN (a snapshot
///     defers both), so an exported subtree's component instances and text paint
///     rather than dropping out;
///   * `clear` is caller-chosen — TRANSPARENT for PNG, WHITE for JPEG (JPEG has no
///     alpha; flattening onto white matches the mainstream tools' JPG convention).
///
/// `factor` is the export device factor (= `scale`): it drives the pass's per-shape
/// sub-pixel / gradient-perceptibility decisions so they stay scale-correct at the
/// chosen export resolution. Full fidelity throughout — no LOD, no fast-mode, no
/// tile prune (the whole subtree is wanted).
#[allow(clippy::too_many_arguments)]
pub fn paint_export_subtree(
    canvas: &Canvas,
    pool: &dyn ShapeSource,
    modifiers: &Modifiers,
    images: &dyn ImageProvider,
    instances: &dyn InstanceProvider,
    fonts: &FontStore,
    text_layout: &dyn TextLayoutProvider,
    id: u32,
    base: &Matrix,
    factor: f32,
    clear: Color,
) {
    let _ = try_paint_export_subtree(
        canvas,
        pool,
        modifiers,
        images,
        instances,
        fonts,
        text_layout,
        id,
        base,
        factor,
        clear,
    );
}

#[allow(clippy::too_many_arguments)]
pub fn try_paint_export_subtree(
    canvas: &Canvas,
    pool: &dyn ShapeSource,
    modifiers: &Modifiers,
    images: &dyn ImageProvider,
    instances: &dyn InstanceProvider,
    fonts: &FontStore,
    text_layout: &dyn TextLayoutProvider,
    id: u32,
    base: &Matrix,
    factor: f32,
    clear: Color,
) -> Result<(), PaintWalkError> {
    try_paint_export_roots(
        canvas,
        pool,
        modifiers,
        images,
        instances,
        fonts,
        text_layout,
        &[id],
        base,
        factor,
        clear,
    )
}

/// Paint ordered export roots with one clear and one shared full-fidelity pass.
#[allow(clippy::too_many_arguments)]
pub fn paint_export_roots(
    canvas: &Canvas,
    pool: &dyn ShapeSource,
    modifiers: &Modifiers,
    images: &dyn ImageProvider,
    instances: &dyn InstanceProvider,
    fonts: &FontStore,
    text_layout: &dyn TextLayoutProvider,
    roots: &[u32],
    base: &Matrix,
    factor: f32,
    clear: Color,
) {
    let _ = try_paint_export_roots(
        canvas,
        pool,
        modifiers,
        images,
        instances,
        fonts,
        text_layout,
        roots,
        base,
        factor,
        clear,
    );
}

#[allow(clippy::too_many_arguments)]
pub fn try_paint_export_roots(
    canvas: &Canvas,
    pool: &dyn ShapeSource,
    modifiers: &Modifiers,
    images: &dyn ImageProvider,
    instances: &dyn InstanceProvider,
    fonts: &FontStore,
    text_layout: &dyn TextLayoutProvider,
    roots: &[u32],
    base: &Matrix,
    factor: f32,
    clear: Color,
) -> Result<(), PaintWalkError> {
    canvas.clear(clear);
    try_paint_export_root_slice(
        canvas,
        pool,
        modifiers,
        images,
        instances,
        fonts,
        text_layout,
        roots,
        base,
        factor,
    )
}

/// Paint a SLICE of export roots onto an ALREADY-CLEARED canvas. Split out of
/// `paint_export_roots` so a resumable export can paint a few roots per frame
/// without re-clearing what it already painted; the caller owns the one clear.
///
/// `save`/`concat`/`restore` bracket each slice, which is EXACTLY equivalent to
/// one bracket around the whole list: `restore` returns the canvas to the state
/// `save` captured, so slice N+1 starts from the same CTM slice N did. That
/// equivalence is what lets the export split the walk and still be byte-identical
/// to a single-pass bake.
///
/// Inherits `paint_export_roots`'s `too_many_arguments` allow rather than growing
/// a params struct: this is one half of a split pair, and giving one half a struct
/// would make the two read as different kinds of function for no gain.
#[allow(clippy::too_many_arguments)]
pub fn paint_export_root_slice(
    canvas: &Canvas,
    pool: &dyn ShapeSource,
    modifiers: &Modifiers,
    images: &dyn ImageProvider,
    instances: &dyn InstanceProvider,
    fonts: &FontStore,
    text_layout: &dyn TextLayoutProvider,
    roots: &[u32],
    base: &Matrix,
    factor: f32,
) {
    let _ = try_paint_export_root_slice(
        canvas,
        pool,
        modifiers,
        images,
        instances,
        fonts,
        text_layout,
        roots,
        base,
        factor,
    );
}

#[allow(clippy::too_many_arguments)]
pub fn try_paint_export_root_slice(
    canvas: &Canvas,
    pool: &dyn ShapeSource,
    modifiers: &Modifiers,
    images: &dyn ImageProvider,
    instances: &dyn InstanceProvider,
    fonts: &FontStore,
    text_layout: &dyn TextLayoutProvider,
    roots: &[u32],
    base: &Matrix,
    factor: f32,
) -> Result<(), PaintWalkError> {
    let pass = PaintPass {
        pool,
        modifiers,
        // The whole subtree is wanted — no tile cell to cull against.
        tile_world: Rect::new(f32::MIN, f32::MIN, f32::MAX, f32::MAX),
        factor,
        // One surface, no tile boundary to seam a blur at — never cap σ.
        blur_sigma_cap: f32::INFINITY,
        // An export is a crisp, full-fidelity result: shadows on, no LOD skips.
        show_shadows: true,
        screen_scale: factor,
        paint_slice_guides: false,
        images,
        // Whatever the caller supplies. Both export callers pass an EMPTY map,
        // so every instance takes the walk's inline fallback and paints its
        // variant subtree live, through its own override lens — correct, and the
        // only route that works for a variant reading the backdrop, which is
        // never snapshot-baked. Threading a real map through here would need the
        // same fidelity gate the tile pre-pass applies.
        instances,
        // Whole subtree — no tile prune.
        relevant: None,
        fonts,
        // LIVE laid-out text (unlike a variant snapshot, which defers text) — an
        // exported subtree's text paints from the warm layout cache.
        text_layout,
        // Full path detail — 0.0 is the identity threshold (no geometry LOD).
        path_simplify_area: 0.0,
        // Always full fidelity — an export is the crisp result, never the fast path.
        fast_mode: false,
        // No instance-override lens at the export root (the walk enters one itself
        // inside any nested instance's subtree).
        overrides: None,
    };
    // Pre-concat the world→surface CTM onto the canvas — the `paint_subtree`
    // contract (see walk.rs: "The canvas already carries the tile transform …
    // concat'd by the recursion"): the walk ONLY concats each node's LOCAL matrix,
    // so the device transform MUST already be on the canvas. `paint_tile` does the
    // same (translate + scale before the walk). Without it a node NOT at world
    // origin painted at its raw world coords — OFF the `dw × dh` surface → a blank
    // export. `base` = S(scale) · T(-origin) · parent_world, so the export root
    // lands at `(0, 0, w·scale, h·scale)` and its descendants ride along.
    canvas.save();
    canvas.concat(base);
    // parent_matrix stays `base` (no separate world `parent_world` needed): the
    // walk's `world_matrix` is consumed ONLY for tile culling — which an export
    // disables via the infinite `tile_world` above — and as the child/instance
    // parent_matrix, threaded self-consistently with the canvas (never to place a
    // draw). Its absolute value is therefore inert for an export; only the canvas
    // CTM positions the paint.
    let mut active = HashSet::new();
    let mut result = Ok(());
    for &id in roots {
        if let Err(error) = paint_subtree(canvas, &pass, id, base, 1.0, 0, &mut active) {
            result = Err(error);
            break;
        }
    }
    canvas.restore();
    result
}
