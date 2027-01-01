use super::*;
use crate::native_api::blood_callbacks::{invoke, run as with_host};

unsafe extern "C" {
    fn crystal_native_run_presenter(host: u64);
    fn crystal_native_submit_camera_picture(host: u64, preview_admitted: bool) -> u8;
}

struct PresenterHost<'a> {
    shared: &'a Arc<Shared>,
    presentation: &'a Presentation,
    device: Retained<ProtocolObject<dyn MTLDevice>>,
    waiting: Waiting,
    pipeline: Option<&'a ProtocolObject<dyn MTLRenderPipelineState>>,
    candidate: Option<OutputCandidate>,
    wait: Option<Duration>,
}

pub(super) fn run(shared: Arc<Shared>, presentation: &Presentation) {
    let host = PresenterHost {
        shared: &shared,
        presentation,
        device: presentation.queue.device(),
        waiting: Waiting::default(),
        pipeline: None,
        candidate: None,
        wait: None,
    };
    // SAFETY: the render-thread handles and transient Metal selections remain
    // owned here. Blood drives only synchronous calls back into this presenter.
    let (_host, ()) = with_host(host, |handle| {
        crate::blood::checked(|| unsafe { crystal_native_run_presenter(handle) })
    });
}

#[no_mangle]
unsafe extern "C" fn crystal_native_presenter_running(host: u64) -> bool {
    let callback = |host: &mut PresenterHost<'_>| !host.shared.stopped.load(Ordering::Acquire);
    unsafe { invoke(host, callback) }
}

#[no_mangle]
unsafe extern "C" fn crystal_native_presenter_offer(host: u64) -> bool {
    let callback = |host: &mut PresenterHost<'_>| {
        let shared = host.shared;
        let retired = {
            let mut frames = shared.frames.lock().unwrap_or_else(|e| e.into_inner());
            frames
                .ready
                .take_if(|frame| shared.camera.ready_output_scope() != Some(frame.snapshot.scope))
        };
        drop(retired);
        autoreleasepool(|_| shared.prepare_snapshots(&host.device));
        host.pipeline = shared.pipeline.get().and_then(Option::as_deref);
        host.candidate = shared.candidate(host.pipeline.is_some());
        host.candidate.is_some()
    };
    unsafe { invoke(host, callback) }
}

#[no_mangle]
unsafe extern "C" fn crystal_native_presenter_restart(host: u64) {
    let callback = |host: &mut PresenterHost<'_>| {
        host.waiting.restart();
    };
    unsafe { invoke(host, callback) }
}

#[no_mangle]
unsafe extern "C" fn crystal_native_presenter_park(host: u64) {
    let callback = |_host: &mut PresenterHost<'_>| {
        thread::park();
    };
    unsafe { invoke(host, callback) }
}

#[no_mangle]
unsafe extern "C" fn crystal_native_presenter_park_mask(host: u64, stage: u8) -> bool {
    let callback = |_host: &mut PresenterHost<'_>| {
        let after = match stage {
            1 => MASK_KEPT,
            2 => MASK_AT_REST,
            stage => unreachable!("invalid Blood mask wait stage {stage}"),
        };
        let idle = Instant::now();
        thread::park_timeout(after);
        idle.elapsed() >= after
    };
    unsafe { invoke(host, callback) }
}

#[no_mangle]
unsafe extern "C" fn crystal_native_presenter_trim_mask(host: u64, stage: u8) {
    let callback = |host: &mut PresenterHost<'_>| {
        let put = match stage {
            1 => OverlayPainter::tidy as fn(&mut _),
            2 => OverlayPainter::release_mask as fn(&mut _),
            stage => unreachable!("invalid Blood mask trim stage {stage}"),
        };
        autoreleasepool(|_| host.shared.with_painter(put));
    };
    unsafe { invoke(host, callback) }
}

#[no_mangle]
unsafe extern "C" fn crystal_native_presenter_wait_kind(host: u64) -> u8 {
    let callback = |host: &mut PresenterHost<'_>| {
        let candidate = host.candidate.as_ref().expect("offered camera candidate");
        host.wait = host.waiting.left(host.shared, candidate);
        match host.wait {
            None => 0,
            Some(wait) if wait.is_zero() => 1,
            Some(_) => 2,
        }
    };
    unsafe { invoke(host, callback) }
}

#[no_mangle]
unsafe extern "C" fn crystal_native_presenter_refresh_clock(host: u64) {
    let callback = |host: &mut PresenterHost<'_>| {
        host.shared.read_display();
        drop(host.candidate.take());
    };
    unsafe { invoke(host, callback) }
}

#[no_mangle]
unsafe extern "C" fn crystal_native_presenter_wait_candidate(host: u64) {
    let callback = |host: &mut PresenterHost<'_>| {
        drop(host.candidate.take());
        thread::park_timeout(host.wait.take().expect("paced candidate wait"));
    };
    unsafe { invoke(host, callback) }
}

#[no_mangle]
unsafe extern "C" fn crystal_native_presenter_submit(host: u64) -> u8 {
    let callback = |host: &mut PresenterHost<'_>| {
        let candidate = host.candidate.take().expect("admitted camera candidate");
        let shared = host.shared;
        let camera_observer = match candidate.output.kind {
            OutputKind::Exact => None,
            OutputKind::Projection { .. } => {
                let observer: Option<PresentedFrameCallback> = shared
                    .observer
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .clone()
                    .map(|observe| Box::new(move |time| observe(time)) as PresentedFrameCallback);
                match shared.admission.get() {
                    Some(admit) => Some(admit(candidate.moved, observer)),
                    None => observer,
                }
            }
        };
        let preview_admitted = candidate.projection.is_some();
        drop(candidate);
        match autoreleasepool(|_| {
            host.presentation
                .present(shared, preview_admitted, host.pipeline, camera_observer)
        }) {
            PresentResult::Submitted => 0,
            PresentResult::Superseded => 1,
            PresentResult::Unavailable => 2,
        }
    };
    unsafe { invoke(host, callback) }
}

#[no_mangle]
unsafe extern "C" fn crystal_native_presenter_wait_unavailable(host: u64) {
    let callback = |_host: &mut PresenterHost<'_>| {
        thread::park_timeout(FRESH_FRAME_HEAD_START);
    };
    unsafe { invoke(host, callback) }
}

struct PictureHost<'a> {
    presentation: &'a Presentation,
    shared: &'a Arc<Shared>,
    pipeline: Option<&'a ProtocolObject<dyn MTLRenderPipelineState>>,
    camera_observer: Option<PresentedFrameCallback>,
    drawable: Option<Retained<ProtocolObject<dyn CAMetalDrawable>>>,
    candidate: Option<OutputCandidate>,
    output_texture: Option<Retained<ProtocolObject<dyn MTLTexture>>>,
    encoding: Option<blood_output::DrawableEncoding>,
    command: Option<Retained<ProtocolObject<dyn MTLCommandBuffer>>>,
    base_command: Option<Retained<ProtocolObject<dyn MTLCommandBuffer>>>,
    submission: Option<Submission>,
}

pub(super) fn present(
    presentation: &Presentation,
    shared: &Arc<Shared>,
    preview_admitted: bool,
    pipeline: Option<&ProtocolObject<dyn MTLRenderPipelineState>>,
    camera_observer: Option<PresentedFrameCallback>,
) -> PresentResult {
    let host = PictureHost {
        presentation,
        shared,
        pipeline,
        camera_observer,
        drawable: None,
        candidate: None,
        output_texture: None,
        encoding: None,
        command: None,
        base_command: None,
        submission: None,
    };
    // SAFETY: all Metal objects, observer data and scope metadata remain
    // owned by the Rust host throughout the synchronous submission.
    let (_host, result) = with_host(host, |handle| {
        crate::blood::checked(|| unsafe {
            crystal_native_submit_camera_picture(handle, preview_admitted)
        })
    });
    match result {
        0 => PresentResult::Submitted,
        1 => PresentResult::Superseded,
        2 => PresentResult::Unavailable,
        status => unreachable!("invalid Blood camera submission status {status}"),
    }
}

#[no_mangle]
unsafe extern "C" fn crystal_native_picture_drawable(host: u64) -> bool {
    let callback = |host: &mut PictureHost<'_>| {
        // SAFETY: this is the dedicated macOS drawable owner.
        let layer = unsafe { host.presentation.layer.as_raw_unchecked() };
        host.drawable = layer.nextDrawable();
        host.drawable.is_some()
    };
    unsafe { invoke(host, callback) }
}

#[no_mangle]
unsafe extern "C" fn crystal_native_picture_select(host: u64) -> u8 {
    let callback = |host: &mut PictureHost<'_>| {
        host.candidate = host.shared.candidate(host.pipeline.is_some());
        match &host.candidate {
            None => 0,
            Some(candidate) if candidate.projection.is_some() => 2,
            Some(_) => 1,
        }
    };
    unsafe { invoke(host, callback) }
}

#[no_mangle]
unsafe extern "C" fn crystal_native_picture_running(host: u64) -> bool {
    let callback = |host: &mut PictureHost<'_>| !host.shared.stopped.load(Ordering::Acquire);
    unsafe { invoke(host, callback) }
}

#[no_mangle]
unsafe extern "C" fn crystal_native_picture_format(host: u64) -> bool {
    let callback = |host: &mut PictureHost<'_>| {
        let target = host
            .drawable
            .as_ref()
            .expect("acquired camera drawable")
            .texture();
        let candidate = host.candidate.as_ref().expect("selected camera candidate");
        host.encoding = blood_output::drawable_encoding(
            TextureShape::of(&target),
            TextureShape::of(&candidate.source.texture.0),
            candidate.projection,
        );
        host.output_texture = Some(target);
        host.encoding.is_some()
    };
    unsafe { invoke(host, callback) }
}

#[no_mangle]
unsafe extern "C" fn crystal_native_picture_command(host: u64) -> bool {
    let callback = |host: &mut PictureHost<'_>| {
        host.command = host.presentation.queue.commandBuffer();
        host.command.is_some()
    };
    unsafe { invoke(host, callback) }
}

#[no_mangle]
unsafe extern "C" fn crystal_native_picture_encode(host: u64) -> bool {
    let callback = |host: &mut PictureHost<'_>| {
        let command = host
            .command
            .as_deref()
            .expect("allocated camera command buffer");
        let target = host
            .output_texture
            .as_deref()
            .expect("camera output texture");
        let candidate = host.candidate.as_ref().expect("selected camera candidate");
        let frame = &candidate.source;
        match host.encoding.take().expect("selected drawable encoding") {
            blood_output::DrawableEncoding::Copy => encode_copy(command, &frame.texture.0, target),
            blood_output::DrawableEncoding::Reproject(transform) => {
                host.pipeline.is_some_and(|pipeline| {
                    encode_projection(
                        pipeline,
                        command,
                        target,
                        frame,
                        candidate.output.pose,
                        transform,
                    )
                    .is_some()
                })
            }
        }
    };
    unsafe { invoke(host, callback) }
}

#[no_mangle]
unsafe extern "C" fn crystal_native_picture_retain_source(host: u64) {
    let callback = |host: &mut PictureHost<'_>| {
        let retained = Arc::clone(
            &host
                .candidate
                .as_ref()
                .expect("encoded camera candidate")
                .source,
        );
        let completion =
            block2::RcBlock::new(move |_: NonNull<ProtocolObject<dyn MTLCommandBuffer>>| {
                // The snapshot ring cannot reuse its input texture until GPU completion.
                let _retained = &retained;
            });
        let command = host
            .command
            .as_deref()
            .expect("encoded camera command buffer");
        // SAFETY: Metal copies the callback, which keeps the input alive.
        unsafe { command.addCompletedHandler(block2::RcBlock::as_ptr(&completion)) };
    };
    unsafe { invoke(host, callback) }
}

#[no_mangle]
unsafe extern "C" fn crystal_native_picture_has_overlay(host: u64) -> bool {
    let callback = |host: &mut PictureHost<'_>| {
        host.candidate
            .as_ref()
            .expect("encoded camera candidate")
            .source
            .overlay
            .is_some()
    };
    unsafe { invoke(host, callback) }
}

#[no_mangle]
unsafe extern "C" fn crystal_native_picture_commit_base(host: u64) {
    let callback = |host: &mut PictureHost<'_>| {
        let command = host
            .command
            .take()
            .expect("encoded camera base command buffer");
        command.commit();
        host.base_command = Some(command);
    };
    unsafe { invoke(host, callback) }
}

#[no_mangle]
unsafe extern "C" fn crystal_native_picture_overlay(host: u64) -> u8 {
    let callback = |host: &mut PictureHost<'_>| {
        let candidate = host.candidate.as_ref().expect("selected camera candidate");
        let frame = &candidate.source;
        let overlay = frame.overlay.as_ref().expect("camera overlay");
        let target = host
            .output_texture
            .as_deref()
            .expect("camera output texture");
        let projection = candidate.projection.unwrap_or([1.0, 0.0, 0.0]);
        match host
            .shared
            .paint_overlay(frame.snapshot.ordinal, |painter| {
                painter.paint(target, overlay, projection)
            }) {
            Ok(()) => 0,
            Err(PresentResult::Superseded) => 1,
            Err(PresentResult::Unavailable) => 2,
            Err(PresentResult::Submitted) => {
                unreachable!("painting an overlay cannot submit a drawable")
            }
        }
    };
    unsafe { invoke(host, callback) }
}

#[no_mangle]
unsafe extern "C" fn crystal_native_picture_reserve(host: u64) -> bool {
    let callback = |host: &mut PictureHost<'_>| {
        let shared = host.shared;
        let candidate = host.candidate.as_ref().expect("selected camera candidate");
        let frame = &candidate.source;
        // Keep scope validation and recording ownership in one lock acquisition.
        let mut frames = shared.frames.lock().unwrap_or_else(|e| e.into_inner());
        if shared.stopped.load(Ordering::Acquire)
            || candidate.output.snapshot.ordinal <= frames.retired_through
            || shared.camera.ready_output_scope() != Some(candidate.output.snapshot.scope)
            || !frames.output.permits(
                candidate.output,
                ProjectionRequest::latest(&shared.camera),
                frame.projection_mode(host.pipeline.is_some()),
            )
        {
            return false;
        }
        frames.pace.handed_over(display_now_ms());
        host.submission = Some(frames.output.submit(candidate.output));
        true
    };
    unsafe { invoke(host, callback) }
}

#[no_mangle]
unsafe extern "C" fn crystal_native_picture_present(host: u64) {
    let callback = |host: &mut PictureHost<'_>| {
        let candidate = host.candidate.as_ref().expect("selected camera candidate");
        let (exact_observer, preview_observer) = match candidate.output.kind {
            OutputKind::Exact => (candidate.source.observer.clone(), None),
            OutputKind::Projection { .. } => (None, host.camera_observer.take()),
        };
        let mut receipt = OutputReceipt {
            shared: Arc::downgrade(host.shared),
            submission: host.submission.take().expect("reserved camera submission"),
            exact_observer,
            preview_observer,
            shown_at: None,
        };
        present_observed(
            host.command
                .as_deref()
                .expect("camera hand-off command buffer"),
            host.drawable.take().expect("acquired camera drawable"),
            Some(Box::new(move |time| {
                receipt.shown_at = Some(time);
                drop(receipt);
            })),
        );
    };
    unsafe { invoke(host, callback) }
}
