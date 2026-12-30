//! A zoom counts as settled only after the live scale has held still. A host
//! whose render loop runs on its own thread renders back to back between input
//! commits, so stable RENDER frames alone say nothing about the user pausing:
//! with a quiet time set, the settle re-tile waits for the clock, however many
//! frames run in between, and the host is told when to wake for it instead of
//! being kept awake by `Partial` frames. With none set (a host rendering once
//! per input frame) the frame count alone settles, as before.

#![cfg(all(target_os = "macos", feature = "metal"))]

use std::cell::Cell;

use render_core::metrics::frame_metrics;
use render_core::render::{Clock, FrameType, RenderState, Viewport};

const SURFACE: i32 = 1024;

struct ManualClock(Cell<f64>);

impl Clock for ManualClock {
    fn now_ms(&self) -> f64 {
        self.0.get()
    }
}

fn make_state() -> Option<RenderState> {
    let (ctx, surface) = render_core::platform::metal::offscreen_pair(SURFACE, SURFACE)?;
    let viewport = Viewport {
        scale: 1.0,
        dpr: 1.0,
        surface_w: SURFACE as f32,
        surface_h: SURFACE as f32,
        ..Viewport::default()
    };
    let mut state = RenderState::new(ctx, surface, viewport);
    render_core::testing::configure_test_background(&mut state);
    state.apply_deltas(&render_core::testing::grid_scene_delta_v2(4, 4));
    Some(state)
}

/// Render `frames` frames at `scale` without moving the clock; returns the bake
/// scale (milli) of the last frame.
fn hold(state: &mut RenderState, clock: &ManualClock, scale: f32, frames: u32) -> u32 {
    for _ in 0..frames {
        state.set_viewport(0.0, 0.0, scale, SURFACE as f32, SURFACE as f32, 1.0);
        state.render(1000.0, clock);
    }
    frame_metrics().bake_scale_milli
}

#[test]
fn quiet_time_holds_the_settle_retile_however_many_frames_render() {
    let Some(mut state) = make_state() else {
        eprintln!("zoom_settle_quiet: no system-default Metal device, skipping");
        return;
    };
    state.set_settle_quiet_ms(120.0);
    let clock = ManualClock(Cell::new(0.0));
    assert_eq!(hold(&mut state, &clock, 1.0, 4), 1000);

    // A zoom step, then many back-to-back render frames inside the quiet time:
    // the tiles keep their old bake scale (stretch-blit), no mid-gesture re-tile.
    clock.0.set(10.0);
    assert_eq!(hold(&mut state, &clock, 1.3, 1), 1000);
    clock.0.set(100.0);
    assert_eq!(
        hold(&mut state, &clock, 1.3, 20),
        1000,
        "stable render frames inside the quiet time must not settle the zoom",
    );

    // The quiet time elapses: the very next frame settles at the live scale.
    clock.0.set(131.0);
    assert_eq!(hold(&mut state, &clock, 1.3, 1), 1300);
}

#[test]
fn without_a_quiet_time_stable_frames_settle_as_before() {
    let Some(mut state) = make_state() else {
        eprintln!("zoom_settle_quiet: no system-default Metal device, skipping");
        return;
    };
    let clock = ManualClock(Cell::new(0.0));
    assert_eq!(hold(&mut state, &clock, 1.0, 4), 1000);
    assert_eq!(hold(&mut state, &clock, 1.3, 1), 1000);
    assert_eq!(hold(&mut state, &clock, 1.3, 3), 1300);
}

/// However small the zoom and however far out: tiles of the scale before are never
/// left on screen, stretched, once the view is still.
#[test]
fn a_zoom_of_less_than_one_percent_ends_on_its_own_pixels() {
    let clock = ManualClock(Cell::new(0.0));
    for (from, to) in [(1.0, 1.008), (1.0, 1.0002), (0.06, 0.0605)] {
        let (Some(mut zoomed), Some(mut fresh)) = (make_state(), make_state()) else {
            eprintln!("zoom_settle_quiet: no system-default Metal device, skipping");
            return;
        };
        let settled = |state: &mut RenderState, scales: [f32; 2]| {
            state.apply_deltas(&render_core::testing::grid_scene_delta_v2(80, 60));
            for scale in scales {
                hold(state, &clock, scale, 24);
            }
            state.read_screen_rgba_for_test()
        };
        let direct = settled(&mut fresh, [2.0 * from, to]);
        assert!(
            settled(&mut zoomed, [from, to]) == direct,
            "a zoom from {from} to {to} ends on another picture than {to} has"
        );
    }
}

/// Render until the schedule drains; returns the last frame type.
fn drain(state: &mut RenderState, clock: &ManualClock) -> FrameType {
    for _ in 0..64 {
        if state.render(1000.0, clock) == FrameType::Full {
            return FrameType::Full;
        }
    }
    FrameType::Partial
}

#[test]
fn a_quiet_time_host_waits_for_rest_by_the_clock_instead_of_rendering_partials() {
    let Some(mut state) = make_state() else {
        eprintln!("zoom_settle_quiet: no system-default Metal device, skipping");
        return;
    };
    state.set_settle_quiet_ms(120.0);
    let clock = ManualClock(Cell::new(0.0));
    clock.0.set(200.0);
    assert_eq!(drain(&mut state, &clock), FrameType::Full);
    assert_eq!(state.settle_due_ms(), None);

    // A drag tick: fast mode engages, the frame completes Full (nothing owed
    // NOW), and the host is told when fidelity must be restored.
    clock.0.set(300.0);
    state.set_modifier(1, 4.0, 0.0);
    assert_eq!(drain(&mut state, &clock), FrameType::Full);
    assert!(state.fast_mode_active_for_test());
    assert_eq!(state.settle_due_ms(), Some(420.0));

    // Frames inside the window (fresh input elsewhere) do not end it early.
    clock.0.set(419.0);
    state.render(1000.0, &clock);
    assert!(state.fast_mode_active_for_test());
    assert_eq!(state.settle_due_ms(), Some(420.0));

    // At the due time one frame restores fidelity and nothing stays due.
    clock.0.set(420.0);
    state.render(1000.0, &clock);
    assert!(!state.fast_mode_active_for_test());
    assert_eq!(drain(&mut state, &clock), FrameType::Full);
    assert_eq!(state.settle_due_ms(), None);
}

#[test]
fn a_quiet_time_zoom_is_due_at_the_end_of_its_window_and_settles_in_one_wake() {
    let Some(mut state) = make_state() else {
        eprintln!("zoom_settle_quiet: no system-default Metal device, skipping");
        return;
    };
    state.set_settle_quiet_ms(120.0);
    let clock = ManualClock(Cell::new(200.0));
    assert_eq!(drain(&mut state, &clock), FrameType::Full);

    clock.0.set(300.0);
    state.set_viewport(0.0, 0.0, 1.3, SURFACE as f32, SURFACE as f32, 1.0);
    // The stretched view owes a re-tile, but not before the window closes:
    // the frame does not hold the loop awake with Partials.
    assert_eq!(drain(&mut state, &clock), FrameType::Full);
    assert_eq!(frame_metrics().bake_scale_milli, 1000);
    assert_eq!(state.settle_due_ms(), Some(420.0));

    clock.0.set(420.0);
    drain(&mut state, &clock);
    assert_eq!(frame_metrics().bake_scale_milli, 1300);
    assert_eq!(state.settle_due_ms(), None);
}

#[test]
fn a_tick_clock_host_keeps_partial_frames_and_never_sets_a_due_time() {
    let Some(mut state) = make_state() else {
        eprintln!("zoom_settle_quiet: no system-default Metal device, skipping");
        return;
    };
    let clock = ManualClock(Cell::new(0.0));
    drain(&mut state, &clock);
    state.set_modifier(1, 4.0, 0.0);
    assert_eq!(state.render(1000.0, &clock), FrameType::Partial);
    assert!(state.fast_mode_active_for_test());
    assert_eq!(state.settle_due_ms(), None);
    assert_eq!(drain(&mut state, &clock), FrameType::Full);
    assert!(!state.fast_mode_active_for_test());
}

#[test]
fn tiny_continuous_steps_only_retile_once_after_rest() {
    for quiet_ms in [0., 100.] {
        let Some(mut state) = make_state() else {
            return;
        };
        let clock = ManualClock(Cell::new(0.));
        state.set_settle_quiet_ms(quiet_ms);
        assert_eq!(hold(&mut state, &clock, 1., 8), 1000);
        for i in 1..=60 {
            clock.0.set(i as f64 * 16.);
            let scale = 1. + i as f32 * 0.00005;
            assert_eq!(hold(&mut state, &clock, scale, 1), 1000);
        }
        clock.0.set(1100.);
        let scale = 1. + 60. * 0.00005;
        assert_eq!(hold(&mut state, &clock, scale, 12), 1003);
        assert_eq!(state.settle_due_ms(), None);
        assert_eq!(drain(&mut state, &clock), FrameType::Full);
        assert_eq!(frame_metrics().tiles_painted, 0);
    }
}

/// Tiles painted for the scale a zoom-out has just now shrink away from the rim
/// while they are painted. They are made for the one it is about to reach, the
/// sooner it moves the farther, and a view that stops ends on its own.
#[test]
fn a_zoom_out_paints_for_the_scale_it_is_about_to_reach() {
    let Some(mut state) = make_state() else {
        eprintln!("zoom_settle_quiet: no system-default Metal device, skipping");
        return;
    };
    state.set_settle_quiet_ms(120.0);
    let clock = ManualClock(Cell::new(0.0));
    // The live scale by the baked one, where each zoom paints new tiles.
    let mut painted_for = |step: f32| {
        let mut scale = 1.0;
        let mut baked = hold(&mut state, &clock, scale, 4);
        let mut stretches = Vec::new();
        for _ in 0..40 {
            clock.0.set(clock.0.get() + 16.0);
            scale *= step;
            let now = hold(&mut state, &clock, scale, 1);
            if now != baked {
                stretches.push(scale * 1000.0 / now as f32);
                baked = now;
            }
        }
        clock.0.set(clock.0.get() + 200.0);
        let rested = hold(&mut state, &clock, scale, 4);
        assert_eq!(rested, (scale * 1000.0).round() as u32);
        clock.0.set(clock.0.get() + 200.0);
        hold(&mut state, &clock, 1.0, 4);
        clock.0.set(clock.0.get() + 200.0);
        assert_eq!(hold(&mut state, &clock, 1.0, 4), 1000);
        assert!(!stretches.is_empty());
        stretches
    };
    let slow = painted_for(0.98);
    let fast = painted_for(0.95);
    assert!(slow.iter().all(|s| (1.1..1.3).contains(s)), "{slow:?}");
    assert!(fast.iter().all(|s| (1.4..1.8).contains(s)), "{fast:?}");
    let nearer = painted_for(1.03);
    assert!(nearer.iter().all(|s| (s - 1.0).abs() < 0.01), "{nearer:?}");
}
