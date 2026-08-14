//! Vector-PDF export entry: `RenderState::export_node_pdf` + `bake_effect_islands`.
//! Shares the bounds/matrix helpers in the parent `export` module.

use skia_safe::{Color, Image, Matrix};

use super::{export_bounds, parent_world_matrix, slice_region_base};
use crate::export::framing::{export_paintability, ExportFraming, ExportPaintability};
use crate::export::pdf::{
    effect_disposition, emit_pdf, emit_slice_region_pdf, EffectDisposition,
    EffectSubtreeBoundsPlan, EffectSubtreeProjection, ExportReport, PdfExportError,
    PdfImageResolver, RasterIsland, SkiaTypefaceEmbedder,
};
use crate::render::engine::providers::{ExportAssets, RenderedInstances, TextLayouts};
use crate::render::engine::raster::ensure_cpu_source;
use crate::render::engine::text_nodes::text_layout_job;
use crate::render::engine::{alloc_render_target, OverrideTextLayoutCache, RenderState};
use crate::render::paint::try_paint_export_subtree;
use crate::render::text::{layout_text, CachedText};
use crate::scene::shape::Kind;
use crate::scene::shapes_pool::{
    SceneWalk, SceneWalkError, SceneWalkEvent, SceneWalkOptions, ShapeSource,
};

impl RenderState {
    /// Export node `id`'s subtree as a resolution-independent **vector PDF** (Task
    /// 5.3). Unlike `export_node` (which bakes to a raster surface), this walks the
    /// SAME scene mirror and emits geometry / paints / clips / images as PDF
    /// operators via the `export::pdf` emitter — reusing THIS module's
    /// `export_bounds` / `parent_world_matrix` for the page size + world→page base,
    /// so the vector page frames the exact region the raster bake would.
    ///
    /// `contents_only` matches `export_node`: `true` sizes the page to the node's
    /// own box (children outside it are clipped by the media box), `false` unions
    /// the whole subtree's visual bounds. Returns the PDF bytes + an `ExportReport`
    /// of every lossy conversion (angular/diamond flatten, stroke-alignment
    /// approximation, deferred text, …), or a typed `PdfExportError` for a hard
    /// failure. Deterministic for a given scene.
    ///
    /// TEXT is emitted as SUBSET-EMBEDDED font glyphs (Task 5.4). EFFECTS that the
    /// vector policy can't represent — drop/inner shadow, layer blur — are
    /// RASTER-ISOLATED (Task 5.5): the smallest safe subtree owning the effect is
    /// baked ONCE (via `paint_export_subtree`, the same effects math the raster
    /// export runs) into an island image and embedded at its place, reported
    /// `effect-rasterized`; a `backgroundBlur` backdrop is reported
    /// `backdrop-unsupported` (omitted). Host wiring (wasm/native FFI + the TS
    /// `ExportChannel`) is Task 5.6 — this is the Rust export entry only.
    pub fn export_node_pdf(
        &mut self,
        id: u32,
        contents_only: bool,
    ) -> Result<(Vec<u8>, ExportReport), PdfExportError> {
        let requested = self.pool.get(id).ok_or(PdfExportError::UnknownNode)?;
        let framing = ExportFraming::for_kind(&requested.kind);
        if framing == ExportFraming::NodeSubtree && !requested.visible {
            return Err(PdfExportError::HiddenRoot);
        }
        // Slice export is committed document output: live drag/resize overlays,
        // just like pan/zoom and chrome, cannot move either artwork or crop.
        let export_modifiers = if framing == ExportFraming::DocumentRegion {
            crate::scene::modifiers::Modifiers::new()
        } else {
            self.modifiers.clone()
        };
        let roots = if framing == ExportFraming::DocumentRegion {
            self.pool.roots().to_vec()
        } else {
            vec![id]
        };

        // Collect the subtree's image asset ids AND lay out its text — one walk,
        // mirroring the raster `export_node` pre-pass (text is laid out regardless
        // of viewport visibility, because the frame cache evicts off-screen text).
        let mut asset_ids = std::collections::HashSet::new();
        let mut text_layouts: std::collections::HashMap<u32, CachedText> =
            std::collections::HashMap::new();
        let mut walk = SceneWalk::new(
            &self.pool,
            &roots,
            SceneWalkOptions {
                follow_instance_variants: true,
                visible_only: false,
            },
        );
        while let Some(event) = walk.next_event().map_err(pdf_walk_error)? {
            let SceneWalkEvent::Enter(nid) = event else {
                continue;
            };
            if let Some(shape) = self.pool.get(nid) {
                for image in shape.visible_image_refs() {
                    asset_ids.insert(image.asset_id);
                }
            }
            if let Some((version, box_w, box_h, stroke)) =
                text_layout_job(&self.pool, &export_modifiers, nid)
            {
                if let Some(text) = self.pool.get(nid).and_then(|s| s.text.as_ref()) {
                    text_layouts.insert(
                        nid,
                        layout_text(&self.fonts, text, box_w, box_h, version, stroke),
                    );
                }
            }
        }

        // Materialize the subtree's image assets to RGBA (the SAME retained
        // `cpu_source` the raster export uses), then hand the emitter a resolver
        // over them so it never touches the asset store.
        let mut images: std::collections::HashMap<u32, (Vec<u8>, u32, u32)> =
            std::collections::HashMap::new();
        for asset_id in asset_ids {
            if let Some(entry) = self.assets.get_mut(&asset_id) {
                ensure_cpu_source(entry);
                if let Some(rgba) = entry.cpu_source.as_ref().and_then(read_image_rgba) {
                    images.insert(asset_id, rgba);
                }
            }
        }
        let resolver = MapImageResolver(images);

        // PDF owns every override layout it may paint, just like the resumable
        // raster export. Never borrow the viewport cache: an immediate export must
        // be deterministic even before a frame has warmed or after it evicted text.
        let mut override_text_layouts = OverrideTextLayoutCache::new();
        crate::render::engine::text_overrides::layout_override_text_for_source(
            &self.pool,
            &self.fonts,
            &roots,
            &mut override_text_layouts,
        );

        // Raster-isolate every effect node's subtree (Task 5.5) into an island map
        // BEFORE the walk — mirroring how images/text are pre-materialized. The
        // emitter then treats the map as a plain lookup, so no GPU work runs during
        // the emit and there's no borrow clash with `&self.pool`.
        let effect_islands = self.bake_effect_islands(
            &roots,
            &export_modifiers,
            &text_layouts,
            &override_text_layouts,
        )?;

        let mut embedder = SkiaTypefaceEmbedder::new();
        if framing == ExportFraming::DocumentRegion {
            let base = slice_region_base(&self.pool, &export_modifiers, id, 1.0)
                .ok_or(PdfExportError::EmptyBounds)?;
            // TODO(CRY-89): document masks join this full-scene composition
            // before the final Slice page crop.
            return emit_slice_region_pdf(
                &self.pool,
                &export_modifiers,
                id,
                &base,
                &resolver,
                &effect_islands,
                &mut text_layouts,
                &mut embedder,
            );
        }

        // Page size + world→page base — REUSED from the raster export path so the
        // two framings can never diverge.
        let Some((origin_x, origin_y, w, h)) =
            export_bounds(&self.pool, &export_modifiers, id, contents_only)
        else {
            // Distinguish the hard errors the emitter would otherwise raise once a
            // page exists: no node, hidden root, or a degenerate box.
            return match self.pool.get(id) {
                None => Err(PdfExportError::UnknownNode),
                Some(s) if !s.visible => Err(PdfExportError::HiddenRoot),
                _ => Err(PdfExportError::EmptyBounds),
            };
        };
        let parent_world = parent_world_matrix(&self.pool, &export_modifiers, id);
        let base = Matrix::translate((-origin_x, -origin_y)) * parent_world;
        // The face bytes ride on each laid-out run's own Skia typeface, so the
        // embedder needs no external state beyond its per-export dedup cache.
        emit_pdf(
            &self.pool,
            &export_modifiers,
            id,
            w,
            h,
            &base,
            &resolver,
            &effect_islands,
            &mut text_layouts,
            &mut embedder,
        )
    }

    /// Bake every effect node in `root`'s subtree into a `{ id → RasterIsland }` map
    /// (Task 5.5). An effect node (non-backdrop, with a visible drop/inner shadow or
    /// layer blur — see `effect_disposition`) has its SMALLEST safe subtree baked at
    /// `EFFECT_ISLAND_SCALE`× over its effect-inflated LOCAL bounds via the SAME
    /// `paint_export_subtree` walk the raster export runs (so shadow/blur math is
    /// never reimplemented), then read back as straight-alpha RGBA. The bake cancels
    /// the node's own local matrix, so the island is axis-aligned in the node frame;
    /// the emitter re-applies `local` when it embeds the image.
    ///
    /// A backdrop (`backgroundBlur`) node is intentionally NOT baked here — the
    /// emitter reports it `backdrop-unsupported` (omitted) because a minimal subtree
    /// bake can't capture the composited backdrop beneath it.
    fn bake_effect_islands(
        &mut self,
        roots: &[u32],
        modifiers: &crate::scene::modifiers::Modifiers,
        subtree_text: &std::collections::HashMap<u32, CachedText>,
        override_text: &OverrideTextLayoutCache,
    ) -> Result<std::collections::HashMap<u32, RasterIsland>, PdfExportError> {
        // Collect effect-node ids (DFS with the crate's malformed-cycle hop cap).
        let mut targets: Vec<u32> = Vec::new();
        let mut walk = SceneWalk::new(
            &self.pool,
            roots,
            SceneWalkOptions {
                follow_instance_variants: false,
                visible_only: false,
            },
        );
        let mut covered = Vec::new();
        loop {
            let event = match walk.next_event() {
                Ok(Some(event)) => event,
                Ok(None) => break,
                Err(error) => return Err(pdf_walk_error(error)),
            };
            let SceneWalkEvent::Enter(nid) = event else {
                covered.pop();
                continue;
            };
            let Some(shape) = self.pool.get(nid) else {
                covered.push(covered.last().copied().unwrap_or(false));
                continue;
            };
            // An INSTANCE is isolated for the same reason an unrepresentable
            // effect is: its content is its variant's subtree, which has no
            // vector form here yet. Baking it keeps the node in the export
            // instead of leaving a hole where a component was.
            let target = export_paintability(&shape.kind) == ExportPaintability::Artwork
                && (matches!(effect_disposition(shape), EffectDisposition::Rasterize)
                    || matches!(shape.kind, Kind::Instance));
            let ancestor_covered = covered.last().copied().unwrap_or(false);
            if target && !ancestor_covered {
                targets.push(nid);
            }
            covered.push(ancestor_covered || target);
        }
        let mut islands = std::collections::HashMap::new();
        if targets.is_empty() {
            return Ok(islands);
        }

        // Split disjoint field borrows so the GPU bake holds `&mut ctx` while it reads
        // `&pool`/`&assets`/… (mirrors `export_node`'s split). Assets are already
        // materialized to `cpu_source` by the caller's pre-pass.
        let RenderState {
            ctx,
            pool,
            modifiers: _,
            assets,
            fonts,
            ..
        } = self;
        let images = ExportAssets(assets);
        let instance_images = std::collections::HashMap::new();
        let instance_hashes = std::collections::HashMap::new();
        let instances = RenderedInstances(&instance_images, &instance_hashes);
        // The walk above laid out EVERY text node in this subtree, so `subtree_text`
        // covers everything the emit can paint — the frame cache is not consulted
        // and does not need to be.
        let text = TextLayouts(subtree_text, override_text);
        let projection = EffectSubtreeProjection::build(pool, modifiers, roots, &text)?;
        let projected_modifiers = crate::scene::modifiers::Modifiers::new();
        let Some(bounds) = EffectSubtreeBoundsPlan::build(
            &projection,
            &projected_modifiers,
            projection.roots(),
            &projection,
        ) else {
            return Err(PdfExportError::SceneWalkLimit);
        };
        let mut budget = EffectIslandBudget::production();

        for id in targets {
            let Some(projected_id) = projection.projected_id(id) else {
                continue;
            };
            let Some(geo) = bounds.geometry(
                &projection,
                &projected_modifiers,
                projected_id,
                EFFECT_ISLAND_SCALE,
            ) else {
                continue; // degenerate / over-cap — the emitter still records the effect
            };
            if !budget.reserve_rgba(geo.dev_w, geo.dev_h) {
                continue;
            }
            let Some(mut surface) = alloc_render_target(ctx, geo.dev_w, geo.dev_h) else {
                continue;
            };
            try_paint_export_subtree(
                surface.canvas(),
                &projection,
                &projected_modifiers,
                &images,
                &instances,
                fonts,
                &projection,
                projected_id,
                &geo.base,
                EFFECT_ISLAND_SCALE,
                Color::TRANSPARENT,
            )
            .map_err(|error| match error {
                crate::render::paint::PaintWalkError::Cycle => PdfExportError::SceneCycle,
                crate::render::paint::PaintWalkError::DepthLimit => PdfExportError::SceneWalkLimit,
            })?;
            if let Some((rgba, pw, ph)) = read_surface_rgba(&mut surface, geo.dev_w, geo.dev_h) {
                let mut limitations = bounds.limitations(projected_id);
                for node in &mut limitations.backdrop_unsupported_nodes {
                    if let Some(source_id) = projection.source_id(*node) {
                        *node = source_id;
                    }
                }
                limitations.backdrop_unsupported_nodes.sort_unstable();
                limitations.backdrop_unsupported_nodes.dedup();
                islands.insert(
                    id,
                    RasterIsland {
                        rgba,
                        px_w: pw,
                        px_h: ph,
                        local_rect: geo.local_rect,
                        limitations,
                    },
                );
            }
        }
        Ok(islands)
    }
}

fn pdf_walk_error(error: SceneWalkError) -> PdfExportError {
    match error {
        SceneWalkError::Limit | SceneWalkError::DepthLimit => PdfExportError::SceneWalkLimit,
        SceneWalkError::Cycle => PdfExportError::SceneCycle,
    }
}

/// Aggregate retained-pixel budget for one PDF export. The per-island 4096² cap
/// still bounds one allocation; this cap bounds the sum of every RGBA island.
/// Reservation happens before allocation with checked arithmetic, and is not
/// refunded on a failed allocation/readback, so retained bytes can never exceed
/// the configured ceiling even on adversarial dimensions or partial failures.
struct EffectIslandBudget {
    remaining_working_bytes: u64,
}

impl EffectIslandBudget {
    fn production() -> Self {
        Self {
            remaining_working_bytes: MAX_EFFECT_ISLAND_WORKING_BYTES,
        }
    }

    #[cfg(test)]
    fn with_bytes(remaining_working_bytes: u64) -> Self {
        Self {
            remaining_working_bytes,
        }
    }

    fn reserve_rgba(&mut self, width: i32, height: i32) -> bool {
        let Some(working_bytes) = u64::try_from(width)
            .ok()
            .and_then(|w| u64::try_from(height).ok().and_then(|h| w.checked_mul(h)))
            .and_then(|pixels| pixels.checked_mul(4))
            // Conservatively charge the GPU/CPU surface, readback Vec, and retained
            // island even though their lifetimes only partly overlap.
            .and_then(|rgba_bytes| rgba_bytes.checked_mul(3))
        else {
            return false;
        };
        if working_bytes == 0 || working_bytes > self.remaining_working_bytes {
            return false;
        }
        self.remaining_working_bytes -= working_bytes;
        true
    }
}

/// One established maximum-size 4096² island needs 64 MiB per RGBA copy. Charge
/// three copies (surface + readback + retained image) so a PDF export's effect
/// isolation stays within a derived 192 MiB working-set ceiling. Multiple smaller
/// islands share the same aggregate cap.
const MAX_EFFECT_ISLAND_WORKING_BYTES: u64 = 3 * 4096 * 4096 * 4;

/// The device scale an effect island is baked at. PDF pages are resolution-
/// independent, but a raster-isolated effect is not — this is the fixed DPI factor
/// (in device px per world unit) the island bakes at, a v1 crispness/size tradeoff
/// (capped by `MAX_EFFECT_ISLAND_PX`).
const EFFECT_ISLAND_SCALE: f32 = 2.0;

/// Read a rendered `surface`'s pixels as straight-alpha RGBA8. Uses the SURFACE
/// read-back (not `image_snapshot().read_pixels`, which fails silently on a GPU
/// surface — see `staleness.rs`) so the island bake works on both a GPU offscreen
/// (production) and a CPU raster surface (tests).
fn read_surface_rgba(
    surface: &mut skia_safe::Surface,
    w: i32,
    h: i32,
) -> Option<(Vec<u8>, u32, u32)> {
    if w <= 0 || h <= 0 {
        return None;
    }
    let info = skia_safe::ImageInfo::new(
        (w, h),
        skia_safe::ColorType::RGBA8888,
        skia_safe::AlphaType::Unpremul,
        None,
    );
    let mut buf = vec![0u8; (w * h * 4) as usize];
    surface
        .read_pixels(&info, &mut buf, (w * 4) as usize, (0, 0))
        .then_some((buf, w as u32, h as u32))
}

#[cfg(test)]
mod island_budget_tests {
    use super::EffectIslandBudget;

    #[test]
    fn aggregate_budget_charges_three_rgba_copies_before_allocation() {
        // A 2×2 RGBA island costs 16 bytes per copy, conservatively charged as
        // surface + readback + retained = 48 bytes.
        let mut budget = EffectIslandBudget::with_bytes(96);
        assert!(budget.reserve_rgba(2, 2));
        assert!(budget.reserve_rgba(2, 2));
        assert!(!budget.reserve_rgba(1, 1));
    }

    #[test]
    fn aggregate_budget_rejects_invalid_or_overflowing_dimensions() {
        let mut budget = EffectIslandBudget::with_bytes(u64::MAX);
        assert!(!budget.reserve_rgba(-1, 10));
        assert!(!budget.reserve_rgba(i32::MAX, i32::MAX));
    }
}

/// Read a decoded raster `Image`'s pixels as straight-alpha RGBA8 + dimensions,
/// for the PDF emitter's image resolver. `None` on a degenerate size or a
/// read-back failure.
fn read_image_rgba(img: &Image) -> Option<(Vec<u8>, u32, u32)> {
    let (w, h) = (img.width(), img.height());
    if w <= 0 || h <= 0 {
        return None;
    }
    let info = skia_safe::ImageInfo::new(
        (w, h),
        skia_safe::ColorType::RGBA8888,
        skia_safe::AlphaType::Unpremul,
        None,
    );
    let mut buf = vec![0u8; (w * h * 4) as usize];
    img.read_pixels(
        &info,
        &mut buf,
        (w * 4) as usize,
        (0, 0),
        skia_safe::image::CachingHint::Allow,
    )
    .then_some((buf, w as u32, h as u32))
}

/// Resolves image-node asset ids against a pre-materialized RGBA map (built once
/// per export from the retained `cpu_source` rasters).
struct MapImageResolver(std::collections::HashMap<u32, (Vec<u8>, u32, u32)>);

impl PdfImageResolver for MapImageResolver {
    fn resolve(&self, asset_id: u32) -> Option<(Vec<u8>, u32, u32)> {
        self.0.get(&asset_id).cloned()
    }
}
