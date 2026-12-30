// Cross-target render engine: the `RenderState` struct + the tiled/cached render
// loop, lifted out of the emscripten-only `wasm_api` shim so a NATIVE (Metal)
// build can construct and drive it (the phase-8 measurement harness needs this).
//
// PLATFORM BOUNDARY. Everything here is platform-AGNOSTIC given a Skia
// `gpu::DirectContext` + a target `Surface` + a `Clock`: the render loop uses
// `gpu::surfaces::render_target` against the context, which works identically on
// Ganesh-GL (web) and Ganesh-Metal (native). Only CREATING the context + the main
// target surface is platform-specific. That stays in the caller:
//   * web  → `wasm_api::init_gl` wraps the JS-side WebGL2 context, then calls
//            `RenderState::new(ctx, screen, viewport)`.
//   * native → a bench / golden builds a Metal `DirectContext` + offscreen
//            `render_target` and calls the same `RenderState::new`.
// The `Clock` is injected per `render()` call: the wasm shim passes its
// `emscripten_get_now()`-backed clock; a native driver passes an `Instant` clock.
//
// This module wires the Rust tiling pieces (scene pool, tile grid, scheduler,
// timesliced frame loop, texture pool) into real Skia GPU painting:
//
//   * `apply_deltas`: apply a TS delta buffer onto the scene pool + re-index tiles.
//   * `set_viewport`: pan/zoom/dpr/surface-size. Does NOT reindex on a zoom-band
//                       crossing; it only advances a scale-stability counter. The
//                       grid stays at its baked band and the blit stretches the
//                       cached tiles to the continuous scale (DEBOUNCE model).
//   * `render` (DEBOUNCED reindex): when the zoom has SETTLED (scale stable
//                       for SETTLE_FRAMES) and the live band differs from the baked
//                       band, rebuild the grid at the new band ONCE. Then schedule
//                       dirty/visible tiles, paint them into per-tile GPU surfaces
//                       under a time budget, and stale-scale blit every cached tile
//                       onto the screen (world-rect → current device rect, so a tile
//                       baked at one scale shows stretched at any current scale until
//                       its crisp re-bake lands). A continuous zoom sweep never
//                       settles mid-window → ZERO reindexes during the sweep → every
//                       frame is a ~9 ms blit.
//   * `set_modifier` / `set_modifier_group`: presence drag overlays. A common
//                       translation of all authored roots reuses committed tile
//                       textures in compose; other translations use live raster.
//   * `set_modifier_box` / `set_modifier_corner`: full-box (resize/rotate/
//                       scale) and corner-radius gesture overlays.
//   * `clean_modifiers`: end a gesture; re-dirty the affected tiles.

use crate::budget::VramBudget;
use crate::render::background::BackgroundSlot;
use crate::render::eviction::EvictionReport;
use crate::render::snapshot_cache::SnapshotPool;
use crate::render::text::CachedText;
use crate::render::{lod_flags_for, LodFlags, Viewport};
use crate::scene::chrome_state::ChromeState;
use crate::scene::modifiers::Modifiers;
use crate::scene::shapes_pool::ShapesPool;
use crate::scene::versioned::PinRegistry;
use crate::tiles::grid::{Tile, TileGrid};
use crate::tiles::pending::PendingTiles;
use crate::tiles::pool::TexturePool;
use resources::pinned_assets::AssetStore;
use resources::pinned_fonts::FontResourceStore;
use skia_safe::{
    gpu::{self, Budgeted, SurfaceOrigin},
    AlphaType, ColorType, Image, ImageInfo, Surface,
};
use tile_space::zoom_step;

mod assets;
mod compose;
mod compose_reserve;
mod delta;
mod fonts;
mod frame_admission;
mod input;
mod paint_bounds;
mod providers;
mod raster;
pub mod raster_prep;
use compose_reserve::ComposeReserve;
use frame_admission::FrameAdmission;
#[cfg(all(test, target_os = "macos", feature = "metal"))]
mod animation_follow_tests_metal;
#[cfg(all(test, feature = "metal"))]
mod component_set_tests_metal;
mod moving_paint_regions;
mod program_effects;
mod region_scratch;
mod resource_budget;
mod resource_needs;
mod resource_occurrence;
mod resource_text;
pub(super) mod resource_walk;
mod retained_text;
mod retained_tiles;
#[cfg(all(test, feature = "metal"))]
mod reveal_tests_metal;
mod snapshot_variants;
#[cfg(all(test, feature = "metal"))]
mod text_delta_layout_tests_metal;
mod text_nodes;
mod text_overrides;
#[cfg(all(test, feature = "metal"))]
mod text_read_tests_metal;
#[cfg(all(test, feature = "metal"))]
mod tile_delta_projection_tests_metal;
mod tile_layers;
mod tile_space;
mod tiles;
mod translation_membership;
/// The per-tile bleed budget, re-exported for the effect policy matrix that
/// checks every effect kind's answer to it alongside its other decisions.
/// Test-only: production callers reach it through `compose` itself.
#[cfg(test)]
pub(crate) use compose::tile_bleed_bucket;
mod evict;
pub(crate) mod export;
mod frame;
mod image_detail;
mod image_hold;
mod live_drawers;
mod metrics;
mod screen_still;
#[cfg(test)]
mod region_scratch_tests;
pub mod resources;
mod reveal_hold;
mod scene_presentation;
mod scene_reveal;
mod settle;
mod staleness;
#[cfg(desktop_zoom_preview)]
mod zoom_preview;

#[cfg(test)]
mod instance_text_metal_tests;

/// SETTLE-BAKE BUDGET (BUG#5 follow-up: continuous-zoom stutter fix). The mid-sweep
/// skip defers ALL snapshot bakes during a continuous zoom. When the zoom SETTLES the
/// deferred work would otherwise hit in ONE frame, on a heavy scene that is THOUSANDS
/// of effect-leaf and variant bakes (the bench measured 3000 effect bakes at 602 ms in
/// a single settle frame). To keep the settle (and any first-frame transition)
/// responsive we cap how many NEW snapshot bakes one `render()` may perform across BOTH
/// pre-passes combined. The remainder are deferred to the next frame (they paint live,
/// which is cheap since they are already on-screen, until baked, then a future
/// re-raster pops to the crisp blit). The loop runs every frame, so the deferred bakes
/// drain over a few frames: the same timeslice model the tile paint and the settle
/// reindex already use. Tuned so one frame's bakes stay well under the 16 ms budget on
/// the heavy-mixed bench (each effect-leaf bake is roughly 0.2 ms, so 64 is a few ms,
/// leaving headroom for the tile paint and blit in the same frame).
// Lowered 64 → 12: a settle frame that re-bakes every visible effect leaf at once
// queues that many offscreen renders, and the GPU FLUSH draining them blocks the
// frame (the profiler caught a 44-bake settle flushing ~90ms). 12 keeps the
// per-frame bake flush bounded; the overflow re-dirties + forces Partial, so the
// settle re-bake spreads across a few frames (each responsive) instead of one spike.
pub const MAX_SNAPSHOT_BAKES_PER_FRAME: u32 = 12;

/// Max TILE textures baked per frame (the count cap in `run_frame`, complementing
/// the time budget). The time budget bounds CPU recording, but each baked tile's
/// real cost is the GPU FLUSH of the batch; a band-cross / zoom-out re-bake records
/// many cheap tiles, then flushes them all (measured: 192 tiles → ~34 ms flush).
/// 48 covers a normal screen's worth of tiles (≈ 1080p / 512² + interest ring) so
/// ordinary re-bakes are uncapped; a huge zoom-out backlog streams over a few
/// frames (stale-blit fills meanwhile) instead of one flush spike.
pub const MAX_TILE_BAKES_PER_FRAME: usize = 48;
pub use export::{
    ExportOutcome, ExportRequestId, ExportStatus, NodeExportRequest, RasterExportArtifact,
    RasterExportStatus, RegionExportFormat, RegionExportRequest, SelectionExportRequest,
    MAX_SELECTION_EXPORT_ROOTS,
};
pub use metrics::{pack_frame_metrics, FRAME_METRICS_BYTES};
pub use screen_still::ScreenStill;
pub use text_nodes::MAX_TEXT_LAYOUTS_PER_FRAME;
/// Max LIVE layer-blur `save_layer`s baked per frame (the cost cap in `run_frame`).
/// Tile COUNT is a poor flush-cost proxy for blur-heavy scenes: a single re-bake of
/// 48 tiles carrying overlapping layer blurs measured 291 save_layers → 382 ms GPU
/// flush. Capping the cumulative save_layer tally streams a blur-heavy re-bake over
/// frames (each bounded) instead of one freeze; a no-blur scene never trips it and
/// bakes its full tile count. (The real fix is caching blurred subtrees, level-2,
/// so they blit instead of re-blurring; until then this bounds the stutter.)
pub const MAX_SAVE_LAYERS_PER_FRAME: u32 = 32;

/// What image GPU-texture (re)uploads ONE `render()`
/// may perform across BOTH the pre-paint upload pass and the post-paint
/// deferred-decode upgrade combined. What an upload costs a frame is the GPU
/// flush draining the copied bytes, so the budget is in bytes: a frame's first
/// upload always lands, then more while their bytes fit. A texture is the size
/// its image draws, so after a zoom settles a screen of small thumbnails
/// refreshes in a frame or two, while a few large ones spread over frames. The
/// deferred ones keep painting their stale or placeholder texture until they
/// land.
pub const MAX_IMAGE_UPLOAD_BYTES_PER_FRAME: u64 = 8 * 1024 * 1024;

/// A cap on the COUNT of uploads in one frame, for the fixed cost of each
/// upload however small its texture.
pub const MAX_IMAGE_UPLOADS_PER_FRAME: u32 = 32;

/// Whether this frame may start an upload of `bytes`, given what it uploaded
/// already (`metrics::frame_metrics`).
pub(super) fn image_upload_fits(bytes: f64) -> bool {
    let done = crate::metrics::frame_metrics();
    done.image_uploads == 0
        || (done.image_uploads < MAX_IMAGE_UPLOADS_PER_FRAME
            && done.image_upload_bytes as f64 + bytes <= MAX_IMAGE_UPLOAD_BYTES_PER_FRAME as f64)
}

/// How many consecutive stable `set_viewport` frames mark the gesture as SETTLED.
/// At ~60 Hz this is ~33 ms of no scale movement: a continuous sweep moves every
/// frame so it never reaches it (stays blit-only), but the moment the user pauses
/// the re-tile starts almost immediately. A gesture-end event would re-tile with
/// NO debounce; we approximate via this short motion-detect window: kept
/// at 2 (not 1) so a 1-frame gap between wheel events doesn't trigger a premature
/// re-tile mid-zoom. Lowered from 4 (~67 ms, the "delayed sharpening" the user saw).
const SETTLE_FRAMES: u32 = 2;

/// INTERACTION FAST-MODE settle window (B1). How many consecutive motion-free
/// `render()` frames clear fast-mode under a tick settle clock (a quiet-time
/// clock uses its quiet time instead). Mirrors `SETTLE_FRAMES` (the zoom-settle
/// window), at ~60 Hz this is ~67 ms after the last pan/zoom/drag tick, long
/// enough that a continuous gesture never drops out of fast-mode between ticks.
/// An explicit CLEAN ends the presence channel immediately; viewport and silent
/// presence callers retain this inferred idle window.
const FAST_MODE_IDLE_FRAMES: u32 = 4;

/// Per-node laid-out text, keyed by the text node's id (B.1). Each entry is the
/// node's `TextData` laid out ONCE by `layout_text` in the `render()` pre-pass
/// (`layout_text_nodes`), cached until the node's text-input stamp or layout box
/// width changes. Holds Skia `Paragraph` handles: render-side ONLY (the scene
/// mirror stays Skia-free, the twin invariant). The PAINT walk reads it
/// read-only via `TextLayouts` and never lays out (the speed mechanism).
type TextLayoutCache = std::collections::HashMap<u32, CachedText>;

/// CP-D: per-(text node, effective occurrence) laid-out text, keyed by content
/// identity plus effective wrapping box and stroke. The pre-pass lays each distinct
/// occurrence once, so the paint walk can blit without layout while geometry-only
/// instance overrides still reflow correctly. Identical effective inputs share an
/// entry; the map is pruned to the working set each frame like `text_layout`.
type OverrideTextLayoutCache =
    std::collections::HashMap<(u32, crate::render::text::OccurrenceTextLayoutKey), CachedText>;

/// Everything the renderer holds between calls. One per render thread (the WASM
/// main thread, or a native bench thread). The emscripten FFI shim keeps the
/// FFI-singleton (a `thread_local` `Option<RenderState>`) so the `extern "C"`
/// entry points can reach it without a handle; a native driver owns the value
/// directly.
pub struct RenderState {
    coverage: crate::render::coverage::CoverageRasterizer,
    ctx: gpu::DirectContext,
    /// The on-screen surface (wraps the default framebuffer on web, an offscreen
    /// render target on a native bench).
    screen: Surface,
    pool: ShapesPool,
    grid: TileGrid,
    modifiers: Modifiers,
    /// Overlay changes whose reverse instance consumers need one batched invalidation.
    pending_modifier_ids: std::collections::HashSet<u32>,
    #[cfg(test)]
    variant_invalidation_counts_for_test: (u64, u64),
    /// Per-tile GPU textures (each slot is its own offscreen Surface).
    textures: TexturePool<Surface>,
    /// The device factor (`scale × dpr`) each cached tile was BAKED at. A tile's
    /// pixels + its `(col,row)` coordinate are produced by `paint_tile` at this
    /// factor, so the stale-scale blit reconstructs the tile's WORLD rect from it
    /// (`world = tile × TILE_SIZE / bake_factor`) and re-projects to the CURRENT
    /// viewport, letting a tile baked at one scale show, stretched, at any
    /// current scale until a fresh re-bake lands. Kept in lockstep with
    /// `textures`: written in `paint_one_tile`, pruned to the pool's live keys
    /// after each frame.
    bake_factors: std::collections::HashMap<Tile, f32>,
    /// Live tiles whose paint reduced edge antialiasing during interaction.
    fast_baked_tiles: std::collections::HashSet<Tile>,
    /// CONTENT-STALENESS detection (the drag-trail / "weird trails" diagnostic). For
    /// each cached BAKE tile, a fingerprint of the node-set + their EFFECTIVE geometry
    /// that was PAINTED into it. Recomputed at blit time and compared: a mismatch =
    /// the tile shows STALE CONTENT (a node moved / changed in its region but the tile
    /// was never re-baked → a trail / smear that lingers until something else dirties
    /// it). Kept in lockstep with `bake_factors` / `textures`.
    tile_content_versions: std::collections::HashMap<Tile, u64>,
    /// PREVIOUS bake generations' tile snapshots, retained across zoom settles so
    /// the re-bake at the new bake factor is never blank (the coverage-aware retain,
    /// see `retained_tiles`). Each generation is taken in `start_settle_retile`
    /// BEFORE the `bake_scale` bump (Skia copy-on-write: the live surface is still
    /// overwritten in place), blitted UNDER the fresh tiles in `blit_visible`, and
    /// drained per-frame once a tile's world region is covered by something newer.
    /// EMPTY at rest, so it never affects a static (golden) frame.
    retained_prev: retained_tiles::RetainedTiles<Image>,
    #[cfg(desktop_zoom_preview)]
    zoom_preview: zoom_preview::ZoomPreview,
    #[cfg(desktop_zoom_preview)]
    zoom_overview_leases: zoom_preview::OverviewLeases,
    viewport: Viewport,
    #[cfg(all(feature = "native-driver", not(target_os = "emscripten")))]
    viewport_intent: (u64, u64),
    #[cfg(all(feature = "native-driver", not(target_os = "emscripten")))]
    viewport_event_ms: Option<f64>,
    /// The current quantized zoom band of the LIVE viewport scale. Bumped every
    /// `set_viewport`; it no longer triggers a synchronous reindex (see the
    /// debounce model on `set_viewport` / `render`).
    zoom_step: usize,
    /// DEBOUNCE STATE: the zoom-settle re-tiling machine. The grid + textures are
    /// rebuilt at the new zoom band ONLY when the scale has stopped changing for a
    /// few frames, never on a mid-gesture band crossing. During an active sweep the
    /// blit just stretches the cached `baked_step` tiles to the continuous scale.
    ///
    /// `last_render_scale`: the live scale at the previous `render()` frame. The
    /// settle is RENDER-driven: a zoom gesture ends when its viewport EVENTS stop, so
    /// an event-driven counter would freeze the moment the gesture released; the
    /// re-tile AND the snapshot/effect re-bakes would then never fire until a later
    /// pan. Counting stable RENDER frames instead lets the view settle after a zoom
    /// with no further viewport events (the loop is held awake by `retile_owed`).
    last_render_scale: Option<f32>,
    /// Live-scale motion sampled once per `render()` vs `last_render_scale`: the
    /// event-independent zoom settle (`SETTLE_FRAMES` ticks or the quiet time).
    zoom_motion: settle::MotionSettle,
    /// The live scale of the previous `render()` frame, and its motion: ANY change counts.
    /// `zoom_motion` tolerates a slow drift, and a slow pinch is no more than that. A new
    /// scene starts without a sample, as `last_render_scale` does.
    drawn_scale: Option<f32>,
    scale_motion: settle::MotionSettle,
    /// Whether the scale has held still, computed with `zoom_settled`. Only then is the
    /// camera held on device pixels and the last fraction of a percent baked again.
    scale_rests: bool,
    /// How every motion channel measures rest: render ticks (the default, a host
    /// rendering in step with its input) or a quiet time (`set_settle_quiet_ms`,
    /// a host whose loop renders on its own thread and wakes at `settle_due_ms`).
    settle_clock: settle::SettleClock,
    /// Whether the zoom counts as SETTLED this frame: computed ONCE at the top of
    /// `render` from the frame count and the quiet time, and read by everything
    /// that gates on it (the settle re-tile, the snapshot / effect pre-passes).
    zoom_settled: bool,
    /// The zoom-ladder step the grid is CURRENTLY indexed + baked at. On a settled
    /// zoom where `zoom_step != baked_step`, `render` advances this to the live
    /// `zoom_step`: the settle re-tile bumps `bake_scale`, it does NOT rebuild the
    /// grid (the index is scale-invariant).
    baked_step: usize,
    /// The EXACT scale the grid is currently INDEXED at + every cached tile is
    /// BAKED at: the single tile-space anchor (the "bake scale"). It is held
    /// STABLE across a continuous zoom sweep: `set_viewport` moves the live
    /// `viewport.scale` every frame, but the grid stays indexed at `bake_scale`
    /// until the zoom SETTLES into a new band (or a BULK delta lands), at which
    /// point the settle reindex advances `bake_scale` to the new live scale.
    ///
    /// LOAD-BEARING (high-zoom culling fix): the schedule's visible-tile range,
    /// the per-tile paint transform, the grid's tile assignment, and the eviction
    /// center MUST all be computed at THIS scale, never the live continuous
    /// `viewport.scale`. If the schedule/paint used the live scale while the grid
    /// sat at `bake_scale`, a freshly-scheduled live-factor tile would look up an
    /// EMPTY bucket in the bake-factor grid and paint nothing: in-view content
    /// disappears at any zoom that hasn't settled. Only the COMPOSE blit consumes
    /// the live scale: it projects each baked tile's world rect to the current
    /// device rect, stretching the stable bake-scale tiles to the continuous zoom.
    bake_scale: f32,
    /// The pan as it was last pushed; at rest `viewport` holds it on device pixels.
    pushed_pan: (f32, f32),
    /// Ids currently indexed in the grid. Lets a re-index detect REMOVALS (an id
    /// that was tracked but is no longer in the pool) so its vacated tiles get
    /// dirtied: the grid has no id iterator of its own.
    tracked_ids: std::collections::HashSet<u32>,
    /// A continuation `PendingTiles` carried across `Partial` frames. `None` when
    /// the last frame returned `Full` (the next frame rebuilds the schedule).
    pending: Option<PendingTiles>,
    /// Cached BAKE tiles to re-bake in place, with the bake factor each was
    /// marked under. Kept in bake space: routing a bake tile through the
    /// canonical index dirtied every canonical cell it covers, which at a far
    /// zoom is ~10k cells per tile, only for the schedule to map them back.
    rebake_tiles: std::collections::HashMap<Tile, f32>,
    /// Registered image assets (C.5). Bytes arrive via `register_asset` on the
    /// separate asset channel; the `render()` pre-pass lazily decodes any
    /// referenced-but-undecoded entry before the tile walk.
    assets: AssetStore,
    /// Decodes and resamples image sources off the render thread.
    raster_prep: raster_prep::RasterPrep,
    /// BUDGETED SNAPSHOT POOL (8d.3): the ONE `makeImageSnapshot` cache. Effects
    /// bake INTO tiles since audit BLOK 4 / P4 (no per-leaf snapshots), so the one
    /// consumer is `SnapshotKey::Variant`: `snapshot_referenced_variants` bakes
    /// each referenced VARIANT subtree ONCE (keyed by variant id + step), SHARED
    /// across every instance of it; the paint walk blits it per instance.
    ///
    /// `apply_deltas` invalidates a touched variant snapshot (content change);
    /// a zoom-step crossing re-bakes (the step is part of the key) so a zoomed-in
    /// instance is SHARP. Wired into `vram_report` + 8b.2 cross-pool eviction
    /// (instances at the `ColdInstances` slot).
    snapshot_pool: SnapshotPool,
    /// Translation-only gesture promoted to the compose pass. The resident tile
    /// textures remain in committed scene space; compose projects them with this
    /// extra world-space offset. This is transient gesture state, cleared by
    /// `clean_modifiers` and never retained by the snapshot cache.
    compositor_translation: Option<(f32, f32)>,
    /// Partial-root shared translation painted as one viewport-sized scene pass.
    /// The committed tile cache stays untouched, so a frame can never combine
    /// old and new positions from independently completed tiles.
    direct_modifier_paint: bool,
    scene_presentation: scene_presentation::ScenePresentation,
    /// Tiles on screen held at their pre-reveal pixels until a revealed
    /// subtree's tiles are all baked (`reveal_hold`).
    reveal_hold: reveal_hold::RevealHold,
    /// Tiles on screen held at the previous generation's pixels after a
    /// settle while the images they draw get their new texture (`image_hold`).
    image_hold: image_hold::ImageHold,
    /// Parts of image sources draws want sharper than they have
    /// (`image_detail`), until prepared.
    image_detail_wants: image_detail::DetailWants,
    scene_reveal_region: scene_reveal::SceneRevealRegion,
    /// One-entry cache owned by this renderer: an ordered, viewport-pruned direct
    /// paint plan retained for one translation gesture. Valid only for its exact
    /// scene/grid/selection/viewport key. Scalar pointer updates reuse it; group
    /// replacement, fallback, gesture end, or owner drop releases it. Capacity is
    /// fixed at one, so an invalid key replaces rather than grows retained memory.
    direct_paint_plan: Option<compose::DirectPaintPlan>,
    translated_subtrees: translation_membership::TranslatedSubtrees,
    /// Whether the current modifier set has already been rasterized into live
    /// tiles. Prevents switching mid-gesture from live pixels to a compositor
    /// projection whose source tiles are no longer the committed scene.
    modifier_tiles_live: bool,
    /// Membership/value change pending for the shared translation group. Kept
    /// separate from per-id pending state so steady pointer frames stay O(1).
    modifier_group_changed: bool,
    /// The active compositor projection came from the stable shared group, so a
    /// scalar update can refresh it without rescanning root membership.
    compositor_uses_group: bool,
    /// The production text font registry (D14). Seeded with bundled defaults at
    /// init; app fonts pushed via `register_font` on a SEPARATE channel (bytes
    /// never travel in the scene delta: only a per-run font_id does).
    fonts: FontResourceStore,
    /// PER-NODE LAID-OUT TEXT CACHE (B.1): the SPEED MECHANISM. The `render()`
    /// pre-pass `layout_text_nodes` lays out each `Kind::Text` node ONCE, keyed
    /// by node id, re-laying-out only when the node's text-input stamp (`version_of`)
    /// or layout box width changes; the per-tile paint walk reads it read-only
    /// and never lays out. Holds Skia `Paragraph` handles → render-side only.
    text_layout: TextLayoutCache,
    variant_bounds: std::cell::RefCell<providers::VariantBounds>,
    /// Bounded reuse outside the active paint working set; see retained_text.
    retained_text_layout: retained_text::RetainedTextLayouts,
    /// Effective occurrence paragraphs prepared by the current ResourceNeeds
    /// generation. Exact source/revision/geometry/stroke keys are shared with
    /// paint and pinned export; live ownership and readiness stay in the plan.
    text_override_layout: OverrideTextLayoutCache,
    /// Immutable definitions live with this resource owner/context, across node bulk resets.
    animation_player: crate::render::animations::player::AnimationPlayer,
    animation_instances_pending: bool,
    growth_inputs_pending: bool,
    /// The time this frame samples every animation at (clips, transitions,
    /// fades, frame growth): its render start, or when the host can predict
    /// it, the moment its pixels reach the screen.
    animation_frame_ms: f64,
    /// The host's prediction of how long after render start the next frame
    /// is shown; consumed by that frame.
    animation_present_lead_ms: Option<f64>,
    /// The last animation time sampled with a lead. A frame that loses the
    /// prediction holds this instead of sampling an earlier moment.
    animation_time_floor_ms: Option<f64>,
    animation_frame_start_ms: f64,
    pub(crate) animation_clips:
        std::collections::HashMap<u32, crate::render::animations::AnimationClip>,
    /// PRODUCTION phase-7 chrome mirror (7a.2): the decoded editor chrome
    /// (selection + handles, snap guides, marquee, hover, container labels,
    /// remote cursors), pushed each frame via `set_chrome`. Skia-free: the 7a.3
    /// chrome pass projects + draws it as a screen-space pass. `Default` = empty
    /// chrome (nothing to draw).
    chrome: ChromeState,
    /// PRODUCTION canvas-background mirror (9b.5): the document's
    /// `canvasBackground` (page color + dot/grid color + pattern), pushed via
    /// `set_background`. Drives the screen-space background pass inside
    /// `blit_visible`: the page color clear + the dot grid, painted BEHIND the
    /// content tiles (the pixel grid is a separate OVER-content overlay pass).
    /// Empty until the host supplies the product-owned value through
    /// `set_background`; hosts must not render before then.
    background: BackgroundSlot,
    /// VRAM BUDGET (phase 8b.1): the absolute GPU-memory byte ceiling this state
    /// holds itself to, plus the derived Skia-limit + tile-pool sub-budget. Set
    /// at construction (the web shim passes the web default, the native bench
    /// overrides). The Skia-LRU backstop (`set_resource_cache_limit`) is applied
    /// in `new`; the tile pool is built from `budget.tile_pool_bytes()`. The
    /// budget GATE asserts `vram_report().resource_bytes ≤ budget.cap_bytes()`.
    effect_executor: Option<Box<dyn crate::render::effects::executor::EffectExecutor>>,
    budget: VramBudget,
    reference_budget: VramBudget,
    /// The budget the resource owner last set; `budget` is it, or less while
    /// the system is short of memory (`memory_pressure`).
    requested_budget: VramBudget,
    memory_pressure: bool,
    resource_owner_generation: u64,
    resource_budget_revision: u64,
    /// MONOTONIC FRAME COUNTER (phase 8b.2): bumped once per `render()`. The LRU
    /// timestamp on every cache entry: an asset/instance referenced by a visible
    /// node this frame stamps its `last_used` to this value, so cross-pool
    /// eviction can shed the coldest (oldest `last_used`) off-screen entries
    /// first. Wraps at `u64::MAX` (~unreachable: 2^64 frames).
    frame_counter: u64,
    /// The per-pool `EvictionReport` from the most recent frame's cross-pool
    /// eviction (phase 8b.2). Pure observability: read by the forced-eviction
    /// test to assert the priority ORDER (cold tiles/instances/images shed before
    /// near-statics, and instances/images before any visible tile). Default
    /// (all-zero) on a frame that stayed under the soft target.
    last_eviction: EvictionReport,
    /// DEFERRED SNAPSHOT BAKES (BUG#5 follow-up). Node/variant ids whose effect-leaf /
    /// variant snapshot bake the per-frame `MAX_SNAPSHOT_BAKES_PER_FRAME` budget pushed
    /// past THIS frame (the settle-storm spreader). Collected by the two pre-passes;
    /// `render` reads only whether it is NON-EMPTY after paint and, if so, reports the
    /// frame `Partial` so the render-on-demand loop stays awake to drain the bakes over
    /// the next frames. The tiles are NOT re-dirtied (they were painted live this frame
    /// (correct, just cache-less) and re-rastering giant settled-zoom tiles would
    /// cost as much as the storm we're spreading). Empty on a frame that baked
    /// everything within budget (the common case). The ids are retained (rather than a
    /// bare count) so a future targeted re-raster could consume them if needed.
    deferred_bake_ids: Vec<u32>,
    /// BLOK 3.1: text nodes whose (re)layout the per-frame budget pushed past
    /// this frame. Membership means "tiles may hold a TEXTLESS bake". When the
    /// node finally lays out, its tile range is re-dirtied. Pruned with the
    /// visible working set alongside `text_layout`.
    deferred_text_ids: std::collections::HashSet<u32>,
    /// Hidden text nodes a scene delta added or changed, to lay out ahead of
    /// their reveal (`prelayout_staged_text`). Ids are checked when taken:
    /// one removed, revealed or already laid out is dropped.
    staged_text: text_nodes::StagedText,
    /// Authored content/geometry epoch, advanced by deltas and modifiers.
    /// Resource-driven grid changes and bake scale are separate hash inputs.
    content_epoch: u64,
    /// Diagnostic memo owned by the same lifetime as a cached tile. Its owner
    /// validates content epoch, grid membership and the tile's actual factor.
    content_hash_cache: staleness::ContentHashCache,
    /// TEST-ONLY observability for the 3.3 gate: content hashes actually
    /// recomputed (cache misses) during the LAST `count_content_staleness` run.
    pub(super) content_hash_recomputes_last: u32,
    /// HELD LOD FLAGS (8c.1). Updated once per `render()` from the viewport scale
    /// WITH per-threshold hysteresis (`next_lod_flags`), so the paint walk + the
    /// chrome label pass read STABLE flags: a scale jittering at a threshold
    /// holds the prior flag instead of flipping every frame. Tile textures are
    /// invalidated only when tile content changes (currently shadow detail);
    /// label visibility is composed in chrome and text glyphs have no LOD cull.
    /// Seeded `lod_flags_for` at
    /// construction (no hysteresis on the first read), as `LodSystem` does in TS.
    lod_flags: LodFlags,
    /// INTERACTION FAST-MODE: PRESENCE latch (B1). Set TRUE by `set_modifier*` (a
    /// presence drag/resize/rotate/corner overlay): the user is ACTIVELY
    /// transforming a node, the legitimate fast-mode case. `render()` reads +
    /// clears it: a presence-latched frame engages fast-mode IMMEDIATELY (no
    /// magnitude / sustain gate), since a transform gesture is unambiguous intent.
    fast_presence_this_frame: bool,
    /// CLEAN is an explicit terminal presence event for the next frame. Cleanup
    /// reindexing can raise the ordinary presence latch before quality selection;
    /// this flag prevents that work from restarting a gesture that already ended.
    /// A subsequent successful modifier setter cancels the terminal event.
    fast_presence_ended_this_frame: bool,
    /// INTERACTION FAST-MODE: VIEWPORT motion latch (B1, flicker fix). Set TRUE by
    /// `set_viewport` ONLY when the pan OR zoom delta this frame is SIGNIFICANT
    /// (`FAST_MODE_PAN_DEVICE_PX` / `FAST_MODE_ZOOM_RATIO`): a tiny nudge (1px pan,
    /// a hair of zoom) does NOT set it. `render()` reads + clears it and feeds the
    /// SUSTAIN counter below; this gate is why blur/shadow no longer pop out on the
    /// slightest pan/zoom (the 64 `saveLayers` flips the profiler caught).
    fast_viewport_motion_this_frame: bool,
    /// Consecutive `render()` frames of SIGNIFICANT viewport motion (the sustain /
    /// hysteresis counter, B1 flicker fix). Reaches
    /// `FAST_MODE_VIEWPORT_SUSTAIN_FRAMES` → a continuous pan/zoom SWEEP is in
    /// flight, so viewport fast-mode engages (preserving ARCH-2's heavy-zoom jank
    /// fix). A single jittery frame of motion never reaches it, so brief
    /// interactions keep full fidelity. Reset to 0 on any motion-free frame.
    fast_viewport_motion_frames: u32,
    /// Presence inactivity keeps the inferred settle window for callers that
    /// stop writing without CLEAN. CLEAN ends this channel immediately.
    presence_motion: settle::MotionSettle,
    /// Viewport inactivity has its own settle window, so ending a node gesture
    /// cannot end an independent sustained pan/zoom gesture.
    viewport_motion: settle::MotionSettle,
    /// EXPLICIT fast-mode override from the TS shell (`set_fast_mode`). `Some(true)`
    /// forces fast-mode on, `Some(false)` forces it off, `None` (the default) lets
    /// the internal motion detector decide. The shell uses this to drive fast-mode
    /// directly off its own gesture lifecycle (pointerdown→up) when it prefers an
    /// explicit signal over the core's inferred one; left `None`, the core's
    /// pan/zoom/presence detector is fully self-driving.
    fast_mode_override: Option<bool>,
    /// `interacting` from the PREVIOUS `render()` frame (B1): the first frame at rest
    /// is the one that finds it still set (`tiles::restore_edges`).
    was_interacting: bool,
    /// What composing and submitting a frame has recently cost (ms). Tile paint
    /// stops this much before the frame deadline, so the frame, compose
    /// included, ends inside its budget instead of a refresh late.
    compose_reserve: ComposeReserve,
    /// What tiles and uploads have recently cost, and whether the last frame
    /// owed tiles it did not paint (`frame_admission`).
    admission: FrameAdmission,
    /// TEST-ONLY mirror of the LAST frame's `interacting` (fast-mode) decision (B1).
    /// Lets a native test assert the engage-gating logic directly: robust against
    /// tile-cache raster timing (the `save_layers` tally is only nonzero on frames
    /// that actually re-rasterize, which a cached-at-rest tile does not). Updated
    /// once per `render()` right after `interacting` is computed.
    last_interacting_for_test: bool,
    /// DEV-TOOLS tile debug overlay (off by default). When on, `render` draws each
    /// cached tile's projected boundary on top of the composited scene, tinted by
    /// state (current-factor vs stale-factor blit), so a misplaced / ghost / stale
    /// tile is visible directly on the canvas. Toggled from the profiler.
    debug_tiles: bool,
    /// MARGIN-BLEED EFFECT SCRATCH (stage A1, infra). Reused 1×1 and 2×2 GPU
    /// surfaces per finite bleed bucket. Effects paint the tile region plus its
    /// surrounding margin, so an edge-touching blur samples real neighboring
    /// content; the center cells are copied into the ordinary tile cache. A
    /// complete 2×2 scheduler group shares one walk and one filter evaluation
    /// across its internal edges. Bucket 0 paints directly and allocates no
    /// scratch. The finite arrays bound memory, and dropping `RenderState` on a
    /// true context reinitialization releases every surface.
    bleed_scratches: BleedScratches,
    /// One bounded continuation for a 2×2 effect region whose ordered paint walk
    /// exceeded the per-frame filter budget. Its pixels stay private in the
    /// owner-scoped bleed scratch until the final slice publishes all four tiles.
    inflight_metatile: Option<compose::InflightMetatile>,
    /// PHANTOM-PIXEL PROBE (general correctness detector, opt-in). When `true`,
    /// each at-rest frame re-bakes every visible cached tile FRESH into
    /// `phantom_temp` (a clean 512² surface) and diffs it against the resident
    /// tile texture; the mismatched-pixel total is `FrameMetrics.phantom_pixels`.
    /// Catches any "content on screen a clean render wouldn't produce" (trails,
    /// ghosts, stale residue) that the scene/scale/content-hash metrics miss
    /// (they compare scene-to-stamp; this compares PIXELS). Off by default
    /// (the readback is costly); the profiler toggles it like `debug_tiles`.
    phantom_check: bool,
    /// Lazily-allocated clean 512² scratch for the phantom probe's fresh re-bake
    /// (the diff baseline). `None` until the first enabled check; recreated with
    /// the whole `RenderState` on a context-loss reinit.
    phantom_temp: Option<Surface>,
    /// B.1a VARIANT-REFS CACHE: `variant_id → sorted referenced component-property
    /// def-ids` (`collect_referenced_defids`). This is a purely STRUCTURAL property
    /// of each variant subtree. It changes ONLY on a delta (a node added/removed or
    /// a `componentPropertyRefs` edit), never on a pan/zoom. The variant-snapshot
    /// pre-pass recomputes it lazily gated on `variant_refs_dirty`, so a continuous
    /// zoom sweep (no deltas) reuses it and pays ZERO per-variant subtree walks on
    /// the interaction-hot path (was O(Σ variant-subtree) EVERY frame).
    resource_needs: resource_needs::ResourceNeeds,
    instance_groups: Option<std::sync::Arc<snapshot_variants::InstanceGroups>>,
    variant_facts: std::collections::HashMap<u32, snapshot_variants::VariantFacts>,
    /// Set TRUE by `apply_deltas` (any scene mutation may change a variant subtree's
    /// referenced defs); cleared after the snapshot pre-pass rebuilds `variant_refs`.
    /// Starts TRUE so the first pass computes the cache.
    variant_refs_dirty: bool,
    /// Canonical id owner for queued, active, and unconsumed terminal exports.
    export_queue: export::queue::ExportQueue<export::ExportJob>,
    /// Persistent vector-PDF work, driven by the same host pump as raster export.
    pdf_export_queue: export::PdfExportQueue,
    /// Agent-written SkSL programs: compiled definitions, per-node state
    /// buffers and diagnostics. Its GPU-backed state belongs to this context,
    /// so it is dropped and rebuilt with the state on a context restore
    /// (`reinit_gl` replaces the whole `RenderState`), after which the host
    /// re-registers every definition.
    programs: crate::render::programs::ProgramStore,
    /// Program wire id → the nodes painting with it, following the scene
    /// mirror, so a definition registered or replaced after its usages
    /// repaints exactly those nodes.
    program_users: crate::render::programs::ProgramUsers,
    /// Every tile of a program frame samples the same time and state generation.
    /// Unfinished raster work carries that generation into the next render.
    /// Camera settling can request another render after the program frame is done.
    program_frame_id: u64,
    /// Whether the logical frame `program_frame_id` is still being painted.
    program_frame_open: bool,
    /// The program frame clock's zero, in the injected `Clock`'s milliseconds:
    /// taken at the first logical frame, so `time` is seconds since then.
    program_clock_epoch_ms: Option<f64>,
    /// `time` of the current logical frame (every tile of it reads this one).
    program_time_s: f32,
    /// The host paused program animation (`set_programs_paused`): every
    /// program draws its first frame (time 0, no pointer, a stateful fill's
    /// first state) and nothing repaints on its own.
    programs_paused: bool,
    /// Animating program nodes on screen at the start of the current logical
    /// frame (see `program_live_visible` in `crate::metrics`). Non-zero keeps
    /// `needs_animation_frame` true.
    program_live_visible: u32,
    /// Pointer-reading program nodes on screen at the start of the current
    /// logical frame (see `program_pointer_live_visible` in `crate::metrics`).
    /// Non-zero makes a pointer change ask for a frame.
    program_pointer_live_visible: u32,
    /// Something that can change what is on screen was applied after
    /// `program_pointer_live_visible` was counted (see
    /// `program_pointer_maybe_live`). Starts set: nothing has been counted.
    program_pointer_unsettled: bool,
    /// The pointer as the host last published it (`set_program_pointer`).
    program_pointer_input: crate::render::programs::ProgramPointer,
    /// The pointer the current logical frame samples, and the one the frame
    /// before it sampled: every tile of a frame reads this one pair.
    program_pointer_frame: crate::render::programs::ProgramPointerFrame,
    /// `ProgramStore::compile_count` the last frame reported, so each frame
    /// reports only the compiles since.
    program_compiles_reported: u64,
    /// Per program-effect node, the content stamp its bake was made against
    /// is compared with (`program_effects`): bumped when anything in its
    /// subtree is re-projected.
    program_effect_stamps: std::collections::HashMap<u32, u64>,
    /// The counter those stamps are drawn from.
    program_effect_epoch: u64,
    /// Program-effect nodes that are live this logical frame (their effect, or
    /// a live program under them, changes on its own): baked every frame.
    program_live_hosts: std::collections::HashSet<u32>,
    live_drawer_plans: live_drawers::LiveDrawerPlans,
    /// Per program-effect node, the node-local extent it paints, measured at
    /// the content stamp it was measured for.
    program_effect_extents: std::collections::HashMap<u32, (u64, skia_safe::Rect)>,
    /// Bumped on every scene re-projection: the validity of on-demand
    /// occurrence bakes (`program_effect_occurrences`).
    projection_epoch: u64,
    /// On-demand program-effect bakes of occurrences the pre-pass does not
    /// bake, kept across renders while `projection_epoch` and the logical
    /// frame hold.
    program_effect_occurrences: std::cell::RefCell<crate::render::programs::OccurrenceBakes>,
    /// Program-effect nodes whose CONTENT draws a live program this logical
    /// frame: on-demand bakes of their occurrences are keyed by the frame.
    program_live_content: std::collections::HashSet<u32>,
    /// The program-effect bakes of the current render's pre-pass, for every
    /// paint of the render (tiles, direct scene, release raster).
    program_effect_frame_bakes:
        std::collections::HashMap<u32, crate::render::programs::EffectContent>,
    /// A paint outside the tile pass (a variant snapshot, the direct scene,
    /// the release raster) left an effect occurrence for a later render: the
    /// frame is `Partial`.
    program_effect_compose_deferred: bool,
}

impl RenderState {
    /// Construct a `RenderState` over an already-created Skia GPU context + target
    /// surface, with the DEFAULT (web/desktop) VRAM budget. The CALLER owns
    /// context/surface creation (the platform-specific part): the web shim wraps
    /// the JS WebGL2 context; a native bench builds a Metal context + offscreen
    /// render target. The viewport's `surface_w/h` should match the surface's
    /// device dimensions. To gate against a different ceiling (the iPad target,
    /// or a bench-chosen cap), use [`RenderState::with_budget`].
    pub fn new(ctx: gpu::DirectContext, screen: Surface, viewport: Viewport) -> Self {
        Self::with_budget(ctx, screen, viewport, VramBudget::default())
    }

    /// Construct a `RenderState` with an EXPLICIT VRAM budget (phase 8b.1). The
    /// budget drives two things at construction:
    ///   * the Skia-LRU BACKSTOP: `ctx.set_resource_cache_limit(cap − headroom)`
    ///     so Skia purges the textures IT owns (tiles, instance snapshots,
    ///     decoded images, text atlases) before the absolute byte ceiling, the
    ///     guarantee we never OOM. NOTE: Skia's LRU is age-based and does NOT
    ///     honor app cross-pool priority (text > image > instance > tile). That
    ///     explicit eviction is 8b.2; this backstop only enforces the cap.
    ///   * the tile-pool SUB-budget: the tile texture pool is built from
    ///     `budget.tile_pool_bytes()` (≤50% of the cap), so on a tighter (iPad)
    ///     cap the tile pool shrinks and can't crowd out the other pools.
    pub fn with_budget(
        mut ctx: gpu::DirectContext,
        screen: Surface,
        viewport: Viewport,
        budget: VramBudget,
    ) -> Self {
        // SKIA-LIMIT BACKSTOP. Cap the resource cache below the absolute ceiling
        // so Skia's own LRU keeps total VRAM under budget under pressure. This is
        // the OOM guard, not the policy; see the doc comment above.
        ctx.set_resource_cache_limit(budget.skia_cache_limit_bytes());

        // GANESH SHADER WARM-UP (8f.1). Draw a tiny offscreen frame of the common
        // shape families NOW, at construction, so Ganesh JIT-compiles their GPU
        // programs during load (off the loading screen) instead of during the
        // user's first pan/zoom/edit (20–200 ms/shader of jank at the worst
        // moment, esp. WebGL). Draws to a throwaway scratch surface only: the
        // real screen + the first real frame are untouched (proven byte-identical
        // by a golden test). The bundled `FontStore` supplies the glyph warm draw;
        // it is then moved into `fonts` below (no second construction). Best-effort
        // + safe: tiny draws, run once, never per frame, never aborts init.
        let pin_registry = PinRegistry::new();
        let fonts = FontResourceStore::with_bundled(pin_registry.clone());
        crate::render::warmup::warm_up_shaders(&mut ctx, &fonts);

        RenderState {
            coverage: crate::render::coverage::CoverageRasterizer::default(),
            ctx,
            screen,
            pool: ShapesPool::with_pin_registry(pin_registry.clone()),
            grid: TileGrid::new(),
            modifiers: Modifiers::new(),
            pending_modifier_ids: std::collections::HashSet::new(),
            #[cfg(test)]
            variant_invalidation_counts_for_test: (0, 0),
            // The tile pool's byte sub-budget is DERIVED from the global cap
            // (≤50%, ≤ the tuned 128 MiB, ≤ 64 MiB on mobile) rather than a fixed
            // 128 MiB independent of it. Keeps the existing farthest-from-view
            // eviction, just within a cap that scales with the target.
            textures: TexturePool::with_budget_bytes(budget.tile_pool_bytes()),
            bake_factors: std::collections::HashMap::new(),
            fast_baked_tiles: std::collections::HashSet::new(),
            tile_content_versions: std::collections::HashMap::new(),
            retained_prev: Default::default(),
            #[cfg(desktop_zoom_preview)]
            zoom_preview: Default::default(),
            #[cfg(desktop_zoom_preview)]
            zoom_overview_leases: Default::default(),
            zoom_step: zoom_step(viewport.scale),
            // An incremental scene can paint at the supplied viewport before
            // the first render. A replacement BULK discards this baseline.
            last_render_scale: Some(viewport.scale),
            zoom_motion: settle::MotionSettle::at_rest(),
            drawn_scale: Some(viewport.scale),
            scale_motion: settle::MotionSettle::at_rest(),
            scale_rests: true,
            settle_clock: settle::SettleClock::Ticks,
            zoom_settled: true,
            baked_step: zoom_step(viewport.scale),
            // The grid is indexed at the initial viewport scale on the first
            // `apply_deltas` (BULK), so seed the bake anchor to match. It only
            // moves on a settle reindex / BULK thereafter.
            bake_scale: viewport.scale,
            pushed_pan: (viewport.tx, viewport.ty),
            tracked_ids: std::collections::HashSet::new(),
            viewport,
            #[cfg(all(feature = "native-driver", not(target_os = "emscripten")))]
            viewport_intent: (0, 0),
            #[cfg(all(feature = "native-driver", not(target_os = "emscripten")))]
            viewport_event_ms: None,
            pending: None,
            rebake_tiles: std::collections::HashMap::new(),
            assets: AssetStore::with_pin_registry(pin_registry),
            raster_prep: {
                let mut prep = raster_prep::RasterPrep::new();
                prep.set_byte_limit(budget.cpu_decoded_limit_bytes());
                prep
            },
            snapshot_pool: SnapshotPool::new(),
            compositor_translation: None,
            direct_modifier_paint: false,
            scene_presentation: Default::default(),
            reveal_hold: Default::default(),
            image_hold: Default::default(),
            image_detail_wants: Default::default(),
            scene_reveal_region: Default::default(),
            direct_paint_plan: None,
            translated_subtrees: Default::default(),
            modifier_tiles_live: false,
            modifier_group_changed: false,
            compositor_uses_group: false,
            // The warm-up's bundled store, reused (it warmed the glyph shader).
            fonts,
            text_layout: TextLayoutCache::new(),
            variant_bounds: Default::default(),
            retained_text_layout: Default::default(),
            text_override_layout: OverrideTextLayoutCache::new(),
            animation_player: Default::default(),
            animation_instances_pending: false,
            growth_inputs_pending: false,
            animation_frame_ms: 0.,
            animation_present_lead_ms: None,
            animation_time_floor_ms: None,
            animation_frame_start_ms: 0.,
            animation_clips: std::collections::HashMap::new(),
            chrome: ChromeState::default(),
            background: BackgroundSlot::default(),
            effect_executor: None,
            budget,
            reference_budget: budget,
            requested_budget: budget,
            memory_pressure: false,
            resource_owner_generation: 0,
            resource_budget_revision: 0,
            frame_counter: 0,
            deferred_bake_ids: Vec::new(),
            deferred_text_ids: std::collections::HashSet::new(),
            staged_text: Default::default(),
            content_epoch: 0,
            content_hash_cache: staleness::ContentHashCache::default(),
            content_hash_recomputes_last: 0,
            last_eviction: EvictionReport::default(),
            // Seed from the initial viewport with NO hysteresis (the first read),
            // so the first frame's tiles bake against the correct LOD, e.g. a
            // restored far-zoom-out viewport. Mirrors LodSystem.init in TS.
            lod_flags: lod_flags_for(viewport.scale),
            // INTERACTION FAST-MODE (B1): start at rest (no motion, fully idle), so
            // the first frame bakes at full fidelity. No explicit shell override.
            fast_presence_this_frame: false,
            fast_presence_ended_this_frame: false,
            fast_viewport_motion_this_frame: false,
            fast_viewport_motion_frames: 0,
            presence_motion: settle::MotionSettle::at_rest(),
            viewport_motion: settle::MotionSettle::at_rest(),
            fast_mode_override: None,
            was_interacting: false,
            compose_reserve: ComposeReserve::default(),
            admission: FrameAdmission::default(),
            last_interacting_for_test: false,
            debug_tiles: false,
            bleed_scratches: BleedScratches::default(),
            inflight_metatile: None,
            phantom_check: false,
            phantom_temp: None,
            resource_needs: resource_needs::ResourceNeeds::default(),
            instance_groups: None,
            variant_facts: std::collections::HashMap::new(),
            variant_refs_dirty: true,
            export_queue: export::queue::ExportQueue::new(),
            pdf_export_queue: export::PdfExportQueue::new(),
            programs: crate::render::programs::ProgramStore::default(),
            program_users: crate::render::programs::ProgramUsers::default(),
            program_frame_id: 0,
            program_frame_open: false,
            program_clock_epoch_ms: None,
            program_time_s: 0.0,
            programs_paused: false,
            program_live_visible: 0,
            program_pointer_live_visible: 0,
            program_pointer_unsettled: true,
            program_pointer_input: crate::render::programs::ProgramPointer::default(),
            program_pointer_frame: crate::render::programs::ProgramPointerFrame::default(),
            program_compiles_reported: 0,
            program_effect_stamps: std::collections::HashMap::new(),
            program_effect_epoch: 0,
            program_live_hosts: std::collections::HashSet::new(),
            live_drawer_plans: Default::default(),
            program_effect_extents: std::collections::HashMap::new(),
            projection_epoch: 0,
            program_effect_occurrences: Default::default(),
            program_live_content: std::collections::HashSet::new(),
            program_effect_frame_bakes: std::collections::HashMap::new(),
            program_effect_compose_deferred: false,
        }
    }
}

const RETAINED_BLEED_BUCKETS: usize = 2;

/// Bounded bleed scratch pool. The two common margins keep their own surfaces;
/// wider blurs share one replaceable slot per region size so zooming through
/// large margins does not retain a surface for every visited zoom band. The
/// first use pays allocation; blur-free sessions allocate nothing. Ownership
/// stays with `RenderState`, so every surface drops with its renderer.
#[derive(Default)]
pub(super) struct BleedScratches {
    /// Slots 0/1 retain the common 64/128 margins; slot 2 replaces its surface
    /// whenever the requested margin changes. A slot carries its own size so a
    /// 512-margin surface cannot accidentally be reused for a 1024-margin bake.
    by_bucket: [Option<(i32, Surface)>; RETAINED_BLEED_BUCKETS + 1],
    groups_2x2: [Option<(i32, Surface)>; RETAINED_BLEED_BUCKETS + 1],
}

impl BleedScratches {
    fn slot(bucket: i32) -> Option<usize> {
        crate::render::bleed::BLEED_BUCKETS
            .iter()
            .position(|&b| b == bucket)
            .map(|index| index.min(RETAINED_BLEED_BUCKETS))
    }

    /// The scratch for `bucket` (one of `BLEED_BUCKETS`), allocating on first
    /// use. `None` on GPU alloc failure: the caller falls back to the direct
    /// tile bake (a possible faint blur seam beats a skipped tile).
    pub(super) fn get(
        &mut self,
        ctx: &mut gpu::DirectContext,
        bucket: i32,
    ) -> Option<&mut Surface> {
        let slot = Self::slot(bucket)?;
        if self.by_bucket[slot].as_ref().map(|(size, _)| *size) != Some(bucket) {
            let px = crate::render::bleed::bleed_surface_px(bucket);
            self.by_bucket[slot] =
                alloc_render_target(ctx, px, px).map(|surface| (bucket, surface));
        }
        self.by_bucket[slot].as_mut().map(|(_, surface)| surface)
    }

    pub(super) fn get_2x2(
        &mut self,
        ctx: &mut gpu::DirectContext,
        bucket: i32,
    ) -> Option<&mut Surface> {
        let slot = Self::slot(bucket)?;
        if self.groups_2x2[slot].as_ref().map(|(size, _)| *size) != Some(bucket) {
            let px = 2 * crate::tiles::grid::TILE_SIZE as i32 + 2 * bucket;
            self.groups_2x2[slot] =
                alloc_render_target(ctx, px, px).map(|surface| (bucket, surface));
        }
        self.groups_2x2[slot].as_mut().map(|(_, surface)| surface)
    }
}

/// Allocate a budgeted, top-left-origin RGBA8888-premul GPU render target of
/// `w × h` device px. `None` on a GPU allocation failure: every caller degrades
/// gracefully (the render thread never panics; the bleed scratch is the lone
/// `expect`, at construction). A FREE function by design, NOT a `&self` method:
/// the snapshot / tile bake callers invoke it inside a `get_or_bake` closure that
/// has already split `ctx` off `self`, so a method would re-borrow the rest of
/// `self` and collide with the live `snapshot_pool` borrow.
pub(crate) fn alloc_render_target(ctx: &mut gpu::DirectContext, w: i32, h: i32) -> Option<Surface> {
    #[cfg(debug_assertions)]
    let _diagnostic_scope = crate::diagnostics::functions::Scope::enter(
        crate::diagnostics::functions::Function::SurfaceAllocate,
    );

    #[cfg(test)]
    RENDER_TARGET_ALLOCATION_COUNT.with(|count| count.set(count.get() + 1));
    let info = ImageInfo::new((w, h), ColorType::RGBA8888, AlphaType::Premul, None);
    gpu::surfaces::render_target(
        ctx,
        Budgeted::Yes,
        &info,
        None,
        SurfaceOrigin::TopLeft,
        None,
        false,
        None,
    )
}

#[cfg(all(test, target_os = "macos", feature = "metal"))]
mod modifier_invalidation_tests;

#[cfg(all(test, target_os = "macos", feature = "metal"))]
mod direct_paint_tests_metal;

#[cfg(all(test, target_os = "macos", feature = "metal"))]
mod contour_overflow_tests_metal;

#[cfg(all(test, target_os = "macos", feature = "metal"))]
mod metatile_tests;

#[cfg(all(test, feature = "metal", target_os = "macos"))]
#[path = "image_needs_metal.rs"]
mod image_needs_metal;

#[cfg(all(test, feature = "metal", target_os = "macos"))]
#[path = "frame_admission_tests_metal.rs"]
mod frame_admission_tests_metal;

#[cfg(all(test, target_os = "macos", feature = "metal"))]
#[path = "resource_text_tests/mod.rs"]
mod resource_text_tests;
#[cfg(test)]
thread_local! {
    static RENDER_TARGET_ALLOCATION_COUNT: std::cell::Cell<usize> =
        const { std::cell::Cell::new(0) };
}

#[cfg(all(test, feature = "metal", target_os = "macos"))]
pub(crate) fn reset_render_target_allocation_count() {
    RENDER_TARGET_ALLOCATION_COUNT.with(|count| count.set(0));
}

#[cfg(all(test, feature = "metal", target_os = "macos"))]
pub(crate) fn render_target_allocation_count() -> usize {
    RENDER_TARGET_ALLOCATION_COUNT.with(std::cell::Cell::get)
}

#[cfg(all(test, debug_assertions, target_os = "macos", feature = "metal"))]
mod tile_diagnostics_tests;

impl RenderState {
    #[cfg_attr(not(feature = "metal"), allow(dead_code))]
    pub(crate) fn set_effect_executor(
        &mut self,
        mut executor: Box<dyn crate::render::effects::executor::EffectExecutor>,
    ) {
        executor.set_budget(self.budget);
        self.effect_executor = Some(executor);
    }
    #[cfg_attr(not(feature = "metal"), allow(dead_code))]
    pub(crate) fn effect_budget(&self) -> VramBudget {
        self.budget
    }

    #[cfg(all(feature = "native-driver", not(target_os = "emscripten")))]
    pub(crate) fn set_effect_retirement_wake(
        &mut self,
        wake: std::sync::Arc<dyn Fn() + Send + Sync>,
    ) {
        if let Some(executor) = &mut self.effect_executor {
            executor.set_retirement_wake(wake);
        }
    }

    #[cfg(all(feature = "native-driver", not(target_os = "emscripten")))]
    pub(crate) fn waiting_for_effect_retirement(&self) -> bool {
        self.effect_executor
            .as_ref()
            .is_some_and(|e| e.waiting_for_retirement())
    }

    /// The renderer's program store (definitions, state, diagnostics).
    pub fn programs(&self) -> &crate::render::programs::ProgramStore {
        &self.programs
    }

    pub fn programs_mut(&mut self) -> &mut crate::render::programs::ProgramStore {
        &mut self.programs
    }

    /// Renderer-owned external GPU textures, including submitted uses that have
    /// not retired. Separate from Skia's budgeted resource-cache measurement.
    pub fn effect_transient_bytes(&self) -> usize {
        self.effect_executor
            .as_ref()
            .map_or(0, |executor| executor.transient_bytes())
    }
}

#[cfg(all(test, feature = "metal", target_os = "macos"))]
mod retained_resource_tests_metal;
