//! One FIFO swapchain per canvas. Ganesh owns the layout transitions and the
//! GPU draw. A semaphore signalled by that draw belongs to the image, so it
//! cannot be signalled again until WSI gives that same image back.

use std::sync::Arc;

use ash::{khr, vk, vk::Handle};
use skia_safe::{
    gpu::{self, vk as sk_vk, DirectContext},
    surfaces::BackendSurfaceAccess,
    BlendMode, ColorType, Paint, SamplingOptions, Surface,
};

use super::{
    device::WindowSurface,
    retirement::{PresentResources, Retirement},
    VulkanDevice,
};

// FIFO can keep every image until the next refresh. An immediate NOT_READY
// would end an explicit settle and make an autonomous host skip its next
// turn. Give WSI one 24 Hz refresh, but never wait indefinitely on a hidden
// window. The host can process pending reads and shutdown after this wait.
const ACQUIRE_TIMEOUT_NS: u64 = 1_000_000_000 / 24;

pub(super) enum WindowError {
    SurfaceLost,
    Fatal(String),
}

impl From<String> for WindowError {
    fn from(message: String) -> Self {
        Self::Fatal(message)
    }
}

impl From<&str> for WindowError {
    fn from(message: &str) -> Self {
        Self::Fatal(message.into())
    }
}

fn wsi_error(action: &str, error: vk::Result) -> WindowError {
    match error {
        vk::Result::ERROR_SURFACE_LOST_KHR => WindowError::SurfaceLost,
        _ => WindowError::Fatal(format!("{action}: {error}")),
    }
}

pub(super) struct Swapchain {
    images: Vec<Surface>,
    present: PresentResources,
    extent: vk::Extent2D,
    obsolete: bool,
    pending: Option<(u32, Surface)>,
}

impl Swapchain {
    pub fn prepare(
        active: &mut Option<Self>,
        retired: &mut Retirement,
        device: &Arc<VulkanDevice>,
        window: &WindowSurface,
        ctx: &mut DirectContext,
        screen_size: vk::Extent2D,
    ) -> Result<bool, WindowError> {
        retired.collect()?;
        let surface = window.handle;
        let caps = unsafe {
            window
                .api
                .get_physical_device_surface_capabilities(device.physical, surface)
        }
        .map_err(|e| wsi_error("querying Vulkan surface capabilities", e))?;
        // Win32 reports the live child-window client size as `current_extent`,
        // which trails `resize_surface` until the UI thread resizes the child.
        // Track the extent the swapchain actually has, so the next acquire
        // after that resize replaces a chain built for the trailing size.
        let extent = surface_extent(&caps, screen_size);
        if extent.width == 0 || extent.height == 0 {
            if let Some(chain) = active {
                chain.obsolete = true;
            }
            return Ok(false);
        }
        if active.as_ref().is_some_and(|chain| {
            !chain.obsolete && chain.pending.is_none() && chain.extent == extent
        }) {
            return Ok(true);
        }
        let formats = unsafe {
            window
                .api
                .get_physical_device_surface_formats(device.physical, surface)
        }
        .map_err(|e| wsi_error("querying Vulkan surface formats", e))?;
        let format =
            surface_format(&formats).ok_or("Vulkan surface has no 8-bit UNORM sRGB format")?;
        let alpha = [
            vk::CompositeAlphaFlagsKHR::PRE_MULTIPLIED,
            vk::CompositeAlphaFlagsKHR::OPAQUE,
            vk::CompositeAlphaFlagsKHR::INHERIT,
        ]
        .into_iter()
        .find(|mode| caps.supported_composite_alpha.contains(*mode))
        .ok_or("Vulkan surface requires unsupported straight alpha")?;
        // Ganesh also requires both transfer bits when importing a render target.
        let usage = vk::ImageUsageFlags::COLOR_ATTACHMENT
            | vk::ImageUsageFlags::TRANSFER_SRC
            | vk::ImageUsageFlags::TRANSFER_DST;
        if !caps.supported_usage_flags.contains(usage) {
            return Err("Vulkan surface lacks the image usage required by Ganesh".into());
        }
        let mut count = caps.min_image_count.saturating_add(1);
        if caps.max_image_count != 0 {
            count = count.min(caps.max_image_count);
        }
        // Passing oldSwapchain retires it even on creation failure. Drop
        // Ganesh wrappers before WSI is allowed to free unacquired images.
        let old = active.take().map(Self::retire);
        let info = vk::SwapchainCreateInfoKHR::default()
            .old_swapchain(
                old.as_ref()
                    .map_or(vk::SwapchainKHR::null(), |old| old.handle),
            )
            .surface(surface)
            .min_image_count(count)
            .image_format(format)
            .image_color_space(vk::ColorSpaceKHR::SRGB_NONLINEAR)
            .image_extent(extent)
            .image_array_layers(1)
            .image_usage(usage)
            .image_sharing_mode(vk::SharingMode::EXCLUSIVE)
            .pre_transform(caps.current_transform)
            .composite_alpha(alpha)
            .present_mode(vk::PresentModeKHR::FIFO)
            .clipped(true);
        let api = khr::swapchain::Device::new(device.instance(), &device.device);
        let result = unsafe { api.create_swapchain(&info, None) };
        if let Some(old) = old {
            retired.retain(old);
        }
        let handle = match result {
            Ok(handle) => handle,
            Err(vk::Result::ERROR_OUT_OF_DATE_KHR) => return Ok(false),
            Err(error) => return Err(wsi_error("creating Vulkan swapchain", error)),
        };
        // Establish ownership before any subsequent fallible allocation.
        let mut chain = Self {
            present: PresentResources::new(device, api, handle),
            extent,
            images: Vec::new(),
            pending: None,
            obsolete: false,
        };
        let images = unsafe { chain.present.api.get_swapchain_images(handle) }
            .map_err(|e| format!("getting Vulkan swapchain images: {e}"))?;
        for image in images {
            let surface = wrap_image(ctx, image, &info, device.family).ok_or_else(|| {
                format!("Ganesh could not wrap Vulkan swapchain format {format:?}")
            })?;
            chain.present.add_image()?;
            chain.images.push(surface);
        }
        *active = Some(chain);
        Ok(true)
    }

    pub fn discard(active: &mut Option<Self>) {
        if let Some(chain) = active {
            chain.release_wrappers();
            // Without present fences keep only the WSI objects needed to
            // replace this chain on restore. No acquire from it is legal here.
            if !chain.present.needs_successor() {
                *active = None;
            }
        }
    }

    fn release_wrappers(&mut self) {
        if self.images.is_empty() {
            return;
        }
        // Ganesh and WSI share the queue. This drains GPU use of the wrappers,
        // not WSI use of the semaphores and handle, which outlive this object.
        let device = &self.present.device;
        unsafe {
            let _ = device.device.queue_wait_idle(device.queue);
        }
        self.obsolete = true;
        self.pending = None;
        self.images.clear();
    }

    pub fn retire(mut self) -> PresentResources {
        self.release_wrappers();
        self.present
    }

    pub fn acquire(&mut self, screen: &Surface) -> Result<bool, WindowError> {
        let device = &self.present.device;
        let available = self.present.semaphore()?;
        let acquired = unsafe {
            self.present.api.acquire_next_image(
                self.present.handle,
                ACQUIRE_TIMEOUT_NS,
                available,
                vk::Fence::null(),
            )
        };
        let (index, suboptimal) = match acquired {
            Ok(pair) => pair,
            Err(error) => {
                unsafe { device.device.destroy_semaphore(available, None) };
                return match error {
                    vk::Result::NOT_READY | vk::Result::TIMEOUT => Ok(false),
                    vk::Result::ERROR_OUT_OF_DATE_KHR => {
                        self.obsolete = true;
                        Ok(false)
                    }
                    _ => Err(wsi_error("acquiring Vulkan swapchain image", error)),
                };
            }
        };
        self.pending = Some((index, screen.clone()));
        self.obsolete = suboptimal;
        let image = &mut self.images[index as usize];
        let wait = unsafe { gpu::backend_semaphores::make_vk(available.as_raw() as _) };
        // Transfer this single-use acquire semaphore to Ganesh. It is
        // destroyed only after its GPU wait, independent of presentation.
        if !image.wait(&[wait], true) {
            // A rejected wait leaves ownership with the caller. Consume the
            // acquire signal before retiring the image and its semaphore.
            let semaphores = [available];
            let stages = [vk::PipelineStageFlags::ALL_COMMANDS];
            let submit = vk::SubmitInfo::default()
                .wait_semaphores(&semaphores)
                .wait_dst_stage_mask(&stages);
            unsafe {
                let _ = device
                    .device
                    .queue_submit(device.queue, &[submit], vk::Fence::null());
                let _ = device.device.queue_wait_idle(device.queue);
                device.device.destroy_semaphore(available, None);
            }
            return Err("Ganesh rejected the Vulkan image acquisition wait".into());
        }

        Ok(true)
    }

    pub fn draw_and_present(
        &mut self,
        ctx: &mut DirectContext,
        retired: &mut Retirement,
        #[cfg(target_os = "linux")] viewport: Option<&dyn super::WaylandViewport>,
    ) -> Result<bool, WindowError> {
        let (index, mut screen) = self.pending.take().ok_or("no Vulkan image acquired")?;
        let image = &mut self.images[index as usize];
        // A window resize and the matching viewport commit can cross in
        // flight. Fill the entire drawable even during the size mismatch.
        let sx = image.width() as f32 / screen.width() as f32;
        let sy = image.height() as f32 / screen.height() as f32;
        let canvas = image.canvas();
        canvas.save();
        canvas.scale((sx, sy));
        let mut paint = Paint::default();
        paint.set_blend_mode(BlendMode::Src);
        screen.draw(canvas, (0., 0.), SamplingOptions::default(), Some(&paint));
        canvas.restore();

        let mut signal = [unsafe {
            gpu::backend_semaphores::make_vk(self.present.rendered(index).as_raw() as _)
        }];
        let mut flush = gpu::FlushInfo::default();
        // `signal` lives through the flush and the image owns the semaphore
        // through presentation. Present requests PRESENT_SRC_KHR from Ganesh.
        unsafe { flush.set_signal_semaphores(&mut signal) };
        let result = ctx.flush_surface_with_access(image, BackendSurfaceAccess::Present, &flush);
        // Even a failed flush may have enqueued work. Submit it, but never
        // enqueue a presentation wait unless both operations succeeded.
        let submitted = ctx.submit(gpu::SyncCpu::No);
        if !submitted || !matches!(result, Ok(gpu::SemaphoresSubmitted::Yes)) {
            return Err(format!(
                "Vulkan drawable submission failed (flush {result:?}, submit {submitted})"
            )
            .into());
        }
        retired.after_draw(&self.present, index)?;
        #[cfg(target_os = "linux")]
        if let Some(viewport) = viewport {
            viewport.before_present(image.width(), image.height());
        }
        let result = self.present.present(index);
        #[cfg(target_os = "linux")]
        if let Some(viewport) = viewport {
            viewport.after_present(result.is_ok());
        }
        match result {
            Ok(suboptimal) => {
                self.obsolete |= suboptimal;
                Ok(true)
            }
            Err(vk::Result::ERROR_OUT_OF_DATE_KHR) => {
                self.obsolete = true;
                Ok(false)
            }
            Err(error) => Err(wsi_error("presenting Vulkan swapchain image", error)),
        }
    }
}

fn surface_extent(caps: &vk::SurfaceCapabilitiesKHR, size: vk::Extent2D) -> vk::Extent2D {
    if caps.current_extent.width != u32::MAX {
        return caps.current_extent;
    }
    let min = caps.min_image_extent;
    let max = caps.max_image_extent;
    vk::Extent2D {
        width: size.width.max(min.width).min(max.width),
        height: size.height.max(min.height).min(max.height),
    }
}

fn surface_format(formats: &[vk::SurfaceFormatKHR]) -> Option<vk::Format> {
    [vk::Format::B8G8R8A8_UNORM, vk::Format::R8G8B8A8_UNORM]
        .into_iter()
        .find(|wanted| {
            formats.iter().any(|f| {
                f.color_space == vk::ColorSpaceKHR::SRGB_NONLINEAR
                    && (f.format == *wanted || f.format == vk::Format::UNDEFINED)
            })
        })
}

fn wrap_image(
    ctx: &mut DirectContext,
    image: vk::Image,
    swapchain: &vk::SwapchainCreateInfoKHR<'_>,
    family: u32,
) -> Option<Surface> {
    let (format, color) = match swapchain.image_format {
        vk::Format::B8G8R8A8_UNORM => (sk_vk::Format::B8G8R8A8_UNORM, ColorType::BGRA8888),
        vk::Format::R8G8B8A8_UNORM => (sk_vk::Format::R8G8B8A8_UNORM, ColorType::RGBA8888),
        _ => return None,
    };
    // WSI owns the allocation. The retained wrapper tracks each subsequent
    // image layout after the initial UNDEFINED -> color attachment transition.
    let mut info = unsafe {
        sk_vk::ImageInfo::new(
            image.as_raw() as _,
            Default::default(),
            sk_vk::ImageTiling::OPTIMAL,
            sk_vk::ImageLayout::UNDEFINED,
            format,
            1,
            family,
            None,
            None,
            None,
        )
    };
    info.image_usage_flags = swapchain.image_usage.as_raw();
    let extent = swapchain.image_extent;
    let target =
        gpu::backend_render_targets::make_vk((extent.width as i32, extent.height as i32), &info);
    gpu::surfaces::wrap_backend_render_target(
        ctx,
        &target,
        gpu::SurfaceOrigin::TopLeft,
        color,
        None,
        None,
    )
}
