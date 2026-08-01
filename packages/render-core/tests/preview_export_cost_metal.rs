//! MEASUREMENT (not an assertion suite): what does baking a workspace-card
//! preview cost on the SAME render-core instance that is driving the editor?
//!
//! The preview design bakes through the editor's own instance rather than a
//! second one, which trades a whole offscreen renderer for a full-scene paint
//! plus an encode on the context that also paints the screen. That trade is
//! only sound if the bake fits comfortably inside the idle window it is
//! scheduled in — so this measures it against the real bench scenes.
//!
//! THE NUMBER THAT MATTERS IS THE STALL, NOT THE DURATION. An export is a
//! budgeted, resumable job, so its total cost is spread over however many frames
//! the caller drives it across; what reaches a user is the LONGEST SINGLE
//! `export_step`, because that is the frame the editor could not paint. Every
//! sample is therefore driven at the same [`BUDGET_MS`] a host would use, and
//! the two stall columns are reported beside the total:
//!
//! - `worst_yield_ms` — the longest step that YIELDED (returned `Partial`).
//!   Such a step stops at the first chunk boundary past the deadline, so this
//!   column is exactly the chunk sizes' report card: budget + one chunk. `-`
//!   when the export never yielded, i.e. it ran to completion in one call.
//! - `worst_step_ms` — the longest step, full stop, including the final one.
//!   THE STALL a user actually sees. The final step is unbounded by
//!   construction: it runs the last of the work plus the atomic `Encode`, which
//!   is where Skia flushes every command the paint phase merely recorded, so no
//!   CPU-side deadline can cut it short.
//!
//! The gap between the two columns is therefore the part of the stall that
//! chunking cannot fix, and the two must be read separately — a big
//! `worst_step_ms` next to a `worst_yield_ms` sitting on the budget is a flush
//! problem, not a granularity problem.
//!
//! The three chunk sizes in that loop — `EXPORT_PAINT_ROOTS_PER_SLICE = 16`,
//! `EXPORT_WALK_POPS_PER_CHUNK = 256` (both `src/render/engine/export/job.rs`)
//! and `MAX_TEXT_LAYOUTS_PER_FRAME = 64` — were all chosen by argument, with no
//! measurement behind any of them. `worst_yield_ms` is the first evidence about
//! whether they are sane for an 8 ms slice. This harness REPORTS that and
//! nothing more: retuning a constant is a separate change, with its own goldens
//! and its own justification.
//!
//! Three things this harness does not control for, stated so nobody reads more
//! into a row than it carries:
//!
//! 1. ONE `RenderState` runs every scene, in table order. Each scene's deltas
//!    land on the state the previous scene left behind, so `warm_frame_ms` is a
//!    context (pipelines, glyph atlas, image textures) already warmed by the
//!    PREVIOUS scene — the warm-editor case the preview design cares about, and
//!    emphatically NOT the cost of the first preview after launch.
//! 2. Nothing is interleaved between steps. A real host paints a frame between
//!    two `export_step`s; here they run back to back, so `worst_step_ms` is the
//!    export's own stall with no frame competing for the same GPU. Nor is the
//!    first sample of a scene separated from the rest: it is the first export of
//!    that scene on this context and can carry cold-path cost the other nine do
//!    not, which `export_max_ms` and `worst_step_ms` both absorb.
//! 3. The job holds its offscreen render target for its WHOLE life, not just for
//!    the step that paints. At this 960×600 preset that is 2.20 MiB of RGBA8888
//!    resident across every frame the export spans (printed with the table); a
//!    user export at the 4096² `MAX_EXPORT_PX` cap is ~67 MB. It is budgeted to
//!    Skia but sits outside the tile/VRAM sub-budgets, so priority eviction will
//!    not shed it.
//!
//! Run: cargo test --features metal --test preview_export_cost_metal -- --nocapture
//! Skipped (logged, not failed) on a box with no system-default Metal device,
//! like the other native tests here.

#![cfg(all(target_os = "macos", feature = "metal"))]

use std::time::Instant;

use render_core::render::engine::{RegionExportRequest, RenderState};
use render_core::render::{FrameType, InstantClock, Viewport};

/// The workspace-card preset.
const CARD_W: f32 = 960.0;
const CARD_H: f32 = 600.0;
/// A generous editor surface, so the scene is genuinely resident on screen.
const SURFACE_W: i32 = 1600;
const SURFACE_H: i32 = 1000;
const WARM_FRAMES: u32 = 8;
const SAMPLES: u32 = 10;
/// The per-step budget every sample is driven at — the slice a host scheduling
/// the bake against a 120 Hz frame can hand over without dropping one.
const BUDGET_MS: f64 = 8.0;
/// Bytes of GPU render target the job holds for its whole life: the preview
/// preset's device size (dpr 1.0, so device px == card px) at RGBA8888.
const EXPORT_SURFACE_BYTES: f64 = CARD_W as f64 * CARD_H as f64 * 4.0;

fn load_scene(scene: &str) -> Option<Vec<u8>> {
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("tests/fixtures/scenes")
        .join(format!("{scene}.delta.bin"));
    std::fs::read(&path).ok()
}

#[test]
fn preview_export_cost_on_the_live_instance() {
    let Some((ctx, screen)) = render_core::platform::metal::offscreen_pair(SURFACE_W, SURFACE_H)
    else {
        eprintln!("[skip] no system-default Metal device");
        return;
    };

    let viewport = Viewport {
        surface_w: SURFACE_W as f32,
        surface_h: SURFACE_H as f32,
        ..Viewport::default()
    };
    let mut state = RenderState::new(ctx, screen, viewport);
    let clock = InstantClock::default();
    // The editor always supplies one; `render` refuses to paint without it.
    state.set_background(0x00fa_fafa, 0x00e0_e0e0, 0);

    println!(
        "# budget {:.1} ms/step; job holds a {:.0}x{:.0} RGBA8888 render target \
         ({:.2} MiB) for its whole life",
        BUDGET_MS,
        CARD_W,
        CARD_H,
        EXPORT_SURFACE_BYTES / (1024.0 * 1024.0),
    );
    println!(
        "scene,nodes_bytes,warm_frame_ms,export_p50_ms,export_min_ms,export_max_ms,\
         worst_yield_ms,worst_step_ms,steps_p50,encoded_kb"
    );

    for scene in [
        "mixed-1k",
        "mixed-10k",
        "text-5k",
        "effects-2k",
        "rects-50k",
        "real-file",
        "heavy-mixed",
        "flat-100k",
    ] {
        let Some(bytes) = load_scene(scene) else {
            eprintln!("[skip] missing fixture: {scene}");
            continue;
        };
        let code = state.apply_deltas(&bytes);
        assert_eq!(code, 0, "{scene}: bulk delta rejected ({code})");

        // Warm exactly the way an editor session would: paint the scene until the
        // tile schedule drains, so glyph atlases and image textures are resident.
        let warm_start = Instant::now();
        for _ in 0..WARM_FRAMES {
            state.render(16.0, &clock);
        }
        let warm_ms = warm_start.elapsed().as_secs_f64() * 1000.0 / WARM_FRAMES as f64;

        let request = RegionExportRequest {
            viewport_x: CARD_W / 2.0,
            viewport_y: CARD_H / 2.0,
            scale: 0.25,
            width: CARD_W,
            height: CARD_H,
            dpr: 1.0,
            background_rgb: 0x00fa_fafa,
        };

        let mut samples = Vec::with_capacity(SAMPLES as usize);
        let mut step_counts = Vec::with_capacity(SAMPLES as usize);
        // Worst over ALL samples, not a per-sample median: a stall sensor that
        // averaged its stalls away would not be one.
        let mut worst_step_ms = 0.0f64;
        let mut worst_yield_ms: Option<f64> = None;
        let mut encoded_len = 0usize;
        for _ in 0..SAMPLES {
            let started = Instant::now();
            state.export_region(request);
            let mut steps = 0u32;
            loop {
                let step_started = Instant::now();
                let frame_type = state.export_step(BUDGET_MS, &clock);
                let step_ms = step_started.elapsed().as_secs_f64() * 1000.0;
                steps += 1;
                worst_step_ms = worst_step_ms.max(step_ms);
                if frame_type == FrameType::Full {
                    break;
                }
                // A step that got here yielded with work left, so it stopped at a
                // chunk boundary — the granularity measurement, kept apart from
                // the terminal step's unbounded flush.
                worst_yield_ms = Some(worst_yield_ms.unwrap_or(0.0).max(step_ms));
            }
            let encoded = state.take_export_bytes();
            samples.push(started.elapsed().as_secs_f64() * 1000.0);
            step_counts.push(steps);
            encoded_len = encoded.len();
        }
        assert!(encoded_len > 0, "{scene}: export produced no bytes");
        samples.sort_by(|a, b| a.partial_cmp(b).unwrap());
        step_counts.sort_unstable();

        println!(
            "{},{},{:.2},{:.2},{:.2},{:.2},{},{:.2},{},{:.1}",
            scene,
            bytes.len(),
            warm_ms,
            samples[samples.len() / 2],
            samples[0],
            samples[samples.len() - 1],
            worst_yield_ms.map_or("-".to_string(), |ms| format!("{ms:.2}")),
            worst_step_ms,
            step_counts[step_counts.len() / 2],
            encoded_len as f64 / 1024.0,
        );
    }
}
