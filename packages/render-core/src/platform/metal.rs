//! Apple-native Metal context + surface creation — the SINGLE Metal creation
//! path shared by the offscreen golden/bench harnesses and the interactive
//! `metal_window` example. Everything here is creation-only (the platform
//! boundary the spec mandates); the render loop that consumes these surfaces is
//! platform-agnostic.
//!
//! Lifted verbatim (same objc2 calls, same skia-safe calls, same pixel formats)
//! from the previously-duplicated inline sites — offscreen = RGBA8888 / Premul /
//! TopLeft, on-screen screen = BGRA8888 / TopLeft (the swapchain format) — so
//! pixels are byte-identical to before this dedup.

use std::collections::VecDeque;

use objc2::rc::{autoreleasepool, Retained};
use objc2::runtime::ProtocolObject;
use objc2_metal::{
    MTLBlitCommandEncoder, MTLCommandBuffer, MTLCommandBufferStatus, MTLCommandEncoder,
    MTLCommandQueue, MTLCreateSystemDefaultDevice, MTLDevice, MTLDrawable, MTLTexture,
};
use objc2_quartz_core::{CAMetalDrawable, CAMetalLayer};

use skia_safe::{
    gpu::{self, mtl, Budgeted, SurfaceOrigin},
    AlphaType, ColorType, ImageInfo, Surface,
};

use crate::native_api::{GpuFrameSpan, GpuTimingDrain};

#[cfg(target_os = "macos")]
mod camera_presentation;

/// A live Metal GPU context: the system-default device, one command queue, and
/// the Skia `DirectContext` wrapping them. The device/queue are retained here so
/// the interactive window path (which drives its own drawables) can reach them;
/// the offscreen paths keep only the `skia` field.
pub struct MetalContext {
    pub device: Retained<ProtocolObject<dyn MTLDevice>>,
    pub queue: Retained<ProtocolObject<dyn MTLCommandQueue>>,
    pub skia: gpu::DirectContext,
}

/// Create the system-default Metal device + command queue and wrap them into a
/// Skia `DirectContext`. Returns `None` when no Metal device is available (a
/// headless CI box) so callers keep their skip-gracefully behavior.
///
/// Replaces the device→queue→`BackendContext::new`→`make_metal` prologue that was
/// duplicated in `bench.rs` (`make_metal_surface`), `metal_window.rs`
/// (`window::Context::new`), and every `golden_metal.rs` creation site.
pub fn make_context() -> Option<MetalContext> {
    let device = MTLCreateSystemDefaultDevice()?;
    let queue = device.newCommandQueue()?;
    let backend = unsafe {
        mtl::BackendContext::new(
            Retained::as_ptr(&device) as mtl::Handle,
            Retained::as_ptr(&queue) as mtl::Handle,
        )
    };
    let skia = gpu::direct_contexts::make_metal(&backend, None)?;
    Some(MetalContext {
        device,
        queue,
        skia,
    })
}

/// Build an offscreen render-target `Surface` on an existing context —
/// RGBA8888 / Premul / TopLeft, `Budgeted::Yes`. Replaces the
/// `ImageInfo`+`render_target` tail duplicated across `bench.rs:214-230` and the
/// golden creation sites.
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

/// Run the idle pipeline warm-up (`render::pipeline_warmup`) on a context of
/// its own over the system-default device — the device every host here uses —
/// on a new low-priority thread. Returns `false` when this process already ran
/// (or is running) the pass, or the thread could not start; the gate then
/// simply never gets a reader.
pub fn spawn_pipeline_warmup(
    gate: std::sync::Arc<crate::render::pipeline_warmup::WarmupGate>,
) -> bool {
    use crate::render::pipeline_warmup::{self, WarmupOutcome, PROCESS_WARMUP};
    if !PROCESS_WARMUP.claim() {
        return false;
    }
    let spawned = std::thread::Builder::new()
        .name("render-core-pipeline-warmup".to_string())
        .spawn(move || {
            mark_utility_thread();
            let report = pipeline_warmup::run(&gate, || {
                let mut skia = make_context()?.skia;
                let screen = layer_screen_surface(
                    &mut skia,
                    pipeline_warmup::SCREEN_W,
                    pipeline_warmup::SCREEN_H,
                )?;
                Some((skia, screen))
            });
            PROCESS_WARMUP.finish(report.outcome.unwrap_or(WarmupOutcome::Cancelled));
        });
    if spawned.is_err() {
        PROCESS_WARMUP.finish(WarmupOutcome::Cancelled);
        return false;
    }
    true
}

/// `QOS_CLASS_UTILITY`: below anything drawing on screen, so the warm-up and
/// the shader compiles it requests yield to the canvas under contention.
fn mark_utility_thread() {
    extern "C" {
        fn pthread_set_qos_class_self_np(qos_class: u32, relative_priority: i32) -> i32;
    }
    const QOS_CLASS_UTILITY: u32 = 0x11;
    // SAFETY: sets the calling thread's own QoS; no pointers involved.
    unsafe {
        pthread_set_qos_class_self_np(QOS_CLASS_UTILITY, 0);
    }
}

/// Build the resize factory for a visible layer. The screen allocation and
/// drawable dimensions belong to the same render-thread resize transaction.
pub fn layer_surface_resize(
    layer: Retained<CAMetalLayer>,
    mut build: crate::native_api::ResizeFn,
) -> crate::native_api::ResizeFn {
    Box::new(move |ctx, width, height| {
        let surface = build(ctx, width, height)?;
        layer.setDrawableSize(objc2_core_foundation::CGSize::new(
            width as f64,
            height as f64,
        ));
        Some(surface)
    })
}

/// `make_context()` + `offscreen_surface()` — the offscreen `(context, surface)`
/// pair the bench and the golden tests build. Returns `None` on a headless box.
/// Replaces `bench.rs`'s `make_metal_surface` and all of `golden_metal.rs`'s
/// offscreen creation helpers.
pub fn offscreen_pair(width: i32, height: i32) -> Option<(gpu::DirectContext, Surface)> {
    let mut skia = make_context()?.skia;
    let surface = offscreen_surface(&mut skia, width, height)?;
    Some((skia, surface))
}

/// The screen surface a [`LayerTarget`] renders into: BGRA8888 / Premul / TopLeft,
/// the swapchain's own format, so presenting is a format-preserving texture copy.
/// Pixels match the RGBA offscreen surface; only the byte order differs.
pub fn layer_screen_surface(
    skia: &mut gpu::DirectContext,
    width: i32,
    height: i32,
) -> Option<Surface> {
    let image_info = ImageInfo::new(
        (width, height),
        ColorType::BGRA8888,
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

/// The Metal texture behind a Ganesh surface, retained for a command buffer.
fn surface_texture(surface: &mut Surface) -> Option<Retained<ProtocolObject<dyn MTLTexture>>> {
    let backend =
        gpu::surfaces::get_backend_texture(surface, skia_safe::surface::BackendHandleAccess::FlushRead)?;
    let handle = backend.metal_texture_info()?.texture();
    // SAFETY: Ganesh's Metal backend stores an `id<MTLTexture>` here; retaining it
    // keeps it alive past `backend` until the copy's command buffer is committed.
    unsafe { Retained::retain(handle as *mut ProtocolObject<dyn MTLTexture>) }
}

/// Encode an exact texture copy (same size and pixel format). The command
/// buffer's queue orders it after Skia's submitted writes to `source` and
/// before the next frame's.
fn encode_copy(
    command_buffer: &ProtocolObject<dyn MTLCommandBuffer>,
    source: &ProtocolObject<dyn MTLTexture>,
    destination: &ProtocolObject<dyn MTLTexture>,
) -> bool {
    let Some(blit) = command_buffer.blitCommandEncoder() else {
        return false;
    };
    // SAFETY: the caller keeps both textures alive until the buffer commits.
    unsafe { blit.copyFromTexture_toTexture(source, destination) };
    blit.endEncoding();
    true
}

/// Report a frame only when Metal confirms it reached the display.
fn present_observed(
    command_buffer: &ProtocolObject<dyn MTLCommandBuffer>,
    drawable: Retained<ProtocolObject<dyn CAMetalDrawable>>,
    presented: Option<crate::native_api::PresentedFrameCallback>,
) {
    let drawable: Retained<ProtocolObject<dyn MTLDrawable>> = (&drawable).into();
    observe_presented(&drawable, presented);
    command_buffer.presentDrawable(&drawable);
    command_buffer.commit();
}

/// Call `presented` with the display time once `drawable` is shown.
fn observe_presented(
    drawable: &ProtocolObject<dyn MTLDrawable>,
    presented: Option<crate::native_api::PresentedFrameCallback>,
) {
    if let Some(presented) = presented {
        let callback = std::sync::Mutex::new(Some(presented));
        let block = block2::RcBlock::new(
            move |drawable: std::ptr::NonNull<ProtocolObject<dyn MTLDrawable>>| {
                // Metal supplies a live drawable for the callback; zero means skipped.
                let display_time = unsafe { drawable.as_ref() }.presentedTime();
                let callback = callback.lock().unwrap_or_else(|e| e.into_inner()).take();
                if let Some(callback) = callback {
                    if display_time.is_finite() && display_time > 0.0 {
                        callback(display_time);
                    }
                }
            },
        );
        // Metal copies the valid block before this retained local is released.
        unsafe { drawable.addPresentedHandler(block2::RcBlock::as_ptr(&block)) };
    }
}

// ─────────────────────────── GPU-side frame timing ───────────────────────────

/// Brackets in flight before the oldest is discarded.
///
/// A bracket resolves within a frame or two; four is slack for a stalled queue
/// without letting an unresponsive GPU accumulate command buffers indefinitely.
/// Overflow is COUNTED (as a drop) rather than silently forgotten — a queue that
/// never completes is a finding.
const MAX_PENDING_BRACKETS: usize = 4;

/// One frame's bracket: the two marker command buffers whose timestamps span it.
struct Bracket {
    /// The target's own count of ended frames when this bracket closed.
    ordinal: u64,
    open: Retained<ProtocolObject<dyn MTLCommandBuffer>>,
    close: Retained<ProtocolObject<dyn MTLCommandBuffer>>,
}

/// GPU-clock frame span, from the clock Metal exposes without a counter
/// sample buffer: `MTLCommandBuffer`'s `GPUStartTime` / `GPUEndTime`.
///
/// # Why two markers rather than one command buffer
///
/// The obvious reading — time the PRESENTING command buffer — measures the wrong
/// thing. That buffer carries `presentDrawable` and nothing else; the frame's
/// actual drawing was recorded by Skia and submitted by `flush_and_submit`, into
/// command buffers this crate never sees a handle to. Its `GPUEndTime −
/// GPUStartTime` is therefore the cost of presenting, not of rendering.
///
/// So the frame is BRACKETED instead, which is what Apple's own `MTLDrawable`
/// documentation recommends: "use GPUStartTime in the first command buffer of
/// your frame rendering and GPUEndTime of your last frame rendering". Two empty
/// command buffers are committed on the SAME queue Skia was handed at context
/// creation — one before the frame draws anything, one after its work and its
/// present have been committed. Command buffers execute in commit order on a
/// queue, so the open marker's `GPUStartTime` is when the GPU reached this
/// frame, and the close marker's `GPUEndTime` is when it finished with it.
///
/// # What the number contains
///
/// Everything the GPU did for the frame, the two markers' own scheduling, and
/// idle gaps while the CPU prepares/submits work after the opening marker.
/// This is an upper bound on GPU execution time, not an isolated GPU workload
/// duration. A CPU-only pause between the markers increases this number even
/// when no drawing is submitted.
/// On the layer target the drawable wait happens AFTER the frame's work is
/// submitted, so it overlaps GPU execution; it lengthens the span only when the
/// GPU finished first and the copy-and-present buffer was still waiting on it.
/// `NativePresentMetrics::next_drawable_us` reports that wait on its own.
///
/// # Reading it back
///
/// Both timestamps are documented to return zero until the buffer has completed,
/// so a bracket is POLLED (`status()`) on later frames rather than read where it
/// was made — which is also why a sample says how many frames back it reaches.
/// Polling on the render thread is deliberate: a completion handler would deliver
/// on a Metal-internal thread and buy synchronization we have no other use for.
pub struct MetalGpuTimer {
    enabled: bool,
    /// Frames this target has ENDED, bracketed or not — so a sample's
    /// `frames_ago` stays in frame units across a spell with the channel off.
    ended_frames: u64,
    /// The open marker of the frame currently being rendered.
    open: Option<Retained<ProtocolObject<dyn MTLCommandBuffer>>>,
    pending: VecDeque<Bracket>,
    /// Drops since the last drain: overflow, an errored buffer, or a pair of
    /// timestamps the driver left unusable.
    dropped: u32,
}

impl Default for MetalGpuTimer {
    fn default() -> Self {
        Self::new()
    }
}

impl MetalGpuTimer {
    pub fn new() -> Self {
        Self {
            enabled: false,
            ended_frames: 0,
            open: None,
            pending: VecDeque::new(),
            dropped: 0,
        }
    }

    /// Arm or disarm the instrument. Disarming drops the open marker and every
    /// bracket in flight: they belong to frames nobody is reading about, and
    /// holding retained command buffers for them is pure cost.
    pub fn set_enabled(&mut self, enabled: bool) {
        if self.enabled == enabled {
            return;
        }
        self.enabled = enabled;
        if !enabled {
            self.open = None;
            self.pending.clear();
        }
    }

    /// Open the frame's bracket — immediately after the target has its surface and
    /// before anything is drawn into it.
    pub fn open_frame(&mut self, queue: &ProtocolObject<dyn MTLCommandQueue>) {
        if !self.enabled {
            return;
        }
        // A marker still open here means the previous frame never reached
        // `close_frame` (a target that bailed after acquiring). It measured
        // nothing; say so rather than pair it with a later frame's close.
        if self.open.is_some() {
            self.dropped = self.dropped.saturating_add(1);
        }
        // Under device pressure `commandBuffer()` returns nil. The frame then goes
        // unmeasured, which is the same outcome as the channel being off — the
        // present path is untouched either way.
        self.open = queue.commandBuffer().inspect(|buffer| buffer.commit());
    }

    /// Close the frame's bracket — after its GPU work and its present have been
    /// committed. Called on EVERY ended frame so the frame counter stays honest
    /// while the channel is off.
    pub fn close_frame(&mut self, queue: &ProtocolObject<dyn MTLCommandQueue>) {
        self.ended_frames = self.ended_frames.saturating_add(1);
        let Some(open) = self.open.take() else { return };
        let Some(close) = queue.commandBuffer() else {
            self.dropped = self.dropped.saturating_add(1);
            return;
        };
        close.commit();
        if self.pending.len() >= MAX_PENDING_BRACKETS {
            self.pending.pop_front();
            self.dropped = self.dropped.saturating_add(1);
        }
        self.pending.push_back(Bracket {
            ordinal: self.ended_frames,
            open,
            close,
        });
    }

    /// Abandon a frame whose backend present was not queued. It is not an ended
    /// presented frame, so neither the timer ordinal nor its published metrics
    /// advance. The already-committed open marker is harmless once released.
    pub fn abort_frame(&mut self) {
        self.open = None;
    }

    /// Poll the brackets in flight, oldest first, and report the NEWEST that has
    /// completed. Anything still executing stays queued; anything unusable is
    /// counted as a drop.
    pub fn drain(&mut self) -> GpuTimingDrain {
        let mut newest = None;
        while let Some(front) = self.pending.front() {
            let open_status = front.open.status();
            let close_status = front.close.status();
            if open_status == MTLCommandBufferStatus::Error
                || close_status == MTLCommandBufferStatus::Error
            {
                self.pending.pop_front();
                self.dropped = self.dropped.saturating_add(1);
                continue;
            }
            if open_status != MTLCommandBufferStatus::Completed
                || close_status != MTLCommandBufferStatus::Completed
            {
                // Still executing. Everything behind it is younger, so stop.
                break;
            }
            let started = front.open.GPUStartTime();
            let ended = front.close.GPUEndTime();
            let ordinal = front.ordinal;
            self.pending.pop_front();
            // Both accessors are documented to return zero before the GPU has
            // reported, and an empty command buffer the driver elided can come
            // back the same way. A zero or backwards pair is not a fast frame.
            if started > 0.0 && ended > started && started.is_finite() && ended.is_finite() {
                newest = Some(GpuFrameSpan {
                    gpu_seconds: ended - started,
                    frames_ago: u32::try_from(self.ended_frames.saturating_sub(ordinal))
                        .unwrap_or(u32::MAX),
                });
            } else {
                self.dropped = self.dropped.saturating_add(1);
            }
        }
        GpuTimingDrain {
            newest,
            dropped: std::mem::take(&mut self.dropped),
        }
    }
}

/// The offscreen [`FrameTarget`](crate::native_api::FrameTarget) that KEEPS ITS
/// QUEUE, so the headless path measures GPU time exactly like the on-screen one.
///
/// `native_api::OffscreenTarget` renders into the same persistent surface but was
/// built from a context whose queue it dropped, and a queue is the only thing a
/// GPU bracket can be committed on. Sharing one target between the two would mean
/// either giving the platform-free type a Metal field or leaving the offscreen
/// path — which is where the bench, the goldens and the host tests live —
/// permanently unable to answer the question this task exists for.
pub struct TimedOffscreenTarget {
    queue: Retained<ProtocolObject<dyn MTLCommandQueue>>,
    timer: MetalGpuTimer,
}

impl TimedOffscreenTarget {
    pub fn new(queue: Retained<ProtocolObject<dyn MTLCommandQueue>>) -> Self {
        Self {
            queue,
            timer: MetalGpuTimer::new(),
        }
    }
}

impl crate::native_api::FrameTarget for TimedOffscreenTarget {
    fn initialize_renderer(&mut self, state: &mut crate::render::RenderState) {
        configure_renderer(state, self.queue.clone());
    }

    fn begin_frame(
        &mut self,
        _ctx: &mut gpu::DirectContext,
        _state: &mut crate::render::RenderState,
    ) -> bool {
        self.timer.open_frame(&self.queue);
        true
    }

    fn end_frame(
        &mut self,
        ctx: &mut gpu::DirectContext,
    ) -> crate::native_api::FramePresentOutcome {
        ctx.flush_and_submit();
        self.timer.close_frame(&self.queue);
        crate::native_api::FramePresentOutcome::Presented
    }

    fn supports_gpu_timing(&self) -> bool {
        true
    }

    fn set_gpu_timing_enabled(&mut self, enabled: bool) {
        self.timer.set_enabled(enabled);
    }

    fn drain_gpu_timing(&mut self) -> GpuTimingDrain {
        self.timer.drain()
    }
}

/// `make_context()` + `offscreen_surface()` + a queue-keeping target — the
/// offscreen triple a GPU-timed headless driver needs. `offscreen_pair` stays as
/// it was for every caller that only wants pixels.
pub fn offscreen_timed(
    width: i32,
    height: i32,
) -> Option<(gpu::DirectContext, Surface, TimedOffscreenTarget)> {
    let mut metal = make_context()?;
    let surface = offscreen_surface(&mut metal.skia, width, height)?;
    Some((metal.skia, surface, TimedOffscreenTarget::new(metal.queue)))
}

// ───────────────────────── on-screen target (Task 8) ─────────────────────────

/// An explicitly audited `CAMetalLayer` handle that may cross the main→render
/// thread boundary.
///
/// This is NOT a general-purpose thread-safe `CALayer`. A view-owned layer still
/// has main-thread aliases: AppKit/UIKit updates its geometry and the native shell
/// updates visibility/scale. The target presents Metal drawables on the desktop
/// presenter or on the render thread. Apple's [`nextDrawable`](https://developer.apple.com/documentation/quartzcore/cametallayer/nextdrawable())
/// contract explicitly describes blocking the calling thread, and the
/// [Metal drawable guidance](https://developer.apple.com/library/archive/documentation/3DDrawing/Conceptual/MTLBestPracticesGuide/Drawables.html)
/// treats drawable acquisition as the render loop's blocking boundary. It does
/// not turn arbitrary `CALayer` messaging into a safe cross-thread operation.
///
/// Therefore construction AND raw access are `unsafe`: each platform integration
/// must audit that main-thread code is limited to layer-tree properties and that
/// render/presentation code is limited to device/drawable operations, with Core
/// Animation transactions owning the main-thread mutations. Keeping the field
/// private prevents safe code from silently widening that contract.
///
/// The raw tuple constructor must stay private so cross-thread aliasing cannot
/// bypass the audited unsafe boundary:
///
/// ```compile_fail
/// use objc2::rc::Retained;
/// use objc2_quartz_core::CAMetalLayer;
/// use render_core::platform::metal::SendLayer;
///
/// fn bypass_contract(layer: Retained<CAMetalLayer>) {
///     let _ = SendLayer(layer);
/// }
/// ```
pub struct SendLayer(Retained<CAMetalLayer>);

impl SendLayer {
    /// Wrap a retained layer for a platform-audited cross-thread role.
    ///
    /// # Safety
    ///
    /// The caller must audit every retained alias and guarantee that later raw
    /// accesses obey the main/render split documented on [`SendLayer`]. Dropping
    /// the retained handle must also be valid on the thread it is moved to.
    pub unsafe fn new_unchecked(layer: Retained<CAMetalLayer>) -> Self {
        Self(layer)
    }

    /// Borrow the raw layer at an audited access site.
    ///
    /// # Safety
    ///
    /// The caller must be on the role/thread promised when this handle was
    /// constructed and may invoke only the operations allowed by that role.
    pub unsafe fn as_raw_unchecked(&self) -> &CAMetalLayer {
        &self.0
    }

    /// Consume the wrapper at an audited render-thread access site.
    ///
    /// # Safety
    ///
    /// The caller must preserve the construction-time aliasing contract for the
    /// returned retained handle and all of its clones.
    pub unsafe fn into_raw_unchecked(self) -> Retained<CAMetalLayer> {
        self.0
    }
}

// SAFETY: safe code can only move/drop the opaque retained handle. Constructing
// it or messaging the layer requires an unsafe call site that owns the platform
// aliasing/thread audit documented above.
unsafe impl Send for SendLayer {}

/// On-screen [`FrameTarget`](crate::native_api::FrameTarget). The canvas draws
/// into a persistent BGRA surface and acquires a drawable after submitting the
/// scene, when GPU work can overlap the wait. On desktop it also keeps a copy of
/// the presented scene so a worker can reproject it while the next scene renders.
///
/// The persistent screen also means read-backs read the rendered frame itself,
/// and a frame that found no drawable is still on the screen for the retry.
///
/// DRAWABLE SIZE is normally driven on the render thread by the caller's `resize`
/// closure (it calls `setDrawableSize` synchronously with rebuilding the screen
/// surface to the same size). Main-thread-owned bounds can change `drawableSize`
/// independently, so acquisition reconciles it with the committed screen size
/// and refuses a drawable the copy could not fill.
pub struct LayerTarget {
    layer: SendLayer,
    queue: Retained<ProtocolObject<dyn MTLCommandQueue>>,
    /// Acquired after render, presented + released in `end_frame`.
    pending: Option<PendingCopy>,
    #[cfg(target_os = "macos")]
    camera: Option<camera_presentation::CameraPresenter>,
    #[cfg(target_os = "macos")]
    pending_scene: Option<camera_presentation::PreparedScene>,
    /// GPU-side frame timing. Armed only while somebody is reading frame metrics;
    /// see [`MetalGpuTimer`].
    timer: MetalGpuTimer,
    /// Debug-only latch: the one-time queue↔layer device-parity check has run.
    #[cfg(debug_assertions)]
    device_checked: bool,
}

struct PendingCopy {
    source: Retained<ProtocolObject<dyn MTLTexture>>,
    drawable: Retained<ProtocolObject<dyn CAMetalDrawable>>,
}

impl LayerTarget {
    /// `layer` + `queue` are constructed on the render thread inside the host
    /// builder (both are !Send, so the target itself is !Send — only the builder
    /// closure crosses the thread boundary).
    pub fn new(layer: SendLayer, queue: Retained<ProtocolObject<dyn MTLCommandQueue>>) -> Self {
        #[cfg(target_os = "macos")]
        let camera = (|| {
            let presenter_queue = queue.device().newCommandQueue()?;
            // SAFETY: the desktop presenter owns all drawable operations.
            // This target retains the layer for size and device metadata only.
            let layer = unsafe { SendLayer::new_unchecked(layer.0.clone()) };
            camera_presentation::CameraPresenter::spawn(layer, presenter_queue, queue.clone())
        })();
        Self {
            layer,
            queue,
            pending: None,
            #[cfg(target_os = "macos")]
            camera,
            #[cfg(target_os = "macos")]
            pending_scene: None,
            timer: MetalGpuTimer::new(),
            #[cfg(debug_assertions)]
            device_checked: false,
        }
    }

    /// The one on-screen host recipe, run ON the render thread inside the host
    /// builder: one device for layer, Skia and present queue; a device-size
    /// screen in the swapchain format; a resize that keeps `drawableSize` in
    /// lockstep with the rebuilt screen.
    pub fn build(send_layer: SendLayer, width: i32, height: i32) -> Option<crate::native_api::BuiltTarget> {
        let metal = make_context()?;
        // SAFETY: the caller runs this inside the render-thread builder, the role
        // `send_layer` was created for; it is used only for device/drawables.
        let layer = unsafe { send_layer.into_raw_unchecked() };
        layer.setDevice(Some(&metal.device));
        let mut skia = metal.skia;
        let screen = layer_screen_surface(&mut skia, width, height)?;
        let resize = layer_surface_resize(layer.clone(), Box::new(layer_screen_surface));
        // SAFETY: this retained clone stays on the same render thread and is
        // limited to drawable/device operations by `LayerTarget`.
        let target_layer = unsafe { SendLayer::new_unchecked(layer) };
        Some(crate::native_api::BuiltTarget {
            ctx: skia,
            screen,
            target: Box::new(LayerTarget::new(target_layer, metal.queue)),
            resize,
        })
    }

    /// DEBUG-ONLY device-parity check, run once when the first scene is prepared.
    /// The command queue and the layer MUST belong to the same `MTLDevice` — a
    /// cross-device pairing has undefined present ordering.
    #[cfg(debug_assertions)]
    fn debug_assert_device_parity(&mut self) {
        if self.device_checked {
            return;
        }
        self.device_checked = true;
        // SAFETY: `LayerTarget` lives only on the render thread; device metadata
        // is part of the render role established by its `SendLayer` constructor.
        let layer = unsafe { self.layer.as_raw_unchecked() };
        if let Some(layer_device) = layer.device() {
            let queue_device = self.queue.device();
            debug_assert_eq!(
                Retained::as_ptr(&layer_device),
                Retained::as_ptr(&queue_device),
                "LayerTarget queue and layer must share one MTLDevice (cross-device \
                 present ordering is undefined)"
            );
        }
    }

    fn sync_drawable_size(&self, state: &crate::render::RenderState) {
        // SAFETY: only the render thread sets the committed drawable size.
        let layer = unsafe { self.layer.as_raw_unchecked() };
        let (width, height) = state.screen_size();
        let committed = objc2_core_foundation::CGSize::new(width as f64, height as f64);
        if layer.drawableSize() != committed {
            layer.setDrawableSize(committed);
        }
    }

    /// Take a drawable the screen can be copied into exactly, or `None`.
    fn acquire(&mut self, state: &mut crate::render::RenderState) -> Option<PendingCopy> {
        let source = surface_texture(state.screen_surface_mut())?;
        self.sync_drawable_size(state);
        // SAFETY: used only without a dedicated drawable presenter.
        let layer = unsafe { self.layer.as_raw_unchecked() };
        // Pool exhausted past the layer's timeout: no frame this turn.
        let drawable = layer.nextDrawable()?;
        #[cfg(debug_assertions)]
        self.debug_assert_device_parity();
        // Bounds can change during acquisition; the copy needs the acquired
        // texture's exact size and format. A mismatch keeps the frame on screen
        // surface for the retry instead of presenting a never-drawn drawable.
        let target = drawable.texture();
        (target.width() == source.width()
            && target.height() == source.height()
            && target.pixelFormat() == source.pixelFormat())
        .then_some(PendingCopy {
            source,
            drawable,
        })
    }

    #[cfg(target_os = "macos")]
    fn prepare_desktop_scene(
        &mut self,
        state: &mut crate::render::RenderState,
    ) -> Option<camera_presentation::PreparedScene> {
        let source = surface_texture(state.screen_surface_mut())?;
        self.sync_drawable_size(state);
        #[cfg(debug_assertions)]
        self.debug_assert_device_parity();
        // SAFETY: render-thread drawable access, serialized with the presenter
        // worker inside `prepare_scene`.
        let layer = unsafe { self.layer.as_raw_unchecked() };
        self.camera.as_mut()?.prepare_scene(layer, source, state)
    }
}

impl crate::native_api::FrameTarget for LayerTarget {
    #[cfg(target_os = "macos")]
    fn camera_presentation(&self) -> Option<std::sync::Arc<crate::native_api::CameraPresentation>> {
        self.camera.as_ref().map(camera_presentation::CameraPresenter::camera)
    }

    #[cfg(target_os = "macos")]
    fn set_camera_presentation_observer(&mut self, observer: crate::native_api::CameraDisplayObserver) {
        if let Some(camera) = &self.camera {
            camera.set_observer(observer);
        }
    }

    #[cfg(target_os = "macos")]
    fn set_camera_admission(&mut self, admission: crate::native_api::CameraAdmission) {
        if let Some(camera) = &self.camera {
            camera.set_admission(admission);
        }
    }

    #[cfg(target_os = "macos")]
    fn set_scene_drawable_gate(&mut self, gate: crate::native_api::SceneDrawableGate) {
        if let Some(camera) = &self.camera {
            camera.set_drawable_gate(gate);
        }
    }

    fn observes_display(&self) -> bool {
        true
    }

    fn initialize_renderer(&mut self, state: &mut crate::render::RenderState) {
        configure_renderer(state, self.queue.clone());
    }

    #[cfg(target_os = "macos")]
    fn discard_derived_resources(&mut self) {
        if let Some(camera) = &mut self.camera {
            camera.discard_derived_resources();
        }
    }

    fn start_pipeline_warmup(
        &mut self,
        gate: std::sync::Arc<crate::render::pipeline_warmup::WarmupGate>,
    ) -> bool {
        spawn_pipeline_warmup(gate)
    }

    fn begin_frame(
        &mut self,
        _ctx: &mut gpu::DirectContext,
        _state: &mut crate::render::RenderState,
    ) -> bool {
        #[cfg(target_os = "macos")]
        if self.camera.as_mut().is_some_and(|camera| !camera.begin_frame()) {
            return false;
        }
        // Nothing waits here: the screen is persistent and current.
        self.timer.open_frame(&self.queue);
        true
    }

    fn acquire_presentation(
        &mut self,
        ctx: &mut gpu::DirectContext,
        state: &mut crate::render::RenderState,
    ) -> bool {
        // Submit before handing completed pixels off, or before waiting for a
        // drawable on the target without a separate desktop presenter.
        ctx.flush_and_submit();
        #[cfg(target_os = "macos")]
        if self.camera.is_some() {
            self.pending_scene = autoreleasepool(|_| self.prepare_desktop_scene(state));
            if self.pending_scene.is_none() {
                self.timer.abort_frame();
            }
            return self.pending_scene.is_some();
        }
        // PER-FRAME AUTORELEASEPOOL: the drawable and its texture accessors are
        // autoreleased; the retained `PendingCopy` escapes the pool.
        self.pending = autoreleasepool(|_| self.acquire(state));
        if self.pending.is_none() {
            self.timer.abort_frame();
        }
        self.pending.is_some()
    }

    fn end_frame(
        &mut self,
        _ctx: &mut gpu::DirectContext,
    ) -> crate::native_api::FramePresentOutcome {
        self.finish_frame(None)
    }

    fn end_frame_observed(
        &mut self,
        _ctx: &mut gpu::DirectContext,
        presented: crate::native_api::PresentedFrameCallback,
    ) -> crate::native_api::FramePresentOutcome {
        self.finish_frame(Some(presented))
    }

    fn supports_gpu_timing(&self) -> bool {
        true
    }

    fn set_gpu_timing_enabled(&mut self, enabled: bool) {
        self.timer.set_enabled(enabled);
    }

    fn drain_gpu_timing(&mut self) -> GpuTimingDrain {
        self.timer.drain()
    }
}

impl LayerTarget {
    /// Finish the frame's submission and close or abort its GPU bracket.
    fn finish_frame(
        &mut self,
        observer: Option<crate::native_api::PresentedFrameCallback>,
    ) -> crate::native_api::FramePresentOutcome {
        #[cfg(target_os = "macos")]
        if let (Some(camera), Some(mut scene)) = (&self.camera, self.pending_scene.take()) {
            // Present the screen directly, as without a presenter. The bracket
            // closes behind the present; the projection copy follows outside it.
            let presented =
                autoreleasepool(|_| camera.present_scene(&self.queue, &mut scene, observer));
            let shown = presented.shown();
            if shown {
                self.timer.close_frame(&self.queue);
            }
            // An unshown frame stays accepted when its copy can still be shown.
            let retained = autoreleasepool(|_| camera.retain_scene(&self.queue, scene, presented));
            return match (shown, retained) {
                (true, _) => crate::native_api::FramePresentOutcome::Presented,
                (false, true) => {
                    self.timer.close_frame(&self.queue);
                    crate::native_api::FramePresentOutcome::Presented
                }
                (false, false) => {
                    self.timer.abort_frame();
                    crate::native_api::FramePresentOutcome::Failed
                }
            };
        }
        // The acquired copy exists only after the scene's final Skia flush.
        // Keep drawable ownership free of all further Skia calls.
        let presented = self.pending.take().is_some_and(|copy| {
            // The present's command buffer is autoreleased — drain it here.
            autoreleasepool(|_| {
                let Some(command) = self.queue.commandBuffer() else {
                    return false;
                };
                if !encode_copy(&command, &copy.source, &copy.drawable.texture()) {
                    return false;
                }
                present_observed(&command, copy.drawable, observer);
                true
            })
        });
        if presented {
            // After the present, so the bracket's closing marker is committed
            // behind every command buffer this frame produced.
            self.timer.close_frame(&self.queue);
            crate::native_api::FramePresentOutcome::Presented
        } else {
            self.timer.abort_frame();
            crate::native_api::FramePresentOutcome::Failed
        }
    }
}

pub(crate) mod gaussian;

/// Attach native effect execution to the renderer using its actual Skia queue.
/// Headless drivers and the native host share this initialization recipe.
pub fn configure_renderer(
    state: &mut crate::render::RenderState,
    queue: Retained<ProtocolObject<dyn MTLCommandQueue>>,
) -> bool {
    let Some(executor) = gaussian::GaussianExecutor::new(queue, state.effect_budget()) else {
        return false;
    };
    state.set_effect_executor(Box::new(executor));
    true
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::native_api::FramePresentOutcome;
    use crate::render::{InstantClock, RenderState, Viewport};

    fn scene_state(ctx: gpu::DirectContext, screen: Surface) -> RenderState {
        let size = screen.width() as f32;
        let mut state = RenderState::new(
            ctx,
            screen,
            Viewport {
                surface_w: size,
                surface_h: size,
                ..Viewport::default()
            },
        );
        crate::testing::configure_test_background(&mut state);
        assert_eq!(state.apply_deltas(&crate::testing::tiny_scene_delta_v2().0), 0);
        state
    }

    /// The swapchain-format screen renders the same pixels as the RGBA
    /// offscreen surface, and the present copy moves them byte for byte.
    #[test]
    fn the_layer_screen_renders_and_copies_the_offscreen_pixels_exactly() {
        let Some(mut metal) = make_context() else {
            eprintln!("no Metal device; skipping");
            return;
        };
        let (rgba_ctx, rgba) = offscreen_pair(96, 96).unwrap();
        let mut reference = scene_state(rgba_ctx, rgba);
        reference.render(1000., &InstantClock::new());
        let expected = reference.read_screen_rgba_for_test();

        let screen = layer_screen_surface(&mut metal.skia, 96, 96).unwrap();
        let mut state = scene_state(metal.skia.clone(), screen);
        state.render(1000., &InstantClock::new());
        metal.skia.flush_and_submit();
        assert_eq!(state.read_screen_rgba_for_test(), expected);

        let mut copy = layer_screen_surface(&mut metal.skia, 96, 96).unwrap();
        // Skia reads a never-drawn surface back as zeros; a drawable is not
        // Skia's, so make this stand-in a real, drawn texture first.
        copy.canvas().clear(skia_safe::Color::MAGENTA);
        metal.skia.flush_and_submit();
        let source = surface_texture(state.screen_surface_mut()).unwrap();
        // Write access tells Skia the destination changes outside it.
        let backend = gpu::surfaces::get_backend_texture(
            &mut copy,
            skia_safe::surface::BackendHandleAccess::FlushWrite,
        )
        .unwrap();
        let handle = backend.metal_texture_info().unwrap().texture();
        let destination =
            unsafe { Retained::retain(handle as *mut ProtocolObject<dyn MTLTexture>) }.unwrap();
        let buffer = metal.queue.commandBuffer().unwrap();
        assert!(encode_copy(&buffer, &source, &destination));
        buffer.commit();
        buffer.waitUntilCompleted();
        let mut copied = vec![0u8; 96 * 96 * 4];
        let info = ImageInfo::new((96, 96), ColorType::RGBA8888, AlphaType::Unpremul, None);
        assert!(copy.read_pixels(&info, &mut copied, 96 * 4, (0, 0)));
        assert_eq!(copied, expected);
    }

    /// The drawable is taken only after render, from a persistent screen, and a
    /// present of a standalone layer succeeds without swapping the screen.
    #[test]
    fn a_layer_target_acquires_after_render_and_keeps_its_screen() {
        if make_context().is_none() {
            eprintln!("no Metal device; skipping");
            return;
        }
        let layer = CAMetalLayer::new();
        layer.setPixelFormat(objc2_metal::MTLPixelFormat::BGRA8Unorm);
        layer.setFramebufferOnly(false);
        // SAFETY: the test thread is the only user of this layer.
        let send = unsafe { SendLayer::new_unchecked(layer) };
        let built = LayerTarget::build(send, 64, 64).unwrap();
        let mut ctx = built.ctx;
        let mut target = built.target;
        let mut state = scene_state(ctx.clone(), built.screen);
        target.initialize_renderer(&mut state);
        let screen = surface_texture(state.screen_surface_mut()).unwrap();
        assert!(target.begin_frame(&mut ctx, &mut state));
        state.render(1000., &InstantClock::new());
        if !target.acquire_presentation(&mut ctx, &mut state) {
            eprintln!("no drawable for a standalone layer here; skipping");
            return;
        }
        assert_eq!(target.end_frame(&mut ctx), FramePresentOutcome::Presented);
        assert_eq!(
            Retained::as_ptr(&surface_texture(state.screen_surface_mut()).unwrap()),
            Retained::as_ptr(&screen),
            "the screen persists across presents"
        );
        assert_eq!(target.end_frame(&mut ctx), FramePresentOutcome::Failed);
    }

    /// With a camera owner, each exact frame is still submitted to its drawable
    /// on the scene queue before `end_frame` returns (unless the projecting
    /// worker holds the drawable turn: then it is handed to the worker). An
    /// idle camera copies nothing; once camera input
    /// arrives, the projection copy uses at most two textures.
    #[test]
    #[cfg(target_os = "macos")]
    fn exact_frames_present_directly_while_a_bounded_snapshot_follows() {
        if make_context().is_none() {
            eprintln!("no Metal device; skipping");
            return;
        }
        let layer = CAMetalLayer::new();
        layer.setPixelFormat(objc2_metal::MTLPixelFormat::BGRA8Unorm);
        layer.setFramebufferOnly(false);
        // SAFETY: the test thread is the only user of this layer.
        let send = unsafe { SendLayer::new_unchecked(layer) };
        let metal = make_context().unwrap();
        let layer = unsafe { send.into_raw_unchecked() };
        layer.setDevice(Some(&metal.device));
        let mut ctx = metal.skia;
        let screen = layer_screen_surface(&mut ctx, 64, 64).unwrap();
        let mut target = LayerTarget::new(unsafe { SendLayer::new_unchecked(layer) }, metal.queue);
        let mut state = scene_state(ctx.clone(), screen);
        crate::native_api::FrameTarget::initialize_renderer(&mut target, &mut state);
        let camera = crate::native_api::FrameTarget::camera_presentation(&target).unwrap();
        camera.activate(Some((1, 1)));
        // The scene ordinal of the last exact frame (`ready_ordinal`'s unit).
        fn ordinal_of_exact(presenter: &camera_presentation::CameraPresenter) -> u64 {
            presenter.last_exact_ordinal().unwrap()
        }
        let mut ordinal = 0;
        for frame in 0..9 {
            use crate::native_api::FrameTarget;
            assert!(target.begin_frame(&mut ctx, &mut state));
            state.set_viewport(frame as f32, 0., 1., 64., 64., 1.);
            if frame >= 3 {
                // The camera the editor is following lands with this frame.
                let (view, _, _) = state.screen_capture_camera();
                camera.offer(
                    (1, 1),
                    frame,
                    0,
                    [view.tx, view.ty, view.scale, view.surface_w, view.surface_h, view.dpr],
                );
            }
            state.render(1000., &InstantClock::new());
            if !target.acquire_presentation(&mut ctx, &mut state) {
                eprintln!("no drawable for a standalone layer here; skipping");
                return;
            }
            assert_eq!(target.end_frame(&mut ctx), FramePresentOutcome::Presented);
            let presenter = target.camera.as_ref().unwrap();
            // Submitted before `end_frame` returns, unless the worker held the
            // drawable turn (it projects while the camera moves): then the
            // frame was handed to it and it submits the exact frame itself.
            let deadline = std::time::Instant::now() + std::time::Duration::from_secs(2);
            while presenter.last_submission().is_none_or(|(at, _)| at <= ordinal)
                && std::time::Instant::now() < deadline
            {
                std::thread::sleep(std::time::Duration::from_millis(2));
            }
            let (submitted, exact) = presenter.last_submission().unwrap();
            assert!(exact, "frame {frame} is an exact output");
            assert!(submitted > ordinal, "frame {frame} was submitted");
            ordinal = submitted;
            assert!(presenter.snapshot_textures() <= 2);
            // Let the queue drain so the worker can publish and allocate.
            let drain = target.queue.commandBuffer().unwrap();
            drain.commit();
            drain.waitUntilCompleted();
            std::thread::sleep(std::time::Duration::from_millis(5));
            if frame < 3 {
                assert_eq!(presenter.snapshot_textures(), 0, "frame {frame}: idle camera");
                assert!(presenter.ready_ordinal().is_none(), "frame {frame}: no copy");
            }
            if frame == 2 {
                // A gesture starts while the next exact frame is still
                // rendering: the scene on screen becomes the projection source.
                let (view, _, _) = state.screen_capture_camera();
                camera.offer(
                    (1, 1),
                    2,
                    0,
                    [view.tx + 40., view.ty, view.scale, view.surface_w, view.surface_h, view.dpr],
                );
                let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
                while presenter.ready_ordinal() != Some(ordinal_of_exact(presenter))
                    && std::time::Instant::now() < deadline
                {
                    std::thread::sleep(std::time::Duration::from_millis(5));
                }
                assert_eq!(
                    presenter.ready_ordinal(),
                    Some(ordinal_of_exact(presenter)),
                    "the idle exact frame on screen was copied for the gesture"
                );
            }
        }
        let presenter = target.camera.as_ref().unwrap();
        assert!(presenter.ready_ordinal().is_some(), "a projection source was retained");
        assert!(presenter.snapshot_textures() <= 2);

        // Once the gesture is over, idle frames copy nothing although its
        // last pose stays published, and the spare texture is reclaimed.
        std::thread::sleep(std::time::Duration::from_millis(1100));
        let source = presenter.ready_ordinal();
        for frame in 0..4 {
            use crate::native_api::FrameTarget;
            assert!(target.begin_frame(&mut ctx, &mut state));
            state.set_viewport(8., 0., 1., 64., 64., 1.);
            state.render(1000., &InstantClock::new());
            if !target.acquire_presentation(&mut ctx, &mut state) {
                return;
            }
            assert_eq!(target.end_frame(&mut ctx), FramePresentOutcome::Presented);
            let drain = target.queue.commandBuffer().unwrap();
            drain.commit();
            drain.waitUntilCompleted();
            std::thread::sleep(std::time::Duration::from_millis(20));
            let presenter = target.camera.as_ref().unwrap();
            assert_eq!(presenter.ready_ordinal(), source, "idle frame {frame} was copied");
        }
        std::thread::sleep(std::time::Duration::from_millis(1300));
        let presenter = target.camera.as_ref().unwrap();
        assert!(
            presenter.snapshot_textures() <= 1,
            "only the published source keeps a texture after idle"
        );
    }

    /// While the worker holds the drawable turn (it may be waiting in
    /// `nextDrawable`), the render thread does not wait for it, even with a
    /// lease: the frame takes the hand-off path and the worker presents it.
    #[test]
    #[cfg(target_os = "macos")]
    fn a_contended_drawable_turn_hands_the_frame_to_the_worker() {
        use crate::native_api::FrameTarget;
        use std::time::{Duration, Instant};
        let Some(metal) = make_context() else {
            eprintln!("no Metal device; skipping");
            return;
        };
        let layer = CAMetalLayer::new();
        layer.setPixelFormat(objc2_metal::MTLPixelFormat::BGRA8Unorm);
        layer.setFramebufferOnly(false);
        layer.setDevice(Some(&metal.device));
        let mut ctx = metal.skia;
        let screen = layer_screen_surface(&mut ctx, 64, 64).unwrap();
        // SAFETY: the test thread is the render thread of this layer.
        let mut target = LayerTarget::new(unsafe { SendLayer::new_unchecked(layer) }, metal.queue);
        let mut state = scene_state(ctx.clone(), screen);
        target.initialize_renderer(&mut state);
        // Pacing would grant the drawable: only the turn is contended.
        target.set_scene_drawable_gate(std::sync::Arc::new(|| {
            Some(Box::new(()) as crate::native_api::SceneDrawableLease)
        }));

        let mut presented = false;
        {
            let turn = target.camera.as_ref().unwrap().hold_drawable_turn();
            for _ in 0..100 {
                assert!(target.begin_frame(&mut ctx, &mut state));
                state.render(1000., &InstantClock::new());
                let started = Instant::now();
                let accepted = target.acquire_presentation(&mut ctx, &mut state);
                assert!(
                    started.elapsed() < Duration::from_millis(250),
                    "the render thread waited {:?} for the drawable turn",
                    started.elapsed()
                );
                if accepted {
                    assert_eq!(target.end_frame(&mut ctx), FramePresentOutcome::Presented);
                    presented = true;
                    break;
                }
                std::thread::sleep(Duration::from_millis(5));
            }
            assert!(presented, "the frame was handed to the worker");
            let presenter = target.camera.as_ref().unwrap();
            assert_eq!(presenter.last_submission(), None, "the render thread presented nothing");
            drop(turn);
        }
        let presenter = target.camera.as_ref().unwrap();
        let deadline = Instant::now() + Duration::from_secs(5);
        while presenter.last_submission().is_none() && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(10));
        }
        assert!(
            matches!(presenter.last_submission(), Some((_, true))),
            "the worker presented the exact frame once it had the turn"
        );
    }

    /// While pacing cannot promise a free drawable (late or missing presented
    /// callbacks, an occluded window), the render thread never asks Core
    /// Animation for one, so it never waits out `nextDrawable`'s timeout.
    /// Each attempt returns at once and the frame is handed to the worker as
    /// a copy, which presents it. No camera owner is needed for that retry.
    /// (An unwindowed layer never withholds drawables, so what is checked is
    /// that the render thread does not present the frame itself.)
    #[test]
    #[cfg(target_os = "macos")]
    fn without_a_free_drawable_the_render_thread_hands_the_frame_to_the_worker() {
        use crate::native_api::FrameTarget;
        use std::time::{Duration, Instant};
        let Some(metal) = make_context() else {
            eprintln!("no Metal device; skipping");
            return;
        };
        let layer = CAMetalLayer::new();
        layer.setPixelFormat(objc2_metal::MTLPixelFormat::BGRA8Unorm);
        layer.setFramebufferOnly(false);
        layer.setDevice(Some(&metal.device));
        let mut ctx = metal.skia;
        let screen = layer_screen_surface(&mut ctx, 64, 64).unwrap();
        // SAFETY: the test thread is the render thread of this layer.
        let mut target = LayerTarget::new(unsafe { SendLayer::new_unchecked(layer) }, metal.queue);
        let mut state = scene_state(ctx.clone(), screen);
        target.initialize_renderer(&mut state);
        // What pacing answers while its submissions hold every drawable.
        target.set_scene_drawable_gate(std::sync::Arc::new(|| None));

        let mut presented = false;
        for _ in 0..100 {
            assert!(target.begin_frame(&mut ctx, &mut state));
            state.render(1000., &InstantClock::new());
            let started = Instant::now();
            let accepted = target.acquire_presentation(&mut ctx, &mut state);
            assert!(
                started.elapsed() < Duration::from_millis(250),
                "the render thread waited {:?} for a drawable",
                started.elapsed()
            );
            if accepted {
                assert_eq!(target.end_frame(&mut ctx), FramePresentOutcome::Presented);
                presented = true;
                break;
            }
            // The worker allocates the copy's texture meanwhile.
            std::thread::sleep(Duration::from_millis(5));
        }
        assert!(presented, "the frame was handed to the worker");
        let presenter = target.camera.as_ref().unwrap();
        assert_eq!(presenter.last_submission(), None, "the render thread presented nothing");

        let deadline = Instant::now() + Duration::from_secs(5);
        while presenter.last_submission().is_none() && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(10));
        }
        assert!(
            matches!(presenter.last_submission(), Some((_, true))),
            "the worker presented the exact frame"
        );
    }
}
