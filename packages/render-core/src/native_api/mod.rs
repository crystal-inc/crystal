//! Thread-safe native render host and its ordered render-loop protocol.

mod animation_pacing;
#[cfg(feature = "blood")]
pub(crate) mod blood_callbacks;
#[cfg(target_os = "macos")]
mod camera_gesture;
mod camera_presentation;
mod export_replies;
mod frame_commit;
#[cfg(debug_assertions)]
mod frame_diagnostics;
mod frame_target;
mod gpu_metrics;
mod host;
mod r#loop;
mod messages;
mod present_clock;
mod present_metrics;
mod presentation;
mod surface_reads;
mod thread_priority;

#[cfg(all(feature = "metal", target_os = "macos", not(feature = "blood")))]
pub(crate) use animation_pacing::MAX_DISPLAY_DEPTH;
#[cfg(all(feature = "metal", target_os = "macos"))]
pub(crate) use animation_pacing::STALE_DRAWABLE;
#[cfg(target_os = "macos")]
pub use camera_gesture::{CameraMotion, CAMERA_EVENT_CLOCK_MARGIN_MS};
#[cfg(all(feature = "metal", target_os = "macos"))]
pub(crate) use camera_presentation::CameraOrder;
#[cfg(desktop_zoom_preview)]
pub(crate) use camera_presentation::CameraPose;
pub use camera_presentation::{CameraActivation, CameraPresentation};
#[cfg(feature = "blood")]
pub(crate) use present_clock::ClockTime;
#[cfg(all(feature = "metal", target_os = "macos"))]
pub(crate) use present_clock::PresentClock;
#[cfg(all(feature = "metal", target_os = "macos"))]
pub(crate) use thread_priority::mark_render_thread as mark_presentation_thread;

pub use crate::trace::{
    decode_frame_commit_reply, FrameCommitOutcome, FrameCommitReply, FrameDemand,
    PresentedVisualIdentity, FRAME_COMMIT_REPLY_BYTES,
    FRAME_COMMIT_REPLY_FLAG_PROGRAM_POINTER_LIVE, FRAME_COMMIT_REPLY_MAGIC,
    FRAME_COMMIT_REPLY_VERSION,
};
pub use frame_commit::{
    decode_frame, decode_frame_commit, DecodedFrameCommit, Records, FRAME_ERR_BODY_LEN,
    FRAME_ERR_CONTEXT, FRAME_ERR_MAGIC, FRAME_ERR_TRUNCATED, FRAME_ERR_UNKNOWN_TAG,
    FRAME_ERR_VERSION, FRAME_MAGIC,
};
pub use frame_target::{
    offscreen_surface, CameraAdmission, CameraDisplayObserver, FramePresentOutcome, FrameTarget,
    OffscreenTarget,
};
pub use gpu_metrics::{
    GpuFrameSpan, GpuTimingDrain, NativeGpuMetrics, GPU_TIMING_MEASURED, GPU_TIMING_UNSUPPORTED,
    GPU_TIMING_WARMING_UP, NATIVE_GPU_METRICS_BYTES, NATIVE_GPU_METRICS_MAGIC,
};
#[cfg(feature = "test-seams")]
pub use host::RegistrationAckGate;
pub use host::{
    BuiltTarget, ExportTicket, HostConfig, HostDead, RenderDrivePolicy, RenderHost,
    RenderHostCancellation, RenderSettleError, RenderSettleEvidence, RenderSettleStatus, ResizeFn,
    SpawnError,
};
pub use messages::{PdfExport, PdfExportOutcome};
pub use present_metrics::{
    NativePresentMetrics, NATIVE_DISPLAY_METRICS_BYTES, NATIVE_PRESENT_METRICS_BYTES,
    NATIVE_PRESENT_METRICS_MAGIC,
};
pub use presentation::{PresentationSnapshot, PresentedFrameCallback};

#[cfg(test)]
use crate::render::engine::{ExportOutcome, NodeExportRequest, RegionExportRequest};
#[cfg(test)]
use crate::render::InstantClock;
#[cfg(test)]
use gpu_metrics::GpuRecorder;
#[cfg(test)]
use messages::Msg;
#[cfg(test)]
use present_metrics::PresentRecorder;
#[cfg(test)]
use r#loop::{
    autonomous_frame, receive_strategy, render_until_full, reply_empty_to_unready_readback,
    run_thread, ReceiveStrategy,
};
#[cfg(test)]
use skia_safe::gpu::DirectContext;
#[cfg(test)]
use std::time::Duration;

#[cfg(test)]
mod protocol_tests {
    use super::*;
    use std::sync::mpsc;

    #[test]
    fn metrics_read_does_not_request_render_completion() {
        let (reply, _) = mpsc::sync_channel(1);
        let message = Msg::ReadFrameMetrics { reply };
        assert!(
            message.read_dependency() != messages::ReadDependency::Surface,
            "diagnostic reads must not drain the renderer in any build profile"
        );
        let (reply, _) = mpsc::sync_channel(1);
        assert!(
            Msg::SamplePixels {
                x: 0,
                y: 0,
                w: 1,
                h: 1,
                reply
            }
            .read_dependency()
                == messages::ReadDependency::Surface,
            "pixel readbacks still require completed surface content"
        );
    }

    #[test]
    fn render_host_is_shareable_across_native_command_workers() {
        fn assert_sync<T: Sync>() {}
        assert_sync::<RenderHost>();
    }

    #[test]
    fn animation_demand_obeys_native_drive_resource_and_drawable_policy() {
        use super::animation_pacing::FrameAdmission::{Ready, Wait, WaitUntil};
        let clock = Some(FrameDemand::Clock);
        let due = autonomous_frame(clock, Ready, true, RenderDrivePolicy::Autonomous);
        assert_eq!(due, Ready(FrameDemand::Clock));
        let deadline = std::time::Instant::now();
        for (demand, active, policy) in [
            (clock, false, RenderDrivePolicy::Autonomous),
            (clock, true, RenderDrivePolicy::Explicit),
            (None, true, RenderDrivePolicy::Autonomous),
        ] {
            let decision = autonomous_frame(demand, |_| WaitUntil(deadline), active, policy);
            assert_eq!(decision, Wait);
        }
        assert_eq!(
            autonomous_frame(clock, |_| Wait, true, RenderDrivePolicy::Autonomous),
            Wait
        );
        let retry = Some(Duration::from_millis(16));
        assert_eq!(
            receive_strategy(due.ready().is_some(), false, true, retry, None),
            ReceiveStrategy::Wait(Duration::from_millis(16))
        );
        assert_eq!(
            receive_strategy(false, false, true, retry, None),
            ReceiveStrategy::Block
        );
    }

    #[test]
    fn missing_drawable_keeps_dirty_work_on_a_bounded_retry() {
        let retry = Some(Duration::from_millis(5));
        assert_eq!(
            receive_strategy(false, false, false, None, None),
            ReceiveStrategy::Block
        );
        assert_eq!(
            receive_strategy(true, false, false, None, None),
            ReceiveStrategy::Block
        );
        assert_eq!(
            receive_strategy(true, false, true, None, None),
            ReceiveStrategy::Poll
        );
        assert_eq!(
            receive_strategy(true, false, true, retry, None),
            ReceiveStrategy::Wait(Duration::from_millis(5))
        );
        // The time is up: the frame is due like any other.
        assert_eq!(
            receive_strategy(true, false, true, Some(Duration::ZERO), None),
            ReceiveStrategy::Poll
        );
    }

    /// An idle loop whose settle window is still open sleeps until it closes
    /// (or a message arrives) instead of presenting frames to count it.
    #[test]
    fn an_open_settle_window_wakes_the_idle_loop_without_frames() {
        let window = Some(Duration::from_millis(80));
        assert_eq!(
            receive_strategy(false, false, true, None, window),
            ReceiveStrategy::Wait(Duration::from_millis(80))
        );
        // A frame already due is served first; no background means no frame.
        assert_eq!(
            receive_strategy(true, false, true, None, window),
            ReceiveStrategy::Poll
        );
        assert_eq!(
            receive_strategy(false, false, false, None, window),
            ReceiveStrategy::Block
        );
    }

    /// A caller parked on an export's reply is work the loop owes, exactly like a
    /// dirty scene: it must not block on `recv`, or the job never advances and the
    /// reply never lands.
    #[test]
    fn an_export_in_flight_keeps_the_loop_turning() {
        // Clean canvas, job in flight → poll anyway, with or without a background
        // and without waiting out the frame's no-drawable back-off, which an
        // offscreen, never-presented export has no reason to serve.
        let retry = Some(Duration::from_millis(16));
        for (due, background, retry) in [
            (false, true, None),
            (false, false, None),
            (true, false, None),
            (false, true, retry),
            (true, true, retry),
        ] {
            assert_eq!(
                receive_strategy(due, true, background, retry, Some(Duration::from_millis(5))),
                ReceiveStrategy::Poll
            );
        }
    }

    #[test]
    fn readback_before_background_replies_with_empty_data() {
        let (reply, response) = mpsc::sync_channel(1);
        let msg = Msg::SamplePixels {
            x: 0,
            y: 0,
            w: 1,
            h: 1,
            reply,
        };

        assert!(reply_empty_to_unready_readback(msg).is_none());
        assert!(response.recv().expect("read-back reply").is_empty());
    }

    #[test]
    fn mutation_before_background_still_reaches_the_state_handler() {
        let msg = Msg::SetViewport {
            x: 0.0,
            y: 0.0,
            scale: 1.0,
            width: 100.0,
            height: 100.0,
            dpr: 1.0,
        };

        assert!(matches!(
            reply_empty_to_unready_readback(msg),
            Some(Msg::SetViewport { .. })
        ));
    }

    /// A message that can DELIVER the background must never be answered off the
    /// "no background yet" list: intercepting one withholds the very thing the
    /// list is waiting for, and the loop then parks forever on a blank canvas
    /// (see `reply_empty_to_unready_readback`).
    ///
    /// Two messages carry a background: `SetBackground`, and `FrameCommit` via a
    /// `TAG_SET_BACKGROUND` record, which is the only one the native TS host
    /// actually sends. This is the DEVICE-FREE half of the guard; its metal twin
    /// `a_frame_commit_delivers_the_background_that_unblocks_the_loop` proves the
    /// same thing through a live loop but skips where there is no GPU.
    #[test]
    fn every_background_carrying_message_falls_through() {
        let (reply, _keep_alive) = mpsc::sync_channel(1);
        assert!(
            matches!(
                reply_empty_to_unready_readback(Msg::FrameCommit {
                    buf: Vec::new(),
                    #[cfg(debug_assertions)]
                    context: None,
                    reply,
                }),
                Some(Msg::FrameCommit { .. })
            ),
            "a frame commit carries the background; intercepting it strands the loop",
        );

        assert!(
            matches!(
                reply_empty_to_unready_readback(Msg::SetBackground {
                    bg_color: 0x00FA_FAFA,
                    dot_color: 0x00E0_E0E0,
                    pattern: 1,
                }),
                Some(Msg::SetBackground { .. })
            ),
            "the direct background push must reach the handler too",
        );
    }
}

#[cfg(all(test, feature = "metal"))]
mod metal_tests {
    use super::*;
    use crate::platform::metal;
    use crate::render::{RenderState, Viewport};
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::mpsc;
    use std::sync::Arc;

    /// A `FrameTarget` whose `begin_frame` fails `fail` times (mimicking an
    /// on-screen target with no drawable this instant) then presents normally.
    struct FlakyTarget {
        fail: u32,
    }

    impl FrameTarget for FlakyTarget {
        fn begin_frame(&mut self, _ctx: &mut DirectContext, _state: &mut RenderState) -> bool {
            if self.fail > 0 {
                self.fail -= 1;
                return false;
            }
            true
        }

        fn end_frame(&mut self, ctx: &mut DirectContext) -> FramePresentOutcome {
            ctx.flush_and_submit().expect("Skia flush");
            FramePresentOutcome::Presented
        }
    }

    fn viewport(w: f32, h: f32) -> Viewport {
        Viewport {
            scale: 1.0,
            dpr: 1.0,
            surface_w: w,
            surface_h: h,
            ..Viewport::default()
        }
    }

    /// RC-I2: `render_until_full` must report whether a `Full` frame was actually
    /// reached, so the read-back loop only clears `dirty` when the scene truly
    /// rendered. A `begin_frame` bail (no drawable) returns `false` → `dirty`
    /// stays armed and the pending scene change is not stranded.
    #[test]
    fn render_until_full_reports_whether_full_was_reached() {
        const SIZE: i32 = 64;
        let Some((ctx, screen)) = metal::offscreen_pair(SIZE, SIZE) else {
            eprintln!(
                "render_until_full_reports_whether_full_was_reached: no Metal device; skipping"
            );
            return;
        };
        let mut ctx = ctx;
        let mut state = RenderState::new(ctx.clone(), screen, viewport(SIZE as f32, SIZE as f32));
        crate::testing::configure_test_background(&mut state);
        // A real scene so a Full frame is meaningful (not a trivially-empty pass).
        assert!(state.apply_deltas(&crate::testing::tiny_scene_delta_v2().0) >= 0);
        let clock = InstantClock::new();

        let mut recorder = PresentRecorder::new();
        let mut gpu = GpuRecorder::new();

        // begin_frame bails on the first call → no Full frame reached → false,
        // and the scene is still unrendered (must stay dirty).
        let mut bailing = FlakyTarget { fail: 1 };
        assert!(
            !render_until_full(
                &mut bailing,
                &mut ctx,
                &mut state,
                16.0,
                &clock,
                &mut recorder,
                &mut gpu,
            ),
            "a no-drawable bail must report Full NOT reached",
        );
        assert_eq!(
            recorder.snapshot().missed_drawables,
            1,
            "the bail is a frame that did not happen, and the instrument says so",
        );

        // A presenting target drains the schedule to Full → true.
        let mut presenting = FlakyTarget { fail: 0 };
        assert!(
            render_until_full(
                &mut presenting,
                &mut ctx,
                &mut state,
                16.0,
                &clock,
                &mut recorder,
                &mut gpu,
            ),
            "a presenting target drains to Full",
        );
        assert!(
            recorder.snapshot().presented_frames >= 1,
            "the read-back drain produces real frames and must be measured like any other",
        );
    }

    const HOST_SIZE: i32 = 256;

    /// Frames that actually reached the surface.
    struct CountingTarget {
        frames: Arc<AtomicUsize>,
    }

    /// Presents like `CountingTarget` and hands its warm-up gate to the test,
    /// which plays the warm-up thread.
    struct WarmupTarget {
        gate: mpsc::Sender<Arc<crate::render::pipeline_warmup::WarmupGate>>,
    }

    impl FrameTarget for WarmupTarget {
        fn start_pipeline_warmup(
            &mut self,
            gate: Arc<crate::render::pipeline_warmup::WarmupGate>,
        ) -> bool {
            self.gate.send(gate).is_ok()
        }

        fn begin_frame(&mut self, _ctx: &mut DirectContext, _state: &mut RenderState) -> bool {
            true
        }

        fn end_frame(&mut self, ctx: &mut DirectContext) -> FramePresentOutcome {
            ctx.flush_and_submit().expect("Skia flush");
            FramePresentOutcome::Presented
        }
    }

    /// The loop feeds the warm-up gate: nothing runs before the first
    /// presented frame, steps run once the canvas is idle, and shutting the
    /// loop down closes the gate.
    #[test]
    fn the_loop_opens_the_warmup_only_after_a_presented_frame_and_closes_it() {
        use crate::render::pipeline_warmup::{drive_steps, StepFrame, WarmupOutcome};
        if metal::offscreen_pair(64, 64).is_none() {
            return;
        }
        let (tx, rx) = mpsc::channel();
        let (gate_tx, gate_rx) = mpsc::channel();
        let control = Arc::new(host::RenderHostControl {
            state: std::sync::Mutex::new(host::RenderHostControlState {
                cancel_requested: false,
                active_work: 0,
                thread_alive: true,
            }),
            work_finished: std::sync::Condvar::new(),
        });
        let thread = std::thread::spawn(move || {
            let (ctx, screen) = metal::offscreen_pair(HOST_SIZE, HOST_SIZE).unwrap();
            let state = RenderState::new(
                ctx.clone(),
                screen,
                viewport(HOST_SIZE as f32, HOST_SIZE as f32),
            );
            run_thread(
                state,
                ctx,
                Box::new(WarmupTarget { gate: gate_tx }),
                Box::new(metal::offscreen_surface),
                16.0,
                RenderDrivePolicy::Autonomous,
                None,
                rx,
                None,
                control,
                #[cfg(debug_assertions)]
                None,
            )
        });
        let gate = gate_rx.recv().expect("the loop starts the warm-up");
        let steps = Arc::new(AtomicUsize::new(0));
        let worker = {
            let gate = Arc::clone(&gate);
            let steps = Arc::clone(&steps);
            std::thread::spawn(move || {
                drive_steps(&gate, 3, 1, |_| {
                    steps.fetch_add(1, Ordering::SeqCst);
                    StepFrame::Done
                })
            })
        };
        // No background, so nothing can be presented: the warm-up waits.
        std::thread::sleep(std::time::Duration::from_millis(100));
        assert_eq!(
            steps.load(Ordering::SeqCst),
            0,
            "no step before a presented frame"
        );
        tx.send(Msg::SetBackground {
            bg_color: 0x00FA_FAFA,
            dot_color: 0x00E0_E0E0,
            pattern: 1,
        })
        .unwrap();
        assert_eq!(worker.join().unwrap(), WarmupOutcome::Completed);
        assert_eq!(steps.load(Ordering::SeqCst), 3);
        assert!(!gate.is_closed());
        tx.send(Msg::Shutdown).unwrap();
        thread.join().unwrap();
        assert!(gate.is_closed(), "a stopped loop closes the gate");
    }

    struct BlockingFirstFrameTarget {
        started: mpsc::Sender<()>,
        release: Option<mpsc::Receiver<()>>,
    }

    impl FrameTarget for BlockingFirstFrameTarget {
        fn begin_frame(&mut self, _ctx: &mut DirectContext, _state: &mut RenderState) -> bool {
            if let Some(release) = self.release.take() {
                self.started
                    .send(())
                    .expect("test observes the first frame");
                release.recv().expect("test releases the first frame");
            }
            true
        }

        fn end_frame(&mut self, ctx: &mut DirectContext) -> FramePresentOutcome {
            ctx.flush_and_submit().expect("Skia flush");
            FramePresentOutcome::Presented
        }
    }

    /// A render loop held at its first on-screen frame. Everything sent before
    /// `run_to_first_frame` is handled by then, and nothing accepted advances
    /// until `release`, so a test decides what the loop finds next.
    struct HeldLoop {
        tx: mpsc::Sender<Msg>,
        start: mpsc::SyncSender<()>,
        frame_started: mpsc::Receiver<()>,
        release_frame: mpsc::Sender<()>,
        thread: std::thread::JoinHandle<()>,
    }

    impl HeldLoop {
        /// `None` without a Metal device.
        fn spawn() -> Option<Self> {
            let (frame_started_tx, frame_started) = mpsc::channel();
            let (release_frame, release_frame_rx) = mpsc::channel();
            let (tx, rx) = mpsc::channel();
            let (ready_tx, ready_rx) = mpsc::sync_channel(1);
            let (start, start_rx) = mpsc::sync_channel(1);
            let thread = std::thread::spawn(move || {
                let Some((ctx, screen)) = metal::offscreen_pair(HOST_SIZE, HOST_SIZE) else {
                    let _ = ready_tx.send(false);
                    return;
                };
                let state = RenderState::new(
                    ctx.clone(),
                    screen,
                    viewport(HOST_SIZE as f32, HOST_SIZE as f32),
                );
                let control = Arc::new(host::RenderHostControl {
                    state: std::sync::Mutex::new(host::RenderHostControlState {
                        cancel_requested: false,
                        active_work: 0,
                        thread_alive: true,
                    }),
                    work_finished: std::sync::Condvar::new(),
                });
                ready_tx.send(true).expect("test observes render state");
                if start_rx.recv().is_err() {
                    return;
                }
                run_thread(
                    state,
                    ctx,
                    Box::new(BlockingFirstFrameTarget {
                        started: frame_started_tx,
                        release: Some(release_frame_rx),
                    }),
                    Box::new(metal::offscreen_surface),
                    0.1,
                    RenderDrivePolicy::Autonomous,
                    None,
                    rx,
                    None,
                    control,
                    #[cfg(debug_assertions)]
                    None,
                );
            });
            if ready_rx.recv() != Ok(true) {
                let _ = thread.join();
                return None;
            }
            Some(Self {
                tx,
                start,
                frame_started,
                release_frame,
                thread,
            })
        }

        fn send(&self, message: Msg) {
            self.tx.send(message).expect("the loop takes messages");
        }

        fn run_to_first_frame(&self) {
            self.start.send(()).expect("start the preloaded loop");
            self.frame_started
                .recv_timeout(Duration::from_secs(2))
                .expect("the dirty frame starts");
        }

        fn release(&self) {
            self.release_frame
                .send(())
                .expect("release the dirty frame");
        }

        fn stop(self) {
            self.send(Msg::Shutdown);
            self.thread.join().expect("render thread exits");
        }
    }

    impl FrameTarget for CountingTarget {
        fn begin_frame(&mut self, _ctx: &mut DirectContext, _state: &mut RenderState) -> bool {
            true
        }

        fn end_frame(&mut self, ctx: &mut DirectContext) -> FramePresentOutcome {
            ctx.flush_and_submit().expect("Skia flush");
            self.frames.fetch_add(1, Ordering::SeqCst);
            FramePresentOutcome::Presented
        }
    }

    /// The bytes `tauriRenderCoreHost.ts` produces for a frame whose only push was
    /// `setBackground`: one `TAG_SET_BACKGROUND` record inside a frame envelope.
    /// Written out here rather than borrowed from the decoder's own test helper so
    /// the guard below exercises the wire, not the decoder's idea of it.
    fn background_frame(bg_color: u32, dot_color: u32, pattern: u32) -> Vec<u8> {
        let body: Vec<u8> = [bg_color, dot_color, pattern]
            .iter()
            .flat_map(|v| v.to_le_bytes())
            .collect();
        let mut out = Vec::new();
        out.extend_from_slice(&frame_commit::FRAME_MAGIC.to_le_bytes());
        out.extend_from_slice(&frame_commit::FRAME_VERSION_V1.to_le_bytes());
        out.extend_from_slice(&1u16.to_le_bytes()); // one record
        out.extend_from_slice(&0u32.to_le_bytes()); // no v1 causal context
        out.push(frame_commit::TAG_SET_BACKGROUND);
        out.extend_from_slice(&[0, 0, 0]); // record pad
        out.extend_from_slice(&(body.len() as u32).to_le_bytes());
        out.extend_from_slice(&body);
        out
    }

    /// THE BACKGROUND ARRIVES INSIDE A FRAME COMMIT, and everything the loop is
    /// allowed to do is gated on having one. `setBackground` on the native TS host
    /// buffers a record into the frame instead of sending `Msg::SetBackground`, so
    /// a frame commit is the only production channel that can lift that gate.
    ///
    /// This walks the whole chain from outside the thread: before the frame the
    /// loop refuses surface-derived read-backs AND paints nothing; the frame alone
    /// flips both. Intercepting `FrameCommit` in `reply_empty_to_unready_readback`
    /// leaves both halves stuck where they started, which is a blank window, with
    /// no error and no metric to find it by.
    ///
    /// The counts are direction-only (`is_empty` / non-zero), never a frame budget:
    /// how MANY frames a drain takes is the scheduler's business.
    #[test]
    fn a_frame_commit_delivers_the_background_that_unblocks_the_loop() {
        let frames = Arc::new(AtomicUsize::new(0));
        let Some(host) = spawn_counting_host(Arc::clone(&frames)) else {
            eprintln!(
                "a_frame_commit_delivers_the_background_that_unblocks_the_loop: \
                 no Metal device; skipping"
            );
            return;
        };

        assert!(
            host.sample_pixels(0, 0, 1, 1).unwrap().is_empty(),
            "with no background the surface has never been painted, so a read-back \
             answers empty",
        );
        assert_eq!(
            frames.load(Ordering::SeqCst),
            0,
            "and the loop must not paint before the product owns the background",
        );

        assert_eq!(
            host.frame_commit(background_frame(0x00FA_FAFA, 0x00E0_E0E0, 1))
                .unwrap(),
            0,
            "the frame applies cleanly",
        );

        assert_eq!(
            host.sample_pixels(0, 0, 1, 1).unwrap().len(),
            4,
            "the background rode in on the frame commit, so read-backs are live",
        );
        assert!(
            frames.load(Ordering::SeqCst) > 0,
            "...and the loop is painting",
        );
    }

    // ─────────────── an export runs ON the loop, not instead of it ───────────
    //
    // Raster exports use the public begin/wait protocol. The render host remains
    // available to frame traffic while the ticket is owned by another waiter.

    /// A modest camera over the scene; the export's cost is dominated by laying
    /// out the document's text, not by this region's pixels.
    const EXPORT_REQUEST: RegionExportRequest = RegionExportRequest {
        viewport_x: 480.0,
        viewport_y: 300.0,
        scale: 0.25,
        width: 960.0,
        height: 600.0,
        dpr: 1.0,
        background_rgb: 0x00FA_FAFA,
    };

    /// A self-contained bounded scene with 128 fonted text IDs and 896 roots.
    /// Export unit bounds are tested separately from native host interleaving.
    fn text_heavy_scene() -> Vec<u8> {
        crate::testing::export_fixture::scene(crate::testing::export_fixture::Flavor::Blue)
    }

    /// A live host over an offscreen Metal surface whose frames are counted.
    fn spawn_counting_host(frames: Arc<AtomicUsize>) -> Option<RenderHost> {
        // Availability probe: without a device the builder would fail thread-side.
        metal::offscreen_pair(64, 64)?;
        RenderHost::spawn(
            move || {
                let (ctx, screen) = metal::offscreen_pair(HOST_SIZE, HOST_SIZE)?;
                Some(BuiltTarget {
                    ctx,
                    screen,
                    target: Box::new(CountingTarget { frames }),
                    resize: Box::new(metal::offscreen_surface),
                })
            },
            HostConfig {
                viewport: viewport(HOST_SIZE as f32, HOST_SIZE as f32),
                budget: None,
                frame_budget_ms: 16.0,
                render_drive: RenderDrivePolicy::Autonomous,
            },
        )
        .ok()
    }

    struct QosProbeTarget {
        observes: bool,
        qos: Arc<std::sync::atomic::AtomicU32>,
    }

    impl FrameTarget for QosProbeTarget {
        fn observes_display(&self) -> bool {
            self.observes
        }

        fn initialize_renderer(&mut self, _state: &mut RenderState) {
            extern "C" {
                fn qos_class_self() -> u32;
            }
            // SAFETY: reads the calling thread's own class.
            self.qos
                .store(unsafe { qos_class_self() }, Ordering::SeqCst);
        }

        fn begin_frame(&mut self, _ctx: &mut DirectContext, _state: &mut RenderState) -> bool {
            true
        }

        fn end_frame(&mut self, ctx: &mut DirectContext) -> FramePresentOutcome {
            ctx.flush_and_submit().expect("Skia flush");
            FramePresentOutcome::Presented
        }
    }

    fn render_thread_qos(observes: bool) -> Option<u32> {
        metal::offscreen_pair(64, 64)?;
        let qos = Arc::new(std::sync::atomic::AtomicU32::new(0));
        let probe = Arc::clone(&qos);
        let host = RenderHost::spawn(
            move || {
                let (ctx, screen) = metal::offscreen_pair(HOST_SIZE, HOST_SIZE)?;
                Some(BuiltTarget {
                    ctx,
                    screen,
                    target: Box::new(QosProbeTarget {
                        observes,
                        qos: probe,
                    }),
                    resize: Box::new(metal::offscreen_surface),
                })
            },
            HostConfig {
                viewport: viewport(HOST_SIZE as f32, HOST_SIZE as f32),
                budget: None,
                frame_budget_ms: 16.0,
                render_drive: RenderDrivePolicy::Explicit,
            },
        )
        .ok()?;
        drop(host);
        Some(qos.load(Ordering::SeqCst))
    }

    #[test]
    fn only_a_host_drawing_on_screen_runs_at_user_interactive() {
        let (Some(on_screen), Some(detached)) = (render_thread_qos(true), render_thread_qos(false))
        else {
            eprintln!("only_a_host_drawing_on_screen_runs_at_user_interactive: no Metal device");
            return;
        };
        assert_eq!(
            on_screen, 0x21,
            "a host presenting to the display is user-interactive"
        );
        assert_ne!(detached, 0x21, "a detached host keeps the spawning default");
    }

    #[test]
    fn text_reads_prepare_their_node_before_any_surface_exists() {
        use crate::testing::export_fixture::{FONT_BYTES, FONT_ID};
        let frames = Arc::new(AtomicUsize::new(0));
        let host = spawn_counting_host(Arc::clone(&frames)).expect("Metal required");
        host.register_font(FONT_ID, FONT_ID, FONT_BYTES.to_vec(), 400, 0, 0)
            .unwrap();
        host.apply_deltas(text_heavy_scene()).unwrap();
        // Each read starts on a DIFFERENT cold node, including offscreen text.
        assert!(!host.text_layout_snapshot(1).unwrap().is_empty());
        assert!(!host.text_layout_snapshot(8).unwrap().is_empty());
        assert!(host.caret_rect_for(15, 1).unwrap()[2] > 0.0);
        assert!(host.selection_rects_for(22, 0, 3).unwrap().len() > 4);
        assert!(host.pm_pos_at_point(29, 30.0, 5.0).unwrap() > 0);
        assert!(host.measure_label("Label", 16.0).unwrap() > 0.0);
        assert_eq!(
            frames.load(Ordering::SeqCst),
            0,
            "CPU reads cannot require a painted screen"
        );
        assert!(host.text_layout_snapshot(u32::MAX).unwrap().is_empty());
        host.shutdown();
    }

    /// Decode the present block appended to a `read_frame_metrics` reply.
    /// Written out by hand rather than shared with the packer so this test pins
    /// the WIRE, the way the TypeScript decoder in `apps/native` reads it.
    fn decode_present_block(buf: &[u8]) -> NativePresentMetrics {
        // From the TAIL, not from `FRAME_METRICS_BYTES`. The reply carries the
        // shared block and then EVERY appended block, and the present block is
        // written last precisely so a reader can find it without knowing what
        // else the render thread decided to append. Pinning it to a fixed offset
        // made this test fail the moment the GPU block landed in front of it,
        // which is the failure mode the tail rule exists to prevent.
        let base = crate::render::engine::FRAME_METRICS_BYTES;
        assert!(
            buf.len() >= base + NATIVE_PRESENT_METRICS_BYTES,
            "the reply carries the shared block plus at least the present block: len={}",
            buf.len(),
        );
        let base = buf.len() - NATIVE_PRESENT_METRICS_BYTES;
        let at = |index: usize| -> u32 {
            let off = base + index * 4;
            u32::from_le_bytes(buf[off..off + 4].try_into().expect("4 bytes"))
        };
        assert_eq!(at(0), NATIVE_PRESENT_METRICS_MAGIC, "present block magic");
        NativePresentMetrics {
            present_to_present_us: at(1),
            between_frames_us: at(2),
            next_drawable_us: at(3),
            render_us: at(4),
            present_us: at(5),
            presented_frames: at(6),
            missed_drawables: at(7),
        }
    }

    /// A queued metrics request observes the last presentation even with pending
    /// drawing. Only the pixel request requires completed content, and it waits
    /// for it without holding the queue.
    #[test]
    fn metrics_observe_pending_work_without_draining_the_native_loop() {
        if metal::offscreen_pair(64, 64).is_none() {
            eprintln!("metrics observation test: no Metal device; skipping");
            return;
        }
        let (tx, rx) = mpsc::channel();
        let (before_tx, before_rx) = mpsc::sync_channel(1);
        let (pixels_tx, pixels_rx) = mpsc::sync_channel(1);
        let (after_tx, after_rx) = mpsc::sync_channel(1);
        tx.send(Msg::SetBackground {
            bg_color: 0x00FA_FAFA,
            dot_color: 0x00E0_E0E0,
            pattern: 1,
        })
        .unwrap();
        tx.send(Msg::ReadFrameMetrics { reply: before_tx }).unwrap();
        tx.send(Msg::SamplePixels {
            x: 0,
            y: 0,
            w: 1,
            h: 1,
            reply: pixels_tx,
        })
        .unwrap();
        let control = Arc::new(host::RenderHostControl {
            state: std::sync::Mutex::new(host::RenderHostControlState {
                cancel_requested: false,
                active_work: 0,
                thread_alive: true,
            }),
            work_finished: std::sync::Condvar::new(),
        });
        let thread = std::thread::spawn(move || {
            let (ctx, screen) = metal::offscreen_pair(HOST_SIZE, HOST_SIZE).unwrap();
            let state = RenderState::new(
                ctx.clone(),
                screen,
                viewport(HOST_SIZE as f32, HOST_SIZE as f32),
            );
            run_thread(
                state,
                ctx,
                Box::new(CountingTarget {
                    frames: Arc::new(AtomicUsize::new(0)),
                }),
                Box::new(metal::offscreen_surface),
                16.0,
                RenderDrivePolicy::Autonomous,
                None,
                rx,
                None,
                control,
                #[cfg(debug_assertions)]
                None,
            )
        });
        let before = decode_present_block(&before_rx.recv().unwrap());
        assert_eq!(
            before.presented_frames, 0,
            "metrics must not cause a pending frame to render"
        );
        assert_eq!(
            pixels_rx.recv().unwrap().len(),
            4,
            "pixel readback still returns complete content"
        );
        tx.send(Msg::ReadFrameMetrics { reply: after_tx }).unwrap();
        let after = decode_present_block(&after_rx.recv().unwrap());
        tx.send(Msg::Shutdown).unwrap();
        thread.join().unwrap();
        assert!(
            after.presented_frames > 0,
            "the pixel readback was answered from completed drawing"
        );
    }

    /// THE CANVAS'S OWN FRAME, measured through the real loop.
    ///
    /// The shell's `render()` on this host posts a commit and returns, so nothing
    /// on the TypeScript side can see how often the canvas actually presents. This
    /// walks the whole chain from outside the render thread: pan the camera a few
    /// times, then read the metrics buffer and find a frame interval in it.
    ///
    /// The assertions are direction-only: a frame happened, an interval exists,
    /// and the phases TILE that interval. How many microseconds any of them takes
    /// is the machine's business, and pinning it would make this a benchmark that
    /// fails on a loaded CI box.
    #[test]
    fn the_render_thread_reports_its_own_present_to_present_interval() {
        let frames = Arc::new(AtomicUsize::new(0));
        let Some(host) = spawn_counting_host(Arc::clone(&frames)) else {
            eprintln!(
                "the_render_thread_reports_its_own_present_to_present_interval: \
                 no Metal device; skipping"
            );
            return;
        };
        assert!(
            host.apply_deltas(crate::testing::tiny_scene_delta_v2().0)
                .unwrap()
                >= 0
        );
        host.set_background(0x00FA_FAFA, 0x00E0_E0E0, 1).unwrap();

        // Pixel readback completes pending drawing; metrics only observe it.
        // Each pan therefore presents at least one real frame before observation.
        host.sample_pixels(0, 0, 1, 1).unwrap();
        let mut present = decode_present_block(&host.read_frame_metrics().unwrap());
        for step in 1..=4 {
            host.set_viewport(
                step as f32 * 8.0,
                0.0,
                1.0,
                HOST_SIZE as f32,
                HOST_SIZE as f32,
                1.0,
            )
            .unwrap();
            host.sample_pixels(0, 0, 1, 1).unwrap();
            present = decode_present_block(&host.read_frame_metrics().unwrap());
        }
        host.shutdown();

        assert!(
            present.presented_frames >= 2,
            "the loop presented {} frames; the interval below needs a predecessor",
            present.presented_frames,
        );
        assert!(
            present.present_to_present_us > 0,
            "present-to-present is the headline and must be a real number",
        );
        assert_eq!(
            present.between_frames_us
                + present.next_drawable_us
                + present.render_us
                + present.present_us,
            present.present_to_present_us,
            "the phases must TILE the interval: an unmeasured remainder is exactly \
             where a blocking drawable acquisition used to hide",
        );
    }

    #[test]
    fn raster_acceptance_precedes_the_dirty_frame_and_keeps_its_scene_revision() {
        let Some(held) = HeldLoop::spawn() else {
            eprintln!("raster acceptance test: no Metal device; skipping");
            return;
        };

        let (initial_reply, initial_result) = mpsc::sync_channel(1);
        held.send(Msg::ApplyDeltas {
            buf: crate::testing::tiny_scene_delta_v2().0,
            reply: initial_reply,
        });
        held.send(Msg::SetBackground {
            bg_color: 0x00FA_FAFA,
            dot_color: 0x00E0_E0E0,
            pattern: 1,
        });
        let (accepted_tx, accepted_rx) = mpsc::sync_channel(1);
        let (outcome_tx, outcome_rx) = mpsc::sync_channel(1);
        held.send(Msg::ExportNode {
            request: NodeExportRequest {
                node_id: 1,
                scale: 1.0,
                format: 0,
                quality: 100,
                contents_only: true,
                time_s: 0.0,
            },
            accepted: accepted_tx,
            outcome: outcome_tx,
        });
        held.run_to_first_frame();
        let accepted_before_frame = accepted_rx.try_recv().ok();

        let mut empty_scene = crate::testing::tiny_scene_delta_v2().0;
        empty_scene.truncate(12);
        empty_scene[6..10].copy_from_slice(&0u32.to_le_bytes());
        let (mutation_reply, mutation_result) = mpsc::sync_channel(1);
        held.send(Msg::ApplyDeltas {
            buf: empty_scene,
            reply: mutation_reply,
        });
        held.release();

        let _id = accepted_before_frame.unwrap_or_else(|| {
            accepted_rx
                .recv_timeout(Duration::from_secs(2))
                .expect("raster eventually accepted")
        });
        assert_eq!(initial_result.recv_timeout(Duration::from_secs(2)), Ok(0));
        assert_eq!(
            mutation_result.recv_timeout(Duration::from_secs(2)),
            Ok(0),
            "the later empty scene applies"
        );
        let outcome = outcome_rx
            .recv_timeout(Duration::from_secs(10))
            .expect("the accepted raster completes");
        assert!(
            matches!(outcome, ExportOutcome::Completed(ref bytes) if !bytes.is_empty()),
            "the export uses the accepted scene even after that node is removed",
        );
        held.stop();

        assert!(
            accepted_before_frame.is_some(),
            "raster acceptance must not wait for the dirty on-screen frame",
        );
    }

    /// A counting host carrying the text-heavy scene and PARKED: background set
    /// and a read-back already drained the schedule to `Full`, so the loop is
    /// asleep with nothing owed. Every frame counted afterwards is therefore one
    /// the export did not stop.
    fn parked_host_on_text_scene(frames: Arc<AtomicUsize>) -> Option<(RenderHost, Vec<u8>)> {
        let scene = text_heavy_scene();
        let host = spawn_counting_host(frames)?;
        use crate::testing::export_fixture::{FONT_BYTES, FONT_ID};
        host.register_font(FONT_ID, FONT_ID, FONT_BYTES.to_vec(), 400, 0, 0)
            .unwrap();
        assert_eq!(
            host.apply_deltas(scene.clone()).unwrap(),
            0,
            "fixture applies"
        );
        host.set_background(0x00FA_FAFA, 0x00E0_E0E0, 1).unwrap();
        assert_eq!(host.sample_pixels(0, 0, 1, 1).unwrap().len(), 4, "drained");
        Some((host, scene))
    }

    /// A pixel read-back right after a zoom samples the settled re-tile, as it
    /// did when the settle was owed through `Partial` frames: a quiet-time host
    /// now reaches rest by the clock, so the read-back waits for that window.
    #[test]
    fn a_read_back_inside_the_settle_window_samples_settled_pixels() {
        const BLIT_STRETCH_MILLI_AT: usize = 152;
        let frames = Arc::new(AtomicUsize::new(0));
        let Some((host, _scene)) = parked_host_on_text_scene(frames) else {
            return;
        };
        let size = HOST_SIZE as f32;
        host.set_viewport(0.0, 0.0, 1.3, size, size, 1.0).unwrap();
        assert_eq!(host.sample_pixels(0, 0, 1, 1).unwrap().len(), 4);
        let metrics = host.read_frame_metrics().unwrap();
        let at = BLIT_STRETCH_MILLI_AT;
        let stretch = u32::from_le_bytes(metrics[at..at + 4].try_into().unwrap());
        assert_eq!(stretch, 1000, "the sample waited for the settle re-tile");
    }

    /// A read-back waiting for the settle window must not stop the render
    /// thread: messages sent while it waits (input, metrics) are served at once.
    #[test]
    fn a_waiting_read_back_does_not_block_the_message_queue() {
        let frames = Arc::new(AtomicUsize::new(0));
        let Some((host, _scene)) = parked_host_on_text_scene(frames) else {
            return;
        };
        let size = HOST_SIZE as f32;
        host.set_viewport(0.0, 0.0, 1.3, size, size, 1.0).unwrap();
        std::thread::scope(|scope| {
            let read = scope.spawn(|| {
                let started = std::time::Instant::now();
                assert_eq!(host.sample_pixels(0, 0, 1, 1).unwrap().len(), 4);
                (started.elapsed(), std::time::Instant::now())
            });
            std::thread::sleep(Duration::from_millis(15));
            host.read_frame_metrics().unwrap();
            let served_at = std::time::Instant::now();
            let (read, read_at) = read.join().unwrap();
            assert!(
                read >= Duration::from_millis(60),
                "the read waited for rest ({read:?})"
            );
            // Ordering, not a wall-clock bound: a loaded machine slows both replies.
            assert!(
                served_at < read_at,
                "a message behind a waiting read was answered only after it (read {read:?})"
            );
        });
    }

    /// The second requested frame must submit while the accepted export remains
    /// Active. Its first step must yield at EncodeBoundary even on a fast host.
    #[test]
    fn an_export_does_not_stop_the_render_thread() {
        use crate::render::engine::{ExportRequestId, ExportStatus};
        use crate::render::FrameType;
        use crate::testing::export_fixture::{scene, Flavor, FONT_BYTES, FONT_ID};

        const WAIT: Duration = Duration::from_secs(30);

        fn scene_state(flavor: Flavor) -> (DirectContext, RenderState) {
            let (ctx, screen) = metal::offscreen_pair(HOST_SIZE, HOST_SIZE)
                .expect("this scheduling regression requires Metal");
            let mut state = RenderState::new(
                ctx.clone(),
                screen,
                viewport(HOST_SIZE as f32, HOST_SIZE as f32),
            );
            state.register_font(FONT_ID, FONT_ID, FONT_BYTES, 400, 0, 0);
            assert_eq!(state.apply_deltas(&scene(flavor)), 0);
            state.set_background(0x00FA_FAFA, 0x00E0_E0E0, 1);
            state.set_fast_mode(false);
            (ctx, state)
        }

        fn reference(flavor: Flavor) -> (u32, u32, Vec<u8>) {
            let (_ctx, mut state) = scene_state(flavor);
            let id = state.begin_region_export(EXPORT_REQUEST);
            let clock = InstantClock::new();
            for _ in 0..1_000 {
                if state.export_step(f64::INFINITY, &clock) == FrameType::Full {
                    let Some(ExportOutcome::Completed(bytes)) = state.take_export_outcome(id)
                    else {
                        panic!("reference export must complete");
                    };
                    // The shared decoder accepts any Skia encoded image, including JPEG.
                    return crate::testing::decode_png_rgba(&bytes);
                }
            }
            panic!("reference export did not converge");
        }

        #[derive(Debug, PartialEq, Eq)]
        enum Event {
            Begin(usize, ExportStatus),
            Submitted(usize),
        }

        struct GatedTarget {
            id: Option<ExportRequestId>,
            request: mpsc::Receiver<ExportRequestId>,
            events: mpsc::Sender<Event>,
            release: mpsc::Receiver<()>,
            ordinal: usize,
        }

        impl FrameTarget for GatedTarget {
            fn begin_frame(&mut self, _ctx: &mut DirectContext, state: &mut RenderState) -> bool {
                self.ordinal += 1;
                if self.ordinal <= 2 {
                    let id = *self.id.get_or_insert_with(|| {
                        self.request
                            .recv_timeout(WAIT)
                            .expect("accepted request ID")
                    });
                    self.events
                        .send(Event::Begin(self.ordinal, state.export_status(id)))
                        .expect("observe the frame's real export state");
                }
                true
            }

            fn end_frame(&mut self, ctx: &mut DirectContext) -> FramePresentOutcome {
                ctx.flush_and_submit().expect("Skia flush");
                if self.ordinal <= 2 {
                    // The render thread exclusively owns export advancement: it
                    // cannot change the observed Active status during this frame.
                    self.events
                        .send(Event::Submitted(self.ordinal))
                        .expect("observe an actual submission");
                    self.release
                        .recv_timeout(WAIT)
                        .expect("release the submitted frame");
                }
                FramePresentOutcome::Presented
            }
        }

        // A failed assertion must release either gate before joining the worker.
        struct Cleanup {
            tx: mpsc::Sender<Msg>,
            release: mpsc::Sender<()>,
            thread: Option<std::thread::JoinHandle<()>>,
        }
        impl Drop for Cleanup {
            fn drop(&mut self) {
                let _ = self.release.send(());
                let _ = self.release.send(());
                let _ = self.tx.send(Msg::Shutdown);
                if let Some(thread) = self.thread.take() {
                    let _ = thread.join();
                }
            }
        }

        let blue = reference(Flavor::Blue);
        let amber = reference(Flavor::Amber);
        assert_eq!((blue.0, blue.1), (amber.0, amber.1));
        assert_ne!(
            blue.2, amber.2,
            "the pinned-scene oracle must distinguish the edit"
        );
        assert!(
            blue.2.chunks_exact(4).any(|pixel| pixel[0] < 100),
            "reference has real ink"
        );

        let (tx, rx) = mpsc::channel();
        let (ready_tx, ready_rx) = mpsc::channel();
        let (start_tx, start_rx) = mpsc::channel();
        let (request_tx, request_rx) = mpsc::channel();
        let (events_tx, events_rx) = mpsc::channel();
        let (release_tx, release_rx) = mpsc::channel();
        let thread = std::thread::spawn(move || {
            let (ctx, mut state) = scene_state(Flavor::Blue);
            let clock = InstantClock::new();
            let mut warm = false;
            for _ in 0..600 {
                if state.render(16.0, &clock) == FrameType::Full {
                    warm = true;
                    break;
                }
            }
            assert!(
                warm,
                "setup must reach Full before observed scheduling begins"
            );
            ready_tx.send(()).expect("ready");
            start_rx.recv_timeout(WAIT).expect("start preloaded loop");
            let control = Arc::new(host::RenderHostControl {
                state: std::sync::Mutex::new(host::RenderHostControlState {
                    cancel_requested: false,
                    active_work: 0,
                    thread_alive: true,
                }),
                work_finished: std::sync::Condvar::new(),
            });
            run_thread(
                state,
                ctx,
                Box::new(GatedTarget {
                    id: None,
                    request: request_rx,
                    events: events_tx,
                    release: release_rx,
                    ordinal: 0,
                }),
                Box::new(metal::offscreen_surface),
                16.0,
                RenderDrivePolicy::Autonomous,
                None,
                rx,
                None,
                control,
                #[cfg(debug_assertions)]
                None,
            );
        });
        let mut cleanup = Cleanup {
            tx: tx.clone(),
            release: release_tx,
            thread: Some(thread),
        };
        ready_rx.recv_timeout(WAIT).expect("warm host ready");

        let (accepted_tx, accepted_rx) = mpsc::sync_channel(1);
        let (outcome_tx, outcome_rx) = mpsc::sync_channel(1);
        tx.send(Msg::ExportRegion {
            request: EXPORT_REQUEST,
            format: crate::render::engine::RegionExportFormat::Jpeg,
            accepted: accepted_tx,
            outcome: outcome_tx,
        })
        .expect("queue export before canvas work");
        let pan = |x| Msg::SetViewport {
            x,
            y: 0.0,
            scale: 1.0,
            width: HOST_SIZE as f32,
            height: HOST_SIZE as f32,
            dpr: 1.0,
        };
        tx.send(pan(4.0)).expect("queue first camera change");
        start_tx.send(()).expect("start");
        let id = accepted_rx
            .recv_timeout(WAIT)
            .expect("acceptance precedes frame");
        request_tx
            .send(id)
            .expect("identify the accepted export at the frame seam");
        assert_eq!(
            events_rx.recv_timeout(WAIT),
            Ok(Event::Begin(1, ExportStatus::Active))
        );
        assert_eq!(events_rx.recv_timeout(WAIT), Ok(Event::Submitted(1)));
        assert_eq!(outcome_rx.try_recv(), Err(mpsc::TryRecvError::Empty));

        // Queue before releasing the first submission, eliminating the race
        // between an external pan producer and a fast export step.
        let (mutation_tx, mutation_rx) = mpsc::sync_channel(1);
        tx.send(Msg::ApplyDeltas {
            buf: scene(Flavor::Amber),
            reply: mutation_tx,
        })
        .expect("queue a genuinely different live scene");
        tx.send(pan(8.0)).expect("queue second camera change");
        cleanup
            .release
            .send(())
            .expect("allow first export advancement");
        assert_eq!(mutation_rx.recv_timeout(WAIT), Ok(0));
        assert_eq!(
            events_rx.recv_timeout(WAIT),
            Ok(Event::Begin(2, ExportStatus::Active))
        );
        assert_eq!(events_rx.recv_timeout(WAIT), Ok(Event::Submitted(2)));
        assert_eq!(
            outcome_rx.try_recv(),
            Err(mpsc::TryRecvError::Empty),
            "second frame submitted while the same export is still pending"
        );
        cleanup.release.send(()).expect("allow export completion");

        let outcome = outcome_rx
            .recv_timeout(WAIT)
            .expect("export converges after interleaving");
        let ExportOutcome::Completed(bytes) = outcome else {
            panic!("accepted export failed: {outcome:?}");
        };
        assert_eq!(
            crate::testing::decode_png_rgba(&bytes),
            blue,
            "live mutation and submitted frames must preserve the accepted Blue pixels"
        );
        tx.send(Msg::Shutdown).expect("stop loop");
        cleanup
            .thread
            .take()
            .expect("worker")
            .join()
            .expect("render thread exits cleanly");
    }

    /// A delta may land while an export is active; the accepted ticket still
    /// receives bytes from the acceptance-time scene revision.
    #[test]
    fn a_delta_does_not_change_or_cancel_an_accepted_export() {
        let frames = Arc::new(AtomicUsize::new(0));
        let Some((host, scene)) = parked_host_on_text_scene(Arc::clone(&frames)) else {
            eprintln!(
                "a_delta_does_not_change_or_cancel_an_accepted_export: no Metal device; skipping"
            );
            return;
        };

        let ticket = host
            .begin_region_export(EXPORT_REQUEST)
            .expect("live host accepts the export");
        // Re-apply while the accepted revision remains pinned by the request.
        assert_eq!(host.apply_deltas(scene).unwrap(), 0);

        let outcome = ticket
            .wait()
            .expect("the accepted export still answers its caller");
        assert!(
            matches!(outcome, ExportOutcome::Completed(ref bytes) if !bytes.is_empty()),
            "the accepted export keeps its pinned scene",
        );
        host.shutdown();
    }

    /// Both cancels reach the loop while it is held in a frame: a cancel sent to
    /// a free loop races the export it names, which may finish first.
    #[test]
    fn active_and_queued_exports_are_cancellable_by_id() {
        const WAIT: Duration = Duration::from_secs(10);
        let Some(held) = HeldLoop::spawn() else {
            eprintln!("active_and_queued_exports_are_cancellable_by_id: no Metal device; skipping");
            return;
        };
        let (applied, _applied) = mpsc::sync_channel(1);
        held.send(Msg::ApplyDeltas {
            buf: crate::testing::tiny_scene_delta_v2().0,
            reply: applied,
        });
        held.send(Msg::SetBackground {
            bg_color: 0x00FA_FAFA,
            dot_color: 0x00E0_E0E0,
            pattern: 1,
        });
        let begin = || {
            let (accepted, id) = mpsc::sync_channel(1);
            let (outcome, answer) = mpsc::sync_channel(1);
            held.send(Msg::ExportRegion {
                request: EXPORT_REQUEST,
                format: crate::render::engine::RegionExportFormat::Jpeg,
                accepted,
                outcome,
            });
            (id, answer)
        };
        let (active, active_answer) = begin();
        let (queued, queued_answer) = begin();
        held.run_to_first_frame();

        let cancel = |id: mpsc::Receiver<crate::render::engine::ExportRequestId>| {
            let id = id.recv_timeout(WAIT).expect("request accepted");
            let (reply, cancelled) = mpsc::sync_channel(1);
            held.send(Msg::ExportCancel { id, reply });
            cancelled
        };
        let queued_cancelled = cancel(queued);
        let active_cancelled = cancel(active);
        held.release();

        assert_eq!(
            queued_cancelled.recv_timeout(WAIT),
            Ok(true),
            "queued request is still addressable",
        );
        assert_eq!(
            active_cancelled.recv_timeout(WAIT),
            Ok(true),
            "the active request had not completed",
        );
        assert_eq!(
            queued_answer.recv_timeout(WAIT),
            Ok(ExportOutcome::Cancelled)
        );
        assert_eq!(
            active_answer.recv_timeout(WAIT),
            Ok(ExportOutcome::Cancelled)
        );
        held.stop();
    }

    /// TWO EXPORTS, TWO ANSWERS, EACH ITS OWN.
    ///
    /// render-core queues the requests while the host registry keeps each reply
    /// addressed by id. That pairing is the host's own half of the contract (the
    /// one part of "a second export waits its turn" that is not shared code) so
    /// it gets its own test: a mismatched id hands a caller somebody else's image,
    /// and nothing about the bytes would look wrong to them.
    ///
    /// The oracle is the DECODED HEIGHT, which is the one thing each request
    /// decides and the other cannot: a swapped pair fails it, and no assumption
    /// about encoder determinism is needed to say so.
    #[test]
    fn two_exports_are_answered_in_the_order_they_were_asked_for() {
        const SHORT: RegionExportRequest = RegionExportRequest {
            height: 120.0,
            ..EXPORT_REQUEST
        };
        const TALL: RegionExportRequest = RegionExportRequest {
            height: 400.0,
            ..EXPORT_REQUEST
        };

        let frames = Arc::new(AtomicUsize::new(0));
        let Some(host) = spawn_counting_host(Arc::clone(&frames)) else {
            eprintln!(
                "two_exports_are_answered_in_the_order_they_were_asked_for: no Metal \
                 device; skipping"
            );
            return;
        };
        assert!(
            host.apply_deltas(crate::testing::tiny_scene_delta_v2().0)
                .unwrap()
                >= 0
        );
        host.set_background(0x00FA_FAFA, 0x00E0_E0E0, 1).unwrap();

        // Asked for back to back, so the second is enqueued while the first is
        // still running: the window where reply identity matters.
        let short = host.begin_region_export(SHORT).expect("first accepted");
        let tall = host.begin_region_export(TALL).expect("second accepted");

        let decoded_height = |outcome: ExportOutcome| -> i32 {
            let ExportOutcome::Completed(bytes) = outcome else {
                panic!("an export did not complete: {outcome:?}");
            };
            skia_safe::Image::from_encoded(skia_safe::Data::new_copy(&bytes))
                .expect("decode the exported image")
                .height()
        };
        assert_eq!(
            decoded_height(short.wait().expect("the first export answers")),
            SHORT.height as i32,
            "the first caller was handed the other export's image",
        );
        assert_eq!(
            decoded_height(tall.wait().expect("the second export answers")),
            TALL.height as i32,
            "the second caller was handed the other export's image",
        );
        host.shutdown();
    }

    /// Shutdown with an export in flight must not strand its caller. The loop
    /// exits still holding the reply; DROPPING it is what turns the caller's
    /// parked `recv` into the `HostDead` every export twin reports once the
    /// thread is gone. Answering with empty bytes would instead claim the export
    /// ran and produced nothing.
    #[test]
    fn shutdown_with_an_export_in_flight_releases_its_caller() {
        let frames = Arc::new(AtomicUsize::new(0));
        let Some((host, _scene)) = parked_host_on_text_scene(Arc::clone(&frames)) else {
            eprintln!(
                "shutdown_with_an_export_in_flight_releases_its_caller: no Metal \
                 device; skipping"
            );
            return;
        };

        let ticket = host
            .begin_region_export(EXPORT_REQUEST)
            .expect("live host accepts the export");
        host.shutdown();

        assert_eq!(ticket.wait(), Err(HostDead));
    }
}

#[cfg(all(test, target_os = "macos", feature = "metal"))]
mod production_resource_budget_tests {
    use super::*;
    use crate::{budget::VramBudget, render::Viewport, resource_budget::ResourceBudgetError};

    #[test]
    fn budget_reads_follow_the_overlay_between_scene_frames() {
        use std::sync::atomic::{AtomicUsize, Ordering};
        use std::sync::Arc;

        struct Target(Arc<AtomicUsize>);
        impl FrameTarget for Target {
            fn overlay_bytes(&self) -> usize {
                self.0.load(Ordering::Acquire)
            }
            fn discard_derived_resources(&mut self) {
                self.0.store(0, Ordering::Release);
            }
            fn begin_frame(
                &mut self,
                _: &mut DirectContext,
                _: &mut crate::render::RenderState,
            ) -> bool {
                unreachable!("no scene frames requested")
            }
            fn end_frame(&mut self, _: &mut DirectContext) -> FramePresentOutcome {
                unreachable!()
            }
        }

        let bytes = Arc::new(AtomicUsize::new(0));
        let target = Target(bytes.clone());
        let host = RenderHost::spawn(
            move || {
                let mut built = OffscreenTarget::build_metal(64, 64)?;
                built.target = Box::new(target);
                Some(built)
            },
            HostConfig {
                viewport: Viewport {
                    surface_w: 64.,
                    surface_h: 64.,
                    ..Default::default()
                },
                budget: None,
                frame_budget_ms: 16.,
                render_drive: RenderDrivePolicy::Explicit,
            },
        )
        .unwrap();

        let initial = host
            .claim_resource_budget(1)
            .unwrap()
            .context_budgeted_bytes;
        bytes.store(8 << 20, Ordering::Release);
        let read = || host.read_resource_budget(1).unwrap().context_budgeted_bytes;
        assert_eq!(read(), initial + (8 << 20));
        bytes.store(4 << 20, Ordering::Release);
        assert_eq!(read(), initial + (4 << 20));
        host.set_resource_active(false).unwrap();
        let trimmed = host.discard_derived_resources(1).unwrap();
        assert_eq!(trimmed.context_budgeted_bytes, read());
        assert!(read() <= initial);
        host.shutdown();
    }

    #[test]
    fn production_quota_and_derived_discard_preserve_sole_rgba_sources_and_fence_replaced_owners() {
        let host = RenderHost::spawn(
            || OffscreenTarget::build_metal(64, 64),
            HostConfig {
                viewport: Viewport {
                    surface_w: 64.0,
                    surface_h: 64.0,
                    ..Default::default()
                },
                budget: Some(VramBudget::desktop()),
                frame_budget_ms: 16.0,
                render_drive: RenderDrivePolicy::Explicit,
            },
        )
        .expect("actual Metal host required; unavailable is not pass");
        host.register_asset_rgba(91, vec![255; 16], 2, 2).unwrap();
        let original = host.claim_resource_budget(11).unwrap();
        assert_eq!(original.reference_bytes, 512 * 1024 * 1024);
        assert_eq!(original.cpu_rgba_bytes_estimate, 16);
        let changed = host.set_resource_budget(11, 1, 16 * 1024 * 1024).unwrap();
        assert!(original.host_instance.is_some());
        assert_eq!(changed.host_instance, original.host_instance);
        assert_eq!(changed.cap_bytes, 16 * 1024 * 1024);
        assert_eq!(changed.tile_pool_bytes, 8 * 1024 * 1024);
        assert_eq!(changed.cpu_decoded_limit_bytes, 16 * 1024 * 1024);
        assert_eq!(changed.retained_text_limit_bytes, 16 * 1024 * 1024);
        assert!(matches!(
            host.set_resource_budget(11, 2, 1),
            Err(ResourceBudgetError::InvalidBudget)
        ));
        host.set_resource_active(false).unwrap();
        let trimmed = host.discard_derived_resources(11).unwrap();
        assert_eq!(trimmed.cpu_rgba_bytes_estimate, 16);
        host.claim_resource_budget(12).unwrap();
        assert!(matches!(
            host.set_resource_budget(11, 3, 32 * 1024 * 1024),
            Err(ResourceBudgetError::StaleOwner)
        ));
        assert!(matches!(
            host.discard_derived_resources(11),
            Err(ResourceBudgetError::StaleOwner)
        ));
        assert_eq!(
            host.read_resource_budget(12)
                .unwrap()
                .cpu_rgba_bytes_estimate,
            16
        );
        host.set_resource_active(true).unwrap();
        host.shutdown();
        assert!(matches!(
            host.read_resource_budget(12),
            Err(ResourceBudgetError::HostDead)
        ));
    }
    #[test]
    fn memory_pressure_holds_a_device_budget_to_the_fixed_one_until_it_passes() {
        let device = VramBudget::with_cap_bytes(2 * 1024 * 1024 * 1024);
        let host = RenderHost::spawn(
            || OffscreenTarget::build_metal(64, 64),
            HostConfig {
                viewport: Viewport {
                    surface_w: 64.0,
                    surface_h: 64.0,
                    ..Default::default()
                },
                budget: Some(device),
                frame_budget_ms: 16.0,
                render_drive: RenderDrivePolicy::Explicit,
            },
        )
        .expect("actual Metal host required; unavailable is not pass");
        let before = host.claim_resource_budget(21).unwrap();
        assert_eq!(before.cache_limit_bytes, device.skia_cache_limit_bytes());

        host.set_memory_pressure(true).unwrap();
        let pressed = host.read_resource_budget(21).unwrap();
        assert_eq!(
            pressed.cache_limit_bytes,
            VramBudget::desktop().skia_cache_limit_bytes(),
            "under pressure the canvas holds itself to the fixed budget"
        );
        assert_eq!(
            pressed.cap_bytes, before.cap_bytes,
            "the owner's quota is unchanged, so its receipts still match"
        );

        // A quota the owner sets meanwhile is held down too, and applies in
        // full once the pressure passes.
        let set = host.set_resource_budget(21, 1, 1024 * 1024 * 1024).unwrap();
        assert_eq!(set.cap_bytes, 1024 * 1024 * 1024);
        assert_eq!(
            set.cache_limit_bytes,
            VramBudget::desktop().skia_cache_limit_bytes()
        );
        host.set_memory_pressure(false).unwrap();
        assert_eq!(
            host.read_resource_budget(21).unwrap().cache_limit_bytes,
            VramBudget::with_cap_bytes(1024 * 1024 * 1024).skia_cache_limit_bytes()
        );
        host.shutdown();
    }
}
