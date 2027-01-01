//! Where a rendered frame lands. The render loop calls `begin_frame` before
//! `RenderState::render`, then `acquire_presentation` and `end_frame` after:
//! the per-frame platform seam. Each target renders into the persistent
//! screen surface held by `RenderState`. Offscreen targets flush that surface.
//! Metal and Vulkan window targets also present its contents to a drawable.
//!
//! The trait is deliberately NOT `Send`: the target is constructed ON the render
//! thread inside the builder closure (a CAMetalLayer-holding target is !Send).
//! Only the BUILDER closure crosses the thread boundary (it is `Send + 'static`).

use skia_safe::{
    gpu::{self, Budgeted, DirectContext, SurfaceOrigin},
    AlphaType, ColorType, ImageInfo, Surface,
};

use crate::render::RenderState;

use super::gpu_metrics::GpuTimingDrain;

/// Whether the backend accepted this frame at its present boundary.
///
/// `Presented` means the target accepted the frame for submission, including
/// targets with a separate display worker. Proof of display comes from the
/// observer. `Failed` means the frame was not accepted for submission.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum FramePresentOutcome {
    Presented,
    Failed,
}

pub type CameraDisplayObserver = std::sync::Arc<dyn Fn(f64) + Send + Sync>;

/// Tells the loop that a finished scene goes to the display moved to a newer
/// camera, and wraps the observer of that picture. The instant is when the
/// scene was submitted, unless its own pixels are still on their way.
pub type CameraAdmission = std::sync::Arc<
    dyn Fn(
            Option<std::time::Instant>,
            Option<super::PresentedFrameCallback>,
        ) -> super::PresentedFrameCallback
        + Send
        + Sync,
>;

/// Per-frame surface lifecycle on the render thread.
pub trait FrameTarget {
    /// An unrecoverable device or presentation failure must release pending
    /// request senders instead of scheduling more frames on a dead device.
    fn terminal_error(&self) -> Option<&str> {
        None
    }

    /// Advance one idle slice after visible work drains. Return true only if
    /// another slice can run after checking the inbox again.
    #[cfg(desktop_zoom_preview)]
    fn prepare_idle_zoom_overview(&mut self, _state: &mut RenderState) -> bool {
        false
    }

    /// Camera input that can reach the presenter even when scene work is busy.
    fn camera_presentation(&self) -> Option<std::sync::Arc<super::CameraPresentation>> {
        None
    }

    fn set_camera_presentation_observer(&mut self, _observer: CameraDisplayObserver) {}

    /// Preview frames and exact scene frames use the same presentation pool.
    fn set_camera_admission(&mut self, _admission: CameraAdmission) {}

    /// This target accepts an observer tied to an actual displayed drawable.
    /// The native scheduler can wait for it before requesting another animation pose.
    fn observes_display(&self) -> bool {
        false
    }

    /// Install host-owned capabilities once, using the same device/queue as this
    /// target's Skia context. Per-frame painting stays platform-independent.
    fn initialize_renderer(&mut self, _state: &mut RenderState) {}

    /// GPU bytes the presenter holds for the overlay in its own context.
    fn overlay_bytes(&self) -> usize {
        0
    }

    /// Release cached presentation resources when the render loop trims a hidden canvas.
    fn discard_derived_resources(&mut self) {}

    /// Start the idle GPU pipeline warm-up (`render::pipeline_warmup`) on a
    /// context of the target's device, reading `gate` between its frames.
    /// `false` when this target has none to run (offscreen targets, or the
    /// process already ran it); the loop then never feeds the gate.
    fn start_pipeline_warmup(
        &mut self,
        _gate: std::sync::Arc<crate::render::pipeline_warmup::WarmupGate>,
    ) -> bool {
        false
    }

    /// Prepare the frame. Return `false` to skip it; the loop then answers
    /// read-backs off the current content rather than spin. Any wait for a
    /// drawable belongs after scene rendering.
    fn begin_frame(&mut self, ctx: &mut DirectContext, state: &mut RenderState) -> bool;

    /// Submit queued scene work before measuring the wait for the next drawable.
    /// Backends that submit at a later boundary leave this as a no-op.
    fn submit_scene(&mut self, _ctx: &mut DirectContext) -> bool {
        true
    }

    /// Flush a bounded private pass without a drawable, returning the render
    /// credit on GPU completion. Unsupported targets keep their normal path.
    fn finish_private_raster(
        &mut self,
        _ctx: &mut DirectContext,
        _release: Box<dyn FnOnce() + Send>,
    ) -> bool {
        false
    }

    /// After `RenderState::render`: acquire capacity
    /// for the frame. On screen, that can be a drawable or a separate scene
    /// texture. If acquisition fails, the loop keeps presentation work armed.
    fn acquire_presentation(&mut self, _ctx: &mut DirectContext, _state: &mut RenderState) -> bool {
        true
    }

    /// Finish the frame's GPU submission.
    fn end_frame(&mut self, ctx: &mut DirectContext) -> FramePresentOutcome;

    /// Finish a frame and call `presented` ONLY after it is actually shown
    /// on screen. Offscreen/default targets deliberately cannot issue this proof:
    /// they present nothing, so the callback is dropped uncalled.
    fn end_frame_observed(
        &mut self,
        ctx: &mut DirectContext,
        _presented: super::PresentedFrameCallback,
    ) -> FramePresentOutcome {
        self.end_frame(ctx)
    }

    // ─────────────────────── GPU-side timing (optional) ────────────────────────
    //
    // The GPU clock is a PLATFORM clock: only a target that owns a command queue
    // can bracket the frame's submitted work and read back when the GPU actually
    // ran it. The seam is three defaulted methods rather than a second trait, so
    // a target that cannot measure the GPU stays exactly as short as it was and
    // the loop asks the same three questions of every target.
    //
    // The bracket itself is NOT on the trait: it opens inside `begin_frame` and
    // closes inside `end_frame`, the same pair of moments
    // the target already owns.

    /// Whether this target can measure GPU time at all.
    ///
    /// `false` is reported to the reader as "unsupported", which is deliberately
    /// NOT the same statement as a zero-cost GPU.
    fn supports_gpu_timing(&self) -> bool {
        false
    }

    /// Ask this target to bracket (or stop bracketing) the frames it renders.
    ///
    /// Bracketing costs two extra command buffers per frame, so the loop only asks
    /// for it while somebody is reading frame metrics. A target that cannot
    /// measure ignores this.
    fn set_gpu_timing_enabled(&mut self, _enabled: bool) {}

    /// Take whatever GPU measurements have become readable since the last call.
    ///
    /// Called once per presented frame. A measurement only exists once its command
    /// buffers have COMPLETED, so this normally answers about a frame one or two
    /// back; see [`GpuTimingDrain`].
    fn drain_gpu_timing(&mut self) -> GpuTimingDrain {
        GpuTimingDrain::default()
    }
}

/// The persistent RGBA canvas shared by native offscreen drivers and resizes.
pub fn offscreen_surface(
    skia: &mut gpu::DirectContext,
    width: i32,
    height: i32,
) -> Option<Surface> {
    let image_info = ImageInfo::new(
        (width, height),
        ColorType::RGBA8888,
        AlphaType::Premul,
        None,
    );
    gpu::surfaces::render_target(
        skia,
        Budgeted::Yes,
        &image_info,
        None,
        SurfaceOrigin::TopLeft,
        None,
        false,
        None,
    )
}

/// Render into the persistent screen surface `RenderState` holds. `begin_frame`
/// is a no-op (the surface is already current); `end_frame` submits the recorded
/// GPU work without requiring a window or swapchain.
pub struct OffscreenTarget;

#[cfg(all(feature = "metal", any(target_os = "macos", target_os = "ios")))]
impl OffscreenTarget {
    /// Build the one render-core-owned offscreen Metal target recipe.
    ///
    /// The target it hands back is `platform::metal::TimedOffscreenTarget`, not
    /// this type: it renders into the same persistent surface but keeps the
    /// command queue, so the offscreen path measures GPU time like the on-screen
    /// one. Nothing about the pixels differs: the bracket is two empty command
    /// buffers, and only while the channel is armed.
    pub fn build_metal(width: i32, height: i32) -> Option<super::BuiltTarget> {
        if width <= 0 || height <= 0 {
            return None;
        }
        let mut metal = crate::platform::metal::make_context()?;
        let screen = offscreen_surface(&mut metal.skia, width, height)?;
        Some(super::BuiltTarget {
            ctx: metal.skia,
            screen,
            target: Box::new(crate::platform::metal::TimedOffscreenTarget::new(
                metal.queue,
            )),
            resize: Box::new(offscreen_surface),
        })
    }
}

impl FrameTarget for OffscreenTarget {
    fn begin_frame(&mut self, _ctx: &mut DirectContext, _state: &mut RenderState) -> bool {
        true
    }

    fn end_frame(&mut self, ctx: &mut DirectContext) -> FramePresentOutcome {
        match ctx.flush_and_submit() {
            Ok(_) => FramePresentOutcome::Presented,
            Err(_) => FramePresentOutcome::Failed,
        }
    }
}
