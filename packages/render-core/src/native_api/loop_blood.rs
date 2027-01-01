use super::*;
use crate::native_api::blood_callbacks::{invoke, run};

#[repr(C)]
struct CyclePolicy {
    has_presentations: bool,
    waiting_ticket: bool,
    private_progress: bool,
    demand: u8,
}

#[derive(Default)]
#[repr(C)]
struct SettleEvidence {
    elapsed_ms: f64,
    frames: u32,
    full: bool,
}

unsafe extern "C" {
    fn crystal_native_drive_frame_cycle(
        host: u64,
        budget_ms: f64,
        policy: *const CyclePolicy,
    ) -> u8;
    fn crystal_native_receive_between_idle_steps(host: u64, has_deadline: bool);
    fn crystal_native_drain_idle_overview(host: u64) -> u8;
    fn crystal_native_drain_until_full(
        host: u64,
        frame_budget_ms: f64,
        max_frames: u32,
        max_wall_ms: f64,
        evidence: *mut SettleEvidence,
    ) -> bool;
}

struct CycleHost<'a> {
    cycle: &'a mut dyn FrameCycle,
    clock: &'a InstantClock,
    recorder: &'a mut PresentRecorder,
    gpu: &'a mut GpuRecorder,
    presentations: Option<&'a mut PendingPresentations>,
    presentation: Option<&'a PresentationTracker>,
    measuring: bool,
    #[cfg(debug_assertions)]
    started_ms: f64,
    #[cfg(debug_assertions)]
    diagnostics_generation: u64,
    #[cfg(debug_assertions)]
    trace: Option<&'a mut RenderTraceState>,
}

#[allow(clippy::too_many_arguments)]
pub(super) fn drive_frame_cycle(
    cycle: &mut dyn FrameCycle,
    budget_ms: f64,
    clock: &InstantClock,
    recorder: &mut PresentRecorder,
    gpu: &mut GpuRecorder,
    presentations: Option<&mut PendingPresentations>,
    presentation: Option<&PresentationTracker>,
    #[cfg(debug_assertions)] trace: Option<&mut RenderTraceState>,
) -> PresentAttempt {
    let policy = CyclePolicy {
        has_presentations: presentations.is_some(),
        waiting_ticket: presentations.as_ref().is_some_and(|p| p.pending.is_some()),
        private_progress: presentations.as_ref().is_some_and(|p| p.private_progress),
        demand: presentations
            .as_ref()
            .and_then(|p| p.demand)
            .map_or(0, |demand| demand as u8),
    };
    #[cfg(debug_assertions)]
    let diagnostics_generation = trace
        .as_ref()
        .map_or(0, |trace| trace.runtime.control().recording_generation());
    #[cfg(debug_assertions)]
    crate::diagnostics::sync_recording_generation(diagnostics_generation);
    let host = CycleHost {
        cycle,
        clock,
        recorder,
        gpu,
        presentations,
        presentation,
        measuring: false,
        #[cfg(debug_assertions)]
        started_ms: 0.0,
        #[cfg(debug_assertions)]
        diagnostics_generation,
        #[cfg(debug_assertions)]
        trace,
    };
    // SAFETY: Blood holds the handle only for synchronous, non-overlapping
    // callbacks and receives a separately borrowed, immutable policy record.
    let (_host, outcome) = run(host, |handle| {
        crate::blood::checked(|| unsafe {
            crystal_native_drive_frame_cycle(handle, budget_ms, &policy)
        })
    });
    match outcome {
        0 => PresentAttempt::MissingDrawable,
        1 => PresentAttempt::PrivateRaster,
        2 => PresentAttempt::SubmitFailed,
        3 => PresentAttempt::Presented(FrameType::Partial),
        4 => PresentAttempt::Presented(FrameType::Full),
        status => unreachable!("invalid Blood render-cycle status {status}"),
    }
}

#[no_mangle]
unsafe extern "C" fn crystal_native_cycle_start(host: u64) {
    let callback = |host: &mut CycleHost<'_>| {
        let started_ms = host.clock.now_ms();
        #[cfg(debug_assertions)]
        {
            host.started_ms = started_ms;
        }
        host.recorder.cycle_started(started_ms);
        host.gpu.set_supported(host.cycle.supports_gpu_timing());
        host.measuring = host.gpu.is_armed(started_ms);
        host.cycle.set_gpu_timing_enabled(host.measuring);
    };
    unsafe { invoke(host, callback) }
}

#[no_mangle]
unsafe extern "C" fn crystal_native_cycle_begin(host: u64) -> bool {
    let callback = |host: &mut CycleHost<'_>| host.cycle.begin_frame();
    unsafe { invoke(host, callback) }
}

#[no_mangle]
unsafe extern "C" fn crystal_native_cycle_render(host: u64, budget_ms: f64) -> bool {
    let callback =
        |host: &mut CycleHost<'_>| host.cycle.render(budget_ms, host.clock) == FrameType::Full;
    unsafe { invoke(host, callback) }
}

#[no_mangle]
unsafe extern "C" fn crystal_native_cycle_submit(host: u64) -> bool {
    let callback = |host: &mut CycleHost<'_>| host.cycle.submit_scene();
    unsafe { invoke(host, callback) }
}

#[no_mangle]
unsafe extern "C" fn crystal_native_cycle_render_returned(host: u64) {
    let callback = |host: &mut CycleHost<'_>| {
        host.recorder.render_returned(host.clock.now_ms());
    };
    unsafe { invoke(host, callback) }
}

#[no_mangle]
unsafe extern "C" fn crystal_native_cycle_private_raster(host: u64) -> bool {
    let callback = |host: &mut CycleHost<'_>| host.cycle.private_raster();
    unsafe { invoke(host, callback) }
}

#[no_mangle]
unsafe extern "C" fn crystal_native_cycle_covered(host: u64) -> bool {
    let callback = |host: &mut CycleHost<'_>| {
        host.presentations.as_ref().is_some_and(|pending| {
            host.presentation
                .is_some_and(|tracker| pending.covered(&tracker.snapshot()))
        })
    };
    unsafe { invoke(host, callback) }
}

#[no_mangle]
unsafe extern "C" fn crystal_native_cycle_finish_private(host: u64) -> bool {
    let callback = |host: &mut CycleHost<'_>| host.cycle.finish_private_raster();
    unsafe { invoke(host, callback) }
}

#[no_mangle]
unsafe extern "C" fn crystal_native_cycle_note_private(host: u64) {
    let callback = |host: &mut CycleHost<'_>| {
        if let Some(presentation) = &mut host.presentations {
            presentation.private_progress |= !host.cycle.private_raster();
        }
    };
    unsafe { invoke(host, callback) }
}

#[no_mangle]
unsafe extern "C" fn crystal_native_cycle_acquire(host: u64) -> bool {
    let callback = |host: &mut CycleHost<'_>| host.cycle.acquire_presentation();
    unsafe { invoke(host, callback) }
}

#[no_mangle]
unsafe extern "C" fn crystal_native_cycle_acquired(host: u64) {
    let callback = |host: &mut CycleHost<'_>| {
        host.recorder.drawable_acquired(host.clock.now_ms());
    };
    unsafe { invoke(host, callback) }
}

#[no_mangle]
unsafe extern "C" fn crystal_native_cycle_present(host: u64, full: bool) -> bool {
    let callback = |host: &mut CycleHost<'_>| {
        let mut observer = host
            .presentation
            .filter(|_| full)
            .map(PresentationTracker::completion);
        if let Some(pending) = &mut host.presentations {
            observer = pending.observe_display(observer);
        }
        if host.measuring {
            observer = Some(host.recorder.observe_display(full, observer));
        }
        let outcome = match observer {
            Some(observer) => host.cycle.end_frame_observed(observer),
            None => host.cycle.end_frame(),
        };
        outcome != FramePresentOutcome::Failed
    };
    unsafe { invoke(host, callback) }
}

#[no_mangle]
unsafe extern "C" fn crystal_native_cycle_record_present(host: u64, _full: bool) {
    let callback = |host: &mut CycleHost<'_>| {
        let presented_ms = host.clock.now_ms();
        host.recorder.presented(presented_ms);
        let _frame_id = host
            .presentations
            .as_deref_mut()
            .map(PendingPresentations::next_successful_frame_id);
        host.gpu.record(
            host.cycle.drain_gpu_timing(),
            host.recorder.snapshot().presented_frames,
        );

        #[cfg(debug_assertions)]
        if let Some(trace) = &mut host.trace {
            let duration_us =
                ((presented_ms - host.started_ms).max(0.0) * 1_000.0).min(u32::MAX as f64) as u32;
            let frame_id =
                _frame_id.expect("runtime trace requires the shared presentation sequence");
            if host.diagnostics_generation != 0
                && trace.runtime.control().recording_generation() == host.diagnostics_generation
            {
                let diagnostics = crate::diagnostics::take_snapshot();
                trace.record_frame_diagnostics(
                    frame_id,
                    duration_us,
                    &crate::metrics::frame_metrics(),
                    &diagnostics,
                    &host.recorder.snapshot(),
                );
            }
            let frame_type = if _full {
                FrameType::Full
            } else {
                FrameType::Partial
            };
            trace.presented(frame_id, duration_us, frame_type);
            crate::diagnostics::sync_recording_generation(
                trace.runtime.control().recording_generation(),
            );
        }
    };
    unsafe { invoke(host, callback) }
}

#[no_mangle]
unsafe extern "C" fn crystal_native_cycle_miss(host: u64) {
    let callback = |host: &mut CycleHost<'_>| {
        host.recorder.drawable_missed();
    };
    unsafe { invoke(host, callback) }
}

struct IdleHost<'a> {
    receive: &'a mut dyn FnMut(u8) -> u8,
    step: &'a mut dyn FnMut() -> bool,
}

pub(super) fn receive_between_idle_steps<T>(
    rx: &Receiver<T>,
    deadline: &mut Option<Instant>,
    mut step: impl FnMut() -> bool,
) -> Option<T> {
    let has_deadline = deadline.is_some();
    let mut result = None;
    let mut receive = |mode: u8| {
        let received = match mode {
            0 => rx.try_recv().map_err(|error| match error {
                mpsc::TryRecvError::Empty => RecvTimeoutError::Timeout,
                mpsc::TryRecvError::Disconnected => RecvTimeoutError::Disconnected,
            }),
            1 => rx.recv_timeout(
                deadline
                    .expect("idle deadline selected by Blood")
                    .saturating_duration_since(Instant::now()),
            ),
            2 => rx.recv().map_err(|_| RecvTimeoutError::Disconnected),
            3 => {
                *deadline = None;
                return 0;
            }
            mode => unreachable!("invalid Blood idle receive mode {mode}"),
        };
        match received {
            Ok(message) => {
                result = Some(message);
                1
            }
            Err(RecvTimeoutError::Timeout) => 2,
            Err(RecvTimeoutError::Disconnected) => 0,
        }
    };
    let host = IdleHost {
        receive: &mut receive,
        step: &mut step,
    };
    // SAFETY: the two closures and their borrows stay live through the synchronous export.
    let (_, ()) = run(host, |handle| {
        crate::blood::checked(|| unsafe {
            crystal_native_receive_between_idle_steps(handle, has_deadline)
        })
    });
    result
}

#[no_mangle]
unsafe extern "C" fn crystal_native_idle_receive(host: u64, mode: u8) -> u8 {
    let callback = |host: &mut IdleHost<'_>| (host.receive)(mode);
    unsafe { invoke(host, callback) }
}

#[no_mangle]
unsafe extern "C" fn crystal_native_idle_step(host: u64) -> bool {
    let callback = |host: &mut IdleHost<'_>| (host.step)();
    unsafe { invoke(host, callback) }
}

#[no_mangle]
unsafe extern "C" fn crystal_native_idle_clear_deadline(host: u64) {
    let callback = |host: &mut IdleHost<'_>| {
        (host.receive)(3);
    };
    unsafe { invoke(host, callback) }
}

struct OverviewHost<'a> {
    rx: &'a Receiver<Msg>,
    control: &'a Arc<RenderHostControl>,
    target: &'a mut dyn FrameTarget,
    state: &'a mut RenderState,
    result: Option<Msg>,
}

pub(super) fn drain_idle_overview(
    rx: &Receiver<Msg>,
    control: &Arc<RenderHostControl>,
    target: &mut dyn FrameTarget,
    state: &mut RenderState,
) -> Option<Option<Msg>> {
    let host = OverviewHost {
        rx,
        control,
        target,
        state,
        result: None,
    };
    // SAFETY: Rust retains the receiver, render state, and any received message.
    let (host, result) = run(host, |handle| {
        crate::blood::checked(|| unsafe { crystal_native_drain_idle_overview(handle) })
    });
    match result {
        0 => None,
        1 => Some(host.result),
        2 => Some(None),
        status => unreachable!("invalid Blood overview receive status {status}"),
    }
}

#[no_mangle]
unsafe extern "C" fn crystal_native_overview_has_pose(host: u64) -> bool {
    let callback = |host: &mut OverviewHost<'_>| host.state.idle_zoom_overview_pose().is_some();
    unsafe { invoke(host, callback) }
}

#[no_mangle]
unsafe extern "C" fn crystal_native_overview_poll(host: u64) -> u8 {
    let callback = |host: &mut OverviewHost<'_>| match host.rx.try_recv() {
        Ok(message) => {
            host.result = Some(message);
            1
        }
        Err(mpsc::TryRecvError::Empty) => 2,
        Err(mpsc::TryRecvError::Disconnected) => 0,
    };
    unsafe { invoke(host, callback) }
}

#[no_mangle]
unsafe extern "C" fn crystal_native_overview_prepare(host: u64) -> bool {
    let callback = |host: &mut OverviewHost<'_>| {
        let Some(_work) = RenderWorkGuard::try_start(host.control) else {
            return false;
        };
        host.target.prepare_idle_zoom_overview(host.state)
    };
    unsafe { invoke(host, callback) }
}

struct SettleHost<'a> {
    target: &'a mut dyn FrameTarget,
    ctx: &'a mut DirectContext,
    state: &'a mut RenderState,
    clock: &'a InstantClock,
    recorder: &'a mut PresentRecorder,
    gpu: &'a mut GpuRecorder,
    presentations: Option<&'a mut PendingPresentations>,
    presentation: Option<&'a PresentationTracker>,
    pacing: Option<&'a Arc<AnimationPacing>>,
    control: &'a RenderHostControl,
    #[cfg(debug_assertions)]
    trace: Option<&'a mut RenderTraceState>,
}

#[allow(clippy::too_many_arguments)]
pub(super) fn drain_until_full(
    target: &mut dyn FrameTarget,
    ctx: &mut DirectContext,
    state: &mut RenderState,
    frame_budget_ms: f64,
    max_frames: u32,
    max_wall_time_ms: f64,
    clock: &InstantClock,
    recorder: &mut PresentRecorder,
    gpu: &mut GpuRecorder,
    presentations: Option<&mut PendingPresentations>,
    presentation: Option<&PresentationTracker>,
    pacing: Option<&Arc<AnimationPacing>>,
    control: &RenderHostControl,
    #[cfg(debug_assertions)] trace: Option<&mut RenderTraceState>,
) -> Result<RenderSettleEvidence, RenderSettleError> {
    let host = SettleHost {
        target,
        ctx,
        state,
        clock,
        recorder,
        gpu,
        presentations,
        presentation,
        pacing,
        control,
        #[cfg(debug_assertions)]
        trace,
    };
    let mut evidence = SettleEvidence::default();
    // SAFETY: the opaque host and independent output are exclusively lent for
    // this call, including any clock, render and wait callbacks.
    let (_host, accepted) = run(host, |handle| {
        crate::blood::checked(|| unsafe {
            crystal_native_drain_until_full(
                handle,
                frame_budget_ms,
                max_frames,
                max_wall_time_ms,
                &mut evidence,
            )
        })
    });
    if !accepted {
        return Err(RenderSettleError::Cancelled);
    }
    Ok(RenderSettleEvidence {
        status: if evidence.full {
            RenderSettleStatus::Full
        } else {
            RenderSettleStatus::Exhausted
        },
        frames: evidence.frames,
        elapsed_ms: evidence.elapsed_ms,
    })
}

#[no_mangle]
unsafe extern "C" fn crystal_native_settle_now(host: u64) -> f64 {
    let callback = |host: &mut SettleHost<'_>| host.clock.now_ms();
    unsafe { invoke(host, callback) }
}

#[no_mangle]
unsafe extern "C" fn crystal_native_settle_running(host: u64) -> bool {
    let callback = |host: &mut SettleHost<'_>| !control_state(host.control).cancel_requested;
    unsafe { invoke(host, callback) }
}

#[no_mangle]
unsafe extern "C" fn crystal_native_settle_present(host: u64, budget_ms: f64) -> u8 {
    let callback = |host: &mut SettleHost<'_>| match present_one_frame(
        host.target,
        host.ctx,
        host.state,
        budget_ms,
        host.clock,
        host.recorder,
        host.gpu,
        host.presentations.as_deref_mut(),
        host.presentation,
        host.pacing,
        #[cfg(debug_assertions)]
        host.trace.as_deref_mut(),
    ) {
        PresentAttempt::Presented(FrameType::Full) => 2,
        PresentAttempt::Presented(FrameType::Partial) => 1,
        _ => 0,
    };
    unsafe { invoke(host, callback) }
}

#[no_mangle]
unsafe extern "C" fn crystal_native_settle_deadline(host: u64, out: *mut f64) -> bool {
    let callback = |host: &mut SettleHost<'_>| {
        let Some(deadline) = host.state.settle_due_ms() else {
            return false;
        };
        // SAFETY: the Blood service passes a separate scalar output slot.
        unsafe { out.write(deadline) };
        true
    };
    unsafe { invoke(host, callback) }
}

#[no_mangle]
unsafe extern "C" fn crystal_native_settle_wait_quiet(host: u64, duration_ms: f64) {
    let callback = |_host: &mut SettleHost<'_>| {
        std::thread::sleep(Duration::from_secs_f64(duration_ms / 1000.0));
    };
    unsafe { invoke(host, callback) }
}

#[no_mangle]
unsafe extern "C" fn crystal_native_settle_waiting_effect(host: u64) -> bool {
    let callback = |host: &mut SettleHost<'_>| host.state.waiting_for_effect_retirement();
    unsafe { invoke(host, callback) }
}

#[no_mangle]
unsafe extern "C" fn crystal_native_settle_wait_effect(host: u64, duration_ms: f64) {
    let callback = |host: &mut SettleHost<'_>| {
        host.control
            .wait_for_effect_retirement(Duration::from_secs_f64(duration_ms / 1000.0), || {
                host.state.waiting_for_effect_retirement()
            });
    };
    unsafe { invoke(host, callback) }
}

#[no_mangle]
unsafe extern "C" fn crystal_native_settle_wait_image(host: u64, duration_ms: f64) -> bool {
    let callback = |host: &mut SettleHost<'_>| {
        let slice = Duration::from_secs_f64(duration_ms / 1000.0);
        slice.is_zero() || host.state.wait_for_image_preparation(slice)
    };
    unsafe { invoke(host, callback) }
}
