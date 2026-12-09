//! Idle GPU pipeline warm-up.
//!
//! The first time a canvas draws a family it has not drawn before (a drop
//! shadow, a background blur, a mipmapped image, a glyph run), the GPU driver
//! compiles the pipelines for it on the thread that flushes. On Metal with an
//! empty shader cache that is hundreds of milliseconds, paid in the frame the
//! user is watching — typically the first frame after an import is revealed.
//!
//! This pass renders a small probe scene (`scene`) through a PRIVATE
//! `RenderState` — the real paint code, not a list of guessed Skia calls — on
//! its own `DirectContext` over the same device, from its own low-priority
//! thread. Metal keeps compiled functions and pipelines per process (and on
//! disk per application), so the canvas context then finds them compiled.
//! The canvas thread never waits for it: each frame of the pass asks the
//! `WarmupGate`, which the render loop opens only after its first presented
//! frame and only while it is idle.
//!
//! What it cannot cover: pipelines that depend on content the probes do not
//! draw — program (SkSL) fills and effects, which compile per definition,
//! image adjustments, emoji/colour glyphs, and blend modes other than the one
//! probed. Those still compile on first use.

pub mod gate;
pub mod scene;

use std::time::{Duration, Instant};

use skia_safe::{gpu::DirectContext, Surface};

use crate::budget::VramBudget;
use crate::render::{FrameType, InstantClock, RenderState, Viewport};
pub use gate::{drive_steps, StepFrame, WarmupGate, WarmupOnce, WarmupOutcome, PROCESS_WARMUP};

/// Device-pixel size of the warm-up's private screen.
pub const SCREEN_W: i32 = 512;
pub const SCREEN_H: i32 = 384;
const DPR: f32 = 2.;
/// The private state's VRAM budget. Below ~64 MiB its tiles and effect
/// snapshots evict each other and views never finish. MEASURED peak of its
/// resource cache: ~100 MiB; all of it is released when the pass ends.
const VRAM_CAP_BYTES: usize = 64 * 1024 * 1024;
/// One warm-up frame's render budget. A pipeline compile inside it cannot be
/// interrupted; the budget only bounds the paint work around it.
const FRAME_BUDGET_MS: f64 = 4.;
/// Frames one camera may take before the pass moves on.
const MAX_FRAMES_PER_STEP: usize = 16;

/// What one pass did, for measurement.
#[derive(Debug, Clone, Default)]
pub struct WarmupReport {
    pub outcome: Option<WarmupOutcome>,
    pub frames: u32,
    pub wall_ms: f64,
    pub busy_ms: f64,
    pub max_frame_ms: f64,
    /// Most bytes the private context's resource cache held at once.
    pub peak_gpu_bytes: usize,
    /// Per camera: frames rendered and time spent rendering them.
    pub steps: Vec<(u32, f64)>,
}

/// Run the pass once the gate first opens. `surface` then makes its context
/// (one of its own, over the canvas's device) and a `SCREEN_W` × `SCREEN_H`
/// screen; nothing is allocated before the canvas presented its first frame,
/// and everything is dropped on return. Without a context the pass is
/// `Completed` with nothing drawn: a retry would not find one either.
pub fn run(
    gate: &WarmupGate,
    surface: impl FnOnce() -> Option<(DirectContext, Surface)>,
) -> WarmupReport {
    let mut report = WarmupReport::default();
    if !gate.wait_for_turn() {
        report.outcome = Some(WarmupOutcome::Cancelled);
        return report;
    }
    let started = Instant::now();
    let Some((ctx, screen)) = surface() else {
        report.outcome = Some(WarmupOutcome::Completed);
        return report;
    };
    let (view_w, view_h) = (SCREEN_W as f32 / DPR, SCREEN_H as f32 / DPR);
    let viewport = Viewport {
        scale: 1.,
        dpr: DPR,
        surface_w: SCREEN_W as f32,
        surface_h: SCREEN_H as f32,
        ..Viewport::default()
    };
    let usage = ctx.clone();
    let mut state = RenderState::with_budget(
        ctx,
        screen,
        viewport,
        VramBudget::with_cap_bytes(VRAM_CAP_BYTES),
    );
    state.set_background(0xF6F7F8, 0xE0E0E0, 1);
    state.register_font(
        scene::FONT_FAMILY,
        scene::FONT_FACE,
        crate::text::fonts::BUNDLED_INTER,
        400,
        0,
        0,
    );
    state.register_asset_rgba(
        scene::IMAGE_ASSET,
        scene::image_rgba(),
        scene::IMAGE_W,
        scene::IMAGE_H,
    );
    if state.apply_deltas(&scene::scene()) != 0 {
        report.outcome = Some(WarmupOutcome::Completed);
        return report;
    }
    let views = scene::steps(view_w, view_h);
    let clock = InstantClock::new();
    let mut current = usize::MAX;
    let outcome = drive_steps(gate, views.len(), MAX_FRAMES_PER_STEP, |step| {
        if step != current {
            current = step;
            report.steps.push((0, 0.));
            let v = views[step];
            state.set_fast_mode(v.fast);
            state.set_viewport(
                -v.x * v.scale,
                -v.y * v.scale,
                v.scale,
                SCREEN_W as f32,
                SCREEN_H as f32,
                DPR,
            );
        }
        let frame_start = Instant::now();
        let frame = state.render(FRAME_BUDGET_MS, &clock);
        let ms = frame_start.elapsed().as_secs_f64() * 1000.;
        report.frames += 1;
        report.busy_ms += ms;
        report.max_frame_ms = report.max_frame_ms.max(ms);
        report.peak_gpu_bytes = report
            .peak_gpu_bytes
            .max(usage.resource_cache_usage().resource_bytes);
        if let Some(last) = report.steps.last_mut() {
            last.0 += 1;
            last.1 += ms;
        }
        // Every visible tile painted is all a warm-up needs; a view may stay
        // `Partial` on owed background work (prefetch, a fast-mode settle).
        let m = crate::metrics::frame_metrics();
        let painted = m.tiles_pending_remaining == 0 && m.blank_visible_tiles == 0;
        if frame == FrameType::Full || painted || !views[step].settle {
            StepFrame::Done
        } else {
            // Image preparation runs on workers; do not spin while it does.
            std::thread::sleep(Duration::from_millis(1));
            StepFrame::More
        }
    });
    drop(state);
    report.outcome = Some(outcome);
    report.wall_ms = started.elapsed().as_secs_f64() * 1000.;
    report
}

#[cfg(all(test, feature = "metal", target_os = "macos"))]
mod metal_tests {
    use super::*;
    use crate::platform::metal;

    fn context() -> Option<(DirectContext, Surface)> {
        let mut skia = metal::make_context()?.skia;
        let screen = metal::layer_screen_surface(&mut skia, SCREEN_W, SCREEN_H)?;
        Some((skia, screen))
    }

    #[test]
    fn an_idle_gate_lets_the_pass_draw_every_view() {
        if context().is_none() {
            return;
        }
        let gate = WarmupGate::new();
        gate.mark_presented();
        gate.set_idle(true);
        let report = run(&gate, context);
        assert_eq!(report.outcome, Some(WarmupOutcome::Completed));
        let views = scene::steps(SCREEN_W as f32 / DPR, SCREEN_H as f32 / DPR);
        assert_eq!(report.steps.len(), views.len());
        let cap = MAX_FRAMES_PER_STEP as u32;
        assert!(report
            .steps
            .iter()
            .all(|(frames, _)| (1..=cap).contains(frames)));
    }

    #[test]
    fn a_closed_gate_builds_nothing() {
        let gate = WarmupGate::new();
        gate.close();
        let report = run(&gate, || unreachable!("no context before the gate opens"));
        assert_eq!(report.outcome, Some(WarmupOutcome::Cancelled));
        assert_eq!(report.frames, 0);
    }
}
