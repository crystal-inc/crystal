//! Native headless benchmark runner (phase 8a.2): the PRIMARY measurement
//! surface for phase 8. Deterministic, repeatable, no window: it constructs a
//! `RenderState` over an OFFSCREEN Metal surface (the 8a.0 native template),
//! applies a committed scene fixture (`tests/fixtures/scenes/<id>.delta.bin`,
//! BYTE-IDENTICAL to what the wasm path measures), and replays a FIXED camera
//! script. Each frame emits ONE NDJSON line carrying the per-frame
//! `FrameMetrics` + the `VramReport` to stdout.
//!
//! Run:
//!   cargo run --example bench --features metal              # all fixtures
//!   BENCH_SCENE=flat-100k cargo run --example bench --features metal
//!   BENCH_SCENE=real-file BENCH_CAPTURE_DIR=/tmp/frames scripts/blood-macos.sh blood bench
//!
//! Capture mode emits PNGs instead of frame timings. Set BENCH_LOCKSTEP=1
//! to advance the renderer budget clock by 1/8 ms per read. Without capture,
//! timings still use wall time. These records carry a fixed budget_clock tag.
//! Check actual tile and work counts before comparing runs.
//! BENCH_REQUIRE_METAL
//! makes the experiment fail explicitly on a host without a working device.
//!
//! The camera script is a hardcoded `const` builder, so every run is
//! byte-identical: cold-idle → warm-idle → pan-sweep → zoom-sweep →
//! zoom-settle → drag. The output is NDJSON (one JSON object per line) so a
//! downstream summarizer can `jq` it without parsing a bespoke format.
//!
//! GATE NUMBER: `paint_walk_nodes` on mixed-10k vs flat-100k. It must stay
//! ~flat as the scene grows (the tiling hypothesis). Read it off the NDJSON.

#![cfg(feature = "metal")]

#[cfg(all(target_os = "macos", feature = "metal"))]
fn main() {
    metal_bench::run();
}

#[cfg(not(all(target_os = "macos", feature = "metal")))]
fn main() {
    eprintln!(
        "bench: requires macOS + the `metal` feature (cargo run --example bench --features metal)"
    );
}

#[cfg(all(target_os = "macos", feature = "metal"))]
mod metal_bench {
    use std::time::Instant;

    use render_core::budget::VramBudget;
    use render_core::metrics::{frame_metrics, VramReport};
    use render_core::render::{FrameType, InstantClock, RenderState, Viewport};

    /// The offscreen backing surface size in DEVICE px. Fixed across every run so
    /// the tile grid + cull are byte-identical; a real laptop canvas band.
    const SURFACE_W: i32 = 1600;
    const SURFACE_H: i32 = 1000;

    /// Per-frame render budget (ms): the 60 Hz frame budget, the SAME the wasm
    /// `render` export passes.
    const BUDGET_MS: f64 = 16.0;

    /// One camera keyframe: a viewport (pan + scale + dpr) held for `hold_frames`
    /// frames. The script is a list of these; every run replays the SAME list, so
    /// the measured pass is deterministic.
    #[derive(Clone, Copy)]
    struct CameraKeyframe {
        /// Pan X in world units.
        tx: f32,
        /// Pan Y in world units.
        ty: f32,
        /// Zoom scale (world → screen, before dpr).
        scale: f32,
        /// Device-pixel ratio.
        dpr: f32,
        /// Frames to hold this keyframe.
        hold_frames: u32,
        /// The phase label this keyframe belongs to (NDJSON `phase`).
        phase: &'static str,
        /// Per-frame pan step (world units) added each held frame: drives the
        /// pan-sweep at a fixed px/frame.
        pan_step_x: f32,
        /// Per-frame scale multiplier applied each held frame: drives the
        /// zoom-sweep continuously across ladder bands (e.g. 0.92 → zoom-out).
        scale_mul: f32,
    }

    impl CameraKeyframe {
        const fn hold(
            phase: &'static str,
            tx: f32,
            ty: f32,
            scale: f32,
            dpr: f32,
            frames: u32,
        ) -> Self {
            Self {
                tx,
                ty,
                scale,
                dpr,
                hold_frames: frames,
                phase,
                pan_step_x: 0.0,
                scale_mul: 1.0,
            }
        }
        const fn pan(mut self, step_x: f32) -> Self {
            self.pan_step_x = step_x;
            self
        }
        const fn zoom(mut self, mul: f32) -> Self {
            self.scale_mul = mul;
            self
        }
    }

    /// THE FIXED CAMERA SCRIPT. Phases, in order:
    ///   * cold-idle  (1 frame, empty cache): the first paint of the scene.
    ///   * warm-idle  (~30 frames): steady state, cache resident.
    ///   * pan        (~60 frames): translate at a fixed px/frame within the band.
    ///   * drag-1x    (~30 frames): a presence drag overlay on a node at NORMAL
    ///     zoom (scale 1.0). The dragged tile re-walks its STATIC neighbors at a
    ///     realistic working zoom; the data point that justifies (or refutes) a
    ///     level-2 deferral: on a dense scene this measures the re-walk cost of the
    ///     drag at the zoom a user actually edits at, not the extreme zoom-out the
    ///     scale-0.05 `drag` phase below measures.
    ///   * zoom       (~60 frames): continuous zoom-out crossing ≥6 ladder bands.
    ///   * settle     (~10 frames): stop; holds past SETTLE_FRAMES so the
    ///     timesliced settle reindex fires + the grid re-bakes.
    ///   * drag       (~30 frames): a presence drag overlay on a node, at the
    ///     extreme zoom-out (scale 0.05) the original phase measured.
    ///
    /// The zoom phase starts at 1.0 and multiplies by 0.85 for 60 frames →
    /// 0.85^60 ≈ 5e-5, which crosses every ZOOM_LADDER band well past 6. The
    /// settle phase pins a low scale so the band differs from the baked band.
    const CAMERA_SCRIPT: &[CameraKeyframe] = &[
        CameraKeyframe::hold("cold-idle", 0.0, 0.0, 1.0, 2.0, 1),
        CameraKeyframe::hold("warm-idle", 0.0, 0.0, 1.0, 2.0, 30),
        CameraKeyframe::hold("pan", 0.0, 0.0, 1.0, 2.0, 60).pan(24.0),
        CameraKeyframe::hold("drag-1x", 0.0, 0.0, 1.0, 2.0, 30),
        CameraKeyframe::hold("zoom", 0.0, 0.0, 1.0, 2.0, 60).zoom(0.85),
        CameraKeyframe::hold("settle", 0.0, 0.0, 0.05, 2.0, 10),
        CameraKeyframe::hold("drag", 0.0, 0.0, 0.05, 2.0, 30),
        // CONTINUOUS-ZOOM STUTTER REPRODUCER (BUG#5 follow-up). A burst-and-pause
        // zoom-IN sweep at WORKING zoom, where content is LARGE on-screen so the
        // settle re-bake of every visible effect leaf / variant / text re-layout
        // is EXPENSIVE: the multi-ms-per-settle stall a user feels as stutter.
        //
        // `recenter` resets the camera back to a working zoom (scale 0.8) before the
        // burst sweep: a single hold frame (NOT measured against the smoothness gate)
        // so the sweep starts from a realistic working-zoom band, not from the
        // extreme-zoom-out `drag` phase that precedes it. (Jumping straight from 0.05
        // to a working scale would re-raster the whole scene at the stale low bake
        // band: the few-giant-tiles C.1 caveat, unrelated to the bake storm under
        // test; the recenter settles the bake band first.)
        //
        // Each "zin-N" burst zooms in ~5 frames (×1.18/frame) then "settle-N" pauses
        // 6 frames (long enough to cross SETTLE_FRAMES and fire the deferred re-tile
        // + re-bake), repeated across several working-zoom bands. The metric to watch
        // is the per-settle / per-burst spike: it must stay bounded (no 600 ms bake
        // storm), not a multi-frame stall.
        CameraKeyframe::hold("recenter", 0.0, 0.0, 0.8, 2.0, 8),
        CameraKeyframe::hold("zin-1", 0.0, 0.0, 0.8, 2.0, 5).zoom(1.18),
        CameraKeyframe::hold("settle-1", 0.0, 0.0, 1.44, 2.0, 8),
        CameraKeyframe::hold("zin-2", 0.0, 0.0, 1.44, 2.0, 5).zoom(1.18),
        CameraKeyframe::hold("settle-2", 0.0, 0.0, 2.60, 2.0, 8),
        CameraKeyframe::hold("zin-3", 0.0, 0.0, 2.60, 2.0, 5).zoom(1.10),
        CameraKeyframe::hold("settle-3", 0.0, 0.0, 3.80, 2.0, 8),
    ];

    /// The scene fixtures, in the order the default (all-scenes) run replays them
    /// (two stress scenes flat-100k / real-file + the regression anchors). Read
    /// from `tests/fixtures/scenes/<id>.delta.bin` at RUNTIME (not `include_bytes!`):
    /// the fixtures are gitignored regenerable benchmark inputs (~17 MB total,
    /// too heavy for git history; (re)generate with `UPDATE_FIXTURES=1 pnpm
    /// --filter web test genSceneFixtures`). A missing fixture is SKIPPED with a
    /// log, so the bench runs against whatever is present. The committed
    /// `.delta.bin` IS what the TS generator produced; native + wasm both load the
    /// same bytes.
    const SCENES: &[&str] = &[
        "mixed-1k",
        "mixed-10k",
        "rects-50k",
        "text-5k",
        "effects-2k",
        "effects-layered-1k",
        "effects-backdrop-500",
        "instances-1k",
        "flat-100k",
        "real-file",
        "heavy-mixed",
    ];

    /// Load a scene fixture's bulk-delta bytes from disk, or `None` if absent.
    fn load_scene(scene: &str) -> Option<Vec<u8>> {
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("tests/fixtures/scenes")
            .join(format!("{scene}.delta.bin"));
        std::fs::read(&path).ok()
    }

    /// Build an offscreen Metal `DirectContext` + render-target `Surface`, returns
    /// `None` on a headless box with no GPU (so the bench skips rather than panics).
    /// Delegates to the shared single Metal creation path.
    fn make_metal_surface() -> Option<(
        render_core::platform::metal::MetalContext,
        skia_safe::Surface,
    )> {
        let mut metal = render_core::platform::metal::make_context()?;
        let surface =
            render_core::platform::metal::offscreen_surface(&mut metal.skia, SURFACE_W, SURFACE_H)?;
        Some((metal, surface))
    }

    /// JSON-escape a `&'static str` scene/phase label. They are all simple ASCII
    /// identifiers, so a tiny escape (quotes only) is enough.
    fn esc(s: &str) -> String {
        s.replace('"', "\\\"")
    }

    /// Emit one per-frame NDJSON line.
    #[allow(clippy::too_many_arguments)]
    fn emit_frame_line(
        scene: &str,
        frame: u32,
        phase: &str,
        ms: f64,
        m: &render_core::metrics::FrameMetrics,
        v: &VramReport,
        effect_bytes: usize,
        lockstep: bool,
    ) {
        let clock_field = if lockstep {
            r#","budget_clock":"fixed""#
        } else {
            ""
        };
        println!(
            "{{\"scene\":\"{}\",\"frame\":{},\"phase\":\"{}\",\"ms\":{:.3},\"ft\":{},\"painted\":{},\"hits\":{},\"misses\":{},\"reraster\":{},\"evict\":{},\"walk_nodes\":{},\"save_layers\":{},\"effect_rebakes\":{},\"instance_rebakes\":{},\"image_decodes\":{},\"reindex\":{},\"pending\":{},\"vram_bytes\":{},\"vram_purgeable\":{},\"vram_count\":{},\"tile_est\":{},\"inst_est\":{},\"img_est\":{},\"text_residual\":{},\"effect_transient_bytes\":{},\"total_gpu_bytes\":{}{clock_field}}}",
            esc(scene),
            frame,
            esc(phase),
            ms,
            m.frame_type,
            m.tiles_painted,
            m.cache_hits,
            m.cache_misses,
            m.tiles_rerastered,
            m.evictions,
            m.paint_walk_nodes,
            m.save_layers,
            m.effect_rebakes,
            m.instance_rebakes,
            m.image_decodes,
            m.reindex_active,
            m.tiles_pending_remaining,
            v.resource_bytes,
            v.purgeable_bytes,
            v.resource_count,
            v.tile_est,
            v.instance_est,
            v.image_est,
            v.text_atlas_residual,
            effect_bytes,
            v.resource_bytes.saturating_add(effect_bytes),
        );
    }

    /// Emit the BUDGET-GATE summary NDJSON line for a scene (8b.1): the cap, the
    /// measured PEAK `resource_bytes` across every frame of the camera script, the
    /// worst frame index, the headroom left, and the PASS/FAIL verdict. `pass` is
    /// `peak ≤ cap`: a FAIL is a real finding (the backstop is undersized for
    /// this scene), surfaced here AND asserted in `run_scene`.
    fn emit_budget_gate_line(
        scene: &str,
        cap_bytes: usize,
        peak_bytes: usize,
        peak_frame: u32,
        pass: bool,
    ) {
        // Headroom is the slack under the cap at the peak frame (0 if over).
        let headroom = cap_bytes.saturating_sub(peak_bytes);
        println!(
            "{{\"event\":\"budget_gate\",\"scene\":\"{}\",\"cap_bytes\":{},\"peak_bytes\":{},\"peak_frame\":{},\"headroom_bytes\":{},\"pass\":{}}}",
            esc(scene),
            cap_bytes,
            peak_bytes,
            peak_frame,
            headroom,
            pass
        );
    }

    /// Emit the apply-time NDJSON line (a SEPARATE event from the per-frame lines).
    /// `apply_deltas` runs between frames, so its pending time is transferred into
    /// the next frame by `reset_frame_metrics()`. The caller emits this after the
    /// first render consumes it, which keeps the benchmark aligned with the live
    /// profiler's frame attribution.
    fn emit_apply_line(scene: &str, delta_apply_us: u32) {
        println!(
            "{{\"event\":\"apply\",\"scene\":\"{}\",\"delta_apply_us\":{}}}",
            esc(scene),
            delta_apply_us
        );
    }

    // A repeatable recording budget for comparing pictures. Keep a finite
    // deadline and the real tile/cost caps even when the CPU is under load.
    struct ReplayClock(std::cell::Cell<u64>);
    impl render_core::render::Clock for ReplayClock {
        fn now_ms(&self) -> f64 {
            let tick = self.0.get();
            self.0.set(tick + 1);
            tick as f64 * 0.125
        }
    }

    // Capture is a separate replay. Synchronous readbacks change queue depth,
    // so its output must never be treated as a timing sample.
    fn capture_frame(state: &mut RenderState, directory: &std::path::Path, frame: u32) {
        use skia_safe::{images, AlphaType, ColorType, Data, EncodedImageFormat, ImageInfo};
        let still = state.screen_still(SURFACE_W).expect("Metal frame readback");
        let info = ImageInfo::new(
            (still.width, still.height),
            ColorType::RGBA8888,
            AlphaType::Unpremul,
            None,
        );
        let png = images::raster_from_data(
            &info,
            Data::new_copy(&still.pixels),
            still.width as usize * 4,
        )
        .expect("capture raster")
        .encode(None, EncodedImageFormat::PNG, None)
        .expect("encode captured frame");
        std::fs::write(directory.join(format!("{frame:04}.png")), png.as_bytes())
            .expect("write captured frame");
    }

    /// Run the fixed camera script over ONE scene fixture, emitting NDJSON.
    fn run_scene(scene: &str, delta: &[u8]) {
        let Some((metal, surface)) = make_metal_surface() else {
            if std::env::var_os("BENCH_REQUIRE_METAL").is_some() {
                panic!("bench[{scene}]: could not create the offscreen Metal surface");
            }
            eprintln!("bench[{scene}]: no system-default Metal device, skipping");
            return;
        };

        let viewport = Viewport {
            scale: 1.0,
            dpr: 2.0,
            surface_w: SURFACE_W as f32,
            surface_h: SURFACE_H as f32,
            ..Viewport::default()
        };
        // VRAM budget GATE (8b.1): construct against the DESKTOP cap (512 MiB) by
        // default; `with_budget` applies the Skia-LRU backstop + sizes the tile
        // pool from the derived sub-budget. The gate below asserts every frame's
        // `resource_bytes` stays at or below this cap.
        //
        // BENCH_CAP override (8b.2): set BENCH_CAP=<MiB> to FORCE a tighter cap
        // so the cross-pool priority eviction engages on the normal scenes (which
        // never trigger it at the roomy 512 MiB cap, even effects-2k, the heaviest,
        // peaks ~80 MB there). With a tighter cap the gate proves the app eviction
        // holds the line down to each scene's irreducible WARM working set: it
        // sheds cold pools each frame so `resource_bytes` stays under the forced
        // cap, but only as far as the visible-set floor (it does NOT hold an
        // arbitrarily tight cap: effects-2k's warm leaves can't go below ~36 MB;
        // below that the Skia LRU backstop is the last resort).
        let budget = match std::env::var("BENCH_CAP")
            .ok()
            .and_then(|v| v.parse::<usize>().ok())
        {
            Some(mib) => VramBudget::with_cap_bytes(mib * 1024 * 1024),
            None => VramBudget::desktop(),
        };
        let cap_bytes = budget.cap_bytes();
        let queue = metal.queue.clone();
        let mut state = RenderState::with_budget(metal.skia, surface, viewport, budget);
        assert!(
            render_core::platform::metal::configure_renderer(&mut state, queue),
            "native bench must exercise the same effect backend as the application"
        );
        render_core::testing::configure_test_background(&mut state);

        // BULK apply OUTSIDE render. Its pending timing is consumed by the first
        // render below and emitted from that frame's snapshot.
        state.apply_deltas(delta);

        // BUDGET-GATE accumulators: the worst (peak) `resource_bytes` across the
        // whole camera script + the frame it occurred on. The worst-case frame is
        // the zoom-out-then-pan-across-flat-100k window (max tiles × max visible);
        // tracking the peak across EVERY frame captures it without singling it out.
        let mut peak_bytes: usize = 0;
        let mut peak_frame: u32 = 0;

        // Pick a drag target id for the drag phase: the lowest live shape id (the
        // fixtures number ids from 1, so id 1 is a real root in every scene). The
        // drag overlay re-dirties its subtree's tiles each frame.
        let drag_id: u32 = 1;

        let capture = std::env::var_os("BENCH_CAPTURE_DIR").map(|root| {
            let path = std::path::PathBuf::from(root).join(scene);
            std::fs::create_dir_all(&path).expect("create frame directory");
            path
        });
        let lockstep = std::env::var("BENCH_LOCKSTEP").as_deref() == Ok("1");
        let replay_clock = ReplayClock(std::cell::Cell::new(0));
        let mut frame: u32 = 0;
        for kf in CAMERA_SCRIPT {
            let mut tx = kf.tx;
            let mut scale = kf.scale;
            for held in 0..kf.hold_frames {
                // Advance the within-keyframe sweep (pan / zoom) per held frame.
                tx += kf.pan_step_x;
                if held > 0 {
                    scale *= kf.scale_mul;
                }

                // The drag phases set a presence overlay BEFORE the frame so the
                // re-dirtied tiles paint this frame (the warm re-raster path). Both
                // the normal-zoom `drag-1x` and the extreme-zoom `drag` phases drag
                // the same node id; the difference is the viewport scale.
                if kf.phase == "drag" || kf.phase == "drag-1x" {
                    let d = (held as f32) * 2.0;
                    state.set_modifier(drag_id, d, d);
                }

                state.set_viewport(tx, kf.ty, scale, SURFACE_W as f32, SURFACE_H as f32, kf.dpr);

                let clock = InstantClock::new();
                let wall = Instant::now();
                let ft = if lockstep {
                    state.render(BUDGET_MS, &replay_clock)
                } else {
                    state.render(BUDGET_MS, &clock)
                };
                let ms = wall.elapsed().as_secs_f64() * 1000.0;
                debug_assert!(matches!(ft, FrameType::Full | FrameType::Partial));

                let m = frame_metrics();
                let v = state.vram_report();
                if let Some(directory) = &capture {
                    capture_frame(&mut state, directory, frame);
                } else {
                    if frame == 0 {
                        emit_apply_line(scene, m.delta_apply_us);
                    }
                    emit_frame_line(
                        scene,
                        frame,
                        kf.phase,
                        ms,
                        &m,
                        &v,
                        state.effect_transient_bytes(),
                        lockstep,
                    );
                }

                // BUDGET GATE: track budgeted Skia resources plus externally
                // allocated effect textures (without counting Skia wrappers twice) across every frame.
                let total_gpu_bytes = v
                    .resource_bytes
                    .saturating_add(state.effect_transient_bytes());
                if total_gpu_bytes > peak_bytes {
                    peak_bytes = total_gpu_bytes;
                    peak_frame = frame;
                }

                frame += 1;
            }
            // Clear the drag overlay at the end of EITHER drag phase so the next
            // phase / scene leaves no lingering modifier (the next scene is a fresh
            // state anyway, but keep the gesture lifecycle honest, and the
            // `drag-1x` overlay must not bleed into the `zoom` phase that follows).
            if kf.phase == "drag" || kf.phase == "drag-1x" {
                state.clean_modifiers();
            }
        }

        // BUDGET-GATE VERDICT (8b.1): the peak `resource_bytes` across the whole
        // camera script must stay at or below the absolute cap. Emit the summary
        // line (PASS/FAIL + peak vs cap + headroom) THEN assert, so a FAIL is
        // both visible in the NDJSON and a hard bench failure (a real finding the
        // run surfaces, not a silent pass).
        let pass = peak_bytes <= cap_bytes;
        emit_budget_gate_line(scene, cap_bytes, peak_bytes, peak_frame, pass);
        assert!(
            pass,
            "BUDGET GATE FAIL [{scene}]: peak total GPU bytes {peak_bytes} exceeded cap {cap_bytes} at frame {peak_frame}",
        );
    }

    pub fn run() {
        // BENCH_SCENE selects one fixture; unset = run all fixtures sequentially.
        let only = std::env::var("BENCH_SCENE").ok();
        for scene in SCENES {
            if let Some(ref want) = only {
                if want != scene {
                    continue;
                }
            }
            // COVERAGE CAVEAT: the budget gate (the `assert!` in run_scene) only
            // exercises fixtures that are PRESENT on disk. The `.delta.bin` are
            // gitignored/regenerable, so a fresh worktree / CI that runs the bench
            // WITHOUT a prior `UPDATE_FIXTURES=1 pnpm --filter web test
            // genSceneFixtures` will silently `skip` most scenes and pass the gate
            // having measured almost nothing. Regenerate the fixtures before
            // trusting an "N/N gate PASS": the gate's coverage is fixture-dependent.
            match load_scene(scene) {
                Some(delta) => run_scene(scene, &delta),
                None => eprintln!(
                    "{{\"event\":\"skip\",\"scene\":\"{scene}\",\"reason\":\"fixture absent: UPDATE_FIXTURES=1 to generate\"}}"
                ),
            }
        }
    }
}
