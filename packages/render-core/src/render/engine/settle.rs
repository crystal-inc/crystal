//! When a motion channel (presence, viewport, zoom) counts as at rest.
//!
//! A host that renders once per input frame (the browser's rAF loop) measures
//! rest in render ticks: the frame that follows the last motion is evidence of
//! a pause. A host whose loop renders on its own thread (native) cannot: its
//! frames say nothing about the user pausing, and presenting frames only to
//! count them queues drawables ahead of the next input. There rest is a quiet
//! TIME after the last motion, and the loop wakes when it ends instead.

#[cfg(feature = "blood")]
// Use the very same native libm entry points the reference uses.
#[no_mangle]
extern "C" fn crystal_tiles_host_log_f32(value: f32) -> f32 {
    value.ln()
}

#[cfg(feature = "blood")]
#[no_mangle]
extern "C" fn crystal_tiles_host_log_f64(value: f64) -> f64 {
    value.ln()
}

#[cfg(feature = "blood")]
#[no_mangle]
extern "C" fn crystal_tiles_host_exp_f64(value: f64) -> f64 {
    value.exp()
}

#[cfg(feature = "blood")]
unsafe extern "C" {
    fn crystal_tiles_quiet_clock(ms: f64) -> bool;
    #[cfg(test)]
    fn crystal_tiles_motion_observe(state: &mut MotionSettle, motion: bool, now_ms: f64);
    #[cfg(test)]
    fn crystal_tiles_motion_active(
        state: &MotionSettle,
        quiet: bool,
        window_ms: f64,
        ticks: u32,
        now_ms: f64,
    ) -> bool;
    #[cfg(test)]
    fn crystal_tiles_motion_until(
        state: &MotionSettle,
        window_ms: f64,
        deadline_ms: &mut f64,
    ) -> bool;
    #[cfg(test)]
    fn crystal_tiles_pace_observe(
        state: &mut BloodPace,
        sample: f64,
        logarithmic: bool,
        now_ms: f64,
        smoothed_ms: u32,
    );
    #[cfg(test)]
    fn crystal_tiles_pace_project(state: &BloodPace, ms: f64, logarithmic: bool) -> f32;
}

/// How a host's render loop relates to its input.
#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) enum SettleClock {
    /// Render ticks follow input one to one.
    Ticks,
    /// The loop renders on its own; rest is this many ms without motion.
    Quiet(f64),
}

impl SettleClock {
    #[cfg(feature = "blood")]
    pub(crate) fn from_quiet_ms(ms: f64) -> Self {
        if crate::blood::checked(|| unsafe { crystal_tiles_quiet_clock(ms) }) {
            Self::Quiet(ms)
        } else {
            Self::Ticks
        }
    }

    #[cfg(not(feature = "blood"))]
    pub(crate) fn from_quiet_ms(ms: f64) -> Self {
        if ms.is_finite() && ms > 0.0 {
            Self::Quiet(ms)
        } else {
            Self::Ticks
        }
    }
}

/// One channel's motion history, read under either clock.
#[derive(Debug, Clone, Copy)]
#[cfg_attr(feature = "blood", repr(C))]
pub(crate) struct MotionSettle {
    /// Consecutive motion-free render ticks (`Ticks` clock).
    still_ticks: u32,
    /// Injected-clock time of the last observed motion (`Quiet` clock).
    last_motion_ms: f64,
}

impl MotionSettle {
    /// A channel that has never moved: at rest under either clock.
    pub(crate) const fn at_rest() -> Self {
        Self {
            still_ticks: u32::MAX,
            last_motion_ms: f64::NEG_INFINITY,
        }
    }

    /// Record one render tick's motion sample at `now_ms`.
    #[cfg(all(feature = "blood", test))]
    pub(crate) fn observe(&mut self, motion: bool, now_ms: f64) {
        crate::blood::checked(|| unsafe { crystal_tiles_motion_observe(self, motion, now_ms) });
    }

    #[cfg(not(feature = "blood"))]
    pub(crate) fn observe(&mut self, motion: bool, now_ms: f64) {
        if motion {
            self.still_ticks = 0;
            self.last_motion_ms = now_ms;
        } else {
            self.still_ticks = self.still_ticks.saturating_add(1);
            // A clock that went back restarts the quiet window rather than
            // leaving it unreachable.
            if now_ms < self.last_motion_ms {
                self.last_motion_ms = now_ms;
            }
        }
    }

    /// End the channel now (an explicit gesture end).
    pub(crate) fn end(&mut self) {
        *self = Self::at_rest();
    }

    /// Whether the channel is still within its settle window.
    #[cfg(all(feature = "blood", test))]
    pub(crate) fn active(&self, clock: SettleClock, ticks: u32, now_ms: f64) -> bool {
        let (quiet, window_ms) = match clock {
            SettleClock::Ticks => (false, 0.0),
            SettleClock::Quiet(ms) => (true, ms),
        };
        crate::blood::checked(|| unsafe {
            crystal_tiles_motion_active(self, quiet, window_ms, ticks, now_ms)
        })
    }

    #[cfg(not(feature = "blood"))]
    pub(crate) fn active(&self, clock: SettleClock, ticks: u32, now_ms: f64) -> bool {
        match clock {
            SettleClock::Ticks => self.still_ticks < ticks,
            SettleClock::Quiet(ms) => now_ms - self.last_motion_ms < ms,
        }
    }

    /// When the window after the last motion closes under a `Quiet` clock.
    /// `None` under `Ticks`, whose window closes only by rendering, or for a
    /// channel that never moved.
    #[cfg(all(feature = "blood", test))]
    pub(crate) fn quiet_until(&self, clock: SettleClock) -> Option<f64> {
        let SettleClock::Quiet(ms) = clock else {
            return None;
        };
        let mut deadline = 0.0;
        crate::blood::checked(|| unsafe { crystal_tiles_motion_until(self, ms, &mut deadline) })
            .then_some(deadline)
    }

    #[cfg(not(feature = "blood"))]
    pub(crate) fn quiet_until(&self, clock: SettleClock) -> Option<f64> {
        match clock {
            SettleClock::Quiet(ms) => Some(self.last_motion_ms + ms).filter(|t| t.is_finite()),
            SettleClock::Ticks => None,
        }
    }
}

#[cfg(feature = "blood")]
#[derive(Debug, Clone, Copy, Default)]
#[repr(C)]
struct BloodPace {
    last_value: f64,
    last_ms: f64,
    per_ms: f64,
    observed: bool,
}

#[cfg(feature = "blood")]
#[derive(Debug, Clone, Copy, Default)]
#[repr(transparent)]
struct Pace<const SMOOTHED_MS: u32>(BloodPace);

#[cfg(all(feature = "blood", test))]
impl<const SMOOTHED_MS: u32> Pace<SMOOTHED_MS> {
    fn observe(&mut self, value: f64, now_ms: f64, logarithmic: bool) {
        crate::blood::checked(|| unsafe {
            crystal_tiles_pace_observe(&mut self.0, value, logarithmic, now_ms, SMOOTHED_MS)
        });
    }

    fn project(&self, ms: f64, logarithmic: bool) -> f32 {
        crate::blood::checked(|| unsafe { crystal_tiles_pace_project(&self.0, ms, logarithmic) })
    }
}

#[cfg(not(feature = "blood"))]
/// How fast a value changes, smoothed over the last `SMOOTHED_MS`.
#[derive(Debug, Clone, Copy, Default)]
struct Pace<const SMOOTHED_MS: u32> {
    last: Option<(f64, f64)>,
    per_ms: f64,
}

#[cfg(not(feature = "blood"))]
impl<const SMOOTHED_MS: u32> Pace<SMOOTHED_MS> {
    fn observe(&mut self, value: f64, now_ms: f64) {
        if let Some((last, at)) = self.last.replace((value, now_ms)) {
            let passed = now_ms - at;
            let change = value - last;
            if passed > 0.0 && change.is_finite() {
                let weight = 1.0 - (-passed / f64::from(SMOOTHED_MS)).exp();
                self.per_ms += (change / passed - self.per_ms) * weight;
            } else {
                self.last = Some((last, at));
            }
        }
    }
}

/// How fast the scale changes. Smoothed over a few refreshes, so that a wheel that
/// turns in steps counts by its pace and not by one step.
#[derive(Debug, Clone, Copy, Default)]
#[cfg_attr(feature = "blood", repr(C))]
pub(crate) struct ZoomSpeed(Pace<50>);

impl ZoomSpeed {
    #[cfg(all(feature = "blood", test))]
    pub(crate) fn observe(&mut self, scale: f32, now_ms: f64) {
        self.0.observe(f64::from(scale), now_ms, true);
    }

    #[cfg(not(feature = "blood"))]
    pub(crate) fn observe(&mut self, scale: f32, now_ms: f64) {
        self.0.observe(f64::from(scale).ln(), now_ms);
    }

    /// The scale this zoom reaches in that time, as a multiple of the present one.
    #[cfg(all(feature = "blood", test))]
    pub(crate) fn factor_in(&self, ms: f64) -> f32 {
        self.0.project(ms, true)
    }

    #[cfg(not(feature = "blood"))]
    pub(crate) fn factor_in(&self, ms: f64) -> f32 {
        (self.0.per_ms * ms).exp() as f32
    }
}

/// How fast the middle of the view travels over the design. Hardly smoothed: a
/// move the editor makes by itself starts at full speed and is over in 200 ms.
#[derive(Debug, Clone, Copy, Default)]
#[cfg_attr(feature = "blood", repr(C))]
pub(crate) struct TravelSpeed(Pace<16>, Pace<16>);

impl TravelSpeed {
    #[cfg(all(feature = "blood", test))]
    pub(crate) fn observe(&mut self, (x, y): (f32, f32), now_ms: f64) {
        self.0.observe(f64::from(x), now_ms, false);
        self.1.observe(f64::from(y), now_ms, false);
    }

    #[cfg(not(feature = "blood"))]
    pub(crate) fn observe(&mut self, (x, y): (f32, f32), now_ms: f64) {
        self.0.observe(f64::from(x), now_ms);
        self.1.observe(f64::from(y), now_ms);
    }

    /// The way it goes in that time, in units of the design.
    #[cfg(all(feature = "blood", test))]
    pub(crate) fn way_in(&self, ms: f64) -> (f32, f32) {
        (self.0.project(ms, false), self.1.project(ms, false))
    }

    #[cfg(not(feature = "blood"))]
    pub(crate) fn way_in(&self, ms: f64) -> (f32, f32) {
        ((self.0.per_ms * ms) as f32, (self.1.per_ms * ms) as f32)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_zoom_is_expected_to_go_on_at_its_pace() {
        // Half the scale every 200 ms, smoothly and in steps of 50 ms.
        for step_ms in [10.0, 50.0] {
            let mut speed = ZoomSpeed::default();
            for frame in 0..60 {
                let now = f64::from(frame) * 10.0;
                let reached = (now / step_ms).floor() * step_ms;
                speed.observe(0.5f64.powf(reached / 200.0) as f32, now);
            }
            let ahead = speed.factor_in(200.0);
            assert!((0.4..0.65).contains(&ahead), "{ahead} at {step_ms}");
        }
        let mut speed = ZoomSpeed::default();
        assert_eq!(speed.factor_in(200.0), 1.0, "nothing is known yet");
        for (scale, now) in [(1.0, 0.0), (0.5, 100.0), (0.5, 100.0), (0.5, 900.0)] {
            speed.observe(scale, now);
        }
        assert!((speed.factor_in(200.0) - 1.0).abs() < 0.01, "at rest");
    }

    #[test]
    fn a_view_is_expected_to_travel_on() {
        let mut speed = TravelSpeed::default();
        assert_eq!(speed.way_in(100.0), (0.0, 0.0), "nothing is known yet");
        for frame in 0..4 {
            speed.observe((frame as f32 * 32.0, -8.0), f64::from(frame) * 16.0);
        }
        let (x, y) = speed.way_in(100.0);
        assert!((180.0..=200.0).contains(&x) && y == 0.0, "{x} {y}");
        speed.observe((96.0, -8.0), 1000.0);
        assert!(speed.way_in(100.0).0.abs() < 0.01, "at rest");
    }

    #[test]
    fn ticks_rest_after_the_motion_free_frames_whatever_the_time() {
        let mut settle = MotionSettle::at_rest();
        assert!(!settle.active(SettleClock::Ticks, 4, 0.0));
        settle.observe(true, 0.0);
        for tick in 0..4 {
            assert!(
                settle.active(SettleClock::Ticks, 4, 10_000.0),
                "tick {tick}"
            );
            settle.observe(false, 0.0);
        }
        assert!(!settle.active(SettleClock::Ticks, 4, 0.0));
        assert_eq!(settle.quiet_until(SettleClock::Ticks), None);
    }

    #[test]
    fn quiet_time_rests_by_the_clock_without_rendering_any_frame() {
        let clock = SettleClock::Quiet(120.0);
        let mut settle = MotionSettle::at_rest();
        assert_eq!(settle.quiet_until(clock), None);
        settle.observe(true, 10.0);
        // However many still frames render inside the window, it stays active.
        for _ in 0..50 {
            settle.observe(false, 100.0);
        }
        assert!(settle.active(clock, 0, 129.9));
        assert_eq!(settle.quiet_until(clock), Some(130.0));
        // No frame at all is needed to reach rest.
        assert!(!settle.active(clock, 0, 130.0));
    }

    #[test]
    fn an_explicit_end_rests_at_once_and_a_backward_clock_restarts_the_window() {
        let clock = SettleClock::Quiet(120.0);
        let mut settle = MotionSettle::at_rest();
        settle.observe(true, 500.0);
        settle.end();
        assert!(!settle.active(clock, 0, 500.0));
        assert!(!settle.active(SettleClock::Ticks, 4, 500.0));

        settle.observe(true, 500.0);
        settle.observe(false, 5.0);
        assert_eq!(settle.quiet_until(clock), Some(125.0));
    }

    #[test]
    fn non_positive_quiet_times_mean_ticks() {
        assert_eq!(SettleClock::from_quiet_ms(0.0), SettleClock::Ticks);
        assert_eq!(SettleClock::from_quiet_ms(-1.0), SettleClock::Ticks);
        assert_eq!(SettleClock::from_quiet_ms(f64::NAN), SettleClock::Ticks);
        assert_eq!(SettleClock::from_quiet_ms(120.0), SettleClock::Quiet(120.0));
    }
}
