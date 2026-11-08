//! A zoom counts as settled only after the live scale has held still. A host
//! whose render loop runs on its own thread renders back to back between input
//! commits, so stable RENDER frames alone say nothing about the user pausing:
//! with a quiet time set, the settle re-tile waits for the clock, however many
//! frames run in between. With none set (a host rendering once per input frame)
//! the frame count alone settles, as before.

#![cfg(all(target_os = "macos", feature = "metal"))]

use std::cell::Cell;

use objc2::rc::Retained;
use objc2_metal::{MTLCreateSystemDefaultDevice, MTLDevice};
use skia_safe::{
    gpu::{self, mtl, Budgeted, SurfaceOrigin},
    AlphaType, ColorType, ImageInfo,
};

use render_core::metrics::frame_metrics;
use render_core::render::{Clock, RenderState, Viewport};

const SURFACE: i32 = 1024;

struct ManualClock(Cell<f64>);

impl Clock for ManualClock {
    fn now_ms(&self) -> f64 {
        self.0.get()
    }
}

fn make_state() -> Option<RenderState> {
    let device = MTLCreateSystemDefaultDevice()?;
    let command_queue = device.newCommandQueue()?;
    let backend = unsafe {
        mtl::BackendContext::new(
            Retained::as_ptr(&device) as mtl::Handle,
            Retained::as_ptr(&command_queue) as mtl::Handle,
        )
    };
    let mut ctx = gpu::direct_contexts::make_metal(&backend, None)?;
    let info = ImageInfo::new((SURFACE, SURFACE), ColorType::RGBA8888, AlphaType::Premul, None);
    let surface = gpu::surfaces::render_target(
        &mut ctx,
        Budgeted::Yes,
        &info,
        None,
        SurfaceOrigin::TopLeft,
        None,
        false,
        None,
    )?;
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
        eprintln!("zoom_settle_quiet: no system-default Metal device — skipping");
        return;
    };
    state.set_zoom_settle_quiet_ms(120.0);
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
        eprintln!("zoom_settle_quiet: no system-default Metal device — skipping");
        return;
    };
    let clock = ManualClock(Cell::new(0.0));
    assert_eq!(hold(&mut state, &clock, 1.0, 4), 1000);
    assert_eq!(hold(&mut state, &clock, 1.3, 1), 1000);
    assert_eq!(hold(&mut state, &clock, 1.3, 3), 1300);
}
