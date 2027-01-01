use super::providers::{DecodedAssets, RenderedInstances, TextLayouts};
use super::snapshot_variants::{InstancePropsHashes, ResolvedSnapshots};
#[cfg(not(feature = "blood"))]
use super::tile_layers::{source_of, TileLayers};
#[cfg(not(feature = "blood"))]
use super::tile_space::device_pan;
use super::tile_space::{screen_world_rect, tile_device_rect};
use super::{alloc_render_target, BleedScratches, RenderState};
use crate::render::animations::paint::Atlases;
use crate::render::background::paint_background;
use crate::render::bleed::{
    bake_region_with_bleed, bake_tile_with_bleed, bleed_bucket_for, copy_region_with_bleed,
    prepare_region_with_bleed,
};
use crate::render::images::ImageProvider;
use crate::render::instances::InstanceProvider;
use crate::render::overlay::{Overlay, OverlayImages, OverlayView, PlayingAnimations};
use crate::render::paint::{
    paint_region, paint_region_root_slice, relevant_from_ids, RegionPaintPlan, SceneRevealPlan,
};
use crate::render::programs::ProgramProvider;
use crate::render::text::TextLayoutProvider;
use crate::render::{paint_tile, LodFlags, Viewport};
use crate::scene::modifiers::Modifiers;
use crate::scene::shape::Shape;
use crate::scene::shapes_pool::{ShapeSource, ShapesPool};
use crate::tiles::grid::{world_to_tiles, Tile, TileGrid, TileRange, TILE_SIZE};
use crate::tiles::pending::TileBatch;
use crate::tiles::pool::TexturePool;
use skia_safe::{
    canvas::SrcRectConstraint, gpu, sampling_options::FilterMode, Canvas, Color, Image, Paint,
    PictureRecorder, Rect, SamplingOptions, Surface,
};
use std::sync::Arc;

#[cfg(test)]
thread_local! {
    /// CPU scratch surfaces allocated by `paint_presentation_raster_tiles`.
    static RASTER_PRESENTATION_SCRATCHES: std::cell::Cell<u64> = const { std::cell::Cell::new(0) };
}

const METATILE_UNITS_PER_SLICE: usize = 1_024;
pub(super) const REGION_SAVE_LAYERS_PER_SLICE: u32 = 8;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) struct MetatilePaintKey {
    content_epoch: u64,
    grid_revision: u64,
    modifiers_revision: u64,
    bake_factor: u32,
    lod: crate::render::lod::TileLod,
    fast_mode: bool,
}

impl MetatilePaintKey {
    pub(super) fn new(
        content_epoch: u64,
        grid_revision: u64,
        modifiers_revision: u64,
        bake_factor: f32,
        lod: LodFlags,
        fast_mode: bool,
    ) -> Self {
        Self {
            content_epoch,
            grid_revision,
            modifiers_revision,
            bake_factor: bake_factor.to_bits(),
            lod: lod.tile_content(),
            fast_mode,
        }
    }
}

pub(super) struct InflightMetatile {
    key: MetatilePaintKey,
    batch: TileBatch,
    bucket: i32,
    plan: RegionPaintPlan,
    next_unit: usize,
    scratch: Option<Surface>,
}

impl InflightMetatile {
    #[cfg(test)]
    pub(super) fn owns_scratch(&self) -> bool {
        self.scratch.is_some()
    }

    pub(super) fn batch(&self) -> TileBatch {
        self.batch
    }

    pub(super) fn is_current(&self, key: MetatilePaintKey) -> bool {
        self.key == key
    }

    pub(super) fn bake_factor(&self) -> f32 {
        f32::from_bits(self.key.bake_factor)
    }
}

pub(super) enum TileBatchPaint {
    Complete,
    Partial(InflightMetatile),
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum DirectPaintCoverage {
    ViewportOrigin([u32; 2]),
    IndexTiles(TileRange),
}

#[derive(Clone, Copy, PartialEq, Eq)]
struct DirectPaintPlanKey {
    scene: u64,
    grid: u64,
    selection: u64,
    coverage: DirectPaintCoverage,
    viewport: [u32; 4],
}

pub(super) struct DirectPaintPlan {
    key: DirectPaintPlanKey,
    paint: crate::render::paint::ViewportPaintPlan,
}

fn record_scene(
    state: &mut RenderState,
    instance_images: &ResolvedSnapshots,
    instance_hashes: &InstancePropsHashes,
    fast_mode: bool,
) {
    let vp = state.viewport;
    let mut recorder = PictureRecorder::new();
    let canvas = recorder.begin_recording(Rect::from_wh(vp.surface_w, vp.surface_h), false);
    let sampled_bytes = paint_direct_scene(
        state,
        instance_images,
        instance_hashes,
        fast_mode,
        Some(canvas),
        None,
    );
    let picture = recorder
        .finish_recording_as_picture(None)
        .expect("scene recording must finish");
    state.screen.canvas().draw_picture(&picture, None, None);
    state.scene_presentation.capture(picture, sampled_bytes);
}

/// Account for one scheduled tile and ensure it owns a render target. The
/// acquisition policy is shared by the 1×1 and metatile paths so batching cannot
/// change cache/eviction semantics.
fn acquire_tile_surface(
    ctx: &mut gpu::DirectContext,
    textures: &mut TexturePool<Surface>,
    tile: Tile,
) -> bool {
    if textures.contains(tile) {
        crate::metrics::with_metrics(|m| m.cache_hits = m.cache_hits.saturating_add(1));
    } else {
        crate::metrics::with_metrics(|m| m.cache_misses = m.cache_misses.saturating_add(1));
    }
    crate::metrics::with_metrics(|m| m.tiles_rerastered = m.tiles_rerastered.saturating_add(1));

    if textures.get(tile).is_some() {
        return true;
    }

    #[cfg(debug_assertions)]
    let _diagnostic_scope = crate::diagnostics::functions::Scope::enter(
        crate::diagnostics::functions::Function::TileSurfaceAcquire,
    );
    let recycled = if textures.contains(tile) {
        None
    } else {
        textures.reclaim_slot()
    };
    let surface = match recycled {
        Some(mut recycled) => {
            recycled.canvas().clear(Color::TRANSPARENT);
            recycled
        }
        None => {
            let Some(surface) = alloc_render_target(ctx, TILE_SIZE as i32, TILE_SIZE as i32) else {
                return false;
            };
            surface
        }
    };
    textures.insert_directly(tile, surface);
    true
}

/// Acquire (or reuse) the tile's GPU Surface and rasterize the scene into it.
/// A freshly-acquired Surface is an offscreen 512² render target on the GL ctx.
///
/// TILE-LOCAL WALK (C.8): the `relevant` prune set for this tile is built from
/// `grid.ids_in(tile)` (the candidates the indexer placed here) ∪ their
/// ancestors, and handed to `paint_tile` so the DFS only descends into subtrees
/// touching the tile; per-tile paint cost stops scaling with total scene size.
/// An empty/absent bucket yields an empty `relevant`, so a tile with no
/// candidate paints nothing (the prune skips every root).
#[allow(clippy::too_many_arguments)]
fn paint_one_tile_region(
    ctx: &mut gpu::DirectContext,
    textures: &mut TexturePool<Surface>,
    pool: &ShapesPool,
    grid: &TileGrid,
    modifiers: &Modifiers,
    viewport: &Viewport,
    images: &dyn ImageProvider,
    instances: &dyn InstanceProvider,
    text_layout: &dyn TextLayoutProvider,
    programs: &dyn ProgramProvider,
    bleed: &mut BleedScratches,
    lod: LodFlags,
    fast_mode: bool,
    tile: Tile,
    region: Option<PaintRegion>,
) {
    #[cfg(debug_assertions)]
    let _function_scope = crate::diagnostics::functions::Scope::enter(
        crate::diagnostics::functions::Function::TilePaint,
    );
    // TILE-LOCAL PRUNE SET (C.8): candidates (grid bucket) ∪ ancestors. The index
    // is scale-invariant (canonical), so query by this BAKE tile's WORLD footprint
    // instead of a same-space tile key. Empty when no shape overlaps, then
    // `paint_tile` paints nothing for this tile.
    let region = region.unwrap_or_else(|| {
        query_paint_region(
            grid,
            pool,
            crate::tiles::grid::tile_baked_world_rect(tile, viewport.factor()),
            viewport.factor(),
            modifiers,
        )
    });
    if region.candidates().is_empty() {
        textures.mark_transparent(tile);
        return;
    }
    if !acquire_tile_surface(ctx, textures, tile) {
        return;
    }
    let bucket = region.bucket;
    let relevant = region.into_relevant(pool);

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
                programs,
                lod,
                fast_mode,
                Some(&relevant),
            );
        };
        match (bucket > 0).then(|| bleed.get(ctx, bucket)).flatten() {
            // A3b: route the bake through the bleed scratch; `paint_tile`
            // draws one margin in from its top-left and the helper copies the
            // center TILE_SIZE² back (Src: the bake fully owns the tile). The
            // factor is `viewport.factor()`, the SAME value the direct path
            // passes; `paint_tile` composes its tile transform ON TOP of the
            // +margin base, so the center extract is byte-identical to a
            // direct bake for content that doesn't sample the margin.
            Some(scratch) => {
                bake_tile_with_bleed(scratch, surface, bucket, paint_into);
            }
            // Direct bake (bucket 0, or a scratch alloc failure): `paint_tile`
            // clears the tile and owns the whole transform, the pre-A3b path.
            None => paint_into(surface.canvas()),
        }
    }
}

/// Rasterize one scheduler batch. Plain-content and incomplete batches keep the
/// established 1×1 path. A complete 2×2 batch that needs bleed paints one
/// expanded region, builds every effect chain once, and slices the result into
/// the four ordinary cache entries without changing their format or resolution.
#[allow(clippy::too_many_arguments)]
pub(super) fn paint_tile_batch_with_effects(
    ctx: &mut gpu::DirectContext,
    textures: &mut TexturePool<Surface>,
    pool: &ShapesPool,
    grid: &TileGrid,
    modifiers: &Modifiers,
    viewport: &Viewport,
    images: &dyn ImageProvider,
    instances: &dyn InstanceProvider,
    text_layout: &dyn TextLayoutProvider,
    programs: &dyn ProgramProvider,
    bleed: &mut BleedScratches,
    lod: LodFlags,
    fast_mode: bool,
    batch: TileBatch,
    key: MetatilePaintKey,
    allow_resume: bool,
    effects: &mut Option<Box<dyn crate::render::effects::executor::EffectExecutor>>,
) -> TileBatchPaint {
    let mut painter = TileBatchPainter {
        ctx,
        textures,
        pool,
        grid,
        modifiers,
        viewport,
        images,
        instances,
        text_layout,
        programs,
        bleed,
        lod,
        fast_mode,
        batch,
        key,
        effects,
        region: None,
    };
    #[cfg(feature = "blood")]
    {
        let (width, height) = batch.dimensions();
        let input = BloodPaintBatch {
            origin: batch.origin().into(),
            width,
            height,
            resumable: allow_resume,
            has_executor: painter.effects.is_some(),
            has_effects: pool.effect_node_count() > 0,
        };
        let mut host = TilePaintHost {
            painter: &mut painter,
            outcome: None,
            panic: None,
        };
        // SAFETY: the painter, inputs and callbacks are used only during this export.
        crate::blood::checked(|| unsafe {
            crystal_tiles_paint_batch(std::ptr::from_mut(&mut host) as usize, &input)
        });
        if let Some(payload) = host.panic {
            std::panic::resume_unwind(payload);
        }
        host.outcome.unwrap_or(TileBatchPaint::Complete)
    }
    #[cfg(not(feature = "blood"))]
    painter.paint_reference(allow_resume)
}

struct TileBatchPainter<'a> {
    ctx: &'a mut gpu::DirectContext,
    textures: &'a mut TexturePool<Surface>,
    pool: &'a ShapesPool,
    grid: &'a TileGrid,
    modifiers: &'a Modifiers,
    viewport: &'a Viewport,
    images: &'a dyn ImageProvider,
    instances: &'a dyn InstanceProvider,
    text_layout: &'a dyn TextLayoutProvider,
    programs: &'a dyn ProgramProvider,
    bleed: &'a mut BleedScratches,
    lod: LodFlags,
    fast_mode: bool,
    batch: TileBatch,
    key: MetatilePaintKey,
    effects: &'a mut Option<Box<dyn crate::render::effects::executor::EffectExecutor>>,
    region: Option<PaintRegion>,
}

impl TileBatchPainter<'_> {
    fn measure(&mut self) -> (i32, bool) {
        let factor = self.viewport.factor();
        let (w, h) = self.batch.dimensions();
        let mut world = crate::tiles::grid::tile_baked_world_rect(self.batch.origin(), factor);
        world.w *= f32::from(w);
        world.h *= f32::from(h);
        let region = query_paint_region(self.grid, self.pool, world, factor, self.modifiers);
        let facts = (region.bucket, region.candidates().is_empty());
        self.region = Some(region);
        facts
    }

    fn paint_one(&mut self, tile: Tile, reuse_region: bool) {
        let region = if reuse_region {
            self.region.take()
        } else {
            None
        };
        paint_one_tile_region(
            self.ctx,
            self.textures,
            self.pool,
            self.grid,
            self.modifiers,
            self.viewport,
            self.images,
            self.instances,
            self.text_layout,
            self.programs,
            self.bleed,
            self.lod,
            self.fast_mode,
            tile,
            region,
        );
    }

    fn try_filtered(&mut self) -> Option<TileBatchPaint> {
        let bucket = self.region.as_ref().expect("measured filter region").bucket;
        let (w, h) = self.batch.dimensions();
        let scratch = alloc_render_target(
            self.ctx,
            i32::from(w) * TILE_SIZE as i32 + 2 * bucket,
            i32::from(h) * TILE_SIZE as i32 + 2 * bucket,
        )?;
        let region = self.region.take().expect("measured filter region");
        Some(paint_filtered_batch(
            self.ctx,
            self.textures,
            self.pool,
            self.modifiers,
            self.viewport,
            self.images,
            self.instances,
            self.text_layout,
            self.programs,
            self.lod,
            self.fast_mode,
            self.batch,
            self.key,
            region,
            scratch,
            self.effects.as_deref_mut().expect("filtered executor"),
        ))
    }

    fn try_shared(&mut self, allow_resume: bool) -> Option<TileBatchPaint> {
        let region = self.region.take().expect("measured metatile region");
        let bucket = region.bucket;
        let relevant = region.into_relevant(self.pool);
        let scratch = self.bleed.get_2x2(self.ctx, bucket)?;
        let ctx = &mut *self.ctx;
        let textures = &mut *self.textures;
        let (pool, modifiers, viewport) = (self.pool, self.modifiers, self.viewport);
        let (images, instances, text_layout, programs) =
            (self.images, self.instances, self.text_layout, self.programs);
        let (lod, fast_mode, batch, key) = (self.lod, self.fast_mode, self.batch, self.key);
        let factor = viewport.factor();
        let origin = batch.origin();
        let (tiles_w, tiles_h) = batch.dimensions();
        #[cfg(debug_assertions)]
        let _metatile_scope = crate::diagnostics::functions::Scope::enter(
            crate::diagnostics::functions::Function::MetatilePaint,
        );

        if !allow_resume {
            for tile in batch.tiles() {
                let _ = acquire_tile_surface(ctx, textures, tile);
            }
            bake_region_with_bleed(
                scratch,
                bucket,
                tiles_w as u32,
                tiles_h as u32,
                |canvas| {
                    paint_region(
                        canvas,
                        origin,
                        tiles_w as u32,
                        tiles_h as u32,
                        bucket,
                        pool,
                        modifiers,
                        viewport,
                        images,
                        instances,
                        text_layout,
                        programs,
                        lod,
                        fast_mode,
                        Some(&relevant),
                    );
                },
                |col, row, image, src| {
                    let tile = (origin.0 + col as i32, origin.1 + row as i32);
                    if let Some(surface) = textures.get_mut(tile) {
                        crate::render::bleed::copy_bleed_cell(image, src, surface);
                    }
                },
            );
            return Some(TileBatchPaint::Complete);
        }

        let plan = RegionPaintPlan::for_tile(
            &relevant,
            pool,
            modifiers,
            origin,
            (tiles_w as u32, tiles_h as u32),
            bucket,
            factor,
        );
        prepare_region_with_bleed(scratch, bucket, true);
        let next_unit = paint_region_root_slice(
            scratch.canvas(),
            origin,
            tiles_w as u32,
            tiles_h as u32,
            bucket,
            pool,
            modifiers,
            viewport,
            images,
            instances,
            text_layout,
            programs,
            lod,
            fast_mode,
            Some(&plan),
            0..METATILE_UNITS_PER_SLICE,
            REGION_SAVE_LAYERS_PER_SLICE,
            false,
        );
        if !slice_ready_to_publish(next_unit, plan.unit_count()) {
            return Some(TileBatchPaint::Partial(InflightMetatile {
                key,
                batch,
                bucket,
                plan,
                next_unit,
                scratch: None,
            }));
        }

        publish_metatile(ctx, textures, scratch, batch, bucket);
        Some(TileBatchPaint::Complete)
    }

    #[cfg(not(feature = "blood"))]
    fn paint_reference(&mut self, allow_resume: bool) -> TileBatchPaint {
        let mut facts = None;
        if allow_resume && self.effects.is_some() && self.pool.effect_node_count() > 0 {
            let measured = self.measure();
            facts = Some(measured);
            if measured.0 > 0 {
                if let Some(outcome) = self.try_filtered() {
                    return outcome;
                }
            }
        }
        let batch = self.batch;
        if batch.dimensions() != (2, 2) {
            self.paint_one(batch.origin(), true);
            return TileBatchPaint::Complete;
        }
        let (bucket, empty) = facts.unwrap_or_else(|| self.measure());
        if empty {
            for tile in batch.tiles() {
                self.textures.mark_transparent(tile);
            }
            return TileBatchPaint::Complete;
        }
        if bucket > 0 {
            if let Some(outcome) = self.try_shared(allow_resume) {
                return outcome;
            }
        }
        for tile in batch.tiles() {
            self.paint_one(tile, false);
        }
        TileBatchPaint::Complete
    }
}

#[cfg(feature = "blood")]
#[repr(C)]
struct BloodPaintBatch {
    origin: crate::tiles::grid::BloodTile,
    width: u8,
    height: u8,
    resumable: bool,
    has_executor: bool,
    has_effects: bool,
}

#[cfg(feature = "blood")]
#[repr(C)]
struct BloodPaintRegion {
    bucket: i32,
    empty: bool,
}

#[cfg(feature = "blood")]
unsafe extern "C" {
    fn crystal_tiles_paint_batch(host: usize, batch: &BloodPaintBatch);
}

#[cfg(feature = "blood")]
struct TilePaintHost<'call, 'resources> {
    painter: &'call mut TileBatchPainter<'resources>,
    outcome: Option<TileBatchPaint>,
    panic: Option<Box<dyn std::any::Any + Send>>,
}

#[cfg(feature = "blood")]
fn invoke_tile_painter<T>(
    handle: usize,
    callback: impl FnOnce(&mut TilePaintHost<'_, '_>) -> T,
) -> Option<T> {
    // SAFETY: only the synchronous Blood batch passes this handle. Calls never
    // overlap and they cannot retain the borrowed painter.
    let host = unsafe { &mut *(handle as *mut TilePaintHost<'_, '_>) };
    match std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| callback(host))) {
        Ok(value) => Some(value),
        Err(payload) => {
            host.panic = Some(payload);
            None
        }
    }
}

#[cfg(feature = "blood")]
#[no_mangle]
extern "C" fn crystal_tiles_host_measure_region(
    handle: usize,
    facts: &mut BloodPaintRegion,
) -> bool {
    invoke_tile_painter(handle, |host| {
        let (bucket, empty) = host.painter.measure();
        *facts = BloodPaintRegion { bucket, empty };
    })
    .is_some()
}

#[cfg(feature = "blood")]
#[no_mangle]
extern "C" fn crystal_tiles_host_paint_batch(
    handle: usize,
    action: u8,
    tile: &crate::tiles::grid::BloodTile,
) -> u8 {
    invoke_tile_painter(handle, |host| {
        let painter = &mut host.painter;
        match action {
            0 => host.outcome = painter.try_filtered(),
            1 => {
                painter.paint_one((*tile).into(), true);
                return 0;
            }
            2 => {
                painter.textures.mark_transparent((*tile).into());
                return 0;
            }
            3 => host.outcome = painter.try_shared(false),
            4 => host.outcome = painter.try_shared(true),
            5 => {
                painter.paint_one((*tile).into(), false);
                return 0;
            }
            _ => unreachable!("invalid tile batch command"),
        }
        u8::from(host.outcome.is_none())
    })
    .unwrap_or(2)
}

#[allow(clippy::too_many_arguments)]
pub(super) fn continue_metatile_with_effects(
    ctx: &mut gpu::DirectContext,
    textures: &mut TexturePool<Surface>,
    pool: &ShapesPool,
    modifiers: &Modifiers,
    viewport: &Viewport,
    images: &dyn ImageProvider,
    instances: &dyn InstanceProvider,
    text_layout: &dyn TextLayoutProvider,
    programs: &dyn ProgramProvider,
    bleed: &mut BleedScratches,
    lod: LodFlags,
    fast_mode: bool,
    job: &mut InflightMetatile,
    effects: &mut Option<Box<dyn crate::render::effects::executor::EffectExecutor>>,
) -> bool {
    if let Some(scratch) = &mut job.scratch {
        let (w, h) = job.batch.dimensions();
        prepare_region_with_bleed(scratch, job.bucket, false);
        let Some(executor) = effects.as_deref_mut() else {
            return false;
        };
        job.next_unit = crate::render::paint::paint_region_root_slice_with_effects(
            scratch.canvas(),
            job.batch.origin(),
            w as u32,
            h as u32,
            job.bucket,
            pool,
            modifiers,
            viewport,
            images,
            instances,
            text_layout,
            programs,
            lod,
            fast_mode,
            Some(&job.plan),
            job.next_unit..job.next_unit.saturating_add(METATILE_UNITS_PER_SLICE),
            REGION_SAVE_LAYERS_PER_SLICE,
            false,
            ctx,
            executor,
        );
        if !slice_ready_to_publish(job.next_unit, job.plan.unit_count()) {
            return false;
        }
        publish_metatile(ctx, textures, scratch, job.batch, job.bucket);
        return true;
    }
    let Some(scratch) = bleed.get_2x2(ctx, job.bucket) else {
        return false;
    };
    let (tiles_w, tiles_h) = job.batch.dimensions();
    prepare_region_with_bleed(scratch, job.bucket, false);
    job.next_unit = paint_region_root_slice(
        scratch.canvas(),
        job.batch.origin(),
        tiles_w as u32,
        tiles_h as u32,
        job.bucket,
        pool,
        modifiers,
        viewport,
        images,
        instances,
        text_layout,
        programs,
        lod,
        fast_mode,
        Some(&job.plan),
        job.next_unit..job.next_unit.saturating_add(METATILE_UNITS_PER_SLICE),
        REGION_SAVE_LAYERS_PER_SLICE,
        false,
    );
    if !slice_ready_to_publish(job.next_unit, job.plan.unit_count()) {
        return false;
    }
    publish_metatile(ctx, textures, scratch, job.batch, job.bucket);
    true
}

#[cfg(feature = "blood")]
fn slice_ready_to_publish(cursor: usize, unit_count: usize) -> bool {
    crate::blood::checked(|| unsafe {
        crystal_tiles_publish_slice(cursor as u64, unit_count as u64)
    })
}

#[cfg(not(feature = "blood"))]
fn slice_ready_to_publish(cursor: usize, unit_count: usize) -> bool {
    cursor >= unit_count
}

fn publish_metatile(
    ctx: &mut gpu::DirectContext,
    textures: &mut TexturePool<Surface>,
    scratch: &mut Surface,
    batch: TileBatch,
    bucket: i32,
) {
    for tile in batch.tiles() {
        let _ = acquire_tile_surface(ctx, textures, tile);
    }
    let origin = batch.origin();
    let (tiles_w, tiles_h) = batch.dimensions();
    copy_region_with_bleed(
        scratch,
        bucket,
        tiles_w as u32,
        tiles_h as u32,
        |col, row, image, src| {
            let tile = (origin.0 + col as i32, origin.1 + row as i32);
            if let Some(surface) = textures.get_mut(tile) {
                crate::render::bleed::copy_bleed_cell(image, src, surface);
            }
        },
    );
}

pub(super) struct PaintRegion {
    candidates: crate::scratch::Recycled<super::region_scratch::RegionScratch>,
    relevant: Option<crate::scratch::Recycled<std::collections::HashSet<u32>>>,
    bucket: i32,
}

impl PaintRegion {
    pub(super) fn candidates(&self) -> &[u32] {
        &self.candidates.ids
    }

    pub(super) fn into_relevant(
        self,
        pool: &ShapesPool,
    ) -> crate::scratch::Recycled<std::collections::HashSet<u32>> {
        self.relevant
            .unwrap_or_else(|| relevant_from_ids(self.candidates.ids.iter().copied(), pool))
    }

    /// The bleed bucket (device px) the region's candidates were padded by.
    pub(super) fn bucket(&self) -> i32 {
        self.bucket
    }
}

/// Candidates and ancestor context for the pixels a paint region samples.
/// Resource preparation uses the same expanded query as tile painting so blur
/// margins cannot paint resources that the preparation pass never admitted.
pub(super) fn query_paint_region(
    grid: &TileGrid,
    pool: &ShapesPool,
    world: crate::tiles::grid::Bounds,
    factor: f32,
    modifiers: &Modifiers,
) -> PaintRegion {
    query_paint_region_including(grid, pool, world, factor, modifiers, std::iter::empty())
}

pub(super) fn query_paint_region_including(
    grid: &TileGrid,
    pool: &ShapesPool,
    world: crate::tiles::grid::Bounds,
    factor: f32,
    modifiers: &Modifiers,
    moving: impl Iterator<Item = u32> + Clone,
) -> PaintRegion {
    query_paint_region_with(grid, pool, world, factor, modifiers, 0, |_, ids| {
        moving.clone().for_each(ids);
    })
}

#[cfg(feature = "blood")]
#[repr(C)]
struct BloodBleedSample {
    x_x: f32,
    x_y: f32,
    y_x: f32,
    y_y: f32,
    ancestor_x: f32,
    ancestor_y: f32,
    support_x: f32,
    support_y: f32,
    passes_support: bool,
}

#[cfg(feature = "blood")]
unsafe extern "C" {
    fn crystal_tiles_expand_paint_region(
        host: usize,
        world: &crate::tiles::grid::Bounds,
        factor: f32,
        minimum: i32,
    ) -> i32;
    fn crystal_tiles_bleed_need(
        samples: *const BloodBleedSample,
        samples_len: usize,
        factor: f32,
    ) -> f32;
    fn crystal_tiles_publish_slice(cursor: u64, unit_count: u64) -> bool;
}

#[cfg(feature = "blood")]
struct RegionQueryHost<'a> {
    query: &'a mut dyn FnMut(&crate::tiles::grid::Bounds) -> i32,
    panic: Option<Box<dyn std::any::Any + Send>>,
}

#[cfg(feature = "blood")]
#[no_mangle]
extern "C" fn crystal_tiles_host_query_paint_region(
    handle: usize,
    bounds: &crate::tiles::grid::Bounds,
) -> i32 {
    // SAFETY: the Blood expansion loop lends the rect for this call and does
    // not retain or alias the Rust host it was given.
    let host = unsafe { &mut *(handle as *mut RegionQueryHost<'_>) };
    match std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| (host.query)(bounds))) {
        Ok(required) => required,
        Err(payload) => {
            host.panic = Some(payload);
            -1
        }
    }
}

pub(super) fn query_paint_region_with(
    grid: &TileGrid,
    pool: &ShapesPool,
    world: crate::tiles::grid::Bounds,
    factor: f32,
    modifiers: &Modifiers,
    minimum_bucket: i32,
    mut include: impl FnMut(&crate::tiles::grid::Bounds, &mut dyn FnMut(u32)),
) -> PaintRegion {
    #[cfg(debug_assertions)]
    let _function_scope = crate::diagnostics::functions::Scope::enter(
        crate::diagnostics::functions::Function::RegionQuery,
    );
    let mut candidates = super::region_scratch::RegionScratch::acquire();
    #[cfg(feature = "blood")]
    {
        let mut relevant = None;
        let bucket = {
            let mut query = |bounds: &crate::tiles::grid::Bounds| {
                // Return the previous candidate closure before expanding again.
                drop(relevant.take());
                candidates.query(grid, bounds, pool);
                include(bounds, &mut |id| candidates.insert(pool, id));
                if pool.effect_node_count() == 0 {
                    return -1;
                }
                let measured = relevant_from_ids(candidates.ids.iter().copied(), pool);
                let required = tile_bleed_bucket(pool, &measured, factor, modifiers);
                relevant = Some(measured);
                required
            };
            let mut host = RegionQueryHost {
                query: &mut query,
                panic: None,
            };
            let bucket = crate::blood::checked(|| unsafe {
                crystal_tiles_expand_paint_region(
                    std::ptr::from_mut(&mut host) as usize,
                    &world,
                    factor,
                    minimum_bucket,
                )
            });
            if let Some(payload) = host.panic {
                std::panic::resume_unwind(payload);
            }
            bucket
        };
        PaintRegion {
            candidates,
            relevant,
            bucket,
        }
    }
    #[cfg(not(feature = "blood"))]
    {
        let mut bucket = minimum_bucket;
        let mut bounds = world;
        if bucket > 0 {
            bounds = padded_region(world, bucket as f32 / factor);
        }
        loop {
            candidates.query(grid, &bounds, pool);
            include(&bounds, &mut |id| candidates.insert(pool, id));
            if pool.effect_node_count() == 0 {
                return PaintRegion {
                    candidates,
                    relevant: None,
                    bucket,
                };
            }
            let relevant = relevant_from_ids(candidates.ids.iter().copied(), pool);
            let required = tile_bleed_bucket(pool, &relevant, factor, modifiers);
            if required <= bucket {
                return PaintRegion {
                    candidates,
                    relevant: Some(relevant),
                    bucket,
                };
            }
            // Each repeat advances to a strictly larger finite bleed bucket.
            bucket = required;
            bounds = padded_region(world, bucket as f32 / factor);
        }
    }
}

#[cfg(not(feature = "blood"))]
fn padded_region(world: crate::tiles::grid::Bounds, pad: f32) -> crate::tiles::grid::Bounds {
    crate::tiles::grid::Bounds {
        x: world.x - pad,
        y: world.y - pad,
        w: world.w + 2.0 * pad,
        h: world.h + 2.0 * pad,
    }
}

/// The bleed bucket a tile's bake needs: the smallest bucket covering the
/// largest blur sample extent (6σ = 3·radius × device factor) among the tile's
/// relevant nodes (candidates ∪ ancestors: a blurred container wraps its
/// subtree, so it is in the ancestor closure whenever its content is).
///
/// BOTH blur kinds count. Skia expands the filter OUTPUT by 3σ, then expands
/// the source SAMPLE bounds by another 3σ. A scratch that only covers the
/// visible 3σ tail clips source pixels the filter still reads; adjacent tiles
/// then resolve the same blur differently and seam. Drop/inner shadows are
/// geometric filters and need no margin (see `render/bleed.rs`).
pub(crate) fn tile_bleed_bucket(
    pool: &ShapesPool,
    relevant: &std::collections::HashSet<u32>,
    factor: f32,
    modifiers: &Modifiers,
) -> i32 {
    #[cfg(debug_assertions)]
    let _function_scope = crate::diagnostics::functions::Scope::enter(
        crate::diagnostics::functions::Function::BleedBucket,
    );
    // Only nodes carrying effects reach past their own pixels. A node without
    // any adds nothing of its own, and what its ancestors add, twice their
    // accumulated filter support, is the support the nearest effect-carrying
    // ancestor passes down, so that ancestor accounts for every such
    // descendant inside the set. Projecting the rest of the region (thousands
    // of nodes per tile when zoomed out) cannot change the answer.
    #[cfg(feature = "blood")]
    let mut samples = Vec::new();
    #[cfg(not(feature = "blood"))]
    let mut need: f32 = 0.0;
    let mut contexts = super::paint_bounds::ContextMemo::new(pool, modifiers);
    for &id in relevant {
        let Some(s) = pool.get(id) else { continue };
        let mut local = margin_claimed_by(pool, s);
        if let Some(variant) = s.instance_variant.and_then(|vid| pool.get(vid)) {
            // Overrides can change the variant's fills, so its authored
            // solid-fill eligibility is not a proof for this occurrence.
            local = local.max(crate::render::effects::filter_sample_reach(variant));
        }
        let passes_support = !s.effects.is_empty()
            && pool
                .children_of(id)
                .iter()
                .any(|child| relevant.contains(child));
        // A node whose parent is outside the set inherits its ancestors' support
        // from nodes nobody else here accounts for. In an ancestor-closed set
        // those are the page roots, which inherit nothing.
        let inherits_outside =
            s.parent != crate::scene::shapes_pool::ROOT_PARENT && !relevant.contains(&s.parent);
        if local <= 0.0 && !passes_support && !inherits_outside {
            continue;
        }
        let Some(node) = contexts.context(id) else {
            continue;
        };
        let x = node.world.map_vector(local, 0.0);
        let y = node.world.map_vector(0.0, local);
        let [ancestor_x, ancestor_y] = node.parent_filter_support;
        #[cfg(feature = "blood")]
        {
            let [support_x, support_y] = node.filter_support;
            samples.push(BloodBleedSample {
                x_x: x.0,
                x_y: x.1,
                y_x: y.0,
                y_y: y.1,
                ancestor_x,
                ancestor_y,
                support_x,
                support_y,
                passes_support,
            });
        }
        #[cfg(not(feature = "blood"))]
        {
            need = need
                .max(x.0.abs() + y.0.abs() + 2.0 * ancestor_x)
                .max(x.1.abs() + y.1.abs() + 2.0 * ancestor_y);
            if passes_support {
                let [support_x, support_y] = node.filter_support;
                need = need.max(2.0 * support_x).max(2.0 * support_y);
            }
        }
    }
    #[cfg(feature = "blood")]
    let need_px = crate::blood::checked(|| unsafe {
        crystal_tiles_bleed_need(samples.as_ptr(), samples.len(), factor)
    });
    #[cfg(not(feature = "blood"))]
    let need_px = need * factor;
    bleed_bucket_for(need_px)
}

/// The bleed margin one shape's own visible effects claim, in local units.
fn margin_claimed_by(pool: &ShapesPool, shape: &Shape) -> f32 {
    // Reuse the paint walk's exact eligibility decision. A fused fill filter
    // evaluates that draw's geometry, not previously painted scratch pixels;
    // subtree filters read neighboring scratch pixels. Ancestors still count.
    if crate::render::effects::fused_leaf_blur_sigma(shape, !pool.children_of(shape.id).is_empty())
        .is_some()
    {
        0.0
    } else {
        crate::render::effects::filter_sample_reach(shape)
    }
}

/// DEV-TOOLS: outline each cached tile on the screen canvas using the SAME
/// world→device projection as `blit_visible`, so an outline lands exactly where
/// the tile's pixels were composited. GREEN = a current-factor (crisp) tile;
/// ORANGE = a stale-factor (stretched) tile. A ghost / orphaned / misplaced tile
/// shows as an outline where no content should be: the direct visual for the
/// "incomplete copies in random places" report.
fn draw_tile_debug_overlay(state: &mut RenderState) {
    use skia_safe::{Paint, PaintStyle, Rect};
    let vp = state.content_viewport();
    // CURRENT BAKE factor: for the green/orange classification. A tile baked at
    // the current `bake_scale` is correct even when STRETCHED to a clamped/unsettled
    // live zoom (so it's "green"); only a tile from an OLD `bake_scale` is a ghost
    // ("orange"). Comparing to the live factor would paint every correctly-stretched
    // tile orange at any clamped zoom: misleading.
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
        let is_current = bf == current_bake;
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

/// Pixels which the frame scheduler has published for this view. During zoom
/// the visible bake level can be complete while prefetch still has work.
#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum VisibleRaster {
    Incomplete,
    BakeLevel,
    Ready,
}

enum ComposeMode {
    Reveal,
    ReplayHandoff,
    RecordHandoff,
    DrawHandoff,
    Tiles,
}

#[cfg(feature = "blood")]
fn compose_mode(state: &RenderState, canonical_ready: bool) -> ComposeMode {
    let code = crate::blood::checked(|| unsafe {
        crystal_tiles_compose_mode(
            !state
                .animation_player
                .growth
                .reveals(&state.chrome.scene_reveals)
                .is_empty(),
            state.scene_presentation.is_pending(),
            state.modifiers.is_empty(),
            canonical_ready,
            state.scene_presentation.has_picture(),
            state.scene_presentation.needs_capture(),
        )
    });
    match code {
        0 => ComposeMode::Reveal,
        1 => ComposeMode::ReplayHandoff,
        2 => ComposeMode::RecordHandoff,
        3 => ComposeMode::DrawHandoff,
        4 => ComposeMode::Tiles,
        _ => unreachable!("invalid compose mode"),
    }
}

#[cfg(not(feature = "blood"))]
fn compose_mode(state: &RenderState, canonical_ready: bool) -> ComposeMode {
    if !state
        .animation_player
        .growth
        .reveals(&state.chrome.scene_reveals)
        .is_empty()
    {
        ComposeMode::Reveal
    } else if state.scene_presentation.is_pending()
        && state.modifiers.is_empty()
        && !canonical_ready
    {
        if state.scene_presentation.has_picture() {
            ComposeMode::ReplayHandoff
        } else if state.scene_presentation.needs_capture() {
            ComposeMode::RecordHandoff
        } else {
            ComposeMode::DrawHandoff
        }
    } else {
        ComposeMode::Tiles
    }
}

/// Run and time the passes every painted frame ends with: the design with the
/// background of the canvas, the overlay and the submission to the GPU.
pub(super) fn time_compose_passes(
    state: &mut RenderState,
    instance_images: &ResolvedSnapshots,
    instance_hashes: &InstancePropsHashes,
    fast_mode: bool,
    readiness: VisibleRaster,
) {
    let canonical_tiles_ready = readiness == VisibleRaster::Ready;
    #[cfg(debug_assertions)]
    let _diagnostic_scope = crate::diagnostics::functions::Scope::enter(
        crate::diagnostics::functions::Function::Compose,
    );

    let t = crate::metrics::now();
    let vp = state.viewport;
    let background = state
        .background
        .get()
        .expect("render host must supply background before composition");
    paint_background(state.screen.canvas(), background, &vp);
    match compose_mode(state, canonical_tiles_ready) {
        ComposeMode::Reveal => {
            state.scene_presentation.clear();
            let mut region = std::mem::take(&mut state.scene_reveal_region);
            let composed = region.compose(
                state,
                instance_images,
                instance_hashes,
                fast_mode,
                readiness != VisibleRaster::Incomplete,
            );
            state.scene_reveal_region = region;
            if !composed {
                let reveal = SceneRevealPlan::new(
                    &state.pool,
                    state
                        .animation_player
                        .growth
                        .reveals(&state.chrome.scene_reveals),
                );
                if needs_reveal_paint(state, canonical_tiles_ready, &reveal) {
                    let _ = paint_direct_scene(
                        state,
                        instance_images,
                        instance_hashes,
                        fast_mode,
                        None,
                        Some(&reveal),
                    );
                } else {
                    blit_visible(state, instance_images, instance_hashes, fast_mode);
                }
            }
        }
        ComposeMode::ReplayHandoff => state.scene_presentation.replay(state.screen.canvas()),
        ComposeMode::RecordHandoff => {
            // Paint the final canonical scene atomically once. While the tile
            // schedule is partial, compose replays its bounded recording.
            record_scene(state, instance_images, instance_hashes, fast_mode);
            state.discard_direct_paint();
        }
        ComposeMode::DrawHandoff => {
            // Over the command cap, draw through the same ordered painter
            // without repeatedly allocating a rejected picture.
            let _ = paint_direct_scene(
                state,
                instance_images,
                instance_hashes,
                fast_mode,
                None,
                None,
            );
            state.discard_direct_paint();
        }
        ComposeMode::Tiles => {
            state.scene_presentation.clear();
            blit_visible(state, instance_images, instance_hashes, fast_mode);
        }
    }
    crate::metrics::with_metrics(|m| m.blit_visible_us = crate::metrics::elapsed_us(t));

    // DEV-TOOLS: tile boundaries on top of the composited tiles (before chrome, so
    // chrome stays readable). Off unless the profiler toggled it on.
    if state.debug_tiles && !state.direct_modifier_paint {
        draw_tile_debug_overlay(state);
    }

    // Everything that keeps its own size on the screen, over the design.
    let t = crate::metrics::now();
    if state.target_paints_overlay {
        hand_out_overlay(state);
    } else {
        state.overlay_left_out = None;
        state.overlay_images.clear();
        blit_overlay(state);
    }
    crate::metrics::with_metrics(|m| m.blit_chrome_us = crate::metrics::elapsed_us(t));

    let t = crate::metrics::now();
    {
        #[cfg(debug_assertions)]
        let _diagnostic_scope = crate::diagnostics::functions::Scope::enter(
            crate::diagnostics::functions::Function::ComposeSubmit,
        );
        #[cfg(all(debug_assertions, target_os = "macos"))]
        let _ = crate::diagnostics::native_interval::measure(
            || state.ctx.flush_and_submit(),
            |sample, interval| sample.compose_submit = interval,
        );
        #[cfg(not(all(debug_assertions, target_os = "macos")))]
        let _ = state.ctx.flush_and_submit();
    }
    crate::metrics::with_metrics(|m| m.flush_submit_us = crate::metrics::elapsed_us(t));
}

/// Paint the overlay onto the screen, over the composited design.
fn blit_overlay(state: &mut RenderState) {
    #[cfg(debug_assertions)]
    let _diagnostic_scope = crate::diagnostics::functions::Scope::enter(
        crate::diagnostics::functions::Function::ComposeChrome,
    );

    let size = (state.screen.width(), state.screen.height());
    let view = OverlayView {
        background: state
            .background
            .get()
            .expect("render host must supply background before composition"),
        chrome: &state.chrome,
        player: Some(&state.animation_player),
        clips: &state.animation_clips,
        animation_ms: state.animation_frame_ms,
        show_labels: state.lod_flags.show_labels,
    };
    state.animation_player.frame_demand = view.paint(
        state.screen.canvas(),
        &state.viewport,
        &state.fonts,
        Atlases::Exact(&DecodedAssets(&state.assets)),
        |canvas, batches| {
            state
                .coverage
                .draw(&mut state.ctx, canvas, size, state.budget, batches)
        },
    );
}

/// Leave the overlay to the target, which paints it over the scene for every
/// camera it shows the scene at.
fn hand_out_overlay(state: &mut RenderState) {
    let background = *state
        .background
        .get()
        .expect("render host must supply background before composition");
    let animations = state.animation_player.is_playing().then(|| {
        let images = overlay_images(state);
        let playing = PlayingAnimations {
            player: state.animation_player.clone(),
            clips: Arc::clone(&state.animation_clips),
            images,
            now_ms: state.animation_frame_ms,
        };
        // Only a walk over the instances tells whether one in view goes on.
        state.animation_player.frame_demand = playing.player.draw(
            &skia_safe::utils::new_null_canvas(),
            &state.viewport,
            Atlases::Exact(&playing.images),
            &playing.clips,
            playing.now_ms,
            state.lod_flags.show_labels,
        );
        Arc::new(playing)
    });
    if animations.is_none() {
        state.animation_player.frame_demand = false;
        state.overlay_images.clear();
    }
    let usage = state.ctx.resource_cache_usage().resource_bytes;
    let in_use = usage.saturating_sub(state.ctx.resource_cache_purgeable_bytes());
    state.overlay_left_out = Some(Overlay {
        background,
        chrome: state.chrome.share(),
        animations,
        show_labels: state.lod_flags.show_labels,
        viewport: state.viewport,
        budget: state.budget.beside(in_use),
    });
}

/// The pictures of the animations in view, as far as they are ready to be shown.
fn overlay_images(state: &mut RenderState) -> OverlayImages {
    let needs = &state.resource_needs.animation_images;
    state.overlay_images.retain(|id, _| needs.contains_key(id));
    for id in needs.keys() {
        let Some(entry) = state.assets.get(id).filter(|e| e.gpu_texture.is_some()) else {
            state.overlay_images.remove(id);
            continue;
        };
        let serial = entry.registration.serial();
        let kept = state.overlay_images.get(id);
        if kept.is_some_and(|(of, _)| *of == serial) {
            continue;
        }
        let pixels = entry.cpu_source.clone();
        match pixels.or_else(|| super::raster_prep::decode(&entry.registration)) {
            Some(image) => state.overlay_images.insert(*id, (serial, image)),
            None => state.overlay_images.remove(id),
        };
    }
    let images = state.overlay_images.iter();
    OverlayImages(
        images
            .map(|(id, (_, image))| (*id, image.clone()))
            .collect(),
    )
}

#[cfg(all(feature = "native-driver", not(target_os = "emscripten")))]
impl RenderState {
    pub(crate) fn discard_overlay(&mut self) {
        // Hidden canvases still answer screen reads. Submit the last overlay before dropping its images.
        if self.overlay_left_out.is_some() {
            add_overlay_left_out(self);
            let _ = self.ctx.flush_and_submit_surface(&mut self.screen, None);
        }
        self.overlay_images.clear();
    }
}

/// Put the overlay a frame left out onto the screen after all, for a reader that
/// wants what the display shows.
pub(super) fn add_overlay_left_out(state: &mut RenderState) {
    let Some(overlay) = state.overlay_left_out.take() else {
        return;
    };
    let size = (state.screen.width(), state.screen.height());
    overlay.paint(
        state.screen.canvas(),
        &overlay.viewport,
        &state.fonts,
        |canvas, batches| {
            state
                .coverage
                .draw(&mut state.ctx, canvas, size, overlay.budget, batches)
        },
    );
    // The target keeps a mask of its own.
    state.coverage.clear();
}

/// Allocation refusal falls back to the canonical tile painter on bounded CPU
/// scratch. Copy only each output cell: retaining a crop of the bleed image
/// would pin the entire padded allocation per cell. No GPU overscan is required.
fn paint_presentation_raster_tiles(
    state: &mut RenderState,
    fast_mode: bool,
    output: Option<&skia_safe::Canvas>,
    reveal: Option<&SceneRevealPlan>,
) -> Option<usize> {
    let vp = state.viewport;
    let factor = vp.factor();
    let world = super::tile_space::screen_world_rect(&vp);
    let range = crate::tiles::grid::world_to_tiles(&world, vp.scale, vp.dpr);
    let moved_ids = state.translated_subtrees.get(&state.pool, &state.modifiers);
    let moving = super::moving_paint_regions::MovingPaintRegions::new(state, &moved_ids, factor);
    let program_frame = state.program_frame();
    let screen = state.screen.canvas();
    let canvas = output.unwrap_or(screen);
    let images = super::providers::ExportAssets(&state.assets);
    let instances = crate::render::instances::EmptyInstanceProvider;
    let text = TextLayouts(
        &state.text_layout,
        &state.text_override_layout,
        Some(&state.variant_bounds),
    );
    let programs = crate::render::programs::LivePrograms::new(&mut state.programs, program_frame)
        .with_raster_presentation(screen)
        .with_effect_content(&state.program_effect_frame_bakes)
        .with_occurrence_bakes(&state.program_effect_occurrences)
        .with_live_content(&state.program_live_content);
    let size = TILE_SIZE as i32;
    let mut sampled_bytes: usize = 0;
    // One scratch per bleed bucket serves every tile of the presentation (the
    // cell is copied out before the next tile clears it); buckets are few.
    let mut scratches: Vec<(i32, skia_safe::Surface)> = Vec::new();
    for tile in range.tiles() {
        let region = query_paint_region_with(
            &state.grid,
            &state.pool,
            crate::tiles::grid::tile_baked_world_rect(tile, factor),
            factor,
            &state.modifiers,
            moving.bleed,
            |bounds, ids| moving.extend(bounds, ids),
        );
        let margin = region.bucket;
        let index = match scratches.iter().position(|(held, _)| *held == margin) {
            Some(index) => index,
            None => {
                let side = size + 2 * margin;
                scratches.push((
                    margin,
                    skia_safe::surfaces::raster_n32_premul((side, side))?,
                ));
                #[cfg(test)]
                RASTER_PRESENTATION_SCRATCHES.with(|count| count.set(count.get() + 1));
                scratches.len() - 1
            }
        };
        let surface = &mut scratches[index].1;
        surface.canvas().restore_to_count(1);
        prepare_region_with_bleed(surface, margin, true);
        let relevant = region.into_relevant(&state.pool);
        if let Some(reveal) = reveal {
            let mut plan = crate::render::paint::ViewportPaintPlan::new(&relevant, &state.pool);
            plan.sampling_outset = margin as f32 / factor;
            let world = crate::tiles::grid::tile_baked_world_rect(tile, factor);
            let cell = Viewport {
                tx: -world.x,
                ty: -world.y,
                surface_w: TILE_SIZE,
                surface_h: TILE_SIZE,
                ..vp
            };
            crate::render::paint::paint_viewport(
                surface.canvas(),
                &state.pool,
                &state.modifiers,
                &cell,
                &images,
                &instances,
                &text,
                &programs,
                state.lod_flags,
                fast_mode,
                &plan,
                Some(reveal),
            );
        } else {
            paint_tile(
                surface.canvas(),
                tile,
                margin,
                &state.pool,
                &state.modifiers,
                &vp,
                &images,
                &instances,
                &text,
                &programs,
                state.lod_flags,
                fast_mode,
                Some(&relevant),
            );
        }
        // A subset snapshot of a raster surface copies exactly the output cell,
        // once; the GPU upload at flush keeps it alive, never the padded scratch.
        let image = surface
            .image_snapshot_with_bounds(skia_safe::IRect::from_xywh(margin, margin, size, size))?;
        canvas.draw_image_rect_with_sampling_options(
            &image,
            None,
            tile_device_rect(tile, factor, &vp),
            SamplingOptions::from(FilterMode::Linear),
            &Paint::default(),
        );
        sampled_bytes = sampled_bytes.saturating_add(size as usize * size as usize * 4);
    }
    // An effect occurrence left for want of budget: this presentation is
    // painted again on a later render.
    let deferred = !programs.take_deferred_effect_regions().is_empty();
    drop(programs);
    state.program_effect_compose_deferred |= deferred;
    Some(sampled_bytes)
}

/// Reuse the painter's effect-expanded region and ancestor closure when deciding
/// whether a screen-only reveal can change this viewport. A revealed source can
/// also be painted through a component instance, including a nested swap.
fn needs_reveal_paint(
    state: &mut RenderState,
    canonical_tiles_ready: bool,
    reveal: &SceneRevealPlan,
) -> bool {
    // While the canonical raster is incomplete or transformed, the ordered
    // painter provides the current view on this same frame.
    if !canonical_tiles_ready || !state.modifiers.is_empty() || state.viewport.factor() <= 0. {
        return true;
    }
    ensure_direct_paint_plan(state);
    let plan = state.direct_paint_plan.as_ref().expect("prepared above");
    reveal.affects(|id| plan.paint.contains(id, &state.pool))
}

fn ensure_direct_paint_plan(state: &mut RenderState) {
    let vp = state.viewport;
    let factor = vp.factor();
    let world = super::tile_space::screen_world_rect(&vp);
    // Without effect bleed, query_paint_region reads exactly the canonical
    // index tiles. Pan within that range changes the live transform and cull
    // rect, but neither the ordered tree nor its retained paint bodies.
    let coverage = if !state
        .animation_player
        .growth
        .reveals(&state.chrome.scene_reveals)
        .is_empty()
        && state.pool.effect_node_count() == 0
    {
        DirectPaintCoverage::IndexTiles(TileGrid::index_range(&world))
    } else {
        DirectPaintCoverage::ViewportOrigin([vp.tx.to_bits(), vp.ty.to_bits()])
    };
    let key = DirectPaintPlanKey {
        scene: state.pool.scene_revision(),
        grid: state.grid.membership_revision(),
        selection: state.modifiers.translation_group_membership_revision(),
        coverage,
        viewport: [
            vp.scale.to_bits(),
            vp.dpr.to_bits(),
            vp.surface_w.to_bits(),
            vp.surface_h.to_bits(),
        ],
    };
    if state
        .direct_paint_plan
        .as_ref()
        .is_none_or(|plan| plan.key != key)
    {
        let older = state.direct_paint_plan.take();
        let candidates_start = crate::metrics::now();
        let moving = state.translated_subtrees.get(&state.pool, &state.modifiers);
        let region = query_paint_region_including(
            &state.grid,
            &state.pool,
            world,
            factor,
            &state.modifiers,
            moving.iter().copied(),
        );
        let sampling_outset = region.bucket as f32 / factor;
        let relevant = region.into_relevant(&state.pool);
        crate::metrics::with_metrics(|m| {
            m.direct_candidates_us = crate::metrics::elapsed_us(candidates_start)
        });
        let tree_start = crate::metrics::now();
        let mut paint = crate::render::paint::ViewportPaintPlan::new(&relevant, &state.pool);
        paint.sampling_outset = sampling_outset;
        if let Some(older) = older {
            paint.adopt_retained(older.paint);
        }
        crate::metrics::with_metrics(|m| m.direct_tree_us = crate::metrics::elapsed_us(tree_start));
        state.direct_paint_plan = Some(DirectPaintPlan { key, paint });
        crate::metrics::with_metrics(|m| m.direct_plan_builds = 1);
    }
}

/// Shared ordered painter for live partial selections and final presentation.
/// Returns the GPU image bytes retained by an alternate output recording.
fn paint_direct_scene(
    state: &mut RenderState,
    instance_images: &ResolvedSnapshots,
    instance_hashes: &InstancePropsHashes,
    fast_mode: bool,
    output: Option<&skia_safe::Canvas>,
    reveal: Option<&SceneRevealPlan>,
) -> Option<usize> {
    let vp = state.viewport;
    let factor = vp.factor();
    if factor <= 0.0 {
        return None;
    }
    ensure_direct_paint_plan(state);
    let margin = state
        .direct_paint_plan
        .as_ref()
        .unwrap()
        .paint
        .sampling_outset
        * factor;
    let mut scratch = if margin > 0. {
        let width = (vp.surface_w + 2. * margin).ceil() as i32;
        let height = (vp.surface_h + 2. * margin).ceil() as i32;
        let bytes = (width as usize)
            .saturating_mul(height as usize)
            .saturating_mul(4);
        let admitted = state.budget.admits_gpu_allocation(
            state.ctx.resource_cache_usage().resource_bytes,
            state.ctx.resource_cache_purgeable_bytes(),
            bytes,
        );
        #[cfg(test)]
        let admitted = admitted && !state.scene_presentation.reject_gpu_scratch;
        let scratch = admitted
            .then(|| super::alloc_render_target(&mut state.ctx, width, height))
            .flatten();
        if scratch.is_none() {
            return paint_presentation_raster_tiles(state, fast_mode, output, reveal);
        }
        scratch
    } else {
        None
    };
    let lod = state.lod_flags;
    let program_frame = state.program_frame();
    let RenderState {
        screen,
        pool,
        modifiers,
        assets,
        text_layout,
        text_override_layout,
        variant_bounds,
        direct_paint_plan,
        programs,
        program_effect_frame_bakes,
        program_effect_occurrences,
        program_live_content,
        program_effect_compose_deferred,
        ..
    } = &mut *state;
    let screen = screen.canvas();
    let target = output.unwrap_or(screen);
    let has_scratch = scratch.is_some();
    let canvas = if let Some(surface) = &mut scratch {
        surface.canvas().clear(Color::TRANSPARENT);
        surface.canvas().translate((margin, margin));
        surface.canvas()
    } else {
        target
    };
    let images = DecodedAssets(assets);
    let instances = RenderedInstances(instance_images, instance_hashes.as_ref());
    let text = TextLayouts(text_layout, text_override_layout, Some(variant_bounds));
    let programs = crate::render::programs::LivePrograms::new(programs, program_frame)
        .with_presentation_device(screen)
        .with_effect_content(program_effect_frame_bakes)
        .with_occurrence_bakes(program_effect_occurrences)
        .with_live_content(program_live_content);
    let plan = &direct_paint_plan
        .as_ref()
        .expect("direct paint plan must exist")
        .paint;
    // Canonical tiles render onto transparency, then compose over the page.
    // Direct presentation uses the same isolated scene for drags, reveals
    // and release. Root blends and backdrop filters only sample scene content.
    if !has_scratch {
        canvas.save_layer(&skia_safe::canvas::SaveLayerRec::default());
    }
    crate::render::paint::paint_viewport(
        canvas, pool, modifiers, &vp, &images, &instances, &text, &programs, lod, fast_mode, plan,
        reveal,
    );
    if !has_scratch {
        canvas.restore();
    }
    // An effect occurrence left for want of budget: present this scene again
    // on a later render, where it bakes.
    *program_effect_compose_deferred |= !programs.take_deferred_effect_regions().is_empty();
    let mut sampled_bytes = 0;
    if let Some(surface) = &mut scratch {
        sampled_bytes = (surface.width() as usize)
            .saturating_mul(surface.height() as usize)
            .saturating_mul(4);
        let image = surface.image_snapshot();
        target.draw_image(&image, (-margin, -margin), None);
    }
    Some(sampled_bytes)
}
/// Coverage at the current pixel density, independent of older live textures.
pub(super) fn current_tiles_cover_view(state: &RenderState) -> bool {
    let vp = state.content_viewport();
    let factor = vp.factor();
    factor.is_finite()
        && factor > 0.
        && state.bake_viewport().factor() == factor
        && world_to_tiles(&screen_world_rect(&vp), vp.scale, vp.dpr)
            .tiles()
            .all(|tile| {
                state.textures.contains(tile) && state.bake_factors.get(&tile) == Some(&factor)
            })
}

/// STALE-SCALE BLIT (Chrome-cc model). Compose every CACHED tile onto the screen
/// by mapping its baked WORLD region to the CURRENT device rect, so a texture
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
/// LAYERING (`tile_layers`). Sources are visited newest first: tiles of the
/// current bake, then older live tiles, then the retained generations. Each draws
/// only what no newer source holds, so re-baked tiles sharpen the view one region
/// at a time and translucent paint is never composed over its older copy.
///
/// ANTI-COW CONTRACT: each tile is composited via `Surface::draw_image_rect` on a
/// SNAPSHOT taken + consumed WITHIN this call (never held across a frame). The
/// snapshot of tile T is taken AFTER T was (re)painted this frame and dropped
/// before the next frame repaints T, so no `Image` outlives a write to its backing
/// Surface: the copy-on-write full-texture copy hazard never triggers. (We can't
/// use `Surface::draw` here because it composites at 1:1 device offset only, with
/// no scale-stretch; `draw_image_rect` maps the tile image into an arbitrary dest
/// rect, which is what the stale-scale stretch needs.)
pub(super) fn blit_visible(
    state: &mut RenderState,
    instance_images: &ResolvedSnapshots,
    instance_hashes: &InstancePropsHashes,
    fast_mode: bool,
) {
    #[cfg(debug_assertions)]
    let _diagnostic_scope = crate::diagnostics::functions::Scope::enter(
        crate::diagnostics::functions::Function::ComposeVisible,
    );

    if state.direct_modifier_paint {
        let _ = paint_direct_scene(
            state,
            instance_images,
            instance_hashes,
            fast_mode,
            None,
            None,
        );
        return;
    }
    // The same surface through another handle, so that its canvas is no part of `state`.
    let mut screen = state.screen.clone();
    let vp = state.viewport;
    let blitted = blit_tiles(state, screen.canvas(), &vp, false);
    crate::metrics::with_metrics(|m| {
        m.tiles_blitted = blitted.all;
        m.stale_tiles_blitted = blitted.stale;
    });
}

#[cfg_attr(feature = "blood", repr(C))]
pub(super) struct Blitted {
    all: u32,
    stale: u32,
}

#[cfg(feature = "blood")]
unsafe extern "C" {
    fn crystal_tiles_compose_mode(
        revealing: bool,
        handoff: bool,
        modifiers_empty: bool,
        ready: bool,
        picture: bool,
        capture: bool,
    ) -> u8;
    fn crystal_tiles_traverse_compose(
        host: usize,
        frame: &BloodComposeFrame,
        entries: *const BloodComposeEntry,
        entries_len: usize,
        held_end: u64,
        live_end: u64,
        waiting: *const crate::tiles::grid::BloodTile,
        waiting_len: usize,
    ) -> Blitted;
}

#[cfg(feature = "blood")]
#[repr(C)]
struct BloodComposeEntry {
    tile: crate::tiles::grid::BloodTile,
    factor: f32,
    width: i32,
    height: i32,
    generation: u64,
    source: u8,
    blocked: bool,
}

#[cfg(feature = "blood")]
#[repr(C)]
struct BloodComposeFrame {
    view: super::tile_space::BloodView,
    bake_factor: f32,
    dx: f32,
    dy: f32,
    outdated: bool,
}

#[cfg(feature = "blood")]
#[repr(C)]
struct BloodDrawPart {
    dest: Rect,
    source: Rect,
    index: usize,
    cropped: bool,
    nearest: bool,
}

#[cfg(feature = "blood")]
#[derive(Clone, Copy)]
enum ComposeSource<'a> {
    Empty,
    Pinned(&'a Image),
    Texture(Tile, i32, i32),
}

#[cfg(feature = "blood")]
#[derive(Default)]
struct ComposeInputs<'a> {
    entries: Vec<BloodComposeEntry>,
    sources: Vec<ComposeSource<'a>>,
}

#[cfg(feature = "blood")]
impl<'a> ComposeInputs<'a> {
    fn push(
        &mut self,
        tile: Tile,
        factor: f32,
        generation: usize,
        blocked: bool,
        source: ComposeSource<'a>,
    ) {
        let (kind, width, height) = match source {
            ComposeSource::Empty => (0, 0, 0),
            ComposeSource::Pinned(image) => (1, image.width(), image.height()),
            ComposeSource::Texture(_, width, height) => (2, width, height),
        };
        self.entries.push(BloodComposeEntry {
            tile: tile.into(),
            factor,
            width,
            height,
            generation: generation as u64,
            source: kind,
            blocked,
        });
        self.sources.push(source);
    }

    fn len(&self) -> u64 {
        self.entries.len() as u64
    }
}

#[cfg(feature = "blood")]
type ComposeDraw<'a> = crate::blood::CallbackHost<&'a mut dyn FnMut(&[BloodDrawPart])>;

#[cfg(feature = "blood")]
#[no_mangle]
extern "C" fn crystal_tiles_host_draw_parts(
    host: usize,
    parts: *const BloodDrawPart,
    parts_len: usize,
) -> bool {
    // SAFETY: the synchronous export lends one immutable command span and
    // returns the same Rust host pointer for each chunk.
    let host = unsafe { &mut *(host as *mut ComposeDraw<'_>) };
    let parts = unsafe { std::slice::from_raw_parts(parts, parts_len) };
    host.invoke(|draw| {
        draw(parts);
        true
    })
}

#[cfg(feature = "blood")]
pub(super) fn blit_tiles(
    state: &mut RenderState,
    canvas: &Canvas,
    vp: &Viewport,
    around: bool,
) -> Blitted {
    let stretched = SamplingOptions::from(FilterMode::Linear);
    #[cfg(desktop_zoom_preview)]
    if around || state.zoom_preview.fills_view() {
        super::zoom_preview::draw(state, canvas, vp, stretched);
    }
    let factor = vp.factor();
    let (gesture_x, gesture_y) = state.compositor_translation.unwrap_or_default();
    let frame = BloodComposeFrame {
        view: vp.into(),
        bake_factor: state.bake_viewport().factor(),
        dx: gesture_x * factor,
        dy: gesture_y * factor,
        outdated: state.retained_prev.is_outdated(),
    };
    let mut waiting = Vec::new();
    if around {
        waiting.extend(
            state
                .pending
                .iter()
                .flat_map(|pending| pending.tiles())
                .map(crate::tiles::grid::BloodTile::from),
        );
        if let Some(job) = &state.inflight_metatile {
            waiting.extend(job.batch().tiles().map(crate::tiles::grid::BloodTile::from));
        }
    }
    let RenderState {
        textures,
        retained_prev,
        bake_factors,
        reveal_hold,
        ..
    } = state;
    let mut inputs = ComposeInputs::default();
    for (tile, factor, image) in reveal_hold.tiles() {
        inputs.push(
            tile,
            factor,
            0,
            bake_factors.contains_key(&tile),
            ComposeSource::Pinned(image),
        );
    }
    let held_end = inputs.len();
    for (&tile, &factor) in bake_factors.iter() {
        if textures.contains(tile) {
            let source = match reveal_hold.image(tile, factor) {
                Some(Some(image)) => ComposeSource::Pinned(image),
                Some(None) => ComposeSource::Empty,
                None => textures.get(tile).map_or(ComposeSource::Empty, |surface| {
                    ComposeSource::Texture(tile, surface.width(), surface.height())
                }),
            };
            inputs.push(tile, factor, 0, false, source);
        }
    }
    let live_end = inputs.len();
    for (index, generation) in retained_prev.generations().iter().enumerate() {
        for (&tile, image) in &generation.tiles {
            let source = image
                .as_ref()
                .map_or(ComposeSource::Empty, ComposeSource::Pinned);
            inputs.push(tile, generation.factor, index, false, source);
        }
    }

    let paint = Paint::default();
    let mut draw = |mut remaining: &[BloodDrawPart]| {
        while let Some(first) = remaining.first() {
            let count = remaining
                .iter()
                .take_while(|part| part.index == first.index)
                .count();
            let (parts, rest) = remaining.split_at(count);
            let snapshot;
            let image = match inputs.sources[first.index] {
                ComposeSource::Pinned(image) => image,
                ComposeSource::Texture(tile, _, _) => {
                    // A live image stays pinned just for this draw, never into the next frame.
                    snapshot = textures
                        .get_mut(tile)
                        .expect("planned live texture")
                        .image_snapshot();
                    &snapshot
                }
                ComposeSource::Empty => {
                    unreachable!("a transparent tile only contributes coverage")
                }
            };
            let sampling = if first.nearest {
                SamplingOptions::from(FilterMode::Nearest)
            } else {
                stretched
            };
            for part in parts {
                canvas.draw_image_rect_with_sampling_options(
                    image,
                    part.cropped
                        .then_some((&part.source, SrcRectConstraint::Fast)),
                    part.dest,
                    sampling,
                    &paint,
                );
            }
            remaining = rest;
        }
    };
    let mut host = ComposeDraw::new(&mut draw);
    // SAFETY: the metadata and host are lent exclusively for the synchronous export.
    let blitted = crate::blood::checked(|| unsafe {
        crystal_tiles_traverse_compose(
            std::ptr::from_mut(&mut host) as usize,
            &frame,
            inputs.entries.as_ptr(),
            inputs.entries.len(),
            held_end,
            live_end,
            waiting.as_ptr(),
            waiting.len(),
        )
    });
    host.finish();
    blitted
}

/// Put the painted tiles on `canvas` as `vp` sees them: the view itself, or with
/// `around` more than the view, whose spare pictures the frame did not look at.
/// Out there an edit may not have reached every tile, and nobody would see it
/// happen: such a tile stays empty.
#[cfg(not(feature = "blood"))]
pub(super) fn blit_tiles(
    state: &mut RenderState,
    canvas: &Canvas,
    vp: &Viewport,
    #[cfg_attr(not(desktop_zoom_preview), allow(unused_variables))] around: bool,
) -> Blitted {
    // An incomplete view can draw from multiple bake factors. Visibility is
    // checked in screen space because each factor projects different tile keys.
    let current_factor = vp.factor();
    // GHOST DETECTION: count tiles composed + those drawn with a stale bake factor
    // (≠ current band); the latter are the ghosts visible on screen this frame.
    let mut blitted_count = 0u32;
    let mut stale_blitted_count = 0u32;
    // Pan offset in DEVICE pixels: world pan × current factor.
    let (screen_w, screen_h) = (vp.surface_w, vp.surface_h);
    let (gesture_tx, gesture_ty) = state.compositor_translation.unwrap_or((0.0, 0.0));
    let gesture_dx = gesture_tx * current_factor;
    let gesture_dy = gesture_ty * current_factor;
    let translated = |mut rect: Rect| {
        rect.offset((gesture_dx, gesture_dy));
        rect
    };

    // Linear sampling so a stretched stale tile is smoothly interpolated rather
    // than blocky during the (brief) window before the crisp re-bake lands.
    let stretched = SamplingOptions::from(FilterMode::Linear);
    #[cfg(desktop_zoom_preview)]
    if around || state.zoom_preview.fills_view() {
        super::zoom_preview::draw(state, canvas, vp, stretched);
    }
    // A tile at its own scale is copied: no filter, one texel per pixel. A camera in
    // motion or a gesture that carries the tiles by a fraction of a pixel filters them.
    let on_pixels = {
        let (pan_dx, pan_dy) = device_pan(current_factor, vp);
        (pan_dx + gesture_dx).fract() == 0.0 && (pan_dy + gesture_dy).fract() == 0.0
    };
    let sampling_at = |factor: f32| {
        if factor == current_factor && on_pixels {
            SamplingOptions::from(FilterMode::Nearest)
        } else {
            stretched
        }
    };

    // Newest first. Live tiles whose factor is not the current bake's have no
    // recorded age; the closest one is the sharpest.
    let bake_factor = state.bake_viewport().factor();
    let mut waiting = std::collections::HashSet::new();
    if around {
        waiting.extend(state.pending.iter().flat_map(|p| p.tiles()));
        if let Some(job) = &state.inflight_metatile {
            waiting.extend(job.batch().tiles());
        }
    }
    let RenderState {
        textures,
        retained_prev,
        bake_factors,
        reveal_hold,
        ..
    } = &mut *state;
    let on_screen = |tile: Tile, factor: f32| {
        // A garbage factor never happens with a real dpr and scale.
        let dest = (factor > 0.0).then(|| translated(tile_device_rect(tile, factor, vp)))?;
        (dest.right > 0.0 && dest.bottom > 0.0 && dest.left < screen_w && dest.top < screen_h)
            .then_some(dest)
    };
    let mut layers = TileLayers::default();

    // A held tile whose live texture went (evicted mid-reveal) still shows
    // what it showed before the reveal.
    for (tile, factor, image) in reveal_hold.tiles() {
        if bake_factors.contains_key(&tile) {
            continue;
        }
        if let Some(dest) = on_screen(tile, factor) {
            draw_tile_parts(canvas, image, dest, &layers.take(dest), sampling_at(factor));
        }
    }
    layers.next_layer();

    // `bake_factors` holds exactly the pool's live keys (kept in lockstep).
    let live: Vec<(Tile, f32, Rect)> = bake_factors
        .iter()
        .filter(|(&tile, _)| textures.contains(tile))
        .filter_map(|(&tile, &factor)| Some((tile, factor, on_screen(tile, factor)?)))
        .collect();
    let live = {
        let mut live = live;
        let age = |factor: f32| (factor / bake_factor).ln().abs();
        live.sort_by(|a, b| age(a.1).total_cmp(&age(b.1)).then(a.1.total_cmp(&b.1)));
        live
    };
    for standing_in in [false, true] {
        for generation in live.chunk_by(|a, b| a.1 == b.1).filter(|generation| {
            retained_prev.stands_in(generation[0].1, current_factor) == standing_in
        }) {
            for &(tile, factor, dest) in generation {
                let parts = layers.take(dest);
                if factor == bake_factor && waiting.contains(&tile) {
                    continue;
                }
                // A tile held for a reveal keeps its pre-reveal pixels until release.
                let image = match reveal_hold.image(tile, factor) {
                    Some(Some(image)) => image.clone(),
                    Some(None) => continue,
                    None if parts.is_empty() => continue,
                    None => {
                        let Some(surface) = textures.get_mut(tile) else {
                            continue; // known empty
                        };
                        // ANTI-COW: a live snapshot is taken + drawn + dropped here,
                        // never held across a frame (the tile is repainted on a LATER
                        // frame, by which point this Image is long gone). Only a
                        // reveal's held snapshot outlives it.
                        surface.image_snapshot()
                    }
                };
                draw_tile_parts(canvas, &image, dest, &parts, sampling_at(factor));
                blitted_count += 1;
                if factor != current_factor {
                    stale_blitted_count += 1;
                }
            }
            layers.next_layer();
        }

        // RETAIN UNDER-LAYER (coverage-aware retain): the PREVIOUS generations' tile
        // snapshots, taken at each settle bump and stretched to the current viewport by
        // the SAME projection. They only fill what the re-bake has not reached yet, so
        // the periphery is never blank during a settle. EMPTY at rest, so a static
        // (golden) frame skips this entirely. The per-frame coverage-drain (frame.rs)
        // drops each once something newer covers its region.
        for generation in retained_prev
            .generations()
            .iter()
            .rev()
            .filter(|generation| {
                retained_prev.stands_in(generation.factor, current_factor) == standing_in
            })
        {
            for (&tile, image) in &generation.tiles {
                let Some(dest) = on_screen(tile, generation.factor) else {
                    continue;
                };
                let parts = layers.take(dest);
                if let Some(image) = image {
                    draw_tile_parts(canvas, image, dest, &parts, sampling_at(generation.factor));
                }
            }
            layers.next_layer();
        }
    }

    Blitted {
        all: blitted_count,
        stale: stale_blitted_count,
    }
}

/// Draw `parts` of a tile whose whole image is stretched over `dest`.
#[cfg(not(feature = "blood"))]
fn draw_tile_parts(
    canvas: &Canvas,
    image: &Image,
    dest: Rect,
    parts: &[Rect],
    sampling: SamplingOptions,
) {
    let paint = Paint::default();
    for &part in parts {
        let source = (part != dest).then(|| source_of(part, dest, image.dimensions()));
        canvas.draw_image_rect_with_sampling_options(
            image,
            // Neighbouring parts sample across their cut, as the whole tile does.
            source
                .as_ref()
                .map(|source| (source, SrcRectConstraint::Fast)),
            part,
            sampling,
            &paint,
        );
    }
}

#[cfg(test)]
mod bleed_equivalence_tests {
    //! `tile_bleed_bucket` projects only the nodes that can reach past their own
    //! pixels. These pin it to the full projection of every relevant node it
    //! replaced, over scenes with nested, rotated and instanced effects.
    use super::{margin_claimed_by, tile_bleed_bucket};
    use crate::render::bleed::bleed_bucket_for;
    use crate::scene::modifiers::Modifiers;
    use crate::scene::paint_data::{BlendMode, Effect, EffectKind};
    use crate::scene::shape::{Kind, Shape};
    use crate::scene::shapes_pool::{ShapesPool, ROOT_PARENT};
    use std::collections::HashSet;

    fn full_walk(
        pool: &ShapesPool,
        relevant: &HashSet<u32>,
        factor: f32,
        modifiers: &Modifiers,
    ) -> i32 {
        let mut need: f32 = 0.0;
        for node in super::super::paint_bounds::PaintBoundsWalk::relevant(pool, modifiers, relevant)
        {
            let s = pool.get(node.id).unwrap();
            let mut local = margin_claimed_by(pool, s);
            if let Some(variant) = s.instance_variant.and_then(|vid| pool.get(vid)) {
                local = local.max(crate::render::effects::filter_sample_reach(variant));
            }
            let x = node.world.map_vector(local, 0.0);
            let y = node.world.map_vector(0.0, local);
            let [ax, ay] = node.ancestor_filter_support;
            need = need
                .max(x.0.abs() + y.0.abs() + 2.0 * ax)
                .max(x.1.abs() + y.1.abs() + 2.0 * ay);
        }
        bleed_bucket_for(need * factor)
    }

    struct Lcg(u64);
    impl Lcg {
        fn next(&mut self) -> u32 {
            self.0 = self
                .0
                .wrapping_mul(6364136223846793005)
                .wrapping_add(1442695040888963407);
            (self.0 >> 33) as u32
        }
        fn below(&mut self, n: u32) -> u32 {
            self.next() % n
        }
    }

    fn effect(kind: EffectKind, radius: f32) -> Effect {
        Effect {
            program: None,
            kind,
            visible: true,
            radius,
            blend_mode: BlendMode::Normal,
            rgba: 0xff,
            offset: (3.0, -2.0),
            spread: 1.0,
        }
    }

    fn random_scene(rng: &mut Lcg, count: u32) -> ShapesPool {
        let mut pool = ShapesPool::new();
        for id in 1..=count {
            let parent = if id == 1 || rng.below(4) == 0 {
                ROOT_PARENT
            } else {
                1 + rng.below(id - 1)
            };
            let kinds = [
                EffectKind::Blur,
                EffectKind::BackgroundBlur,
                EffectKind::DropShadow,
                EffectKind::InnerShadow,
            ];
            let mut effects = Vec::new();
            for _ in 0..rng.below(3) {
                if rng.below(3) == 0 {
                    let kind = kinds[rng.below(4) as usize];
                    effects.push(effect(kind, 1.0 + rng.below(40) as f32));
                }
            }
            let is_instance = rng.below(4) == 0 && id > 1;
            let kind = match rng.below(3) {
                _ if is_instance => Kind::Instance,
                0 => Kind::Frame,
                1 => Kind::Rect,
                _ => Kind::Ellipse,
            };
            pool.upsert(Shape {
                id,
                parent,
                kind,
                clip_content: false,
                x: rng.below(400) as f32,
                y: rng.below(400) as f32,
                w: 10.0 + rng.below(200) as f32,
                h: 10.0 + rng.below(200) as f32,
                rotation: [0.0, 0.0, 30.0, 45.0, 97.0][rng.below(5) as usize],
                effects,
                instance_variant: is_instance.then(|| 1 + rng.below(id - 1)),
                ..Shape::default()
            });
        }
        pool
    }

    #[test]
    fn matches_the_full_projection_of_every_relevant_node() {
        let mut rng = Lcg(0x5eed);
        let modifiers = Modifiers::new();
        for _ in 0..400 {
            let count = 2 + rng.below(40);
            let pool = random_scene(&mut rng, count);
            // Ancestor-closed sets (what tiles pass) and arbitrary subsets.
            let mut picked: HashSet<u32> = (1..=count).filter(|_| rng.below(3) == 0).collect();
            let closed = crate::render::paint::relevant_ids_for_tile(&picked, &pool);
            if rng.below(2) == 0 {
                picked = closed.clone();
            }
            for set in [&picked, &closed] {
                for factor in [0.016, 0.3, 1.0, 4.0] {
                    assert_eq!(
                        tile_bleed_bucket(&pool, set, factor, &modifiers),
                        full_walk(&pool, set, factor, &modifiers),
                        "set {set:?} at factor {factor}"
                    );
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::tile_bleed_bucket;
    use crate::scene::modifiers::Modifiers;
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
                program: None,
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
                    &Modifiers::new(),
                );
                assert!(region.bucket > 0);
                assert_eq!(
                    region.candidates().iter().copied().collect::<HashSet<_>>(),
                    HashSet::from([2, 3])
                );
                let context = region.into_relevant(&pool).clone();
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
            &Modifiers::new(),
        );
        assert_eq!(region.bucket, 0);
        assert_eq!(region.candidates(), &[2]);
        let context = region.into_relevant(&pool).clone();
        assert_eq!(context, HashSet::from([1, 2]));
    }

    /// A backgroundBlur READS the scratch's rendered pixels just as a layer blur
    /// WRITES into them, so it must claim the same margin. Budgeting only the
    /// layer blur leaves a frosted panel straddling a tile boundary resolving
    /// its blur against blank margin on one side: a seam down the join.
    #[test]
    fn both_blur_kinds_claim_the_same_bleed_margin() {
        let mut layer = ShapesPool::new();
        layer.upsert(blurred(1, EffectKind::Blur, 40.0));
        let mut backdrop = ShapesPool::new();
        backdrop.upsert(blurred(1, EffectKind::BackgroundBlur, 40.0));
        let relevant = std::collections::HashSet::from([1u32]);

        let layer_bucket = tile_bleed_bucket(&layer, &relevant, 1.0, &Modifiers::new());
        assert!(layer_bucket > 0, "a layer blur needs a margin");
        assert_eq!(
            tile_bleed_bucket(&backdrop, &relevant, 1.0, &Modifiers::new()),
            layer_bucket,
            "a backgroundBlur of the same radius needs the same margin",
        );
    }

    #[test]
    fn bleed_adds_filters_on_one_path_and_unions_independent_branches() {
        let mut pool = ShapesPool::new();
        let mut parent = blurred(1, EffectKind::Blur, 12.0);
        parent.kind = Kind::Frame;
        pool.upsert(parent.clone());
        let mut child = blurred(2, EffectKind::Blur, 12.0);
        child.parent = 1;
        pool.upsert(child.clone());
        let relevant = std::collections::HashSet::from([1, 2]);
        assert_eq!(
            tile_bleed_bucket(&pool, &relevant, 1.0, &Modifiers::new()),
            128
        );

        parent.effects.clear();
        pool.upsert(parent);
        child.id = 3;
        pool.upsert(child);
        let relevant = std::collections::HashSet::from([1, 2, 3]);
        assert_eq!(
            tile_bleed_bucket(&pool, &relevant, 1.0, &Modifiers::new()),
            64
        );
    }

    #[test]
    fn bleed_projects_filter_support_through_the_world_transform() {
        let mut pool = ShapesPool::new();
        let mut shape = blurred(1, EffectKind::Blur, 16.0);
        shape.rotation = 45.0;
        pool.upsert(shape);
        let relevant = std::collections::HashSet::from([1]);
        assert_eq!(
            tile_bleed_bucket(&pool, &relevant, 1.0, &Modifiers::new()),
            128,
            "48 local units project to approximately 67.9 world units on both axes"
        );
    }

    #[test]
    fn region_expansion_resolves_the_support_of_newly_discovered_filters() {
        use crate::tiles::grid::{Bounds, TileGrid, TileRange};
        let mut pool = ShapesPool::new();
        pool.upsert(blurred(1, EffectKind::Blur, 10.0));
        pool.upsert(blurred(2, EffectKind::Blur, 40.0));
        let mut grid = TileGrid::new();
        for (id, col) in [(1, 0), (2, 1)] {
            grid.update(
                id,
                TileRange {
                    min_col: col,
                    max_col: col,
                    min_row: 0,
                    max_row: 0,
                },
            );
        }
        let region = super::query_paint_region(
            &grid,
            &pool,
            Bounds {
                x: 0.0,
                y: 0.0,
                w: 512.0,
                h: 512.0,
            },
            1.0,
            &Modifiers::new(),
        );
        assert_eq!(
            region.bucket, 128,
            "the first 64px query discovers a filter needing 128px input support"
        );
        assert!(region.candidates().contains(&2));
    }

    #[test]
    fn blur_bleed_covers_both_output_and_sample_radius() {
        let relevant = std::collections::HashSet::from([1u32]);

        let mut within_64 = ShapesPool::new();
        within_64.upsert(blurred(1, EffectKind::Blur, 21.0));
        assert_eq!(
            tile_bleed_bucket(&within_64, &relevant, 1.0, &Modifiers::new()),
            64
        );

        let mut needs_128 = ShapesPool::new();
        needs_128.upsert(blurred(1, EffectKind::Blur, 22.0));
        assert_eq!(
            tile_bleed_bucket(&needs_128, &relevant, 1.0, &Modifiers::new()),
            128,
            "Skia expands blur output by 3 sigma and its sample bounds by another 3 sigma",
        );
    }

    /// An INSTANCE inherits its appearance, so its own effects bag is empty and
    /// the variant it draws is not in the tile's relevant set. That set walks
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

        let direct = tile_bleed_bucket(
            &pool,
            &std::collections::HashSet::from([10u32]),
            1.0,
            &Modifiers::new(),
        );
        assert!(direct > 0, "the variant itself needs a margin");
        assert_eq!(
            tile_bleed_bucket(
                &pool,
                &std::collections::HashSet::from([20u32]),
                1.0,
                &Modifiers::new()
            ),
            direct,
            "an instance of it needs the same margin, though it carries no effects",
        );
    }

    /// A shadow is a geometric filter Skia evaluates from the path, so it lands
    /// correctly however far outside the scratch it sits: no margin owed.
    #[test]
    fn a_shadow_alone_claims_no_bleed_margin() {
        let mut pool = ShapesPool::new();
        pool.upsert(blurred(1, EffectKind::DropShadow, 40.0));
        assert_eq!(
            tile_bleed_bucket(
                &pool,
                &std::collections::HashSet::from([1u32]),
                1.0,
                &Modifiers::new()
            ),
            0,
        );
    }
}

#[cfg(all(test, feature = "metal", target_os = "macos"))]
#[path = "compose_chrome_tests_metal.rs"]
mod chrome_tests_metal;

#[allow(clippy::too_many_arguments)]
fn paint_filtered_batch(
    ctx: &mut gpu::DirectContext,
    textures: &mut TexturePool<Surface>,
    pool: &ShapesPool,
    modifiers: &Modifiers,
    viewport: &Viewport,
    images: &dyn ImageProvider,
    instances: &dyn InstanceProvider,
    text: &dyn TextLayoutProvider,
    programs: &dyn ProgramProvider,
    lod: LodFlags,
    fast_mode: bool,
    batch: TileBatch,
    key: MetatilePaintKey,
    region: PaintRegion,
    mut scratch: Surface,
    executor: &mut dyn crate::render::effects::executor::EffectExecutor,
) -> TileBatchPaint {
    let (w, h) = batch.dimensions();
    let bucket = region.bucket;
    let relevant = region.into_relevant(pool);
    let plan = RegionPaintPlan::for_tile(
        &relevant,
        pool,
        modifiers,
        batch.origin(),
        (w as u32, h as u32),
        bucket,
        viewport.factor(),
    );
    // A resumable target belongs to this job: another bleed bake cannot overwrite
    // its partially painted prefix while this job is waiting for GPU admission.
    prepare_region_with_bleed(&mut scratch, bucket, true);
    let next = crate::render::paint::paint_region_root_slice_with_effects(
        scratch.canvas(),
        batch.origin(),
        w as u32,
        h as u32,
        bucket,
        pool,
        modifiers,
        viewport,
        images,
        instances,
        text,
        programs,
        lod,
        fast_mode,
        Some(&plan),
        0..METATILE_UNITS_PER_SLICE,
        REGION_SAVE_LAYERS_PER_SLICE,
        false,
        ctx,
        executor,
    );
    if !slice_ready_to_publish(next, plan.unit_count()) {
        return TileBatchPaint::Partial(InflightMetatile {
            key,
            batch,
            bucket,
            plan,
            next_unit: next,
            scratch: Some(scratch),
        });
    }
    publish_metatile(ctx, textures, &mut scratch, batch, bucket);
    TileBatchPaint::Complete
}

impl DirectPaintPlan {
    /// Keep this plan's traversal across a scene edit the caller has proven
    /// leaves its relevant set and bleed bucket alone: it was current before
    /// the edit and no node entered or left a tile. The retained program then
    /// refreshes only the edited nodes.
    pub(super) fn keep_across_edit(
        &mut self,
        previous: u64,
        pool: &ShapesPool,
        grid: &TileGrid,
        ids: impl IntoIterator<Item = u32>,
    ) {
        if self.key.scene == previous && self.key.grid == grid.membership_revision() {
            self.key.scene = pool.scene_revision();
            self.paint.keep_across_edit(previous, self.key.scene, ids);
        }
    }

    pub(super) fn invalidate_bodies(&self, ids: impl IntoIterator<Item = u32>) {
        self.paint.invalidate_bodies(ids);
    }
}

#[cfg(test)]
impl DirectPaintPlan {
    pub(super) fn retained_bytes_for_test(&self) -> usize {
        self.paint.retained_bytes_for_test()
    }
}

#[cfg(all(test, target_os = "macos", feature = "metal"))]
mod raster_presentation_tests {
    use super::super::RenderState;
    use super::{paint_presentation_raster_tiles, RASTER_PRESENTATION_SCRATCHES};
    use crate::render::{InstantClock, Viewport};
    use crate::scene::paint_data::{BlendMode, Effect, EffectKind};

    #[test]
    fn the_raster_fallback_shares_scratch_and_the_moved_set_across_tiles() {
        let (ctx, surface) =
            crate::platform::metal::offscreen_pair(2048, 1024).expect("real Metal required");
        let mut state = RenderState::new(
            ctx,
            surface,
            Viewport {
                surface_w: 2048.,
                surface_h: 1024.,
                ..Default::default()
            },
        );
        crate::testing::configure_test_background(&mut state);
        assert_eq!(
            state.apply_deltas(&crate::testing::tiny_scene_delta_v2().0),
            0
        );
        let mut shape = state.pool.get(1).unwrap().clone();
        shape.effects = vec![Effect {
            program: None,
            kind: EffectKind::Blur,
            visible: true,
            blend_mode: BlendMode::Normal,
            rgba: 0,
            offset: (0., 0.),
            radius: 8.,
            spread: 0.,
        }];
        state.pool.upsert(shape);
        super::super::tiles::reindex_grid(&mut state);
        for _ in 0..16 {
            state.render(1000., &InstantClock::new());
        }
        state.set_modifier_group(&[1], 256., 0.);
        let walks = state.translated_subtrees.walks();
        for step in 0..3 {
            state.set_modifier_group(&[1], 256. + step as f32, 0.);
            let before = RASTER_PRESENTATION_SCRATCHES.with(|count| count.get());
            let bytes = paint_presentation_raster_tiles(&mut state, false, None, None)
                .expect("raster fallback paints");
            let tiles = bytes / (super::TILE_SIZE as usize * super::TILE_SIZE as usize * 4);
            let scratches = RASTER_PRESENTATION_SCRATCHES.with(|count| count.get()) - before;
            assert!(tiles >= 8, "the presentation spans many tiles: {tiles}");
            assert!(
                scratches <= 2,
                "one scratch per bleed bucket, not per tile: {scratches}"
            );
        }
        assert!(
            state.translated_subtrees.walks() - walks <= 1,
            "one subtree walk per membership"
        );
    }
}
