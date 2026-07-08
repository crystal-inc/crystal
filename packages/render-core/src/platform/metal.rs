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

use objc2::rc::Retained;
use objc2::runtime::ProtocolObject;
use objc2_metal::{
    MTLCommandBuffer, MTLCommandQueue, MTLCreateSystemDefaultDevice, MTLDevice, MTLDrawable,
};
use objc2_quartz_core::CAMetalDrawable;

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
pub fn offscreen_surface(skia: &mut gpu::DirectContext, width: i32, height: i32) -> Option<Surface> {
    let image_info = ImageInfo::new((width, height), ColorType::RGBA8888, AlphaType::Premul, None);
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
    let command_buffer = queue.commandBuffer().expect("unable to get command buffer");
    let drawable: Retained<ProtocolObject<dyn MTLDrawable>> = (&drawable).into();
    command_buffer.presentDrawable(&drawable);
    command_buffer.commit();
}
