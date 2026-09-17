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

use objc2::rc::{autoreleasepool, Retained};
use objc2::runtime::ProtocolObject;
use objc2_metal::{
    MTLCommandBuffer, MTLCommandQueue, MTLCreateSystemDefaultDevice, MTLDevice, MTLDrawable,
};
use objc2_quartz_core::{CAMetalDrawable, CAMetalLayer};

use skia_safe::{
    gpu::{self, backend_render_targets, mtl, Budgeted, SurfaceOrigin},
    AlphaType, ColorType, ImageInfo, Surface,
};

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
) {
    present_drawable_observed(queue, drawable, None);
}

fn present_drawable_observed(
    queue: &ProtocolObject<dyn MTLCommandQueue>,
    drawable: Retained<ProtocolObject<dyn CAMetalDrawable>>,
    presented: Option<crate::native_api::PresentedFrameCallback>,
) {
    // Under device pressure `commandBuffer()` can return nil. Skip this present
    // (drop the drawable unpresented) rather than `.expect`-panicking — one
    // skipped present beats a dead render thread.
    let Some(command_buffer) = queue.commandBuffer() else {
        return;
    };
    let drawable: Retained<ProtocolObject<dyn MTLDrawable>> = (&drawable).into();
    if let Some(presented) = presented {
        let callback = std::sync::Mutex::new(Some(presented));
        let block = block2::RcBlock::new(
            move |drawable: std::ptr::NonNull<ProtocolObject<dyn MTLDrawable>>| {
                // Metal supplies a live drawable for the callback; zero means skipped.
                if unsafe { drawable.as_ref() }.presentedTime() > 0.0 {
                    if let Some(callback) =
                        callback.lock().unwrap_or_else(|e| e.into_inner()).take()
                    {
                        callback();
                    }
                }
            },
        );
        // Metal copies the valid block before this retained local is released.
        unsafe { drawable.addPresentedHandler(block2::RcBlock::as_ptr(&block)) };
    }
    command_buffer.presentDrawable(&drawable);
    command_buffer.commit();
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
/// The layer itself is NOT render-thread-exclusive: it re-derives `drawableSize`
/// from main-thread-owned `bounds`. `begin_frame` therefore cannot assume the
/// drawable matches the screen surface, and refuses to present one that does not.
pub struct LayerTarget {
    layer: SendLayer,
    queue: Retained<ProtocolObject<dyn MTLCommandQueue>>,
    /// The drawable acquired in `begin_frame`, presented + released in `end_frame`.
    pending: Option<Retained<ProtocolObject<dyn CAMetalDrawable>>>,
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
            let Some(drawable) = unsafe { self.layer.as_raw_unchecked() }.nextDrawable() else {
                // Pool momentarily exhausted — skip the frame. `nextDrawable`
                // usually BLOCKS (swapchain backpressure), so this is rare.
                return false;
            };
            #[cfg(debug_assertions)]
            self.debug_assert_device_parity();
            // SAFETY: same short render-role access as above; the previous raw
            // borrow ended before the mutable debug-latch update.
            let size = unsafe { self.layer.as_raw_unchecked() }.drawableSize();
            let (w, h) = (size.width as i32, size.height as i32);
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
            true
        })
    }

    fn end_frame_observed(
        &mut self,
        ctx: &mut gpu::DirectContext,
        presented: crate::native_api::PresentedFrameCallback,
    ) {
        ctx.flush_and_submit();
        if let Some(drawable) = self.pending.take() {
            autoreleasepool(|_| present_drawable_observed(&self.queue, drawable, Some(presented)));
        }
    }

    fn end_frame(&mut self, ctx: &mut gpu::DirectContext) {
        ctx.flush_and_submit();
        if let Some(drawable) = self.pending.take() {
            // The present's command buffer is autoreleased — drain it here.
            autoreleasepool(|_| present_drawable(&self.queue, drawable));
        }
    }
}
