// Emscripten-only WASM API. Exported to JS via #[no_mangle] extern "C" (no
// wasm-bindgen). The WebGL context is created and registered on the JS
// side (Module.GL.registerContext) — Rust does NOT create it.
//
// This is a THIN FFI SHIM. The render loop + scene mirror + tile machinery now
// live in the cross-target library module `render_core::render::engine`
// (`RenderState`), so a native (Metal) build can construct and drive the same
// loop. This file owns ONLY the emscripten boundary:
//
//   * `init_gl` — wrap the already-current JS WebGL2 context into a Ganesh
//     `DirectContext` + screen `Surface`, then build the library `RenderState`
//     and stash it in the thread-local `STATE` (the FFI singleton).
//   * the `#[no_mangle] extern "C"` exports — each reads the thread-local and
//     FORWARDS to the corresponding `RenderState` method (zero render logic here).
//   * `MonotonicClock` — the emscripten `emscripten_get_now()`-backed `Clock`
//     passed into `RenderState::render` (the native bench passes an `Instant` one).
//   * the static return buffers for the variable-length read-backs (the
//     pointer-out-of-wasm convention is part of the FFI boundary).
//
// GPU composition (per-tile Surface pool + blit) compiles for
// `wasm32-unknown-emscripten`; its full visual correctness is validated in the
// D.6 browser spike. The `paint_tile` golden (in `render::paint`) is the unit
// proof of the painting itself.
#![cfg(target_os = "emscripten")]
use skia_safe::gpu;

// NOTE: this module is compiled into the BINARY crate (`src/main.rs`), which
// references the library crate by name (`render_core`), NOT as `crate::`. See
// the comment in main.rs for why wasm_api lives in the bin.
use render_core::metrics::frame_metrics;
use render_core::render::engine::{
    pack_frame_metrics, ExportOutcome, ExportStatus, NodeExportRequest, RegionExportRequest,
    RenderState, FRAME_METRICS_BYTES,
};
use render_core::render::paint::save_layer_count;
use render_core::render::{Clock, FrameType, Viewport};

use std::cell::RefCell;

extern "C" {
    fn emscripten_GetProcAddress(name: *const std::os::raw::c_char) -> *const std::os::raw::c_void;
    /// Emscripten's monotonic millisecond clock (performance.now()-based). Callable
    /// from wasm; advances DURING a synchronous render call, which is what makes the
    /// timeslice budget check live.
    fn emscripten_get_now() -> f64;
}

/// Stencil-buffer bit depth of the on-screen render target. MUST match the
/// JS-side WebGL context creation (`getContext('webgl2', { stencil: true })` —
/// see `loadRenderCore.ts`), or `wrap_backend_render_target` fails.
const SCREEN_STENCIL_BITS: usize = 8;

thread_local! {
    static STATE: RefCell<Option<RenderState>> = const { RefCell::new(None) };
}

/// A `Clock` backed by Emscripten's monotonic `emscripten_get_now()` (a
/// performance.now()-based millisecond timer). Each `now_ms()` call reads the
/// REAL wall clock, so within a single `render` the value ADVANCES: the frame
/// loop captures `start = now_ms()`, paints tiles, and re-reads `now_ms()` after
/// each node batch — once `now_ms() - start >= budget_ms` the loop stops and
/// returns `Partial`, carrying the remainder in the state's `pending`. This is
/// what makes the timeslice actually work; a constant clock would never trip the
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

/// Build a fresh `RenderState` over the CURRENTLY-CURRENT JS WebGL2 context and
/// store it in the thread-local `STATE`, REPLACING any existing one. Returns 0 on
/// success, or a non-zero code identifying the failed build step (1 interface,
/// 2 context, 3 surface). Shared by `init_gl` (first boot) and `reinit_gl`
/// (post-context-loss recovery) so the two can never drift in how they wrap the
/// context. The caller (JS) MUST have made the target context current before
/// calling — on a `webglcontextrestored` recovery that means re-acquiring a fresh
/// WebGL2 context, re-registering it with Emscripten's GL manager, and making it
/// current FIRST.
fn build_state(width: i32, height: i32) -> i32 {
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
    // VRAM budget (8b.1): the web target gets the DESKTOP-class default cap
    // (512 MiB) — `RenderState::new` applies the Skia-LRU backstop
    // (`set_resource_cache_limit`) + builds the tile pool from the derived
    // sub-budget. The iPad PWA path will swap in `RenderState::with_budget(...,
    // VramBudget::ipad())` once it exists.
    STATE.with(|s| {
        // Reassigning the `Option` drops the OLD `RenderState` (and with it the
        // old `DirectContext` + every pooled tile/snapshot surface) BEFORE the new
        // one is stored — so a re-init never holds two GPU pools at once, and the
        // dead context's resources are released (no leak toward the 16-context
        // browser cap). `reinit_gl` additionally clears to `None` first (below) so
        // the release is fully ordered before the fresh context is even built.
        *s.borrow_mut() = Some(RenderState::new(ctx, screen, viewport));
    });
    0
}

#[no_mangle]
pub extern "C" fn init_gl(width: i32, height: i32) -> i32 {
    build_state(width, height)
}

/// Re-initialize the core after a WebGL context loss + restore (Task 9b.3). The
/// browser fires `webglcontextrestored` only AFTER the page called
/// `preventDefault()` on the `webglcontextlost` event; the JS handler then
/// re-acquires a fresh WebGL2 context, re-registers + makes it current, and calls
/// this. We FIRST drop the dead `RenderState` (its `DirectContext` + tile/snapshot
/// pools are wrapping now-invalid GL objects), releasing the old context's GPU
/// resources, THEN build a fresh `RenderState` over the restored context. The new
/// state has empty pools/caches — the JS side follows this with a BULK re-apply
/// (`serializeBulk` → `apply_deltas`, the page-switch path) to re-upload the whole
/// scene, plus a font/asset re-register. Returns the same codes as `init_gl`
/// (0 = ok). Metal never loses its context, so this path is web-only.
#[no_mangle]
pub extern "C" fn reinit_gl(width: i32, height: i32) -> i32 {
    // Release the dead state FIRST so we never momentarily hold the old + new GPU
    // pools, and so the old context's resources are freed before the new context
    // is wrapped (ordered teardown).
    STATE.with(|s| {
        *s.borrow_mut() = None;
    });
    build_state(width, height)
}

/// Apply a TS delta buffer (`ptr`/`len` into the WASM heap) onto the scene pool,
/// then re-index ONLY the touched shapes' tiles. See `RenderState::apply_deltas`.
///
/// # Returns (render-core-audit P0 #19 — the FFI status-code contract)
/// - `0` — applied successfully.
/// - `-1`..`-8` — the buffer was REJECTED; the value is the negative
///   `DeltaError::code()` of the variant that rejected it (see that enum's doc
///   comment in `scene::apply_delta_v2` for the fixed mapping: `Magic` -1,
///   `Version` -2, `UnknownOp` -3, `UnknownKind` -4, `Truncated` -5,
///   `BadReorder` -6, `BodyLenMismatch` -7, `ParentCycle` -8). A non-BULK
///   buffer can fail PARTWAY through, leaving earlier records in the buffer
///   already applied to the scene pool without a matching tile re-index — see
///   `RenderState::apply_deltas`'s doc comment for the full partial-apply
///   contract. **The caller's only legal next call after a negative return is a
///   BULK buffer** (a full resync); this crate does not attempt to reconcile a
///   partial apply any other way.
/// - `-9` — the core is not initialized (`init_gl` was never called or failed).
///   Reserved separately from the `DeltaError` range above so callers can tell
///   "buffer rejected" from "nothing to apply to" apart; this scenario should
///   never occur in practice (the JS shell always calls `init_gl` before its
///   first `apply_deltas`), but the FFI boundary still needs a defined value
///   for it now that the signature is a status code instead of `()`.
/// - A null pointer or zero-length buffer is treated as a benign no-op (`0`),
///   the same as before this method returned a status — it never reaches the
///   delta parser, so it can't produce a `DeltaError`.
///
/// # Safety
/// `ptr`/`len` must describe a valid byte range inside the WASM linear memory
/// for the duration of the call (the JS side writes it via `HEAPU8` before
/// calling).
#[no_mangle]
pub extern "C" fn apply_deltas(ptr: *const u8, len: usize) -> i32 {
    if ptr.is_null() || len == 0 {
        return 0;
    }
    let buf = unsafe { std::slice::from_raw_parts(ptr, len) };
    STATE.with(|s| match s.borrow_mut().as_mut() {
        Some(state) => state.apply_deltas(buf),
        None => -9,
    })
}

/// Register an image asset's ENCODED bytes (PNG/JPEG/…) under `id`. The bytes are
/// COPIED off the wasm heap into the store; the decode is deferred to first paint.
/// See `RenderState::register_asset`.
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
            state.register_asset(id, bytes);
        }
    });
}

/// Register an image asset's ALREADY-DECODED raw RGBA8888 pixels under `id` (the
/// OFF-THREAD-DECODE web fast path — kills the C.5 render-thread `from_encoded`
/// stall). The web shell decodes off the render thread in TS (browser
/// `createImageBitmap` → `OffscreenCanvas` → `getImageData`) and hands the
/// tightly-packed UNPREMULTIPLIED RGBA pixels (`w * h * 4` bytes, row-major,
/// top-left origin) here; the core wraps them WITHOUT decoding, so the render
/// pre-pass uploads with `decodeUs` ≈ 0. The bytes are COPIED off the wasm heap.
/// See `RenderState::register_asset_rgba`.
///
/// # Safety
/// `ptr`/`len` must describe a valid byte range inside the wasm linear memory for
/// the duration of the call (the JS side writes it via `HEAPU8` before calling).
/// `len` must equal `w * h * 4`; a mismatch / empty range registers no usable
/// raster (the node keeps its placeholder).
#[no_mangle]
pub extern "C" fn register_asset_rgba(id: u32, ptr: *const u8, len: usize, w: u32, h: u32) {
    if ptr.is_null() || len == 0 {
        return;
    }
    let rgba = unsafe { std::slice::from_raw_parts(ptr, len) }.to_vec();
    STATE.with(|s| {
        if let Some(state) = s.borrow_mut().as_mut() {
            state.register_asset_rgba(id, rgba, w, h);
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
            state.unregister_asset(id);
        }
    });
}

/// Register a font's TTF bytes under an interned `id`. Bytes cross on the SEPARATE
/// font channel (D14), never the scene delta. `style`: 0 = normal, 1 = italic.
/// `flags` bit 0 = fallback, bit 1 = emoji. See `RenderState::register_font`.
///
/// # Safety
/// `ptr`/`len` must describe a valid wasm-heap byte range for the call.
#[no_mangle]
pub extern "C" fn register_font(
    id: u32,
    ptr: *const u8,
    len: usize,
    weight: u32,
    style: u8,
    flags: u8,
) {
    if ptr.is_null() || len == 0 {
        return;
    }
    let bytes = unsafe { std::slice::from_raw_parts(ptr, len) };
    STATE.with(|s| {
        if let Some(state) = s.borrow_mut().as_mut() {
            state.register_font(id, bytes, weight, style, flags);
        }
    });
}

#[no_mangle]
pub extern "C" fn unregister_font(_id: u32, _weight: u32, _style: u8) {
    // No removal API on TypefaceFontProvider in v1; a re-register replaces.
    // Kept for API symmetry + future eviction (phase 8).
}

/// Update the viewport (pan/zoom/dpr/surface-size). See `RenderState::set_viewport`.
#[no_mangle]
pub extern "C" fn set_viewport(x: f32, y: f32, scale: f32, w: f32, h: f32, dpr: f32) {
    STATE.with(|s| {
        if let Some(state) = s.borrow_mut().as_mut() {
            state.set_viewport(x, y, scale, w, h, dpr);
        }
    });
}

/// Recreate the on-screen Skia surface at a NEW framebuffer size, reusing the live
/// context + every offscreen pool (see `RenderState::resize_screen`). The JS shell
/// MUST resize the canvas backing store (`canvas.width/height`) FIRST — that
/// resizes the GL default framebuffer this wraps — then call this so Skia's
/// `BackendRenderTarget` tracks the new size (otherwise content stops following the
/// canvas on a window/panel resize). Returns 0 ok, -1 uninit, 3 surface-wrap
/// failed (old surface kept). The next `render` recomposites the cached tiles onto
/// the fresh surface, so the shell only needs to mark a frame dirty after.
#[no_mangle]
pub extern "C" fn resize_surface(width: i32, height: i32) -> i32 {
    STATE.with(|s| {
        let mut slot = s.borrow_mut();
        let Some(state) = slot.as_mut() else {
            return -1;
        };
        let ok = state.resize_screen(width as f32, height as f32, |ctx| {
            let fb_info = gpu::gl::FramebufferInfo {
                fboid: 0,
                format: gpu::gl::Format::RGBA8.into(),
                ..Default::default()
            };
            let target = gpu::backend_render_targets::make_gl(
                (width, height),
                0,
                SCREEN_STENCIL_BITS,
                fb_info,
            );
            gpu::surfaces::wrap_backend_render_target(
                ctx,
                &target,
                gpu::SurfaceOrigin::BottomLeft,
                skia_safe::ColorType::RGBA8888,
                None,
                None,
            )
        });
        if ok {
            0
        } else {
            3
        }
    })
}

/// INTERACTION FAST-MODE override (B1). `on != 0` forces fast-mode (skip
/// shadows/blur/AA during the gesture), `on == 0` forces it off, and the shell
/// returns to the core's internal pan/zoom/presence motion detector by calling
/// `clear_fast_mode`. See `RenderState::set_fast_mode`. The core ALSO self-drives
/// fast-mode from motion signals, so this export is OPTIONAL — the shell uses it
/// only when it prefers to pin the flag off its own gesture lifecycle.
#[no_mangle]
pub extern "C" fn set_fast_mode(on: u32) {
    STATE.with(|s| {
        if let Some(state) = s.borrow_mut().as_mut() {
            state.set_fast_mode(on != 0);
        }
    });
}

/// Drop the explicit fast-mode override (B1) — return to the core's internal
/// motion detector. See `RenderState::clear_fast_mode`.
#[no_mangle]
pub extern "C" fn clear_fast_mode() {
    STATE.with(|s| {
        if let Some(state) = s.borrow_mut().as_mut() {
            state.clear_fast_mode();
        }
    });
}

/// DEV-TOOLS: toggle the tile-boundary debug overlay (`on != 0`). See
/// `RenderState::set_debug_tiles`.
#[no_mangle]
pub extern "C" fn set_debug_tiles(on: u32) {
    STATE.with(|s| {
        if let Some(state) = s.borrow_mut().as_mut() {
            state.set_debug_tiles(on != 0);
        }
    });
}

/// DEV-TOOLS: toggle the phantom-pixel correctness probe (`on != 0`). See
/// `RenderState::set_phantom_check`. Off by default (the per-tile re-bake +
/// read-back is costly); the profiler flips it on to measure on-screen content a
/// clean render wouldn't produce (trails / ghosts / stale residue).
#[no_mangle]
pub extern "C" fn set_phantom_check(on: u32) {
    STATE.with(|s| {
        if let Some(state) = s.borrow_mut().as_mut() {
            state.set_phantom_check(on != 0);
        }
    });
}

/// PRODUCTION canvas-background channel (9b.5): set the document's canvas
/// background — page color + dot/grid color (both 24-bit `0xRRGGBB`) + pattern
/// (0 = dots, 1 = plain). See `RenderState::set_background`. Stored only; the
/// background is a screen-space pass repainted every frame.
#[no_mangle]
pub extern "C" fn set_background(bg_color: u32, dot_color: u32, pattern: u32) {
    STATE.with(|s| {
        if let Some(state) = s.borrow_mut().as_mut() {
            state.set_background(bg_color, dot_color, pattern as u8);
        }
    });
}

/// PRODUCTION chrome channel (7a.2): decode a per-frame chrome buffer and store
/// it for the 7a.3 chrome pass. See `RenderState::set_chrome` for the push policy.
///
/// # Safety
/// When non-empty, `ptr`/`len` must describe a valid wasm-heap byte range for the
/// call (same contract as `apply_deltas` / `register_asset`).
#[no_mangle]
pub extern "C" fn set_chrome(ptr: *const u8, len: usize) {
    STATE.with(|s| {
        if let Some(state) = s.borrow_mut().as_mut() {
            if ptr.is_null() || len == 0 {
                state.set_chrome(&[]);
                return;
            }
            // SAFETY: caller (JS) guarantees `ptr` points at `len` valid bytes on
            // the wasm heap — same contract as `apply_deltas` / `register_asset`.
            let buf = unsafe { std::slice::from_raw_parts(ptr, len) };
            state.set_chrome(buf);
        }
    });
}

/// Set a translation overlay on a shape (presence drag, no graph delta).
/// See `RenderState::set_modifier`.
#[no_mangle]
pub extern "C" fn set_modifier(id: u32, tx: f32, ty: f32) {
    STATE.with(|s| {
        if let Some(state) = s.borrow_mut().as_mut() {
            state.set_modifier(id, tx, ty);
        }
    });
}

/// Set a full-box override on a shape (resize / rotate / scale gesture in flight).
/// See `RenderState::set_modifier_box`.
#[no_mangle]
pub extern "C" fn set_modifier_box(id: u32, x: f32, y: f32, w: f32, h: f32, rotation: f32) {
    STATE.with(|s| {
        if let Some(state) = s.borrow_mut().as_mut() {
            state.set_modifier_box(id, x, y, w, h, rotation);
        }
    });
}

/// Set a corner-radius override on a shape. Corner order `[tl, tr, br, bl]`.
/// See `RenderState::set_modifier_corner`.
#[no_mangle]
pub extern "C" fn set_modifier_corner(id: u32, r0: f32, r1: f32, r2: f32, r3: f32) {
    STATE.with(|s| {
        if let Some(state) = s.borrow_mut().as_mut() {
            state.set_modifier_corner(id, [r0, r1, r2, r3]);
        }
    });
}

/// End a gesture: clear ALL overlays + re-derive the affected subtrees' tiles.
/// See `RenderState::clean_modifiers`.
#[no_mangle]
pub extern "C" fn clean_modifiers() {
    STATE.with(|s| {
        if let Some(state) = s.borrow_mut().as_mut() {
            state.clean_modifiers();
        }
    });
}

/// Run one timesliced frame. Returns `0` for a Full frame (schedule drained), `1`
/// for a Partial frame (budget hit; the continuation is carried to the next call),
/// `-1` when the core is uninitialized (`init_gl` not called / failed), and `-2`
/// when the host has not supplied a canvas background yet. Callers must treat a
/// negative return as "not ready", NOT as a Partial to re-arm on.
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
        if !state.has_background() {
            return -2;
        }
        let clock = MonotonicClock;
        match state.render(budget_ms, &clock) {
            FrameType::Full => 0,
            FrameType::Partial => 1,
        }
    })
}

/// Step 1b telemetry export: how many `save_layer` calls the LAST `render`
/// frame made (D2 alpha-flatten + D4 container-blend + C.1 layer-blur layers).
/// The spike HUD polls this AFTER `render` to surface group-composition cost.
/// Returns 0 before the first frame (the tally starts at 0). The reset lives in
/// `RenderState::render` (zeroed before any tile paints); this getter forwards to
/// the library's per-frame tally.
#[no_mangle]
pub extern "C" fn saved_layer_count() -> u32 {
    save_layer_count()
}

// ──────────────────── FRAME-METRICS + VRAM READ-BACK (8a.3) ──────────────────
//
// The WASM/WebGL VALIDATION surface for the phase-8 measurement harness. The
// PRIMARY surface is the native Metal `examples/bench.rs` (NDJSON over a fixed
// camera script); this export lets the SAME per-frame numbers be read back in
// the browser (the real deployment target) so the wasm path is diffable against
// the native-tuned baselines. The spike HUD polls it AFTER each `render`.
//
// It packs `frame_metrics()` (the 14 per-frame counters, reset at frame start by
// `RenderState::render`) PLUS `state.vram_report()` (the GROUND-TRUTH Skia
// resource-cache numbers + the per-pool attributed estimate) into ONE fixed-size
// static buffer, returned by pointer (the same pointer-out-of-wasm convention as
// `text_extents`). The JS side reads `FRAME_METRICS_BYTES`
// bytes off the heap and parses the layout below (mirrored by
// `FrameMetricsSnapshot.ts`'s `parseFrameMetrics`).
//
// NOT VERSIONED: this read-back is a fixed-size layout with no magic/version byte
// (unlike the scene delta). The drift guard is the byte-length check on both
// sides — the TS parser throws on a buffer shorter than `FRAME_METRICS_BYTES`, and
// the round-trip test pins the layout. Adding `instance_rebakes` (9b.11) grows the
// buffer 104 → 108, which the length check + the bumped constant honor in lockstep.
// The dev-tools per-pass timing block appends 11 u32 µs fields (108 → 152) the
// same way — fields ADDED at the END, existing offsets unchanged.
//
// BYTE LAYOUT (all little-endian; the field order + types are LOAD-BEARING — the
// TS parser mirrors them EXACTLY). Counts are `u32`; byte figures (which can run
// to hundreds of MiB) are `f64` so they never truncate:
//
//   off  type  field
//   ───  ────  ─────────────────────────────────────────────
//     0  u32   frame_type               (0 Full, 1 Partial)
//     4  u32   tiles_painted
//     8  u32   tiles_pending_remaining
//    12  u32   cache_hits
//    16  u32   cache_misses
//    20  u32   tiles_rerastered
//    24  u32   evictions
//    28  u32   save_layers
//    32  u32   effect_rebakes
//    36  u32   instance_rebakes
//    40  u32   paint_walk_nodes
//    44  u32   reindex_active           (0 / 1)
//    48  u32   image_decodes
//    52  u32   delta_apply_us
//    56  u32   vram_resource_count
//    60  f64   vram_resource_bytes      (the GATE number)
//    68  f64   vram_purgeable_bytes
//    76  f64   vram_tile_est
//    84  f64   vram_instance_est
//    92  f64   vram_image_est
//   100  f64   vram_text_atlas_residual
//   ── per-pass frame timing (dev-tools profiler), all u32 µs, appended after VRAM ──
//   108  u32   reindex_us
//   112  u32   decode_us
//   116  u32   instance_snapshot_us
//   120  u32   text_layout_us
//   124  u32   tile_paint_us
//   128  u32   blit_visible_us
//   132  u32   blit_backdrop_us
//   136  u32   blit_chrome_us
//   140  u32   flush_submit_us
//   144  u32   total_frame_us
//   ── image upload counter (8e.2), appended at the END ──
//   148  u32   image_uploads           (GPU (re)uploads this frame)
//   ── blank-visible-tiles signal (dev-tools), appended at the END ──
//   152  u32   blank_visible_tiles     (visible tiles with no cached texture)
//   156  u32   blit_stretch_milli      (live/bake × 1000; blur proxy, 1000 = sharp)
//   ── snapshot-pool diagnostics, appended at the END ──
//   160  u32   snapshot_variant_count  (cached Variant entries)
//   164  u32   effect_node_count       (scene nodes with ≥1 visible effect)
//   ── ghost / stale-tile detection (bake_scale-mismatch bug), appended at the END ──
//   168  u32   tiles_blitted           (cached tiles composed to screen this frame)
//   172  u32   stale_tiles_blitted     (of those, drawn with a STALE bake factor = ghosts on screen)
//   176  u32   ghosts_pruned           (stale tiles the post-paint ghost-prune dropped)
//   180  u32   bake_scale_milli        (bake_scale × 1000)
//   184  u32   live_scale_milli        (viewport.scale × 1000)
//   ── content-staleness detection (drag-trail / "ślad" bug), appended at the END ──
//   188  u32   stale_content_tiles     (visible tiles whose painted content ≠ live scene = a trail)
//   192  u32   visible_cached_tiles    (denominator: cached tiles projecting on-screen)
//   ── phantom-pixel detection (general correctness probe, opt-in), appended at END ──
//   196  u32   phantom_pixels          (pixels where a cached tile ≠ its clean re-bake = trail/ghost)
//   200  u32   phantom_checked         (1 if the probe ran this frame, else 0)
//   204  u32   phantom_us              (µs in the phantom probe — its OWN pass, NOT folded into tile_paint)
//   ── paint breakdown (per-kind + per-op draw tally, drill-down attribution), appended at END ──
//   208  u32   paint.rect              ┐ per-KIND shapes painted this frame
//   212  u32   paint.frame             │
//   216  u32   paint.ellipse           │
//   220  u32   paint.line              │
//   224  u32   paint.arrow             │
//   228  u32   paint.path              │
//   232  u32   paint.slice             │
//   236  u32   paint.section           │
//   240  u32   paint.image             │
//   244  u32   paint.instance          │
//   248  u32   paint.text              ┘
//   252  u32   paint.solid_fills       ┐ per-OP draw operations this frame
//   256  u32   paint.gradient_fills    │
//   260  u32   paint.strokes           │
//   264  u32   paint.glyph_runs        │
//   268  u32   paint.image_draws       │
//   272  u32   paint.clips             │
//   276  u32   paint.drop_shadows      │
//   280  u32   paint.inner_shadows     │
//   284  u32   paint.blur_layers       ┘
//   ───
//   288  u32   text_nodes_scanned      (text nodes the layout pre-pass iterated — the O(N) driver)
//   292  u32   text_nodes_laid_out     (of those, actually re-laid-out; scanned >> laid_out = pure scan)
//   296  u32   retained_tiles          (previous-gen snapshots live at frame end — the settle retain under-layer)
//   ── retained-generation VRAM attribution (FIX #18), appended at the END ──
//   300  f64   vram_retained_est       (Σ w×h×4 over retained_prev — the settle spike, split out of the residual)
//   308  = FRAME_METRICS_BYTES (fixed; no `_len` companion needed)

/// Static return buffer for `read_frame_metrics`. Safe because the core is
/// single-threaded (one main thread, one render): JS reads the bytes
/// synchronously before the next `read_frame_metrics` overwrites them.
static mut FRAME_METRICS_BUF: [u8; FRAME_METRICS_BYTES] = [0; FRAME_METRICS_BYTES];

/// Serialize the LAST `render` frame's `FrameMetrics` + the current
/// `vram_report()` into the static buffer (layout above) and return its pointer.
/// JS reads `FRAME_METRICS_BYTES` bytes off the heap and parses them with
/// `parseFrameMetrics`. Before the first frame / when uninitialized, the metrics
/// are all-zero and the VRAM numbers reflect an empty resource cache.
#[no_mangle]
pub extern "C" fn read_frame_metrics() -> *const u8 {
    let m = frame_metrics();
    let v = STATE.with(|s| {
        s.borrow()
            .as_ref()
            .map(|state| state.vram_report())
            .unwrap_or_default()
    });

    // Pack the layout into the static buffer via the shared, natively-tested
    // packer (`render::engine::pack_frame_metrics`) — same bytes on both targets.
    // `&mut *(&raw mut …)` takes a slice over the mutable static without forming a
    // long-lived reference.
    let buf = unsafe { &mut *(&raw mut FRAME_METRICS_BUF) };
    pack_frame_metrics(&m, &v, buf);

    // SAFETY: single-threaded; the static outlives the call, JS reads
    // FRAME_METRICS_BYTES bytes synchronously before the next call overwrites it.
    (&raw const FRAME_METRICS_BUF) as *const u8
}

// ──────────────────── PRODUCTION TEXT GEOMETRY READ-BACK (C.1) ──────────────
//
// The `pos↔rect` primitive over the PRODUCTION per-node text-layout cache
// (filled by the `render()` pre-pass). Each export forwards to the matching
// `RenderState` query and marshals the result into a static buffer (the
// pointer-out-of-wasm convention). All returned geometry is in NODE-LOCAL PAINT
// coords WITH the vertical-align shift folded in (see the `RenderState` methods).

/// Static return buffer for `caret_rect_for` — packed `[x, y, height]`, 3 LE f32.
static mut TEXT_CARET_BUF: [f32; 3] = [0.0; 3];

/// Heap return buffers for the variable-length read-backs. The selection-rect
/// list and the snapshot are length-prefixed (the snapshot embeds its own
/// header); `*_len` reports the byte length so JS reads the exact slice. Held in
/// statics so the pointer outlives the call; the single-threaded core overwrites
/// them on the next call to the SAME export (JS reads synchronously).
static mut TEXT_SELECTION_BUF: Vec<u8> = Vec::new();
static mut TEXT_SNAPSHOT_BUF: Vec<u8> = Vec::new();

/// Caret rect (packed `[x, y, height]`, 3×f32 LE) for node-level PM `pm_pos`
/// against text node `id`'s cached layout. A cache miss returns `[0, 0, 0]`.
#[no_mangle]
pub extern "C" fn caret_rect_for(id: u32, pm_pos: u32) -> *const u8 {
    STATE.with(|s| {
        let buf = match s.borrow().as_ref() {
            Some(state) => state.caret_rect_for(id, pm_pos),
            None => [0.0, 0.0, 0.0],
        };
        unsafe {
            TEXT_CARET_BUF = buf;
        }
    });
    // SAFETY: single-threaded; the static outlives the call, JS reads 12 bytes
    // synchronously before the next `caret_rect_for` overwrites it.
    (&raw const TEXT_CARET_BUF) as *const u8
}

/// Selection rects for node-level PM range `from..to` against text node `id`'s
/// cached layout. Returns a pointer to a length-prefixed LE buffer:
/// `u32 rect_count`, then `rect_count × [f32 x, f32 y, f32 w, f32 h]`. Pair with
/// `selection_rects_len` for the byte length.
#[no_mangle]
pub extern "C" fn selection_rects_for(id: u32, from: u32, to: u32) -> *const u8 {
    STATE.with(|s| {
        let buf = match s.borrow().as_ref() {
            Some(state) => state.selection_rects_for(id, from, to),
            None => 0u32.to_le_bytes().to_vec(),
        };
        unsafe {
            TEXT_SELECTION_BUF = buf;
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
/// `id`. A cache miss returns 0.
#[no_mangle]
pub extern "C" fn pm_pos_at_point(id: u32, x: f32, y: f32) -> u32 {
    STATE.with(|s| {
        s.borrow()
            .as_ref()
            .map(|state| state.pm_pos_at_point(id, x, y))
            .unwrap_or(0)
    })
}

/// Serialize the minimal layout snapshot for text node `id` into the static
/// buffer and return its pointer; pair with `text_layout_snapshot_len`. A cache
/// miss / no source text yields an empty buffer (`text_layout_snapshot_len == 0`).
#[no_mangle]
pub extern "C" fn text_layout_snapshot(id: u32) -> *const u8 {
    STATE.with(|s| {
        let buf = match s.borrow().as_ref() {
            Some(state) => state.text_layout_snapshot(id),
            None => Vec::new(),
        };
        unsafe {
            TEXT_SNAPSHOT_BUF = buf;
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
// label string, for the container-label collision avoidance, spec §14.4).

/// Static return buffer for `text_extents` — packed `[content_width, total_height]`,
/// 2 LE f32. Matches C.1's static-buffer-plus-pointer convention (`caret_rect_for`).
static mut TEXT_EXTENTS_BUF: [f32; 2] = [0.0; 2];

/// Laid-out extents (packed `[content_width, total_height]`, 2×f32 LE) for text
/// node `id`'s cached layout. A cache miss returns `[0, 0]`.
#[no_mangle]
pub extern "C" fn text_extents(id: u32) -> *const u8 {
    STATE.with(|s| {
        let buf = match s.borrow().as_ref() {
            Some(state) => state.text_extents(id),
            None => [0.0, 0.0],
        };
        unsafe {
            TEXT_EXTENTS_BUF = buf;
        }
    });
    // SAFETY: single-threaded; the static outlives the call, JS reads 8 bytes
    // synchronously before the next `text_extents` overwrites it. `&raw const`
    // reads the address without forming a reference to the mutable static.
    (&raw const TEXT_EXTENTS_BUF) as *const u8
}

// ──────────────────── EYEDROPPER PIXEL READ-BACK (9b.7) ─────────────────────
//
// The ONLY renderer→TS PIXEL channel besides the text-layout snapshots. After
// The eyedropper picks a color from the GL/Skia surface render-core paints.
// `sample_pixels(x, y, w, h)`
// reads a screen-space device-pixel rect off the on-screen surface as tightly-
// packed UNPREMULTIPLIED RGBA8888 (top-left origin, w*h*4 bytes); the JS side
// reads `sample_pixels_len` bytes off the heap. Same static-Vec + pointer
// convention as `selection_rects_for`.

/// Heap return buffer for `sample_pixels`. Held in a static so the pointer
/// outlives the call; the single-threaded core overwrites it on the next
/// `sample_pixels` (JS reads synchronously before the next call).
static mut SAMPLE_PIXELS_BUF: Vec<u8> = Vec::new();

/// Read a `w × h` device-pixel rect of the on-screen surface at top-left origin
/// `(x, y)` into the static buffer and return its pointer; pair with
/// `sample_pixels_len`. The bytes are UNPREMULTIPLIED RGBA8888, row-major,
/// top-left first — Skia returns logical (top-left) pixels regardless of the
/// surface origin, so a web Ganesh-GL (BottomLeft) surface reads the SAME screen
/// space as native Metal (no manual Y-flip on the JS side). An out-of-bounds /
/// non-positive / failed read yields an empty buffer (`sample_pixels_len == 0`).
#[no_mangle]
pub extern "C" fn sample_pixels(x: i32, y: i32, w: i32, h: i32) -> *const u8 {
    STATE.with(|s| {
        let buf = match s.borrow_mut().as_mut() {
            Some(state) => state.sample_pixels(x, y, w, h),
            None => Vec::new(),
        };
        unsafe {
            SAMPLE_PIXELS_BUF = buf;
        }
    });
    // SAFETY: single-threaded; the static Vec's buffer outlives the call, JS reads
    // `sample_pixels_len` bytes synchronously before the next call overwrites it.
    // `&raw const` reads the data pointer without forming a reference to the
    // mutable static (matches `selection_rects_for`).
    unsafe { (*(&raw const SAMPLE_PIXELS_BUF)).as_ptr() }
}

/// Byte length of the last `sample_pixels` buffer (call AFTER it).
#[no_mangle]
pub extern "C" fn sample_pixels_len() -> usize {
    // SAFETY: single-threaded read of the static buffer's length.
    unsafe { (*&raw const SAMPLE_PIXELS_BUF).len() }
}

// ─────────────────────── OFFSCREEN EXPORT (X2) ──────────────────────────────
//
// An export is a BUDGETED, RESUMABLE JOB, and JS drives it exactly the way JS
// already drives `render`. Four exports, in call order:
//
//   1. `export_node` (a node's subtree at `scale`× its world visual bounds, as
//      PNG `format` 0 / JPEG `format` 1 @ `quality`) or `export_region` (the
//      ordered roots through an explicit world-to-screen camera) ENQUEUES the
//      request, and starts it when nothing is ahead of it. Neither produces
//      bytes.
//   2. `export_step(budget_ms)` advances it: `0` = Full (finished), `1` =
//      Partial (call again next frame), `-1` = the core is uninitialized.
//   3. `export_take` stashes the finished bytes into the static buffer and
//      returns its pointer; `export_take_len` reports that buffer's byte length
//      (the same static-Vec + pointer + `_len` convention as `sample_pixels` /
//      the text snapshots — JS copies that many bytes off `HEAPU8` before the
//      next call).
//
// The step belongs to JS because JS owns the frame. Draining the job inside the
// start call would block the canvas for the whole export — precisely what the
// job exists to stop.
//
// Only ONE export runs at a time, but a second request is queued rather than
// displacing it. Render-core owns the queue and outcome; this shim retains ids
// solely to preserve the current ordered take ABI. A zero-length take maps any
// explicit non-completed outcome to the ABI's legacy "no export" result, which
// the TypeScript caller reports rather than downloading a broken file.

/// Heap return buffer for `export_take`. Held in a static so the pointer outlives
/// the call; overwritten on the next `export_take` (JS reads synchronously first).
static mut EXPORT_BUF: Vec<u8> = Vec::new();
thread_local! {
    static EXPORT_IDS: RefCell<std::collections::VecDeque<u32>> = const { RefCell::new(std::collections::VecDeque::new()) };
}

/// ENQUEUE an offscreen export of node `id`'s subtree at `scale`× its world
/// visual bounds, encoded as `format` (0 = PNG, 1 = JPEG @ `quality`). Produces
/// no bytes — drive the job with `export_step`, then collect with `export_take`.
/// A request made while another export is unanswered waits its turn behind it.
#[no_mangle]
pub extern "C" fn export_node(id: u32, scale: f32, format: u32, quality: u32, contents_only: u32) {
    STATE.with(|s| {
        if let Some(state) = s.borrow_mut().as_mut() {
            let request_id = state.begin_node_export(NodeExportRequest {
                node_id: id,
                scale,
                format,
                quality,
                contents_only: contents_only != 0,
            });
            EXPORT_IDS.with(|ids| ids.borrow_mut().push_back(request_id));
        }
    });
}

/// ENQUEUE an export of the ordered scene roots into an explicit world-to-screen
/// region. Reuses the canonical offscreen export painter and never samples the
/// live frame. Produces no bytes, and waits its turn — see `export_node`.
#[no_mangle]
pub extern "C" fn export_region(
    viewport_x: f32,
    viewport_y: f32,
    scale: f32,
    width: f32,
    height: f32,
    dpr: f32,
    background_rgb: u32,
) {
    let request = RegionExportRequest {
        viewport_x,
        viewport_y,
        scale,
        width,
        height,
        dpr,
        background_rgb,
    };
    STATE.with(|s| {
        if let Some(state) = s.borrow_mut().as_mut() {
            let request_id = state.begin_region_export(request);
            EXPORT_IDS.with(|ids| ids.borrow_mut().push_back(request_id));
        }
    });
}

/// Advance the in-flight export within `budget_ms`. Returns `0` when the job is
/// finished — the bytes are ready via `export_take` — or when there is no job at
/// all; `1` when the budget was spent with work left (call again next frame);
/// and `-1` when the core is uninitialized (`init_gl` not called / failed).
/// Callers must treat a negative return as "not ready", NOT as a Partial to
/// re-arm on — the same contract `render` carries.
///
/// The budget is measured by the internal `MonotonicClock`
/// (`emscripten_get_now()`), which advances during this synchronous call. Every
/// call advances BEFORE it checks the budget, so any budget — including `0.0` and
/// `NaN` — still converges instead of spinning.
#[no_mangle]
pub extern "C" fn export_step(budget_ms: f64) -> i32 {
    STATE.with(|s| match s.borrow_mut().as_mut() {
        Some(state) => {
            let ready = EXPORT_IDS.with(|ids| {
                ids.borrow()
                    .front()
                    .is_some_and(|id| state.export_status(*id) == ExportStatus::OutcomeReady)
            });
            if ready {
                0
            } else {
                match state.export_step(budget_ms, &MonotonicClock) {
                    FrameType::Full => 0,
                    FrameType::Partial => 1,
                }
            }
        }
        None => -1,
    })
}

/// Stash the finished export's bytes into the static buffer and return its
/// pointer. Pair with `export_take_len` (call AFTER).
///
/// ONE TAKE ANSWERS ONE REQUEST by taking that request id's explicit outcome.
#[no_mangle]
pub extern "C" fn export_take() -> *const u8 {
    STATE.with(|s| {
        let id = EXPORT_IDS.with(|ids| ids.borrow_mut().pop_front());
        let buf = match (s.borrow_mut().as_mut(), id) {
            (Some(state), Some(id)) => match state.take_export_outcome(id) {
                Some(ExportOutcome::Completed(bytes)) => bytes,
                _ => Vec::new(),
            },
            (Some(_), None) => Vec::new(),
            (None, _) => Vec::new(),
        };
        unsafe {
            EXPORT_BUF = buf;
        }
    });
    // SAFETY: single-threaded; the static Vec's buffer outlives the call, JS reads
    // `export_take_len` bytes synchronously before the next call overwrites it.
    // `&raw const` reads the data pointer without forming a reference to the mutable
    // static (matches `sample_pixels`).
    unsafe { (*(&raw const EXPORT_BUF)).as_ptr() }
}

/// Byte length of the last `export_take` buffer (call AFTER it).
#[no_mangle]
pub extern "C" fn export_take_len() -> usize {
    // SAFETY: single-threaded read of the static buffer's length.
    unsafe { (*&raw const EXPORT_BUF).len() }
}

// ─────────────────────── OFFSCREEN NODE PDF EXPORT (5.6) ─────────────────────
//
// Emit node `id`'s subtree as a resolution-independent VECTOR PDF (`RenderState::
// export_node_pdf` → the `export::pdf` krilla emitter). Vector, so there is NO
// scale/format/quality — only `id` + `contents_only`. SYNCHRONOUS, unlike the
// raster export above: emitting a vector page draws no pixels and runs no text
// batches, so there is no divisible cost to budget and no job to step. One call
// serializes into the static buffer and returns the pointer, THEN
// `export_node_pdf_len`; the JS side copies that many bytes off `HEAPU8` before
// the next call (the same static-Vec + pointer + `_len` convention the raster
// export uses for `export_take`). An empty buffer (`export_node_pdf_len == 0`)
// signals a HARD `PdfExportError` (unknown / hidden / degenerate root) — the TS
// caller reports it rather than saving a broken file (never-silent). This maps
// the emitter's report exactly onto the raster export's bytes-or-empty path.
//
// NOTE: the emitter ALSO returns an `ExportReport` of lossy-but-representable
// degradations (angular/diamond flatten, effect rasterization, …); those are
// dropped here — this FFI carries only the bytes, mirroring the raster path's
// empty report. Marshaling the PDF degradation report across the FFI is a
// follow-up (TODO(5.6-report)); the emitter still records them, and every HARD
// failure fails loudly via the empty buffer.

/// Heap return buffer for `export_node_pdf`. Held in a static so the pointer
/// outlives the call; overwritten on the next `export_node_pdf` (JS reads first).
static mut EXPORT_NODE_PDF_BUF: Vec<u8> = Vec::new();

/// Emit node `id`'s subtree as a VECTOR PDF (`contents_only != 0` frames to the
/// node's own box; `0` unions the whole subtree), stash the bytes into the static
/// buffer, and return its pointer. Pair with `export_node_pdf_len` (call AFTER). A
/// hard `PdfExportError` (or an uninitialized core) yields an EMPTY buffer.
#[no_mangle]
pub extern "C" fn export_node_pdf(id: u32, contents_only: u32) -> *const u8 {
    STATE.with(|s| {
        let buf = match s.borrow_mut().as_mut() {
            Some(state) => state
                .export_node_pdf(id, contents_only != 0)
                .map(|(bytes, _report)| bytes)
                .unwrap_or_default(),
            None => Vec::new(),
        };
        unsafe {
            EXPORT_NODE_PDF_BUF = buf;
        }
    });
    // SAFETY: single-threaded; the static Vec's buffer outlives the call, JS reads
    // `export_node_pdf_len` bytes synchronously before the next call overwrites it.
    // `&raw const` reads the data pointer without forming a reference to the mutable
    // static (matches `export_take`).
    unsafe { (*(&raw const EXPORT_NODE_PDF_BUF)).as_ptr() }
}

/// Byte length of the last `export_node_pdf` buffer (call AFTER it).
#[no_mangle]
pub extern "C" fn export_node_pdf_len() -> usize {
    // SAFETY: single-threaded read of the static buffer's length.
    unsafe { (*&raw const EXPORT_NODE_PDF_BUF).len() }
}

/// Rendered width of the UTF-8 label string at `[ptr, len)` measured with the
/// bundled Inter at `font_size` (device units). Returns 0.0 on a null/empty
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
            .map(|state| state.measure_label(&text, font_size))
            .unwrap_or(0.0)
    })
}
