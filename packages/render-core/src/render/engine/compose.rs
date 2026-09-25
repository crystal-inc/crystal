use super::tile_space::tile_device_rect;
use super::{alloc_render_target, BleedScratches, RenderState};
use crate::render::background::{paint_background, paint_pixel_grid_overlay};
use crate::render::bleed::{bake_tile_with_bleed, bleed_bucket_for};
use crate::render::chrome::paint_chrome_with_strokes;
use crate::render::images::ImageProvider;
use crate::render::instances::InstanceProvider;
use crate::render::paint::relevant_ids_for_tile;
use crate::render::text::TextLayoutProvider;
use crate::render::{paint_tile, LodFlags, Viewport};
use crate::scene::modifiers::Modifiers;
use crate::scene::shape::Shape;
use crate::scene::shapes_pool::ShapesPool;
use crate::tiles::grid::{Tile, TileGrid, TILE_SIZE};
use crate::tiles::pool::TexturePool;
use skia_safe::{gpu, sampling_options::FilterMode, Color, Paint, SamplingOptions, Surface};

/// Acquire (or reuse) the tile's GPU Surface and rasterize the scene into it.
/// A freshly-acquired Surface is an offscreen 512² render target on the GL ctx.
///
/// TILE-LOCAL WALK (C.8): the `relevant` prune set for this tile is built from
/// `grid.ids_in(tile)` (the candidates the indexer placed here) ∪ their
/// ancestors, and handed to `paint_tile` so the DFS only descends into subtrees
/// touching the tile — per-tile paint cost stops scaling with total scene size.
/// An empty/absent bucket yields an empty `relevant`, so a tile with no
/// candidate paints nothing (the prune skips every root).
#[allow(clippy::too_many_arguments)]
pub(super) fn paint_one_tile(
    ctx: &mut gpu::DirectContext,
    textures: &mut TexturePool<Surface>,
    pool: &ShapesPool,
    grid: &TileGrid,
    modifiers: &Modifiers,
    viewport: &Viewport,
    images: &dyn ImageProvider,
    instances: &dyn InstanceProvider,
    text_layout: &dyn TextLayoutProvider,
    bleed: &mut BleedScratches,
    lod: LodFlags,
    fast_mode: bool,
    tile: Tile,
) {
    #[cfg(debug_assertions)]
    let _function_scope = crate::diagnostics::functions::Scope::enter(
        crate::diagnostics::functions::Function::TilePaint,
    );
    // METRICS (8a.1): classify this scheduled tile BEFORE the (re)bake. A tile
    // with a resident texture is a cache HIT (scheduled because it's dirty → a
    // re-bake of cached pixels); an absent texture is a cache MISS (a fresh
    // rasterization). On the cold first frame every scheduled tile is a miss.
    // Either way the paint closure below runs, so the tile is rasterized — a
    // distinct counter so a future re-bake-of-cached path (8d) reads cleanly.
    if textures.contains(tile) {
        crate::metrics::with_metrics(|m| m.cache_hits = m.cache_hits.saturating_add(1));
    } else {
        crate::metrics::with_metrics(|m| m.cache_misses = m.cache_misses.saturating_add(1));
    }
    crate::metrics::with_metrics(|m| m.tiles_rerastered = m.tiles_rerastered.saturating_add(1));

    // `acquire` evicts the farthest tile first if the pool is full, so byte usage
    // stays within budget. The `make` closure builds a new offscreen surface.
    // We can't borrow `ctx` inside the FnOnce AND pass it mutably elsewhere, so
    // build the surface up-front only when absent.
    if !textures.contains(tile) {
        #[cfg(debug_assertions)]
        let _diagnostic_scope = crate::diagnostics::functions::Scope::enter(
            crate::diagnostics::functions::Function::TileSurfaceAcquire,
        );
        // RECYCLE the evicted tile's GPU surface instead of allocating a new render
        // target per new tile. Allocating a render target (FBO) at render time is an
        // implicit `glFinish` pipeline stall (Ganesh's `glCheckFramebufferStatus`),
        // measured at ~2 ms PER PLAIN tile — so a pan re-rastering 25–48 fresh tiles
        // spent 50–86 ms in the flush even with ZERO blur/content. `reclaim_slot`
        // hands back the farthest tile's surface when the pool is full; we `clear`
        // it and repaint (no FBO churn). Only a non-full pool (warming up) allocates.
        let surface = match textures.reclaim_slot() {
            Some(mut recycled) => {
                recycled.canvas().clear(Color::TRANSPARENT);
                recycled
            }
            None => {
                let surface = alloc_render_target(ctx, TILE_SIZE as i32, TILE_SIZE as i32);
                // If the GPU can't allocate the target, skip this tile (it stays
                // uncached → rescheduled next frame). Never panic on the render thread.
                let Some(surface) = surface else {
                    return;
                };
                surface
            }
        };
        textures.insert_directly(tile, surface);
    }

    // TILE-LOCAL PRUNE SET (C.8): candidates (grid bucket) ∪ ancestors. The index
    // is scale-invariant (canonical), so query by this BAKE tile's WORLD footprint
    // instead of a same-space tile key. Empty when no shape overlaps — then
    // `paint_tile` paints nothing for this tile.
    let region = query_paint_region(
        grid,
        pool,
        crate::tiles::grid::tile_baked_world_rect(tile, viewport.factor()),
        viewport.factor(),
    );
    let bucket = region.bucket;
    let relevant = region
        .relevant
        .unwrap_or_else(|| relevant_ids_for_tile(&region.candidates, pool));

    // Paint into the (now-present) tile surface.
    if let Some(surface) = textures.get_mut(tile) {
        let paint_into = |canvas: &skia_safe::Canvas| {
            paint_tile(
                canvas,
                tile,
                bucket,
                pool,
                modifiers,
                viewport,
                images,
                instances,
                text_layout,
                lod,
                fast_mode,
                Some(&relevant),
            );
        };
        match (bucket > 0).then(|| bleed.get(ctx, bucket)).flatten() {
            // A3b: route the bake through the bleed scratch — `paint_tile`
            // draws one margin in from its top-left and the helper copies the
            // center TILE_SIZE² back (Src — the bake fully owns the tile). The
            // factor is `viewport.factor()`, the SAME value the direct path
            // passes; `paint_tile` composes its tile transform ON TOP of the
            // +margin base, so the center extract is byte-identical to a
            // direct bake for content that doesn't sample the margin.
            Some(scratch) => {
                bake_tile_with_bleed(scratch, surface, bucket, paint_into);
            }
            // Direct bake (bucket 0, or a scratch alloc failure): `paint_tile`
            // clears the tile and owns the whole transform — the pre-A3b path.
            None => paint_into(surface.canvas()),
        }
    }
}

pub(super) struct PaintRegion {
    pub candidates: std::collections::HashSet<u32>,
    relevant: Option<std::collections::HashSet<u32>>,
    bucket: i32,
}

/// Candidates and ancestor context for the pixels a paint region samples.
/// Resource preparation uses the same expanded query as tile painting so blur
/// margins cannot paint resources that the preparation pass never admitted.
pub(super) fn query_paint_region(
    grid: &TileGrid,
    pool: &ShapesPool,
    mut world: crate::tiles::grid::Bounds,
    factor: f32,
) -> PaintRegion {
    #[cfg(debug_assertions)]
    let _function_scope = crate::diagnostics::functions::Scope::enter(
        crate::diagnostics::functions::Function::RegionQuery,
    );
    let mut candidates = grid.ids_in_world(&world);
    // Resource discovery only needs candidates. Ancestors are needed for the
    // raster walk, or to resolve effects that expand the sampled region.
    let mut relevant =
        (pool.effect_node_count() > 0).then(|| relevant_ids_for_tile(&candidates, pool));
    let bucket = relevant
        .as_ref()
        .map_or(0, |ids| tile_bleed_bucket(pool, ids, factor));
    if bucket > 0 {
        let pad = bucket as f32 / factor;
        world.x -= pad;
        world.y -= pad;
        world.w += 2.0 * pad;
        world.h += 2.0 * pad;
        candidates = grid.ids_in_world(&world);
        relevant = None;
    }
    PaintRegion {
        candidates,
        relevant,
        bucket,
    }
}

/// The bleed bucket a tile's bake needs: the smallest bucket covering the
/// largest blur extent (3σ = 1.5·radius × device factor) among the tile's
/// relevant nodes (candidates ∪ ancestors — a blurred container wraps its
/// subtree, so it is in the ancestor closure whenever its content is).
///
/// BOTH blur kinds count, for mirrored reasons: a LAYER blur WRITES up to 3σ
/// past the tile edge, and a BACKGROUND blur READS up to 3σ past it (its
/// backdrop filter samples the scratch's rendered pixels). Either way the
/// margin band has to hold real neighbouring content, or the two sides of a
/// tile boundary resolve the same blur differently and it seams. Drop/inner
/// shadows are geometric filters and need no margin (see `render/bleed.rs`).
pub(crate) fn tile_bleed_bucket(
    pool: &ShapesPool,
    relevant: &std::collections::HashSet<u32>,
    factor: f32,
) -> i32 {
    #[cfg(debug_assertions)]
    let _function_scope = crate::diagnostics::functions::Scope::enter(
        crate::diagnostics::functions::Function::BleedBucket,
    );
    let mut need: f32 = 0.0;
    for &id in relevant {
        let Some(s) = pool.get(id) else { continue };
        need = need.max(margin_claimed_by(s));
        // An INSTANCE carries no effects of its own while inheriting, and the
        // variant it draws is not in `relevant` — the tile's ancestor closure
        // walks parents, and a variant is not an instance's parent. Reading only
        // the instance's own bag hands a blurred component a zero margin, and it
        // seams at every tile boundary it crosses. The snapshot path is not an
        // escape: a variant whose subtree reads the backdrop is deliberately kept
        // off it, so this IS where a frosted component paints.
        if let Some(variant) = s.instance_variant.and_then(|vid| pool.get(vid)) {
            need = need.max(margin_claimed_by(variant));
        }
    }
    bleed_bucket_for(need * factor)
}

/// The bleed margin one shape's own visible effects claim, in local units.
fn margin_claimed_by(shape: &Shape) -> f32 {
    let mut need: f32 = 0.0;
    for e in shape.effects.iter().filter(|e| e.visible) {
        if crate::render::effects::claims_bleed_margin(e) {
            need = need.max(1.5 * e.radius);
        }
    }
    need
}

/// 7a.3: draw the editor CHROME (selection + handles, snap lines, marquee, hover,
/// container labels, remote cursors) as a SCREEN-SPACE pass over the already-blit
/// content. Uses the SAME `state.viewport` the blit used, so the chrome is
/// sync-by-construction. No clip, no transform on the canvas — `paint_chrome`
/// projects each world box to device px itself. Empty `ChromeState` draws nothing.
/// Run + TIME the four compose passes the paint path ends with:
/// `blit_visible` (incl. the canvas-background pass), `blit_chrome`, and the
/// GPU `flush_and_submit`. Each pass is bracketed with the
/// REAL monotonic clock (`metrics::now`) and its µs stamped onto the per-frame
/// metrics.
/// DEV-TOOLS: outline each cached tile on the screen canvas using the SAME
/// world→device projection as `blit_visible`, so an outline lands exactly where
/// the tile's pixels were composited. GREEN = a current-factor (crisp) tile;
/// ORANGE = a stale-factor (stretched) tile. A ghost / orphaned / misplaced tile
/// shows as an outline where no content should be — the direct visual for the
/// "incomplete copies in random places" report.
fn draw_tile_debug_overlay(state: &mut RenderState) {
    use skia_safe::{Paint, PaintStyle, Rect};
    let vp = state.content_viewport();
    // CURRENT BAKE factor — for the green/orange classification. A tile baked at
    // the current `bake_scale` is correct even when STRETCHED to a clamped/unsettled
    // live zoom (so it's "green"); only a tile from an OLD `bake_scale` is a ghost
    // ("orange"). Comparing to the live factor would paint every correctly-stretched
    // tile orange at any clamped zoom — misleading.
    let current_bake = state.bake_scale * vp.dpr;
    let (screen_w, screen_h) = (vp.surface_w, vp.surface_h);
    let tiles: Vec<(Tile, f32)> = state.bake_factors.iter().map(|(&t, &bf)| (t, bf)).collect();
    let canvas = state.screen.canvas();
    for ((col, row), bf) in tiles {
        if bf <= 0.0 {
            continue;
        }
        let r = tile_device_rect((col, row), bf, &vp);
        if r.right <= 0.0 || r.bottom <= 0.0 || r.left >= screen_w || r.top >= screen_h {
            continue;
        }
        let is_current = (bf - current_bake).abs() <= 1e-3;
        let mut paint = Paint::default();
        paint.set_anti_alias(false);
        paint.set_style(PaintStyle::Stroke);
        paint.set_stroke_width(1.0);
        // ARGB: translucent green (current) / orange (stale).
        paint.set_color(if is_current { 0x9000_FF00 } else { 0xC0FF_8000 });
        canvas.draw_rect(
            Rect::new(r.left + 0.5, r.top + 0.5, r.right - 0.5, r.bottom - 0.5),
            &paint,
        );
    }
}

pub(super) fn time_compose_passes(state: &mut RenderState) {
    #[cfg(debug_assertions)]
    let _diagnostic_scope = crate::diagnostics::functions::Scope::enter(
        crate::diagnostics::functions::Function::Compose,
    );

    let t = crate::metrics::now();
    blit_visible(state);
    crate::metrics::with_metrics(|m| m.blit_visible_us = crate::metrics::elapsed_us(t));

    // DEV-TOOLS: tile boundaries on top of the composited tiles (before chrome, so
    // chrome stays readable). Off unless the profiler toggled it on.
    if state.debug_tiles {
        draw_tile_debug_overlay(state);
    }

    // PIXEL-GRID OVERLAY: the fine 1px grid drawn OVER the composited content
    // and UNDER chrome — a precision aid that reads on TOP of
    // elements at high zoom. A no-op below the pixel-grid fade-in band (a single
    // comparison), so it costs nothing at normal working zoom — untimed for that
    // reason (no metrics-struct field for a pass that's usually a no-op).
    blit_pixel_grid_overlay(state);

    let t = crate::metrics::now();
    blit_chrome(state);
    crate::metrics::with_metrics(|m| m.blit_chrome_us = crate::metrics::elapsed_us(t));

    let t = crate::metrics::now();
    {
        #[cfg(debug_assertions)]
        let _diagnostic_scope = crate::diagnostics::functions::Scope::enter(
            crate::diagnostics::functions::Function::ComposeSubmit,
        );
        state.ctx.flush_and_submit();
    }
    crate::metrics::with_metrics(|m| m.flush_submit_us = crate::metrics::elapsed_us(t));
}

/// The fine pixel-grid PRECISION OVERLAY (see `paint_pixel_grid_overlay`), drawn
/// OVER the composited content and UNDER chrome so at high zoom the grid
/// reads on TOP of elements. A no-op below the pixel-grid fade-in band.
fn blit_pixel_grid_overlay(state: &mut RenderState) {
    let background = state
        .background
        .get()
        .expect("render host must supply background before composition");
    paint_pixel_grid_overlay(state.screen.canvas(), background, &state.viewport);
}

fn blit_chrome(state: &mut RenderState) {
    #[cfg(debug_assertions)]
    let _diagnostic_scope = crate::diagnostics::functions::Scope::enter(
        crate::diagnostics::functions::Function::ComposeChrome,
    );

    let size = (state.screen.width(), state.screen.height());
    paint_chrome_with_strokes(
        state.screen.canvas(),
        &state.chrome,
        &state.viewport,
        &state.fonts,
        state.lod_flags.show_labels,
        |canvas, batches| {
            state
                .coverage
                .draw(&mut state.ctx, canvas, size, state.budget, batches)
        },
    );
}

/// STALE-SCALE BLIT (Chrome-cc model). Compose every CACHED tile onto the screen
/// by mapping its baked WORLD region to the CURRENT device rect — so a texture
/// baked at one scale is drawn STRETCHED to the current continuous scale
/// (blurry-but-instant) and a freshly re-baked current-scale tile is drawn crisp.
/// The screen is filled from whatever is cached EVERY frame → never blank during a
/// zoom, and the re-bake of the new band's tiles spreads incrementally over the
/// timeslice instead of a single synchronous spike.
///
/// PROJECTION MATH. A tile `(col, row)` baked at device factor `bf = bake_scale ×
/// dpr` covers the WORLD rect:
///   world.x0 = col·TILE_SIZE / bf,   world.x1 = (col+1)·TILE_SIZE / bf
/// (a 512-device-px tile at factor `bf` spans `512/bf` world units). Re-project to
/// the CURRENT viewport (factor `cf = current_scale × dpr`, world pan `tx,ty`):
///   device.x = world.x · cf + tx · cf   (pan is world-units × cf)
/// so the tile's on-screen rect is `[world·cf + pan_dev, (world+span)·cf + pan_dev)`.
/// When `bf == cf` (tile baked at the current scale) the stretch is 1:1 and the
/// rect is identical to the legacy unscaled blit.
///
/// LAYERING. Tiles are drawn coarsest-first: STALE tiles (baked at a factor ≠ the
/// current factor) form the blurry background, then CURRENT-factor tiles are drawn
/// on top — so as the new band's tiles re-bake they progressively sharpen the view
/// over the stale backdrop. Within each group order is unspecified (the tiles
/// don't overlap in their own group, so order is immaterial there).
///
/// ANTI-COW CONTRACT: each tile is composited via `Surface::draw_image_rect` on a
/// SNAPSHOT taken + consumed WITHIN this call (never held across a frame). The
/// snapshot of tile T is taken AFTER T was (re)painted this frame and dropped
/// before the next frame repaints T, so no `Image` outlives a write to its backing
/// Surface — the copy-on-write full-texture copy hazard never triggers. (We can't
/// use `Surface::draw` here because it composites at 1:1 device offset only, with
/// no scale-stretch; `draw_image_rect` maps the tile image into an arbitrary dest
/// rect, which is what the stale-scale stretch needs.)
fn blit_visible(state: &mut RenderState) {
    #[cfg(debug_assertions)]
    let _diagnostic_scope = crate::diagnostics::functions::Scope::enter(
        crate::diagnostics::functions::Function::ComposeVisible,
    );

    // The stale-blit composes ALL cached tiles (any bake factor), culled to the
    // screen rect below — a "visible tiles" range in the CURRENT space wouldn't
    // cover stale-factor tiles anyway.
    let vp = state.viewport;
    let current_factor = vp.factor();
    // GHOST DETECTION: count tiles composed + those drawn with a stale bake factor
    // (≠ current band) — the latter are the ghosts visible on screen this frame.
    let mut blitted_count = 0u32;
    let mut stale_blitted_count = 0u32;
    // Pan offset in DEVICE pixels: world pan × current factor.
    let screen_w = vp.surface_w;
    let screen_h = vp.surface_h;
    let (gesture_tx, gesture_ty) = state.compositor_translation.unwrap_or((0.0, 0.0));
    let gesture_dx = gesture_tx * current_factor;
    let gesture_dy = gesture_ty * current_factor;
    let translated = |mut rect: skia_safe::Rect| {
        rect.offset((gesture_dx, gesture_dy));
        rect
    };

    // Linear sampling so a stretched stale tile is smoothly interpolated rather
    // than blocky during the (brief) window before the crisp re-bake lands.
    let sampling = SamplingOptions::from(FilterMode::Linear);

    // Order: stale (factor ≠ current) tiles first as the blurry backdrop, then
    // current-factor tiles on top so re-baked tiles sharpen the view progressively.
    // `bake_factors` holds exactly the pool's live keys (kept in lockstep).
    let mut staged: Vec<(Tile, f32)> = state
        .bake_factors
        .iter()
        .map(|(&tile, &bf)| (tile, bf))
        .collect();
    staged.sort_by(|a, b| {
        let a_current = (a.1 - current_factor).abs() <= f32::EPSILON;
        let b_current = (b.1 - current_factor).abs() <= f32::EPSILON;
        // false (stale) sorts before true (current): stale drawn first (under).
        a_current.cmp(&b_current)
    });

    // Split the borrow: the screen canvas + each tile surface are distinct
    // Surfaces, both living in `state` (different fields → no alias). The
    // background state is read here too (a Copy struct, distinct field).
    let bake_scale = state.bake_scale;
    let RenderState {
        screen,
        textures,
        background,
        retained_prev,
        bake_factors,
        ..
    } = &mut *state;
    let canvas = screen.canvas();

    // CANVAS-BACKGROUND PASS (9b.5). Paint the page baseline each frame BEFORE
    // compositing the content tiles: the document's background color (honored, not
    // the old hardcoded grey) and the dot grid — in screen space, BEHIND the
    // content (the fine pixel grid is a separate OVER-content overlay pass). This
    // both establishes the correct page color AND serves as the required clear (a
    // stale-scale projection no longer
    // guarantees the cached tiles tile the screen edge-to-edge — a stretched set
    // can under-cover when zooming out — so the edge-to-edge fill is mandatory).
    let background = background
        .get()
        .expect("render host must supply background before composition");
    paint_background(canvas, background, &vp);

    // RETAIN UNDER-LAYER (coverage-aware retain). Draw the PREVIOUS generation's tile
    // snapshots (taken at the settle bump) UNDER the fresh tiles, stretched to the
    // current viewport by the SAME projection. The fresh current-factor tiles
    // over-paint them where baked; they only show through the gap the >48-cap re-bake
    // hasn't filled yet, so the periphery is never blank during a settle — it just
    // sharpens. EMPTY at rest, so a static (golden) frame skips this entirely. The
    // per-frame coverage-drain (frame.rs) drops each once a current-factor tile covers
    // its region.
    for (tile, rt) in retained_prev.iter() {
        // ZOOM-END DOUBLE-COMPOSITE GUARD (backlog 17 — the one-frame "shadow got
        // stronger" flash when a zoom stops). The retained entry is a snapshot OF
        // the live tile taken at the settle bump; until that tile re-bakes at the
        // new factor the live pool still holds the SAME pixels and the staged loop
        // below draws them at the SAME projection — drawing the retained copy too
        // composites every SEMI-TRANSPARENT pixel (shadow tails, blur halos, AA
        // edges) twice. Skip while the identical live copy exists; once the live
        // tile re-bakes (factor flips to current), the retained copy becomes the
        // only old-content source for the uncovered periphery and draws again.
        if textures.contains(*tile)
            && bake_factors
                .get(tile)
                .is_some_and(|&bf| (bf - rt.factor).abs() <= 1e-3)
        {
            continue;
        }
        let dest = translated(tile_device_rect(*tile, rt.factor, &vp));
        if dest.right <= 0.0 || dest.bottom <= 0.0 || dest.left >= screen_w || dest.top >= screen_h
        {
            continue;
        }
        // SHARPENING-FRONTIER GUARD (same flash, second half): while the drain is
        // in flight a retained tile is only PARTIALLY covered by fresh
        // current-factor tiles — its covered part would composite under the fresh
        // content (old shadow + new shadow = double darkening along the moving
        // frontier). Clip the covered sub-rects OUT of the retained draw: each
        // screen region then shows exactly ONE source (fresh where baked, retained
        // where not — the cc coverage-iterator rule, applied at draw time).
        canvas.save();
        let world = crate::tiles::grid::tile_baked_world_rect(*tile, rt.factor);
        let current_bake_factor = bake_scale * vp.dpr;
        for t in crate::tiles::grid::world_to_tiles(&world, bake_scale, vp.dpr).tiles() {
            let covered = textures.contains(t)
                && bake_factors
                    .get(&t)
                    .is_some_and(|&bf| (bf - current_bake_factor).abs() <= 1e-3);
            if covered {
                let cover_dest = translated(tile_device_rect(t, current_bake_factor, &vp));
                canvas.clip_rect(cover_dest, skia_safe::ClipOp::Difference, false);
            }
        }
        canvas.draw_image_rect_with_sampling_options(
            &rt.image,
            None,
            dest,
            sampling,
            &Paint::default(),
        );
        canvas.restore();
    }

    for (tile, bf) in staged {
        if bf <= 0.0 {
            continue; // guard against a garbage factor (never happens with real dpr/scale).
        }
        let Some(surface) = textures.get_mut(tile) else {
            continue; // evicted between prune and now (shouldn't happen) — skip.
        };
        // The tile's baked WORLD rect projected to the CURRENT device rect.
        let dest = translated(tile_device_rect(tile, bf, &vp));

        // Cull tiles fully off-screen (cheap; the dest rect is in device px).
        if dest.right <= 0.0 || dest.bottom <= 0.0 || dest.left >= screen_w || dest.top >= screen_h
        {
            continue;
        }
        blitted_count += 1;
        if (bf - current_factor).abs() > 1e-3 {
            stale_blitted_count += 1;
        }

        // ANTI-COW: snapshot is taken + drawn + dropped here, never held across a
        // frame (the tile is repainted on a LATER frame, by which point this Image
        // is long gone). `draw_image_rect_with_sampling_options` stretches the tile
        // image into the dest rect with linear sampling.
        let image = surface.image_snapshot();
        canvas.draw_image_rect_with_sampling_options(
            &image,
            None,
            dest,
            sampling,
            &Paint::default(),
        );
    }

    crate::metrics::with_metrics(|m| {
        m.tiles_blitted = blitted_count;
        m.stale_tiles_blitted = stale_blitted_count;
    });
}

#[cfg(test)]
mod tests {
    use super::tile_bleed_bucket;
    use crate::scene::paint_data::{BlendMode, Effect, EffectKind};
    use crate::scene::shape::{Kind, Shape};
    use crate::scene::shapes_pool::ShapesPool;

    fn blurred(id: u32, kind: EffectKind, radius: f32) -> Shape {
        Shape {
            id,
            kind: Kind::Rect,
            w: 100.0,
            h: 100.0,
            effects: vec![Effect {
                kind,
                blend_mode: BlendMode::Normal,
                visible: true,
                rgba: 0,
                offset: (0.0, 0.0),
                radius,
                spread: 0.0,
            }],
            ..Shape::default()
        }
    }

    #[test]
    fn region_expansion_keeps_resources_across_a_tile_edge_for_ancestor_and_variant_blur() {
        use super::query_paint_region;
        use crate::tiles::grid::{Bounds, TileGrid, TileRange};
        use std::collections::HashSet;
        for inherited_variant in [false, true] {
            for factor in [0.05, 1.0, 4.0] {
                let mut pool = ShapesPool::new();
                pool.upsert(blurred(1, EffectKind::BackgroundBlur, 40.0));
                pool.upsert(Shape {
                    id: 2,
                    parent: if inherited_variant { 0 } else { 1 },
                    kind: if inherited_variant {
                        Kind::Instance
                    } else {
                        Kind::Rect
                    },
                    instance_variant: inherited_variant.then_some(1),
                    ..Shape::default()
                });
                pool.upsert(Shape {
                    id: 3,
                    ..Shape::default()
                });
                let mut grid = TileGrid::new();
                grid.update(
                    2,
                    TileRange {
                        min_col: 0,
                        max_col: 0,
                        min_row: 0,
                        max_row: 0,
                    },
                );
                grid.update(
                    3,
                    TileRange {
                        min_col: 1,
                        max_col: 1,
                        min_row: 0,
                        max_row: 0,
                    },
                );
                let region = query_paint_region(
                    &grid,
                    &pool,
                    Bounds {
                        x: 0.,
                        y: 0.,
                        w: 512.,
                        h: 512.,
                    },
                    factor,
                );
                assert!(region.bucket > 0);
                assert_eq!(region.candidates, HashSet::from([2, 3]));
                let context = region
                    .relevant
                    .unwrap_or_else(|| super::relevant_ids_for_tile(&region.candidates, &pool));
                let expected = if inherited_variant {
                    HashSet::from([2, 3])
                } else {
                    HashSet::from([1, 2, 3])
                };
                assert_eq!(context, expected);
            }
        }
    }

    #[test]
    fn region_without_effects_preserves_parent_context_for_painting() {
        use super::query_paint_region;
        use crate::tiles::grid::{Bounds, TileGrid, TileRange};
        use std::collections::HashSet;
        let mut pool = ShapesPool::new();
        pool.upsert(Shape {
            id: 1,
            kind: Kind::Frame,
            ..Shape::default()
        });
        pool.upsert(Shape {
            id: 2,
            parent: 1,
            ..Shape::default()
        });
        let mut grid = TileGrid::new();
        grid.update(
            2,
            TileRange {
                min_col: -1,
                max_col: -1,
                min_row: 0,
                max_row: 0,
            },
        );
        let region = query_paint_region(
            &grid,
            &pool,
            Bounds {
                x: -512.,
                y: 0.,
                w: 512.,
                h: 512.,
            },
            2.,
        );
        assert_eq!(region.bucket, 0);
        assert_eq!(region.candidates, HashSet::from([2]));
        let context = region
            .relevant
            .unwrap_or_else(|| super::relevant_ids_for_tile(&region.candidates, &pool));
        assert_eq!(context, HashSet::from([1, 2]));
    }

    /// A backgroundBlur READS the scratch's rendered pixels just as a layer blur
    /// WRITES into them, so it must claim the same margin. Budgeting only the
    /// layer blur leaves a frosted panel straddling a tile boundary resolving
    /// its blur against blank margin on one side — a seam down the join.
    #[test]
    fn both_blur_kinds_claim_the_same_bleed_margin() {
        let mut layer = ShapesPool::new();
        layer.upsert(blurred(1, EffectKind::Blur, 40.0));
        let mut backdrop = ShapesPool::new();
        backdrop.upsert(blurred(1, EffectKind::BackgroundBlur, 40.0));
        let relevant = std::collections::HashSet::from([1u32]);

        let layer_bucket = tile_bleed_bucket(&layer, &relevant, 1.0);
        assert!(layer_bucket > 0, "a layer blur needs a margin");
        assert_eq!(
            tile_bleed_bucket(&backdrop, &relevant, 1.0),
            layer_bucket,
            "a backgroundBlur of the same radius needs the same margin",
        );
    }

    /// An INSTANCE inherits its appearance, so its own effects bag is empty and
    /// the variant it draws is not in the tile's relevant set — that set walks
    /// parents, and a variant is not an instance's parent. Reading only the
    /// instance would budget nothing, and a frosted component would seam at every
    /// tile boundary it crosses. Not hypothetical: a variant whose subtree reads
    /// the backdrop is deliberately kept off the snapshot path, so this is
    /// exactly where such a component paints.
    #[test]
    fn an_inheriting_instance_claims_the_margin_its_variant_needs() {
        let mut pool = ShapesPool::new();
        pool.upsert(blurred(10, EffectKind::BackgroundBlur, 40.0));
        let mut instance = Shape {
            id: 20,
            kind: Kind::Instance,
            w: 100.0,
            h: 100.0,
            ..Shape::default()
        };
        instance.instance_variant = Some(10);
        pool.upsert(instance);

        let direct = tile_bleed_bucket(&pool, &std::collections::HashSet::from([10u32]), 1.0);
        assert!(direct > 0, "the variant itself needs a margin");
        assert_eq!(
            tile_bleed_bucket(&pool, &std::collections::HashSet::from([20u32]), 1.0),
            direct,
            "an instance of it needs the same margin, though it carries no effects",
        );
    }

    /// A shadow is a geometric filter Skia evaluates from the path, so it lands
    /// correctly however far outside the scratch it sits — no margin owed.
    #[test]
    fn a_shadow_alone_claims_no_bleed_margin() {
        let mut pool = ShapesPool::new();
        pool.upsert(blurred(1, EffectKind::DropShadow, 40.0));
        assert_eq!(
            tile_bleed_bucket(&pool, &std::collections::HashSet::from([1u32]), 1.0),
            0,
        );
    }
}

#[cfg(all(test, feature = "metal", target_os = "macos"))]
#[path = "compose_chrome_tests_metal.rs"]
mod chrome_tests_metal;
