//! A small, immutable, scene-only texture shared by Skia and the camera presenter.
use crate::native_api::CameraPose;
use objc2::{rc::Retained, runtime::ProtocolObject};
use objc2_metal::{
    MTLDevice, MTLPixelFormat, MTLStorageMode, MTLTexture, MTLTextureDescriptor, MTLTextureUsage,
};
use skia_safe::{
    gpu::{self, backend_textures, mtl, Mipmapped, SurfaceOrigin},
    AlphaType, ColorType, Image, Surface,
};
use std::sync::Arc;

pub(crate) struct ZoomOverview {
    pose: CameraPose,
    pub(crate) texture: Retained<ProtocolObject<dyn MTLTexture>>,
}

// Allocated separately from both texture pools and written only once. The scene
// queue submits that write before any frame referencing it can be published.
unsafe impl Send for ZoomOverview {}
unsafe impl Sync for ZoomOverview {}

impl ZoomOverview {
    /// The same texture, painted again for another camera.
    pub(crate) fn at(&self, pose: CameraPose) -> Self {
        Self {
            pose,
            texture: self.texture.clone(),
        }
    }

    /// Maps destination pixels back into the original wide viewport. Both
    /// compositors use this transform, including the same resize/DPR guard.
    pub(crate) fn projection(&self, destination: CameraPose) -> Option<[f32; 3]> {
        self.pose.projection(destination)
    }
}

fn overview_descriptor(size: (i32, i32)) -> Retained<MTLTextureDescriptor> {
    let desc = unsafe {
        MTLTextureDescriptor::texture2DDescriptorWithPixelFormat_width_height_mipmapped(
            MTLPixelFormat::BGRA8Unorm,
            size.0 as usize,
            size.1 as usize,
            false,
        )
    };
    desc.setStorageMode(MTLStorageMode::Private);
    desc.setUsage(MTLTextureUsage::RenderTarget | MTLTextureUsage::ShaderRead);
    desc
}

/// Includes the device layout and alignment of this private BGRA texture.
pub(crate) fn overview_allocation_bytes(
    device: &ProtocolObject<dyn MTLDevice>,
    size: (i32, i32),
) -> usize {
    let layout = device
        .heapTextureSizeAndAlignWithDescriptor(&overview_descriptor(size))
        .size;
    unsafe extern "C" {
        fn getpagesize() -> std::ffi::c_int;
    }
    // A standalone private texture can occupy a whole VM page past the
    // suballocation layout (512² BGRA on Apple Silicon: 1,056,768 vs 1,064,960).
    // SAFETY: Darwin's getpagesize takes no arguments and returns a positive size.
    layout.next_multiple_of(unsafe { getpagesize() } as usize)
}

pub(crate) fn make_overview(
    device: &ProtocolObject<dyn MTLDevice>,
    ctx: &mut gpu::DirectContext,
    pose: CameraPose,
    size: (i32, i32),
) -> Option<(Surface, Image, Arc<ZoomOverview>)> {
    let desc = overview_descriptor(size);
    let texture = device.newTextureWithDescriptor(&desc)?;
    // Both Skia wrappers use this same externally owned Metal allocation.
    // It is never rented from or returned to Skia's scratch texture pool.
    let info = unsafe { mtl::TextureInfo::new(Retained::as_ptr(&texture) as mtl::Handle) };
    let backend =
        unsafe { backend_textures::make_mtl(size, Mipmapped::No, &info, "zoom-overview") };
    let surface = gpu::surfaces::wrap_backend_texture(
        ctx,
        &backend,
        SurfaceOrigin::TopLeft,
        None,
        ColorType::BGRA8888,
        None,
        None,
    )?;
    let image = gpu::images::borrow_texture_from(
        ctx,
        &backend,
        SurfaceOrigin::TopLeft,
        ColorType::BGRA8888,
        AlphaType::Premul,
        None,
    )?;
    Some((surface, image, Arc::new(ZoomOverview { pose, texture })))
}
