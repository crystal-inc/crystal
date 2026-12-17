//! DIRTY-TILE COORDINATE-SPACE MIXING regression test; ref:
//! 00-podsumowanie-i-plan.md P0 #1 (audyt 2026-07-02).
//!
//! `grid.dirty` (drained by `take_dirty`) is interpreted by the schedule rebuild
//! in `render/engine/frame.rs` as CANONICAL-space tiles (the scale-invariant
//! index): each drained tile is mapped `tile_baked_world_rect(ctile,
//! CANONICAL_INDEX_FACTOR)` → world → bake tiles. But the no-flicker
//! invalidation paths push BAKE-space tiles into that same set via
//! `mark_tile_dirty`:
//!
//!   * `render/engine/tiles.rs`: `invalidate_stale_textures` (bake_factors keys)
//!   * `render/engine/frame.rs`: `update_lod_flags` (bake_factors keys)
//!   * `render/engine/frame.rs`: the fast-mode FALLING EDGE (visible.tiles()
//!     from the BAKE viewport)  ← exercised here
//!
//! When bake factor == canonical (scale 1 × dpr 1) the two spaces coincide and
//! the mix is invisible: every existing GPU test runs at dpr 1. At dpr 2 a
//! marked BAKE tile (c, r), re-read as CANONICAL, maps to the bake region
//! (2c..2c+1, 2r..2r+1): away from the origin that region does not contain
//! (c, r) and falls outside visible ∪ interest, so the schedule DROPS it; the
//! tile that was supposed to re-bake never does (permanently stale AA/detail).
//!
//! REPRO PATH (the cleanest of the three): the fast-mode restore. A presence
//! gesture on a far-off-screen dummy node engages fast-mode WITHOUT dirtying
//! any visible tile; when the gesture settles, the falling edge in `render()`
//! is the ONLY re-bake trigger. It `mark_tile_dirty`s every visible cached
//! (bake-space) tile so the full-fidelity re-bake lands. With the bug, at
//! dpr 2 + a viewport panned away from the origin, those marks map to
//! off-interest bake tiles and NOTHING re-bakes.
//!
//! The dpr=1 twin runs the IDENTICAL choreography over the SAME tile
//! coordinates (8..9, 8..9) and passes: proof the harness measures the right
//! thing and the dpr=2 failure is the bug, not the test.
//!
//! Skipped (logged, not failed) on a headless box with no system-default Metal
//! device, exactly like the other native render tests.

#![cfg(all(target_os = "macos", feature = "metal"))]

use render_core::budget::VramBudget;
use render_core::delta::generated_layout_v2::{KIND_RECT, SECTION_BIT_FILLS};
use render_core::metrics::frame_metrics;
use render_core::platform::metal::offscreen_pair;
use render_core::render::InstantClock;
use render_core::render::{RenderState, Viewport};
use render_core::testing::delta::{bulk_header, core_bytes, solid_fills, write_upsert};

const SURFACE: i32 = 1024;
const RED: u32 = 0xFF0000FF;
/// The far-away node the presence gesture grabs. Its world position (1e6) maps
/// to canonical/bake tiles nowhere near the viewport, so `set_modifier` /
/// `clean_modifiers` engage fast-mode without dirtying anything visible.
const DUMMY_ID: u32 = 99;

/// A RED 200×200 rect at world `(rect_xy, rect_xy)` (placed inside the panned
/// viewport by the caller) plus the far-away DUMMY node for the presence
/// gesture (world 1e6: never anywhere near the viewport).
fn scene(rect_xy: f32) -> Vec<u8> {
    let mask = SECTION_BIT_FILLS;
    let mut buf = bulk_header(2);
    write_upsert(
        &mut buf,
        &core_bytes(1, 0, KIND_RECT, rect_xy, rect_xy, 200.0, 200.0, mask),
        &solid_fills(RED),
    );
    write_upsert(
        &mut buf,
        &core_bytes(
            DUMMY_ID,
            0,
            KIND_RECT,
            1_000_000.0,
            1_000_000.0,
            50.0,
            50.0,
            mask,
        ),
        &solid_fills(RED),
    );
    buf
}

struct CaseResult {
    /// Preconditions after the warm-up (harness sanity, asserted by the caller).
    rect_red_before: bool,
    visible_cached_before: usize,
    /// Σ `tiles_rerastered` across the 10 settle frames AFTER the gesture: the
    /// fast-mode falling edge is the ONLY re-bake trigger in that window, so
    /// this is exactly "did the falling-edge `mark_tile_dirty` reach the right
    /// tiles".
    rerastered_after_settle: u32,
}

/// One full fast-mode-restore choreography at the given `dpr`:
///
///   1. Viewport at scale 1 / `dpr`, panned by `tx` WORLD units so the visible
///      device region is [4096, 5120)² → bake tiles (8..9, 8..9): FAR from the
///      origin, where the canonical/bake reinterpretation cannot self-cover
///      (near the origin, canonical (0,0) happens to cover bake (0..1, 0..1)
///      at factor 2 and would MASK the bug).
///   2. Warm at rest: every visible + interest tile bakes, full fidelity.
///   3. A presence gesture on the far-off DUMMY node → fast-mode engages
///      immediately; `clean_modifiers` ends it. Nothing visible is dirtied.
///   4. Settle frames: after FAST_MODE_IDLE_FRAMES the falling edge in
///      `render()` marks every visible cached (BAKE-space) tile dirty so it
///      re-bakes at full fidelity. Σ `tiles_rerastered` over the window.
///
/// `None` when the box has no system-default Metal device (caller skips).
fn run_fast_mode_restore_case(dpr: f32, tx: f32, rect_xy: f32) -> Option<CaseResult> {
    let (ctx, screen) = offscreen_pair(SURFACE, SURFACE)?;
    let viewport = Viewport {
        tx,
        ty: tx,
        scale: 1.0,
        dpr,
        surface_w: SURFACE as f32,
        surface_h: SURFACE as f32,
    };
    let mut state = RenderState::with_budget(ctx, screen, viewport, VramBudget::desktop());
    render_core::testing::configure_test_background(&mut state);
    state.apply_deltas(&scene(rect_xy));
    let clock = InstantClock::new();

    // Warm fully at rest (identical viewport → no motion latch): visible (4
    // tiles) + interest ring all bake within the first frames' 48-tile budget.
    state.set_viewport(tx, tx, 1.0, SURFACE as f32, SURFACE as f32, dpr);
    for _ in 0..8 {
        state.render(1000.0, &clock);
    }

    // Precondition probes: the rect's centre pixel on screen is RED (the scene
    // is visible + baked), and the visible tiles are cached (the falling edge
    // will have something to mark).
    let factor = 1.0 * dpr;
    let probe = (((rect_xy + 100.0) + tx) * factor) as i32; // device px of the rect centre
    let buf = state.read_screen_rgba_for_test();
    let idx = ((probe as usize) * (SURFACE as usize) + probe as usize) * 4;
    let rect_red_before =
        !buf.is_empty() && buf[idx] > 200 && buf[idx + 1] < 60 && buf[idx + 2] < 60;
    let visible_cached_before = state.visible_cached_tile_count();

    // PRESENCE GESTURE on the far-away dummy: engages fast-mode IMMEDIATELY
    // (no magnitude/sustain gate) without touching any visible tile; the
    // dummy's own dirty tiles are nowhere near the viewport.
    state.set_modifier(DUMMY_ID, 5.0, 5.0);
    state.render(1000.0, &clock);
    state.clean_modifiers();

    // SETTLE: no further motion. After FAST_MODE_IDLE_FRAMES (4) idle frames
    // the falling edge fires: every visible cached tile is `mark_tile_dirty`'d
    // (BAKE-space coordinates) and the schedule, which re-reads the dirty set
    // as CANONICAL, decides what actually re-bakes. Nothing else is dirty in
    // this window, so the sum isolates the falling-edge path.
    let mut rerastered = 0u32;
    for _ in 0..10 {
        state.render(1000.0, &clock);
        rerastered = rerastered.saturating_add(frame_metrics().tiles_rerastered);
    }

    Some(CaseResult {
        rect_red_before,
        visible_cached_before,
        rerastered_after_settle: rerastered,
    })
}

fn assert_preconditions(r: &CaseResult, label: &str) {
    assert!(
        r.rect_red_before,
        "{label} precondition: the RED rect must be visible + baked at its screen \
         probe after the warm-up (the harness would otherwise measure an empty view)"
    );
    assert!(
        r.visible_cached_before >= 4,
        "{label} precondition: the 4 visible tiles must be cached before the gesture \
         (the falling edge needs cached tiles to mark); got {}",
        r.visible_cached_before
    );
}

/// TWIN (dpr = 1): bake factor == canonical factor, so the mixed-space
/// `mark_tile_dirty` happens to be read back as the same tile; the falling
/// edge re-bakes the visible tiles. PASSES today: proof the harness measures
/// the re-bake correctly, so the dpr=2 failure below is the bug, not the test.
/// Pan −4096 world px ⇒ visible device [4096, 5120)² ⇒ the SAME bake tiles
/// (8..9, 8..9) the dpr=2 case uses.
#[test]
fn fast_mode_settle_rebakes_visible_tiles_at_dpr_1() {
    let Some(r) = run_fast_mode_restore_case(1.0, -4096.0, 4200.0) else {
        eprintln!("dirty_space dpr=1: no system-default Metal device, skipping");
        return;
    };
    assert_preconditions(&r, "dpr=1");
    assert!(
        r.rerastered_after_settle > 0,
        "dpr=1: the fast-mode falling edge must re-bake the visible cached tiles \
         after the gesture settles; got 0 re-rasters across the settle window"
    );
}

/// THE BUG (dpr = 2): bake factor (2) ≠ canonical factor (1). The falling edge
/// marks BAKE tiles (8..9, 8..9); the schedule re-reads them as CANONICAL and
/// maps them to bake tiles (16..19, 16..19): outside visible ∪ interest, so
/// they are DROPPED and the fast-mode tiles NEVER re-bake to full fidelity
/// (permanently degraded AA/detail after any gesture at dpr 2).
///
/// EXPECTED TO FAIL until the space mixing is fixed; ref:
/// 00-podsumowanie-i-plan.md P0 #1 (audyt 2026-07-02).
#[test]
fn fast_mode_settle_rebakes_visible_tiles_at_dpr_2() {
    // Pan −2048 WORLD px (× factor 2 = −4096 device px) ⇒ visible device
    // [4096, 5120)² ⇒ bake tiles (8..9, 8..9): same tile coords as the dpr=1
    // twin; the rect sits at world 2100 (device 4200, inside the view).
    let Some(r) = run_fast_mode_restore_case(2.0, -2048.0, 2100.0) else {
        eprintln!("dirty_space dpr=2: no system-default Metal device, skipping");
        return;
    };
    assert_preconditions(&r, "dpr=2");
    assert!(
        r.rerastered_after_settle > 0,
        "dpr=2: the fast-mode falling edge marked the visible BAKE tiles (8..9, 8..9) \
         dirty, but the schedule re-read them as CANONICAL tiles and mapped them to \
         bake tiles (16..19), outside visible ∪ interest, so NOTHING re-baked \
         (got 0 re-rasters across the settle window). The tiles keep their fast-mode \
         (degraded-AA) pixels forever. Canonical/bake space mixing in mark_tile_dirty: \
         ref 00-podsumowanie-i-plan.md P0 #1 (audyt 2026-07-02)."
    );
}
