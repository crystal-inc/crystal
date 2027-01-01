use super::*;
use crate::native_api::blood_callbacks::{invoke, run};
use crate::{
    native_api::{FramePresentOutcome, PresentedFrameCallback},
    render::RenderState,
};

unsafe extern "C" {
    fn crystal_native_layer_acquire(host: u64) -> bool;
    fn crystal_native_layer_finish(host: u64) -> bool;
    fn crystal_native_direct_submit(host: u64) -> bool;
    fn crystal_native_layer_private_raster(host: u64) -> bool;
}

struct Acquisition<'a> {
    target: &'a mut LayerTarget,
    ctx: &'a mut gpu::DirectContext,
    state: &'a mut RenderState,
}

pub(super) fn acquire_presentation(
    target: &mut LayerTarget,
    ctx: &mut gpu::DirectContext,
    state: &mut RenderState,
) -> bool {
    let host = Acquisition { target, ctx, state };
    // SAFETY: all renderer and platform objects remain owned by Rust and
    // are borrowed only during synchronous callbacks for this acquisition.
    run(host, |handle| {
        crate::blood::checked(|| unsafe { crystal_native_layer_acquire(handle) })
    })
    .1
}

#[no_mangle]
unsafe extern "C" fn crystal_native_layer_flush(host: u64) {
    let callback = |host: &mut Acquisition<'_>| {
        let _ = host.ctx.flush_and_submit();
    };
    unsafe { invoke(host, callback) }
}

#[no_mangle]
unsafe extern "C" fn crystal_native_layer_uses_desktop(host: u64) -> bool {
    let callback = |host: &mut Acquisition<'_>| host.target.camera.is_some();
    unsafe { invoke(host, callback) }
}

#[no_mangle]
unsafe extern "C" fn crystal_native_layer_prepare_desktop(host: u64) -> bool {
    let callback = |host: &mut Acquisition<'_>| {
        host.target.pending_scene =
            autoreleasepool(|_| host.target.prepare_desktop_scene(host.state));
        host.target.pending_scene.is_some()
    };
    unsafe { invoke(host, callback) }
}

#[no_mangle]
unsafe extern "C" fn crystal_native_layer_acquire_direct(host: u64) -> bool {
    let callback = |host: &mut Acquisition<'_>| {
        host.target.pending = autoreleasepool(|_| host.target.acquire(host.state));
        host.target.pending.is_some()
    };
    unsafe { invoke(host, callback) }
}

#[no_mangle]
unsafe extern "C" fn crystal_native_layer_abort_acquisition(host: u64) {
    let callback = |host: &mut Acquisition<'_>| {
        host.target.timer.abort_frame();
    };
    unsafe { invoke(host, callback) }
}

struct Submission<'a> {
    target: &'a mut LayerTarget,
    observer: Option<PresentedFrameCallback>,
}

pub(super) fn finish_frame(
    target: &mut LayerTarget,
    observer: Option<PresentedFrameCallback>,
) -> FramePresentOutcome {
    let host = Submission { target, observer };
    // SAFETY: submission synchronously borrows the target and may transfer the
    // Rust-owned observer to Metal. The opaque handle itself never escapes.
    let (_host, presented) = run(host, |handle| {
        crate::blood::checked(|| unsafe { crystal_native_layer_finish(handle) })
    });
    if presented {
        FramePresentOutcome::Presented
    } else {
        FramePresentOutcome::Failed
    }
}

#[no_mangle]
unsafe extern "C" fn crystal_native_layer_submit_desktop(host: u64) -> bool {
    let callback = |host: &mut Submission<'_>| {
        if let (Some(camera), Some(scene)) = (&host.target.camera, host.target.pending_scene.take())
        {
            camera.submit_scene(scene, host.observer.take());
            true
        } else {
            false
        }
    };
    unsafe { invoke(host, callback) }
}

#[no_mangle]
unsafe extern "C" fn crystal_native_layer_submit_direct(host: u64) -> bool {
    let callback = |host: &mut Submission<'_>| {
        let observer = host.observer.take();
        let Some(copy) = host.target.pending.take() else {
            return false;
        };
        // Hold retained textures and drain autoreleased command-buffer objects
        // after encoding and submitting the exact copy, as one native scope.
        autoreleasepool(|_| {
            let direct = DirectSubmission {
                queue: &host.target.queue,
                copy: Some(copy),
                command: None,
                observer,
            };
            // SAFETY: all retain/release actions are synchronous Rust callbacks.
            run(direct, |handle| {
                crate::blood::checked(|| unsafe { crystal_native_direct_submit(handle) })
            })
            .1
        })
    };
    unsafe { invoke(host, callback) }
}

#[no_mangle]
unsafe extern "C" fn crystal_native_layer_close_bracket(host: u64) {
    let callback = |host: &mut Submission<'_>| {
        let target = &mut host.target;
        target.timer.close_frame(&target.queue);
    };
    unsafe { invoke(host, callback) }
}

#[no_mangle]
unsafe extern "C" fn crystal_native_layer_abort_bracket(host: u64) {
    let callback = |host: &mut Submission<'_>| {
        host.target.timer.abort_frame();
    };
    unsafe { invoke(host, callback) }
}

struct DirectSubmission<'a> {
    queue: &'a ProtocolObject<dyn MTLCommandQueue>,
    copy: Option<PendingCopy>,
    command: Option<Retained<ProtocolObject<dyn MTLCommandBuffer>>>,
    observer: Option<PresentedFrameCallback>,
}

#[no_mangle]
unsafe extern "C" fn crystal_native_direct_command(host: u64) -> bool {
    let callback = |host: &mut DirectSubmission<'_>| {
        host.command = host.queue.commandBuffer();
        host.command.is_some()
    };
    unsafe { invoke(host, callback) }
}

#[no_mangle]
unsafe extern "C" fn crystal_native_direct_encode(host: u64) -> bool {
    let callback = |host: &mut DirectSubmission<'_>| {
        let copy = host.copy.as_ref().expect("direct drawable copy");
        encode_copy(
            host.command
                .as_deref()
                .expect("allocated direct command buffer"),
            &copy.source,
            &copy.drawable.texture(),
        )
    };
    unsafe { invoke(host, callback) }
}

#[no_mangle]
unsafe extern "C" fn crystal_native_direct_present(host: u64) {
    let callback = |host: &mut DirectSubmission<'_>| {
        let copy = host.copy.take().expect("encoded direct drawable copy");
        present_observed(
            host.command
                .as_deref()
                .expect("allocated direct command buffer"),
            copy.drawable,
            host.observer.take(),
        );
    };
    unsafe { invoke(host, callback) }
}

struct PrivateSubmission<'a> {
    target: &'a mut LayerTarget,
    ctx: &'a mut gpu::DirectContext,
    release: Option<Box<dyn FnOnce() + Send>>,
    command: Option<Retained<ProtocolObject<dyn MTLCommandBuffer>>>,
}

pub(super) fn finish_private_raster(
    target: &mut LayerTarget,
    ctx: &mut gpu::DirectContext,
    release: Box<dyn FnOnce() + Send>,
) -> bool {
    let host = PrivateSubmission {
        target,
        ctx,
        release: Some(release),
        command: None,
    };
    // SAFETY: the live target and command ownership remain on the Rust side.
    run(host, |handle| {
        crate::blood::checked(|| unsafe { crystal_native_layer_private_raster(handle) })
    })
    .1
}

#[no_mangle]
unsafe extern "C" fn crystal_native_private_has_camera(host: u64) -> bool {
    let callback = |host: &mut PrivateSubmission<'_>| host.target.camera.is_some();
    unsafe { invoke(host, callback) }
}

#[no_mangle]
unsafe extern "C" fn crystal_native_private_flush(host: u64) -> bool {
    let callback = |host: &mut PrivateSubmission<'_>| host.ctx.flush_and_submit().is_ok();
    unsafe { invoke(host, callback) }
}

#[no_mangle]
unsafe extern "C" fn crystal_native_private_mark_completion(host: u64) -> bool {
    let callback = |host: &mut PrivateSubmission<'_>| {
        let Some(command) = host.target.queue.commandBuffer() else {
            return false;
        };
        let release = std::sync::Mutex::new(host.release.take());
        let done = block2::RcBlock::new(
            move |_: std::ptr::NonNull<ProtocolObject<dyn MTLCommandBuffer>>| {
                run_metal_completion(|| {
                    if let Some(release) = release.lock().unwrap_or_else(|e| e.into_inner()).take()
                    {
                        release();
                    }
                });
            },
        );
        // SAFETY: Metal copies the block, which owns the one-use wake.
        unsafe { command.addCompletedHandler(block2::RcBlock::as_ptr(&done)) };
        host.command = Some(command);
        true
    };
    unsafe { invoke(host, callback) }
}

#[no_mangle]
unsafe extern "C" fn crystal_native_private_commit(host: u64) {
    let callback = |host: &mut PrivateSubmission<'_>| {
        host.command
            .as_deref()
            .expect("private completion marker")
            .commit();
    };
    unsafe { invoke(host, callback) }
}

#[no_mangle]
unsafe extern "C" fn crystal_native_private_complete(host: u64) {
    let callback = |host: &mut PrivateSubmission<'_>| {
        let target = &mut host.target;
        target.timer.abort_frame();
        target
            .camera
            .as_mut()
            .expect("private raster camera")
            .finish_private_raster();
    };
    unsafe { invoke(host, callback) }
}
