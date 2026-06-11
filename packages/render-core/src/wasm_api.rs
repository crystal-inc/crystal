// Emscripten-only WASM API. Exported to JS via #[no_mangle] extern "C" (Penpot
// pattern; no wasm-bindgen). The WebGL context is created and registered on the JS
// side (Module.GL.registerContext) — Rust does NOT create it.
//
// This module wires the Rust tiling pieces (scene pool, tile grid, scheduler,
// timesliced frame loop, texture pool) into real Skia GPU painting:
//
//   * `apply_deltas`  — apply a TS delta buffer onto the scene pool + re-index tiles.
//   * `set_viewport`  — pan/zoom/dpr/surface-size; detects a scale-STEP crossing
//                       (new coordinate space → full invalidation).
//   * `render`        — schedule dirty/visible tiles, paint them into per-tile GPU
//                       surfaces under a time budget, then blit every visible tile
//                       onto the screen surface (stale-scale blit during a zoom).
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
/// + tile cache are fully invalidated. Within a band, pan only changes which
/// tiles are of interest.
const ZOOM_LADDER: [f32; 7] = [0.1, 0.25, 0.5, 1.0, 2.0, 4.0, 8.0];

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
    viewport: Viewport,
    /// The current quantized zoom band — a change triggers full invalidation.
    zoom_step: usize,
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
            zoom_step: zoom_step(viewport.scale),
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

/// Update the viewport (pan/zoom/dpr/surface-size). A zoom-STEP crossing is a new
/// coordinate space → the grid and tile cache are fully invalidated (rebuilt).
/// Within a step, only the visible/interest region shifts (handled in `render`).
#[no_mangle]
pub extern "C" fn set_viewport(x: f32, y: f32, scale: f32, w: f32, h: f32, dpr: f32) {
    STATE.with(|s| {
        if let Some(state) = s.borrow_mut().as_mut() {
            let new_step = zoom_step(scale);
            let step_changed = new_step != state.zoom_step;

            state.viewport.tx = x;
            state.viewport.ty = y;
            state.viewport.scale = scale;
            state.viewport.surface_w = w;
            state.viewport.surface_h = h;
            state.viewport.dpr = dpr;
            state.zoom_step = new_step;

            // Keep the texture pool's eviction origin at the viewport center tile
            // so a pan sheds the now-farthest tiles.
            let center = viewport_center_tile(&state.viewport);
            state.textures.set_viewport_center(center);

            if step_changed {
                // New coordinate space: every cached tile was baked at the old
                // scale. Drop the cache + rebuild the grid so tile assignment is
                // recomputed against the new `scale × dpr`. A partial-frame
                // continuation is abandoned (it indexed the old space).
                state.textures = TexturePool::default();
                state.textures.set_viewport_center(center);
                state.grid = TileGrid::new();
                state.tracked_ids.clear();
                state.pending = None;
                reindex_grid(state);
            }
            // NOTE: a within-band pan intentionally does NOT clear `state.pending`.
            // Tiles are pan-invariant (the screen window slides over a fixed tile
            // grid), so a Partial continuation stays valid across a pan — only the
            // visible/interest window shifts, which `render` recomputes each call.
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
            let clock = MonotonicClock;
            run_frame(&mut pending, budget_ms, &clock, NODE_BATCH, |tile| {
                paint_one_tile(ctx, textures, pool, grid, viewport, tile);
            })
        };

        // Compose: blit every visible CACHED tile onto the screen at its device
        // position (origin = tile × TILE_SIZE, plus pan). Tiles still uncached
        // this frame (Partial budget) simply don't blit yet — next frame will.
        blit_visible(state, &visible);
        state.ctx.flush_and_submit();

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

/// Blit every visible CACHED tile onto the screen surface at its device position.
///
/// ANTI-COW CONTRACT: we draw the tile Surface onto the screen canvas via
/// `Surface::draw(canvas, offset, sampling, paint)` — NO manual `image_snapshot`
/// is held across frames. Holding an `Image` snapshot while the same Surface is
/// repainted next frame forces a full copy-on-write texture copy; `Surface::draw`
/// composites directly without that hazard.
///
/// STALE-SCALE ZOOM (current behavior): within a zoom band a continuous-scale
/// change reuses each cached tile AS-IS — the tile is blitted UNSCALED at its
/// device cell origin, so a tile baked at a slightly different intra-band scale
/// is drawn at its cached pixel size (no scale-stretch transform today). A step
/// crossing drops the cache eagerly (see `set_viewport`), so this is the only
/// stale-scale case. Scale-stretch compensation (stretching the old texture to
/// the new device size, Chrome cc model, to mask the mismatch until the fresh
/// raster lands) is a D.6 follow-up — not implemented here.
fn blit_visible(state: &mut RenderState, visible: &TileRange) {
    // Pan offset in DEVICE pixels: world pan × factor.
    let factor = state.viewport.factor();
    let pan_dx = state.viewport.tx * factor;
    let pan_dy = state.viewport.ty * factor;

    let sampling = SamplingOptions::default();
    let tiles: Vec<Tile> = visible.tiles().collect();

    // Split the borrow: the screen canvas + each tile surface are distinct
    // Surfaces, but both live in `state`. Reborrow through the struct so the
    // screen canvas and the textures pool are mutably borrowed independently
    // (different fields → no alias).
    let RenderState {
        screen, textures, ..
    } = &mut *state;
    let canvas = screen.canvas();

    for tile in tiles {
        let Some(surface) = textures.get_mut(tile) else {
            continue; // not cached yet (Partial frame) — skip until painted.
        };
        let (col, row) = tile;
        // Device position of the tile's top-left on screen = tile cell origin
        // (in device space) shifted by the pan.
        let dx = col as f32 * TILE_SIZE + pan_dx;
        let dy = row as f32 * TILE_SIZE + pan_dy;
        // Direct composite — no held snapshot (anti-COW). `Surface::draw` blits
        // the tile's current contents onto the screen canvas at (dx, dy).
        surface.draw(canvas, (dx, dy), sampling, None);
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
