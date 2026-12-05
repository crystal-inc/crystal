// Per-frame measurement counters (phase 8a.1) — the first piece of the
// measurement harness that gates the whole phase.
//
// PURE OBSERVABILITY. None of these counters is a render-correctness signal:
// they are `u32`/`u8` tallies the render loop bumps at the existing work sites
// and the (later) export/bench reads ONCE per frame. The render loop NEVER
// branches on them. This is the SAME contract as the pre-existing
// `render::paint::save_layer_count` telemetry — which this module generalizes
// (the `save_layers` field folds in that tally; see `paint.rs`
// `bump_save_layer_count`).
//
// THREAD-LOCAL MODEL (native-safe). The counters live in a thread-local
// `RefCell<FrameMetrics>`, the SAME model as `save_layer_count`'s thread-local
// `Cell<u32>`: one tally per render thread (the WASM main thread, or a native
// bench thread). It works identically on `wasm32-unknown-emscripten` (single
// main thread) and natively (the 8a.2 Metal bench), so the counters are
// reachable from the LIBRARY `RenderState`, not only the emscripten FFI shim.
//
// LIFECYCLE. `RenderState::render` calls `reset_frame_metrics()` at frame start
// (at EXACTLY the point `reset_save_layer_count()` is called today, before any
// tile painting), the work sites bump their counters across the frame, and the
// consumer snapshots the whole struct with `frame_metrics()` after the frame.

use std::cell::{Cell, RefCell};

/// One render frame's measurement counters. All fields are plain integers,
/// `Default`-zeroed at frame start. A `Copy` snapshot is handed out by
/// `frame_metrics()` so the consumer reads a stable value with no borrow held.
///
/// FIELD SEMANTICS (each is bumped at one existing work site — see the bump
/// call in `render::engine` / `render::paint` / `render::effects` /
/// `tiles::pool`):
#[derive(Default, Clone, Copy, Debug, PartialEq, Eq)]
pub struct FrameMetrics {
    /// The frame outcome: `0` Full (schedule drained), `1` Partial (budget hit).
    /// Set once at the end of `render` from the `FrameType` the loop returned.
    pub frame_type: u8,
    /// Tiles actually painted this frame (the `run_frame` painted count).
    pub tiles_painted: u32,
    /// Tiles still scheduled but unpainted when the frame ended (`pending.len()`
    /// — `0` on a `Full` frame).
    pub tiles_pending_remaining: u32,
    /// Per-tile cache HITS: a SCHEDULED tile whose texture was already resident
    /// before the paint closure ran. COUNTING SEMANTICS: only tiles that reach
    /// `paint_one_tile` (i.e. are scheduled/re-baked this frame) are counted — a
    /// warm cached + clean tile is BLITTED straight to the screen without being
    /// scheduled, so it's counted as NEITHER a hit nor a miss. A fully warm-idle
    /// frame therefore shows `hits == misses == 0` (everything blitted, nothing
    /// scheduled), not "all hits".
    pub cache_hits: u32,
    /// Per-tile cache MISSES: a SCHEDULED tile with no resident texture (a fresh
    /// rasterization). Non-zero on the cold first frame. Same scheduled-only
    /// counting semantics as `cache_hits` — a warm blitted tile reaches neither
    /// counter.
    pub cache_misses: u32,
    /// Tiles actually rasterized this frame (the paint closure ran). Today this
    /// equals `cache_misses` (a tile only paints when uncached), but it is a
    /// distinct counter so a future re-bake-of-cached-tile path (8d) is captured
    /// without conflating the two.
    pub tiles_rerastered: u32,
    /// Texture-pool evictions (`TexturePool::evict_farthest`) this frame.
    pub evictions: u32,
    /// `save_layer` calls the paint walk made this frame — the SAME tally as the
    /// legacy `save_layer_count` (folded in via `paint.rs::bump_save_layer_count`).
    pub save_layers: u32,
    /// LIVE effect filter chains built this frame (drop/inner shadow chains +
    /// layer-blur `save_layer`s), summed over every painted tile. Effects bake
    /// INTO tiles (audit BLOK 4 / P4 — no per-leaf snapshot cache), so this is
    /// the re-filter volume: ~0 at rest (tiles cached), spikes on a fresh bake.
    pub effect_rebakes: u32,
    /// Variant SNAPSHOTS baked this frame (8d.3) — one per variant subtree
    /// actually re-rendered into an offscreen surface. A cache HIT (a within-band
    /// blit of an existing snapshot, shared across instances) does NOT bump this,
    /// so it counts re-bakes: the cold frame bakes once per referenced variant, a
    /// warm idle frame bakes 0, a zoom-step crossing or content change re-bakes the
    /// affected variants. Distinct from `effect_rebakes` (live chains vs variants).
    pub instance_rebakes: u32,
    /// Candidate nodes VISITED across all painted tiles this frame (summed over
    /// the per-tile DFS). THE number that validates the tiling hypothesis: it
    /// must stay ~flat as scene size grows.
    pub paint_walk_nodes: u32,
    /// `1` if the timesliced settle-reindex cursor was active this frame, else
    /// `0`.
    pub reindex_active: u8,
    /// Image-asset decodes performed in the decode pre-pass this frame.
    pub image_decodes: u32,
    /// Image-asset GPU-texture (re)uploads performed this frame (8e.2 Lever 3).
    /// Gated by `MAX_IMAGE_UPLOADS_PER_FRAME` so a pathological batch (a fast
    /// pan over many heavy images) spreads its uploads across frames instead of
    /// freezing one frame for seconds. Distinct from `image_decodes` — a
    /// re-upload after eviction / a zoom-band crossing uploads WITHOUT decoding.
    pub image_uploads: u32,
    /// Visible tiles with NO cached texture at this frame's schedule time — the
    /// content the user SEES blank until the frame paints it (dev-tools). A
    /// non-zero value on a frame that wakes after a long idle gap is the
    /// "tiles only appear on interaction" symptom made measurable; 0 on a settled
    /// view means the whole visible region is cached. Only set on a fresh schedule
    /// (a Partial continuation reuses the prior schedule and leaves it 0).
    pub blank_visible_tiles: u32,
    /// Blit STRETCH × 1000 (dev-tools): `live_scale / bake_scale × 1000`. The
    /// stale-scale blit upscales tiles baked at `bake_scale` to the live scale, so
    /// this is the DIRECT blur proxy — 1000 = baked at the live scale (perfectly
    /// sharp), > 1000 = upscaled (blurry, e.g. 1400 = 1.4× soft), < 1000 = downscaled
    /// (sharp/supersampled). Stuck > 1000 across a settled view = a re-tile that
    /// should have fired but didn't (cross-check with `reindex_active`).
    pub blit_stretch_milli: u32,
    // ── GHOST / STALE-TILE DETECTION (bake_scale-mismatch bug) ───────────────
    /// Total cached tiles composed to the screen in `blit_visible` this frame
    /// (after the off-screen cull) — the denominator for `stale_tiles_blitted`.
    pub tiles_blitted: u32,
    /// Of `tiles_blitted`, how many were drawn with a STALE bake factor
    /// (`|bake_factor − bake_scale·dpr| > 1e-3`): tiles baked at a DIFFERENT scale
    /// than the current band, stretch-blitted at their own projection. Non-zero
    /// DURING a zoom is expected (the stale-scale blit fills while the re-bake
    /// catches up); non-zero on the LAST frame before the loop sleeps = the screen
    /// is STUCK showing ghosts (the "larger element reappears" bug) — the
    /// ghost-prune runs AFTER this blit and render-on-demand never re-composes.
    pub stale_tiles_blitted: u32,
    /// Tiles the post-paint ghost-prune dropped this frame (stale bake factor,
    /// `reindex_cursor` idle). Steady churn at rest = ghosts that keep coming back.
    pub ghosts_pruned: u32,
    /// `bake_scale × 1000` — the scale the grid is indexed at + tiles are baked at.
    pub bake_scale_milli: u32,
    /// `viewport.scale × 1000` — the live (on-screen) scale. `blit_stretch_milli`
    /// ≈ `live_scale_milli / bake_scale_milli × 1000`; these give the absolutes.
    pub live_scale_milli: u32,
    // ── CONTENT-STALENESS DETECTION (drag-trail / "ślad" bug) ────────────────
    /// Visible cached tiles whose PAINTED content no longer matches the live
    /// scene this frame: the per-tile content fingerprint (node-set + effective
    /// geometry covering its world footprint) stamped at bake ≠ recomputed now.
    /// A node moved / resized inside the tile's region but the tile was never
    /// re-baked, so it blits stale pixels — THE direct signal for a drag trail
    /// or "weird trail left behind". Non-zero on the LAST frame before the loop
    /// sleeps = a trail is STUCK on screen (re-bake never fired for that tile).
    pub stale_content_tiles: u32,
    /// Total cached tiles projecting onto the live screen this frame — the
    /// denominator for `stale_content_tiles` (e.g. "3 / 28 tiles stale").
    pub visible_cached_tiles: u32,
    // ── PHANTOM-PIXEL DETECTION (general correctness probe, opt-in) ───────────
    /// GENERAL phantom-content count: pixels where a visible cached tile differs
    /// from a FRESH, clean re-bake of the same tile (beyond an AA threshold). A
    /// non-zero value means the screen shows content a correct render would NOT
    /// produce — a drag/pan TRAIL, a ghost, stale residue, or (inversely) missing
    /// content. Unlike the scene/scale/content-hash metrics, this compares actual
    /// PIXELS, so it catches paint-correctness bugs invisible to those. Computed
    /// only while the `phantom_check` toggle is on AND the view is at rest (a
    /// mid-zoom stale-scale tile legitimately differs, so motion frames are
    /// skipped). Tiles with ASYNC content (images decoding, text during FOUT,
    /// instance / effect snapshots) are EXCLUDED — their cached state lawfully lags
    /// a fresh re-bake, which would otherwise read as a false phantom. So the count
    /// reflects SYNCHRONOUS content (shapes / paths / fills). 0 when the toggle off.
    pub phantom_pixels: u32,
    /// `1` if the phantom-pixel probe actually RAN this frame (toggle on + at
    /// rest), else `0`. Distinguishes "checked, found 0" from "not checked", so a
    /// 0 in `phantom_pixels` isn't misread as "verified clean" when it was skipped.
    pub phantom_checked: u32,
    /// Wall-clock µs spent in the phantom-pixel probe this frame (re-bake every
    /// visible sync tile + two GPU read-backs per tile). It is REAL main-thread
    /// work, so it counts toward the per-pass render cost — but as its OWN pass, NOT
    /// folded into `tile_paint_us` (the probe runs after the tile-paint timer is
    /// stamped). 0 when the toggle is off. Without this split, enabling the probe
    /// made `tile_paint_us` balloon (e.g. 76 ms) and read as scene-paint cost.
    pub phantom_us: u32,
    /// Wall-clock microseconds spent in `apply_deltas` since the last frame
    /// reset. Measured with the injected `Clock` (native `Instant`, wasm
    /// `emscripten_get_now`). Accumulates across every `apply_deltas` between two
    /// `reset_frame_metrics()` calls. Delta application happens between render
    /// calls, so its timing first accumulates in a pending bucket and is transferred
    /// into exactly the next frame at reset time.
    pub delta_apply_us: u32,
    // ── PER-PASS FRAME TIMING (dev-tools profiler foundation) ────────────────
    //
    // Wall-clock microseconds spent in each MAJOR pass of one `render()` call,
    // measured at pass boundaries only (a handful of `now_us()` reads per frame —
    // never inside a hot per-node loop, so the overhead is negligible). Uses a
    // REAL monotonic clock (`now_us`, backed by `std::time::Instant`), NOT the
    // injected deterministic `Clock` the timeslice uses — that would report fake
    // µs. Each field is the time of ONE pass; `total_frame_us` is the whole
    // `render()` and ≈ the sum of the passes (within a small slop for the
    // unattributed glue between them). `delta_apply_us` (above) is the matching
    // pre-frame timing for the delta apply that happens BETWEEN frames.
    /// µs in the timesliced settle-reindex slice (`run_settle_reindex_slice`).
    /// ~0 on a frame with no reindex in flight.
    pub reindex_us: u32,
    /// µs decoding referenced image assets in the pre-pass
    /// (`decode_referenced_assets`). ~0 when nothing references an undecoded asset.
    pub decode_us: u32,
    /// µs baking referenced variant snapshots (`snapshot_referenced_variants`).
    /// ~0 when no instances reference an un-snapshotted variant.
    pub instance_snapshot_us: u32,
    /// µs laying out text nodes in the pre-pass (`layout_text_nodes`). ~0 when no
    /// text node's layout is missing/stale. DISJOINT from `override_text_us` —
    /// the instance-override text pass is timed separately (see below), so the
    /// two never double-count.
    pub text_layout_us: u32,
    /// µs draining effective occurrence paragraph layouts under the shared frame
    /// deadline. Occurrence discovery is included in resource/decode preparation;
    /// compare their combined cost when assessing preparation changes. Base text
    /// layout is timed separately by `text_layout_us`.
    pub override_text_us: u32,
    /// µs in the per-tile paint loop (`run_frame` → `paint_one_tile`) — the BIG
    /// one. ~0 on a pure pan (everything blitted from cache, nothing scheduled).
    pub tile_paint_us: u32,
    /// µs composing cached tiles onto the screen (`blit_visible`, incl. the
    /// canvas-background pass). Nonzero every frame (the screen is always recomposed).
    pub blit_visible_us: u32,
    /// µs in the screen-space chrome pass (`blit_chrome`). ~0 with empty chrome.
    pub blit_chrome_us: u32,
    /// µs in the GPU `flush_and_submit` (command-buffer submit). The cost of the
    /// frame's drawing actually reaching the GPU.
    pub flush_submit_us: u32,
    /// µs upgrading DEFERRED image assets after submit (`upgrade_deferred_assets`).
    /// The placeholder-then-upgrade path decodes a never-decoded asset AFTER the
    /// visible frame is submitted, and the FIRST such decode is budget-exempt — so
    /// this pass can run into the hundreds of milliseconds on the frame that
    /// introduces a heavy image, while every other timer stays small. ~0 once the
    /// referenced assets are resident.
    pub asset_upgrade_us: u32,
    /// µs in POST-FRAME CACHE HOUSEKEEPING: the CPU decoded-raster budget sweep,
    /// the `bake_factors` / `tile_content_versions` prune back to the live texture
    /// pool, the ghost-tile prune, and the retained-previous-generation coverage
    /// drain. Four full-map sweeps that run unconditionally every frame, whose
    /// cost grows with the CACHE, not with the work the frame did.
    pub housekeeping_us: u32,
    /// µs in the CROSS-POOL PRIORITY EVICTION (`run_priority_eviction_if_over_target`).
    /// Cheap when under the soft VRAM target (one resource-cache read); once over
    /// it, a whole-pool walk plus GPU synchronisation. Splitting it out is what
    /// makes "the frame went long because we were over the VRAM target" legible
    /// instead of appearing as unattributed time.
    pub eviction_us: u32,
    /// µs in the CONTENT-STALENESS diagnostic scan (`count_content_staleness`) that
    /// produces `stale_content_tiles` / `visible_cached_tiles`. Pure observability
    /// work charged to every frame — measured so the instrument's own cost is
    /// visible rather than hidden inside the frame total.
    pub staleness_us: u32,
    /// µs for the WHOLE `render()` call (start to return). ≈ the sum of the
    /// per-pass fields, plus the unattributed glue between them — which is now
    /// reported explicitly as `unattributed_frame_us`.
    pub total_frame_us: u32,
    /// µs of `total_frame_us` that NO pass timer accounts for:
    /// `total_frame_us − Σ(per-pass timers inside render())`, saturating at 0.
    ///
    /// This is the honesty field. The pass list has never spanned the whole frame,
    /// and a step nobody timed (a whole-scene walk, an unbudgeted decode) used to
    /// vanish into `total_frame_us` with no counter naming it. A small value means
    /// the passes explain the frame; a LARGE value means the pass list is
    /// incomplete and the profiler now says so instead of hiding it.
    ///
    /// `delta_apply_us` is deliberately NOT subtracted: it measures work done
    /// BETWEEN frames (inside `apply_deltas`), outside the `render()` bracket that
    /// `total_frame_us` covers, so subtracting it would under-report the residual.
    pub unattributed_frame_us: u32,
    /// Per-frame paint breakdown — WHAT the tile-paint walk drew, by node KIND and
    /// draw OPERATION. See `PaintBreakdown`. Not surfaced in the profiler by default
    /// (streamed for AI; revealed on a spike click). Bumped at each draw site.
    pub paint: PaintBreakdown,
    /// TEXT PRE-PASS INSTRUMENTATION (layout-cull investigation). Text nodes the
    /// `layout_text_nodes` pre-pass ITERATED this frame — the O(N) scan cost driver.
    pub text_nodes_scanned: u32,
    /// Of `text_nodes_scanned`, how many were actually (re)LAID OUT this frame
    /// (cache-miss). A frame with `scanned` large but `laid_out` ~0 is PURE scan
    /// overhead — the pre-pass paying O(all text) to lay out O(0). The direct proof
    /// for the "text cost is unconditional, not proportional to work" diagnosis.
    pub text_nodes_laid_out: u32,
    /// Resource-discovery steps taken this frame (`prepare_resource_needs`):
    /// occurrences walked plus their image and text continuations. A work
    /// count, so a camera move that re-walks unchanged roots shows here.
    pub resource_discovery_steps: u32,
    /// RETAIN INSTRUMENTATION (coverage-aware retain). Previous-generation tile
    /// snapshots still live at frame end — the `retained_prev` under-layer that
    /// bridges the zoom-settle so the periphery never blanks. > 0 during a settle =
    /// the retain is active + covering; 0 while `blank_visible_tiles` > 0 = the retain
    /// isn't populating (settle path not firing, or a stale WASM without this code).
    pub retained_tiles: u32,
    /// Nested split of the direct partial-translation compose pass. These fields
    /// are diagnostic-only and deliberately excluded from `attributed_pass_us`:
    /// their time is already included in `blit_visible_us`.
    pub direct_candidates_us: u32,
    pub direct_tree_us: u32,
    pub direct_draw_us: u32,
    pub direct_plan_builds: u32,
    // ── AGENT-WRITTEN PROGRAMS ───────────────────────────────────────────────
    /// Animating program nodes on screen this logical frame: nodes whose program
    /// reads the clock or steps a state pass, and component instances that
    /// render such a program, each with a visible tile and a short side of at
    /// least `PROGRAM_LIVE_MIN_DEVICE_PX` device pixels. Each one keeps the loop
    /// awake and repaints its visible tiles every logical frame; 0 means
    /// programs ask for no frames by themselves. Carried over the `Partial`
    /// renders that continue one logical frame.
    pub program_live_visible: u32,
    /// Program sources compiled since the previous frame (compile-cache misses at
    /// registration). Registration happens between renders, so the frame that
    /// first draws a definition reports its compiles.
    pub program_compiles: u32,
    /// Program EFFECT shaders built into tiles this frame (the effect equivalent of
    /// `effect_rebakes`). Bumped by the program effect paint path.
    pub program_effect_bakes: u32,
    /// Program-effect bakes made at a LOWER density than the pixels they feed,
    /// because the full density would pass the device's texture side or the
    /// per-bake pixel budget (the output is softer than the canvas there).
    /// Not on the packed wire yet.
    pub program_effect_density_reductions: u32,
    /// Pointer-reading program nodes on screen this logical frame, counted as
    /// `program_live_visible` is. They repaint only when the pointer they
    /// sample changes; while this is 0 a pointer move asks for no frame.
    pub program_pointer_live_visible: u32,
}

impl FrameMetrics {
    /// Σ of every per-pass timer that measures work INSIDE one `render()` call.
    ///
    /// The passes are DISJOINT by construction — each brackets a contiguous region
    /// of `render` and none nests inside another (`phantom_us` is stamped after
    /// `tile_paint_us` closes; `override_text_us` is stamped separately from
    /// `text_layout_us`) — so the sum is a decomposition, not an over-count.
    ///
    /// EXCLUDES `delta_apply_us`, which times `apply_deltas` BETWEEN frames, i.e.
    /// outside the bracket `total_frame_us` measures.
    ///
    /// ADDING A PASS: add its field here in the same change, or the residual below
    /// silently absorbs it and the profiler goes back to hiding the cost.
    pub fn attributed_pass_us(&self) -> u32 {
        [
            self.reindex_us,
            self.decode_us,
            self.instance_snapshot_us,
            self.text_layout_us,
            self.override_text_us,
            self.tile_paint_us,
            self.phantom_us,
            self.blit_visible_us,
            self.blit_chrome_us,
            self.flush_submit_us,
            self.asset_upgrade_us,
            self.housekeeping_us,
            self.eviction_us,
            self.staleness_us,
        ]
        .iter()
        .fold(0u32, |acc, &v| acc.saturating_add(v))
    }

    /// `total_frame_us − attributed_pass_us()`, saturating at 0 — the frame time no
    /// pass timer explains. Saturating rather than signed: the passes are read from
    /// the same monotonic clock as the total, so a negative can only come from
    /// clock granularity (each pass rounds its own sub-µs tail up), and a "-3 µs"
    /// residual is noise dressed as a finding.
    pub fn compute_unattributed_frame_us(&self) -> u32 {
        self.total_frame_us
            .saturating_sub(self.attributed_pass_us())
    }
}

/// PER-FRAME PAINT ATTRIBUTION ("what made this frame expensive"). Counts, summed
/// over every tile painted this frame, of WHAT the paint walk drew — every node
/// `Kind` plus the cost-driving draw operations. Cheap saturating increments at each
/// draw site (the same `with_metrics` path as `paint_walk_nodes`). Per-(node, tile):
/// a node painted into N tiles counts N times, so totals reflect paint COST, not
/// unique node count. The drill-down behind a tile-paint spike — "76ms = 5000 glyphs
/// + 1200 gradients".
#[derive(Default, Clone, Copy, Debug, PartialEq, Eq)]
pub struct PaintBreakdown {
    // ── per node KIND painted (all 12 Kind variants) ──
    pub rect: u32,
    pub frame: u32,
    pub ellipse: u32,
    pub line: u32,
    pub arrow: u32,
    pub path: u32,
    pub slice: u32,
    pub section: u32,
    pub image: u32,
    pub instance: u32,
    pub text: u32,
    pub group: u32,
    // ── per draw OPERATION (the cost drivers) ──
    /// Solid (single-colour) fills drawn.
    pub solid_fills: u32,
    /// Gradient fills drawn (linear/radial/angular/diamond — far costlier than solid).
    pub gradient_fills: u32,
    /// Stroke passes drawn (incl. dashed).
    pub strokes: u32,
    /// Text runs rasterized (one per `paint_text` run — the glyph-paint cost).
    pub glyph_runs: u32,
    /// Image draws (a `Kind::Image` blit or an image FILL).
    pub image_draws: u32,
    /// Clip pushes (a clipping frame's `clip_path`).
    pub clips: u32,
    /// Drop-shadow effect passes drawn.
    pub drop_shadows: u32,
    /// Inner-shadow effect passes drawn.
    pub inner_shadows: u32,
    /// Layer-blur `save_layer`s pushed (each a Gaussian image-filter layer).
    pub blur_layers: u32,
}

impl PaintBreakdown {
    pub const ZERO: PaintBreakdown = PaintBreakdown {
        rect: 0,
        frame: 0,
        ellipse: 0,
        line: 0,
        arrow: 0,
        path: 0,
        slice: 0,
        section: 0,
        image: 0,
        instance: 0,
        text: 0,
        group: 0,
        solid_fills: 0,
        gradient_fills: 0,
        strokes: 0,
        glyph_runs: 0,
        image_draws: 0,
        clips: 0,
        drop_shadows: 0,
        inner_shadows: 0,
        blur_layers: 0,
    };
}

thread_local! {
    static FRAME_METRICS: RefCell<FrameMetrics> = const { RefCell::new(FrameMetrics {
        frame_type: 0,
        tiles_painted: 0,
        tiles_pending_remaining: 0,
        cache_hits: 0,
        cache_misses: 0,
        tiles_rerastered: 0,
        evictions: 0,
        save_layers: 0,
        effect_rebakes: 0,
        instance_rebakes: 0,
        paint_walk_nodes: 0,
        reindex_active: 0,
        image_decodes: 0,
        image_uploads: 0,
        blank_visible_tiles: 0,
        blit_stretch_milli: 0,
        tiles_blitted: 0,
        stale_tiles_blitted: 0,
        ghosts_pruned: 0,
        bake_scale_milli: 0,
        live_scale_milli: 0,
        stale_content_tiles: 0,
        visible_cached_tiles: 0,
        phantom_pixels: 0,
        phantom_checked: 0,
        phantom_us: 0,
        delta_apply_us: 0,
        reindex_us: 0,
        decode_us: 0,
        instance_snapshot_us: 0,
        text_layout_us: 0,
        override_text_us: 0,
        tile_paint_us: 0,
        blit_visible_us: 0,
        blit_chrome_us: 0,
        flush_submit_us: 0,
        asset_upgrade_us: 0,
        housekeeping_us: 0,
        eviction_us: 0,
        staleness_us: 0,
        total_frame_us: 0,
        unattributed_frame_us: 0,
        paint: PaintBreakdown::ZERO,
        text_nodes_scanned: 0,
        text_nodes_laid_out: 0,
        resource_discovery_steps: 0,
        retained_tiles: 0,
        direct_candidates_us: 0,
        direct_tree_us: 0,
        direct_draw_us: 0,
        direct_plan_builds: 0,
        program_live_visible: 0,
        program_compiles: 0,
        program_effect_bakes: 0,
        program_effect_density_reductions: 0,
        program_pointer_live_visible: 0,
    }) };
}

/// A wall-clock instant for per-pass frame timing. THIS is the REAL monotonic
/// clock — distinct from the injected deterministic `render::Clock` the timeslice
/// budget uses (a test clock would report fake µs). `std::time::Instant` is the
/// monotonic source on BOTH native and `wasm32-unknown-emscripten` (emscripten's
/// libc backs `Instant` with its high-res monotonic clock — the SAME source the
/// already-shipping `apply_deltas` timing reads, see `render::engine`).
///
/// Returns the elapsed microseconds since `start`, saturated into a `u32` (a
/// single pass overflowing ~71 minutes is unreachable; the saturate is belt-and-
/// braces against a pathological clock).
#[inline]
pub fn elapsed_us(start: std::time::Instant) -> u32 {
    start.elapsed().as_micros().min(u32::MAX as u128) as u32
}

/// Take a fresh timing instant for the start of a pass. A thin wrapper over
/// `Instant::now()` so the per-pass timing call sites read uniformly and the REAL
/// clock choice lives in ONE place.
#[inline]
pub fn now() -> std::time::Instant {
    std::time::Instant::now()
}

/// Reset the per-frame counters to all-zero. Called by `RenderState::render` at
/// frame start (before any tile paint) so a snapshot reflects exactly ONE
/// frame's work. EXCEPTION: `delta_apply_us` accumulates BETWEEN frames too (a
/// delta can land between two render frames), but `render`'s reset still zeroes
/// it at frame start — the timing it captures is the work done since the last
/// reset, attributed to the frame that consumes it.
pub fn reset_frame_metrics() {
    let delta_apply_us = PENDING_DELTA_APPLY_US.with(Cell::take);
    FRAME_METRICS.with(|m| {
        *m.borrow_mut() = FrameMetrics {
            delta_apply_us,
            ..FrameMetrics::default()
        }
    });
}

/// Attribute delta work performed between render calls to the next frame that
/// can make that state visible. Keeping this separate from `FRAME_METRICS` is
/// load-bearing: the frame reset must clear the previous render's counters
/// without erasing work performed since that frame.
pub fn record_pending_delta_apply_us(micros: u32) {
    PENDING_DELTA_APPLY_US.with(|pending| {
        pending.set(pending.get().saturating_add(micros));
    });
}

/// Snapshot the current per-frame counters (a `Copy`, so the consumer holds no
/// borrow). Read ONCE per frame by the export/bench after `render`.
pub fn frame_metrics() -> FrameMetrics {
    FRAME_METRICS.with(|m| *m.borrow())
}

/// Mutate the thread-local counters in place. The single write path — every
/// `bump_*`/`set_*` helper and every work site routes through this so the
/// thread-local access stays in one spot.
pub fn with_metrics(f: impl FnOnce(&mut FrameMetrics)) {
    FRAME_METRICS.with(|m| f(&mut m.borrow_mut()));
}

// ──────────────────── DELTA-APPLY ERROR TALLY (render-core-audit P0 #19) ─────
//
// A SESSION-LIFETIME counter, deliberately NOT part of `FrameMetrics` (which
// `reset_frame_metrics` zeroes every `render()` call) — a rejected delta is a
// rare, cross-frame diagnostic event, not a per-frame render statistic. It is
// also NOT part of the `read_frame_metrics` wasm read-back's fixed byte layout
// (growing that wire format needs a matching TS parser change + a new field
// slot, which is out of scope for this fix — the caller already gets full
// context from `apply_deltas`'s own `i32` return value; this counter exists
// only to let `RenderState::apply_deltas` log ONCE instead of once per failed
// call, in case a caller keeps resending the same malformed buffer).
thread_local! {
    static DELTA_ERROR_COUNT: std::cell::Cell<u32> = const { std::cell::Cell::new(0) };
    static PENDING_DELTA_APPLY_US: Cell<u32> = const { Cell::new(0) };
}

/// Bump the cumulative (session-lifetime) count of `apply_deltas` calls that
/// returned an error, and return the count AFTER bumping. Callers log only on
/// the first occurrence (`== 1`) so a caller that keeps resending the same
/// rejected buffer (e.g. before its own re-BULK lands) never spams the console.
pub fn bump_delta_error_count() -> u32 {
    DELTA_ERROR_COUNT.with(|c| {
        let n = c.get().saturating_add(1);
        c.set(n);
        n
    })
}

/// Read the cumulative delta-apply error count (session lifetime, never reset
/// by `reset_frame_metrics`). Exposed for tests.
pub fn delta_error_count() -> u32 {
    DELTA_ERROR_COUNT.with(|c| c.get())
}

/// One VRAM snapshot (phase 8a.2) — the GPU memory the renderer holds.
///
/// GROUND TRUTH vs ATTRIBUTED. `resource_count` / `resource_bytes` /
/// `purgeable_bytes` come straight from Skia's `DirectContext` resource cache —
/// they cover EVERY GPU resource Skia allocated in this context (tile textures,
/// instance snapshots, decoded images, Skia text resources, plus
/// Skia's own internal buffers). `resource_bytes` is the number the GATE caps
/// against. The remaining four fields are a per-pool ATTRIBUTED estimate the
/// caller fills from its own pool sizes; the last (`text_atlas_residual`) is the
/// leftover after subtracting the three known pools and is DIAGNOSTIC-ONLY — it
/// may go negative (clamped to 0) and must NEVER gate anything.
///
/// TILE-POOL BUDGETED VERDICT (the load-bearing 8b question). The tile texture
/// pool's per-slot surfaces are created with `Budgeted::Yes` against the SAME
/// `DirectContext` the screen surface uses (see `render::engine`'s
/// `paint_one_tile` → `gpu::surfaces::render_target(&mut ctx, Budgeted::Yes,
/// …)`), so EVERY cached tile texture IS counted inside `resource_bytes`. The
/// `tiles::pool` "independent + additive" comment refers to the pool's OWN
/// byte-budget bookkeeping (`byte_usage()`), which is a SEPARATE cap from Skia's
/// resource-cache budget — it does not mean the textures live in a different
/// allocator. Consequence for 8b: a unified VRAM budget reading `resource_bytes`
/// already INCLUDES tiles (instance snapshots + decoded images too), so summing
/// `resource_bytes + tile_pool.byte_usage()` would DOUBLE-COUNT the tiles. The
/// `bench` proves this by reading `resource_bytes` before vs after the tile pool
/// fills — the delta tracks `tile_est`.
#[derive(Default, Clone, Copy, Debug, PartialEq)]
pub struct VramReport {
    /// Skia resource-cache live resource COUNT (ground truth).
    pub resource_count: usize,
    /// Skia resource-cache live BYTES — the GATE number. Covers tiles +
    /// instances + images + text atlases + Skia internals.
    pub resource_bytes: usize,
    /// Skia resource-cache PURGEABLE bytes (resources not currently locked; the
    /// cache can free them under pressure). A subset of `resource_bytes`.
    pub purgeable_bytes: usize,
    /// Attributed tile-pool bytes: `tile_count × TILE_BYTES` (EXACT — every slot
    /// is a 512² RGBA8 1 MiB texture).
    pub tile_est: usize,
    /// Attributed instance-snapshot bytes (8d.3): the `SnapshotPool`'s
    /// `Variant`-keyed share (`variant_byte_usage()`) — Σ over cached variant
    /// snapshots of `snapshot_w × snapshot_h × 4`, recorded exactly at bake.
    pub instance_est: usize,
    /// Attributed decoded-image bytes: Σ over decoded assets of
    /// `w × h × 4 × 1.33` (the ×1.33 accounts for the mip chain attached at
    /// decode).
    pub image_est: usize,
    /// Attributed RETAINED previous-generation tile-snapshot bytes (FIX #18): Σ
    /// over `retained_prev` entries of `w × h × 4`. The zoom-settle anti-blank
    /// under-layer — previously invisible here (its bytes landed in the misleading
    /// `text_atlas_residual`), which hid a transient pinned spike of up to the
    /// whole visible set exactly in the settle frame the eviction decides on.
    /// UPPER BOUND: a snapshot whose live tile surface was not yet rewritten
    /// still SHARES the texture (Skia copy-on-write), so the true resident cost
    /// can be lower until the settle re-bake lands. Empty (0) at rest.
    pub retained_est: usize,
    /// Attributed program-effect content bakes: the pre-pass bakes in the
    /// `SnapshotPool` plus the on-demand occurrence bakes, `w × h × 4` each.
    /// Not on the packed frame-metrics wire.
    pub program_effect_est: usize,
    /// Attributed program state buffers: two `w × h × 4` buffers per held
    /// (node, program) state. Not on the packed frame-metrics wire.
    pub program_state_est: usize,
    /// DIAGNOSTIC residual: `resource_bytes − (tile + instance + image)`,
    /// clamped at 0. A rough proxy for the text-atlas + Skia-internal share.
    /// MAY be 0 when the known pools over-estimate vs Skia's packing — never
    /// gate on it.
    pub text_atlas_residual: usize,
    /// DIAGNOSTIC COUNTS (not bytes): `snapshot_variant_count` = cached
    /// `SnapshotKey::Variant` entries (the textures summed in `instance_est`);
    /// `effect_node_count` = scene nodes with ≥1 visible effect (drives the
    /// bake-together re-filter expectations).
    pub snapshot_variant_count: usize,
    pub effect_node_count: usize,
}

/// Read the GROUND-TRUTH VRAM numbers from a Skia GPU `DirectContext` — the
/// live resource count + bytes the cache holds, plus the purgeable subset. This
/// is the authoritative VRAM figure (it sees every texture Skia allocated:
/// tiles, instance snapshots, decoded images, text atlases). The caller layers
/// the per-pool attributed estimate on top to build a full `VramReport`.
pub fn read_vram(ctx: &skia_safe::gpu::DirectContext) -> (usize, usize, usize) {
    let usage = ctx.resource_cache_usage();
    (
        usage.resource_count,
        usage.resource_bytes,
        ctx.resource_cache_purgeable_bytes(),
    )
}

/// Add one visited node to `paint_walk_nodes` (bumped per node in the per-tile
/// DFS, summed over the frame).
pub fn bump_paint_walk_nodes() {
    with_metrics(|m| m.paint_walk_nodes = m.paint_walk_nodes.saturating_add(1));
}

/// Mutate this frame's `PaintBreakdown` (the per-kind + per-op draw tally). The
/// callers (paint walk, strokes, effects, text) bump exactly the field they drew —
/// `with_paint(|p| p.gradient_fills = p.gradient_fills.saturating_add(1))`.
pub fn with_paint(f: impl FnOnce(&mut PaintBreakdown)) {
    with_metrics(|m| f(&mut m.paint));
}

/// Add `n` to the `save_layers` tally (the generalized counterpart of
/// `save_layer_count`'s bump — kept in lockstep with it from `paint.rs`).
pub fn bump_save_layers(n: u32) {
    with_metrics(|m| m.save_layers = m.save_layers.saturating_add(n));
}

/// Add `n` LIVE effect-chain builds to `effect_rebakes` (drop/inner shadow
/// chains + layer-blur layers built this frame, per tile).
pub fn bump_effect_rebakes(n: u32) {
    with_metrics(|m| m.effect_rebakes = m.effect_rebakes.saturating_add(n));
}

/// Add one variant snapshot bake to `instance_rebakes` (8d.3) — bumped per ACTUAL
/// variant re-render in the snapshot pre-pass (a cache hit / shared blit doesn't
/// reach the bake closure, so it isn't counted).
pub fn bump_instance_rebakes() {
    with_metrics(|m| m.instance_rebakes = m.instance_rebakes.saturating_add(1));
}

/// Count one program-effect bake made at a reduced density.
pub fn bump_program_effect_density_reductions() {
    with_metrics(|m| {
        m.program_effect_density_reductions = m.program_effect_density_reductions.saturating_add(1)
    });
}

/// Add one program effect shader built into a tile to `program_effect_bakes`.
pub fn bump_program_effect_bakes() {
    with_metrics(|m| m.program_effect_bakes = m.program_effect_bakes.saturating_add(1));
}

/// Add one eviction to `evictions` (called from `TexturePool::evict_farthest`).
pub fn bump_evictions() {
    with_metrics(|m| m.evictions = m.evictions.saturating_add(1));
}

/// Add one decode to `image_decodes` (called per decode in the asset pre-pass).
pub fn bump_image_decodes() {
    with_metrics(|m| m.image_decodes = m.image_decodes.saturating_add(1));
}

/// Add one GPU-texture (re)upload to `image_uploads` (8e.2 Lever 3 — bumped per
/// ACTUAL upload, the per-frame budget gates on this).
pub fn bump_image_uploads() {
    with_metrics(|m| m.image_uploads = m.image_uploads.saturating_add(1));
}

/// The image (re)uploads counted so far this frame (8e.2 Lever 3 budget gate).
pub fn image_uploads_this_frame() -> u32 {
    frame_metrics().image_uploads
}

/// Record the text-pre-pass SCAN count (nodes iterated this frame) — set once by
/// `layout_text_nodes` after it builds the job list.
pub fn set_text_scanned(n: u32) {
    with_metrics(|m| m.text_nodes_scanned = n);
}

/// Add `n` ACTUAL (cache-miss) re-layouts to the text-pre-pass LAID-OUT count.
///
/// Takes a count because the budgeted layout loop it measures is SHARED with the
/// offscreen export, which runs between frames and must not write to a frame's
/// counters — so the loop reports what it laid out and only `layout_text_nodes`
/// adds it here, in one call per batch.
pub fn bump_text_laid_out(n: u32) {
    with_metrics(|m| m.text_nodes_laid_out = m.text_nodes_laid_out.saturating_add(n));
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Each unit test runs on its own thread (vitest/cargo spawn per test), so
    /// the thread-local starts zeroed. We still reset explicitly to be robust to
    /// any harness that reuses a thread.
    #[test]
    fn reset_zeroes_every_current_frame_counter() {
        bump_paint_walk_nodes();
        bump_save_layers(3);
        bump_effect_rebakes(2);
        bump_evictions();
        bump_image_decodes();
        with_metrics(|m| {
            m.frame_type = 1;
            m.tiles_painted = 5;
            m.delta_apply_us = 99;
            // Per-pass timing fields are reset too.
            m.reindex_us = 1;
            m.tile_paint_us = 2;
            m.blit_visible_us = 3;
            m.total_frame_us = 4;
        });
        reset_frame_metrics();
        assert_eq!(frame_metrics(), FrameMetrics::default());
    }

    #[test]
    fn pending_delta_time_is_transferred_to_exactly_one_frame() {
        reset_frame_metrics();
        record_pending_delta_apply_us(700);
        record_pending_delta_apply_us(534);

        reset_frame_metrics();
        assert_eq!(frame_metrics().delta_apply_us, 1_234);

        reset_frame_metrics();
        assert_eq!(frame_metrics().delta_apply_us, 0);
    }

    #[test]
    fn pending_delta_time_saturates_before_the_frame_consumes_it() {
        reset_frame_metrics();
        record_pending_delta_apply_us(u32::MAX - 4);
        record_pending_delta_apply_us(10);

        reset_frame_metrics();
        assert_eq!(frame_metrics().delta_apply_us, u32::MAX);

        reset_frame_metrics();
    }

    #[test]
    fn per_pass_timing_fields_accumulate_via_with_metrics() {
        reset_frame_metrics();
        with_metrics(|m| {
            m.reindex_us = 10;
            m.decode_us = 11;
            m.instance_snapshot_us = 12;
            m.text_layout_us = 13;
            m.tile_paint_us = 15;
            m.blit_visible_us = 16;
            m.blit_chrome_us = 18;
            m.flush_submit_us = 19;
            m.total_frame_us = 200;
        });
        let m = frame_metrics();
        assert_eq!(m.reindex_us, 10);
        assert_eq!(m.decode_us, 11);
        assert_eq!(m.instance_snapshot_us, 12);
        assert_eq!(m.text_layout_us, 13);
        assert_eq!(m.tile_paint_us, 15);
        assert_eq!(m.blit_visible_us, 16);
        assert_eq!(m.blit_chrome_us, 18);
        assert_eq!(m.flush_submit_us, 19);
        assert_eq!(m.total_frame_us, 200);
    }

    /// The five passes the renderer audit flagged as untimed are real fields that
    /// survive a reset/snapshot round trip, exactly like the ten that preceded them.
    #[test]
    fn residual_closure_timing_fields_round_trip() {
        reset_frame_metrics();
        with_metrics(|m| {
            m.override_text_us = 21;
            m.asset_upgrade_us = 22;
            m.eviction_us = 23;
            m.housekeeping_us = 24;
            m.staleness_us = 25;
        });
        let m = frame_metrics();
        assert_eq!(m.override_text_us, 21);
        assert_eq!(m.asset_upgrade_us, 22);
        assert_eq!(m.eviction_us, 23);
        assert_eq!(m.housekeeping_us, 24);
        assert_eq!(m.staleness_us, 25);
    }

    /// The residual is the frame total minus every pass — and `delta_apply_us` is
    /// NOT a pass: it times work between frames, outside the `render()` bracket
    /// `total_frame_us` measures, so subtracting it would under-report the residual.
    #[test]
    fn unattributed_is_the_total_minus_every_pass_but_not_delta_apply() {
        let m = FrameMetrics {
            reindex_us: 1,
            decode_us: 2,
            instance_snapshot_us: 3,
            text_layout_us: 4,
            override_text_us: 5,
            tile_paint_us: 6,
            phantom_us: 7,
            blit_visible_us: 8,
            blit_chrome_us: 9,
            flush_submit_us: 10,
            asset_upgrade_us: 11,
            housekeeping_us: 12,
            eviction_us: 13,
            staleness_us: 14,
            // Between-frames work: must NOT enter the sum.
            delta_apply_us: 1_000,
            total_frame_us: 200,
            ..Default::default()
        };
        // 1 + 2 + … + 14 = 105.
        assert_eq!(m.attributed_pass_us(), 105);
        assert_eq!(m.compute_unattributed_frame_us(), 95);
    }

    /// Fully-attributed and over-attributed frames both report a sane residual —
    /// a sub-µs rounding tail must read as 0, never as a wrapped-around u32.
    #[test]
    fn unattributed_saturates_instead_of_wrapping() {
        let exact = FrameMetrics {
            tile_paint_us: 500,
            total_frame_us: 500,
            ..Default::default()
        };
        assert_eq!(exact.compute_unattributed_frame_us(), 0);

        let over = FrameMetrics {
            tile_paint_us: 500,
            blit_visible_us: 500,
            total_frame_us: 900,
            ..Default::default()
        };
        assert_eq!(over.compute_unattributed_frame_us(), 0);
    }

    #[test]
    fn elapsed_us_measures_a_real_interval() {
        let start = now();
        // A short busy interval so the elapsed time is provably > 0 µs without a
        // sleep (no busy-wait on a wall timer — just spin a tiny accumulator).
        let mut acc: u64 = 0;
        for i in 0..2_000_000u64 {
            acc = acc.wrapping_add(i);
        }
        std::hint::black_box(acc);
        // Can't assert a tight bound (wall time is environment-dependent), only
        // that a non-trivial interval registers as nonzero µs.
        assert!(
            elapsed_us(start) > 0,
            "a real interval must register nonzero µs"
        );
    }

    #[test]
    fn bumps_accumulate() {
        reset_frame_metrics();
        bump_paint_walk_nodes();
        bump_paint_walk_nodes();
        bump_save_layers(2);
        bump_save_layers(1);
        bump_effect_rebakes(4);
        bump_evictions();
        bump_image_decodes();
        bump_image_decodes();
        let m = frame_metrics();
        assert_eq!(m.paint_walk_nodes, 2);
        assert_eq!(m.save_layers, 3);
        assert_eq!(m.effect_rebakes, 4);
        assert_eq!(m.evictions, 1);
        assert_eq!(m.image_decodes, 2);
    }

    #[test]
    fn set_fields_via_with_metrics() {
        reset_frame_metrics();
        with_metrics(|m| {
            m.frame_type = 1;
            m.tiles_painted = 7;
            m.tiles_pending_remaining = 2;
            m.cache_hits = 3;
            m.cache_misses = 4;
            m.tiles_rerastered = 4;
            m.reindex_active = 1;
            m.delta_apply_us = 1234;
        });
        let m = frame_metrics();
        assert_eq!(m.frame_type, 1);
        assert_eq!(m.tiles_painted, 7);
        assert_eq!(m.tiles_pending_remaining, 2);
        assert_eq!(m.cache_hits, 3);
        assert_eq!(m.cache_misses, 4);
        assert_eq!(m.tiles_rerastered, 4);
        assert_eq!(m.reindex_active, 1);
        assert_eq!(m.delta_apply_us, 1234);
    }
}
