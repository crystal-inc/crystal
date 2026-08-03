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
//! each sample's own worst step — and own worst YIELDING step — is recorded, so
//! every stall column comes in a median/max pair:
//!
//! - `worst_yield_p50_ms` / `worst_yield_ms` — the longest step that YIELDED
//!   (returned `Partial`). Such a step stops at the first chunk boundary past
//!   the deadline, so the pair is the chunk sizes' report card: budget + one
//!   chunk. `-` when no sample yielded, i.e. every one ran to completion in a
//!   single call. `yields` counts the samples that contributed — a p50 over two
//!   samples is not the same claim as a p50 over ten, and the column says which
//!   you have.
//! - `worst_step_p50_ms` / `worst_step_ms` — the longest step, full stop,
//!   including the terminal one. THE STALL a user sees. The terminal step is
//!   unbounded by construction: it runs the last of the work plus the atomic
//!   `Encode`, which is where Skia flushes every command the paint phase merely
//!   recorded, so no CPU-side deadline can cut it short.
//!
//! NEVER MIX A MEDIAN WITH A MAX. The documented reading is
//! `worst_step_p50_ms - worst_yield_p50_ms`: both are medians of per-sample
//! maxima, so their difference is the part of the STEADY-STATE stall that
//! chunking cannot fix, and a big one is a flush problem rather than a
//! granularity problem. Subtracting across the pair boundary is meaningless and
//! can even go negative, because a max over ten samples and a median of ten
//! per-sample maxima are not comparable quantities.
//!
//! Each `*_ms` max column is one outlier away from unreproducible — the same
//! binary on the same box has produced yield maxima from 8.0 ms to 20.7 ms — so
//! treat every max as a tail SAMPLE and every p50 as the measurement. The gap
//! within a pair is how much of that row is cold path rather than steady state.
//!
//! The three chunk sizes in that loop — `EXPORT_PAINT_ROOTS_PER_SLICE = 16` and
//! `EXPORT_WALK_POPS_PER_CHUNK = 256` (`src/render/engine/export/job.rs`) and
//! `MAX_TEXT_LAYOUTS_PER_FRAME = 64` (`src/render/engine/text_nodes.rs`) — were
//! all chosen by argument, with no measurement behind any of them, and the yield
//! pair is the first evidence about any of them.
//!
//! READ THAT PAIR NARROWLY — it only reports chunks a scene actually REACHED
//! while yielding, and that is a much smaller set than the table suggests:
//!
//! - A scene whose whole export fits in one call contributes nothing, and the
//!   scenes with the most expensive per-root paint are exactly the ones small
//!   enough to do that. `steps_p50 = 1` marks them; `yields` shows how few
//!   samples (sometimes none, sometimes one slow one) got as far as a boundary.
//! - A scene that yields many times inside the TEXT drain is exercising
//!   `MAX_TEXT_LAYOUTS_PER_FRAME`, not the paint slice. `text-5k` and
//!   `real-file` are that shape.
//! - The scenes that do yield inside the PAINT loop are flat-rect fixtures whose
//!   roots cost microseconds, so sixteen of them are trivial by construction.
//!
//! So this harness CANNOT distinguish "16 is a good slice" from "16 of these
//! roots are trivial", and it should not be read as validating
//! `EXPORT_PAINT_ROOTS_PER_SLICE`. What it does support is the narrow claim, in
//! the median column, only where `yields` covers every sample, and ONLY IN A
//! RELEASE BUILD: there, `worst_yield_p50_ms` has stayed inside 8.00–8.12 ms
//! against an 8.00 ms budget over six runs. The profile is part of the claim, not
//! a detail of how it was taken — the Run line below used to be a DEBUG command,
//! and following it puts most yielding rows outside that range (8.07–8.39 across
//! the six that yield). That is the debug tax on a unit of work, not a
//! granularity problem, and it is why the range and the profile are quoted
//! together. The sibling note in `job.rs` says the same about its paint figures.
//! The MAX column is a different and much noisier story — a
//! single cold or descheduled sample has been observed more than 12 ms past the
//! budget — which is why the categorical claim is made about the median alone. A
//! row with a low `yields` count carries a p50 over a handful of samples and
//! deserves no such claim at all.
//! Sizing the paint slice against heavy roots needs a fixture that yields
//! mid-paint on them, and none exists here. Either way this harness only
//! REPORTS: retuning a constant is a separate change, with its own goldens and
//! its own justification.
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
//!    two `export_step`s; here they run back to back, so the stall columns are
//!    the export's own, with no frame competing for the same GPU. Nor is the
//!    first sample of a scene separated from the rest: it is the first export of
//!    that scene on this context and can carry cold cost the other nine do not.
//!    `export_max_ms` and `worst_step_ms` absorb it; `worst_step_p50_ms` does
//!    not, which is what the pair is for. WHAT that cold cost is, this harness
//!    does not isolate — first-time offscreen-layer allocation at export scale,
//!    a driver-side cache, and pipeline compilation all fit the same shape, and
//!    telling them apart needs a GPU capture, not a timer.
//! 3. The job holds its offscreen render target from the request until `Encode`
//!    releases it — not just for the step that paints. At this 960×600 preset
//!    that is 2.20 MiB of RGBA8888 resident across every frame the export spans
//!    (printed with the table); a user export at the 4096² `MAX_EXPORT_PX` cap is
//!    64 MiB. `alloc_render_target` asks for it `Budgeted::Yes`, and
//!    `run_priority_eviction_if_over_target` decides on `read_vram(&state.ctx)` —
//!    the WHOLE resource cache. So the export surface is INSIDE the number the
//!    eviction decision is made on while not being an evictable candidate: at
//!    64 MiB it consumes the soft target's headroom and can force tiles to be
//!    evicted around it, without ever being sheddable itself. Freeing it at
//!    `Encode` rather than at outcome collection bounds that window to the job,
//!    it does not close it.
//!
//! Run: cargo test --release --features metal --test preview_export_cost_metal -- --nocapture
//! RELEASE is not optional — every figure above belongs to that profile, and a
//! debug run reports numbers several times larger that are not comparable to any
//! of them.
//! Skipped (logged, not failed) on a box with no system-default Metal device,
//! like the other native tests here.

#![cfg(all(target_os = "macos", feature = "metal"))]

use std::time::Instant;

use render_core::render::engine::{ExportOutcome, RegionExportRequest, RenderState};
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
/// Bytes of GPU render target the job holds from the request until `Encode`
/// releases it: the preview preset's device size (dpr 1.0, so device px == card
/// px) at RGBA8888.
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
        "# budget {:.1} ms/step (RELEASE); job holds a {:.0}x{:.0} RGBA8888 render \
         target ({:.2} MiB) until it encodes",
        BUDGET_MS,
        CARD_W,
        CARD_H,
        EXPORT_SURFACE_BYTES / (1024.0 * 1024.0),
    );
    println!(
        "scene,nodes_bytes,warm_frame_ms,export_p50_ms,export_min_ms,export_max_ms,\
         worst_yield_p50_ms,worst_yield_ms,yields,worst_step_p50_ms,worst_step_ms,\
         steps_p50,encoded_kb"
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

        // Warm the way an editor session does: paint the scene repeatedly, so
        // glyph atlases and image textures become resident. A FIXED burst of
        // WARM_FRAMES at a 16 ms budget — it does not read `render`'s
        // `Full`/`Partial`, so the tile schedule is not GUARANTEED drained when it
        // ends; "warm", not "settled".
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
        // EACH sample's own worst step, so the row can report a median stall as
        // well as the maximum one. A max over ten samples is one outlier away
        // from unreproducible; a median of per-sample maxima is neither an
        // average of stalls nor hostage to a single cold run.
        let mut sample_worst_ms = Vec::with_capacity(SAMPLES as usize);
        // Per-sample worst YIELD, collected the same way and for the same reason.
        // Only samples that actually yielded contribute, so this is shorter than
        // `sample_worst_ms` whenever a scene sometimes completes in one call.
        let mut sample_worst_yield_ms = Vec::with_capacity(SAMPLES as usize);
        let mut encoded_len = 0usize;
        for _ in 0..SAMPLES {
            let started = Instant::now();
            let request_id = state.begin_region_export(request);
            let mut steps = 0u32;
            let mut worst_this_sample_ms = 0.0f64;
            let mut worst_yield_this_sample_ms: Option<f64> = None;
            loop {
                let step_started = Instant::now();
                let frame_type = state.export_step(BUDGET_MS, &clock);
                let step_ms = step_started.elapsed().as_secs_f64() * 1000.0;
                steps += 1;
                worst_this_sample_ms = worst_this_sample_ms.max(step_ms);
                if frame_type == FrameType::Full {
                    break;
                }
                // A step that got here yielded with work left, so it stopped at a
                // chunk boundary — the granularity measurement, kept apart from
                // the terminal step's unbounded flush.
                worst_yield_this_sample_ms =
                    Some(worst_yield_this_sample_ms.unwrap_or(0.0).max(step_ms));
            }
            let encoded = match state.take_export_outcome(request_id) {
                Some(ExportOutcome::Completed(bytes)) => bytes,
                other => panic!("{scene}: unexpected export outcome {other:?}"),
            };
            samples.push(started.elapsed().as_secs_f64() * 1000.0);
            step_counts.push(steps);
            sample_worst_ms.push(worst_this_sample_ms);
            sample_worst_yield_ms.extend(worst_yield_this_sample_ms);
            encoded_len = encoded.len();
        }
        assert!(encoded_len > 0, "{scene}: export produced no bytes");
        samples.sort_by(|a, b| a.partial_cmp(b).unwrap());
        step_counts.sort_unstable();
        sample_worst_ms.sort_by(|a, b| a.partial_cmp(b).unwrap());
        sample_worst_yield_ms.sort_by(|a, b| a.partial_cmp(b).unwrap());
        // `-` when NO sample yielded. `yields` says how many did, because a p50
        // over two samples is not the same claim as a p50 over ten.
        let median_or_dash = |sorted: &[f64]| {
            sorted
                .get(sorted.len() / 2)
                .map_or("-".to_string(), |ms| format!("{ms:.2}"))
        };

        println!(
            "{},{},{:.2},{:.2},{:.2},{:.2},{},{},{},{:.2},{:.2},{},{:.1}",
            scene,
            bytes.len(),
            warm_ms,
            samples[samples.len() / 2],
            samples[0],
            samples[samples.len() - 1],
            median_or_dash(&sample_worst_yield_ms),
            sample_worst_yield_ms
                .last()
                .map_or("-".to_string(), |ms| format!("{ms:.2}")),
            sample_worst_yield_ms.len(),
            sample_worst_ms[sample_worst_ms.len() / 2],
            sample_worst_ms[sample_worst_ms.len() - 1],
            step_counts[step_counts.len() / 2],
            encoded_len as f64 / 1024.0,
        );
    }
}
