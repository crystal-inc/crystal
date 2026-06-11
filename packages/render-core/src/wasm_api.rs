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
    AlphaType, Color, ColorType, ImageInfo, Paint, Rect, SamplingOptions, Surface,
};

// NOTE: this module is compiled into the BINARY crate (`src/main.rs`), which
// references the library crate by name (`render_core`), NOT as `crate::`. See
// the comment in main.rs for why wasm_api lives in the bin.
use render_core::render::{paint_tile, run_frame, Clock, FrameType, Viewport};
use render_core::scene::apply_delta::apply_delta;
use render_core::scene::modifiers::Modifiers;
use render_core::scene::shapes_pool::ShapesPool;
use render_core::tiles::grid::{world_to_tiles, Bounds, Tile, TileGrid, TileRange, TILE_SIZE};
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

/// The quantized zoom ladder. A scale that crosses from one band to another is a
/// new coordinate space (tile assignment depends on `scale × dpr`), so the grid
/// is rebuilt at the new step and the new-step tiles re-bake incrementally. The
/// old-step textures are KEPT for the stale-scale blit (Chrome-cc model). Within
/// a band, pan only changes which tiles are of interest.
const ZOOM_LADDER: [f32; 7] = [0.1, 0.25, 0.5, 1.0, 2.0, 4.0, 8.0];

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
    let target = gpu::backend_render_targets::make_gl((width, height), 0, 8, fb_info);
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
            canvas.clear(Color::from_rgb(246, 247, 248));
            let mut paint = Paint::default();
            paint.set_color(Color::from_rgb(13, 153, 255));
            paint.set_anti_alias(true);
            canvas.draw_rect(Rect::from_xywh(x, y, 120.0, 120.0), &paint);
            state.ctx.flush_and_submit();
        }
    });
}

/// Apply a TS delta buffer (`ptr`/`len` into the WASM heap) onto the scene pool,
/// then re-index the touched shapes' tiles. Single-source dirty: the tile grid's
/// `update` is what marks tiles dirty — there is NO second diff pass.
///
/// # Safety
/// `ptr`/`len` must describe a valid byte range inside the WASM linear memory
/// for the duration of the call (the JS side writes it via `HEAPU8` before
/// calling). A malformed delta returns without mutating (apply_delta fails fast).
#[no_mangle]
pub extern "C" fn apply_deltas(ptr: *const u8, len: usize) {
    if ptr.is_null() || len == 0 {
        return;
    }
    let buf = unsafe { std::slice::from_raw_parts(ptr, len) };
    STATE.with(|s| {
        if let Some(state) = s.borrow_mut().as_mut() {
            if apply_delta(&mut state.pool, buf).is_err() {
                // Fail-fast: a bad buffer leaves the pool as apply_delta left it
                // (header failures don't mutate). Nothing to re-index.
                return;
            }
            // Re-derive every shape's tiles from the (post-delta) pool. apply_delta
            // can BULK-reset, reparent, or remove, so rebuilding the grid from the
            // live pool is the simplest correct re-sync — the grid's update/insert
            // marks the union of old+new tiles dirty for us.
            reindex_grid(state);
            // `reindex_grid` indexes at the LIVE viewport scale, so after a delta the
            // grid is baked at the current band. Sync the debounce state so `render`
            // doesn't then treat the band as stale and immediately blow away this
            // fresh index with a redundant settle reindex.
            state.baked_step = state.zoom_step;
        }
    });
}

/// Rebuild the tile grid from the current pool + viewport scale/dpr. Inserts/
/// updates every live shape (marking its tiles dirty) and removes ids the pool
/// no longer knows about (dirtying their vacated tiles).
fn reindex_grid(state: &mut RenderState) {
    let scale = state.viewport.scale;
    let dpr = state.viewport.dpr;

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

    // Insert/update every live shape's tiles (respecting an active drag overlay).
    for id in &live {
        let Some(shape) = state.pool.get(*id) else {
            continue;
        };
        // The modifier overlay shifts a dragged shape's top-left; its tiles must
        // track the dragged position so the dirty set covers where it now sits.
        let (x, y) = state
            .modifiers
            .effective_xy(&state.pool, *id)
            .unwrap_or((shape.x, shape.y));
        let range = world_to_tiles(
            &Bounds {
                x,
                y,
                w: shape.w,
                h: shape.h,
            },
            scale,
            dpr,
        );
        state.grid.update(*id, range);
        state.tracked_ids.insert(*id);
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

/// Set a translation overlay on a shape (presence drag, no graph delta). The
/// next `render` reads the effective position for the affected tiles.
#[no_mangle]
pub extern "C" fn set_modifier(id: u32, tx: f32, ty: f32) {
    STATE.with(|s| {
        if let Some(state) = s.borrow_mut().as_mut() {
            state.modifiers.set_modifier(id, tx, ty);
            // Re-index the dragged shape's tiles so its dirty footprint follows
            // the drag (old tiles vacated, new tiles dirtied).
            if let Some(shape) = state.pool.get(id) {
                let (x, y) = state
                    .modifiers
                    .effective_xy(&state.pool, id)
                    .unwrap_or((shape.x, shape.y));
                let (w, h) = (shape.w, shape.h);
                let range = world_to_tiles(
                    &Bounds { x, y, w, h },
                    state.viewport.scale,
                    state.viewport.dpr,
                );
                state.grid.update(id, range);
            }
        }
    });
}

/// End a gesture: clear the translation overlays and re-dirty the affected
/// shapes' tiles so they re-rasterize against their committed positions.
#[no_mangle]
pub extern "C" fn clean_modifiers() {
    STATE.with(|s| {
        if let Some(state) = s.borrow_mut().as_mut() {
            let dirty_ids = state.modifiers.clean();
            for id in dirty_ids {
                if let Some(shape) = state.pool.get(id) {
                    let range = world_to_tiles(
                        &Bounds {
                            x: shape.x,
                            y: shape.y,
                            w: shape.w,
                            h: shape.h,
                        },
                        state.viewport.scale,
                        state.viewport.dpr,
                    );
                    state.grid.update(id, range);
                }
            }
        }
    });
}

/// Run one timesliced frame: schedule dirty/visible-uncached tiles, paint as many
/// as the budget allows into per-tile GPU surfaces, then blit every visible tile
/// onto the screen. Returns `0` for a Full frame (schedule drained), `1` for a
/// Partial frame (budget hit; the continuation is carried to the next call).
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
            return 1;
        };

        // DEBOUNCED ZOOM RE-TILING. The reindex that USED to fire synchronously in
        // `set_viewport` on every band crossing now happens here, gated on the zoom
        // having SETTLED. During a continuous sweep `stable_frames` never reaches
        // `SETTLE_FRAMES`, so this branch is skipped every frame → the whole sweep is
        // blit-only (~9 ms/frame), clearing the continuous-sweep gate. When the user
        // stops zooming, `stable_frames` climbs to the threshold and — if the grid is
        // baked at a stale band — this rebuilds the grid at the now-current band ONCE,
        // marking the new-step tiles dirty so the next bakes sharpen the view. Old
        // (stale-factor) textures keep filling the screen via the stretch-blit until
        // the LRU evicts them as the fresh tiles bake in.
        //
        // Cost note: this settle reindex is a SINGLE O(N) frame at gesture-end,
        // OUTSIDE the continuous-sweep window the D.6 gate measures. It is not
        // timesliced today (see the task's secondary item) — for 50k shapes it is one
        // ~34 ms frame, paid once after the user stops, not per band crossing.
        if state.stable_frames >= SETTLE_FRAMES && state.zoom_step != state.baked_step {
            // New coordinate space: rebuild the grid at the current band and abandon
            // any Partial continuation (it was scheduled against the old band's tiles).
            state.grid = TileGrid::new();
            state.tracked_ids.clear();
            state.pending = None;
            reindex_grid(state);
            state.baked_step = state.zoom_step;
        }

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
            let viewport = &state.viewport;
            let bake_factors = &mut state.bake_factors;
            let bake_factor = viewport.factor();
            let clock = MonotonicClock;
            run_frame(&mut pending, budget_ms, &clock, NODE_BATCH, |tile| {
                paint_one_tile(ctx, textures, pool, grid, viewport, tile);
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
        blit_visible(state, &visible);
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

/// Acquire (or reuse) the tile's GPU Surface and rasterize the scene into it.
/// A freshly-acquired Surface is an offscreen 512² render target on the GL ctx.
fn paint_one_tile(
    ctx: &mut gpu::DirectContext,
    textures: &mut TexturePool<Surface>,
    pool: &ShapesPool,
    grid: &TileGrid,
    viewport: &Viewport,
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

    // Paint into the (now-present) tile surface.
    if let Some(surface) = textures.get_mut(tile) {
        paint_tile(surface.canvas(), tile, pool, grid, viewport);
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
fn blit_visible(state: &mut RenderState, visible: &TileRange) {
    let _ = visible; // stale-blit composes ALL cached tiles, culled to screen below.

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
