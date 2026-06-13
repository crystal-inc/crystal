// Emscripten-only WASM API. Exported to JS via #[no_mangle] extern "C" (Penpot
// pattern; no wasm-bindgen). The WebGL context is created and registered on the JS
// side (Module.GL.registerContext) — Rust does NOT create it.
//
// This module wires the Rust tiling pieces (scene pool, tile grid, scheduler,
// timesliced frame loop, texture pool) into real Skia GPU painting:
//
//   * `apply_deltas`  — apply a TS delta buffer onto the scene pool + re-index tiles.
//   * `set_viewport`  — pan/zoom/dpr/surface-size. Does NOT reindex on a zoom-band
//                       crossing; it only advances a scale-stability counter. The
//                       grid stays at its baked band and the blit stretches the
//                       cached tiles to the continuous scale (DEBOUNCE model).
//   * `render`        — DEBOUNCED reindex: when the zoom has SETTLED (scale stable
//                       for SETTLE_FRAMES) and the live band differs from the baked
//                       band, rebuild the grid at the new band ONCE. Then schedule
//                       dirty/visible tiles, paint them into per-tile GPU surfaces
//                       under a time budget, and stale-scale blit every cached tile
//                       onto the screen (world-rect → current device rect, so a tile
//                       baked at one scale shows stretched at any current scale until
//                       its crisp re-bake lands). A continuous zoom sweep never
//                       settles mid-window → ZERO reindexes during the sweep → every
//                       frame is a ~9 ms blit.
//   * `set_modifier`  — presence drag overlay (translation), no graph delta.
//   * `set_modifier_box` / `set_modifier_corner` — full-box (resize/rotate/
//                       scale) and corner-radius gesture overlays.
//   * `clean_modifiers` — end a gesture; re-dirty the affected tiles.
//
// GPU composition (per-tile Surface pool + blit) compiles for
// `wasm32-unknown-emscripten`; its full visual correctness is validated in the
// D.6 browser spike. The `paint_tile` golden (in `render::paint`) is the unit
// proof of the painting itself.
#![cfg(target_os = "emscripten")]
use skia_safe::{
    gpu::{self, Budgeted, SurfaceOrigin},
    sampling_options::FilterMode,
    AlphaType, Color, ColorType, Data, Image, ImageInfo, Paint, Rect, SamplingOptions, Surface,
};

// NOTE: this module is compiled into the BINARY crate (`src/main.rs`), which
// references the library crate by name (`render_core`), NOT as `crate::`. See
// the comment in main.rs for why wasm_api lives in the bin.
// ZOOM_LADDER semantics: see `zoom_step` below (the function that consumes it).
use render_core::delta::generated_layout_v2::{LOD_HIDE_TEXT, ZOOM_LADDER};
use render_core::render::effects::painted_outset;
use render_core::render::images::ImageProvider;
use render_core::render::instances::{
    invalidated_variant_ids, referenced_variant_ids, snapshot_factor, InstanceProvider,
};
use render_core::render::paint::{
    relevant_ids_for_tile, reset_save_layer_count, save_layer_count,
};
// Aliased to avoid colliding with the throwaway spike's `layout_text` import
// just below (the spike is superseded by this production path but still lives).
use render_core::render::text::{
    caret_rect_for as caret_rect_query, layout_text as layout_text_node, layout_width,
    pm_pos_at_point as pm_pos_at_point_query, selection_rects_for as selection_rects_query,
    serialize_layout_snapshot, text_extents as text_extents_query, CachedText, TextLayoutProvider,
    TextStroke,
};
use render_core::scene::paint_data::{AutoResize, VerticalAlign};
use render_core::scene::paint_data::Paint as PaintData;
// THROWAWAY phase-5 GATE-2 caret spike imports.
use render_core::render::text_spike::{caret_rect_for_pos, layout_text, PAINT_ORIGIN_X, PAINT_ORIGIN_Y};
use render_core::render::chrome::paint_chrome;
// The throwaway GATE-7 spike box is still set by `set_chrome_spike` (kept until
// the GATE-7 cleanup); its painter is no longer called from `render`.
use render_core::render::chrome_spike::ChromeBox;
use render_core::text::fonts::{measure_label_width, FontFlags, FontStore};
use render_core::render::{
    paint_tile, run_frame, run_reindex, snapshot_variant, Clock, FrameType, Viewport,
};
use render_core::scene::shape::Kind;
use render_core::scene::apply_delta_v2::apply_delta_v2;
use render_core::scene::chrome_state::{decode_chrome, ChromeState};
use render_core::scene::modifiers::Modifiers;
use render_core::scene::shapes_pool::{local_affine, Affine, ShapesPool};
use render_core::tiles::grid::{
    bounds_overlap, tile_baked_world_rect, world_to_tiles, Bounds, Tile, TileGrid, TileRange,
    TILE_SIZE,
};
use render_core::tiles::pending::PendingTiles;
use render_core::tiles::pool::TexturePool;

use std::cell::RefCell;

extern "C" {
    fn emscripten_GetProcAddress(name: *const std::os::raw::c_char) -> *const std::os::raw::c_void;
    /// Emscripten's monotonic millisecond clock (performance.now()-based). Callable
    /// from wasm; advances DURING a synchronous render call, which is what makes the
    /// timeslice budget check live.
    fn emscripten_get_now() -> f64;
}

/// Per-frame node-batch granularity for the timeslice clock check (mirrors
/// Penpot's `node_batch_threshold`).
const NODE_BATCH: usize = 16;

/// Stencil-buffer bit depth of the on-screen render target. MUST match the
/// JS-side WebGL context creation (`getContext('webgl2', { stencil: true })` —
/// see `loadRenderCore.ts`), or `wrap_backend_render_target` fails.
const SCREEN_STENCIL_BITS: usize = 8;

/// The neutral page background the screen is cleared to each frame (also used
/// by the legacy `draw_frame` GL smoke). The stale-scale blit can under-cover
/// the screen mid-zoom, so the clear is what shows at the margins.
const CLEAR_COLOR: Color = Color::new(0xFFF6F7F8); // rgb(246, 247, 248)

/// Relative epsilon for "the zoom scale didn't change this frame". Compared as
/// `(new / last).ln().abs()` so the threshold is scale-invariant (a 0.5% step
/// counts as stable at scale 0.1 and at scale 4 alike). A continuous zoom sweep
/// moves the scale far more than this each frame, so `stable_frames` stays 0.
const SCALE_STABLE_EPS: f32 = 0.005;

/// How many consecutive stable `set_viewport` frames mark the gesture as SETTLED.
/// At ~60 Hz this is ~67 ms of no scale movement — long enough that an in-flight
/// continuous sweep never reaches it, short enough that the view sharpens promptly
/// once the user stops zooming.
const SETTLE_FRAMES: u32 = 4;

/// Snap a continuous scale to its ladder band index. Used to detect a STEP
/// crossing between `set_viewport` calls.
///
/// The quantized zoom ladder (`ZOOM_LADDER`) is GENERATED from
/// schema/delta-v2.json (shared with the TS shell's LOD_LADDER; the
/// deltaLayoutV2 test drift-guards the two). A scale that crosses from one band
/// to another is a new coordinate space (tile assignment depends on
/// `scale × dpr`), so the grid is rebuilt at the new step and the new-step
/// tiles re-bake incrementally. The old-step textures are KEPT for the
/// stale-scale blit (Chrome-cc model). Within a band, pan only changes which
/// tiles are of interest.
fn zoom_step(scale: f32) -> usize {
    // Find the last ladder value <= scale; clamp to the ends.
    let mut step = 0usize;
    for (i, &band) in ZOOM_LADDER.iter().enumerate() {
        if scale >= band {
            step = i;
        }
    }
    step
}

/// One registered image asset: the encoded bytes (copied off the wasm heap at
/// `register_asset`) plus a lazily-decoded, mipmapped `Image` cached on first
/// paint. `decoded == Some(None)` is NOT a state — a decode failure stays
/// `None` and is retried (cheap; a malformed asset never decodes anyway).
///
/// CONSCIOUS DEVIATION (matrix §7, C.9): decode runs on the RENDER THREAD at
/// first paint (the `render()` pre-pass), not off-thread — off-thread decode is
/// a phase-8 optimization. EVICTION: none in phase 4. An asset lives until
/// `unregister_asset`; an LRU/byte-budget is phase 8.
struct AssetEntry {
    bytes: Vec<u8>,
    decoded: Option<Image>,
}

/// Registered image assets, keyed by the interned asset id the wire `ImageRef`
/// carries. Bytes cross via the SEPARATE asset channel (`register_asset`), not
/// the scene delta. Decode is lazy (see `AssetEntry`).
type AssetStore = std::collections::HashMap<u32, AssetEntry>;

/// A read-only view over the decoded images of an `AssetStore`, handed to the
/// paint walk for one frame. Built by the `render()` pre-pass AFTER every
/// referenced asset has been decoded, so a lookup is a pure `&Image` borrow
/// (no `&mut` during paint — the borrow split the tile-paint closure needs).
struct DecodedAssets<'a>(&'a AssetStore);

impl ImageProvider for DecodedAssets<'_> {
    fn image(&self, asset_id: u32) -> Option<&Image> {
        self.0.get(&asset_id).and_then(|e| e.decoded.as_ref())
    }
}

/// Cached variant snapshots, keyed by the interned variant id an instance's
/// `instance_variant` references (C.7, §14.5). Each entry is the variant
/// subtree rendered ONCE to an offscreen GPU `Surface`; its `image_snapshot()`
/// is what instances draw. SHARED across every instance of the same variant
/// (TS parity: one texture per variant in `InstanceRenderer.variantTextures`).
///
/// INVALIDATION: an entry is DROPPED when the variant OR any descendant is
/// touched by a delta (see `invalidate_instance_caches`), so the next render
/// pre-pass re-snapshots. EVICTION: none in phase 4 (mirrors the AssetStore) —
/// an entry lives until its variant leaves the pool.
type InstanceCache = std::collections::HashMap<u32, Surface>;

/// A read-only view over the rendered snapshots of an `InstanceCache`, handed to
/// the paint walk for one frame. Built by the `render()` pre-pass AFTER every
/// referenced variant has been snapshotted, so a lookup is a pure `&Image`
/// borrow (no `&mut Surface` during paint).
///
/// Holds the per-variant `image_snapshot()` already extracted, because a
/// `Surface::image_snapshot` needs `&mut self` — the snapshot pre-pass extracts
/// the immutable `Image` up front, and this view borrows those.
struct RenderedInstances<'a>(&'a std::collections::HashMap<u32, Image>);

impl InstanceProvider for RenderedInstances<'_> {
    fn variant_snapshot(&self, variant_id: u32) -> Option<&Image> {
        self.0.get(&variant_id)
    }
}

/// Per-node laid-out text, keyed by the text node's id (B.1). Each entry is the
/// node's `TextData` laid out ONCE by `layout_text` in the `render()` pre-pass
/// (`layout_text_nodes`), cached until the node's text version or layout box
/// width changes. Holds Skia `Paragraph` handles — render-side ONLY (the scene
/// mirror stays Skia-free, the twin invariant). The PAINT walk reads it
/// read-only via `TextLayouts` and never lays out (the speed mechanism).
type TextLayoutCache = std::collections::HashMap<u32, CachedText>;

/// A read-only view over the `TextLayoutCache`, handed to the paint walk for one
/// frame (mirrors `DecodedAssets` / `RenderedInstances`). The pre-pass laid out
/// every text node BEFORE the tile walk, so a lookup is a pure `&CachedText`
/// borrow — no `&mut` during paint.
struct TextLayouts<'a>(&'a TextLayoutCache);

impl TextLayoutProvider for TextLayouts<'_> {
    fn layout(&self, node_id: u32) -> Option<&CachedText> {
        self.0.get(&node_id)
    }
}

/// Continuation state for the TIMESLICED settle reindex (C.8 step 2). When the
/// zoom settles into a new band, the grid is rebuilt by re-deriving every root
/// subtree's tiles. For a large scene that is O(N) work; rather than pay it in
/// one ~34 ms frame, we process roots in `next..` order under the frame budget
/// and carry the remainder here. ROOT-GRANULARITY: a root + its whole subtree is
/// re-derived atomically (so a frame's clip/matrix chain is never half-indexed);
/// the budget is checked on each NODE_BATCH-sized group of roots, matching
/// `run_frame`'s batch cadence.
struct ReindexCursor {
    /// The root ids to re-derive, captured when the reindex started (a snapshot).
    /// A delta CAN land between two render frames while this multi-frame reindex
    /// is in flight: an INCREMENTAL delta writes the partially-built grid
    /// correctly (touched ids are re-derived immediately, new roots indexed on
    /// the spot), and a BULK delta clears this cursor (`reindex_cursor = None` in
    /// the BULK branch) since its full reindex supersedes the stale snapshot.
    roots: Vec<u32>,
    /// Index of the next root to process. The reindex is complete at `roots.len()`.
    next: usize,
}

/// Everything the renderer holds between calls. One per render thread (the WASM
/// main thread). Lives in a thread_local so the `extern "C"` entry points can
/// reach it without passing a handle across the FFI boundary.
struct RenderState {
    ctx: gpu::DirectContext,
    /// The on-screen surface (wraps the default framebuffer).
    screen: Surface,
    pool: ShapesPool,
    grid: TileGrid,
    modifiers: Modifiers,
    /// Per-tile GPU textures (each slot is its own offscreen Surface).
    textures: TexturePool<Surface>,
    /// The device factor (`scale × dpr`) each cached tile was BAKED at. A tile's
    /// pixels + its `(col,row)` coordinate are produced by `paint_tile` at this
    /// factor, so the stale-scale blit reconstructs the tile's WORLD rect from it
    /// (`world = tile × TILE_SIZE / bake_factor`) and re-projects to the CURRENT
    /// viewport — letting a tile baked at one scale show, stretched, at any
    /// current scale until a fresh re-bake lands. Kept in lockstep with
    /// `textures`: written in `paint_one_tile`, pruned to the pool's live keys
    /// after each frame.
    bake_factors: std::collections::HashMap<Tile, f32>,
    viewport: Viewport,
    /// The current quantized zoom band of the LIVE viewport scale. Bumped every
    /// `set_viewport`; it no longer triggers a synchronous reindex (see the
    /// debounce model on `set_viewport` / `render`).
    zoom_step: usize,
    /// DEBOUNCE STATE — the zoom-settle re-tiling machine. The grid + textures are
    /// rebuilt at the new zoom band ONLY when the scale has stopped changing for a
    /// few frames, never on a mid-gesture band crossing. During an active sweep the
    /// blit just stretches the cached `baked_step` tiles to the continuous scale.
    ///
    /// `last_scale` — the scale at the last `set_viewport` that was NOT a no-op
    /// (i.e. the last frame the scale actually moved). Compared against the incoming
    /// scale to grow/reset `stable_frames`.
    last_scale: f32,
    /// Consecutive `set_viewport` calls whose scale matched `last_scale` (within
    /// `SCALE_STABLE_EPS`). Reaches `SETTLE_FRAMES` → the zoom is considered settled
    /// and `render` performs the deferred re-tiling once.
    stable_frames: u32,
    /// The zoom-ladder step the grid is CURRENTLY indexed + baked at. `render`
    /// reindexes (rebuilds the grid at the live `zoom_step`) only when the zoom has
    /// settled AND `zoom_step != baked_step`, then advances this to match.
    baked_step: usize,
    /// Ids currently indexed in the grid. Lets a re-index detect REMOVALS (an id
    /// that was tracked but is no longer in the pool) so its vacated tiles get
    /// dirtied — the grid has no id iterator of its own.
    tracked_ids: std::collections::HashSet<u32>,
    /// A continuation `PendingTiles` carried across `Partial` frames. `None` when
    /// the last frame returned `Full` (the next frame rebuilds the schedule).
    pending: Option<PendingTiles>,
    /// TIMESLICED SETTLE REINDEX (C.8 step 2) continuation. The zoom-settle
    /// reindex re-derives every root subtree's tiles — O(N), ~34 ms at 50k shapes
    /// in one frame. It is now resumable: when the per-frame budget is hit
    /// mid-reindex, the remaining roots + the in-flight grid are carried here and
    /// the frame returns `Partial`; the next `render` resumes from `next` before
    /// any tile paint. `None` when no reindex is in flight. The grid being built
    /// lives in `state.grid` (already cleared when the reindex started), so the
    /// stale-scale blit keeps stretching the OLD `bake_factors` textures over the
    /// screen until the reindex completes and the new-band tiles bake in.
    reindex_cursor: Option<ReindexCursor>,
    /// Registered image assets (C.5). Bytes arrive via `register_asset` on the
    /// separate asset channel; the `render()` pre-pass lazily decodes any
    /// referenced-but-undecoded entry before the tile walk.
    assets: AssetStore,
    /// Cached variant snapshots (C.7). The `render()` pre-pass snapshots any
    /// referenced-but-uncached variant subtree to an offscreen surface before
    /// the tile walk; `apply_deltas` drops a variant's cache when it (or a
    /// descendant) is touched, so the next render re-snapshots.
    instance_cache: InstanceCache,
    /// THROWAWAY phase-5 GATE-2 caret spike: the bundled Inter font store and the
    /// current text, lazily laid out by `spike_set_text` and read back by
    /// `spike_caret_rect`. Independent of the tile pipeline above.
    spike_fonts: FontStore,
    spike_text: String,
    /// THROWAWAY spike: devicePixelRatio the spike canvas was sized at. The
    /// screen surface is `CANVAS_W*dpr` device px; `spike_set_text` scales the
    /// canvas by `dpr` so glyphs render at full device resolution (crisp on
    /// retina) while paint/layout coords stay in CSS units. `spike_caret_rect`
    /// reads it to lay out at the SAME CSS box width.
    spike_dpr: f32,
    /// The production text font registry (D14). Seeded with bundled defaults at
    /// init; app fonts pushed via `register_font` on a SEPARATE channel (bytes
    /// never travel in the scene delta — only a per-run font_id does). Distinct
    /// from the throwaway `spike_fonts`.
    fonts: FontStore,
    /// PER-NODE LAID-OUT TEXT CACHE (B.1) — the SPEED MECHANISM. The `render()`
    /// pre-pass `layout_text_nodes` lays out each `Kind::Text` node ONCE, keyed
    /// by node id, re-laying-out only when the node's text version (`version_of`)
    /// or layout box width changes; the per-tile paint walk reads it read-only
    /// and never lays out. Holds Skia `Paragraph` handles → render-side only.
    text_layout: TextLayoutCache,
    /// THROWAWAY phase-7 GATE-7 chrome spike: the current selection chrome box
    /// (world coords) painted as a SCREEN-SPACE pass after `blit_visible`, and
    /// the dpr it was pushed with. `None` = no chrome this frame.
    chrome_spike: Option<ChromeBox>,
    chrome_dpr: f32,
    /// PRODUCTION phase-7 chrome mirror (7a.2): the decoded editor chrome
    /// (selection + handles, snap guides, marquee, hover, container labels,
    /// remote cursors), pushed each frame via `set_chrome`. Skia-free — the 7a.3
    /// chrome pass projects + draws it as a screen-space pass. Independent of the
    /// throwaway `chrome_spike` above. `Default` = empty chrome (nothing to draw).
    chrome: ChromeState,
}

thread_local! {
    static STATE: RefCell<Option<RenderState>> = const { RefCell::new(None) };
}

/// A `Clock` backed by Emscripten's monotonic `emscripten_get_now()` (a
/// performance.now()-based millisecond timer). Each `now_ms()` call reads the
/// REAL wall clock, so within a single `render` the value ADVANCES: the frame
/// loop captures `start = now_ms()`, paints tiles, and re-reads `now_ms()` after
/// each node batch — once `now_ms() - start >= budget_ms` the loop stops and
/// returns `Partial`, carrying the remainder in `state.pending`. This is what
/// makes the timeslice actually work; a constant clock would never trip the
/// budget and would always drain the whole schedule in one (potentially janky)
/// frame.
struct MonotonicClock;
impl Clock for MonotonicClock {
    fn now_ms(&self) -> f64 {
        // SAFETY: `emscripten_get_now` is an emscripten runtime symbol resolved at
        // link time; it takes no args and returns a plain f64, no invariants.
        unsafe { emscripten_get_now() }
    }
}

#[no_mangle]
pub extern "C" fn init_gl(width: i32, height: i32) -> i32 {
    // The WebGL context must already exist (created JS-side via Module.canvas / EGL).
    let interface = gpu::gl::Interface::new_load_with(|name| {
        let c = std::ffi::CString::new(name).unwrap();
        unsafe { emscripten_GetProcAddress(c.as_ptr()) as *const _ }
    });
    let Some(interface) = interface else {
        return 1;
    };
    let Some(mut ctx) = gpu::direct_contexts::make_gl(interface, None) else {
        return 2;
    };
    let fb_info = gpu::gl::FramebufferInfo {
        fboid: 0,
        format: gpu::gl::Format::RGBA8.into(),
        ..Default::default()
    };
    let target =
        gpu::backend_render_targets::make_gl((width, height), 0, SCREEN_STENCIL_BITS, fb_info);
    let Some(screen) = gpu::surfaces::wrap_backend_render_target(
        &mut ctx,
        &target,
        gpu::SurfaceOrigin::BottomLeft,
        skia_safe::ColorType::RGBA8888,
        None,
        None,
    ) else {
        return 3;
    };

    let viewport = Viewport {
        surface_w: width as f32,
        surface_h: height as f32,
        ..Viewport::default()
    };
    STATE.with(|s| {
        *s.borrow_mut() = Some(RenderState {
            ctx,
            screen,
            pool: ShapesPool::new(),
            grid: TileGrid::new(),
            modifiers: Modifiers::new(),
            textures: TexturePool::default(),
            bake_factors: std::collections::HashMap::new(),
            zoom_step: zoom_step(viewport.scale),
            last_scale: viewport.scale,
            stable_frames: 0,
            baked_step: zoom_step(viewport.scale),
            tracked_ids: std::collections::HashSet::new(),
            viewport,
            pending: None,
            reindex_cursor: None,
            assets: AssetStore::new(),
            instance_cache: InstanceCache::new(),
            spike_fonts: FontStore::with_bundled(),
            spike_text: String::new(),
            spike_dpr: 1.0,
            fonts: FontStore::with_bundled(),
            text_layout: TextLayoutCache::new(),
            chrome_spike: None,
            chrome_dpr: 1.0,
            chrome: ChromeState::default(),
        });
    });
    0
}

/// Legacy GL smoke (kept for the D.4 browser harness): draw a blue square.
#[no_mangle]
pub extern "C" fn draw_frame(x: f32, y: f32) {
    STATE.with(|s| {
        if let Some(state) = s.borrow_mut().as_mut() {
            let canvas = state.screen.canvas();
            canvas.clear(CLEAR_COLOR);
            let mut paint = Paint::default();
            paint.set_color(Color::from_rgb(13, 153, 255));
            paint.set_anti_alias(true);
            canvas.draw_rect(Rect::from_xywh(x, y, 120.0, 120.0), &paint);
            state.ctx.flush_and_submit();
        }
    });
}

/// Apply a TS delta buffer (`ptr`/`len` into the WASM heap) onto the scene pool,
/// then re-index ONLY the touched shapes' tiles (plus their descendants — a
/// moved/reparented container shifts every descendant's WORLD position, and the
/// delta carries only the changed node; same pattern as the engine-side
/// SpatialIndexSystem). A BULK buffer rebuilds the grid from scratch. Single-
/// source dirty: the tile grid's `update`/`remove` is what marks tiles dirty —
/// there is NO second diff pass.
///
/// # Safety
/// `ptr`/`len` must describe a valid byte range inside the WASM linear memory
/// for the duration of the call (the JS side writes it via `HEAPU8` before
/// calling). A malformed delta returns without re-indexing (apply_delta_v2
/// fails fast; header-level failures don't mutate the pool).
#[no_mangle]
pub extern "C" fn apply_deltas(ptr: *const u8, len: usize) {
    if ptr.is_null() || len == 0 {
        return;
    }
    let buf = unsafe { std::slice::from_raw_parts(ptr, len) };
    STATE.with(|s| {
        if let Some(state) = s.borrow_mut().as_mut() {
            let Ok(applied) = apply_delta_v2(&mut state.pool, buf) else {
                return;
            };

            if applied.bulk {
                // Full reset: new id space, new scene — rebuild the grid wholesale
                // and drop any Partial continuation (it was scheduled against the
                // previous scene's dirty set). The variant id space is new too, so
                // every cached snapshot is stale — clear the whole instance cache.
                state.instance_cache.clear();
                // Same for the text-layout cache (B.1): a BULK is a new id space,
                // so every cached paragraph is stale. The pre-pass would prune
                // these anyway (the pool's text versions reset), but clearing here
                // is the explicit new-scene reset (mirrors instance_cache).
                state.text_layout.clear();
                state.grid = TileGrid::new();
                state.tracked_ids.clear();
                state.pending = None;
                // Drop any in-flight settle reindex: its `ReindexCursor` holds a
                // roots snapshot of the PREVIOUS scene (stale/recycled ids), and
                // the full reindex below supersedes it. A BULK can land between
                // two render frames while a multi-frame reindex is mid-flight, so
                // this is not redundant with the intra-frame serialization.
                state.reindex_cursor = None;
                reindex_grid(state);
                // The rebuild indexes at the LIVE viewport scale, so the grid is
                // now baked at the current band — sync the debounce state so the
                // settle reindex in `render` doesn't redo it.
                state.baked_step = state.zoom_step;
                return;
            }

            // Incremental: O(touched subtrees), not O(scene) — EXCEPT a
            // root-level REORDER (parent 0), which degenerates to O(scene)
            // below; acceptable until reorder records carry the moved-id set.
            for id in &applied.removed {
                state.grid.remove(*id);
                state.tracked_ids.remove(id);
            }
            for id in &applied.upserted {
                update_subtree_tiles(state, *id);
            }
            // C.8 step 3: drop any cached tile texture (at ANY baked factor) whose
            // baked world footprint overlaps a touched node's region — so a
            // stale-factor texture showing the node's OLD content is invalidated
            // now, not just LRU-aged. The grid `update` above already dirtied the
            // tiles (they re-bake next schedule); this drops the outdated pixels.
            invalidate_stale_textures(state, &applied.upserted);
            // C.7: drop any variant snapshot whose subtree contains a touched id
            // (the variant itself or a descendant) so the next render re-snapshots
            // — TS parity with InstanceRenderer's per-variant regeneration.
            let touched: Vec<u32> = applied
                .upserted
                .iter()
                .copied()
                .chain(applied.removed.iter().copied())
                .collect();
            invalidate_instance_caches(state, &touched);
            // REORDER changes paint order only (membership + geometry untouched),
            // so the affected children's tiles must re-rasterize to show the new
            // z-order. Re-deriving each reordered parent's subtree re-dirties
            // exactly those tiles (`grid.update` dirties even on an unchanged
            // range). Parent 0 = the root sentinel (not a pool shape) — walk the
            // roots themselves instead.
            for parent in &applied.reordered {
                if *parent == 0 {
                    let roots: Vec<u32> = state.pool.roots().to_vec();
                    for root in roots {
                        update_subtree_tiles(state, root);
                    }
                } else {
                    update_subtree_tiles(state, *parent);
                }
            }
            // NOTE: incremental ranges are derived at the LIVE viewport scale. If a
            // delta lands MID-ZOOM (grid baked at a stale band) the touched entries
            // mix spaces until the settle reindex rebuilds everything — the same
            // accepted mid-sweep caveat as the stale-scale blit (see `render`).
        }
    });
}

/// Register an image asset's ENCODED bytes (PNG/JPEG/…) under `id` — the
/// separate asset channel image bytes do NOT travel in the scene delta (only
/// the `ImageRef.asset_id` does), so the JS shell pushes them here. The bytes
/// are COPIED off the wasm heap into the store with `decoded: None`; the actual
/// `Image::from_encoded` decode is deferred to the first `render()` that paints
/// a node referencing this id (the pre-pass), then cached + reused.
///
/// Re-registering an existing id REPLACES its bytes and drops any cached decode
/// (the next paint re-decodes). EVICTION: none in phase 4 — an asset lives
/// until `unregister_asset` (LRU/byte-budget is phase 8).
///
/// # Safety
/// `ptr`/`len` must describe a valid byte range inside the wasm linear memory
/// for the duration of the call (the JS side writes it via `HEAPU8` before
/// calling). An empty/null range registers no asset (a no-op).
#[no_mangle]
pub extern "C" fn register_asset(id: u32, ptr: *const u8, len: usize) {
    if ptr.is_null() || len == 0 {
        return;
    }
    let bytes = unsafe { std::slice::from_raw_parts(ptr, len) }.to_vec();
    STATE.with(|s| {
        if let Some(state) = s.borrow_mut().as_mut() {
            state.assets.insert(
                id,
                AssetEntry {
                    bytes,
                    decoded: None,
                },
            );
        }
    });
}

/// Drop a registered image asset (frees its bytes + any cached decode). A
/// node still referencing the id paints the gray placeholder on the next frame.
/// No-op for an unknown id.
#[no_mangle]
pub extern "C" fn unregister_asset(id: u32) {
    STATE.with(|s| {
        if let Some(state) = s.borrow_mut().as_mut() {
            state.assets.remove(&id);
        }
    });
}

/// Register a font's TTF bytes under an interned `id`, aliased by
/// `{id}-{weight}-{style}` so a run's `font_id` resolves to exactly this face.
/// Bytes cross on the SEPARATE font channel (D14), never the scene delta.
/// `style`: 0 = normal, 1 = italic. `flags` bit 0 = fallback, bit 1 = emoji.
///
/// TRAP #1 (Penpot #9574): a render that landed before this call baked fallback
/// glyphs into the tile cache. After registering, every tile of every text node
/// using this family is dirtied + its stale texture dropped, so the next frame
/// re-bakes with the real font (see `invalidate_text_tiles_for_family`).
///
/// # Safety
/// `ptr`/`len` must describe a valid wasm-heap byte range for the call.
#[no_mangle]
pub extern "C" fn register_font(id: u32, ptr: *const u8, len: usize, weight: u32, style: u8, flags: u8) {
    if ptr.is_null() || len == 0 { return; }
    let bytes = unsafe { std::slice::from_raw_parts(ptr, len) };
    let alias = font_alias(id, weight, style);
    STATE.with(|s| {
        if let Some(state) = s.borrow_mut().as_mut() {
            let registered = state.fonts.register(bytes, &alias, FontFlags {
                is_fallback: flags & 1 != 0,
                is_emoji: flags & 2 != 0,
            });
            if registered { invalidate_text_tiles_for_family(state, &alias); }
        }
    });
}

#[no_mangle]
pub extern "C" fn unregister_font(id: u32, weight: u32, style: u8) {
    // No removal API on TypefaceFontProvider in v1; a re-register replaces.
    // Kept for API symmetry + future eviction (phase 8).
    let _ = font_alias(id, weight, style);
}

/// The canonical run→font alias. MUST match the TS `fontAlias` in registerFont.ts.
fn font_alias(id: u32, weight: u32, style: u8) -> String {
    let s = if style == 1 { "italic" } else { "normal" };
    format!("{id}-{weight}-{s}")
}

/// Dirty + drop cached textures of every text node whose run uses `family_alias`,
/// so the next frame re-bakes with the real font (Penpot trap #9574). Mirrors
/// `invalidate_stale_textures`: gather each affected node's painted world region,
/// dirty its subtree grid tiles, then evict every cached tile texture (at any
/// baked factor) whose footprint overlaps a region.
fn invalidate_text_tiles_for_family(state: &mut RenderState, family_alias: &str) {
    // Collect world regions of every text node whose doc references this family.
    let mut regions: Vec<Bounds> = Vec::new();
    let ids: Vec<u32> = state.pool.ids().collect();
    for id in ids {
        let Some(shape) = state.pool.get(id) else {
            continue;
        };
        if !matches!(shape.kind, Kind::Text) {
            continue;
        }
        let uses = shape
            .text
            .as_ref()
            .map(|t| t.uses_family(family_alias))
            .unwrap_or(false);
        if !uses {
            continue;
        }
        let reach = state.pool.get(id).map(painted_outset).unwrap_or(0.0);
        if let Some(aabb) = state.pool.world_aabb(id, &state.modifiers) {
            let aabb = aabb.outset(reach);
            regions.push(Bounds {
                x: aabb.x,
                y: aabb.y,
                w: aabb.w,
                h: aabb.h,
            });
        }
        update_subtree_tiles(state, id); // dirty the grid tiles so they re-schedule
    }
    if regions.is_empty() {
        return;
    }
    // Drop every cached tile texture (any baked factor) overlapping a region,
    // so stale fallback-glyph pixels are gone (not just LRU-aged).
    let stale: Vec<Tile> = state
        .bake_factors
        .iter()
        .filter(|(&tile, &bf)| {
            let tile_world = tile_baked_world_rect(tile, bf);
            regions.iter().any(|r| bounds_overlap(&tile_world, r))
        })
        .map(|(&tile, _)| tile)
        .collect();
    for tile in stale {
        state.bake_factors.remove(&tile);
        state.textures.remove(tile);
    }
}

/// DECODE-ON-FIRST-PAINT PRE-PASS (C.5): walk the pool for `Kind::Image` nodes
/// and decode any referenced-but-undecoded asset, caching the mipmapped `Image`
/// on its `AssetEntry`. Runs ONCE per `render()` before the tile walk, so the
/// subsequent paint can take a read-only `&Image` borrow (no `&mut AssetStore`
/// fighting the tile-paint closure's field borrows). Decode failures stay
/// `None` (→ placeholder) and are retried next frame — cheap, and a malformed
/// asset never decodes regardless.
///
/// `with_default_mipmaps` attaches mip levels once at decode so the per-tile
/// `draw_image` trilinear sampling has them on a zoom-out (no per-frame rebake).
fn decode_referenced_assets(state: &mut RenderState) {
    // Collect the referenced asset ids first (immutable pool borrow), then
    // decode (mutable assets borrow) — the two borrows don't overlap.
    let referenced: std::collections::HashSet<u32> = state
        .pool
        .ids()
        .filter_map(|id| state.pool.get(id))
        .filter(|s| matches!(s.kind, Kind::Image))
        .filter_map(|s| s.image.as_ref().map(|img| img.asset_id))
        .collect();

    for asset_id in referenced {
        if let Some(entry) = state.assets.get_mut(&asset_id) {
            if entry.decoded.is_none() {
                entry.decoded = Image::from_encoded(Data::new_copy(&entry.bytes))
                    .and_then(|img| img.with_default_mipmaps());
            }
        }
    }
}

/// SNAPSHOT-ON-FIRST-PAINT PRE-PASS (C.7, §14.5): walk the pool for
/// `Kind::Instance` nodes, and snapshot any referenced-but-uncached variant
/// subtree to an offscreen GPU surface, caching the `Surface` on the
/// `InstanceCache`. Runs ONCE per `render()` before the tile walk (AFTER the
/// image decode pre-pass, so a variant containing images snapshots them too),
/// so the subsequent paint takes a read-only `&Image` provider.
///
/// Mirrors `decode_referenced_assets`: collect referenced variant ids first
/// (immutable pool borrow), then snapshot the uncached ones (mutable cache +
/// ctx borrow). The snapshot is rendered at `snapshot_factor` (1.0 below the
/// 2048 cap — resolution: 1 TS parity, the blur-at-zoom tradeoff). A variant
/// id with no live pool shape (a stale `_reserved` id whose variant left the
/// scene) is skipped → its instances paint nothing.
fn snapshot_referenced_variants(state: &mut RenderState) {
    // Referenced variant ids (each instance's `instance_variant`) — distinct
    // instances of one variant collapse to a single id → one shared snapshot.
    let referenced = referenced_variant_ids(&state.pool);

    // Drop cache entries for variants no longer referenced (every instance of
    // them was deleted / re-pointed) — keeps the cache from growing unbounded
    // across edits without a full bulk.
    state.instance_cache.retain(|id, _| referenced.contains(id));

    for variant_id in referenced {
        if state.instance_cache.contains_key(&variant_id) {
            continue; // a live, valid snapshot already exists
        }
        let Some(variant) = state.pool.get(variant_id) else {
            continue; // stale variant id — the subtree left the scene
        };
        let (vx, vy, vw, vh) = (variant.x, variant.y, variant.w, variant.h);
        let Some((factor, surf_w, surf_h)) = snapshot_factor(vw, vh) else {
            continue; // degenerate variant box — nothing to snapshot
        };

        let image_info = ImageInfo::new(
            (surf_w, surf_h),
            ColorType::RGBA8888,
            AlphaType::Premul,
            None,
        );
        let surface = gpu::surfaces::render_target(
            &mut state.ctx,
            Budgeted::Yes,
            &image_info,
            None,
            SurfaceOrigin::TopLeft,
            None,
            false,
            None,
        );
        // GPU alloc failure → skip (the instance paints nothing this frame and
        // is retried next frame). Never panic on the render thread.
        let Some(mut surface) = surface else {
            continue;
        };

        // Render the variant subtree into the offscreen surface. The image
        // provider lets nested images in the variant resolve; nested instances
        // get an empty provider inside `snapshot_variant` (v1 limitation).
        {
            let images = DecodedAssets(&state.assets);
            snapshot_variant(
                surface.canvas(),
                &state.pool,
                &state.modifiers,
                &images,
                &state.fonts,
                variant_id,
                vx,
                vy,
                factor,
            );
        }
        state.instance_cache.insert(variant_id, surface);
    }
}

/// TEXT-LAYOUT PRE-PASS (B.1) — the SPEED MECHANISM. Walk the pool for
/// `Kind::Text` nodes and lay out (EXPENSIVE: HarfBuzz + ICU) any whose cache is
/// missing or stale, caching the result keyed by node id. Runs ONCE per
/// `render()` BEFORE the tile walk (mirrors `decode_referenced_assets` /
/// `snapshot_referenced_variants`), so the subsequent paint takes a read-only
/// `&CachedText` provider and NEVER lays out.
///
/// STALENESS is precise: re-lay-out only when the node's text version
/// (`pool.version_of`, bumped per text upsert) diverges from the cached version,
/// OR its layout box width (`shape.w`, which drives wrapping) changed. So
/// editing one text node re-lays-out only that node — not the whole scene.
///
/// Entries for ids no longer in the pool (removed / replaced) are dropped so the
/// cache doesn't grow unbounded across edits.
///
/// LOD GREEKING (B.11, D12): below `LOD_HIDE_TEXT` (world scale) every text node
/// greeks to a gray bar in the paint walk, so laying it out is wasted HarfBuzz +
/// ICU work — the perf win the greeking is FOR. We skip the whole pre-pass while
/// greeked; the existing `CachedText` entries are simply left in place (stale but
/// harmless — the paint walk ignores them while greeking). When the user zooms
/// back in above the threshold, the next pre-pass re-lays-out any node whose
/// version / box changed (and entries left stale during the zoom-out re-validate
/// via the version/box key), so staleness self-heals.
fn layout_text_nodes(state: &mut RenderState) {
    // GREEKING SKIP: no layout while the whole scene's text is a gray bar.
    if state.viewport.scale < LOD_HIDE_TEXT {
        return;
    }
    // Collect the live text node ids + their layout inputs first (immutable pool
    // borrow), then build/refresh entries (mutable cache borrow) — the two
    // borrows don't overlap. version + box width are the staleness key.
    // B.9: the v1 single text stroke (decision D15) is the FIRST visible stroke,
    // extracted from the node's `Shape.strokes` (width + solid color). A gradient
    // stroke on text is out of v1 scope — only `Paint::Solid` contributes a color;
    // a non-solid first visible stroke yields `None` (no stroke painted). The
    // stroke rides the node's text version (`version_of` bumps on any node edit,
    // incl. a stroke change), so the existing staleness key already re-lays-out
    // when the stroke changes — no extra key needed.
    let jobs: Vec<(u32, u64, f32, f32, Option<TextStroke>)> = state
        .pool
        .ids()
        .filter_map(|id| state.pool.get(id).map(|s| (id, s)))
        .filter(|(_, s)| matches!(s.kind, Kind::Text))
        .filter(|(_, s)| s.text.is_some())
        // The EFFECTIVE layout width (auto-resize aware), not the raw box width:
        // auto-width nodes hug content (lay out unbounded). Keying staleness on
        // this means toggling auto-width re-lays-out. The box HEIGHT (B.8) drives
        // the truncation height-fit budget, so it's part of the staleness key too.
        .map(|(id, s)| {
            let mode = s.text.as_ref().map(|t| t.auto_resize).unwrap_or_default();
            let stroke = s
                .strokes
                .iter()
                .find(|st| st.visible && st.width > 0.0)
                .and_then(|st| match &st.paint {
                    PaintData::Solid { rgba } => Some(TextStroke {
                        width: st.width,
                        color: *rgba,
                    }),
                    _ => None,
                });
            (
                id,
                state.pool.version_of(id),
                layout_width(mode, s.w),
                s.h,
                stroke,
            )
        })
        .collect();

    let live: std::collections::HashSet<u32> = jobs.iter().map(|(id, _, _, _, _)| *id).collect();
    // Drop cache entries for text nodes that left the scene (removed / kind-flipped).
    state.text_layout.retain(|id, _| live.contains(id));

    for (id, version, box_w, box_h, stroke) in jobs {
        // Skip a fresh, same-box entry — the cache is hot for this node. Height is
        // part of the key so resizing a truncated box re-fits the ellipsis.
        if let Some(cached) = state.text_layout.get(&id) {
            if cached.version == version && cached.box_w == box_w && cached.box_h == box_h {
                continue;
            }
        }
        // (Re)lay-out: EXPENSIVE, paid here ONCE, never per tile.
        let Some(shape) = state.pool.get(id) else {
            continue;
        };
        let Some(text) = shape.text.as_ref() else {
            continue;
        };
        let cached = layout_text_node(&state.fonts, text, box_w, box_h, version, stroke);
        state.text_layout.insert(id, cached);
    }
}

/// INSTANCE-CACHE INVALIDATION (C.7). A cached variant snapshot is stale once
/// the variant OR any of its descendants changes (TS parity: InstanceRenderer
/// regenerates when the variant id, the instance, or any variant descendant is
/// dirty). For each touched id, walk its ancestor chain (self → root) and drop
/// any cached variant on the way up — that covers "the variant itself changed"
/// AND "a descendant changed". The dropped entry re-snapshots on the next
/// render pre-pass. A hop cap guards malformed parent cycles.
fn invalidate_instance_caches(state: &mut RenderState, touched: &[u32]) {
    if state.instance_cache.is_empty() {
        return;
    }
    // The shared ctx-agnostic walk (self → root per touched id) decides WHICH
    // variant ids are stale; we drop exactly those cache entries.
    let stale = invalidated_variant_ids(&state.pool, touched);
    state.instance_cache.retain(|id, _| !stale.contains(id));
}

/// Rebuild the tile grid from the current pool + viewport scale/dpr: drop ids
/// the pool no longer knows about (dirtying their vacated tiles), then re-derive
/// every root subtree. Used for BULK resets and the zoom-settle reindex; the
/// incremental delta path touches only the affected subtrees instead.
fn reindex_grid(state: &mut RenderState) {
    let live: std::collections::HashSet<u32> = state.pool.ids().collect();

    // Drop ids that left the pool since the last index — their old tiles become
    // dirty so the vacated region re-rasterizes (clearing the stale paint).
    let removed: Vec<u32> = state
        .tracked_ids
        .iter()
        .copied()
        .filter(|id| !live.contains(id))
        .collect();
    for id in removed {
        state.grid.remove(id);
        state.tracked_ids.remove(&id);
    }

    // (Re)derive every live shape's tiles, walking each root subtree so WORLD
    // positions accumulate ancestor offsets.
    let roots: Vec<u32> = state.pool.roots().to_vec();
    for root in roots {
        update_subtree_tiles(state, root);
    }
}

/// STALE-TEXTURE CONTENT INVALIDATION (C.8 step 3). A cached tile texture baked at
/// some factor shows the scene as it was WHEN it baked; the stale-scale blit keeps
/// stretching it across the screen even at a different live scale. Without this,
/// such a texture is only ever dropped by the LRU — so after a delta edits a node,
/// a stale-factor texture overlapping that node keeps showing the OUTDATED content
/// until it happens to age out. Here, for each touched id we compute its world AABB
/// (D10 hierarchical, gesture overlays folded in) and drop EVERY cached tile — at
/// ANY baked factor — whose baked WORLD footprint overlaps it, from both
/// `bake_factors` and the texture pool. The tile then re-bakes fresh on the next
/// schedule (the grid already dirtied it via `update_subtree_tiles`).
///
/// `removed` ids no longer have a pool shape, so their world region can't be
/// recomputed here — but `grid.remove` already dirtied their OLD tiles, and the
/// post-frame `bake_factors` prune + the dirty re-bake clear them. Only `upserted`
/// (still-live) ids drive this content invalidation.
fn invalidate_stale_textures(state: &mut RenderState, upserted: &[u32]) {
    if state.bake_factors.is_empty() || upserted.is_empty() {
        return;
    }
    // Gather the world regions of every touched id AND its descendants — a moved
    // container shifts its children's world AABBs, and their baked tiles are stale
    // too (mirrors `update_subtree_tiles`' subtree sweep).
    let mut regions: Vec<Bounds> = Vec::new();
    let mut stack: Vec<u32> = upserted.to_vec();
    let mut hops = 0usize;
    while let Some(id) = stack.pop() {
        hops += 1;
        if hops > 1_000_000 {
            break; // guard a malformed cycle
        }
        if let Some(aabb) = state.pool.world_aabb(id, &state.modifiers) {
            let reach = state
                .pool
                .get(id)
                .map(painted_outset)
                .unwrap_or(0.0);
            let aabb = aabb.outset(reach);
            regions.push(Bounds {
                x: aabb.x,
                y: aabb.y,
                w: aabb.w,
                h: aabb.h,
            });
        }
        for &child in state.pool.children_of(id) {
            stack.push(child);
        }
    }
    if regions.is_empty() {
        return;
    }

    // Find every cached tile (at any baked factor) whose baked world footprint
    // overlaps any touched region, then evict it from both maps so it re-bakes.
    let stale: Vec<Tile> = state
        .bake_factors
        .iter()
        .filter(|(&tile, &bf)| {
            let tile_world = tile_baked_world_rect(tile, bf);
            regions.iter().any(|r| bounds_overlap(&tile_world, r))
        })
        .map(|(&tile, _)| tile)
        .collect();
    for tile in stale {
        state.bake_factors.remove(&tile);
        state.textures.remove(tile);
    }
}

/// Begin a TIMESLICED settle reindex (C.8 step 2). The zoom has settled into a
/// new band, so the grid must be rebuilt at the new resolution. Rather than do
/// it in one O(N) frame, we set up a resumable cursor:
///   1. Drop the OLD grid (a new coordinate space) + tracked ids, abandon any
///      tile-paint `pending` (scheduled against the old band).
///   2. Snapshot the roots to re-derive into a `ReindexCursor` at index 0.
/// The actual subtree re-derivation runs in `run_settle_reindex_slice`, called
/// under the frame budget each subsequent `render`. The OLD `bake_factors`
/// textures are KEPT — the stale-scale blit stretches them over the screen until
/// the new-band tiles bake in (Chrome-cc model), so the screen never goes blank
/// during the (now-timesliced) reindex.
fn start_settle_reindex(state: &mut RenderState) {
    state.grid = TileGrid::new();
    state.tracked_ids.clear();
    state.pending = None;
    let roots = state.pool.roots().to_vec();
    state.reindex_cursor = Some(ReindexCursor { roots, next: 0 });
}

/// Run one timesliced slice of an in-flight settle reindex (C.8 step 2). Returns
/// `Some(FrameType)` when a reindex is in progress (the caller propagates a
/// `Partial` by returning early from `render` before any tile paint), or `None`
/// when no reindex is in flight (the normal paint path runs). On completion the
/// cursor is cleared and `baked_step` advances to the live band.
///
/// The slice is processed at ROOT granularity under the SAME monotonic clock /
/// budget the tile paint uses, so a 50k-shape reindex spreads over as many frames
/// as the budget needs instead of one ~34 ms jank frame. Each root re-derives its
/// whole subtree atomically (`update_subtree_tiles`) so a frame's clip/matrix
/// chain is never half-indexed.
fn run_settle_reindex_slice(
    state: &mut RenderState,
    clock: &impl Clock,
    budget_ms: f64,
) -> Option<FrameType> {
    let mut cursor = state.reindex_cursor.take()?;
    let frame_type = {
        // Snapshot the roots out so `process_root` can take `&mut state`.
        let roots = std::mem::take(&mut cursor.roots);
        let result = run_reindex(
            &roots,
            &mut cursor.next,
            budget_ms,
            clock,
            NODE_BATCH,
            |root| update_subtree_tiles(state, root),
        );
        cursor.roots = roots;
        result
    };
    match frame_type {
        FrameType::Full => {
            // Reindex complete: the grid is now baked at the live band.
            state.baked_step = state.zoom_step;
            state.reindex_cursor = None;
        }
        FrameType::Partial => {
            // Carry the advanced cursor to the next frame.
            state.reindex_cursor = Some(cursor);
        }
    }
    Some(frame_type)
}

/// Re-derive tile ranges for `root` and every descendant, at the LIVE viewport
/// scale/dpr. World bounds follow the D10 hierarchical matrix composition
/// (center-pivot rotation + flip through the ancestor chain), with the
/// gesture overlays (translation / box / corner) folded in per id via
/// `Modifiers::effective_local` (a dragged/resized container carries its
/// children — mirrors the paint walk's matrix). Each AABB is inflated by the
/// shape's PAINTED reach (`painted_outset` — stroke outset + engine-formula
/// effect padding SUMMED, max'd with arrowhead reach, C.1 step 1b), the SAME
/// function the
/// paint cull uses, so a shadow/stroke/arrowhead overhang schedules its
/// tiles dirty exactly where the paint walk will draw it.
///
/// O(subtree), zero per-node allocations: the ancestor chain above `root` is
/// composed ONCE (`parent_world_affine`), then the DFS threads the precomposed
/// parent `Affine` through its stack — each visited node composes exactly one
/// `local_affine` and derives its AABB from the composed matrix locally,
/// instead of re-walking node→root per descendant. The grid's `update` dirties
/// the union of each shape's old + new tiles.
fn update_subtree_tiles(state: &mut RenderState, root: u32) {
    let scale = state.viewport.scale;
    let dpr = state.viewport.dpr;

    let Some(root_parent_affine) = state.pool.parent_world_affine(root, &state.modifiers) else {
        return;
    };

    let mut stack: Vec<(u32, Affine)> = vec![(root, root_parent_affine)];
    while let Some((id, parent_affine)) = stack.pop() {
        let Some(shape) = state.pool.get(id) else {
            continue;
        };
        let eff = state.modifiers.effective_local(shape);
        let world = parent_affine.concat(&local_affine(shape, &eff));
        let aabb = world
            .map_rect_aabb(eff.w, eff.h)
            .outset(painted_outset(shape));

        for &child in state.pool.children_of(id) {
            stack.push((child, world));
        }

        let range = world_to_tiles(
            &Bounds {
                x: aabb.x,
                y: aabb.y,
                w: aabb.w,
                h: aabb.h,
            },
            scale,
            dpr,
        );
        state.grid.update(id, range);
        state.tracked_ids.insert(id);
    }
}

/// Update the viewport (pan/zoom/dpr/surface-size).
///
/// DEBOUNCE MODEL. `set_viewport` NO LONGER reindexes on a zoom-band crossing.
/// During an active zoom (scale moving frame-to-frame) a band crossing would mean
/// O(N) grid rebuilds every band — for a 50k-shape scene that is a ~34 ms spike per
/// crossing, and a continuous sweep crosses ~9–10 bands. Instead the grid is LEFT
/// at `baked_step` and the stale-scale blit (in `render`) stretches the cached
/// tiles to the continuous scale (blurry-but-fast). The actual re-tiling at the new
/// resolution is DEFERRED to gesture-settle, where `render` performs it exactly
/// ONCE (see the debounced reindex at the top of `render`).
///
/// This call therefore only: updates the viewport, moves the pool eviction center,
/// and advances the scale-stability counter. When the scale stops moving for
/// `SETTLE_FRAMES` consecutive calls the gesture is considered settled and the next
/// `render` sharpens the view.
#[no_mangle]
pub extern "C" fn set_viewport(x: f32, y: f32, scale: f32, w: f32, h: f32, dpr: f32) {
    STATE.with(|s| {
        if let Some(state) = s.borrow_mut().as_mut() {
            state.viewport.tx = x;
            state.viewport.ty = y;
            state.viewport.scale = scale;
            state.viewport.surface_w = w;
            state.viewport.surface_h = h;
            state.viewport.dpr = dpr;
            // Live band of the current scale — read (debounced) by `render`.
            state.zoom_step = zoom_step(scale);

            // Keep the texture pool's eviction origin at the viewport center tile
            // so a pan sheds the now-farthest tiles.
            let center = viewport_center_tile(&state.viewport);
            state.textures.set_viewport_center(center);

            // Scale-stability counter (debounce). Scale-invariant comparison via the
            // log ratio so the same EPS works at any zoom level. A continuous sweep
            // moves the scale well past EPS each frame → `stable_frames` stays at 0,
            // so the deferred reindex in `render` never fires mid-sweep. A near-zero
            // or zero last/scale (shouldn't happen with real dpr/scale) falls back to
            // an absolute compare so we never divide by zero or take ln(0).
            let stable = if state.last_scale > 0.0 && scale > 0.0 {
                (scale / state.last_scale).ln().abs() < SCALE_STABLE_EPS
            } else {
                (scale - state.last_scale).abs() < SCALE_STABLE_EPS
            };
            if stable {
                state.stable_frames = state.stable_frames.saturating_add(1);
            } else {
                state.stable_frames = 0;
                state.last_scale = scale;
            }

            // NOTE: neither a within-band pan NOR a mid-sweep zoom clears
            // `state.pending`. Tiles are pan-invariant, and a zoom is now handled by
            // the stretch-blit while the grid stays at `baked_step`, so a Partial
            // continuation (which is indexed against `baked_step`) stays valid. The
            // ONLY thing that invalidates `pending` is the settle reindex itself,
            // which clears it where it rebuilds the grid (in `render`).
        }
    });
}

/// THROWAWAY phase-7 GATE-7 chrome spike: set the selection chrome box (world
/// coords + rotation in radians) + the dpr to draw it at. `render` paints it as
/// a SCREEN-SPACE pass after the content blit. Stored only — no reindex, no
/// dirtying: the chrome is screen-space and repaints every frame regardless.
#[no_mangle]
pub extern "C" fn set_chrome_box(x: f32, y: f32, w: f32, h: f32, rotation: f32, dpr: f32) {
    STATE.with(|s| {
        if let Some(state) = s.borrow_mut().as_mut() {
            state.chrome_spike = Some(ChromeBox {
                x,
                y,
                w,
                h,
                rotation,
            });
            state.chrome_dpr = dpr;
        }
    });
}

/// PRODUCTION chrome channel (7a.2): decode a per-frame chrome buffer and store
/// it on `state.chrome` for the 7a.3 chrome pass to draw. The buffer is the
/// dedicated chrome wire (NOT a scene delta), so this performs NO tile re-bake
/// and NO dirtying — chrome is composited as a screen-space pass every frame,
/// never baked into content tiles.
///
/// PUSH POLICY:
///   * empty / zero-len push (`ptr` null or `len == 0`) → CLEAR chrome to default
///     (nothing to draw). The encoder sends this to dismiss all chrome at once.
///   * malformed non-empty push (decode fails) → KEEP the previous chrome and
///     ignore the buffer, so a single garbage push can't nuke valid chrome.
#[no_mangle]
pub extern "C" fn set_chrome(ptr: *const u8, len: usize) {
    STATE.with(|s| {
        if let Some(state) = s.borrow_mut().as_mut() {
            if ptr.is_null() || len == 0 {
                // Empty push = clear chrome.
                state.chrome = ChromeState::default();
                return;
            }
            // SAFETY: caller (JS) guarantees `ptr` points at `len` valid bytes on
            // the wasm heap — same contract as `apply_deltas` / `register_asset`.
            let buf = unsafe { std::slice::from_raw_parts(ptr, len) };
            match decode_chrome(buf) {
                Ok(chrome) => state.chrome = chrome,
                // Malformed push: keep the previous chrome (don't clear).
                Err(_) => {}
            }
        }
    });
}

/// Set a translation overlay on a shape (presence drag, no graph delta). The
/// dragged shape's subtree is re-indexed so the dirty footprint follows the
/// drag — old tiles vacated, new tiles dirtied, children carried along (the
/// paint walk inherits the overlay the same way).
#[no_mangle]
pub extern "C" fn set_modifier(id: u32, tx: f32, ty: f32) {
    STATE.with(|s| {
        if let Some(state) = s.borrow_mut().as_mut() {
            state.modifiers.set_modifier(id, tx, ty);
            update_subtree_tiles(state, id);
        }
    });
}

/// Set a full-box override on a shape (resize / rotate / scale gesture in
/// flight, no graph delta): replaces the committed x/y/w/h/rotation while the
/// gesture runs; a translation overlay still adds on top. The subtree is
/// re-indexed so the dirty-tile footprint follows the live box.
#[no_mangle]
pub extern "C" fn set_modifier_box(id: u32, x: f32, y: f32, w: f32, h: f32, rotation: f32) {
    STATE.with(|s| {
        if let Some(state) = s.borrow_mut().as_mut() {
            state.modifiers.set_box(id, x, y, w, h, rotation);
            update_subtree_tiles(state, id);
        }
    });
}

/// Set a corner-radius override on a shape (corner-radius gesture in flight,
/// no graph delta). Corner order `[tl, tr, br, bl]` (engine model). Radii
/// don't change the shape's AABB, but the body re-rasterizes — re-index so
/// the shape's current tiles are dirtied.
#[no_mangle]
pub extern "C" fn set_modifier_corner(id: u32, r0: f32, r1: f32, r2: f32, r3: f32) {
    STATE.with(|s| {
        if let Some(state) = s.borrow_mut().as_mut() {
            state.modifiers.set_corner(id, [r0, r1, r2, r3]);
            update_subtree_tiles(state, id);
        }
    });
}

/// End a gesture: clear ALL overlays (translation, box, corner — `clean()`
/// returns the union of affected ids) and re-derive the affected subtrees'
/// tiles so they re-rasterize against their committed values.
#[no_mangle]
pub extern "C" fn clean_modifiers() {
    STATE.with(|s| {
        if let Some(state) = s.borrow_mut().as_mut() {
            let dirty_ids = state.modifiers.clean();
            for id in dirty_ids {
                update_subtree_tiles(state, id);
            }
        }
    });
}

/// Run one timesliced frame: schedule dirty/visible-uncached tiles, paint as many
/// as the budget allows into per-tile GPU surfaces, then blit every visible tile
/// onto the screen. Returns `0` for a Full frame (schedule drained), `1` for a
/// Partial frame (budget hit; the continuation is carried to the next call), and
/// `-1` when the core is uninitialized (`init_gl` not called / failed) — callers
/// must treat a negative return as "not ready", NOT as a Partial to re-arm on.
///
/// The budget is measured by the internal monotonic `MonotonicClock`
/// (`emscripten_get_now()`), which advances during this synchronous call. The
/// `_now_ms` argument is the JS frame timestamp (`performance.now()` from the rAF
/// caller); it is NOT used for budget timing and is reserved for future animation
/// timing — kept in the signature because the plan + D.6 call `render` that way.
#[no_mangle]
pub extern "C" fn render(_now_ms: f64, budget_ms: f64) -> i32 {
    STATE.with(|s| {
        let mut binding = s.borrow_mut();
        let Some(state) = binding.as_mut() else {
            return -1;
        };

        // Step 1b telemetry: zero the per-frame save_layer tally BEFORE any tile
        // paints, so `saved_layer_count()` reflects exactly this frame's
        // group-composition + blur layers (the HUD reads it after `render`).
        reset_save_layer_count();

        // DEBOUNCED ZOOM RE-TILING. The reindex that USED to fire synchronously in
        // `set_viewport` on every band crossing now happens here, gated on the zoom
        // having SETTLED. During a continuous sweep `stable_frames` never reaches
        // `SETTLE_FRAMES`, so this branch is skipped every frame → the whole sweep is
        // blit-only (~9 ms/frame), clearing the continuous-sweep gate. When the user
        // stops zooming, `stable_frames` climbs to the threshold and — if the grid is
        // baked at a stale band — the grid is rebuilt at the now-current band. Old
        // (stale-factor) textures keep filling the screen via the stretch-blit until
        // the LRU evicts them as the fresh tiles bake in.
        //
        // C.8 step 2 — TIMESLICED settle reindex. The rebuild used to be ONE
        // un-timesliced O(N) frame (~34 ms at 50k shapes) at gesture-end. It is now
        // resumable: starting the reindex sets up a `ReindexCursor`; each frame runs
        // a slice under the frame budget and — if it doesn't finish — blits the stale
        // textures and returns `Partial`, resuming next frame. The 34 ms is spread
        // over as many frames as the budget needs, so even the settle frame stays
        // responsive.
        let reindex_clock = MonotonicClock;
        if state.reindex_cursor.is_none()
            && state.stable_frames >= SETTLE_FRAMES
            && state.zoom_step != state.baked_step
        {
            start_settle_reindex(state);
        }
        if let Some(frame_type) = run_settle_reindex_slice(state, &reindex_clock, budget_ms) {
            // A reindex is in flight. Keep the screen filled from the cached (mostly
            // stale-factor) textures, then propagate the slice's outcome: `Partial`
            // resumes the reindex next frame BEFORE any tile paint; `Full` means the
            // grid is rebuilt — fall through this frame to schedule + paint the fresh
            // tiles (so a tiny scene that reindexes in one slice still paints same-frame).
            if frame_type == FrameType::Partial {
                blit_visible(state);
                blit_chrome(state);
                state.ctx.flush_and_submit();
                return 1;
            }
        }

        // C.5: decode any referenced-but-undecoded image asset BEFORE the tile
        // walk, so the paint closure below takes a read-only `&Image` provider
        // (no `&mut AssetStore` fighting the closure's field borrows). Runs
        // before the schedule build — a freshly-decoded asset's node is already
        // scheduled dirty by `apply_deltas`/`register_asset`'s caller path.
        decode_referenced_assets(state);

        // C.7: snapshot any referenced-but-uncached variant subtree to an
        // offscreen surface BEFORE the tile walk (after image decode, so a
        // variant's nested images resolve). Then extract each cached surface's
        // immutable `image_snapshot()` up front — `image_snapshot` needs `&mut`,
        // so it can't run inside the read-only paint provider. The extracted
        // `Image`s are cheap GPU-texture handles (ref-counted), not copies.
        snapshot_referenced_variants(state);
        let instance_images: std::collections::HashMap<u32, Image> = state
            .instance_cache
            .iter_mut()
            .map(|(id, surface)| (*id, surface.image_snapshot()))
            .collect();

        // B.1: lay out any missing/stale text node BEFORE the tile walk (the
        // SPEED MECHANISM — layout runs ONCE here, the per-tile paint only blits
        // the cached paragraphs). After this the paint closure takes a read-only
        // `&CachedText` provider with no `&mut` contention.
        layout_text_nodes(state);

        let (visible, interest) = visible_interest_rects(&state.viewport);
        let center = viewport_center_tile(&state.viewport);

        // Build (or continue) the schedule. A `Partial` continuation reuses the
        // carried iterator so no tile is painted twice.
        let mut pending = match state.pending.take() {
            Some(p) => p,
            None => {
                // Dirty tiles since the last drain, UNION any visible tile that
                // isn't cached yet (first paint of a freshly-scrolled-in region).
                let mut dirty: std::collections::HashSet<Tile> =
                    state.grid.take_dirty().into_iter().collect();
                for tile in visible.tiles() {
                    if !state.textures.contains(tile) {
                        dirty.insert(tile);
                    }
                }
                let cached_snapshot: std::collections::HashSet<Tile> = visible
                    .tiles()
                    .chain(interest.tiles())
                    .filter(|t| state.textures.contains(*t))
                    .collect();
                PendingTiles::new(
                    dirty,
                    visible,
                    interest,
                    move |t| cached_snapshot.contains(&t),
                    center,
                )
            }
        };

        // Paint scheduled tiles under the budget. The closure acquires/reuses each
        // tile's GPU Surface from the pool and rasterizes the scene into it.
        //
        // SAFETY/borrow note: `paint_one_tile` needs &mut access to several state
        // fields at once (textures pool + ctx + pool/grid/viewport reads). We pass
        // raw field refs by splitting the borrow through a helper that takes them
        // explicitly, so the closure doesn't capture all of `state`.
        let frame_type = {
            let ctx = &mut state.ctx;
            let textures = &mut state.textures;
            let pool = &state.pool;
            let grid = &state.grid;
            let modifiers = &state.modifiers;
            let viewport = &state.viewport;
            let bake_factors = &mut state.bake_factors;
            // Read-only decoded-asset provider for this frame (the pre-pass
            // already decoded everything referenced).
            let images = DecodedAssets(&state.assets);
            // Read-only variant-snapshot provider (C.7 — the pre-pass snapshotted
            // every referenced variant; the images were extracted just above).
            let instances = RenderedInstances(&instance_images);
            // Read-only laid-out-text provider (B.1 — the pre-pass laid out every
            // text node just above; paint only blits the cached paragraphs).
            let fonts = &state.fonts;
            let text_layouts = TextLayouts(&state.text_layout);
            let bake_factor = viewport.factor();
            let clock = MonotonicClock;
            run_frame(&mut pending, budget_ms, &clock, NODE_BATCH, |tile| {
                paint_one_tile(
                    ctx, textures, pool, grid, modifiers, viewport, &images, &instances, fonts,
                    &text_layouts, tile,
                );
                // Record (or refresh) the factor this tile was baked at, so the
                // stale-scale blit knows its world→device mapping. If the bake
                // skipped (GPU alloc failure → tile still uncached) we still stamp
                // it; the blit guards on `textures.get_mut` so an absent surface is
                // simply not drawn and the stale stamp is pruned next frame.
                bake_factors.insert(tile, bake_factor);
            })
        };

        // Compose: stale-scale blit. Every CACHED tile is drawn by projecting its
        // baked world rect to the current device rect (current pan + continuous
        // scale × dpr), so tiles baked at a different scale still fill the screen
        // (stretched) — never a blank frame mid-zoom.
        blit_visible(state);
        blit_chrome(state);
        state.ctx.flush_and_submit();

        // Prune `bake_factors` to the pool's live keys: the LRU may have evicted
        // textures during this frame's bakes, leaving stale stamps. Keep the two
        // maps in lockstep so the blit never references an evicted tile.
        {
            let RenderState {
                textures,
                bake_factors,
                ..
            } = state;
            bake_factors.retain(|tile, _| textures.contains(*tile));
        }

        match frame_type {
            FrameType::Full => {
                state.pending = None;
                0
            }
            FrameType::Partial => {
                state.pending = Some(pending);
                1
            }
        }
    })
}

/// Step 1b telemetry export: how many `save_layer` calls the LAST `render`
/// frame made (D2 alpha-flatten + D4 container-blend + C.1 layer-blur layers).
/// The spike HUD polls this AFTER `render` to surface group-composition cost.
/// Returns 0 before the first frame (the tally starts at 0).
#[no_mangle]
pub extern "C" fn saved_layer_count() -> u32 {
    save_layer_count()
}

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
fn paint_one_tile(
    ctx: &mut gpu::DirectContext,
    textures: &mut TexturePool<Surface>,
    pool: &ShapesPool,
    grid: &TileGrid,
    modifiers: &Modifiers,
    viewport: &Viewport,
    images: &dyn ImageProvider,
    instances: &dyn InstanceProvider,
    fonts: &FontStore,
    text_layout: &dyn TextLayoutProvider,
    tile: Tile,
) {
    // `acquire` evicts the farthest tile first if the pool is full, so byte usage
    // stays within budget. The `make` closure builds a new offscreen surface.
    // We can't borrow `ctx` inside the FnOnce AND pass it mutably elsewhere, so
    // build the surface up-front only when absent.
    if !textures.contains(tile) {
        let image_info = ImageInfo::new(
            (TILE_SIZE as i32, TILE_SIZE as i32),
            ColorType::RGBA8888,
            AlphaType::Premul,
            None,
        );
        let surface = gpu::surfaces::render_target(
            ctx,
            Budgeted::Yes,
            &image_info,
            None,
            SurfaceOrigin::TopLeft,
            None,
            false,
            None,
        );
        // If the GPU can't allocate the target, skip this tile (it stays
        // uncached → rescheduled next frame). Never panic on the render thread.
        let Some(surface) = surface else {
            return;
        };
        textures.acquire(tile, move || surface);
    }

    // TILE-LOCAL PRUNE SET (C.8): candidates (grid bucket) ∪ ancestors. Empty
    // when the bucket is absent — then `paint_tile` paints nothing for this tile.
    let candidates = grid
        .ids_in(tile)
        .cloned()
        .unwrap_or_default();
    let relevant = relevant_ids_for_tile(&candidates, pool);

    // Paint into the (now-present) tile surface.
    if let Some(surface) = textures.get_mut(tile) {
        paint_tile(
            surface.canvas(),
            tile,
            pool,
            modifiers,
            viewport,
            images,
            instances,
            fonts,
            text_layout,
            Some(&relevant),
        );
    }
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
/// 7a.3: draw the editor CHROME (selection + handles, snap lines, marquee, hover,
/// container labels, remote cursors) as a SCREEN-SPACE pass over the already-blit
/// content. Uses the SAME `state.viewport` the blit used, so the chrome is
/// sync-by-construction. No clip, no transform on the canvas — `paint_chrome`
/// projects each world box to device px itself. Empty `ChromeState` draws nothing.
fn blit_chrome(state: &mut RenderState) {
    paint_chrome(state.screen.canvas(), &state.chrome, &state.viewport, &state.fonts);
}

fn blit_visible(state: &mut RenderState) {
    // The stale-blit composes ALL cached tiles (any bake factor), culled to the
    // screen rect below — a "visible tiles" range in the CURRENT space wouldn't
    // cover stale-factor tiles anyway.
    let vp = state.viewport;
    let current_factor = vp.factor();
    // Pan offset in DEVICE pixels: world pan × current factor.
    let pan_dx = vp.tx * current_factor;
    let pan_dy = vp.ty * current_factor;
    let screen_w = vp.surface_w;
    let screen_h = vp.surface_h;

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
    // Surfaces, both living in `state` (different fields → no alias).
    let RenderState {
        screen, textures, ..
    } = &mut *state;
    let canvas = screen.canvas();

    // Clear the screen each frame before compositing. A stale-scale projection no
    // longer guarantees the cached tiles tile the screen edge-to-edge (a stretched
    // set can under-cover when zooming out, leaving last-frame garbage at the
    // margins), so a clear is required — the previous edge-to-edge unscaled blit
    // could omit it. The clear colour is the canvas background (matches the D.4 GL
    // smoke / a neutral page background).
    canvas.clear(Color::from_rgb(246, 247, 248));

    for (tile, bf) in staged {
        if bf <= 0.0 {
            continue; // guard against a garbage factor (never happens with real dpr/scale).
        }
        let Some(surface) = textures.get_mut(tile) else {
            continue; // evicted between prune and now (shouldn't happen) — skip.
        };
        let (col, row) = tile;

        // The tile's baked WORLD rect (512 device px at the bake factor).
        let inv_bf = 1.0 / bf;
        let wx0 = col as f32 * TILE_SIZE * inv_bf;
        let wy0 = row as f32 * TILE_SIZE * inv_bf;
        let wx1 = (col + 1) as f32 * TILE_SIZE * inv_bf;
        let wy1 = (row + 1) as f32 * TILE_SIZE * inv_bf;

        // Project that world rect to the CURRENT device rect.
        let dx0 = wx0 * current_factor + pan_dx;
        let dy0 = wy0 * current_factor + pan_dy;
        let dx1 = wx1 * current_factor + pan_dx;
        let dy1 = wy1 * current_factor + pan_dy;

        // Cull tiles fully off-screen (cheap; the dest rect is in device px).
        if dx1 <= 0.0 || dy1 <= 0.0 || dx0 >= screen_w || dy0 >= screen_h {
            continue;
        }

        // ANTI-COW: snapshot is taken + drawn + dropped here, never held across a
        // frame (the tile is repainted on a LATER frame, by which point this Image
        // is long gone). `draw_image_rect_with_sampling_options` stretches the tile
        // image into the dest rect with linear sampling.
        let image = surface.image_snapshot();
        let dest = Rect::new(dx0, dy0, dx1, dy1);
        canvas.draw_image_rect_with_sampling_options(
            &image,
            None,
            dest,
            sampling,
            &Paint::default(),
        );
    }
}

/// The viewport center tile (drives spiral scheduling + farthest eviction).
fn viewport_center_tile(vp: &Viewport) -> Tile {
    let factor = vp.factor();
    // Center of the visible region in WORLD space, then mapped to a tile. Pan
    // shifts the world point under the screen center.
    let cx_dev = vp.surface_w * 0.5 - vp.tx * factor;
    let cy_dev = vp.surface_h * 0.5 - vp.ty * factor;
    (
        (cx_dev / TILE_SIZE).floor() as i32,
        (cy_dev / TILE_SIZE).floor() as i32,
    )
}

/// The visible tile rect (tiles covering the screen) and the interest rect (one
/// ring wider). Both in tile coordinates, derived from the surface size + pan.
fn visible_interest_rects(vp: &Viewport) -> (TileRange, TileRange) {
    let factor = vp.factor();
    let pan_dx = vp.tx * factor;
    let pan_dy = vp.ty * factor;

    // Screen device span [0, surface] maps back to device-tile space by undoing
    // the pan (tiles are pan-invariant; the screen window slides over them).
    let min_x = -pan_dx;
    let min_y = -pan_dy;
    let max_x = vp.surface_w - pan_dx;
    let max_y = vp.surface_h - pan_dy;

    let min_col = (min_x / TILE_SIZE).floor() as i32;
    let min_row = (min_y / TILE_SIZE).floor() as i32;
    // Exclusive far edge: the last tile contains max - epsilon.
    let max_col = ((max_x / TILE_SIZE).ceil() as i32 - 1).max(min_col);
    let max_row = ((max_y / TILE_SIZE).ceil() as i32 - 1).max(min_row);

    let visible = TileRange {
        min_col,
        min_row,
        max_col,
        max_row,
    };
    // Interest = one tile ring wider on every side.
    let interest = TileRange {
        min_col: min_col - 1,
        min_row: min_row - 1,
        max_col: max_col + 1,
        max_row: max_row + 1,
    };
    (visible, interest)
}

// ─── THROWAWAY phase-5 GATE-2 caret spike ────────────────────────────────────
//
// `spike_set_text` lays out the given UTF-8 string with bundled Inter 24px and
// PAINTS it straight to the screen (no tile pipeline). `spike_caret_rect`
// returns the caret rect for a UTF-16 code-unit position against that SAME
// layout — so the JS overlay caret and the painted glyphs share one source of
// truth and cannot drift. This is the FIRST real SkParagraph+ICU+Inter link in
// the wasm binary (dead-stripping of the textlayout/ICU code stops here).

/// Static return buffer for `spike_caret_rect`: packed `[x, y, height]` as 3
/// little-endian f32. Returned by pointer; JS reads 12 bytes off the heap. Safe
/// because the core is single-threaded (one main thread, one render).
static mut SPIKE_CARET_BUF: [f32; 3] = [0.0; 3];

/// Set the spike text, lay it out, and paint it to the screen at the spike
/// paint origin. `box_w` is taken from the current surface width minus a margin.
///
/// # Safety
/// `ptr`/`len` must describe a valid UTF-8 byte range in the WASM heap for the
/// duration of the call (JS writes it via HEAPU8 before calling). Invalid UTF-8
/// is replaced lossily.
#[no_mangle]
pub extern "C" fn spike_set_text(ptr: *const u8, len: usize, dpr: f32) {
    let text = if ptr.is_null() || len == 0 {
        String::new()
    } else {
        let bytes = unsafe { std::slice::from_raw_parts(ptr, len) };
        String::from_utf8_lossy(bytes).into_owned()
    };
    let dpr = if dpr > 0.0 { dpr } else { 1.0 };
    STATE.with(|s| {
        if let Some(state) = s.borrow_mut().as_mut() {
            state.spike_text = text;
            state.spike_dpr = dpr;
            // surface_w is DEVICE px (CANVAS_W*dpr); lay out in CSS units so the
            // wrap + caret coords match the CSS-sized DOM overlay.
            let box_w = (state.viewport.surface_w / dpr - PAINT_ORIGIN_X * 2.0).max(50.0);
            let paragraph = layout_text(&state.spike_fonts, &state.spike_text, box_w);

            // Paint straight to the screen — simplest path for the spike. Scale
            // the canvas by dpr so glyphs render at full device resolution
            // (crisp on retina) while paint coords stay in CSS units.
            let canvas = state.screen.canvas();
            canvas.clear(Color::WHITE);
            canvas.save();
            canvas.scale((dpr, dpr));
            paragraph.paint(canvas, (PAINT_ORIGIN_X, PAINT_ORIGIN_Y));
            canvas.restore();
            state.ctx.flush_and_submit();
        }
    });
}

/// Return the caret rect (packed `[x, y, height]`, 3×f32 LE) for UTF-16
/// code-unit `pos` against the currently laid-out spike text, in screen coords
/// matching the painted glyphs. Re-lays out from the stored text each call (the
/// spike doesn't cache the Paragraph — it isn't `Clone` and this is throwaway).
#[no_mangle]
pub extern "C" fn spike_caret_rect(pos: u32) -> *const u8 {
    STATE.with(|s| {
        if let Some(state) = s.borrow_mut().as_mut() {
            // Lay out at the SAME CSS box width spike_set_text used (surface_w is
            // device px = CANVAS_W*dpr), so the caret coords are in CSS space and
            // line up with the CSS-sized DOM overlay.
            let box_w = (state.viewport.surface_w / state.spike_dpr - PAINT_ORIGIN_X * 2.0).max(50.0);
            let paragraph = layout_text(&state.spike_fonts, &state.spike_text, box_w);
            let (x, y, h) = caret_rect_for_pos(&paragraph, pos as usize);
            unsafe {
                SPIKE_CARET_BUF = [x, y, h];
            }
        } else {
            unsafe {
                SPIKE_CARET_BUF = [PAINT_ORIGIN_X, PAINT_ORIGIN_Y, 0.0];
            }
        }
    });
    // SAFETY: single-threaded; the buffer outlives the call (static), JS reads it
    // synchronously before the next spike call overwrites it. `&raw const` takes
    // the address without forming a reference to the mutable static.
    (&raw const SPIKE_CARET_BUF) as *const u8
}

// ──────────────────── PRODUCTION TEXT GEOMETRY READ-BACK (C.1) ──────────────
//
// The `pos↔rect` primitive over the PRODUCTION per-node text-layout cache
// (`RenderState.text_layout`, filled by the `layout_text_nodes` pre-pass). The
// future editor caret/selection overlay + the native OS IME position the caret
// from the SAME `CachedText` that paints the glyphs — zero drift. ADDITIVE: these
// are reads off the cache; they do NOT relayout and do NOT touch the live editor
// (that's wired at the flip). A node whose layout isn't cached this frame
// (removed / greeked / never painted) returns an empty/zero result.
//
// All returned geometry is in NODE-LOCAL PAINT coords — the space `paint_text`
// draws in — WITH the vertical-align shift (`v_offset`) folded in, so the caller
// (a DOM overlay positioned over the node's local box) needs no further offset.
// The inverse query (`pm_pos_at_point`) subtracts the SAME `v_offset` from the
// incoming point so it round-trips with the forward queries.

/// Static return buffer for `caret_rect_for` — packed `[x, y, height]`, 3 LE f32.
static mut TEXT_CARET_BUF: [f32; 3] = [0.0; 3];

/// Heap return buffers for the variable-length read-backs. The selection-rect
/// list and the snapshot are length-prefixed (the snapshot embeds its own
/// header); `*_len` reports the byte length so JS reads the exact slice. Held in
/// statics so the pointer outlives the call; the single-threaded core overwrites
/// them on the next call to the SAME export (JS reads synchronously).
static mut TEXT_SELECTION_BUF: Vec<u8> = Vec::new();
static mut TEXT_SNAPSHOT_BUF: Vec<u8> = Vec::new();

/// The node's vertical-align shift in node-local paint space — identical to the
/// paint walk's `v_offset` (only a FIXED-box node distributes slack; auto modes
/// hug content so it's a no-op). Reads the cached `total_height`, no layout.
fn text_v_offset(state: &RenderState, id: u32, cached: &CachedText) -> f32 {
    let Some(shape) = state.pool.get(id) else {
        return 0.0;
    };
    match shape.text.as_ref().map(|t| t.auto_resize) {
        Some(AutoResize::Fixed) => {
            match shape.text.as_ref().map(|t| t.vertical_align).unwrap_or_default() {
                VerticalAlign::Top => 0.0,
                VerticalAlign::Middle => ((shape.h - cached.total_height) / 2.0).max(0.0),
                VerticalAlign::Bottom => (shape.h - cached.total_height).max(0.0),
            }
        }
        _ => 0.0,
    }
}

/// Caret rect (packed `[x, y, height]`, 3×f32 LE) for node-level PM `pm_pos`
/// against text node `id`'s cached layout, node-local with `v_offset` folded in.
/// A cache miss returns `[0, 0, 0]`.
#[no_mangle]
pub extern "C" fn caret_rect_for(id: u32, pm_pos: u32) -> *const u8 {
    STATE.with(|s| {
        if let Some(state) = s.borrow_mut().as_mut() {
            if let Some(cached) = state.text_layout.get(&id) {
                let (x, y, h) = caret_rect_query(cached, pm_pos);
                let v = text_v_offset(state, id, cached);
                unsafe {
                    TEXT_CARET_BUF = [x, y + v, h];
                }
            } else {
                unsafe {
                    TEXT_CARET_BUF = [0.0, 0.0, 0.0];
                }
            }
        }
    });
    // SAFETY: single-threaded; the static outlives the call, JS reads 12 bytes
    // synchronously before the next `caret_rect_for` overwrites it.
    (&raw const TEXT_CARET_BUF) as *const u8
}

/// Selection rects for node-level PM range `from..to` against text node `id`'s
/// cached layout. Returns a pointer to a length-prefixed LE buffer:
/// `u32 rect_count`, then `rect_count × [f32 x, f32 y, f32 w, f32 h]` — each rect
/// node-local with `v_offset` folded in. A cache miss / collapsed range yields a
/// zero count. Pair with `selection_rects_len` for the byte length.
#[no_mangle]
pub extern "C" fn selection_rects_for(id: u32, from: u32, to: u32) -> *const u8 {
    STATE.with(|s| {
        if let Some(state) = s.borrow_mut().as_mut() {
            let mut buf = Vec::new();
            if let Some(cached) = state.text_layout.get(&id) {
                let rects = selection_rects_query(cached, from, to);
                let v = text_v_offset(state, id, cached);
                buf.extend_from_slice(&(rects.len() as u32).to_le_bytes());
                for (x, y, w, h) in rects {
                    buf.extend_from_slice(&x.to_le_bytes());
                    buf.extend_from_slice(&(y + v).to_le_bytes());
                    buf.extend_from_slice(&w.to_le_bytes());
                    buf.extend_from_slice(&h.to_le_bytes());
                }
            } else {
                buf.extend_from_slice(&0u32.to_le_bytes());
            }
            unsafe {
                TEXT_SELECTION_BUF = buf;
            }
        }
    });
    // SAFETY: single-threaded; the static Vec's buffer outlives the call, JS reads
    // `selection_rects_len` bytes synchronously before the next call overwrites it.
    // `&raw const` reads the data pointer without forming a reference to the
    // mutable static (matches the spike's caret-buf idiom).
    unsafe { (*(&raw const TEXT_SELECTION_BUF)).as_ptr() }
}

/// Byte length of the last `selection_rects_for` buffer (call AFTER it).
#[no_mangle]
pub extern "C" fn selection_rects_len(_id: u32) -> usize {
    // SAFETY: single-threaded read of the static buffer's length.
    unsafe { (*&raw const TEXT_SELECTION_BUF).len() }
}

/// Node-local PAINT point `(x, y)` → nearest node-level PM position for text node
/// `id`. The `v_offset` is subtracted before the query so the result round-trips
/// with `caret_rect_for`. A cache miss returns 0.
#[no_mangle]
pub extern "C" fn pm_pos_at_point(id: u32, x: f32, y: f32) -> u32 {
    STATE.with(|s| {
        if let Some(state) = s.borrow_mut().as_mut() {
            if let Some(cached) = state.text_layout.get(&id) {
                let v = text_v_offset(state, id, cached);
                pm_pos_at_point_query(cached, x, y - v)
            } else {
                0
            }
        } else {
            0
        }
    })
}

/// Serialize the minimal layout snapshot for text node `id` into the static
/// buffer and return its pointer; pair with `text_layout_snapshot_len`. The
/// format is documented on `render::text::serialize_layout_snapshot` (a
/// length-prefixed per-line + per-run binary buffer C.3 decodes into a
/// `LayoutResult`). A cache miss / no source text yields an empty buffer
/// (`text_layout_snapshot_len == 0`).
#[no_mangle]
pub extern "C" fn text_layout_snapshot(id: u32) -> *const u8 {
    STATE.with(|s| {
        if let Some(state) = s.borrow_mut().as_mut() {
            let buf = match (state.text_layout.get(&id), state.pool.get(id)) {
                (Some(cached), Some(shape)) => match shape.text.as_ref() {
                    Some(text) => serialize_layout_snapshot(cached, text),
                    None => Vec::new(),
                },
                _ => Vec::new(),
            };
            unsafe {
                TEXT_SNAPSHOT_BUF = buf;
            }
        }
    });
    // SAFETY: single-threaded; the static Vec's buffer outlives the call, JS reads
    // `text_layout_snapshot_len` bytes synchronously before the next call. `&raw
    // const` reads the data pointer without forming a reference to the mutable
    // static (matches the spike's caret-buf idiom).
    unsafe { (*(&raw const TEXT_SNAPSHOT_BUF)).as_ptr() }
}

/// Byte length of the last `text_layout_snapshot` buffer (call AFTER it).
#[no_mangle]
pub extern "C" fn text_layout_snapshot_len(_id: u32) -> usize {
    // SAFETY: single-threaded read of the static buffer's length.
    unsafe { (*&raw const TEXT_SNAPSHOT_BUF).len() }
}

// ──────────────────── PRODUCTION READ-BACKS — EXTENTS + LABEL (C.2) ──────────
//
// Two ADDITIVE read-backs the flip-time consumers need, both off cached state
// (no layout): `text_extents` (a laid-out text node's size, for the auto-resize
// box-fit at the flip) and `measure_label` (the rendered width of a one-line
// label string, for the container-label collision avoidance, spec §14.4). Like
// C.1 these are pure reads — they never relayout and never touch the live editor.

/// Static return buffer for `text_extents` — packed `[content_width, total_height]`,
/// 2 LE f32. Matches C.1's static-buffer-plus-pointer convention (`caret_rect_for`).
static mut TEXT_EXTENTS_BUF: [f32; 2] = [0.0; 2];

/// Laid-out extents (packed `[content_width, total_height]`, 2×f32 LE) for text
/// node `id`'s cached layout. A cache miss (node not a laid-out text node this
/// frame) returns `[0, 0]`. The flip-time `TextAutoResize` reads this to size
/// auto-width / auto-height boxes.
#[no_mangle]
pub extern "C" fn text_extents(id: u32) -> *const u8 {
    STATE.with(|s| {
        if let Some(state) = s.borrow_mut().as_mut() {
            let (w, h) = match state.text_layout.get(&id) {
                Some(cached) => text_extents_query(cached),
                None => (0.0, 0.0),
            };
            unsafe {
                TEXT_EXTENTS_BUF = [w, h];
            }
        } else {
            unsafe {
                TEXT_EXTENTS_BUF = [0.0, 0.0];
            }
        }
    });
    // SAFETY: single-threaded; the static outlives the call, JS reads 8 bytes
    // synchronously before the next `text_extents` overwrites it. `&raw const`
    // reads the address without forming a reference to the mutable static.
    (&raw const TEXT_EXTENTS_BUF) as *const u8
}

/// Rendered width of the UTF-8 label string at `[ptr, len)` measured with the
/// bundled Inter at `font_size` (device units). Single-line advance width via
/// `SkFont::measure_str` — no SkParagraph layout. Returns 0.0 on a null/empty
/// string, non-positive `font_size`, or a missing bundled Inter typeface.
///
/// # Safety
/// `ptr`/`len` must describe a valid UTF-8 byte range in the WASM heap for the
/// duration of the call (JS writes it via HEAPU8 before calling). Invalid UTF-8
/// is replaced lossily.
#[no_mangle]
pub extern "C" fn measure_label(ptr: *const u8, len: usize, font_size: f32) -> f32 {
    if ptr.is_null() || len == 0 {
        return 0.0;
    }
    let bytes = unsafe { std::slice::from_raw_parts(ptr, len) };
    let text = String::from_utf8_lossy(bytes);
    STATE.with(|s| {
        s.borrow()
            .as_ref()
            .and_then(|state| state.fonts.inter_typeface().map(|tf| measure_label_width(tf, &text, font_size)))
            .unwrap_or(0.0)
    })
}
