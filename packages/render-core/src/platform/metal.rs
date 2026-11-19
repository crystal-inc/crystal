//! Apple-native Metal context + surface creation — the SINGLE Metal creation
//! path shared by the offscreen golden/bench harnesses and the interactive
//! `metal_window` example. Everything here is creation-only (the platform
//! boundary the spec mandates); the render loop that consumes these surfaces is
//! platform-agnostic.
//!
//! Lifted verbatim (same objc2 calls, same skia-safe calls, same pixel formats)
//! from the previously-duplicated inline sites — offscreen = RGBA8888 / Premul /
//! TopLeft, drawable = BGRA8888 / TopLeft — so pixels are byte-identical to
//! before this dedup.

use std::collections::VecDeque;

use objc2::rc::{autoreleasepool, Retained};
use objc2::runtime::ProtocolObject;
use objc2_metal::{
    MTLCommandBuffer, MTLCommandBufferStatus, MTLCommandQueue, MTLCreateSystemDefaultDevice,
    MTLDevice, MTLDrawable, MTLTexture,
};
use objc2_quartz_core::{CAMetalDrawable, CAMetalLayer};

use skia_safe::{
    gpu::{self, backend_render_targets, mtl, Budgeted, SurfaceOrigin},
    AlphaType, ColorType, ImageInfo, Surface,
};

use crate::native_api::{GpuFrameSpan, GpuTimingDrain};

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

/// Wrap a `CAMetalDrawable`'s texture into a Skia `Surface` — BGRA8888 / TopLeft
/// (the on-screen swapchain format). Replaces `metal_window.rs:71-98`'s inline
/// per-frame wrap.
pub fn wrap_drawable(
    skia: &mut gpu::DirectContext,
    drawable: &ProtocolObject<dyn CAMetalDrawable>,
    width: i32,
    height: i32,
) -> Option<Surface> {
    let texture_info =
        unsafe { mtl::TextureInfo::new(Retained::as_ptr(&drawable.texture()) as mtl::Handle) };
    let backend_render_target = backend_render_targets::make_mtl((width, height), &texture_info);
    gpu::surfaces::wrap_backend_render_target(
        skia,
        &backend_render_target,
        SurfaceOrigin::TopLeft,
        ColorType::BGRA8888,
        None,
        None,
    )
}

/// Present a drawable: a command buffer off `queue` → `presentDrawable` → commit.
/// Replaces `metal_window.rs:104-115`'s inline present.
pub fn present_drawable(
    queue: &ProtocolObject<dyn MTLCommandQueue>,
    drawable: Retained<ProtocolObject<dyn CAMetalDrawable>>,
) -> bool {
    present_drawable_observed(queue, drawable, None)
}

/// Present, and when `presented` is given, call it ONLY once Metal reports the
/// drawable on screen. A skipped present (device pressure, a drawable Metal
/// never showed) drops the callback uncalled, so a caller holding it can never
/// mistake a submitted frame for a visible one.
fn present_drawable_observed(
    queue: &ProtocolObject<dyn MTLCommandQueue>,
    drawable: Retained<ProtocolObject<dyn CAMetalDrawable>>,
    presented: Option<crate::native_api::PresentedFrameCallback>,
) -> bool {
    // Under device pressure `commandBuffer()` can return nil. Skip this present
    // (drop the drawable unpresented) rather than `.expect`-panicking — one
    // skipped present beats a dead render thread.
    let Some(command_buffer) = queue.commandBuffer() else {
        return false;
    };
    let drawable: Retained<ProtocolObject<dyn MTLDrawable>> = (&drawable).into();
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
    command_buffer.presentDrawable(&drawable);
    command_buffer.commit();
    true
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
/// It does NOT contain the wait for a drawable — the bracket opens after
/// `nextDrawable` returns, because that wait is display pacing and
/// `NativePresentMetrics::next_drawable_us` already reports it. Charging it to
/// the GPU would send a reader after the rasterizer for a frame that was idle.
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
/// updates visibility/scale, while the render thread acquires and presents Metal
/// drawables. Apple's [`nextDrawable`](https://developer.apple.com/documentation/quartzcore/cametallayer/nextdrawable())
/// contract explicitly describes blocking the calling thread, and the
/// [Metal drawable guidance](https://developer.apple.com/library/archive/documentation/3DDrawing/Conceptual/MTLBestPracticesGuide/Drawables.html)
/// treats drawable acquisition as the render loop's blocking boundary. It does
/// not turn arbitrary `CALayer` messaging into a safe cross-thread operation.
///
/// Therefore construction AND raw access are `unsafe`: each platform integration
/// must audit that main-thread code is limited to layer-tree properties and that
/// render-thread code is limited to device/drawable operations, with Core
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

/// On-screen [`FrameTarget`](crate::native_api::FrameTarget): each `begin_frame`
/// pulls a fresh `CAMetalLayer` drawable, wraps it into a Skia surface, and swaps
/// it in as `RenderState`'s screen; `end_frame` flushes the recorded GPU work and
/// presents that drawable. This is the exact target the Tauri shell reuses in
/// Phase 3.
///
/// DRAWABLE SIZE is normally driven on the render thread by the caller's `resize`
/// closure (it calls `setDrawableSize` synchronously with rebuilding the screen
/// surface to the same size).
///
/// The layer itself is NOT render-thread-exclusive: main-thread-owned bounds can
/// change `drawableSize` independently. `begin_frame` reconciles it with the
/// committed screen size before acquisition. A failed screen allocation therefore
/// keeps the previous output usable, including after independent bounds changes.
pub struct LayerTarget {
    layer: SendLayer,
    queue: Retained<ProtocolObject<dyn MTLCommandQueue>>,
    /// The drawable acquired in `begin_frame`, presented + released in `end_frame`.
    pending: Option<Retained<ProtocolObject<dyn CAMetalDrawable>>>,
    /// GPU-side frame timing. Armed only while somebody is reading frame metrics;
    /// see [`MetalGpuTimer`].
    timer: MetalGpuTimer,
    /// Debug-only latch: the one-time queue↔layer device-parity check has run.
    #[cfg(debug_assertions)]
    device_checked: bool,
}

impl LayerTarget {
    /// `layer` + `queue` are constructed on the render thread inside the host
    /// builder (both are !Send, so the target itself is !Send — only the builder
    /// closure crosses the thread boundary).
    pub fn new(layer: SendLayer, queue: Retained<ProtocolObject<dyn MTLCommandQueue>>) -> Self {
        Self {
            layer,
            queue,
            pending: None,
            timer: MetalGpuTimer::new(),
            #[cfg(debug_assertions)]
            device_checked: false,
        }
    }

    /// DEBUG-ONLY device-parity check, run once on the first drawable acquisition.
    /// The command queue and the layer MUST belong to the same `MTLDevice` — a
    /// cross-device pairing has undefined present ordering. Checked HERE (not in
    /// `new`) because a `CAMetalLayer`'s `device` is only reliably set once Core
    /// Animation has vended its first drawable (the main thread may attach the
    /// layer to the view before its device is assigned); `begin_frame`'s first
    /// successful `nextDrawable` is the earliest point BOTH devices are known.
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
}

impl crate::native_api::FrameTarget for LayerTarget {
    fn initialize_renderer(&mut self, state: &mut crate::render::RenderState) {
        configure_renderer(state, self.queue.clone());
    }

    fn begin_frame(
        &mut self,
        ctx: &mut gpu::DirectContext,
        state: &mut crate::render::RenderState,
    ) -> bool {
        // PER-FRAME AUTORELEASEPOOL (the spike's obligation): the drawable + the
        // transient wrap objects are autoreleased; draining the pool each frame
        // keeps render-thread memory bounded. The acquired drawable is `Retained`,
        // so it ESCAPES the pool (stashed in `pending`); the Skia `Surface` holds
        // its own refs, so it survives the pool too.
        autoreleasepool(|_| {
            // SAFETY: `begin_frame` runs only on the render thread and restricts
            // raw access to drawable acquisition/metadata, the audited render
            // role of this handle.
            let layer = unsafe { self.layer.as_raw_unchecked() };
            let (width, height) = state.screen_size();
            let committed = objc2_core_foundation::CGSize::new(width as f64, height as f64);
            if layer.drawableSize() != committed {
                layer.setDrawableSize(committed);
            }
            let Some(drawable) = layer.nextDrawable() else {
                // Pool momentarily exhausted — skip the frame. `nextDrawable`
                // usually BLOCKS (swapchain backpressure), so this is rare.
                return false;
            };
            #[cfg(debug_assertions)]
            self.debug_assert_device_parity();
            // Bounds can change again during acquisition. The acquired texture,
            // not mutable layer metadata, determines the surface we can wrap.
            let texture = drawable.texture();
            let (w, h) = (texture.width() as i32, texture.height() as i32);
            // Never present a drawable nothing will draw into. `swap_screen` is
            // same-size only: on a mismatch it keeps the OLD screen surface, the
            // frame renders into that, and `end_frame` would present this
            // never-drawn one — a transparent frame, i.e. a see-through hole in
            // the canvas. Dropping it takes the established skipped-frame path;
            // the scene stays dirty and CA keeps showing the last drawable.
            if state.screen_size() != (w, h) {
                return false;
            }
            let Some(surface) = wrap_drawable(ctx, &drawable, w, h) else {
                return false; // wrap failed — drop the drawable, skip this frame.
            };
            state.swap_screen(surface);
            self.pending = Some(drawable);
            // AFTER the drawable, deliberately. `nextDrawable` blocks on swapchain
            // backpressure, and that wait is display pacing rather than GPU cost —
            // `next_drawable_us` already reports it, and charging it to the GPU
            // would point a reader at the rasterizer for an idle frame.
            self.timer.open_frame(&self.queue);
            true
        })
    }

    fn end_frame(
        &mut self,
        ctx: &mut gpu::DirectContext,
    ) -> crate::native_api::FramePresentOutcome {
        self.finish_frame(ctx, None)
    }

    fn end_frame_observed(
        &mut self,
        ctx: &mut gpu::DirectContext,
        presented: crate::native_api::PresentedFrameCallback,
    ) -> crate::native_api::FramePresentOutcome {
        self.finish_frame(ctx, Some(presented))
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
    /// The one frame-finishing path: flush, present (observed or not), and
    /// close or abort the GPU bracket on the same evidence.
    fn finish_frame(
        &mut self,
        ctx: &mut gpu::DirectContext,
        observer: Option<crate::native_api::PresentedFrameCallback>,
    ) -> crate::native_api::FramePresentOutcome {
        ctx.flush_and_submit();
        let presented = if let Some(drawable) = self.pending.take() {
            // The present's command buffer is autoreleased — drain it here.
            autoreleasepool(|_| present_drawable_observed(&self.queue, drawable, observer))
        } else {
            false
        };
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
