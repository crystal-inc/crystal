//! FRAME-TIMING ATTRIBUTION GATE.
//!
//! `total_frame_us` has always been a wall-to-wall bracket around `render()`, while
//! the per-pass timers covered only some of the steps inside it. The difference was
//! an UNNAMED residual: a frame could spend most of its time in a step nobody timed
//! and no counter would say so. `unattributed_frame_us` names that leftover.
//!
//! This test renders a real scene through the Metal host and asserts two things:
//!
//! 1. **The identity holds**: `unattributed = total − Σ(passes)`, saturating.
//!    Deterministic: it is arithmetic over whatever the clock reported, so it never
//!    depends on how fast the machine is.
//! 2. **The residual is SMALL on a normal frame**: the pass list now explains the
//!    bulk of the frame. This is the only wall-clock claim here and it is bounded
//!    generously, because the point is to catch "the passes explain a third of the
//!    frame", not to police a few hundred microseconds of jitter.
//!
//! If (2) starts failing, the finding is real and the fix is a new pass timer, not a
//! looser bound.

#![cfg(all(target_os = "macos", feature = "metal"))]

use render_core::budget::VramBudget;
use render_core::metrics::{frame_metrics, FrameMetrics};
use render_core::platform::metal::offscreen_pair;
use render_core::render::{InstantClock, RenderState, Viewport};

const SURFACE: i32 = 1024;

/// The share of a frame the pass list is allowed to leave unexplained before this
/// gate calls the pass list incomplete. Deliberately generous: the passes bracket
/// contiguous regions but the glue between them (schedule build, LOD update, the
/// fast-mode latches) is genuinely untimed, and on a cheap frame that glue is a
/// meaningful fraction of a very small number.
const MAX_UNATTRIBUTED_FRACTION: f64 = 0.40;

/// Frames cheaper than this are excluded from the fraction check: at a few hundred
/// microseconds, clock granularity alone moves the ratio by tens of percent and the
/// reading says nothing about attribution.
const FRACTION_CHECK_FLOOR_US: u32 = 2_000;

/// A fixed 20×10 grid of solid rects covering the viewport: enough painting that a
/// cold frame costs real milliseconds, so the fraction check reads a meaningful
/// number rather than clock noise.
fn grid_scene() -> Vec<u8> {
    render_core::testing::grid_scene_delta_v2(20, 10)
}

fn report(label: &str, m: &FrameMetrics) {
    eprintln!(
        "TIMING[{label}] total={} attributed={} unattributed={} | reindex={} decode={} instance={} text={} override_text={} tile_paint={} phantom={} blit_visible={} blit_chrome={} flush={} asset_upgrade={} housekeeping={} eviction={} staleness={}",
        m.total_frame_us,
        m.attributed_pass_us(),
        m.unattributed_frame_us,
        m.reindex_us,
        m.decode_us,
        m.instance_snapshot_us,
        m.text_layout_us,
        m.override_text_us,
        m.tile_paint_us,
        m.phantom_us,
        m.blit_visible_us,
        m.blit_chrome_us,
        m.flush_submit_us,
        m.asset_upgrade_us,
        m.housekeeping_us,
        m.eviction_us,
        m.staleness_us,
    );
}

/// The residual identity holds on every frame, and the pass list explains most of a
/// real frame's time: both on the cold repaint (paint-dominated) and on the settled
/// frame that follows it (blit-dominated).
#[test]
fn per_pass_timers_account_for_the_frame() {
    let Some((ctx, screen)) = offscreen_pair(SURFACE, SURFACE) else {
        eprintln!("frame-timing attribution gate: no Metal device, skipping");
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
    state.set_viewport(0.0, 0.0, 1.0, SURFACE as f32, SURFACE as f32, 1.0);
    for _ in 0..6 {
        state.render(100_000.0, &clock);
    }

    // COLD: re-apply the bulk so the whole visible grid re-bakes at full budget,
    // the expensive frame, dominated by `tile_paint_us`.
    state.apply_deltas(&grid_scene());
    state.set_viewport(0.0, 0.0, 1.0, SURFACE as f32, SURFACE as f32, 1.0);
    state.render(100_000.0, &clock);
    let cold = frame_metrics();

    // SETTLED: nothing changed, so the schedule is empty and the frame is a pure
    // compose; the cheap frame, where the post-frame housekeeping and diagnostic
    // sweeps are the largest share of a small total.
    state.render(100_000.0, &clock);
    let settled = frame_metrics();

    report("cold", &cold);
    report("settled", &settled);

    for (label, m) in [("cold", &cold), ("settled", &settled)] {
        assert_eq!(
            m.unattributed_frame_us,
            m.compute_unattributed_frame_us(),
            "{label}: the stamped residual must equal total − Σ(passes)",
        );
        assert!(
            m.attributed_pass_us() <= m.total_frame_us.saturating_add(500),
            "{label}: passes sum to {} µs but the whole frame was {} µs; a pass is \
             being double-counted (a nested bracket, or one field written twice)",
            m.attributed_pass_us(),
            m.total_frame_us,
        );
        if m.total_frame_us >= FRACTION_CHECK_FLOOR_US {
            let fraction = m.unattributed_frame_us as f64 / m.total_frame_us as f64;
            assert!(
                fraction <= MAX_UNATTRIBUTED_FRACTION,
                "{label}: {:.1}% of a {} µs frame is unattributed ({} µs); the pass \
                 list is incomplete; add a timer for the missing step rather than \
                 raising this bound",
                fraction * 100.0,
                m.total_frame_us,
                m.unattributed_frame_us,
            );
        }
    }
}
