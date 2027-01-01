use super::*;
use crate::native_api::blood_callbacks::{invoke, run};

#[repr(C)]
struct ReceivePolicy {
    frame_due: bool,
    exporting: bool,
    background: bool,
    drawable_wait: bool,
    work_wait: bool,
    active: bool,
    fresh: bool,
    autonomous: bool,
    parked_reads: bool,
    retirement_due: bool,
}

unsafe extern "C" {
    fn crystal_native_receive_render_event(host: u64, policy: *const ReceivePolicy) -> u8;
    fn crystal_native_retirement_step(host: u64, stage: u8) -> u8;
    fn crystal_native_resolve_presented_commit(
        host: u64,
        status: i32,
        visual_changed: bool,
        replacing_camera: bool,
        tracing: bool,
    );
}

struct EventHost<'a> {
    rx: &'a Receiver<Msg>,
    control: &'a Arc<RenderHostControl>,
    target: &'a mut dyn FrameTarget,
    state: &'a mut RenderState,
    scratch_deadline: &'a mut Option<Instant>,
    retirement: &'a mut SceneRetirement,
    presentations: &'a mut PendingPresentations,
    presentation: &'a mut PresentationTracker,
    dirty: bool,
    window_seen: bool,
    demand_checked_ms: f64,
    retry_in: Option<Duration>,
    wake_in: Option<Duration>,
    message: Option<Msg>,
}

#[allow(clippy::too_many_arguments)]
pub(super) fn receive_render_event(
    rx: &Receiver<Msg>,
    control: &Arc<RenderHostControl>,
    target: &mut dyn FrameTarget,
    state: &mut RenderState,
    scratch_deadline: &mut Option<Instant>,
    retirement: &mut SceneRetirement,
    presentations: &mut PendingPresentations,
    presentation: &mut PresentationTracker,
    dirty: bool,
    fresh: bool,
    window_seen: bool,
    resource_active: bool,
    autonomous: bool,
    frame_due: bool,
    exporting: bool,
    parked_reads: bool,
    demand_checked_ms: f64,
    retry_at: Option<Instant>,
    wake_in: Option<Duration>,
) -> Result<Option<Msg>, ()> {
    let background = state.has_background();
    let retry_in = retry_at.map(|at| at.saturating_duration_since(Instant::now()));
    let policy = ReceivePolicy {
        frame_due,
        exporting,
        background,
        drawable_wait: retry_in.is_some_and(|wait| !wait.is_zero()),
        work_wait: wake_in.is_some(),
        active: resource_active,
        fresh,
        autonomous,
        parked_reads,
        retirement_due: retirement.due.is_some(),
    };
    let host = EventHost {
        rx,
        control,
        target,
        state,
        scratch_deadline,
        retirement,
        presentations,
        presentation,
        dirty,
        window_seen,
        demand_checked_ms,
        retry_in,
        wake_in,
        message: None,
    };
    // SAFETY: Rust retains the live receiver and render objects. The Blood
    // policy uses the host only through synchronous queue callbacks.
    let (host, outcome) = run(host, |handle| {
        crate::blood::checked(|| unsafe { crystal_native_receive_render_event(handle, &policy) })
    });
    match outcome {
        0 => Ok(None),
        1 => Ok(Some(host.message.expect("received render event"))),
        2 => Err(()),
        status => unreachable!("invalid Blood render receive status {status}"),
    }
}

#[no_mangle]
unsafe extern "C" fn crystal_native_queue_at_rest(host: u64) -> bool {
    let callback = |host: &mut EventHost<'_>| at_rest(host.dirty, host.state);
    unsafe { invoke(host, callback) }
}

#[no_mangle]
unsafe extern "C" fn crystal_native_queue_animates(host: u64) -> bool {
    let callback = |host: &mut EventHost<'_>| {
        host.window_seen && host.state.needs_animation_frame(host.demand_checked_ms)
    };
    unsafe { invoke(host, callback) }
}

#[no_mangle]
unsafe extern "C" fn crystal_native_queue_receive(host: u64, mode: u8) -> u8 {
    let callback = |host: &mut EventHost<'_>| {
        let message = match mode {
            0 => host.rx.try_recv().map_err(|error| match error {
                mpsc::TryRecvError::Empty => RecvTimeoutError::Timeout,
                mpsc::TryRecvError::Disconnected => RecvTimeoutError::Disconnected,
            }),
            1 => host
                .rx
                .recv_timeout(host.retry_in.expect("selected drawable deadline")),
            2 => host
                .rx
                .recv_timeout(host.wake_in.expect("selected work deadline")),
            3 => receive_at_rest(
                host.rx,
                host.control,
                host.target,
                host.state,
                host.scratch_deadline,
            )
            .ok_or(RecvTimeoutError::Disconnected),
            4 => receive_retiring(host).ok_or(RecvTimeoutError::Disconnected),
            5 => host.rx.recv().map_err(|_| RecvTimeoutError::Disconnected),
            status => unreachable!("invalid Blood channel action {status}"),
        };
        match message {
            Ok(message) => {
                host.message = Some(message);
                1
            }
            Err(RecvTimeoutError::Timeout) => 0,
            Err(RecvTimeoutError::Disconnected) => 2,
        }
    };
    unsafe { invoke(host, callback) }
}

struct RetirementHost<'a> {
    target: &'a mut dyn FrameTarget,
    state: &'a mut RenderState,
    presentations: &'a mut PendingPresentations,
    presentation: &'a mut PresentationTracker,
}

fn receive_retiring(host: &mut EventHost<'_>) -> Option<Msg> {
    let EventHost {
        rx,
        control,
        target,
        state,
        retirement,
        presentations,
        presentation,
        ..
    } = host;
    let SceneRetirement { due, step, .. } = retirement;
    receive_between_idle_steps(rx, due, || {
        let Some(_work) = RenderWorkGuard::try_start(control) else {
            return false;
        };
        let host = RetirementHost {
            target: &mut **target,
            state,
            presentations,
            presentation,
        };
        // SAFETY: only this guarded step mutates the scene and presentation objects.
        let (_host, next) = run(host, |handle| {
            crate::blood::checked(|| unsafe { crystal_native_retirement_step(handle, *step as u8) })
        });
        *step = match next {
            0 => return false,
            1 => RetirementStep::DiscardDerived,
            2 => RetirementStep::Trim,
            status => unreachable!("invalid Blood retirement stage {status}"),
        };
        true
    })
}

#[no_mangle]
unsafe extern "C" fn crystal_native_retire_detach(host: u64) -> bool {
    let callback = |host: &mut RetirementHost<'_>| host.state.retire_closed_scene();
    unsafe { invoke(host, callback) }
}

#[no_mangle]
unsafe extern "C" fn crystal_native_retire_invalidate_output(host: u64) {
    let callback = |host: &mut RetirementHost<'_>| {
        host.target.discard_derived_resources();
        host.presentations.supersede();
        host.presentation.advance();
    };
    unsafe { invoke(host, callback) }
}

#[no_mangle]
unsafe extern "C" fn crystal_native_retire_discard_derived(host: u64) {
    let callback = |host: &mut RetirementHost<'_>| {
        host.state.clear_derived_resources();
    };
    unsafe { invoke(host, callback) }
}

#[no_mangle]
unsafe extern "C" fn crystal_native_retire_trim(host: u64) -> bool {
    let callback = |host: &mut RetirementHost<'_>| host.state.trim_cache_step(0);
    unsafe { invoke(host, callback) }
}

struct CommitHost<'a> {
    state: &'a RenderState,
    presentations: &'a mut PendingPresentations,
    context: Option<&'a CompactFrameContextV2>,
    camera_replacement: Option<(Arc<super::super::CameraPresentation>, u32)>,
    ack: Option<Reply<super::super::messages::FrameCommitAck>>,
    reply: Option<Reply<FrameCommitReply>>,
    #[cfg(debug_assertions)]
    trace: Option<&'a mut RenderTraceState>,
}

#[allow(clippy::too_many_arguments)]
pub(super) fn resolve_presented_commit(
    state: &RenderState,
    presentations: &mut PendingPresentations,
    context: Option<&CompactFrameContextV2>,
    camera_replacement: Option<(Arc<super::super::CameraPresentation>, u32)>,
    ack: Reply<super::super::messages::FrameCommitAck>,
    reply: Reply<FrameCommitReply>,
    applied: frame_commit::AppliedFrame,
    #[cfg(debug_assertions)] trace: Option<&mut RenderTraceState>,
) {
    #[cfg(debug_assertions)]
    let tracing = trace.is_some();
    #[cfg(not(debug_assertions))]
    let tracing = false;
    let replacing_camera = camera_replacement.is_some();
    let host = CommitHost {
        state,
        presentations,
        context,
        camera_replacement,
        ack: Some(ack),
        reply: Some(reply),
        #[cfg(debug_assertions)]
        trace,
    };
    // SAFETY: the reply channels and the camera receipt are consumed by
    // synchronous Rust callbacks, so the opaque borrow never escapes.
    let (_host, ()) = run(host, |handle| {
        crate::blood::checked(|| unsafe {
            crystal_native_resolve_presented_commit(
                handle,
                applied.status,
                applied.visual_changed,
                replacing_camera,
                tracing,
            )
        })
    });
}

#[no_mangle]
unsafe extern "C" fn crystal_native_commit_finish_camera(host: u64, accepted: bool) {
    let callback = |host: &mut CommitHost<'_>| {
        let (camera, generation) = host
            .camera_replacement
            .take()
            .expect("camera replacement receipt");
        camera.finish_scene_replacement(accepted, generation);
    };
    unsafe { invoke(host, callback) }
}

#[no_mangle]
unsafe extern "C" fn crystal_native_commit_trace(host: u64) {
    let callback = |host: &mut CommitHost<'_>| {
        #[cfg(debug_assertions)]
        {
            let trace = host
                .trace
                .as_deref_mut()
                .expect("enabled native commit trace");
            trace.observe_commit(host.context.cloned());
        }
        #[cfg(not(debug_assertions))]
        {
            let _ = host;
            unreachable!("native commit tracing is compiled out");
        }
    };
    unsafe { invoke(host, callback) }
}

#[no_mangle]
unsafe extern "C" fn crystal_native_commit_supersede(host: u64) {
    let callback = |host: &mut CommitHost<'_>| {
        host.presentations.supersede();
    };
    unsafe { invoke(host, callback) }
}

#[no_mangle]
unsafe extern "C" fn crystal_native_commit_status_only(host: u64, status: i32) {
    let callback = |host: &mut CommitHost<'_>| {
        let _ = host
            .reply
            .take()
            .expect("presentation reply")
            .send(FrameCommitReply::terminal(
                status,
                FrameCommitOutcome::StatusOnly,
            ));
    };
    unsafe { invoke(host, callback) }
}

#[no_mangle]
unsafe extern "C" fn crystal_native_commit_accept(host: u64, status: i32, visual_changed: bool) {
    let callback = |host: &mut CommitHost<'_>| {
        host.presentations.accept(
            host.reply.take().expect("presentation reply"),
            status,
            host.context,
            visual_changed,
        );
    };
    unsafe { invoke(host, callback) }
}

#[no_mangle]
unsafe extern "C" fn crystal_native_commit_acknowledge(host: u64, status: i32) {
    let callback = |host: &mut CommitHost<'_>| {
        let _ = host.ack.take().expect("frame commit acknowledgement").send(
            super::super::messages::FrameCommitAck {
                status,
                program_pointer_live: host.state.program_pointer_maybe_live(),
            },
        );
    };
    unsafe { invoke(host, callback) }
}
