//! WHAT THE GPU SPENT ON THE FRAME: the one number the CPU-side instruments
//! cannot reach.
//!
//! Every timer in [`present_metrics`](super::present_metrics) stops at the CPU:
//! `end_frame` returns once the commands are submitted, and everything the GPU
//! then does to turn them into pixels happens after the last clock read. A
//! GPU-bound canvas therefore reports a cheap frame and feels terrible, which is
//! correct arithmetic and a useless answer.
//!
//! Metal closes that gap properly. `MTLCommandBuffer` carries `GPUStartTime` /
//! `GPUEndTime`, host-clock instants recorded by the driver around the buffer's
//! execution, so the number here is a REAL MEASUREMENT and not the upper bound
//! the web path falls back to when `EXT_disjoint_timer_query_webgl2` is missing.
//! It rides under the same name (`gpuMs` once decoded) so the two platforms are
//! comparable at a glance; the TypeScript type keeps the distinction in its
//! `kind` discriminant.
//!
//! # Three properties are load-bearing
//!
//! * **A measurement lags.** The timestamps only exist once the buffers have
//!   COMPLETED, which is a frame or two after the frame they describe. So a
//!   sample carries the id of the frame it measured (`frame_id`) and how far back
//!   that is (`lag_frames`), exactly like the web channel's samples. A reader
//!   joins backwards rather than assuming the newest number belongs to the newest
//!   frame.
//! * **Absent is not zero.** A target that cannot measure the GPU at all (the
//!   plain offscreen target, or any future non-Metal backend) reports
//!   [`GPU_TIMING_UNSUPPORTED`], and a target that can but has not yet had a
//!   bracket complete reports [`GPU_TIMING_WARMING_UP`]. Neither is a `0`
//!   millisecond frame, and T13 exists because that difference was once collapsed.
//! * **The instrument costs something, so it is armed on demand.** Bracketing a
//!   frame commits two extra command buffers. The recorder therefore only asks
//!   for them while somebody is READING frame metrics ([`GpuRecorder::arm`] is
//!   called from the `read_frame_metrics` handler and lapses after
//!   [`GPU_TIMING_ARM_MS`]) so a canvas with no profiler attached pays nothing
//!   and needs no new command, setting or transport to say so.
//!
//! It is deliberately platform-free: the recorder consumes a `(seconds,
//! frames_ago)` pair and knows nothing about Metal, command buffers or macOS. The
//! Metal half, the two marker command buffers and the completion polling, lives
//! in `platform::metal`, behind the [`FrameTarget`](super::FrameTarget) seam.
//!
//! # Wire
//!
//! The snapshot is APPENDED to the `read_frame_metrics` reply as a second
//! magic-tagged block, ahead of the native-present block:
//!
//! ```text
//! [ shared FRAME_METRICS_BYTES ][ NGP1 gpu block ][ NPM1 present block ]
//! ```
//!
//! A SIBLING block rather than more fields on `NPM1`, for two reasons. The blocks
//! answer different questions (one is the render thread's own cycle, the other is
//! what the GPU did with it) and this one can be entirely absent on a target that
//! cannot measure it, which a widened struct would have to express as a status
//! field anyway. It goes BEFORE the present block so that block stays the LAST
//! thing in the reply, which is what its decoder's tail-recovery path relies on.

/// Serialized size of the appended GPU block, in bytes.
pub const NATIVE_GPU_METRICS_BYTES: usize = 28;

/// Block marker: ASCII `NGP1`, little-endian. A reader that finds trailing bytes
/// but the wrong magic is looking at drift, not at this block, and must report
/// "absent" rather than decode noise.
pub const NATIVE_GPU_METRICS_MAGIC: u32 = u32::from_le_bytes(*b"NGP1");

/// This target cannot measure GPU time. NOT "the GPU was free".
pub const GPU_TIMING_UNSUPPORTED: u32 = 0;
/// This target can measure GPU time; no bracket has completed yet.
pub const GPU_TIMING_WARMING_UP: u32 = 1;
/// `gpu_us` is a real GPU-side elapsed time for frame `frame_id`.
pub const GPU_TIMING_MEASURED: u32 = 2;

/// How long one `read_frame_metrics` keeps the GPU channel armed.
///
/// The profiler polls far faster than this, so a reader holds the channel open
/// continuously and a closed overlay lets it lapse within a couple of seconds.
/// Long enough that an ordinary poll gap cannot flicker the channel; short enough
/// that the instrument does not outlive the reader by any noticeable time.
pub(crate) const GPU_TIMING_ARM_MS: f64 = 2_000.0;

/// One frame's GPU-side elapsed time, as measured by a platform target.
///
/// `gpu_seconds` is kept in the platform's own unit (Metal reports
/// `CFTimeInterval`, i.e. host seconds) and converted once, here, so the target
/// does no arithmetic on numbers whose scale it would have to restate.
#[derive(Debug, Clone, Copy, PartialEq)]
#[repr(C)]
pub struct GpuFrameSpan {
    /// GPU-side elapsed time for the bracketed frame, in seconds.
    pub gpu_seconds: f64,
    /// Frames the target has ended between the measured frame and this drain.
    /// A query can be ready on the same frame (0). Completion callbacks
    /// normally report a previous frame.
    pub frames_ago: u32,
}

/// What one drain of a target's GPU timing yielded.
///
/// `newest` is the most recent COMPLETED measurement, not every completed one: a
/// frame publishes one number, and a backlog that resolved together is worth its
/// newest member rather than its oldest. `dropped` is carried alongside because a
/// drain that found only unusable brackets still has something to report, and a
/// climbing count is the finding that this target cannot be timed this way.
#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub struct GpuTimingDrain {
    pub newest: Option<GpuFrameSpan>,
    /// Brackets abandoned since the last drain: a command buffer that errored, one
    /// whose timestamps came back unusable, or one aged out of the pending queue.
    pub dropped: u32,
}

/// The GPU channel's reportable state: the number plus everything needed to read
/// it honestly.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[repr(C)]
pub struct NativeGpuMetrics {
    /// One of [`GPU_TIMING_UNSUPPORTED`] / [`GPU_TIMING_WARMING_UP`] /
    /// [`GPU_TIMING_MEASURED`]. Read this BEFORE `gpu_us`.
    pub state: u32,
    /// GPU-side elapsed time for frame `frame_id`, in microseconds. Meaningless
    /// unless `state` is [`GPU_TIMING_MEASURED`].
    pub gpu_us: u32,
    /// The presented-frame ordinal this measurement belongs to: the same counter
    /// as `NativePresentMetrics::presented_frames`, so a reader can join a GPU
    /// number to the cycle that produced it.
    pub frame_id: u32,
    /// `presented_frames` at the moment the measurement became readable, minus
    /// `frame_id`. How far back the join reaches.
    pub lag_frames: u32,
    /// Measurements taken since the render thread started. Saturating.
    pub sampled_frames: u32,
    /// Brackets abandoned since the render thread started. Saturating.
    pub dropped_samples: u32,
}

#[cfg(feature = "blood")]
unsafe extern "C" {
    fn crystal_metal_gpu_record(
        sample: *const GpuFrameSpan,
        sampled: bool,
        dropped: u32,
        presented: u32,
        metrics: *mut NativeGpuMetrics,
    );
}

impl Default for NativeGpuMetrics {
    fn default() -> Self {
        Self {
            state: GPU_TIMING_UNSUPPORTED,
            gpu_us: 0,
            frame_id: 0,
            lag_frames: 0,
            sampled_frames: 0,
            dropped_samples: 0,
        }
    }
}

impl NativeGpuMetrics {
    /// Serialize into the appended block layout (little-endian `u32`s):
    ///
    /// ```text
    ///  +0  u32 magic (NGP1)
    ///  +4  u32 state
    ///  +8  u32 gpu_us
    /// +12  u32 frame_id
    /// +16  u32 lag_frames
    /// +20  u32 sampled_frames
    /// +24  u32 dropped_samples
    /// ```
    pub fn pack(&self, out: &mut [u8; NATIVE_GPU_METRICS_BYTES]) {
        let fields = [
            NATIVE_GPU_METRICS_MAGIC,
            self.state,
            self.gpu_us,
            self.frame_id,
            self.lag_frames,
            self.sampled_frames,
            self.dropped_samples,
        ];
        for (slot, value) in out.chunks_exact_mut(4).zip(fields) {
            slot.copy_from_slice(&value.to_le_bytes());
        }
    }
}

/// Host seconds → integer microseconds, clamped into the wire's `u32`.
///
/// A non-finite or negative span (two timestamps the driver never filled in, or
/// filled in out of order) collapses to `0` rather than wrapping into a
/// multi-hour frame; a span past ~71 minutes pins at the ceiling for the same
/// reason. The caller has already refused unusable pairs, so this is the second
/// line rather than the first.
#[cfg(any(test, not(feature = "blood")))]
fn seconds_to_us(seconds: f64) -> u32 {
    if !seconds.is_finite() || seconds <= 0.0 {
        return 0;
    }
    let us = seconds * 1_000_000.0;
    if us >= u32::MAX as f64 {
        u32::MAX
    } else {
        us.round() as u32
    }
}

/// Accumulates GPU measurements handed up by the frame target, and owns the
/// on-demand arming that keeps the instrument off when nobody is reading.
///
/// Owned by the render loop and touched only from the render thread, like its
/// sibling `PresentRecorder`: the `read_frame_metrics` reply is assembled on that
/// same thread, between frames.
#[derive(Debug)]
pub(crate) struct GpuRecorder {
    /// Whether the current frame target can measure the GPU at all. Set from the
    /// target every frame rather than once at spawn, because the target is a
    /// trait object the host builder chose and may be swapped by a future resize
    /// or context recreation.
    supported: bool,
    /// Clock reading after which the channel goes quiet again. `None` until the
    /// first `read_frame_metrics`, which is what keeps a canvas with no profiler
    /// attached from ever committing a marker command buffer.
    armed_until_ms: Option<f64>,
    latest: NativeGpuMetrics,
}

impl GpuRecorder {
    pub(crate) fn new() -> Self {
        Self {
            supported: false,
            armed_until_ms: None,
            latest: NativeGpuMetrics::default(),
        }
    }

    /// The frame target's own answer to "can you measure the GPU?".
    pub(crate) fn set_supported(&mut self, supported: bool) {
        self.supported = supported;
    }

    /// Somebody read frame metrics: keep measuring for a while.
    pub(crate) fn arm(&mut self, now_ms: f64) {
        if now_ms.is_finite() {
            self.armed_until_ms = Some(now_ms + GPU_TIMING_ARM_MS);
        }
    }

    /// Whether this frame should be bracketed.
    pub(crate) fn is_armed(&self, now_ms: f64) -> bool {
        self.supported && self.armed_until_ms.is_some_and(|until| now_ms <= until)
    }

    /// Fold one drain into the snapshot.
    ///
    /// `presented_frames` is the loop's own count AFTER the frame that just
    /// presented, so the measured frame's id is that count minus how far back the
    /// measurement reaches. Saturating: a `frames_ago` larger than the count can
    /// only come from a target counting frames the loop did not, and reporting
    /// frame `0` beats wrapping to four billion.
    #[cfg(not(feature = "blood"))]
    pub(crate) fn record(&mut self, drain: GpuTimingDrain, presented_frames: u32) {
        if drain.dropped > 0 {
            self.latest.dropped_samples = self.latest.dropped_samples.saturating_add(drain.dropped);
        }
        let Some(span) = drain.newest else { return };
        self.latest.gpu_us = seconds_to_us(span.gpu_seconds);
        self.latest.frame_id = presented_frames.saturating_sub(span.frames_ago);
        self.latest.lag_frames = span.frames_ago;
        self.latest.sampled_frames = self.latest.sampled_frames.saturating_add(1);
    }

    #[cfg(feature = "blood")]
    pub(crate) fn record(&mut self, drain: GpuTimingDrain, presented_frames: u32) {
        let sample = drain.newest.unwrap_or(GpuFrameSpan {
            gpu_seconds: 0.,
            frames_ago: 0,
        });
        crate::blood::checked(|| unsafe {
            crystal_metal_gpu_record(
                &sample,
                drain.newest.is_some(),
                drain.dropped,
                presented_frames,
                &mut self.latest,
            )
        });
    }

    /// The last measurement plus the lifetime counters, with the state resolved
    /// from what the target can do and what has actually been measured.
    pub(crate) fn snapshot(&self) -> NativeGpuMetrics {
        let state = if !self.supported {
            GPU_TIMING_UNSUPPORTED
        } else if self.latest.sampled_frames == 0 {
            GPU_TIMING_WARMING_UP
        } else {
            GPU_TIMING_MEASURED
        };
        NativeGpuMetrics {
            state,
            ..self.latest
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn span(seconds: f64, frames_ago: u32) -> GpuTimingDrain {
        GpuTimingDrain {
            newest: Some(GpuFrameSpan {
                gpu_seconds: seconds,
                frames_ago,
            }),
            dropped: 0,
        }
    }

    /// A target that cannot measure the GPU must say so, and must keep saying so
    /// however many frames run. Reporting `0` microseconds would make the GPU look
    /// free, which is the exact lie T13 removed from the overlay.
    #[test]
    fn a_target_that_cannot_measure_reports_unsupported_not_zero() {
        let recorder = GpuRecorder::new();
        assert_eq!(recorder.snapshot().state, GPU_TIMING_UNSUPPORTED);
        assert_eq!(recorder.snapshot().gpu_us, 0);
    }

    /// A capable target that has not yet had a bracket complete is a THIRD state.
    /// It resolves on its own within a frame or two, so a reader that saw it as
    /// "unsupported" would give up on a channel that was about to answer.
    #[test]
    fn a_capable_target_warms_up_before_it_measures() {
        let mut recorder = GpuRecorder::new();
        recorder.set_supported(true);
        assert_eq!(recorder.snapshot().state, GPU_TIMING_WARMING_UP);

        recorder.record(span(0.004, 2), 10);
        assert_eq!(recorder.snapshot().state, GPU_TIMING_MEASURED);
    }

    /// THE ATTRIBUTION: the timestamps only exist after the buffers complete, so
    /// the newest number does NOT belong to the newest frame. The sample carries
    /// the id it belongs to; joining it to the frame that happened to read it
    /// would blame a cheap frame for an expensive one's GPU cost.
    #[test]
    fn a_measurement_is_attributed_backwards_to_the_frame_it_timed() {
        let mut recorder = GpuRecorder::new();
        recorder.set_supported(true);
        recorder.record(span(0.0025, 2), 42);

        let snapshot = recorder.snapshot();
        assert_eq!(snapshot.gpu_us, 2_500);
        assert_eq!(snapshot.frame_id, 40);
        assert_eq!(snapshot.lag_frames, 2);
        assert_eq!(snapshot.sampled_frames, 1);
    }

    /// A drain that found only unusable brackets still has something to say. The
    /// count is what separates "this GPU cannot be timed this way" from "nothing
    /// has completed yet", and both look identical in the absence of a number.
    #[test]
    fn drops_are_counted_even_when_no_measurement_came_with_them() {
        let mut recorder = GpuRecorder::new();
        recorder.set_supported(true);
        recorder.record(
            GpuTimingDrain {
                newest: None,
                dropped: 3,
            },
            7,
        );

        let snapshot = recorder.snapshot();
        assert_eq!(snapshot.dropped_samples, 3);
        assert_eq!(snapshot.sampled_frames, 0);
        assert_eq!(
            snapshot.state, GPU_TIMING_WARMING_UP,
            "drops alone never promote the channel to a measurement",
        );
    }

    /// The instrument commits two extra command buffers per frame, so it stays off
    /// until somebody reads frame metrics and lapses when they stop. A capable
    /// target with no reader must never be asked to bracket.
    #[test]
    fn the_channel_is_armed_by_a_reader_and_lapses_without_one() {
        let mut recorder = GpuRecorder::new();
        recorder.set_supported(true);
        assert!(
            !recorder.is_armed(0.0),
            "no reader has asked for a number yet",
        );

        recorder.arm(1_000.0);
        assert!(recorder.is_armed(1_000.0));
        assert!(recorder.is_armed(1_000.0 + GPU_TIMING_ARM_MS));
        assert!(!recorder.is_armed(1_000.0 + GPU_TIMING_ARM_MS + 1.0));
    }

    /// Arming a target that cannot measure anything must not start bracketing.
    /// There is nothing to bracket with, and the cost would buy no number.
    #[test]
    fn an_unsupported_target_is_never_armed() {
        let mut recorder = GpuRecorder::new();
        recorder.arm(0.0);
        assert!(!recorder.is_armed(0.0));
    }

    /// The wire layout is the shipped contract with the TypeScript decoder in
    /// `apps/native`. Offsets are pinned field by field; the magic guards a reader
    /// that finds trailing bytes belonging to something else.
    #[test]
    fn the_packed_block_pins_its_wire_layout() {
        let metrics = NativeGpuMetrics {
            state: GPU_TIMING_MEASURED,
            gpu_us: 4_100,
            frame_id: 900,
            lag_frames: 2,
            sampled_frames: 898,
            dropped_samples: 5,
        };
        let mut out = [0u8; NATIVE_GPU_METRICS_BYTES];
        metrics.pack(&mut out);

        let at = |offset: usize| -> u32 {
            u32::from_le_bytes(out[offset..offset + 4].try_into().expect("4 bytes"))
        };
        assert_eq!(at(0), NATIVE_GPU_METRICS_MAGIC);
        assert_eq!(&out[0..4], b"NGP1");
        assert_eq!(at(4), GPU_TIMING_MEASURED);
        assert_eq!(at(8), 4_100);
        assert_eq!(at(12), 900);
        assert_eq!(at(16), 2);
        assert_eq!(at(20), 898);
        assert_eq!(at(24), 5);
    }

    /// A pair of timestamps the driver never filled in, or filled in backwards,
    /// must collapse to `0` rather than wrap into a frame that reads as a hang.
    #[test]
    fn an_unusable_span_collapses_to_zero_rather_than_wrapping() {
        assert_eq!(seconds_to_us(-1.0), 0);
        assert_eq!(seconds_to_us(f64::NAN), 0);
        assert_eq!(seconds_to_us(f64::INFINITY), 0);
        assert_eq!(seconds_to_us(1e9), u32::MAX);
        assert_eq!(seconds_to_us(0.016_667), 16_667);
    }
}
