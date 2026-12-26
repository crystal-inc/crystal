//! Optional GPU queue timestamps around the final Ganesh scene submission.
//! Work Ganesh submitted earlier, acquisition, copy and FIFO are outside the
//! bracket. This measures elapsed queue time, not exclusive shader execution.

use std::sync::Arc;

use ash::vk;

use super::VulkanDevice;
use crate::native_api::{GpuFrameSpan, GpuTimingDrain};

// Do not stall rendering if the GPU falls further behind than this.
const SLOTS: u32 = 4;

struct Slot {
    commands: [vk::CommandBuffer; 2],
    fence: vk::Fence,
    pending: bool,
    presented: Option<u32>,
}

pub(super) struct GpuTimer {
    device: Arc<VulkanDevice>,
    pool: vk::CommandPool,
    queries: vk::QueryPool,
    slots: Vec<Slot>,
    current: Option<usize>,
    ordinal: u32,
    dropped: u32,
}

impl GpuTimer {
    pub fn new(device: &Arc<VulkanDevice>) -> Result<Self, vk::Result> {
        let mut timer = Self {
            device: Arc::clone(device),
            pool: vk::CommandPool::null(),
            queries: vk::QueryPool::null(),
            slots: Vec::new(),
            current: None,
            ordinal: 0,
            dropped: 0,
        };
        let raw = &device.device;
        unsafe {
            timer.pool = raw.create_command_pool(
                &vk::CommandPoolCreateInfo::default().queue_family_index(device.family),
                None,
            )?;
            timer.queries = raw.create_query_pool(
                &vk::QueryPoolCreateInfo::default()
                    .query_type(vk::QueryType::TIMESTAMP)
                    .query_count(2 * SLOTS),
                None,
            )?;
            let commands = raw.allocate_command_buffers(
                &vk::CommandBufferAllocateInfo::default()
                    .command_pool(timer.pool)
                    .command_buffer_count(2 * SLOTS),
            )?;
            for (i, pair) in commands.chunks_exact(2).enumerate() {
                let first = 2 * i as u32;
                raw.begin_command_buffer(pair[0], &vk::CommandBufferBeginInfo::default())?;
                raw.cmd_reset_query_pool(pair[0], timer.queries, first, 2);
                raw.cmd_write_timestamp(
                    pair[0],
                    vk::PipelineStageFlags::TOP_OF_PIPE,
                    timer.queries,
                    first,
                );
                raw.end_command_buffer(pair[0])?;
                raw.begin_command_buffer(pair[1], &vk::CommandBufferBeginInfo::default())?;
                raw.cmd_write_timestamp(
                    pair[1],
                    vk::PipelineStageFlags::BOTTOM_OF_PIPE,
                    timer.queries,
                    first + 1,
                );
                raw.end_command_buffer(pair[1])?;
                timer.slots.push(Slot {
                    commands: [pair[0], pair[1]],
                    fence: raw.create_fence(&vk::FenceCreateInfo::default(), None)?,
                    pending: false,
                    presented: None,
                });
            }
        }
        Ok(timer)
    }

    pub fn open(&mut self, measuring: bool) {
        // A previous attempt without a drain never reached presentation.
        // Clear it even if the metrics lease expired between these attempts.
        self.current = None;
        if !measuring {
            return;
        }
        let Some(index) = self.slots.iter().position(|s| !s.pending) else {
            self.dropped = self.dropped.saturating_add(1);
            return;
        };
        let slot = &mut self.slots[index];
        let marker = vk::SubmitInfo::default().command_buffers(&slot.commands[..1]);
        if unsafe {
            self.device
                .device
                .queue_submit(self.device.queue, &[marker], vk::Fence::null())
        }
        .is_ok()
        {
            slot.pending = true;
            self.current = Some(index);
        } else {
            self.dropped = self.dropped.saturating_add(1);
        }
    }

    pub fn close(&mut self) {
        let Some(index) = self.current else { return };
        let slot = &self.slots[index];
        let marker = vk::SubmitInfo::default().command_buffers(&slot.commands[1..]);
        if unsafe {
            self.device
                .device
                .queue_submit(self.device.queue, &[marker], slot.fence)
        }
        .is_err()
        {
            // The first command might still be running. Do not reuse this slot.
            self.current = None;
            self.dropped = self.dropped.saturating_add(1);
        }
    }

    pub fn drain(&mut self) -> GpuTimingDrain {
        self.ordinal = self.ordinal.saturating_add(1);
        if let Some(index) = self.current.take() {
            self.slots[index].presented = Some(self.ordinal);
        }
        let mut result = GpuTimingDrain {
            dropped: std::mem::take(&mut self.dropped),
            newest: None,
        };
        let raw = &self.device.device;
        for (index, slot) in self.slots.iter_mut().enumerate() {
            if !slot.pending || !matches!(unsafe { raw.get_fence_status(slot.fence) }, Ok(true)) {
                continue;
            }
            // The fence covers the RESET as well as both writes. A nonblocking
            // query alone could see an earlier use of these two query indices.
            slot.pending = unsafe { raw.reset_fences(&[slot.fence]) }.is_err();
            let Some(frame) = slot.presented.take() else {
                result.dropped = result.dropped.saturating_add(1);
                continue;
            };
            let mut ticks = [0u64; 2];
            let read = unsafe {
                raw.get_query_pool_results(
                    self.queries,
                    2 * index as u32,
                    &mut ticks,
                    vk::QueryResultFlags::TYPE_64,
                )
            };
            let (mask, seconds_per_tick) = self.device.timestamp_scale.expect("capable queue");
            let elapsed = ticks[1].wrapping_sub(ticks[0]) & mask;
            if read.is_err() || elapsed == 0 || elapsed > mask / 2 {
                result.dropped = result.dropped.saturating_add(1);
                continue;
            }
            let frames_ago = self.ordinal - frame;
            if result.newest.is_none_or(|old| frames_ago < old.frames_ago) {
                result.newest = Some(GpuFrameSpan {
                    gpu_seconds: elapsed as f64 * seconds_per_tick,
                    frames_ago,
                });
            }
        }
        result
    }
}

impl Drop for GpuTimer {
    fn drop(&mut self) {
        let raw = &self.device.device;
        unsafe {
            if self.slots.iter().any(|slot| slot.pending) {
                let _ = raw.queue_wait_idle(self.device.queue);
            }
            for slot in &self.slots {
                raw.destroy_fence(slot.fence, None);
            }
            raw.destroy_command_pool(self.pool, None);
            raw.destroy_query_pool(self.queries, None);
        }
    }
}
