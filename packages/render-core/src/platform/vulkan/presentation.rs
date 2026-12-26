//! Present a copy of RenderState's persistent screen. Swapchain images are
//! transient destinations, never the source of a readback or an export.

use std::{path::Path, sync::Arc};

use ash::vk;
use raw_window_handle::{RawDisplayHandle, RawWindowHandle};
use skia_safe::{gpu::DirectContext, Surface};

use super::{
    device::WindowSurface,
    gpu_timing::GpuTimer,
    offscreen_surface,
    retirement::Retirement,
    swapchain::{Swapchain, WindowError},
    VulkanDevice,
};
use crate::{
    native_api::{BuiltTarget, FramePresentOutcome, FrameTarget, GpuTimingDrain},
    render::RenderState,
};

/// Wayland attaches and commits the swapchain buffer inside vkQueuePresentKHR.
/// Apply any viewport crop to the actual drawable before that call and only
/// reuse its extent for independent viewport commits after acceptance.
#[cfg(target_os = "linux")]
pub trait WaylandViewport: Send + Sync {
    fn before_present(&self, width: i32, height: i32);
    fn after_present(&self, accepted: bool);
}

/// Build on the render thread, inside the closure passed to RenderHost.
/// Pass `None` to use the system Vulkan loader.
///
/// # Safety
/// The handles must identify the same window and remain valid for Vulkan
/// on this thread until the host has shut down. The UI thread must continue
/// pumping window messages during both startup and shutdown. An explicit
/// loader must be a trusted library with the Vulkan loader ABI.
pub unsafe fn build_window(
    display: RawDisplayHandle,
    window: RawWindowHandle,
    width: i32,
    height: i32,
    loader: Option<&Path>,
) -> Result<BuiltTarget, String> {
    unsafe {
        build_window_with_viewport(
            display,
            window,
            width,
            height,
            loader,
            #[cfg(target_os = "linux")]
            None,
        )
    }
}

/// Like [`build_window`], with an optional Wayland crop on the same surface.
///
/// # Safety
/// The handle and loader requirements of [`build_window`] apply. The
/// viewport's surface must remain alive through shutdown.
pub unsafe fn build_window_with_viewport(
    display: RawDisplayHandle,
    window: RawWindowHandle,
    width: i32,
    height: i32,
    loader: Option<&Path>,
    #[cfg(target_os = "linux")] viewport: Option<Arc<dyn WaylandViewport>>,
) -> Result<BuiltTarget, String> {
    if width <= 0 || height <= 0 {
        return Err("Vulkan requires a nonempty initial screen".into());
    }
    let (device, window) = unsafe { VulkanDevice::for_window(display, window, loader) }?;
    let mut ctx = device.make_context()?;
    let screen = offscreen_surface(&mut ctx, width, height)
        .ok_or("could not create the persistent Vulkan screen")?;
    let mut target = WindowTarget {
        #[cfg(target_os = "linux")]
        viewport,
        swapchain: None,
        retired: Retirement::default(),
        window,
        restoring: false,
        timer: None,
        measuring: false,
        timing_supported: device.timestamp_scale.is_some(),
        failure: None,
        device,
    };
    // Report unsupported formats or image usage before announcing readiness.
    // A window minimized during startup can have a zero-sized drawable.
    if let Err(error) = target.prepare(&mut ctx, &screen) {
        target.handle_error(error)?;
    }
    Ok(BuiltTarget {
        ctx,
        screen,
        target: Box::new(target),
        resize: Box::new(offscreen_surface),
    })
}

struct WindowTarget {
    #[cfg(target_os = "linux")]
    viewport: Option<Arc<dyn WaylandViewport>>,
    swapchain: Option<Swapchain>,
    retired: Retirement,
    window: WindowSurface,
    restoring: bool,
    timer: Option<GpuTimer>,
    measuring: bool,
    timing_supported: bool,
    failure: Option<String>,
    device: Arc<VulkanDevice>,
}

impl WindowTarget {
    fn prepare(&mut self, ctx: &mut DirectContext, screen: &Surface) -> Result<bool, WindowError> {
        Swapchain::prepare(
            &mut self.swapchain,
            &mut self.retired,
            &self.device,
            &self.window,
            ctx,
            vk::Extent2D {
                width: screen.width() as u32,
                height: screen.height() as u32,
            },
        )
    }

    fn acquire(&mut self, ctx: &mut DirectContext, screen: &Surface) -> Result<bool, WindowError> {
        if !self.prepare(ctx, screen)? {
            return Ok(false);
        }
        self.swapchain
            .as_mut()
            .expect("prepared swapchain")
            .acquire(screen)
    }

    fn close_surface(&mut self) {
        if let Some(chain) = self.swapchain.take() {
            drop(chain.retire());
        }
        self.retired = Retirement::default();
    }

    fn handle_error(&mut self, error: WindowError) -> Result<(), String> {
        match error {
            WindowError::Fatal(message) => Err(message),
            WindowError::SurfaceLost if self.restoring => {
                Err("Replacement Vulkan surface lost before presentation".into())
            }
            WindowError::SurfaceLost => {
                self.close_surface();
                self.restoring = true;
                self.window.recreate(&self.device)
            }
        }
    }

    fn accepted(&mut self, result: Result<bool, WindowError>) -> bool {
        match result {
            Ok(accepted) => accepted,
            Err(error) => {
                self.failure = self.handle_error(error).err();
                false
            }
        }
    }
}

impl Drop for WindowTarget {
    fn drop(&mut self) {
        self.close_surface();
    }
}

impl FrameTarget for WindowTarget {
    fn terminal_error(&self) -> Option<&str> {
        self.failure.as_deref()
    }

    fn discard_derived_resources(&mut self) {
        Swapchain::discard(&mut self.swapchain);
        if let Err(message) = self.retired.collect() {
            self.failure = Some(message);
        }
    }

    fn begin_frame(&mut self, _ctx: &mut DirectContext, _state: &mut RenderState) -> bool {
        self.failure.is_none()
    }

    fn prepare_idle_zoom_overview(&mut self, state: &mut RenderState) -> bool {
        state.prepare_idle_zoom_overview()
    }

    fn supports_gpu_timing(&self) -> bool {
        self.timing_supported
    }

    fn set_gpu_timing_enabled(&mut self, enabled: bool) {
        if enabled && self.timing_supported && self.timer.is_none() {
            self.timer = GpuTimer::new(&self.device).ok();
            self.timing_supported = self.timer.is_some();
        }
        self.measuring = enabled && self.timing_supported;
    }

    fn drain_gpu_timing(&mut self) -> GpuTimingDrain {
        self.timer
            .as_mut()
            .map_or_else(GpuTimingDrain::default, GpuTimer::drain)
    }

    fn submit_scene(&mut self, ctx: &mut DirectContext) -> bool {
        let flush = ctx.flush(None);
        if let Some(timer) = &mut self.timer {
            timer.open(self.measuring);
        }
        // Like flush_and_submit, submit even if flushing failed.
        let submitted = ctx.submit(skia_safe::gpu::SyncCpu::No);
        if let Some(timer) = &mut self.timer {
            timer.close();
        }
        if flush.is_err() || !submitted {
            self.failure = Some(format!(
                "Vulkan scene submission failed (flush {flush:?}, submit {submitted})"
            ));
            return false;
        }
        true
    }

    fn acquire_presentation(&mut self, ctx: &mut DirectContext, state: &mut RenderState) -> bool {
        let result = self.acquire(ctx, state.screen_surface_mut());
        self.accepted(result)
    }

    fn end_frame(&mut self, ctx: &mut DirectContext) -> FramePresentOutcome {
        let Some(chain) = &mut self.swapchain else {
            return FramePresentOutcome::Failed;
        };
        // FIFO acceptance says nothing about display time. Keep the default
        // unobserved callback so the scheduler never waits for a timestamp.
        let result = chain.draw_and_present(
            ctx,
            &mut self.retired,
            #[cfg(target_os = "linux")]
            self.viewport.as_deref(),
        );
        if self.accepted(result) {
            self.restoring = false;
            FramePresentOutcome::Presented
        } else {
            FramePresentOutcome::Failed
        }
    }
}
