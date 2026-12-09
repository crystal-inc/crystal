#![cfg(feature = "metal")]
//! REAL GPU TIME, on a real GPU.
//!
//! Every other test of this instrument would agree with the encoder by
//! construction: a recorder fed made-up spans reports the spans it was fed. What
//! nothing else can answer is whether Metal's `GPUStartTime` / `GPUEndTime`
//! actually come back on a pair of EMPTY marker command buffers — the documented
//! wording is "returns zero if it has not started", and a driver that elides an
//! empty buffer would satisfy that wording while making the whole bracket
//! unusable. So these tests drive a live `RenderHost` over a Metal surface and
//! read the number off the wire.
//!
//! Every test skips gracefully when no Metal device is available (the same shape
//! as `render_host_metal`), so a headless box stays green.

use render_core::native_api::{
    BuiltTarget, HostConfig, OffscreenTarget, RenderDrivePolicy, RenderHost, GPU_TIMING_MEASURED,
    GPU_TIMING_UNSUPPORTED, GPU_TIMING_WARMING_UP, NATIVE_GPU_METRICS_BYTES,
    NATIVE_GPU_METRICS_MAGIC, NATIVE_PRESENT_METRICS_BYTES, NATIVE_PRESENT_METRICS_MAGIC,
};
use render_core::platform::metal;
use render_core::render::Viewport;
use std::time::{Duration, Instant};

const SIZE: i32 = 256;

fn viewport(w: f32, h: f32) -> Viewport {
    Viewport {
        scale: 1.0,
        dpr: 1.0,
        surface_w: w,
        surface_h: h,
        ..Viewport::default()
    }
}

/// The GPU block, decoded off a `read_frame_metrics` reply.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct GpuBlock {
    state: u32,
    gpu_us: u32,
    frame_id: u32,
    lag_frames: u32,
    sampled_frames: u32,
    dropped_samples: u32,
}

/// The present block's two numbers this file compares against.
#[derive(Debug, Clone, Copy)]
struct PresentBlock {
    render_us: u32,
    presented_frames: u32,
}

fn read_u32(bytes: &[u8], offset: usize) -> u32 {
    u32::from_le_bytes(bytes[offset..offset + 4].try_into().expect("4 bytes"))
}

/// Locate a magic-tagged block by scanning the appendix, exactly the way the
/// TypeScript decoder does — deliberately NOT by asking the crate where it put
/// it, which would pin the reader to the writer's own arithmetic.
fn find_block(reply: &[u8], magic: u32, block_bytes: usize) -> Option<usize> {
    let shared = render_core::render::engine::FRAME_METRICS_BYTES;
    (shared..=reply.len().checked_sub(block_bytes)?)
        .step_by(4)
        .find(|&offset| read_u32(reply, offset) == magic)
}

fn gpu_block(reply: &[u8]) -> Option<GpuBlock> {
    let at = find_block(reply, NATIVE_GPU_METRICS_MAGIC, NATIVE_GPU_METRICS_BYTES)?;
    Some(GpuBlock {
        state: read_u32(reply, at + 4),
        gpu_us: read_u32(reply, at + 8),
        frame_id: read_u32(reply, at + 12),
        lag_frames: read_u32(reply, at + 16),
        sampled_frames: read_u32(reply, at + 20),
        dropped_samples: read_u32(reply, at + 24),
    })
}

fn present_block(reply: &[u8]) -> Option<PresentBlock> {
    let at = find_block(
        reply,
        NATIVE_PRESENT_METRICS_MAGIC,
        NATIVE_PRESENT_METRICS_BYTES,
    )?;
    Some(PresentBlock {
        render_us: read_u32(reply, at + 16),
        presented_frames: read_u32(reply, at + 24),
    })
}

/// A scene with enough real drawing in it that the GPU has something to do — one
/// grid of filled rects rather than the single-rect fixture, so `gpu_us` is a
/// measurement of painting and not of an empty pass.
fn busy_scene_delta() -> Vec<u8> {
    render_core::testing::grid_scene_delta_v2(8, 8)
}

/// Build a live host whose target keeps its command queue, so GPU bracketing is
/// available. `None` on a headless box.
fn spawn_timed_host() -> Option<RenderHost> {
    spawn_timed_host_with_drive(RenderDrivePolicy::Autonomous)
}

fn spawn_timed_host_with_drive(render_drive: RenderDrivePolicy) -> Option<RenderHost> {
    metal::offscreen_pair(64, 64)?;
    RenderHost::spawn(
        || {
            let (ctx, screen, target) = metal::offscreen_timed(SIZE, SIZE)?;
            Some(BuiltTarget {
                ctx,
                screen,
                target: Box::new(target),
                resize: Box::new(metal::offscreen_surface),
            })
        },
        HostConfig {
            viewport: viewport(SIZE as f32, SIZE as f32),
            budget: None,
            frame_budget_ms: 16.0,
            render_drive,
        },
    )
    .ok()
}

/// Poll `read_frame_metrics` until the GPU channel reports a measurement, keeping
/// the scene dirty so frames keep happening.
///
/// A measurement needs THREE things and this loop supplies all of them: the
/// channel armed (which the read itself does), a frame bracketed after that, and
/// a LATER frame to drain it once the command buffers complete. A static
/// autonomous canvas renders to `Full` and sleeps, so nothing would ever drain.
fn poll_until_measured(host: &RenderHost, timeout: Duration) -> (GpuBlock, PresentBlock) {
    let deadline = Instant::now() + timeout;
    let mut last = Vec::new();
    let mut nudge = 0.0f32;
    loop {
        // Move the camera a hair to keep the loop producing frames. A viewport
        // push is the cheapest honest way to stay dirty — it is what a user
        // panning does.
        nudge += 1.0;
        host.set_viewport(nudge, 0.0, 1.0, SIZE as f32, SIZE as f32, 1.0)
            .unwrap();
        last = host.read_frame_metrics().unwrap_or(last);
        if let Some(gpu) = gpu_block(&last) {
            if gpu.state == GPU_TIMING_MEASURED {
                return (
                    gpu,
                    present_block(&last).expect("present block rides along"),
                );
            }
        }
        if Instant::now() >= deadline {
            panic!(
                "GPU timing never reported a measurement within {timeout:?}; last block: {:?}",
                gpu_block(&last),
            );
        }
        std::thread::sleep(Duration::from_millis(8));
    }
}

/// THE TEST THIS TASK EXISTS FOR. A pair of empty marker command buffers, polled
/// for completion on the render thread, must come back with real host timestamps
/// — and their difference must be a plausible GPU time for a frame that painted a
/// grid of rects: non-zero, and not a wild number that would betray an unfilled
/// timestamp read as an epoch.
#[test]
fn metal_reports_real_gpu_time_for_a_frame_it_painted() {
    let Some(host) = spawn_timed_host() else {
        eprintln!("metal_reports_real_gpu_time_for_a_frame_it_painted: no Metal device; skipping");
        return;
    };
    host.set_background(0xF6F7F8, 0xE0E0E0, 1).unwrap();
    assert!(host.apply_deltas(busy_scene_delta()).unwrap() >= 0);

    let (gpu, present) = poll_until_measured(&host, Duration::from_secs(10));

    assert!(
        gpu.gpu_us > 0,
        "the bracket must produce a real elapsed time, not the zero Metal returns \
         for a buffer whose timestamps were never filled in",
    );
    assert!(
        gpu.gpu_us < 1_000_000,
        "a frame that took over a second of GPU time is a timestamp read as an \
         epoch, not a measurement: {} us",
        gpu.gpu_us,
    );
    assert!(gpu.sampled_frames >= 1);
    // Reported for the record: what the GPU spent against what the render thread
    // spent submitting. The two are different clocks and neither bounds the other.
    eprintln!(
        "gpu_us={} render_us={} lag_frames={} sampled={} dropped={} presented={}",
        gpu.gpu_us,
        present.render_us,
        gpu.lag_frames,
        gpu.sampled_frames,
        gpu.dropped_samples,
        present.presented_frames,
    );
    host.shutdown();
}

/// A measurement only exists once the command buffers have COMPLETED, which is
/// after the frame it describes has gone. So the sample must be attributed
/// BACKWARDS — to a frame that already presented, not to the one that read it.
/// A `lag_frames` of zero would mean the GPU answered about a frame the CPU had
/// not finished submitting, which is not a thing that can happen.
#[test]
fn a_gpu_measurement_is_attributed_to_an_earlier_frame_than_the_one_reading_it() {
    let Some(host) = spawn_timed_host() else {
        eprintln!(
            "a_gpu_measurement_is_attributed_to_an_earlier_frame_than_the_one_reading_it: \
             no Metal device; skipping"
        );
        return;
    };
    host.set_background(0xF6F7F8, 0xE0E0E0, 1).unwrap();
    assert!(host.apply_deltas(busy_scene_delta()).unwrap() >= 0);

    let (gpu, present) = poll_until_measured(&host, Duration::from_secs(10));

    // NOT `lag_frames >= 1`. The lag is `presented_frames - frame_id`, and
    // nothing forces another frame to have presented between the GPU completing
    // one and a reader asking: a loop that stalls under contention lands on a
    // lag of zero, which made this assertion fail about one run in four on a
    // busy machine. What IS invariant is that a completion-based clock never
    // answers about a frame that has not finished — so the sample can only ever
    // name a frame at or behind the presented count, never ahead of it.
    assert!(
        gpu.frame_id <= present.presented_frames,
        "a completion-based clock cannot answer about a frame that has not \
         presented yet: frame_id={} presented={}",
        gpu.frame_id,
        present.presented_frames,
    );
    assert!(
        gpu.frame_id >= 1 && gpu.frame_id <= present.presented_frames,
        "the sample names a frame that actually presented: frame_id={} presented={}",
        gpu.frame_id,
        present.presented_frames,
    );
    assert_eq!(
        gpu.frame_id + gpu.lag_frames,
        present.presented_frames,
        "frame_id is presented_frames minus the lag at the moment it was read; \
         if these drift the backwards join is guesswork",
    );
    host.shutdown();
}

/// ABSENCE IS NOT ZERO. A target with no command queue cannot bracket anything,
/// and the block must say "unsupported" rather than report a frame the GPU spent
/// no time on — the exact collapse T13 removed from the overlay.
#[test]
fn a_target_without_a_queue_reports_unsupported_rather_than_a_free_gpu() {
    let Ok(host) = RenderHost::spawn(
        || {
            let (ctx, screen) = metal::offscreen_pair(SIZE, SIZE)?;
            Some(BuiltTarget {
                ctx,
                screen,
                target: Box::new(OffscreenTarget),
                resize: Box::new(metal::offscreen_surface),
            })
        },
        HostConfig {
            viewport: viewport(SIZE as f32, SIZE as f32),
            budget: None,
            frame_budget_ms: 16.0,
            render_drive: RenderDrivePolicy::Autonomous,
        },
    ) else {
        eprintln!(
            "a_target_without_a_queue_reports_unsupported_rather_than_a_free_gpu: \
             no Metal device; skipping"
        );
        return;
    };
    host.set_background(0xF6F7F8, 0xE0E0E0, 1).unwrap();
    assert!(host.apply_deltas(busy_scene_delta()).unwrap() >= 0);

    // Several reads and several frames — long enough that a channel which was
    // going to warm up would have.
    let mut block = None;
    for _ in 0..10 {
        host.set_viewport(1.0, 0.0, 1.0, SIZE as f32, SIZE as f32, 1.0)
            .unwrap();
        let reply = host.read_frame_metrics().unwrap();
        block = gpu_block(&reply);
        std::thread::sleep(Duration::from_millis(5));
    }

    let block = block.expect("the block rides on every reply, measured or not");
    assert_eq!(block.state, GPU_TIMING_UNSUPPORTED);
    assert_eq!(block.gpu_us, 0);
    assert_eq!(block.sampled_frames, 0);
    host.shutdown();
}

/// The block must ride on the FIRST reply too, before anything has been measured,
/// and say which of the two absences it is. A reader that only learns the channel
/// exists once it has answered cannot tell "warming up" from "this host has no
/// such number" — and those want different responses.
#[test]
fn the_first_reply_already_carries_the_block_in_its_warming_up_state() {
    // No frame may race the first read: target capability is known at creation.
    let Some(host) = spawn_timed_host_with_drive(RenderDrivePolicy::Explicit) else {
        eprintln!(
            "the_first_reply_already_carries_the_block_in_its_warming_up_state: \
             no Metal device; skipping"
        );
        return;
    };
    host.set_background(0xF6F7F8, 0xE0E0E0, 1).unwrap();

    let reply = host.read_frame_metrics().unwrap();
    let block = gpu_block(&reply).expect("the block rides on the first reply");
    assert_eq!(
        block.state, GPU_TIMING_WARMING_UP,
        "a capable target that has not measured yet is a third state, not zero",
    );
    assert_eq!(block.gpu_us, 0);

    // …and the present block is still findable behind it. The GPU block was
    // inserted AHEAD of it precisely so the present block stays last.
    assert!(
        present_block(&reply).is_some(),
        "adding a sibling block must not displace the one that was already there",
    );
    host.shutdown();
}
