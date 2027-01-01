//! THE CANVAS'S OWN FRAME, on a host whose render loop is not the shell's.
//!
//! On the native host the TypeScript shell's `render()` posts a buffered frame
//! over IPC and returns; the render loop lives on this thread and schedules
//! itself (`RenderDrivePolicy::Autonomous`). So the shell's inter-sample delta is
//! the COMMIT CADENCE, how often the product ships a frame, and says nothing
//! about the rate the canvas presents at. This module measures the rate the
//! canvas presents at.
//!
//! The unit of measurement is one turn of the render thread's cycle:
//!
//! ```text
//!  ── previous end_frame returned ──┐
//!                                   │  between_frames  (messages, deltas, idle)
//!            begin_frame entry ─────┤
//!                                   │  render          (begin_frame + RenderState::render)
//!                 render returned ──┤
//!                                   │  next_drawable   (submit, then BLOCK on swapchain backpressure)
//!   acquire_presentation returned ──┤
//!                                   │  present         (copy into the drawable + present)
//!              end_frame returned ──┘
//!  └──────────── present_to_present ─────────────────────────────────────────┘
//! ```
//!
//! Two properties are load-bearing:
//!
//! * **`present_to_present` is the headline.** It is the analogue of the web
//!   host's `dt` for submissions. The display callback has its own timestamp.
//! * **The four phases sum to it EXACTLY**, because every one of them is the gap
//!   between two consecutive reads of the same monotonic clock. A blocking
//!   drawable acquisition therefore shows up as `next_drawable_us` rather than as
//!   silence, which is the whole reason the timed region had to grow to cover
//!   `begin_frame` and `end_frame` rather than stopping at `RenderState::render`.
//!
//! It is deliberately platform-free: the recorder takes millisecond readings
//! from the loop's `Clock` and knows nothing about Metal, CAMetalLayer or macOS.
//! The same instrument therefore measures iOS, whose GPU and thermal envelope
//! differ, without a second implementation to keep in step.
//!
//! # Wire
//!
//! The snapshot is APPENDED to the existing `read_frame_metrics` reply, after the
//! shared `FRAME_METRICS_BYTES` block, so no new transport, command or Tauri
//! plumbing exists for it. The shared TypeScript parser is length-tolerant and
//! ignores trailing bytes; the native host reads this block by its magic.

use super::PresentedFrameCallback;
use std::sync::{Arc, Mutex};

/// Optional measurement of positively confirmed drawables while the profiler reads metrics.
/// Callbacks may arrive out of submission order. The latest time is in Metal host seconds.
#[derive(Debug, Default, Clone)]
struct DisplayMetrics {
    observed: u32,
    displayed: u32,
    displayed_full: u32,
    latest_time: f64,
    // Callback order is retained even when the WebView is busy or callbacks arrive late.
    times: std::collections::VecDeque<f64>,
}

impl DisplayMetrics {
    fn note_display(&mut self, time: f64, full: bool) {
        self.displayed = self.displayed.saturating_add(1);
        self.displayed_full = self.displayed_full.saturating_add(u32::from(full));
        self.latest_time = self.latest_time.max(time);
        if self.times.len() == DISPLAY_HISTORY {
            self.times.pop_front();
        }
        self.times.push_back(time);
    }
}

const DISPLAY_HISTORY: usize = 128;
pub const NATIVE_DISPLAY_METRICS_BYTES: usize = 24;

/// Serialized size of the appended native-present block, in bytes.
pub const NATIVE_PRESENT_METRICS_BYTES: usize = 32;

/// Block marker: ASCII `NPM1`, little-endian. A reader that finds the right
/// number of trailing bytes but the wrong magic is looking at drift, not at this
/// block, and must report "absent" rather than decode noise.
pub const NATIVE_PRESENT_METRICS_MAGIC: u32 = u32::from_le_bytes(*b"NPM1");

/// One completed render-thread cycle, in microseconds, plus two lifetime
/// counters. Every field is `u32`: at microsecond resolution that tops out near
/// 71 minutes for a duration, which no single frame phase can reach, and the
/// counters saturate rather than wrap so a long session degrades into a stuck
/// number instead of a plausible-looking small one.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
#[repr(C)]
pub struct NativePresentMetrics {
    /// Previous `end_frame` return → this `end_frame` return. THE headline:
    /// submission cadence. `0` before a second submission.
    pub present_to_present_us: u32,
    /// Previous `end_frame` return → this cycle's `begin_frame` entry: message
    /// handling (frame commits, delta apply, chrome), export stepping, failed
    /// drawable attempts, and idle. Not renderer work: the loop's other life.
    pub between_frames_us: u32,
    /// The `acquire_presentation` call, after render: submitting the frame and,
    /// on the on-screen target, `nextDrawable()`, which Apple documents as
    /// BLOCKING on swapchain backpressure; the number that separates "we are
    /// slow" from "we are being paced by the display".
    pub next_drawable_us: u32,
    /// `begin_frame` + `RenderState::render` (scene work): decode, text layout,
    /// tile paint, blit. `begin_frame` itself never waits.
    pub render_us: u32,
    /// The `end_frame` call: copying into the drawable and presenting it.
    pub present_us: u32,
    /// Cycles that reached `end_frame` since the render thread started. The
    /// reader divides its own delta of this by its own wall-clock delta to get a
    /// true average frame rate, independent of how often it polls.
    pub presented_frames: u32,
    /// Attempts that produced no drawable (pool exhausted past the layer's
    /// timeout, or a drawable whose size no longer matches the screen surface).
    /// Cheap to ignore when small; a climbing number is backpressure or a resize
    /// race, and either way the frame did not happen.
    pub missed_drawables: u32,
}

#[cfg(feature = "blood")]
unsafe extern "C" {
    fn crystal_metal_metric_stamp(ms: f64) -> u64;
    fn crystal_metal_record_present(
        begun: u64,
        rendered: u64,
        acquired: u64,
        previous: u64,
        has_previous: bool,
        now_ms: f64,
        metrics: *mut NativePresentMetrics,
        bands: *mut u32,
        bands_len: usize,
    ) -> u64;
}

impl NativePresentMetrics {
    /// Serialize into the appended block layout (little-endian `u32`s):
    ///
    /// ```text
    ///  +0  u32 magic (NPM1)
    ///  +4  u32 present_to_present_us
    ///  +8  u32 between_frames_us
    /// +12  u32 next_drawable_us
    /// +16  u32 render_us
    /// +20  u32 present_us
    /// +24  u32 presented_frames
    /// +28  u32 missed_drawables
    /// ```
    pub fn pack(&self, out: &mut [u8; NATIVE_PRESENT_METRICS_BYTES]) {
        let fields = [
            NATIVE_PRESENT_METRICS_MAGIC,
            self.present_to_present_us,
            self.between_frames_us,
            self.next_drawable_us,
            self.render_us,
            self.present_us,
            self.presented_frames,
            self.missed_drawables,
        ];
        for (slot, value) in out.chunks_exact_mut(4).zip(fields) {
            slot.copy_from_slice(&value.to_le_bytes());
        }
    }
}

/// A clock reading in milliseconds → an integer microsecond stamp.
///
/// Every instant is rounded ONCE, here, and every phase is then a difference of
/// two stamps. Rounding each phase instead would let the four of them miss their
/// own total by a microsecond: a rounding artefact, but one that turns the "the
/// phases tile the interval" contract into "the phases nearly tile the interval",
/// which is not a contract a bar chart can be drawn from.
///
/// A non-finite or negative reading (a clock that went backwards, which the
/// `Clock` contract forbids but nothing enforces) collapses to `0` rather than
/// wrapping into a huge duration.
#[cfg(not(feature = "blood"))]
fn ms_to_us(ms: f64) -> u64 {
    if !ms.is_finite() || ms <= 0.0 {
        return 0;
    }
    let us = ms * 1000.0;
    if us >= u64::MAX as f64 {
        u64::MAX
    } else {
        us.round() as u64
    }
}

#[cfg(feature = "blood")]
fn ms_to_us(ms: f64) -> u64 {
    crate::blood::checked(|| unsafe { crystal_metal_metric_stamp(ms) })
}

/// `later − earlier`, clamped into the wire's `u32`. Saturating on both ends: a
/// backwards pair reads `0` instead of a near-eternity, and a phase longer than
/// ~71 minutes pins at the ceiling instead of wrapping to a small plausible one.
#[cfg(any(test, not(feature = "blood")))]
fn span_us(earlier: u64, later: u64) -> u32 {
    u32::try_from(later.saturating_sub(earlier)).unwrap_or(u32::MAX)
}

/// Accumulates one render-thread cycle and publishes it when the frame presents.
///
/// Owned by the render loop and touched only from the render thread, so it needs
/// no synchronization: the `read_frame_metrics` reply is assembled on that same
/// thread, in the same message loop, between frames.
///
/// The recorder is told about instants, not about frames. Every phase is a
/// difference of two readings of the loop's clock, and a cycle is only PUBLISHED
/// once it presents: an attempt that could not get a drawable leaves the last
/// published cycle alone and bumps [`NativePresentMetrics::missed_drawables`].
#[derive(Debug, Default)]
pub(crate) struct PresentRecorder {
    /// When the last cycle's `end_frame` returned. `None` until the first frame
    /// presents, which is what makes the first cycle report a `0` interval
    /// instead of measuring from an arbitrary epoch.
    last_present_us: Option<u64>,
    /// This attempt's `begin_frame` entry. Overwritten by each attempt and
    /// consumed only when one succeeds, so a failed acquisition falls into the
    /// NEXT successful cycle's `between_frames_us` rather than inventing a phase.
    attempt_started_us: u64,
    drawable_acquired_us: u64,
    render_returned_us: u64,
    latest: NativePresentMetrics,
    display: Arc<Mutex<DisplayMetrics>>,
    render_bands: [u32; 32],
}

impl PresentRecorder {
    pub(crate) fn new() -> Self {
        Self::default()
    }

    pub(crate) fn observe_display(
        &self,
        full: bool,
        on_displayed: Option<PresentedFrameCallback>,
    ) -> PresentedFrameCallback {
        let mut stats = self.display.lock().unwrap_or_else(|err| err.into_inner());
        stats.observed = stats.observed.saturating_add(1);
        let display = Arc::clone(&self.display);
        Box::new(move |time| {
            if let Some(on_displayed) = on_displayed {
                on_displayed(time);
            }
            let mut stats = display.lock().unwrap_or_else(|err| err.into_inner());
            stats.note_display(time, full);
        })
    }

    pub(crate) fn camera_display_observer(&self) -> super::CameraDisplayObserver {
        let display = Arc::clone(&self.display);
        Arc::new(move |time| {
            let mut stats = display.lock().unwrap_or_else(|err| err.into_inner());
            stats.observed = stats.observed.saturating_add(1);
            stats.note_display(time, false);
        })
    }

    pub(crate) fn render_band_bytes(&self) -> [u8; 132] {
        let mut bytes = [0; 132];
        bytes[..4].copy_from_slice(b"NRH1");
        for (out, value) in bytes[4..].chunks_exact_mut(4).zip(self.render_bands) {
            out.copy_from_slice(&value.to_le_bytes());
        }
        bytes
    }

    /// The history and summary in a metrics reply describe the same set of
    /// displayed drawables. A Metal callback can update both between reads.
    pub(crate) fn display_blocks(&self) -> (Vec<u8>, [u8; NATIVE_DISPLAY_METRICS_BYTES]) {
        let stats = self.display.lock().unwrap_or_else(|err| err.into_inner());
        let mut history = Vec::with_capacity(12 + stats.times.len() * 8);
        history.extend_from_slice(b"NDH1");
        history.extend_from_slice(&stats.displayed.to_le_bytes());
        history.extend_from_slice(&(stats.times.len() as u32).to_le_bytes());
        for time in &stats.times {
            history.extend_from_slice(&time.to_le_bytes());
        }
        let mut summary = [0; NATIVE_DISPLAY_METRICS_BYTES];
        summary[0..4].copy_from_slice(b"NDM1");
        summary[4..8].copy_from_slice(&stats.observed.to_le_bytes());
        summary[8..12].copy_from_slice(&stats.displayed.to_le_bytes());
        summary[12..16].copy_from_slice(&stats.displayed_full.to_le_bytes());
        summary[16..24].copy_from_slice(&stats.latest_time.to_le_bytes());
        (history, summary)
    }

    /// Immediately BEFORE `FrameTarget::begin_frame`.
    pub(crate) fn cycle_started(&mut self, now_ms: f64) {
        self.attempt_started_us = ms_to_us(now_ms);
    }

    /// `acquire_presentation` returned `true`: the drawable is in hand.
    pub(crate) fn drawable_acquired(&mut self, now_ms: f64) {
        self.drawable_acquired_us = ms_to_us(now_ms);
    }

    /// `begin_frame` or `acquire_presentation` returned `false`: no frame shown.
    pub(crate) fn drawable_missed(&mut self) {
        self.latest.missed_drawables = self.latest.missed_drawables.saturating_add(1);
    }

    /// `RenderState::render` returned.
    pub(crate) fn render_returned(&mut self, now_ms: f64) {
        self.render_returned_us = ms_to_us(now_ms);
    }

    /// `end_frame` returned: the frame is on its way to the screen. Publishes
    /// the cycle.
    #[cfg(not(feature = "blood"))]
    pub(crate) fn presented(&mut self, now_ms: f64) {
        let presented_us = ms_to_us(now_ms);
        self.latest.render_us = span_us(self.attempt_started_us, self.render_returned_us);
        self.latest.next_drawable_us = span_us(self.render_returned_us, self.drawable_acquired_us);
        // This same native cycle already records render_us. Count it at its
        // owner, including while a blocked WebView cannot renew a metrics lease.
        let ms = self.latest.render_us / 1000;
        let band = if ms < 16 { ms } else { (15 + ms / 16).min(31) };
        let count = &mut self.render_bands[band as usize];
        *count = count.saturating_add(1);
        self.latest.present_us = span_us(self.drawable_acquired_us, presented_us);
        match self.last_present_us {
            // The first presented frame has no predecessor to measure against:
            // reporting the time since thread start would be a made-up interval.
            None => {
                self.latest.between_frames_us = 0;
                self.latest.present_to_present_us = 0;
            }
            Some(previous) => {
                self.latest.between_frames_us = span_us(previous, self.attempt_started_us);
                self.latest.present_to_present_us = span_us(previous, presented_us);
            }
        }
        self.last_present_us = Some(presented_us);
        self.latest.presented_frames = self.latest.presented_frames.saturating_add(1);
    }

    #[cfg(feature = "blood")]
    pub(crate) fn presented(&mut self, now_ms: f64) {
        let stamp = crate::blood::checked(|| unsafe {
            crystal_metal_record_present(
                self.attempt_started_us,
                self.render_returned_us,
                self.drawable_acquired_us,
                self.last_present_us.unwrap_or(0),
                self.last_present_us.is_some(),
                now_ms,
                &mut self.latest,
                self.render_bands.as_mut_ptr(),
                self.render_bands.len(),
            )
        });
        self.last_present_us = Some(stamp);
    }

    /// The last PUBLISHED cycle plus the lifetime counters.
    pub(crate) fn snapshot(&self) -> NativePresentMetrics {
        self.latest
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn display_counts_only_confirmed_drawables_including_partial_and_out_of_order() {
        let recorder = PresentRecorder::new();
        let full = recorder.observe_display(true, None);
        let partial = recorder.observe_display(false, None);
        drop(recorder.observe_display(true, None));
        let stats = || recorder.display.lock().unwrap().clone();
        assert_eq!(stats().observed, 3);
        assert_eq!(stats().displayed, 0);
        partial(12.5);
        full(12.0);
        assert_eq!(stats().displayed, 2);
        assert_eq!(stats().displayed_full, 1);
        assert_eq!(stats().latest_time, 12.5);
        let (history, summary) = recorder.display_blocks();
        assert_eq!(history[4..8], summary[8..12]);
        assert_eq!(&history[0..4], b"NDH1");
        assert_eq!(&history[12..20], &12.5f64.to_le_bytes());
        assert_eq!(&history[20..28], &12f64.to_le_bytes());
        for index in 0..130 {
            recorder.observe_display(true, None)(20.0 + f64::from(index));
        }
        let (history, summary) = recorder.display_blocks();
        assert_eq!(history[4..8], summary[8..12]);
        assert_eq!(history.len(), 12 + 128 * 8);
        assert_eq!(&history[4..8], &132u32.to_le_bytes());
        assert_eq!(&history[12..20], &22f64.to_le_bytes());
    }

    /// Drive one full cycle at explicit instants (ms).
    fn cycle(recorder: &mut PresentRecorder, begin: f64, rendered: f64, acquired: f64, end: f64) {
        recorder.cycle_started(begin);
        recorder.render_returned(rendered);
        recorder.drawable_acquired(acquired);
        recorder.presented(end);
    }

    #[test]
    fn measured_render_bands_include_all_submissions_and_keep_the_budget_boundary_exact() {
        let mut recorder = PresentRecorder::new();
        for ms in [0.1, 15.999, 16.0, 31.999, 32.0, 255.0, 256.0, 800.0] {
            cycle(&mut recorder, 0., ms, ms, ms);
        }
        assert_eq!(recorder.render_bands.iter().sum::<u32>(), 8);
        assert_eq!(recorder.render_bands[15..18], [1, 2, 1]);
        assert_eq!(recorder.render_bands[30..], [1, 2]);
    }

    /// The FIRST frame has nothing to measure an interval against, and saying so
    /// with a `0` is the point: a made-up interval measured from thread start
    /// would read as a catastrophic frame time on the very first sample the
    /// overlay ever draws.
    #[test]
    fn the_first_presented_frame_reports_no_interval_but_real_phases() {
        let mut recorder = PresentRecorder::new();
        cycle(&mut recorder, 10.0, 16.0, 20.0, 21.0);

        let snapshot = recorder.snapshot();
        assert_eq!(snapshot.present_to_present_us, 0);
        assert_eq!(snapshot.between_frames_us, 0);
        assert_eq!(snapshot.next_drawable_us, 4_000);
        assert_eq!(snapshot.render_us, 6_000);
        assert_eq!(snapshot.present_us, 1_000);
        assert_eq!(snapshot.presented_frames, 1);
    }

    /// THE CONTRACT the overlay draws its bar from: the four phases sum to
    /// present-to-present exactly. They can, because each is the gap between two
    /// consecutive reads of one monotonic clock and together they tile the whole
    /// interval. There is no unmeasured remainder to hide a blocking
    /// `nextDrawable` in.
    #[test]
    fn the_four_phases_sum_to_present_to_present() {
        let mut recorder = PresentRecorder::new();
        cycle(&mut recorder, 0.0, 7.5, 8.0, 8.25);
        cycle(&mut recorder, 9.0, 17.0, 20.0, 20.5);

        let s = recorder.snapshot();
        assert_eq!(
            s.between_frames_us + s.next_drawable_us + s.render_us + s.present_us,
            s.present_to_present_us,
        );
        assert_eq!(s.between_frames_us, 750);
        assert_eq!(s.next_drawable_us, 3_000);
        assert_eq!(s.render_us, 8_000);
        assert_eq!(s.present_us, 500);
        assert_eq!(s.present_to_present_us, 12_250);
        assert_eq!(s.presented_frames, 2);
    }

    /// A cycle that never got a drawable did not reach the screen, so it must not
    /// overwrite the last cycle that did, but it must not vanish either. The
    /// attempt's cost lands in the NEXT successful cycle's `between_frames_us`,
    /// which keeps the sum identity above true across the gap.
    #[test]
    fn a_missed_drawable_is_counted_and_folded_into_the_next_interval() {
        let mut recorder = PresentRecorder::new();
        cycle(&mut recorder, 0.0, 1.0, 5.0, 6.0);
        let after_first = recorder.snapshot();

        recorder.cycle_started(7.0);
        recorder.drawable_missed();
        assert_eq!(
            recorder.snapshot().next_drawable_us,
            after_first.next_drawable_us,
            "a frame that never presented must not republish itself as one that did",
        );
        assert_eq!(recorder.snapshot().missed_drawables, 1);
        assert_eq!(recorder.snapshot().presented_frames, 1);

        cycle(&mut recorder, 10.0, 11.0, 15.0, 16.0);
        let s = recorder.snapshot();
        assert_eq!(
            s.between_frames_us + s.next_drawable_us + s.render_us + s.present_us,
            s.present_to_present_us,
            "the failed attempt is inside the interval, so the split must still tile it",
        );
        assert_eq!(s.present_to_present_us, 10_000);
        assert_eq!(s.missed_drawables, 1);
        assert_eq!(s.presented_frames, 2);
    }

    /// A BLOCKING drawable acquisition is the reading this whole task exists for:
    /// paced by the display, it dominates the cycle while `render` stays cheap.
    /// Attributing it to render work would send the reader after the rasterizer.
    #[test]
    fn a_blocking_drawable_acquisition_is_reported_as_drawable_time() {
        let mut recorder = PresentRecorder::new();
        cycle(&mut recorder, 0.0, 0.9, 1.0, 1.1);
        cycle(&mut recorder, 1.2, 2.0, 17.2, 17.3);

        let s = recorder.snapshot();
        assert!(
            s.next_drawable_us > s.render_us,
            "a display-paced frame must read as drawable pressure, not scene cost",
        );
        assert_eq!(s.next_drawable_us, 15_200);
    }

    /// The wire layout is the shipped contract with the TypeScript decoder in
    /// `apps/native`. Offsets are pinned field by field; the magic guards a reader
    /// that finds trailing bytes belonging to something else.
    #[test]
    fn the_packed_block_pins_its_wire_layout() {
        let metrics = NativePresentMetrics {
            present_to_present_us: 16_600,
            between_frames_us: 1_100,
            next_drawable_us: 2_200,
            render_us: 3_300,
            present_us: 10_000,
            presented_frames: 4_242,
            missed_drawables: 7,
        };
        let mut out = [0u8; NATIVE_PRESENT_METRICS_BYTES];
        metrics.pack(&mut out);

        let at = |offset: usize| -> u32 {
            u32::from_le_bytes(out[offset..offset + 4].try_into().expect("4 bytes"))
        };
        assert_eq!(at(0), NATIVE_PRESENT_METRICS_MAGIC);
        assert_eq!(&out[0..4], b"NPM1");
        assert_eq!(at(4), 16_600);
        assert_eq!(at(8), 1_100);
        assert_eq!(at(12), 2_200);
        assert_eq!(at(16), 3_300);
        assert_eq!(at(20), 10_000);
        assert_eq!(at(24), 4_242);
        assert_eq!(at(28), 7);
    }

    /// A clock that went backwards violates the `Clock` contract, but nothing
    /// enforces it. Collapsing to `0` keeps a violation from wrapping into a
    /// multi-hour phase that would read as a hang, in either direction, since a
    /// backwards PAIR reaches the same conclusion through `span_us`.
    #[test]
    fn an_unusable_reading_collapses_to_zero_rather_than_wrapping() {
        assert_eq!(ms_to_us(-1.0), 0);
        assert_eq!(ms_to_us(f64::NAN), 0);
        assert_eq!(ms_to_us(f64::INFINITY), 0);
        assert_eq!(span_us(500, 100), 0);
        assert_eq!(span_us(0, u64::MAX), u32::MAX);
    }

    /// Every instant is rounded once, so the phases tile the interval EXACTLY
    /// even when the readings are fractional microseconds. Rounding each phase
    /// separately drifts by a microsecond here, which is invisible in a number and
    /// fatal to the identity the overlay's bar depends on.
    #[test]
    fn fractional_readings_still_tile_the_interval_exactly() {
        let mut recorder = PresentRecorder::new();
        cycle(&mut recorder, 0.0004, 0.0009, 0.0015, 0.0021);
        cycle(&mut recorder, 0.0026, 0.0033, 0.0041, 0.0048);

        let s = recorder.snapshot();
        assert_eq!(
            s.between_frames_us + s.next_drawable_us + s.render_us + s.present_us,
            s.present_to_present_us,
        );
    }
}
