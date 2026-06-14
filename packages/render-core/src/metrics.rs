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

use std::cell::RefCell;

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
    /// Per-tile cache HITS: a scheduled tile whose texture was already resident
    /// before the paint closure ran.
    pub cache_hits: u32,
    /// Per-tile cache MISSES: a scheduled tile with no resident texture (a fresh
    /// rasterization). Non-zero on the cold first frame.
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
    /// Effect layers BUILT this frame (drop/inner shadow filter chains + layer
    /// blur `save_layer`s). There is no effect CACHE yet (8d), so this counts
    /// BUILDS — the right baseline for the future cache to beat.
    pub effect_rebakes: u32,
    /// Candidate nodes VISITED across all painted tiles this frame (summed over
    /// the per-tile DFS). THE number that validates the tiling hypothesis: it
    /// must stay ~flat as scene size grows.
    pub paint_walk_nodes: u32,
    /// `1` if the timesliced settle-reindex cursor was active this frame, else
    /// `0`.
    pub reindex_active: u8,
    /// Image-asset decodes performed in the decode pre-pass this frame.
    pub image_decodes: u32,
    /// Wall-clock microseconds spent in `apply_deltas` since the last frame
    /// reset. Measured with the injected `Clock` (native `Instant`, wasm
    /// `emscripten_get_now`). Accumulates across every `apply_deltas` between two
    /// `reset_frame_metrics()` calls.
    pub delta_apply_us: u32,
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
        paint_walk_nodes: 0,
        reindex_active: 0,
        image_decodes: 0,
        delta_apply_us: 0,
    }) };
}

/// Reset the per-frame counters to all-zero. Called by `RenderState::render` at
/// frame start (before any tile paint) so a snapshot reflects exactly ONE
/// frame's work. EXCEPTION: `delta_apply_us` accumulates BETWEEN frames too (a
/// delta can land between two render frames), but `render`'s reset still zeroes
/// it at frame start — the timing it captures is the work done since the last
/// reset, attributed to the frame that consumes it.
pub fn reset_frame_metrics() {
    FRAME_METRICS.with(|m| *m.borrow_mut() = FrameMetrics::default());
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

/// Add one visited node to `paint_walk_nodes` (bumped per node in the per-tile
/// DFS, summed over the frame).
pub fn bump_paint_walk_nodes() {
    with_metrics(|m| m.paint_walk_nodes = m.paint_walk_nodes.saturating_add(1));
}

/// Add `n` to the `save_layers` tally (the generalized counterpart of
/// `save_layer_count`'s bump — kept in lockstep with it from `paint.rs`).
pub fn bump_save_layers(n: u32) {
    with_metrics(|m| m.save_layers = m.save_layers.saturating_add(n));
}

/// Add `n` effect BUILDS to `effect_rebakes` (drop/inner shadow chains + layer
/// blur layers built this frame).
pub fn bump_effect_rebakes(n: u32) {
    with_metrics(|m| m.effect_rebakes = m.effect_rebakes.saturating_add(n));
}

/// Add one eviction to `evictions` (called from `TexturePool::evict_farthest`).
pub fn bump_evictions() {
    with_metrics(|m| m.evictions = m.evictions.saturating_add(1));
}

/// Add one decode to `image_decodes` (called per decode in the asset pre-pass).
pub fn bump_image_decodes() {
    with_metrics(|m| m.image_decodes = m.image_decodes.saturating_add(1));
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Each unit test runs on its own thread (vitest/cargo spawn per test), so
    /// the thread-local starts zeroed. We still reset explicitly to be robust to
    /// any harness that reuses a thread.
    #[test]
    fn reset_zeroes_every_counter() {
        bump_paint_walk_nodes();
        bump_save_layers(3);
        bump_effect_rebakes(2);
        bump_evictions();
        bump_image_decodes();
        with_metrics(|m| {
            m.frame_type = 1;
            m.tiles_painted = 5;
            m.delta_apply_us = 99;
        });
        reset_frame_metrics();
        assert_eq!(frame_metrics(), FrameMetrics::default());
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
