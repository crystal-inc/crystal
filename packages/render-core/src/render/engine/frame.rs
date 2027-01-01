use super::assets::{decode_referenced_assets, enforce_cpu_asset_budget, upgrade_deferred_assets};
use super::compose::{
    continue_metatile_with_effects, paint_tile_batch_with_effects, time_compose_passes,
    MetatilePaintKey, TileBatchPaint,
};
use super::evict::run_priority_eviction_if_over_target;
use super::live_drawers::{live_drawers, ProgramInput};
#[cfg(feature = "blood")]
use super::live_programs::live_variant_closure;
#[cfg(not(feature = "blood"))]
use super::paint_bounds::{ContextMemo, ProjectedNode};
use super::providers::{DecodedAssets, RenderedInstances, TextLayouts};
use super::resource_needs::layout_resource_text;
use super::snapshot_variants::snapshot_referenced_variants;
use super::staleness::{count_content_staleness, count_phantom_pixels};
use super::text_nodes::{layout_text_nodes, prelayout_staged_text};
use super::tile_space::{
    bake_space_viewport, bake_tiles_for_canonical_dirty, mark_bake_tile_dirty, retile_needed,
    screen_world_rect, tile_on_screen, viewport_center_tile, visible_interest_rects,
    zoom_interest_rect,
};
#[cfg(not(feature = "blood"))]
use super::tile_space::{blank_visible, retile_due_in_motion, tile_at_world, view_middle};
#[cfg(feature = "blood")]
use super::tile_space::{blank_visible_from_sources, BloodStampedTile};

#[cfg(feature = "blood")]
#[repr(C)]
struct BloodFrameFinish {
    quiet_clock: bool,
    retile_owed: bool,
    interacting: bool,
    automatic: bool,
    scale_rests: bool,
    raster_is_partial: bool,
    handoff: bool,
    pending: bool,
    deferred_effect: bool,
    deferred_bakes: bool,
    upgraded_assets: bool,
    image_details: bool,
    details_pending: bool,
    uploads_pending: bool,
    text_pending: bool,
    discovery_complete: bool,
    discovery_failed: bool,
    reveal_hold: bool,
    image_hold: bool,
    viewport_motion: bool,
    effects_complete: bool,
    metatile_complete: bool,
    visible_work_owed: bool,
}

#[cfg(feature = "blood")]
#[repr(C)]
struct RasterInput {
    work: bool,
    direct: bool,
    first: bool,
    ready: bool,
    decoding: bool,
    baking: bool,
    layout: bool,
    known: bool,
    uploading: bool,
    text: bool,
}

#[cfg(feature = "blood")]
#[repr(C)]
struct PresentationInput {
    presenting: bool,
    visible_ready: bool,
    pending: bool,
    same_scale: bool,
    effects_complete: bool,
    interacting: bool,
    decoding: bool,
    layout: bool,
}

#[cfg(feature = "blood")]
unsafe extern "C" {
    fn crystal_animation_sample_time(
        start: f64,
        lead: f64,
        predicted: bool,
        floor: f64,
        held: &mut bool,
    ) -> f64;
    fn crystal_program_sample_time(frame: &mut u64, now: f64, epoch: f64) -> f32;
    fn crystal_raster_admission(input: &RasterInput, defer: &mut bool, resumable: &mut bool);
    fn crystal_present_raster(input: &PresentationInput, snapshot: &mut bool) -> u8;
    fn crystal_tiles_remaining_budget(budget_ms: f64, start_ms: f64, now_ms: f64) -> f64;
    fn crystal_tiles_frame_finish(
        facts: &BloodFrameFinish,
        partial: &mut bool,
        program_frame_open: &mut bool,
    );

}
#[cfg(not(feature = "blood"))]
use super::tiles::projected_paint_bounds;
use super::tiles::{drop_tile, restore_edges, start_retile};
use super::RenderState;
#[cfg(not(feature = "blood"))]
use super::{FAST_MODE_IDLE_FRAMES, SETTLE_FRAMES};
#[cfg(not(feature = "blood"))]
use super::{MAX_SAVE_LAYERS_PER_FRAME, MAX_TILE_BAKES_PER_FRAME};
use crate::render::paint::reset_save_layer_count;
use crate::render::programs::LivePrograms;
#[cfg(not(feature = "blood"))]
use crate::render::run_frame_admitted;
use crate::render::{next_lod_flags, Clock, FrameType, Viewport};
use crate::tiles::grid::{Tile, TileRange};
use crate::tiles::pending::{PendingTiles, TileBatch, TileWindow};

/// S1 UNIFIED PER-FRAME DEADLINE. Fraction of the frame budget the decode/upload
/// pre-pass may consume before it yields, so a heavy upload batch can't eat the
/// whole frame and starve the tile paint (the measured 90ms decode pass that
/// blocked the thread). The remainder of the budget is left for paint; uploads
/// that don't fit are retried next frame (decode re-derives its footprints every
/// call, so it is naturally resumable). The deadline is checked BETWEEN uploads,
/// so a single in-flight (atomic, non-divisible) GPU upload can overshoot by at
/// most one upload: far below the old whole-batch 90ms.
const DECODE_BUDGET_FRACTION: f64 = 0.5;

fn flush_tile_batch(ctx: &mut skia_safe::gpu::DirectContext, batch: TileBatch, continuation: bool) {
    #[cfg(debug_assertions)]
    let _diagnostic_scope = crate::diagnostics::functions::Scope::enter(
        crate::diagnostics::functions::Function::TileFlush,
    );
    #[cfg(all(debug_assertions, target_os = "macos"))]
    let _ = crate::diagnostics::tile_flush::measure(batch.len(), continuation, || ctx.flush(None));
    #[cfg(not(all(debug_assertions, target_os = "macos")))]
    {
        let _ = (batch, continuation);
        let _ = ctx.flush(None);
    }
}

#[allow(clippy::too_many_arguments)]
fn stamp_completed_batch(
    batch: TileBatch,
    bake_factor: f32,
    fast_mode: bool,
    content_epoch: u64,
    bake_factors: &mut std::collections::HashMap<Tile, f32>,
    fast_baked_tiles: &mut std::collections::HashSet<Tile>,
    tile_content_versions: &mut std::collections::HashMap<Tile, u64>,
    content_hash_cache: &mut super::staleness::ContentHashCache,
    grid: &crate::tiles::grid::TileGrid,
    pool: &crate::scene::shapes_pool::ShapesPool,
    modifiers: &crate::scene::modifiers::Modifiers,
) {
    crate::metrics::with_metrics(|m| {
        m.tiles_painted = m
            .tiles_painted
            .saturating_add(batch.len().min(u32::MAX as usize) as u32)
    });
    for tile in batch.tiles() {
        bake_factors.insert(tile, bake_factor);
        if fast_mode {
            fast_baked_tiles.insert(tile);
        } else {
            fast_baked_tiles.remove(&tile);
        }
        tile_content_versions.insert(
            tile,
            content_hash_cache.record(tile, content_epoch, grid, pool, modifiers, bake_factor),
        );
    }
}

/// S1 UNIFIED PER-FRAME DEADLINE. The remaining wall-clock budget for the rest of
/// this frame: the total `budget_ms` minus the time already elapsed since the
/// frame started, floored at 0. Every budgeted pass reads THIS instead of the full
/// `budget_ms`, so the passes share ONE deadline and stop STACKING (the measured
/// reindex 233ms + decode 90ms + paint 16ms = ~one-frame 100–230ms block). Pure +
/// `clock`-agnostic so it is unit-tested directly.
///
/// `pub(super)` so the OFFSCREEN EXPORT shares this one budget helper rather than
/// growing a second: `export_step` divides its own budget with exactly the same
/// "total minus elapsed, floored at 0" rule the frame passes use, so the two
/// loops can never drift on what "remaining" means.
#[cfg(feature = "blood")]
pub(super) fn remaining_budget_ms(budget_ms: f64, frame_start_ms: f64, now_ms: f64) -> f64 {
    crate::blood::checked(|| unsafe {
        crystal_tiles_remaining_budget(budget_ms, frame_start_ms, now_ms)
    })
}

#[cfg(not(feature = "blood"))]
pub(super) fn remaining_budget_ms(budget_ms: f64, frame_start_ms: f64, now_ms: f64) -> f64 {
    (budget_ms - (now_ms - frame_start_ms)).max(0.0)
}

/// Relative epsilon for "the zoom scale didn't change this frame". Compared as
/// `(new / last).ln().abs()` so the threshold is scale-invariant (a 0.5% step
/// counts as stable at scale 0.1 and at scale 4 alike). A continuous zoom sweep
/// moves the scale far more than this each frame, so `zoom_motion` never rests.
#[cfg(not(feature = "blood"))]
const SCALE_STABLE_EPS: f32 = 0.005;

/// Max blit UPSCALE before a re-tile is forced MID-SWEEP (not waiting for the zoom
/// to stop). The stale-scale blit upscales tiles baked at `bake_scale` to the live
/// scale; a continuous zoom-in with re-tile gated only on settle stretches them
/// UNBOUNDEDLY (measured up to 115×: the content is a blurry mush and a baked layer
/// blur smears into a giant blob/circle). Capping the stretch here keeps
/// re-tiling so the stretch stays small. Once the live scale runs past 2×
/// the baked scale, re-tile to the current scale even during the gesture. The
/// in-motion re-bake keeps effects; fast-mode only reduces edge AA. The bound
/// prevents a stale blur from stretching into a larger blob during zoom.
#[cfg(not(feature = "blood"))]
const MAX_BLIT_STRETCH: f32 = 2.0;
/// The same for a zoom-out: about where the tiles painted around the view end.
#[cfg(not(feature = "blood"))]
const MAX_BLIT_SHRINK: f32 = 1.5;
/// How far ahead of a zoom-out its new tiles are painted, in the time a view of
/// them takes on a large design.
const ZOOM_OUT_LEAD_MS: f64 = 150.0;
/// How far ahead a zoom paints what comes into view from beyond the edges.
const ZOOM_INTEREST_MS: f64 = 100.0;
/// The end of the editor's zoom range, `MIN_ZOOM` in `engine/geometry/zoom.ts`.
#[cfg(not(feature = "blood"))]
const MIN_ZOOM: f32 = 0.0149;

/// Map a `FrameType` to the wire byte the metrics carry (`0` Full / `1`
/// Partial): the SAME 0/1 encoding the wasm `render` export already marshals
/// across the FFI boundary.
fn frame_type_byte(frame_type: FrameType) -> u8 {
    match frame_type {
        FrameType::Full => 0,
        FrameType::Partial => 1,
    }
}

/// INTERACTION FAST-MODE viewport SUSTAIN window (B1 flicker fix / hysteresis).
/// How many CONSECUTIVE significant-viewport-motion frames must occur before
/// viewport fast-mode engages. Requiring >1 means a single jittery frame of
/// motion never changes edge AA on a brief interaction; a continuous
/// pan/zoom sweep crosses it within ~2 frames (~33 ms). Presence gestures bypass this (a
/// transform is unambiguous intent; see `fast_presence_this_frame`).
#[cfg(not(feature = "blood"))]
const FAST_MODE_VIEWPORT_SUSTAIN_FRAMES: u32 = 2;

/// Update every held LOD flag, but invalidate scene tiles only when their
/// content inputs changed. Labels are composed in screen space; the text flag
/// is a compatibility mirror and does not affect glyph painting.
fn update_lod_flags(state: &mut RenderState) {
    let next = next_lod_flags(state.lod_flags, state.viewport.scale);
    let previous_content = state.lod_flags.tile_content();
    state.lod_flags = next;
    if next.tile_content() == previous_content {
        return;
    }

    // Keep visible pixels until their detail is refreshed in place. Offscreen
    // tiles with obsolete shadow/path detail can be dropped immediately.
    let vp = state.content_viewport();
    let cached: Vec<(Tile, f32)> = state.bake_factors.iter().map(|(&t, &bf)| (t, bf)).collect();
    for (tile, bf) in cached {
        if tile_on_screen(tile, bf, &vp) {
            // `tile` is BAKE-space (keyed off `bake_factors`): convert to canonical
            // space before dirtying (see `mark_bake_tile_dirty`).
            mark_bake_tile_dirty(&mut state.rebake_tiles, tile, bf); // re-bake in place; keep the texture
        } else {
            drop_tile(state, tile);
        }
    }
    // Effects bake INTO tiles (audit BLOK 4 / P4), so the tile re-bake above is
    // the whole flip response. There is no separate effect-snapshot cache to
    // drop. VARIANT snapshots don't depend on the text / shadow / fill LOD flags,
    // so they are deliberately untouched (dropping them here was pure
    // over-eviction: an extra re-bake storm on the next far-zoom frame).
}

/// The smallest a live program node may be drawn (its short side, in device
/// pixels) and still be repainted every frame. Below it the node keeps the
/// pixels its last repaint left and asks for no frames.
const PROGRAM_LIVE_MIN_DEVICE_PX: f32 = 48.0;

/// How many logical frames a program state may go unstepped before it is
/// released regardless of memory pressure (about five seconds at 60 fps).
const PROGRAM_STATE_IDLE_FRAMES: u64 = 300;

/// How many program drawers a logical frame found on screen.
#[derive(Clone, Copy, Debug, Default)]
struct LiveProgramsShown {
    /// Drawers of a program that changes every frame (clock or state pass).
    animating: u32,
    /// Drawers of a program that reads the pointer.
    pointer: u32,
}

/// Repaint, for this logical frame, every live program on screen that changes
/// in it: every animating one (it reads the clock or steps a state pass), and
/// every pointer-reading one when `pointer_moved`. Counts both kinds shown.
fn repaint_live_programs(
    state: &mut RenderState,
    visible: &crate::tiles::grid::TileRange,
    bake_vp: &Viewport,
    pointer_moved: bool,
) -> LiveProgramsShown {
    state.program_live_hosts.clear();
    state.program_live_content.clear();
    let animating = repaint_drawers(state, visible, bake_vp, ProgramInput::Clock, true);
    let pointer = repaint_drawers(
        state,
        visible,
        bake_vp,
        ProgramInput::Pointer,
        pointer_moved,
    );
    LiveProgramsShown { animating, pointer }
}

impl RenderState {
    /// Readiness of the pixels used for presentation at the current camera.
    /// Prefetch may still be outstanding. A private batch can straddle the
    /// edge after a pan; its members only become drawable when published.
    fn visible_raster_ready(
        &self,
        pending: &PendingTiles,
        visible: TileRange,
        factor: f32,
    ) -> bool {
        !pending.has_visible_work()
            && !self
                .inflight_metatile
                .as_ref()
                .is_some_and(|job| job.batch().tiles().any(|tile| visible.contains(tile)))
            && visible.tiles().all(|tile| {
                self.textures.contains(tile)
                    && self.bake_factors.get(&tile) == Some(&factor)
                    && !self.rebake_tiles.contains_key(&tile)
            })
    }

    /// Whether resource discovery, text layout and deferred snapshots are
    /// settled for the content of `visible`. Pending images can paint their
    /// placeholders and will invalidate their users when their textures arrive.
    fn reveal_resources_ready(&self, visible: TileRange, factor: f32) -> bool {
        let screen = crate::tiles::grid::TileGrid::index_range(
            &super::resource_needs::range_world(visible, factor),
        );
        let paints_here = |id: u32| {
            self.grid
                .tiles_of(id)
                .is_some_and(|tiles| !tiles.intersection(&screen).is_empty())
        };
        if self.deferred_text_ids.iter().any(|&id| paints_here(id)) {
            return false;
        }
        let deferred_variants: std::collections::HashSet<u32> = self
            .deferred_bake_ids
            .iter()
            .copied()
            .filter(|id| !self.deferred_text_ids.contains(id))
            .collect();
        self.resource_needs.ready_to_reveal(
            paints_here,
            &deferred_variants,
            &self.text_override_layout,
        )
    }

    /// Count the live programs on screen without repainting anything, and
    /// settle `program_pointer_maybe_live`.
    fn recount_live_programs(&mut self) {
        let bake_vp = self.bake_viewport();
        let (visible, _) = visible_interest_rects(&bake_vp);
        self.program_live_visible =
            repaint_drawers(self, &visible, &bake_vp, ProgramInput::Clock, false);
        self.program_pointer_live_visible =
            repaint_drawers(self, &visible, &bake_vp, ProgramInput::Pointer, false);
        self.program_pointer_unsettled = false;
        let (animating, pointer) = (self.program_live_visible, self.program_pointer_live_visible);
        crate::metrics::with_metrics(|m| {
            m.program_live_visible = animating;
            m.program_pointer_live_visible = pointer;
        });
    }
}

/// Count the drawers on screen of programs `is_live` accepts and, when
/// `repaint`, repaint them for this logical frame.
///
/// A live program changes without an edit: it reads the clock or the pointer,
/// or steps a state pass. It is drawn by the node that paints it and by every
/// component instance whose rendered subtree contains it: through an override
/// record (the instance itself uses the program) or because a variant it
/// renders, directly or through nested instances, contains a node that does.
/// Each such drawer that is shown, at least [`PROGRAM_LIVE_MIN_DEVICE_PX`] on
/// its short side and on a VISIBLE tile:
/// - has those visible tiles marked for an in-place re-bake (off-screen tiles
///   cost nothing; the grid and its ownership are untouched);
/// - if it is an instance, has its variant's cached snapshot dropped, so the
///   snapshot pre-pass that follows bakes it again at the new `time`.
///
/// A gesture in flight needs nothing more: the direct paint plan never records
/// a program fill's body (`paint::retained`), and the scene presentation
/// bridging a release lives within one logical frame, so one `time`.
///
/// Runs before the snapshot pre-pass of the frame that opens the logical frame.
fn repaint_drawers(
    state: &mut RenderState,
    visible: &crate::tiles::grid::TileRange,
    bake_vp: &Viewport,
    source: ProgramInput,
    repaint: bool,
) -> u32 {
    // Paused, nothing on screen changes on its own.
    if state.programs_paused {
        return 0;
    }
    let plan = live_drawers(state, source);
    if plan.ids.is_empty() {
        return 0;
    }
    if repaint {
        state
            .program_live_content
            .extend(plan.content.iter().copied());
    }
    let nearby = super::resource_needs::indexed_candidates(state, *visible, bake_vp.factor());
    let drawers: Vec<u32> = match nearby {
        Some(ids) => plan.ids.intersection(ids).copied().collect(),
        None => plan.ids.iter().copied().collect(),
    };
    let bake_factor = bake_vp.factor();
    #[cfg(feature = "blood")]
    let (shown, tiles, variants) = super::live_programs::project(
        state,
        &plan,
        drawers,
        visible,
        bake_vp,
        repaint,
        PROGRAM_LIVE_MIN_DEVICE_PX,
    );
    #[cfg(not(feature = "blood"))]
    let (shown, tiles, variants) = {
        // The geometry the tiles were baked from: a composited translation is
        // applied on top of canonical tiles, as in `project_subtrees_tiles`.
        let committed = crate::scene::modifiers::Modifiers::default();
        let modifiers = if state.compositor_translation.is_some() {
            &committed
        } else {
            &state.modifiers
        };
        let device_factor = state.viewport.factor();
        let mut memo = ContextMemo::new(&state.pool, modifiers);
        let mut tiles = Vec::new();
        let mut shown = 0usize;
        let mut variants = std::collections::HashSet::new();
        for id in drawers {
            if !shown_with_ancestors(&state.pool, id) {
                continue;
            }
            let Some(shape) = state.pool.get(id) else {
                continue;
            };
            let Some(context) = memo.context(id) else {
                continue;
            };
            let local = modifiers.effective_local(shape);
            let (xx, xy) = context.world.map_vector(1.0, 0.0);
            let (yx, yy) = context.world.map_vector(0.0, 1.0);
            let world_scale = (xx * yy - xy * yx).abs().sqrt();
            let short_side_px = local.w.min(local.h) * world_scale * device_factor;
            if short_side_px.is_nan() || short_side_px < PROGRAM_LIVE_MIN_DEVICE_PX {
                continue;
            }
            let node = ProjectedNode {
                id,
                local,
                world: context.world,
                ancestor_filter_support: context.parent_bounds_support,
            };
            let bounds = projected_paint_bounds(state, &node, modifiers);
            let range = crate::tiles::grid::world_to_tiles(&bounds, bake_vp.scale, bake_vp.dpr)
                .intersection(visible);
            if range.is_empty() {
                continue;
            }
            if let Some(variant) = shape.instance_variant {
                variants.insert(variant);
            }
            shown += 1;
            // Only a live effect node actually repainted this frame is baked
            // again for it; one off screen or too small keeps its last bake.
            if repaint && plan.content.contains(&id) {
                state.program_live_hosts.insert(id);
            }
            if repaint {
                tiles.extend(range.tiles());
            }
        }
        (shown, tiles, variants)
    };
    // A visible drawer renders its variant AND every variant nested in it: an
    // inline-drawn variant reaches a nested instance's own cached snapshot, so
    // that one must follow `time` too, even when no instance of it is itself a
    // visible drawer.
    if repaint {
        for variant in live_variant_closure(&state.pool, variants, &plan.roots) {
            state.snapshot_pool.invalidate_variant(variant);
        }
        if !tiles.is_empty() {
            state.retained_prev.scene_changed();
        }
        for tile in tiles {
            mark_bake_tile_dirty(&mut state.rebake_tiles, tile, bake_factor);
        }
    }
    shown.min(u32::MAX as usize) as u32
}

/// `seeds` (always kept: an instance may draw a live program through its own
/// override record whatever its variant holds) and every live variant
/// (`live_roots`) a seed renders through nested instances, at any depth.
///
/// Walked over the variant graph rather than the seeds' subtrees: each live
/// root's instances name the variants that contain them, so the walk visits
/// live roots and their instances only, however many other nodes a variant
/// holds, and the visited set bounds it.
#[cfg(not(feature = "blood"))]
fn live_variant_closure(
    pool: &crate::scene::shapes_pool::ShapesPool,
    seeds: std::collections::HashSet<u32>,
    live_roots: &std::collections::HashSet<u32>,
) -> std::collections::HashSet<u32> {
    // containing variant → the live roots it renders an instance of.
    let mut contained: std::collections::HashMap<u32, Vec<u32>> = std::collections::HashMap::new();
    for &root in live_roots {
        for instance in pool.instances_of(root) {
            for owner in pool.owning_variants_of(instance) {
                if owner != root {
                    contained.entry(owner).or_default().push(root);
                }
            }
        }
    }
    let mut out = seeds;
    let mut stack: Vec<u32> = out.iter().copied().collect();
    while let Some(variant) = stack.pop() {
        if let Some(roots) = contained.get(&variant) {
            for &root in roots {
                if out.insert(root) {
                    stack.push(root);
                }
            }
        }
    }
    out
}

/// Whether `id` and every ancestor are visible.
pub(super) fn shown_with_ancestors(pool: &crate::scene::shapes_pool::ShapesPool, id: u32) -> bool {
    let mut chain = crate::scene::shapes_pool::parent_chain(pool, id);
    chain.all(|shape| shape.visible) && !chain.cyclic
}

/// Cancelling private metatile pixels must return its consumed tile work to
/// the queue it came from, even when old current-factor textures still exist.
pub(super) fn cancel_inflight_metatile(state: &mut RenderState) {
    if let Some(job) = state.inflight_metatile.take() {
        debug_assert_eq!(state.pending_factor, job.bake_factor());
        let pending = state.pending.get_or_insert_default();
        pending.give_back(job.batch());
    }
}

impl RenderState {
    /// Sample the next frame's animations `lead_ms` after its render start:
    /// the host's prediction of when that frame reaches the screen. Applies
    /// to one frame; a frame without a lead samples at its render start.
    pub fn set_animation_present_lead_ms(&mut self, lead_ms: f64) {
        if lead_ms.is_finite() {
            self.animation_present_lead_ms = Some(lead_ms.max(0.));
        }
    }

    /// How far past its render start the last frame sampled its animations.
    pub fn animation_lead_ms(&self) -> f64 {
        self.animation_frame_ms - self.animation_frame_start_ms
    }

    /// The one time a frame's animations are sampled at: poses, placement
    /// transitions, tint fades, frame growth, and the acceptance time of the
    /// instances it receives, so an instance's first pose is the elapsed time
    /// it was sent with. With a lead, never earlier than the previous led
    /// frame: losing the prediction holds the motion instead of reversing it.
    fn sample_animation_time(&mut self, frame_start_ms: f64) -> f64 {
        #[cfg(feature = "blood")]
        let time = {
            let lead = self.animation_present_lead_ms.take();
            let floor = self.animation_time_floor_ms;
            let mut held = floor.is_some();
            let sample = crate::blood::checked(|| unsafe {
                crystal_animation_sample_time(
                    frame_start_ms,
                    lead.unwrap_or_default(),
                    lead.is_some(),
                    floor.unwrap_or(f64::MIN),
                    &mut held,
                )
            });
            self.animation_time_floor_ms = held.then_some(sample);
            sample
        };
        #[cfg(not(feature = "blood"))]
        let time = match self.animation_present_lead_ms.take() {
            Some(lead) => {
                let time =
                    (frame_start_ms + lead).max(self.animation_time_floor_ms.unwrap_or(f64::MIN));
                self.animation_time_floor_ms = Some(time);
                time
            }
            None => match self.animation_time_floor_ms {
                Some(floor) if frame_start_ms < floor => floor,
                _ => {
                    self.animation_time_floor_ms = None;
                    frame_start_ms
                }
            },
        };
        self.animation_frame_ms = time;
        self.animation_frame_start_ms = frame_start_ms;
        time
    }

    /// Live viewport for committed content pixels. A compositor translation is
    /// equivalent to extra world pan for tile visibility/culling, while the real
    /// viewport remains unchanged for the canvas background and screen-space chrome.
    pub(super) fn content_viewport(&self) -> Viewport {
        let mut viewport = self.viewport;
        if let Some((tx, ty)) = self.compositor_translation {
            viewport.tx += tx;
            viewport.ty += ty;
        }
        viewport
    }

    /// The TILE-SPACE viewport: the live viewport with its `scale` REPLACED by the
    /// stable `bake_scale` (the scale the grid is indexed at + tiles are baked at).
    /// Every tile-space query (the visible/interest schedule, the eviction center,
    /// the subtree indexer, and the per-tile paint transform) runs against THIS
    /// viewport so they all agree on tile coordinates regardless of the live
    /// continuous zoom. Pan / dpr are the LIVE values (pan only changes WHICH baked
    /// tiles are visible; it never re-assigns a tile). The SURFACE span is rescaled
    /// to bake-device px (`bake_space_viewport`) so a screen→tile range covers the
    /// whole screen even when the bake scale is clamped above the live scale. Only
    /// the COMPOSE blit uses the live `self.viewport` (it stretches baked tiles to
    /// the continuous scale). Keeping these two apart is the high-zoom culling fix.
    pub(super) fn bake_viewport(&self) -> Viewport {
        // Scheduling looks through the inverse screen projection and requests the
        // committed source tiles that will land in view:
        // screen = (committed_world + gesture + pan) * factor.
        bake_space_viewport(&self.content_viewport(), self.bake_scale)
    }

    /// A group of tiles is part painted, in a surface no frame composes yet.
    #[cfg(all(feature = "native-driver", not(target_os = "emscripten")))]
    pub(crate) fn has_unpublished_metatile(&self) -> bool {
        self.inflight_metatile.is_some()
    }

    /// Run one timesliced frame: schedule dirty/visible-uncached tiles, paint as
    /// many as the budget allows into per-tile GPU surfaces, then blit every
    /// visible tile onto the screen. Returns [`FrameType::Partial`] when raster
    /// work, resources or camera settling require another render.
    ///
    /// The `clock` is injected: the wasm shim passes its `emscripten_get_now()`
    /// monotonic clock (which advances DURING this synchronous call, making the
    /// timeslice budget check live); a native driver passes an `Instant`-based one.
    pub fn render(&mut self, budget_ms: f64, clock: &impl Clock) -> FrameType {
        // Raster slices of one program frame share their inputs. The host
        // can also request another pass just to track camera motion.
        let opens_program_frame = !self.program_frame_open;
        if opens_program_frame {
            #[cfg(not(feature = "blood"))]
            {
                self.program_frame_id = self.program_frame_id.wrapping_add(1);
            }
            // Sampled once per logical frame: every tile of it, across its
            // raster slices, draws the same instant.
            // The injected clock, not the wall clock, so a host (or a test)
            // decides what time it is. A clock that runs back reads as 0.
            let now_ms = clock.now_ms();
            let epoch_ms = *self.program_clock_epoch_ms.get_or_insert(now_ms);
            #[cfg(not(feature = "blood"))]
            {
                self.program_time_s = ((now_ms - epoch_ms).max(0.0) / 1000.0) as f32;
            }
            #[cfg(feature = "blood")]
            {
                self.program_time_s = crate::blood::checked(|| unsafe {
                    crystal_program_sample_time(&mut self.program_frame_id, now_ms, epoch_ms)
                });
            }
        }
        // The pointer too: sampled once per logical frame, the previous
        // frame's becoming `prevPointer`.
        let pointer_moved = opens_program_frame && {
            let next = self.program_pointer_frame.next(self.program_pointer_input);
            let moved = next != self.program_pointer_frame;
            self.program_pointer_frame = next;
            moved
        };
        let frame = self.render_pass(budget_ms, clock, opens_program_frame, pointer_moved);
        if !self.program_frame_open && self.program_pointer_unsettled {
            // An edit during the frame may have changed which programs are visible.
            // Recount after painting so the host can schedule the next animation.
            self.recount_live_programs();
        }
        frame
    }

    fn render_pass(
        &mut self,
        budget_ms: f64,
        clock: &impl Clock,
        opens_program_frame: bool,
        pointer_moved: bool,
    ) -> FrameType {
        assert!(
            self.has_background(),
            "set_background must be called before RenderState::render"
        );
        let state = self;
        if let Some(executor) = &mut state.effect_executor {
            executor.begin_frame();
        }

        // PER-PASS FRAME TIMING (dev-tools profiler foundation). Bracket the whole
        // `render()` with a REAL monotonic instant (`metrics::now()` →
        // `std::time::Instant`, NOT the injected deterministic timeslice `clock`,
        // which would report fake µs). Each major pass below is timed the same way
        // at its boundary; `total_frame_us` is stamped just before every return.
        let frame_start = crate::metrics::now();

        // Phase 8b.2: advance the monotonic frame counter; the LRU timestamp the
        // pre-passes stamp onto every referenced asset/snapshot and the cross-pool
        // eviction reads to find the coldest off-screen entries.
        state.frame_counter = state.frame_counter.wrapping_add(1);

        // S1 UNIFIED PER-FRAME DEADLINE. Frame start on the injected timeslice
        // `clock` (NOT the metrics instant) so every budgeted pass below shares ONE
        // deadline: each reads `remaining_budget_ms(budget_ms, frame_start_ms, now)`
        // instead of the full `budget_ms`, so reindex + decode + bake + paint stop
        // STACKING into a single 100–230ms main-thread block. They run in dependency
        // order (paint reads decoded/laid-out/baked state): the shared deadline is
        // what's new, the order is fixed by data deps.
        let frame_start_ms = clock.now_ms();
        let animation_ms = state.sample_animation_time(frame_start_ms);
        let growth_changed = state.growth_inputs_pending;
        if growth_changed {
            state
                .animation_player
                .growth
                .replace(&state.chrome.frame_growth, animation_ms);
            state.growth_inputs_pending = false;
        }
        if !state.chrome.frame_growth.tracks.is_empty() || growth_changed {
            let area = crate::tiles::grid::TileGrid::index_range(&screen_world_rect(
                &state.content_viewport(),
            ));
            let (pose_changed, finished) = state.animation_player.growth.sample(
                &state.chrome.scene_reveals,
                animation_ms,
                |row| {
                    let onscreen = |id| {
                        state
                            .grid
                            .tiles_of(id)
                            .is_some_and(|tiles| !tiles.intersection(&area).is_empty())
                    };
                    onscreen(row.id)
                        || crate::render::paint::SceneRevealPlan::new(
                            &state.pool,
                            std::slice::from_ref(row),
                        )
                        .affects(onscreen)
                },
            );
            if pose_changed && state.pool.effect_node_count() > 0 {
                state
                    .program_effect_occurrences
                    .get_mut()
                    .discard_revealed();
            }
            if finished
                && state
                    .animation_player
                    .growth
                    .reveals(&state.chrome.scene_reveals)
                    .is_empty()
            {
                state.scene_reveal_region.clear();
                state.scene_presentation.finish();
            }
        }
        if state.animation_instances_pending {
            state
                .animation_player
                .replace(&state.chrome.animations, animation_ms);
            state.animation_instances_pending = false;
        }

        // All modifier setters share one reverse-use closure before providers and
        // tile scheduling can consume cached variant pixels.
        state
            .variant_bounds
            .get_mut()
            .prepare_overlays(&state.pool, &state.modifiers);
        state.prepare_pending_modifiers_for_frame();
        // Every placement read below (asset admission, compose) sees this frame's
        // node boxes, modifiers included.
        state
            .animation_player
            .sync_follow(&state.pool, &state.modifiers);

        // Layout work that could not finish keeps the host awake.
        state.deferred_bake_ids.clear();

        // INTERACTION FAST-MODE (B1 + the flicker fix).
        // Read + clear the per-frame motion latches the setters raised. TWO
        // channels, gated differently so blur/shadow stay put through small/brief
        // interactions and only drop on a real sustained sweep (the 64 `saveLayers`
        // flips the profiler caught):
        //   * PRESENCE (`set_modifier*`): an active transform gesture, unambiguous
        //     intent → engages IMMEDIATELY, no magnitude / sustain gate.
        //   * VIEWPORT (pan/zoom in `set_viewport`): only latched when the motion
        //     was already SIGNIFICANT (`set_viewport`'s magnitude gate), and only
        //     ENGAGES once it has been SUSTAINED for
        //     `FAST_MODE_VIEWPORT_SUSTAIN_FRAMES` consecutive frames (hysteresis), so
        //     a single jittery frame never flips effects, while a continuous sweep
        //     crosses it in ~2 frames (preserving ARCH-2's heavy-zoom jank fix).
        // Each channel owns its settle counter. Without CLEAN, the minimum of
        // these counters equals the former combined counter on every frame.
        // CLEAN ends only presence; viewport and explicit overrides retain their
        // existing lifetimes. `interacting` is true while either channel is under
        // its settle window OR an explicit shell override forces it on. Interaction mode
        // changes edge anti-aliasing only; shadows and blur remain full-fidelity
        // so moving content never changes its authored appearance. False at rest
        // keeps goldens byte-identical (a golden frame moves nothing + sets no
        // override).
        let viewport_motion = state.fast_viewport_motion_this_frame;
        let settle_clock = state.settle_clock;
        #[cfg(feature = "blood")]
        let camera =
            super::camera_frame::advance(state, clock.now_ms(), ZOOM_OUT_LEAD_MS, ZOOM_INTEREST_MS);
        #[cfg(feature = "blood")]
        let interacting = camera.interacting;
        #[cfg(not(feature = "blood"))]
        let (interacting, now_ms) = {
            let presence_motion =
                state.fast_presence_this_frame && !state.fast_presence_ended_this_frame;
            state.fast_presence_this_frame = false;
            state.fast_presence_ended_this_frame = false;
            state.fast_viewport_motion_this_frame = false;
            let viewport_engaged = {
                // Sustain / hysteresis on the VIEWPORT channel only.
                if viewport_motion {
                    state.fast_viewport_motion_frames =
                        state.fast_viewport_motion_frames.saturating_add(1);
                } else {
                    state.fast_viewport_motion_frames = 0;
                }
                state.fast_viewport_motion_frames >= FAST_MODE_VIEWPORT_SUSTAIN_FRAMES
            };
            let now_ms = clock.now_ms();
            state.presence_motion.observe(presence_motion, now_ms);
            state.viewport_motion.observe(viewport_engaged, now_ms);
            let interacting = state.fast_mode_override.unwrap_or(
                state
                    .presence_motion
                    .active(settle_clock, FAST_MODE_IDLE_FRAMES, now_ms)
                    || state
                        .viewport_motion
                        .active(settle_clock, FAST_MODE_IDLE_FRAMES, now_ms),
            );
            (interacting, now_ms)
        };
        // TEST-ONLY mirror of the fast-mode decision (see the field doc).
        state.last_interacting_for_test = interacting;

        // Step 1b telemetry: zero the per-frame save_layer tally BEFORE any tile
        // paints, so `saved_layer_count()` reflects exactly this frame's
        // group-composition + blur layers (the HUD reads it after `render`).
        reset_save_layer_count();
        // Phase 8a.1: zero the per-frame measurement counters at the SAME point,
        // before any tile paints, so a `frame_metrics()` snapshot reflects
        // exactly this frame's work. `delta_apply_us` is reset here too (its
        // accumulation is attributed to the frame that consumes the delta).
        crate::metrics::reset_frame_metrics();
        let compiles = state.programs.compile_count();
        let new_compiles = compiles.saturating_sub(state.program_compiles_reported);
        state.program_compiles_reported = compiles;
        crate::metrics::with_metrics(|m| {
            m.program_compiles = new_compiles.min(u32::MAX as u64) as u32
        });

        // PER-FRAME LOD UPDATE (8c.1). Recompute the held LOD flags from the live
        // scale WITH hysteresis; if a content-affecting flag flipped, drop the
        // cached tile textures so the visible region re-bakes against the new
        // detail level THIS frame (the schedule below unions uncached visible
        // tiles into the dirty set). Container labels ride the same held flag but
        // are consumed screen-space in the overlay every frame (no re-bake).
        update_lod_flags(state);

        // RENDER-DRIVEN SETTLE DETECTOR. `stable_frames` advances only in
        // `set_viewport` (viewport EVENTS), which STOP the instant a zoom gesture
        // ends, so after a zoom it freezes at 0 and the reindex below never fires
        // (a pan, which keeps pushing `set_viewport`, was the only thing that
        // unfroze it: the "re-tile happens on pan, not zoom" bug). Advance a
        // RENDER-frame counter instead, so a settled-but-stale view re-tiles with no
        // further viewport events. A tick-clock host is kept awake to RUN these
        // frames by the `retile_owed` Partial below; a quiet-time host wakes at
        // `settle_due_ms` instead.
        // Only two samples of the same scene can show motion. Treat the
        // first one as the baseline even on a renderer reused for a new page.
        #[cfg(not(feature = "blood"))]
        {
            let previous = state.last_render_scale.get_or_insert(state.viewport.scale);
            let scale_stable_vs_render = if *previous > 0.0 && state.viewport.scale > 0.0 {
                (state.viewport.scale / *previous).ln().abs() < SCALE_STABLE_EPS
            } else {
                (state.viewport.scale - *previous).abs() < SCALE_STABLE_EPS
            };
            if !scale_stable_vs_render {
                *previous = state.viewport.scale;
            }
            state.zoom_motion.observe(!scale_stable_vs_render, now_ms);
            // The first step after a rest has no pace yet. It may well be the only one,
            // and then what is painted for a scale beyond it is thrown away.
            if state.zoom_settled {
                state.zoom_speed = Default::default();
                state.retained_prev.zoom_rests();
            }
            state.zoom_speed.observe(state.viewport.scale, now_ms);
            state
                .travel_speed
                .observe(view_middle(&state.viewport), now_ms);
            state.zoom_settled = !state
                .zoom_motion
                .active(settle_clock, SETTLE_FRAMES, now_ms);
            let scale_changed = state
                .drawn_scale
                .replace(state.viewport.scale)
                .is_some_and(|previous| previous != state.viewport.scale);
            state.scale_motion.observe(scale_changed, now_ms);
            state.scale_rests = !state
                .scale_motion
                .active(settle_clock, SETTLE_FRAMES, now_ms);
        }
        // EAGER ZOOM RE-TILING. The MOMENT the zoom settles
        // AND the baked tiles are at another scale than the live one
        // (`retile_needed`, however small the zoom), the grid is re-tiled at the EXACT
        // current scale. Old (stale-factor) textures keep filling the screen via the
        // stretch-blit until the fresh tiles bake in and the ghost-prune drops the
        // superseded ones.
        //
        // The settle is a `bake_scale` bump (`start_retile`), NOT a grid
        // rebuild: the scale-invariant index is already correct at the new scale,
        // so only the visible tiles and nearby tiles re-bake (O(visible)). Combined with the eager
        // trigger this is the "immediate + progressive" sharpening, not a
        // debounced snap.
        // STRETCH BOUND. Force a re-tile mid-sweep once the live scale runs past
        // MAX_BLIT_STRETCH× the baked scale, or below it by MAX_BLIT_SHRINK:
        //   • UPSCALE (zoom-in) past 2× → blur/blob territory (the original bound).
        //   • DOWNSCALE (zoom-out) past 1.5× → each baked tile covers far less than the
        //     viewport, so the visible BAKE-tile range EXPLODES (measured
        //     `tiles_pending_remaining` ~3470 vs ~30 at a matched scale) and the
        //     schedule starves at `MAX_TILE_BAKES_PER_FRAME` → content pops in
        //     progressively. A minified tile is still sharp, but the tile-COUNT blows
        //     up, so re-tile during the sweep to keep `bake_scale` tracking live and
        //     the visible count bounded.
        // The first one is due where the tiles painted around the view end, and
        // new ones are for the scale the zoom is about to reach: made for the
        // present one, they would shrink away from the rim while they are painted.
        #[cfg(feature = "blood")]
        if camera.retile {
            start_retile(state, camera.target);
        }
        #[cfg(not(feature = "blood"))]
        {
            let stretch_over = state.bake_scale > 0.0
                && state.viewport.scale > 0.0
                && (state.viewport.scale / state.bake_scale > MAX_BLIT_STRETCH
                    || state.bake_scale / state.viewport.scale > MAX_BLIT_SHRINK);
            let stale = if state.scale_rests {
                retile_needed
            } else {
                retile_due_in_motion
            };
            // An edit shows at once at the scale its tiles are painted for. Those painted
            // ahead then cover sharper ones: paint for the view again if it is not there yet.
            let changing = state.retained_prev.is_outdated();
            let too_coarse =
                changing && state.painted_ahead && state.bake_scale < state.viewport.scale;
            if (state.zoom_settled || stretch_over || too_coarse)
                && stale(state.viewport.scale, state.viewport.dpr, state.bake_scale)
            {
                let ahead = if state.zoom_settled || changing {
                    1.0
                } else {
                    let reached = state.zoom_speed.factor_in(ZOOM_OUT_LEAD_MS);
                    reached.clamp(1.0 / MAX_BLIT_STRETCH, 1.0)
                };
                // Beyond the end of the zoom range there is nothing to paint ahead for.
                let scale = state.viewport.scale;
                start_retile(state, (scale * ahead).max(scale.min(MIN_ZOOM)));
            }
        }
        // Before anything of this frame is placed on screen, and after the bake scale it
        // is compared with is final.
        #[cfg(not(feature = "blood"))]
        let rest_camera = !interacting && state.scale_rests;
        #[cfg(feature = "blood")]
        let rest_camera = camera.rest_camera;
        if rest_camera {
            state.rest_camera();
        }

        // C.5 + 8e.1: resolve referenced image assets BEFORE the tile walk, so the
        // paint closure below takes a read-only `&Image` provider (no `&mut
        // AssetStore` fighting the closure's field borrows). HOT + cheap-re-upload
        // assets resolve here (paint sees their real pixels); a NEVER-DECODED asset
        // is DEFERRED: its decode (the stall) runs AFTER paint, the paint draws the
        // gray placeholder this frame, and `upgrade_deferred_assets` dirties its
        // tiles so the next frame pops to the real image. Each upload re-applies the
        // gated-mipmap decision for this frame's footprint.
        // A new logical frame repaints every live program on screen at its new
        // `time`; subsequent raster slices of that frame reuse that decision.
        // Before the snapshot pre-pass, which re-bakes the instances it frees.
        if opens_program_frame {
            // A state its node has not stepped for a while (off screen, or
            // below the live threshold) is released without waiting for
            // pressure; it starts again when its node is next drawn.
            let idle_before = state
                .program_frame_id
                .saturating_sub(PROGRAM_STATE_IDLE_FRAMES);
            state.programs.evict_states(idle_before, usize::MAX);
            let bake_vp = state.bake_viewport();
            let (visible, _) = visible_interest_rects(&bake_vp);
            let shown = repaint_live_programs(state, &visible, &bake_vp, pointer_moved);
            state.program_live_visible = shown.animating;
            state.program_pointer_live_visible = shown.pointer;
            state.program_pointer_unsettled = false;
        }
        let live_programs = state.program_live_visible;
        let pointer_programs = state.program_pointer_live_visible;
        crate::metrics::with_metrics(|m| {
            m.program_live_visible = live_programs;
            m.program_pointer_live_visible = pointer_programs;
        });

        let decode_start = crate::metrics::now();
        // S1: time-gate the upload loop to a FRACTION of the frame budget so a heavy
        // batch can't starve paint; the rest is retried next frame (decode is
        // naturally resumable: it re-derives its footprints every call).
        // A frame that owes tiles sets their cost aside first (`frame_admission`).
        let decode_deadline_ms = state
            .admission
            .upload_slice_ms(budget_ms * DECODE_BUDGET_FRACTION);
        let deferred_decodes =
            decode_referenced_assets(state, clock, frame_start_ms, decode_deadline_ms);
        crate::metrics::with_metrics(|m| m.decode_us = crate::metrics::elapsed_us(decode_start));

        // C.7: snapshot any referenced-but-uncached variant subtree to an
        // offscreen surface BEFORE the tile walk (after image decode, so a
        // variant's nested images resolve). Then extract each cached surface's
        // immutable `image_snapshot()` up front: `image_snapshot` needs `&mut`,
        // so it can't run inside the read-only paint provider. The extracted
        // `Image`s are cheap GPU-texture handles (ref-counted), not copies.
        // B.1: lay out any missing/stale text node BEFORE the tile walk (the
        // SPEED MECHANISM: layout runs ONCE here, the per-tile paint only blits
        // the cached paragraphs). After this the paint closure takes a read-only
        // `&CachedText` provider with no `&mut` contention.
        let text_layout_start = crate::metrics::now();
        // BLOK 3.1: the layout pass shares the S1 frame deadline (absolute
        // `now_ms` target); past it (or the hard per-frame cap) remaining
        // layouts defer to later frames instead of stacking into this one.
        let layout_deadline_ms = frame_start_ms + budget_ms;
        layout_text_nodes(state, layout_deadline_ms, || clock.now_ms());
        crate::metrics::with_metrics(|m| {
            m.text_layout_us = crate::metrics::elapsed_us(text_layout_start)
        });
        // The current ResourceNeeds generation supplies exact effective jobs;
        // layout drains under the shared frame deadline and invalidates users.
        let override_text_start = crate::metrics::now();
        layout_resource_text(state, clock, layout_deadline_ms);
        crate::metrics::with_metrics(|m| {
            m.override_text_us = crate::metrics::elapsed_us(override_text_start)
        });

        // Returns the extracted `variant_id → (Image, local_w, local_h)` map the
        // paint walk blits per instance: each variant snapshot is baked ONCE here
        // (shared across its instances) at the zoom-stepped resolution.
        let instance_snapshot_start = crate::metrics::now();
        // B.1a: the pre-pass returns the RESOLVED snapshots keyed
        // `(variant_id, props_hash)` PLUS the per-instance `props_hash` map the
        // walk reads back so its lookup key matches the bake key.
        // On-demand effect bakes made from here on belong to this render, and
        // share its one budget (variant snapshots, pre-pass, tiles, compose).
        let projection_epoch = state.projection_epoch;
        state
            .program_effect_occurrences
            .get_mut()
            .begin_render(projection_epoch);
        state.program_effect_compose_deferred = false;
        let snapshot_deadline = frame_start_ms + state.admission.snapshot_slice_ms(budget_ms);
        let (instance_images, instance_hashes) =
            snapshot_referenced_variants(state, || clock.now_ms() < snapshot_deadline);
        crate::metrics::with_metrics(|m| {
            m.instance_snapshot_us = crate::metrics::elapsed_us(instance_snapshot_start)
        });
        // Program effects: bake each visible program-effect node's subtree once
        // (after the instance pre-pass, so nested instances blit their
        // snapshots), for every tile below to sample.
        let incomplete_effect_bakes =
            super::program_effects::bake_program_effects(state, &instance_images, &instance_hashes);

        // The schedule + paint operate in BAKE tile space (the stable scale the
        // grid is indexed at), NOT the live continuous scale, so a scheduled tile's
        // coordinate always matches the grid bucket the indexer filled. Using the
        // live scale here was the high-zoom culling bug: a zoomed-in visible-tile
        // range pointed at empty bake-space buckets → freshly-scheduled tiles
        // painted nothing → in-view content vanished. The blit (live `self.viewport`)
        // stretches these baked tiles to the continuous zoom.
        let bake_vp = state.bake_viewport();
        let (visible, interest) = visible_interest_rects(&bake_vp);
        let center = viewport_center_tile(&bake_vp);
        // A moving zoom prefetches only what it can reach before the next scale.
        let ahead = if state.scale_rests {
            interest
        } else {
            #[cfg(feature = "blood")]
            let prediction = (camera.reached, (camera.travel_x, camera.travel_y));
            #[cfg(not(feature = "blood"))]
            let prediction = (
                state.zoom_speed.factor_in(ZOOM_INTEREST_MS),
                state.travel_speed.way_in(ZOOM_INTEREST_MS),
            );
            zoom_interest_rect(&bake_vp, prediction.0, prediction.1)
        };
        let tiles = TileWindow {
            visible,
            ahead,
            interest,
            center,
        };
        state.textures.set_window(tiles);
        let admitted = tiles.admits(state.textures.capacity());
        let raster_modifier_revision = if state.tiles_use_committed_geometry() {
            0
        } else {
            state.modifiers.revision()
        };
        let metatile_key = MetatilePaintKey::new(
            state.content_epoch,
            state.grid.membership_revision(),
            raster_modifier_revision,
            bake_vp.factor(),
            state.lod_flags,
            interacting,
        );
        if state
            .inflight_metatile
            .as_ref()
            .is_some_and(|job| !job.is_current(metatile_key) || !job.batch().tiles().any(&admitted))
        {
            cancel_inflight_metatile(state);
        }

        // BLANK-ON-SCREEN metric (dev-tools): computed EVERY frame. Visible tiles
        // with NO cached texture are gaps the user actually SEES until they paint (a
        // stale-factor tile still blits stretched, so it is NOT blank). Computing it
        // only at the start of a drain would miss gaps on carried `Partial` settle
        // frames. Persistently > 0 means content was missing while a frame ran,
        // otherwise invisible in the per-frame counters.
        #[cfg(feature = "blood")]
        let blank = {
            let retained =
                state
                    .retained_prev
                    .entries()
                    .map(|(factor, tile, _)| BloodStampedTile {
                        tile: tile.into(),
                        factor,
                    });
            let live = state.bake_factors.iter().filter_map(|(&tile, &factor)| {
                (state.textures.contains(tile) && !factor.is_nan()).then_some(BloodStampedTile {
                    tile: tile.into(),
                    factor,
                })
            });
            let sources: Vec<_> = retained.chain(live).collect();
            let screen = screen_world_rect(&state.content_viewport());
            blank_visible_from_sources(&visible, bake_vp.factor(), &screen, &sources)
        };
        #[cfg(not(feature = "blood"))]
        let blank = {
            // Every source the compose blit draws this frame: live textures at
            // their own bake factor, plus the retained previous generations.
            let mut factors: Vec<f32> = Vec::new();
            for &f in state.bake_factors.values() {
                if !factors.contains(&f) {
                    factors.push(f);
                }
            }
            let (textures, bake_factors, retained) =
                (&state.textures, &state.bake_factors, &state.retained_prev);
            let screen = screen_world_rect(&state.content_viewport());
            blank_visible(&visible, bake_vp.factor(), &screen, |x, y| {
                retained.covers_point(x, y)
                    || factors.iter().any(|&f| {
                        let tile = tile_at_world(x, y, f);
                        textures.contains(tile) && bake_factors.get(&tile) == Some(&f)
                    })
            })
        };
        crate::metrics::with_metrics(|m| m.blank_visible_tiles = blank.len() as u32);

        if !interacting {
            restore_edges(state, visible, bake_vp.factor());
        }
        state.was_interacting = interacting;

        // Build the schedule FRESH every frame (Chromium-cc-style per-frame
        // re-prioritization). A `Partial` continuation contributes its REMAINING
        // tiles, but classification, range-drops, and the spiral center are
        // re-derived against the LIVE viewport: a pan mid-drain must not spend
        // the budget on scrolled-away tiles, and a freshly-scrolled-in blank
        // must not wait behind the old queue's remainder for a Full drain.
        // Nothing double-paints: a tile baked earlier in the drain left the
        // queue, is cached at the current factor, and isn't grid-dirty.
        #[cfg(debug_assertions)]
        let _schedule_scope = crate::diagnostics::functions::Scope::enter(
            crate::diagnostics::functions::Function::TileSchedule,
        );
        let window = crate::tiles::grid::TileRange {
            min_col: visible.min_col.min(interest.min_col),
            min_row: visible.min_row.min(interest.min_row),
            max_col: visible.max_col.max(interest.max_col),
            max_row: visible.max_row.max(interest.max_row),
        };
        // Tiles that keep showing the previous generation while the images they
        // draw get their texture for this factor (`image_hold`).
        let image_held = {
            let awaiting = &state.resource_needs.awaiting_uploads;
            let user_ranges: Vec<_> = if awaiting.is_empty() {
                Vec::new()
            } else {
                let roots: std::collections::HashSet<u32> = state
                    .resource_needs
                    .images
                    .iter()
                    .filter(|need| need.visible && awaiting.contains(&need.asset))
                    .map(|need| need.root)
                    .collect();
                roots
                    .into_iter()
                    .filter_map(|root| state.grid.tiles_of(root))
                    .collect()
            };
            let retained = &state.retained_prev;
            state
                .image_hold
                .held_tiles(bake_vp.factor(), window, &user_ranges, |x, y| {
                    retained.covers_point(x, y)
                })
        };
        // The carried remainder, and the tiles in it whose content an edit changed.
        let mut dirty: std::collections::HashSet<Tile> = std::collections::HashSet::new();
        let mut edited: std::collections::HashSet<Tile> = std::collections::HashSet::new();
        let pending_factor = std::mem::replace(&mut state.pending_factor, bake_vp.factor());
        match state.pending.take() {
            Some(carried) if pending_factor == bake_vp.factor() => {
                edited.extend(carried.edited());
                dirty.extend(carried);
            }
            // The scale moved on. What an edit changed is still owed, and ahead of the
            // rest, or a fast zoom would put it off at every scale. The pictures of the
            // last scale show what was there before it.
            Some(carried) => {
                for tile in carried.edited() {
                    let region = crate::tiles::grid::tile_baked_world_rect(tile, pending_factor);
                    let tiles =
                        crate::tiles::grid::world_to_tiles(&region, bake_vp.scale, bake_vp.dpr);
                    edited.extend(tiles.intersection(&window).tiles());
                }
                if !edited.is_empty() {
                    state.retained_prev.scene_changed();
                }
                dirty.extend(&edited);
            }
            None => {}
        }
        let mut pending = {
            {
                // Dirty tiles since the last drain, UNION the carried remainder,
                // UNION any visible tile that isn't cached yet (first paint of a
                // freshly-scrolled-in region).
                // The grid dirties CANONICAL tiles (scale-invariant index); map each
                // to the BAKE tiles overlapping its world region so the schedule
                // re-bakes the right tiles (the schedule paints in bake space). The
                // map is over-inclusive but bounded: off-screen over-dirty is
                // dropped below (with its stale texture, see the out-of-range drop).
                let canonical = state.grid.take_dirty();
                if !canonical.is_empty() {
                    state.retained_prev.scene_changed();
                }
                let (scheduled, stale_cached) = bake_tiles_for_canonical_dirty(
                    &canonical,
                    bake_vp.scale,
                    bake_vp.dpr,
                    &window,
                    state
                        .bake_factors
                        .iter()
                        .filter(|(tile, _)| state.textures.contains(**tile))
                        .map(|(&tile, &factor)| (tile, factor)),
                );
                dirty.extend(&scheduled);
                edited.extend(scheduled);
                for tile in stale_cached {
                    drop_tile(state, tile);
                }
                // STALE-FACTOR RE-BAKE (the "blank until I pan after a zoom" bug). A
                // tile is "cached" for the schedule ONLY if it was baked at the
                // CURRENT bake factor. When `start_retile` advances
                // `bake_scale` to the settled live scale, the OLD-factor textures live
                // at the SAME (col,row) keys (near the origin the device-tile keys
                // collide across scales), so a plain `textures.contains` would mistake
                // them for fresh: the schedule would SKIP them, `blank_visible` would
                // falsely read 0, and the post-paint ghost-prune (which drops every
                // wrong-factor texture) would then leave HOLES the frame never
                // re-bakes; the frame already drained to `Full`, so the loop sleeps
                // and the holes persist until the next viewport event (a pan). Treat a
                // wrong-factor tile as needing a re-bake here; the stale texture stays
                // in `cached_snapshot` below for the stretch-blit, so the region is
                // never blank DURING the re-bake. It just sharpens to the new scale.
                let current_bake_factor = bake_vp.factor();
                let bake_factors_ref = &state.bake_factors;
                let is_stale_factor = |tile: Tile| -> bool {
                    bake_factors_ref
                        .get(&tile)
                        .is_some_and(|&bf| bf != current_bake_factor)
                };
                // SCHEDULE the visible tiles that need a (re-)bake: uncached (their
                // region is currently blank) OR stale-factor (a settle just advanced
                // `bake_scale`; the stale texture still blits stretched this frame, so
                // re-baking sharpens it without a gap). The blank-count METRIC is
                // computed every frame ABOVE, not here, so a carried `Partial`
                // continuation still reports the true blank window.
                // In-place re-bakes marked at this factor. One marked at an
                // older factor is a stale-factor tile now, scheduled below when
                // in range and dropped otherwise.
                for (tile, factor) in state.rebake_tiles.drain() {
                    if factor == current_bake_factor {
                        dirty.insert(tile);
                    }
                }
                // The private batch owns its missing or stale pixels until
                // publication. Rediscovering them on every continuation would
                // carry the just-completed work into another paint. Keep the
                // explicit dirties above. Cancellation requeues the batch.
                let inflight = state.inflight_metatile.as_ref().map(|job| job.batch());
                let needs_bake = |tile: Tile| {
                    (!state.textures.contains(tile) || is_stale_factor(tile))
                        && !image_held.contains(&tile)
                        && !inflight.is_some_and(|batch| batch.tiles().any(|t| t == tile))
                };
                // OVERSCAN: schedule the INTEREST ring (up to two tiles BEYOND the
                // screen) when uncached, so a tile is baked BEFORE it scrolls into
                // view; a pan reveals ready content instead of a leading-edge blank
                // (the "elements disappear at the screen edge, should happen
                // off-screen" report). These land in the lowest priority class
                // (`InterestUncached`), so on-screen tiles are ALWAYS baked first;
                // the margin fills only with spare budget (typically at rest / slow
                // pan), never stealing a frame from the visible region.
                // A zoom paints all of them anew for its next scale, so until it
                // rests only those that come into view before that are worth it.
                for tile in ahead.tiles() {
                    if needs_bake(tile) {
                        dirty.insert(tile);
                    }
                }
                // OUT-OF-RANGE dirty tiles are dropped from the schedule along with
                // prefetch that cannot fit. A CACHED one must lose its
                // texture NOW, or its stale pixels blit on scroll-back until the
                // AA-settle sweep repairs them (a visible flash of old content).
                // Same "off-screen costs nothing" rule `invalidate_stale_textures`
                // applies: uncached tiles re-bake when they scroll back in.
                dirty.retain(|&tile| {
                    if admitted(tile) {
                        return true;
                    }
                    if state.textures.contains(tile) {
                        drop_tile(state, tile);
                    }
                    false
                });
                let cached_snapshot: std::collections::HashSet<Tile> = visible
                    .tiles()
                    .chain(interest.tiles())
                    .filter(|t| state.textures.contains(*t))
                    .collect();
                PendingTiles::new(
                    dirty,
                    visible,
                    interest,
                    |t| edited.contains(&t),
                    |t| blank.contains(&t),
                    move |t| cached_snapshot.contains(&t),
                    center,
                )
            }
        };

        #[cfg(debug_assertions)]
        drop(_schedule_scope);

        // Paint scheduled tiles under the budget. The closure acquires/reuses each
        // tile's GPU Surface from the pool and rasterizes the scene into it.
        //
        // SAFETY/borrow note: `paint_one_tile` needs &mut access to several state
        // fields at once (textures pool + ctx + pool/grid/viewport reads). We pass
        // raw field refs by splitting the borrow through a helper that takes them
        // explicitly, so the closure doesn't capture all of `state`.
        // PER-PASS TIMING: the per-tile paint loop, the BIG pass. Brackets the
        // whole `run_frame` (scheduling iterator pull + per-tile Skia raster).
        let tile_paint_start = crate::metrics::now();
        #[cfg(debug_assertions)]
        let _tile_phase_scope = crate::diagnostics::functions::Scope::enter(
            crate::diagnostics::functions::Function::TilePhase,
        );

        let live_vp = state.content_viewport();
        let base_modifiers = state
            .tiles_use_committed_geometry()
            .then(crate::scene::modifiers::Modifiers::new);
        // Build the atomic release image before spending this frame on its
        // replaceable tile cache. Later camera or resource changes invalidate
        // the recorded image, but the replacement tiles still get their turn.
        let tile_work = !pending.is_empty() || state.inflight_metatile.is_some();
        #[cfg(feature = "blood")]
        let (defer_direct_tile_raster, allow_resumable_metatile) = {
            let first = state.scene_presentation.is_first_frame();
            let direct = state.direct_modifier_paint;
            let input = RasterInput {
                work: tile_work,
                direct,
                first,
                ready: tile_work
                    && !direct
                    && first
                    && state.visible_raster_ready(&pending, visible, bake_vp.factor()),
                decoding: !deferred_decodes.is_empty(),
                baking: !state.deferred_bake_ids.is_empty(),
                layout: !state.deferred_text_ids.is_empty(),
                known: state.resource_needs.complete,
                uploading: state.resource_needs.uploads_pending,
                text: state.resource_needs.text.pending(),
            };
            let (mut defer, mut resumable) = (false, false);
            crate::blood::checked(|| unsafe {
                crystal_raster_admission(&input, &mut defer, &mut resumable)
            });
            (defer, resumable)
        };
        #[cfg(not(feature = "blood"))]
        let defer_direct_tile_raster = tile_work
            && (state.direct_modifier_paint
                || (state.scene_presentation.is_first_frame()
                    && !state.visible_raster_ready(&pending, visible, bake_vp.factor())));
        #[cfg(not(feature = "blood"))]
        let allow_resumable_metatile = deferred_decodes.is_empty()
            && state.deferred_bake_ids.is_empty()
            && state.deferred_text_ids.is_empty()
            && state.resource_needs.complete
            && !state.resource_needs.uploads_pending
            && !state.resource_needs.text.pending();
        let program_frame = state.program_frame();
        // Tile admission (`frame_admission`): the first tile is forced unless other
        // work already took a share of this frame (and always over blank tiles or
        // after a frame that owed tiles); every other tile starts only if
        // predicted to fit.
        let admission = state.admission;
        let first_tile_forced = admission.first_tile_forced(
            !blank.is_empty(),
            clock.now_ms() - frame_start_ms,
            budget_ms,
        );
        let tile_cost = std::cell::Cell::new(admission.tile);
        #[cfg(not(feature = "blood"))]
        let tiles_left = std::cell::Cell::new(pending.len());
        let items_painted = std::cell::Cell::new(0usize);
        let ran_tile_schedule = std::cell::Cell::new(false);
        let (frame_type, deferred_effects) = {
            let ctx = &mut state.ctx;
            let textures = &mut state.textures;
            let pool = &state.pool;
            let grid = &state.grid;
            let modifiers = base_modifiers.as_ref().unwrap_or(&state.modifiers);
            // Paint each tile in BAKE space: same scale the grid indexed it at, so
            // the tile-local transform lands the content exactly where the bucket
            // says it lives. The compose blit re-projects to the live viewport.
            let viewport = &bake_vp;
            let bake_factors = &mut state.bake_factors;
            let fast_baked_tiles = &mut state.fast_baked_tiles;
            let tile_content_versions = &mut state.tile_content_versions;
            let content_hash_cache = &mut state.content_hash_cache;
            let content_epoch = state.content_epoch;
            // A3a: split out the 768² margin-bleed scratch surface as a disjoint
            // &mut field (distinct from `textures`/`ctx`/`pool`), so the closure
            // can hand it to `paint_one_tile`. Inert until A3b routes the bake.
            let bleed_scratches = &mut state.bleed_scratches;
            let inflight_metatile = &mut state.inflight_metatile;
            let effect_executor = &mut state.effect_executor;
            // PHANTOM-PIXEL PROBE (opt-in): disjoint &mut scratch + the toggle + the
            // LIVE viewport (Copy) for the at-rest correctness diff after `run_frame`.
            let phantom_temp = &mut state.phantom_temp;
            let phantom_check = state.phantom_check;
            // Read-only decoded-asset provider for this frame (the pre-pass
            // already decoded everything referenced).
            let images = DecodedAssets(&state.assets);
            // Read-only resolved-instance snapshot provider (C.7 + B.1a: the
            // pre-pass baked every referenced group; the images + per-instance
            // props_hashes were extracted just above).
            let instances = RenderedInstances(&instance_images, &instance_hashes);
            // Read-only laid-out-text provider (B.1: the pre-pass laid out every
            // text node just above; paint only blits the cached paragraphs).
            let text_layouts = TextLayouts(
                &state.text_layout,
                &state.text_override_layout,
                Some(&state.variant_bounds),
            );
            // The frame's programs: fills read their shaders (and step their
            // state, once per frame) through this.
            let programs = LivePrograms::new(&mut state.programs, program_frame)
                .with_effect_content(&state.program_effect_frame_bakes)
                .with_occurrence_bakes(&state.program_effect_occurrences)
                .with_live_content(&state.program_live_content);
            let bake_factor = viewport.factor();
            // HELD LOD flags for this frame (updated with hysteresis just above).
            let lod = state.lod_flags;
            // INTERACTION FAST-MODE (B1): true ONLY while a pan/zoom/drag is in
            // flight (the `interacting` motion detector, computed at the top of
            // `render`). Threaded into every paint this frame to disable edge AA;
            // shadows and blur remain full-fidelity during motion. False at rest
            // keeps goldens byte-identical.
            let fast_mode = interacting;
            // S1 UNIFIED DEADLINE: paint gets what's LEFT of the frame budget after
            // reindex + decode + bake + layout already ran this frame, not a fresh
            // full `budget_ms`. This is what stops the passes stacking past the
            // deadline. If little remains, paint does a few tiles and returns
            // `Partial`; the loop re-arms and finishes next frame (the wake loop
            // drains Partial to completion even with no input).
            // The compose and submit that follow paint are part of this frame:
            // stop painting early enough for them to fit.
            let paint_budget_ms = state.compose_reserve.paint_budget_ms(
                remaining_budget_ms(budget_ms, frame_start_ms, clock.now_ms()),
                budget_ms,
            );
            let frame_type_result = if defer_direct_tile_raster {
                // Direct modifier paint is the complete visible frame. Baking the
                // committed tile cache at the same time cannot affect the pixels
                // presented by this frame, but text/resource readiness can dirty a
                // large tile batch and steal the gesture budget. Retain the exact
                // schedule and drain it after the gesture returns to tile compose.
                FrameType::Full
            } else if inflight_metatile.is_some() {
                let job = inflight_metatile.as_mut().expect("checked above");
                let finished = {
                    continue_metatile_with_effects(
                        ctx,
                        textures,
                        pool,
                        modifiers,
                        viewport,
                        &images,
                        &instances,
                        &text_layouts,
                        &programs,
                        bleed_scratches,
                        lod,
                        fast_mode,
                        job,
                        effect_executor,
                    )
                };
                flush_tile_batch(ctx, job.batch(), true);
                if finished {
                    let batch = inflight_metatile
                        .take()
                        .expect("finished continuation")
                        .batch();
                    stamp_completed_batch(
                        batch,
                        bake_factor,
                        fast_mode,
                        content_epoch,
                        bake_factors,
                        fast_baked_tiles,
                        tile_content_versions,
                        content_hash_cache,
                        grid,
                        pool,
                        modifiers,
                    );
                }
                // Even the completing slice yields once. This keeps publication
                // and compose inside one bounded frame; the carried tile queue is
                // re-prioritized on the next render tick.
                FrameType::Partial
            } else {
                ran_tile_schedule.set(!pending.is_empty());
                let paint = |batch: TileBatch| {
                    #[cfg(debug_assertions)]
                    let _diagnostic_scope = crate::diagnostics::functions::Scope::enter(
                        crate::diagnostics::functions::Function::TileWork,
                    );

                    let result = paint_tile_batch_with_effects(
                        ctx,
                        textures,
                        pool,
                        grid,
                        modifiers,
                        viewport,
                        &images,
                        &instances,
                        &text_layouts,
                        &programs,
                        bleed_scratches,
                        lod,
                        fast_mode,
                        batch,
                        metatile_key,
                        allow_resumable_metatile,
                        effect_executor,
                    );
                    let partial = matches!(&result, TileBatchPaint::Partial(_));
                    match result {
                        TileBatchPaint::Complete => stamp_completed_batch(
                            batch,
                            bake_factor,
                            fast_mode,
                            content_epoch,
                            bake_factors,
                            fast_baked_tiles,
                            tile_content_versions,
                            content_hash_cache,
                            grid,
                            pool,
                            modifiers,
                        ),
                        TileBatchPaint::Partial(job) => {
                            debug_assert!(inflight_metatile.is_none());
                            *inflight_metatile = Some(job);
                        }
                    }
                    // Execute deferred Skia preparation before run_frame checks its
                    // deadline. Backend flushes may submit internally; final compose
                    // still performs the existing flush-and-submit.
                    flush_tile_batch(ctx, batch, false);
                    partial
                };
                #[cfg(feature = "blood")]
                {
                    super::raster_schedule::drain(
                        &mut pending,
                        paint_budget_ms,
                        clock,
                        &tile_cost,
                        first_tile_forced,
                        &items_painted,
                        paint,
                    )
                }
                #[cfg(not(feature = "blood"))]
                {
                    let mut paint = paint;
                    let mut batches = pending.batches();
                    let started_continuation = std::cell::Cell::new(false);
                    run_frame_admitted(
                        &mut batches,
                        paint_budget_ms,
                        clock,
                        MAX_TILE_BAKES_PER_FRAME,
                        MAX_SAVE_LAYERS_PER_FRAME,
                        || {
                            if started_continuation.get() {
                                u32::MAX
                            } else {
                                crate::render::paint::save_layer_count()
                            }
                        },
                        |items, start_ms| {
                            let mut predicted = admission;
                            predicted.tile = tile_cost.get();
                            tiles_left.get() == 0
                                || predicted.admit_tile(
                                    items,
                                    clock.now_ms() - start_ms,
                                    paint_budget_ms,
                                    first_tile_forced,
                                )
                        },
                        |batch| {
                            let item_start_ms = clock.now_ms();
                            tiles_left.set(tiles_left.get().saturating_sub(batch.len()));
                            items_painted.set(items_painted.get() + 1);
                            started_continuation.set(paint(batch));
                            let mut cost = tile_cost.get();
                            cost.observe(clock.now_ms() - item_start_ms, 1.0);
                            tile_cost.set(cost);
                        },
                    )
                }
            };
            #[cfg(debug_assertions)]
            drop(_tile_phase_scope);
            // Stamp the tile-paint cost NOW: `run_frame` (the actual tile
            // rasterization) ONLY. The phantom probe below is real main-thread work
            // but is timed into its own `phantom_us` pass, so enabling the probe
            // never inflates `tile_paint_us` (the "tile_paint 76ms" mis-attribution).
            crate::metrics::with_metrics(|m| {
                m.tile_paint_us = crate::metrics::elapsed_us(tile_paint_start)
            });
            // PHANTOM-PIXEL PROBE (opt-in, AT REST only). Re-bake each visible cached
            // tile fresh and diff vs the resident texture: the general "is there
            // content on screen a clean render wouldn't produce" detector (trails /
            // ghosts / stale residue). Skipped during motion: a mid-zoom stale-scale
            // tile legitimately differs from a crisp re-bake (that's not a phantom).
            if phantom_check && !interacting {
                let phantom_start = crate::metrics::now();
                let visible_tiles: Vec<(Tile, f32)> = bake_factors
                    .iter()
                    .filter(|(&t, &bf)| bf > 0.0 && tile_on_screen(t, bf, &live_vp))
                    .map(|(&t, &bf)| (t, bf))
                    .collect();
                let phantom = count_phantom_pixels(
                    ctx,
                    textures,
                    phantom_temp,
                    bleed_scratches,
                    &visible_tiles,
                    pool,
                    grid,
                    modifiers,
                    viewport,
                    &images,
                    &instances,
                    &text_layouts,
                    &programs,
                    lod,
                );
                crate::metrics::with_metrics(|m| {
                    m.phantom_pixels = phantom;
                    m.phantom_checked = 1;
                    m.phantom_us = crate::metrics::elapsed_us(phantom_start);
                });
            }
            (frame_type_result, programs.take_deferred_effect_regions())
        };
        // Occurrences drawn without their program effect for want of this
        // render's on-demand bake budget: repaint their tiles in place on a
        // later render, which bakes the next share of them.
        state.admission.tile = tile_cost.get();
        state
            .admission
            .finish_frame(ran_tile_schedule.get(), items_painted.get());
        #[cfg(all(desktop_zoom_preview, target_os = "macos"))]
        if items_painted.get() > 0 {
            state.zoom_rim.tiles_painted();
        }
        let effects_complete = deferred_effects.is_empty() && incomplete_effect_bakes.is_empty();
        let frame_type = if effects_complete {
            frame_type
        } else {
            let bake_factor = bake_vp.factor();
            let regions = deferred_effects
                .iter()
                .map(|region| crate::tiles::grid::Bounds {
                    x: region.left,
                    y: region.top,
                    w: region.width(),
                    h: region.height(),
                })
                .chain(incomplete_effect_bakes.iter().copied());
            for bounds in regions {
                let range = crate::tiles::grid::world_to_tiles(&bounds, bake_vp.scale, bake_vp.dpr);
                for tile in range.tiles() {
                    mark_bake_tile_dirty(&mut state.rebake_tiles, tile, bake_factor);
                }
            }
            FrameType::Partial
        };

        // METRICS (8a.1): tiles still scheduled but unpainted when the frame
        // ended; `0` on a Full frame (pending drained).
        let pending_remaining = pending
            .len()
            .saturating_add(
                state
                    .inflight_metatile
                    .as_ref()
                    .map_or(0, |job| job.batch().len()),
            )
            .min(u32::MAX as usize) as u32;

        // Compose: stale-scale blit. Every CACHED tile is drawn by projecting its
        // baked world rect to the current device rect (current pan + continuous
        // scale × dpr), so tiles baked at a different scale still fill the screen
        // (stretched), never a blank frame mid-zoom. The helper times each compose
        // pass (blit_visible / blit_overlay / flush_submit).
        // A reveal shows when its held tiles and what they paint are ready.
        if state.reveal_hold.is_active() {
            let held = state.reveal_hold.range().intersection(&visible);
            let ready = effects_complete
                && state.visible_raster_ready(&pending, held, bake_vp.factor())
                && state.reveal_resources_ready(held, bake_vp.factor());
            state.reveal_hold.settle(ready, bake_vp.factor());
        }
        let presenting = state.scene_presentation.is_pending()
            || !state
                .animation_player
                .growth
                .reveals(&state.chrome.scene_reveals)
                .is_empty();
        use super::compose::VisibleRaster;
        #[cfg(feature = "blood")]
        let (visible_ready, capture_preview) = {
            let input = PresentationInput {
                presenting,
                visible_ready: presenting
                    && state.visible_raster_ready(&pending, visible, bake_vp.factor()),
                pending: pending_remaining != 0,
                same_scale: state.viewport.factor() == bake_vp.factor(),
                effects_complete,
                interacting,
                decoding: !deferred_decodes.is_empty(),
                layout: !state.deferred_text_ids.is_empty(),
            };
            let mut capture = false;
            let raster = match crate::blood::checked(|| unsafe {
                crystal_present_raster(&input, &mut capture)
            }) {
                0 => VisibleRaster::Incomplete,
                1 => VisibleRaster::BakeLevel,
                2 => VisibleRaster::Ready,
                _ => unreachable!("invalid Blood raster state"),
            };
            (raster, capture)
        };
        #[cfg(not(feature = "blood"))]
        let visible_ready = if !presenting {
            VisibleRaster::Ready
        } else if !state.visible_raster_ready(&pending, visible, bake_vp.factor()) {
            VisibleRaster::Incomplete
        } else if pending_remaining == 0 || state.viewport.factor() == bake_vp.factor() {
            VisibleRaster::Ready
        } else {
            VisibleRaster::BakeLevel
        };
        let compose_start_ms = clock.now_ms();
        #[cfg(all(desktop_zoom_preview, not(feature = "blood")))]
        let capture_preview = pending_remaining == 0
            && effects_complete
            && !interacting
            && !presenting
            && deferred_decodes.is_empty()
            && state.deferred_text_ids.is_empty();
        #[cfg(desktop_zoom_preview)]
        super::zoom_preview::prepare(state, capture_preview, visible, interest);
        time_compose_passes(
            state,
            &instance_images,
            &instance_hashes,
            interacting,
            visible_ready,
        );
        state
            .compose_reserve
            .observe(clock.now_ms() - compose_start_ms);

        // 8e.1 PLACEHOLDER-THEN-UPGRADE. The placeholder frame is now SUBMITTED, so
        // the deferred first-decode (the `from_encoded` stall) runs OFF the visible
        // frame's critical path: decode + upload each deferred asset, then dirty its
        // tiles so the next `render` pops to the real image. On web (on-thread) the
        // decode still costs time, but it lands AFTER the placeholder is on screen,
        // never blocking the frame the user just saw.
        //
        // TIMED (`asset_upgrade_us`): the FIRST deferred decode is budget-exempt, so
        // this pass alone can add hundreds of milliseconds to the frame that
        // introduces a heavy image. Untimed, that landed in the frame total with no
        // counter naming it.
        let asset_upgrade_start = crate::metrics::now();
        let upgraded_assets =
            upgrade_deferred_assets(state, &deferred_decodes, clock, frame_start_ms, budget_ms);
        // Sharper parts of the images this frame's draws enlarged.
        let image_details = super::image_detail::update_image_details(state);
        crate::metrics::with_metrics(|m| {
            m.asset_upgrade_us = crate::metrics::elapsed_us(asset_upgrade_start)
        });
        // Background: hidden text laid out ahead of its reveal, with what is
        // left of this frame once its pixels are submitted.
        prelayout_staged_text(state, frame_start_ms + budget_ms, || clock.now_ms());

        // POST-FRAME CACHE HOUSEKEEPING (`housekeeping_us` brackets everything from
        // here through the retained coverage-drain below). Four full-map sweeps that
        // run unconditionally every frame (CPU asset budget, bake-factor /
        // content-version prune, ghost prune, retained coverage drain) whose cost
        // scales with the CACHE rather than with the work this frame did.
        let housekeeping_start = crate::metrics::now();

        // FIX #17: cap the CPU-side decoded-raster cache AFTER the decode passes
        // grew it (this frame's decodes are the only growth sites). Encoded-path
        // rasters over budget shed LRU-oldest (they re-decode from `bytes` on the
        // next need); RGBA-path rasters are never touched (the only pixel source;
        // see `enforce_cpu_asset_budget`'s policy comment). Cheap when under
        // budget: one O(assets) sum, no allocation.
        enforce_cpu_asset_budget(
            &mut state.assets,
            state.frame_counter,
            state.budget.cpu_decoded_limit_bytes(),
        );
        // Finished preparations nobody claimed are held to the same budget.
        state.raster_prep.trim();

        // Prune `bake_factors` to the pool's live keys: the LRU may have evicted
        // textures during this frame's bakes, leaving stale stamps. Keep the two
        // maps in lockstep so the blit never references an evicted tile.
        {
            let RenderState {
                textures,
                bake_factors,
                fast_baked_tiles,
                tile_content_versions,
                content_hash_cache,
                ..
            } = state;
            bake_factors.retain(|tile, _| {
                let live = textures.contains(*tile);
                if !live {
                    content_hash_cache.remove(*tile);
                }
                live
            });
            if !fast_baked_tiles.is_empty() {
                fast_baked_tiles.retain(|tile| textures.contains(*tile));
            }
            tile_content_versions.retain(|tile, _| textures.contains(*tile));
        }

        // GHOST-TILE PRUNE (the "leftovers from the previous view" bug the tile
        // debug overlay exposed). Tiles are stamped with the BAKE factor
        // (`bake_scale × dpr`) they were rendered at. During a zoom the grid stays
        // at the OLD `bake_scale` and the stale-scale blit STRETCHES those tiles:
        // correct, keep them. But once the settle reindex advances `bake_scale` to
        // the new band, the OLD-band tiles live at OLD-factor coordinates and the
        // blit re-projects them to stale WORLD positions → ghosts of the prior view
        // composited under/over the fresh tiles. The design relied on LRU eviction
        // churn to clear them; the pinned-VRAM eviction fix removed that pressure,
        // so they linger forever. Drop every tile whose bake factor isn't the
        // CURRENT band's. The fresh-band tiles are a SEPARATE coordinate set that
        // already covers the view, so this is flash-free. It only removes the
        // redundant ghost copies.
        let current_bake_factor = state.bake_scale * state.viewport.dpr;
        let ghosts: Vec<Tile> = state
            .bake_factors
            .iter()
            .filter(|(_, &bf)| bf != current_bake_factor)
            .map(|(&t, _)| t)
            .collect();
        crate::metrics::with_metrics(|m| m.ghosts_pruned = ghosts.len() as u32);
        for tile in ghosts {
            #[cfg(desktop_zoom_preview)]
            {
                let factor = state.bake_factors[&tile];
                if super::zoom_preview::retire(state, tile, factor) {
                    continue;
                }
            }
            drop_tile(state, tile);
        }
        // Retirements and released overview frames move the live pool's share.
        state.sync_tile_pool_target();

        // COVERAGE-DRAIN of the retained previous generations (coverage-aware
        // retain). Drop a retained tile once it is OFF-SCREEN (its region isn't
        // scheduled, so it would never become covered: dropping keeps the buffer
        // leak-free) OR its world region is FULLY covered by CURRENT-factor cached
        // tiles or by one newer retained generation (the under-layer is redundant
        // there). Until an edit, coarser tiles painted ahead of a zoom-out fill
        // gaps without replacing sharper tiles.
        // What remains is exactly the still-bridging periphery. Empty at
        // rest → no-op. Content edits are handled upstream
        // (`invalidate_stale_textures` drops/dirties the edited tile before this),
        // so a retained tile can't ghost stale content.
        {
            let cf = state.bake_scale * state.viewport.dpr;
            let live = state.content_viewport();
            let (textures, bake_factors, retained) = (
                &state.textures,
                &state.bake_factors,
                &mut state.retained_prev,
            );
            #[cfg(feature = "blood")]
            retained.drain_for_view(
                &live,
                state.bake_scale,
                bake_factors.iter().filter_map(|(&tile, &factor)| {
                    (factor == cf && textures.contains(tile)).then_some(tile)
                }),
            );
            #[cfg(not(feature = "blood"))]
            retained.drain(
                live.factor(),
                cf,
                |tile, factor| tile_on_screen(tile, factor, &live),
                |world| {
                    crate::tiles::grid::world_to_tiles(world, state.bake_scale, live.dpr)
                        .tiles()
                        .all(|t| {
                            // A covering bake-space tile that is itself OFF-SCREEN
                            // can never be scheduled, and never shows either, so
                            // its absence must not pin the retained under-layer
                            // forever (the measured retained=1-at-rest leak: a
                            // lower-factor retained tile spans more world than the
                            // visible set, its edge tile never bakes, the drain
                            // predicate never passes → one texture pinned until a
                            // pan). Coverage only matters where pixels can show.
                            if !tile_on_screen(t, cf, &live) {
                                return true;
                            }
                            textures.contains(t) && bake_factors.get(&t) == Some(&cf)
                        })
                },
            );
        }
        crate::metrics::with_metrics(|m| {
            m.housekeeping_us = crate::metrics::elapsed_us(housekeeping_start)
        });

        // CROSS-POOL PRIORITY EVICTION (phase 8b.2). After paint + flush (so the
        // VRAM read is ground-truth for the work just done), if total VRAM is over
        // the soft target, shed the lowest-value pools in priority order until
        // back under it: BEFORE Skia's age-based backstop has to. The backstop
        // (`set_resource_cache_limit`, 8b.1) stays as the OOM last resort; this
        // app policy owns the steady-state pressure response so our cross-pool
        // priority (text > image > instance > tile) is honored. Cheap when under
        // target (one resource-cache read, no eviction work).
        //
        // TIMED (`eviction_us`): near-free under the soft target, a whole-pool walk
        // plus GPU synchronisation once over it, so "the frame went long because we
        // were over the VRAM target" is legible instead of appearing as slop.
        let eviction_start = crate::metrics::now();
        state.last_eviction = run_priority_eviction_if_over_target(state);
        crate::metrics::with_metrics(|m| {
            m.eviction_us = crate::metrics::elapsed_us(eviction_start);
            // Transparent cells mask older generations without owning a GPU snapshot.
            m.retained_tiles = state.retained_prev.snapshot_count() as u32;
        });

        // Only missing content needs another frame. An instance painted
        // inline is already complete even if its optional bake did not fit.
        let deferred_bakes = !state.deferred_bake_ids.is_empty();
        state.deferred_bake_ids.clear();
        // A deferred asset upgrade dirtied tiles this frame (post-submit upload):
        // keep the loop awake so the next frame paints the real image instead of
        // sleeping on the placeholder until an interaction (see upgrade_deferred_assets).
        //
        // RE-TILE OWED: a zoom drifted the baked scale from the live scale and the
        // re-tile hasn't caught up. Force the loop awake so the render-driven settle
        // counter climbs + the settle re-tile fires + the bake completes WITHOUT
        // needing a further viewport event: the fix for "zoom stays blurry until
        // you pan". Converges: once re-tiled, `bake_scale == live scale` →
        // `retile_needed` false → sleep.
        let retile_owed = retile_needed(state.viewport.scale, state.viewport.dpr, state.bake_scale);
        // The automatic motion detector settles on render ticks. A Full reply
        // lets both hosts sleep, so keep them awake until the falling edge above
        // has scheduled full-fidelity tiles. An explicit override is owned by
        // its caller and must not create an endless render loop.
        #[cfg(not(feature = "blood"))]
        let fidelity_restore_owed = interacting && state.fast_mode_override.is_none();
        // Under a quiet-time clock rest is reached by time, not by rendering: the
        // host waits for `settle_due_ms` instead of presenting frames to count.
        #[cfg(not(feature = "blood"))]
        let camera_settle_owed = match settle_clock {
            super::settle::SettleClock::Ticks => {
                retile_owed || fidelity_restore_owed || !state.scale_rests
            }
            super::settle::SettleClock::Quiet(_) => retile_owed && state.scale_rests,
        };
        #[cfg(not(feature = "blood"))]
        let handoff_bake_owed = state.scene_presentation.is_pending() && pending_remaining > 0;
        #[cfg(not(feature = "blood"))]
        let scene_work_owed = handoff_bake_owed
            || state.program_effect_compose_deferred
            || deferred_bakes
            || upgraded_assets
            || image_details
            || state.image_detail_wants.is_pending()
            || state.resource_needs.uploads_pending
            || state.resource_needs.text.pending()
            || (!state.resource_needs.complete && !state.resource_needs.failed);
        // A held reveal keeps the loop awake without raster work: live programs keep their clock.
        #[cfg(not(feature = "blood"))]
        let held_work_owed = state.reveal_hold.is_active() || state.image_hold.is_holding();
        #[cfg(feature = "blood")]
        let effective_type = {
            let facts = BloodFrameFinish {
                quiet_clock: matches!(settle_clock, super::settle::SettleClock::Quiet(_)),
                retile_owed,
                interacting,
                automatic: state.fast_mode_override.is_none(),
                scale_rests: state.scale_rests,
                raster_is_partial: frame_type == FrameType::Partial,
                handoff: state.scene_presentation.is_pending(),
                pending: pending_remaining > 0,
                deferred_effect: state.program_effect_compose_deferred,
                deferred_bakes,
                upgraded_assets,
                image_details,
                details_pending: state.image_detail_wants.is_pending(),
                uploads_pending: state.resource_needs.uploads_pending,
                text_pending: state.resource_needs.text.pending(),
                discovery_complete: state.resource_needs.complete,
                discovery_failed: state.resource_needs.failed,
                reveal_hold: state.reveal_hold.is_active(),
                image_hold: state.image_hold.is_holding(),
                viewport_motion,
                effects_complete,
                metatile_complete: state.inflight_metatile.is_none(),
                visible_work_owed: pending.has_visible_work(),
            };
            let mut partial = false;
            crate::blood::checked(|| unsafe {
                crystal_tiles_frame_finish(&facts, &mut partial, &mut state.program_frame_open)
            });
            if partial {
                FrameType::Partial
            } else {
                frame_type
            }
        };
        #[cfg(not(feature = "blood"))]
        let effective_type = {
            let effective_type = if scene_work_owed || camera_settle_owed || held_work_owed {
                FrameType::Partial
            } else {
                frame_type
            };

            // Keep one time and state step across unfinished raster work. Once
            // the camera's visible tiles are published, waiting for a sharper
            // zoom level, restored AA or offscreen prefetch must not hold that
            // sample for the entire gesture. The host still drains its schedule.
            let camera_pixels_complete = (viewport_motion || camera_settle_owed)
                && effects_complete
                && state.inflight_metatile.is_none()
                && !pending.has_visible_work();
            state.program_frame_open =
                scene_work_owed || (frame_type == FrameType::Partial && !camera_pixels_complete);

            effective_type
        };

        // METRICS (8a.1): the frame outcome + the unpainted-tile remainder.
        // `reindex_active` / `reindex_us` are always 0: the timesliced settle
        // reindex they measured was superseded by the scale-invariant tile index
        // (a settle is a `bake_scale` bump + visible re-tile, never a grid rebuild).
        // The fields stay in the FrameMetrics blob to keep its cross-language byte
        // layout stable.
        // BLIT STRETCH (dev-tools blur proxy): how far the composited tiles are
        // upscaled from their bake scale to the live scale. 1000 = baked at the live
        // scale (sharp); > 1000 = upscaled (blurry); stuck > 1000 on a settled view
        // means a re-tile that should have fired didn't.
        let stretch_milli = if state.bake_scale > 0.0 {
            ((state.viewport.scale / state.bake_scale) * 1000.0).round() as u32
        } else {
            1000
        };
        let bake_scale_milli = (state.bake_scale * 1000.0).round() as u32;
        let live_scale_milli = (state.viewport.scale * 1000.0).round() as u32;
        // CONTENT-STALENESS scan: visible cached tiles whose painted content no
        // longer matches the live scene (drag trail / "ślad"). Computed once per
        // frame here, after all bakes + prunes settled, so the count reflects what
        // the user actually sees this frame.
        //
        // TIMED (`staleness_us`): a diagnostic sweep charged to every frame, so the
        // instrument's own cost shows up as its own pass rather than as frame time
        // nobody can explain.
        let staleness_start = crate::metrics::now();
        let (stale_content_tiles, visible_cached_tiles) = count_content_staleness(state);
        let staleness_us = crate::metrics::elapsed_us(staleness_start);
        crate::metrics::with_metrics(|m| {
            m.staleness_us = staleness_us;
            m.frame_type = frame_type_byte(effective_type);
            m.tiles_pending_remaining = pending_remaining;
            m.blit_stretch_milli = stretch_milli;
            m.bake_scale_milli = bake_scale_milli;
            m.live_scale_milli = live_scale_milli;
            m.stale_content_tiles = stale_content_tiles;
            m.visible_cached_tiles = visible_cached_tiles;
            // PER-PASS TIMING: stamp the whole-render total now that every pass
            // (and the post-paint eviction) is done. ≈ Σ per-pass µs + glue slop.
            m.total_frame_us = crate::metrics::elapsed_us(frame_start);
            // …and name the slop. `unattributed_frame_us` is the part of the total
            // no pass timer explains; a large value means the pass list is still
            // incomplete and now says so instead of hiding it. Computed LAST, after
            // every pass field on `m` is final.
            m.unattributed_frame_us = m.compute_unattributed_frame_us();
        });

        if defer_direct_tile_raster {
            state.pending = Some(pending);
            effective_type
        } else {
            match frame_type {
                FrameType::Full => {
                    state.pending = None;
                    effective_type
                }
                FrameType::Partial => {
                    state.pending = Some(pending);
                    FrameType::Partial
                }
            }
        }
    }

    // ── PRODUCTION TEXT GEOMETRY READ-BACK (C.1) ─────────────────────────────
    //
    // The `pos↔rect` primitive over the PRODUCTION per-node text-layout cache
    // (`text_layout`, filled by the `layout_text_nodes` pre-pass). ADDITIVE: reads
    // off the cache; they do NOT relayout and do NOT touch the live editor. A node
    // whose layout isn't cached this frame returns an empty/zero result.
    //
    // All returned geometry is in NODE-LOCAL PAINT coords, the space `paint_text`
    // draws in, WITH the vertical-align shift (`v_offset`) folded in.
}

#[cfg(test)]
mod frame_budget_tests {
    //! S1 unified per-frame deadline: every budgeted pass reads the REMAINING
    //! budget (total − elapsed this frame), so they share one deadline instead of
    //! each getting a fresh full budget and stacking into a 100–230ms block.
    use super::{remaining_budget_ms, DECODE_BUDGET_FRACTION};

    #[test]
    fn full_budget_at_frame_start() {
        assert_eq!(remaining_budget_ms(16.0, 100.0, 100.0), 16.0);
    }

    #[test]
    fn shrinks_by_elapsed_so_passes_share_one_deadline() {
        // 8ms already spent (reindex+decode) → paint gets the other 8, not a fresh 16.
        assert_eq!(remaining_budget_ms(16.0, 100.0, 108.0), 8.0);
    }

    #[test]
    fn floors_at_zero_when_budget_already_blown() {
        // A pre-pass overran the whole budget → paint gets 0 (does one batch, returns
        // Partial, resumes next frame), never a negative that would disable the check.
        assert_eq!(remaining_budget_ms(16.0, 100.0, 130.0), 0.0);
    }

    #[test]
    // The asserts pin a compile-time constant on purpose: the test IS the pin.
    #[allow(clippy::assertions_on_constants)]
    fn decode_reserves_room_for_paint() {
        // Decode may use only a fraction of the frame, leaving the rest for paint so
        // a heavy upload batch can't starve the visible repaint.
        assert!(DECODE_BUDGET_FRACTION > 0.0 && DECODE_BUDGET_FRACTION < 1.0);
        assert_eq!(16.0 * DECODE_BUDGET_FRACTION, 8.0);
    }
}

#[cfg(all(test, target_os = "macos", feature = "metal"))]
#[path = "frame_lod_tests.rs"]
mod lod_invalidation_tests;

#[cfg(all(test, target_os = "macos", feature = "metal"))]
#[path = "animation_time_tests_metal.rs"]
mod animation_time_tests;
