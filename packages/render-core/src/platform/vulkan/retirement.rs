//! Resources held by WSI can outlive the GPU work and the Skia wrappers.
//! https://docs.vulkan.org/samples/latest/samples/api/swapchain_recreation/README.html

use std::sync::Arc;

use ash::{khr, vk};

use super::VulkanDevice;

#[derive(Default)]
struct ImageSync {
    rendered: vk::Semaphore,
    fence: vk::Fence,
    enqueued: bool,
}

pub(super) struct PresentResources {
    pub device: Arc<VulkanDevice>,
    pub api: khr::swapchain::Device,
    pub handle: vk::SwapchainKHR,
    images: Vec<ImageSync>,
}

impl PresentResources {
    pub fn new(
        device: &Arc<VulkanDevice>,
        api: khr::swapchain::Device,
        handle: vk::SwapchainKHR,
    ) -> Self {
        Self {
            device: Arc::clone(device),
            api,
            handle,
            images: Vec::new(),
        }
    }

    pub fn add_image(&mut self) -> Result<(), String> {
        let rendered = self.semaphore()?;
        self.images.push(ImageSync {
            rendered,
            ..Default::default()
        });
        Ok(())
    }

    pub fn semaphore(&self) -> Result<vk::Semaphore, String> {
        unsafe {
            self.device
                .device
                .create_semaphore(&vk::SemaphoreCreateInfo::default(), None)
        }
        .map_err(|e| format!("creating Vulkan semaphore: {e}"))
    }

    pub fn rendered(&self, index: u32) -> vk::Semaphore {
        self.images[index as usize].rendered
    }

    pub fn was_presented(&self, index: u32) -> bool {
        self.images[index as usize].enqueued
    }

    pub fn needs_successor(&self) -> bool {
        !self.device.present_fences && self.images.iter().any(|i| i.enqueued)
    }

    /// The caller has submitted the GPU wait for acquisition before the
    /// signal of this image's semaphore. Only reset a fence after its own
    /// present has signalled it. A fence is not evidence of display.
    pub fn present(&mut self, index: u32) -> Result<bool, vk::Result> {
        let image = &mut self.images[index as usize];
        let device = &self.device.device;
        if self.device.present_fences {
            if image.fence == vk::Fence::null() {
                image.fence =
                    unsafe { device.create_fence(&vk::FenceCreateInfo::default(), None)? };
            } else if image.enqueued {
                unsafe {
                    device.wait_for_fences(&[image.fence], true, u64::MAX)?;
                    device.reset_fences(&[image.fence])?;
                }
                image.enqueued = false;
            }
        }
        let wait = [image.rendered];
        let handles = [self.handle];
        let indices = [index];
        let mut info = vk::PresentInfoKHR::default()
            .wait_semaphores(&wait)
            .swapchains(&handles)
            .image_indices(&indices);
        let fences = [image.fence];
        let mut completion = vk::SwapchainPresentFenceInfoEXT::default().fences(&fences);
        if self.device.present_fences {
            info = info.push_next(&mut completion);
        }
        let result = unsafe { self.api.queue_present(self.device.queue, &info) };
        // Surface rejection still enqueues the wait. Allocation failure
        // does not, so waiting for that unsignalled fence would deadlock.
        image.enqueued = matches!(
            result,
            Ok(_)
                | Err(vk::Result::ERROR_OUT_OF_DATE_KHR
                    | vk::Result::ERROR_SURFACE_LOST_KHR
                    | vk::Result::ERROR_FULL_SCREEN_EXCLUSIVE_MODE_LOST_EXT)
        );
        result
    }
}

impl Drop for PresentResources {
    fn drop(&mut self) {
        unsafe {
            let device = &self.device.device;
            for image in &self.images {
                if image.fence != vk::Fence::null() {
                    if image.enqueued {
                        let _ = device.wait_for_fences(&[image.fence], true, u64::MAX);
                    }
                    device.destroy_fence(image.fence, None);
                }
                device.destroy_semaphore(image.rendered, None);
            }
            self.api.destroy_swapchain(self.handle, None);
        }
    }
}

/// Without maintenance1, keep old chains until a previously presented FIFO
/// image from their successor has been reacquired AND the GPU has consumed
/// its acquire semaphore. More resizes can intervene before that happens.
#[derive(Default)]
pub(super) struct Retirement {
    waiting: Vec<PresentResources>,
    completed_after: Option<(vk::Fence, usize)>,
}

impl Retirement {
    pub fn retain(&mut self, resources: PresentResources) {
        if resources.needs_successor() {
            self.waiting.push(resources);
        }
    }

    pub fn after_draw(&mut self, current: &PresentResources, index: u32) -> Result<(), String> {
        if self.waiting.is_empty()
            || self.completed_after.is_some()
            || !current.was_presented(index)
        {
            return Ok(());
        }
        // A single queue marker follows Ganesh's wait. Poll on later frames,
        // without blocking the CPU or inserting a marker on ordinary frames.
        let device = &current.device.device;
        unsafe {
            let fence = device
                .create_fence(&vk::FenceCreateInfo::default(), None)
                .map_err(|e| format!("creating Vulkan retirement fence: {e}"))?;
            if let Err(e) = device.queue_submit(current.device.queue, &[], fence) {
                device.destroy_fence(fence, None);
                return Err(format!("submitting Vulkan retirement fence: {e}"));
            }
            self.completed_after = Some((fence, self.waiting.len()));
        }
        Ok(())
    }

    pub fn collect(&mut self) -> Result<(), String> {
        if let Some((fence, count)) = self.completed_after {
            let device = &self.waiting[0].device.device;
            if unsafe { device.get_fence_status(fence) }
                .map_err(|e| format!("polling Vulkan retirement fence: {e}"))?
            {
                unsafe { device.destroy_fence(fence, None) };
                self.completed_after = None;
                self.waiting.drain(..count);
            }
        }
        Ok(())
    }
}

impl Drop for Retirement {
    fn drop(&mut self) {
        // Shutdown or loss of the native surface has no further successor.
        // On baseline WSI this is the unavoidable queue-idle limitation.
        if let Some((fence, _)) = self.completed_after {
            let device = &self.waiting[0].device.device;
            unsafe {
                let _ = device.wait_for_fences(&[fence], true, u64::MAX);
                device.destroy_fence(fence, None);
            }
        }
    }
}
