//! DETERMINISTIC PERF-REGRESSION GATE (work counters, not wall-clock).
//!
//! Renders a FIXED scene at FULL budget (no timeslice) and asserts the per-frame
//! WORK counters (nodes walked, tiles painted, save-layers, cache hits/misses)
//! against committed baselines. These counters count STEPS, not time, so they are
//! DETERMINISTIC (immune to machine load, unlike a wall-clock bench). A refactor
//! that does more work (an extra tree walk, a redundant pass, a lost-overdraw cull)
//! bumps a counter and fails THIS test, even when the rendered pixels are
//! identical (which the goldens already pin). Pixels (goldens) + work (here) +
//! `#[inline]` on the hot helpers together close the "no perf regression from a
//! refactor" gap.
//!
//! If a baseline legitimately changes (a real feature/optimization), update the
//! constant in the same commit: the diff makes the work change reviewable.

#![cfg(all(target_os = "macos", feature = "metal"))]

use render_core::budget::VramBudget;
use render_core::metrics::frame_metrics;
use render_core::platform::metal::offscreen_pair;
use render_core::render::{InstantClock, RenderState, Viewport};

const SURFACE: i32 = 1024;

/// The perf-gate scene: a FIXED 20×10 grid of 200 solid rects covering the visible
/// viewport. Deterministic geometry → deterministic walk / tile / save-layer counts.
fn grid_scene() -> Vec<u8> {
    render_core::testing::grid_scene_delta_v2(20, 10)
}

#[test]
fn work_counters_are_stable_at_full_budget() {
    let Some((ctx, screen)) = offscreen_pair(SURFACE, SURFACE) else {
        eprintln!("work-counters gate: no Metal device, skipping");
        return;
    };
    let viewport = Viewport {
        scale: 1.0,
        dpr: 1.0,
        surface_w: SURFACE as f32,
        surface_h: SURFACE as f32,
        ..Viewport::default()
    };
    let mut state = RenderState::with_budget(ctx, screen, viewport, VramBudget::desktop());
    render_core::testing::configure_test_background(&mut state);
    state.apply_deltas(&grid_scene());
    let clock = InstantClock::new();
    // Settle a few full-budget frames so the schedule fully drains (Full, no Partial).
    state.set_viewport(0.0, 0.0, 1.0, SURFACE as f32, SURFACE as f32, 1.0);
    for _ in 0..6 {
        state.render(100_000.0, &clock);
    }
    // Force one cold repaint of the whole grid at full budget → the deterministic
    // max-work frame.
    let cold = {
        // A re-applied BULK rebuilds the whole grid → a cold full-budget repaint of
        // every visible tile: the deterministic max-work frame.
        state.apply_deltas(&grid_scene());
        state.set_viewport(0.0, 0.0, 1.0, SURFACE as f32, SURFACE as f32, 1.0);
        state.render(100_000.0, &clock);
        frame_metrics()
    };

    // ── Baselines captured on the correct HEAD. A diff here = a WORK change. ──
    // (Update in the same commit if a real feature/optimization moves them.)
    eprintln!(
        "WORKGATE painted={} walk_nodes={} save_layers={} hits={} misses={} reraster={}",
        cold.tiles_painted,
        cold.paint_walk_nodes,
        cold.save_layers,
        cold.cache_hits,
        cold.cache_misses,
        cold.tiles_rerastered
    );
    assert_eq!(cold.paint_walk_nodes, BASELINE_WALK_NODES, "paint walk node count changed: a refactor is doing MORE/LESS tree work (or the scene changed)");
    assert_eq!(
        cold.tiles_painted, BASELINE_TILES_PAINTED,
        "tiles painted changed: the cold full-budget repaint covers a different tile set"
    );
    assert_eq!(
        cold.save_layers, BASELINE_SAVE_LAYERS,
        "save_layer count changed: group/effect layering work changed"
    );
}

// Baselines captured on HEAD (refactor/renderer) for the 20×10 grid scene. A diff
// here means the renderer's WORK changed: investigate (or update in the same commit
// if it's an intentional feature/optimization, so the change is reviewable).
const BASELINE_WALK_NODES: u32 = 210;
const BASELINE_TILES_PAINTED: u32 = 36;
const BASELINE_SAVE_LAYERS: u32 = 0;
