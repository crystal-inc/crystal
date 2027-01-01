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
    make_state_of(SURFACE)
}

fn make_state_of(side: i32) -> Option<RenderState> {
    let (ctx, surface) = render_core::platform::metal::offscreen_pair(side, side)?;
    let viewport = Viewport {
        scale: 1.0,
        dpr: 1.0,
        surface_w: side as f32,
        surface_h: side as f32,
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

/// The editor zooms no farther out than `MIN_ZOOM`. Tiles for a scale beyond it would
/// only be painted to be thrown away, and the view at its end would be sharp later.
#[test]
fn a_zoom_out_paints_ahead_up_to_the_end_of_the_zoom_range() {
    let Some(mut state) = make_state() else {
        eprintln!("zoom_settle_quiet: no system-default Metal device, skipping");
        return;
    };
    let editor = include_str!("../../engine/src/geometry/zoom.ts");
    let end = editor.split_once("MIN_ZOOM = ").unwrap().1;
    let end: f32 = end.split_once(';').unwrap().0.parse().unwrap();
    let end_milli = (end * 1000.0).round() as u32;
    state.set_settle_quiet_ms(120.0);
    let clock = ManualClock(Cell::new(0.0));
    let mut scale = end * 8.0;
    hold(&mut state, &clock, scale, 4);
    let mut ahead_of = Vec::new();
    for _ in 0..40 {
        clock.0.set(clock.0.get() + 16.0);
        scale = (scale * 0.9).max(end);
        let baked = hold(&mut state, &clock, scale, 1);
        assert!(baked >= end_milli, "{baked} for a view at {scale}");
        if baked == end_milli {
            ahead_of.push(scale);
        }
    }
    assert!(ahead_of[0] > end * 1.2, "{ahead_of:?}");
}

/// "Zoom to 100%" and a zoom key change the scale in one step. The view is painted
/// for that very scale at once, however long it had been still.
#[test]
fn a_zoom_out_in_one_step_paints_its_own_scale_at_once() {
    let Some(mut state) = make_state() else {
        eprintln!("zoom_settle_quiet: no system-default Metal device, skipping");
        return;
    };
    state.set_settle_quiet_ms(120.0);
    let clock = ManualClock(Cell::new(0.0));
    for still_ms in [200.0, 5_000.0] {
        assert_eq!(hold(&mut state, &clock, 1.0, 4), 1000);
        clock.0.set(clock.0.get() + still_ms);
        assert_eq!(hold(&mut state, &clock, 0.25, 1), 250);
        clock.0.set(clock.0.get() + 200.0);
        hold(&mut state, &clock, 0.25, 4);
        clock.0.set(clock.0.get() + 200.0);
        hold(&mut state, &clock, 1.0, 1);
        clock.0.set(clock.0.get() + 200.0);
    }
}

const BARS: u32 = 400;

/// A zoom-out over fine bars, up to the frame that paints tiles for a scale beyond
/// the view. Returns the scale of the view.
fn zoom_out_until_painted_ahead(state: &mut RenderState, clock: &ManualClock) -> f32 {
    use render_core::delta::generated_layout_v2::{KIND_RECT, SECTION_BIT_FILLS};
    use render_core::testing::delta::{bulk_header, core_bytes, solid_fills, write_upsert};
    let mut bars = bulk_header(BARS);
    for i in 0..BARS {
        let x = i as f32 * 6.0;
        let core = core_bytes(i + 1, 0, KIND_RECT, x, 0.0, 3.0, 2400.0, SECTION_BIT_FILLS);
        write_upsert(&mut bars, &core, &solid_fills(0x000000FF));
    }
    assert_eq!(state.apply_deltas(&bars), 0);
    state.set_settle_quiet_ms(120.0);
    hold(state, clock, 1.0, 4);
    clock.0.set(200.0);
    hold(state, clock, 1.0, 4);

    let mut scale = 1.0;
    while hold(state, clock, scale, 1) == 1000 {
        clock.0.set(clock.0.get() + 16.0);
        scale *= 0.9;
    }
    let baked = frame_metrics().bake_scale_milli as f32 / 1000.0;
    assert!(baked < scale * 0.7, "{baked} is painted ahead of {scale}");
    hold(state, clock, scale, 1);
    scale
}

/// How strongly the bars stand out in the middle row of the screen.
fn contrast(state: &mut RenderState) -> f32 {
    let pixels = state.read_screen_rgba_for_test();
    let row = &pixels[512 * SURFACE as usize * 4..513 * SURFACE as usize * 4];
    let steps = row.chunks_exact(4).zip(row.chunks_exact(4).skip(1));
    let steps = steps.map(|(a, b)| u32::from(a[0].abs_diff(b[0])));
    steps.sum::<u32>() as f32
}

/// The tiles painted for a scale beyond the view are coarser than it. While finer
/// ones are there, a zoom-out that stops short of that scale goes on showing those.
#[test]
fn a_zoom_out_that_stops_short_stays_sharp() {
    let Some(mut state) = make_state() else {
        eprintln!("zoom_settle_quiet: no system-default Metal device, skipping");
        return;
    };
    let clock = ManualClock(Cell::new(0.0));
    let scale = zoom_out_until_painted_ahead(&mut state, &clock);
    let stopped = contrast(&mut state);
    clock.0.set(clock.0.get() + 200.0);
    let exact = hold(&mut state, &clock, scale, 4) as f32 / 1000.0;
    assert!((exact - scale).abs() < 0.001);
    let settled = contrast(&mut state);
    assert!(stopped > settled * 0.7, "{stopped} of {settled}");
}

/// The finer ones only stay while they show the design as it is. From then on tiles
/// are painted for the view, not ahead of it.
#[test]
fn an_edit_during_a_zoom_out_shows_as_soon_as_it_is_painted() {
    use render_core::testing::delta::{header, write_remove};
    let Some(mut state) = make_state() else {
        eprintln!("zoom_settle_quiet: no system-default Metal device, skipping");
        return;
    };
    let clock = ManualClock(Cell::new(0.0));
    let scale = zoom_out_until_painted_ahead(&mut state, &clock);
    assert!(contrast(&mut state) > 0.0);
    let mut gone = header(BARS, 0);
    for id in 1..=BARS {
        write_remove(&mut gone, id);
    }
    assert_eq!(state.apply_deltas(&gone), 0);
    let baked = hold(&mut state, &clock, scale, 4) as f32 / 1000.0;
    assert_eq!(contrast(&mut state), 0.0);
    assert!((baked - scale).abs() < 0.01, "{baked} for {scale}");
}

/// While the design changes, a coarser tile covers the sharper one as soon as it is
/// painted. So a zoom-out over it is painted for the scale it has.
#[test]
fn a_zoom_out_over_a_changing_design_is_not_painted_ahead() {
    use render_core::delta::generated_layout_v2::{KIND_RECT, SECTION_BIT_FILLS};
    use render_core::testing::delta::{core_bytes, header, solid_fills, write_upsert};
    let Some(mut state) = make_state() else {
        eprintln!("zoom_settle_quiet: no system-default Metal device, skipping");
        return;
    };
    state.set_settle_quiet_ms(120.0);
    let clock = ManualClock(Cell::new(0.0));
    // How much coarser than the view its tiles are at the most.
    let mut coarsest = |changing: bool| {
        hold(&mut state, &clock, 1.0, 4);
        clock.0.set(clock.0.get() + 200.0);
        assert_eq!(hold(&mut state, &clock, 1.0, 4), 1000);
        let (mut scale, mut coarsest) = (1.0f32, 1.0f32);
        for step in 0..40 {
            if changing {
                let mut edit = header(1, 0);
                let x = (step % 2) as f32;
                let core = core_bytes(900, 0, KIND_RECT, x, 0.0, 9.0, 9.0, SECTION_BIT_FILLS);
                write_upsert(&mut edit, &core, &solid_fills(0x0000_FFFF));
                assert_eq!(state.apply_deltas(&edit), 0);
            }
            clock.0.set(clock.0.get() + 16.0);
            scale *= 0.95;
            let baked = hold(&mut state, &clock, scale, 1) as f32 / 1000.0;
            coarsest = coarsest.max(scale / baked);
        }
        clock.0.set(clock.0.get() + 200.0);
        hold(&mut state, &clock, scale, 4);
        clock.0.set(clock.0.get() + 200.0);
        coarsest
    };
    assert!(coarsest(false) > 1.4);
    assert!(coarsest(true) < 1.01);
    assert!(coarsest(false) > 1.4, "the next zoom starts afresh");
}

/// An old picture of the design misleads, an empty rim does not: an edit made while
/// a zoom-out still fills the rim is painted before it.
#[test]
fn an_edit_is_painted_before_the_empty_rim() {
    use render_core::delta::generated_layout_v2::{KIND_RECT, SECTION_BIT_FILLS};
    use render_core::testing::delta::{core_bytes, header, solid_fills, write_upsert};
    // Wide enough for a block of tiles that the last scale covers.
    const SIDE: usize = 2560;
    let Some(mut state) = make_state_of(SIDE as i32) else {
        eprintln!("zoom_settle_quiet: no system-default Metal device, skipping");
        return;
    };
    let clock = ManualClock(Cell::new(0.0));
    let render = |state: &mut RenderState, scale: f32, budget_ms: f64| {
        clock.0.set(clock.0.get() + 16.0);
        state.set_viewport(0.0, 0.0, scale, SIDE as f32, SIDE as f32, 1.0);
        state.render(budget_ms, &clock);
    };
    for _ in 0..8 {
        render(&mut state, 1.0, 1000.0);
    }

    let mut edit = header(1, 0);
    let core = core_bytes(900, 0, KIND_RECT, 80.0, 80.0, 80.0, 80.0, SECTION_BIT_FILLS);
    write_upsert(&mut edit, &core, &solid_fills(0xFF00FFFF));
    assert_eq!(state.apply_deltas(&edit), 0);
    for _ in 0..200 {
        render(&mut state, 0.6, 0.0);
        let pixels = state.read_screen_rgba_for_test();
        let at = (72 * SIDE + 72) * 4;
        if pixels[at..at + 3] == [255, 0, 255] {
            assert!(frame_metrics().blank_visible_tiles > 0);
            return;
        }
    }
    panic!("the edit never showed");
}

/// A square of the design around the world's origin, where four tiles meet: a frame
/// without a budget paints one quarter of it.
struct Quarters {
    state: RenderState,
    clock: ManualClock,
    side: f32,
}

impl Quarters {
    const SIDE: usize = 512;

    /// A red square `side` wide, settled at `scale`.
    fn new(side: f32, scale: f32) -> Option<Self> {
        let mut view = Self {
            state: make_state_of(Self::SIDE as i32)?,
            clock: ManualClock(Cell::new(0.0)),
            side,
        };
        view.paint(0xFF00_00FF);
        for _ in 0..8 {
            view.render(scale, 1.0, 1000.0);
        }
        Some(view)
    }

    fn paint(&mut self, color: u32) {
        use render_core::delta::generated_layout_v2::{KIND_RECT, SECTION_BIT_FILLS};
        use render_core::testing::delta::{core_bytes, header, solid_fills, write_upsert};
        let (at, side) = (-self.side / 2.0, self.side);
        let mut edit = header(1, 0);
        let core = core_bytes(900, 0, KIND_RECT, at, at, side, side, SECTION_BIT_FILLS);
        write_upsert(&mut edit, &core, &solid_fills(color));
        assert_eq!(self.state.apply_deltas(&edit), 0);
    }

    fn render(&mut self, scale: f32, dpr: f32, budget_ms: f64) {
        self.clock.0.set(self.clock.0.get() + 16.0);
        let (side, pan) = (Self::SIDE as f32, Self::SIDE as f32 / 2.0 / (scale * dpr));
        self.state.set_viewport(pan, pan, scale, side, side, dpr);
        self.state.render(budget_ms, &self.clock);
    }

    /// The quarters that still show red. The pixel grid lies over them.
    fn red(&mut self) -> usize {
        let pixels = self.state.read_screen_rgba_for_test();
        [(226, 226), (286, 226), (226, 286), (286, 286)]
            .into_iter()
            .map(|(x, y)| &pixels[(y * Self::SIDE + x) * 4..][..3])
            .filter(|pixel| pixel[0] > pixel[2])
            .count()
    }
}

/// A fast zoom-in changes the scale before every tile of the last one is painted. What
/// an edit changed must not wait at the end of the line again at each new scale.
#[test]
fn an_edit_that_waits_keeps_its_place_at_the_next_scale() {
    let Some(mut view) = Quarters::new(200.0, 0.5) else {
        eprintln!("zoom_settle_quiet: no system-default Metal device, skipping");
        return;
    };
    view.paint(0x0000_FFFF);
    let mut scale = 0.5;
    for left in (0..4).rev() {
        scale *= 2.1;
        view.render(scale, 1.0, 0.0);
        assert_eq!(view.red(), left);
    }
}

/// A new scale and a new display density can come to the same tiles as before. The ones
/// an edit still waits for are painted all the same.
#[test]
fn an_edit_that_waits_is_painted_when_the_tiles_stay_the_same() {
    let Some(mut view) = Quarters::new(4000.0, 0.0298) else {
        eprintln!("zoom_settle_quiet: no system-default Metal device, skipping");
        return;
    };
    view.paint(0x0000_FFFF);
    view.render(0.026, 1.0, 0.0);
    assert_eq!(view.red(), 3);
    for _ in 0..40 {
        view.render(0.0149, 2.0, 1000.0);
    }
    assert_eq!(view.red(), 0);
}

/// The sharper pictures of the last scale stay on top of the tiles painted ahead in a
/// zoom-out, but not when an edit has changed what they show.
#[test]
fn an_edit_that_waits_shows_in_a_zoom_out_as_soon_as_it_is_painted() {
    let Some(mut view) = Quarters::new(4000.0, 0.0298) else {
        eprintln!("zoom_settle_quiet: no system-default Metal device, skipping");
        return;
    };
    view.paint(0x0000_FFFF);
    view.render(0.026, 1.0, 0.0);
    assert_eq!(view.red(), 3);
    view.render(0.018, 1.0, 1000.0);
    assert_eq!(view.red(), 0);
}
