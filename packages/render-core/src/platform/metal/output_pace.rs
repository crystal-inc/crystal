//! When the presenter may hand the next picture to the display. The display
//! takes one for every refresh, so a second one in the same refresh would only
//! queue behind the first and every later picture would reach the eye late.
//! For the same reason no more are on their way at once than the display needs.
//!
//! All times are milliseconds on the `CACurrentMediaTime` clock.

use crate::native_api::PresentClock;
#[cfg(not(feature = "blood"))]
use crate::native_api::MAX_DISPLAY_DEPTH;

#[cfg(feature = "blood")]
unsafe extern "C" {
    fn crystal_metal_output_depth(late: u32) -> usize;
}

/// A picture handed over later than this before a refresh misses it.
#[cfg(any(test, not(feature = "blood")))]
const LATEST_MS: f64 = 3.;
/// A picture that only repeats known pixels leaves a fresh scene the time until here.
#[cfg(any(test, not(feature = "blood")))]
const PATIENT_MS: f64 = 6.;
/// Moved pictures in a row that a display shows late when it always takes that
/// long. A busy moment delays only some of so many.
#[cfg(any(test, not(feature = "blood")))]
const SLOW_DISPLAY: u32 = 16;

#[derive(Default)]
pub(super) struct OutputPace {
    display: PresentClock,
    /// Time between two refreshes of the fastest display. The pictures shown
    /// so far cannot tell: a slow stretch would pass for a slow display.
    fastest_ms: Option<f64>,
    handed_over: Option<f64>,
    /// Moved pictures in a row that were seen two refreshes after their
    /// hand-over or later.
    late: u32,
}

impl OutputPace {
    pub(super) fn set_fastest_display(&mut self, interval_ms: Option<f64>) {
        self.fastest_ms = interval_ms;
    }

    pub(super) fn shown(&mut self, at: f64) {
        self.display.observe_display(at);
    }

    pub(super) fn handed_over(&mut self, now: f64) {
        self.handed_over = Some(now);
    }

    /// A moved picture handed over at `from` was seen at `at`.
    pub(super) fn answered(&mut self, from: f64, at: f64) {
        #[cfg(feature = "blood")]
        {
            self.late = self.display.output_answer(from, at, self.late);
        }
        #[cfg(not(feature = "blood"))]
        {
            let interval = self.display.interval();
            let late = interval.is_some_and(|interval| at - from >= 2. * interval);
            self.late = if late { self.late.saturating_add(1) } else { 0 };
        }
    }

    /// Pictures on their way at once that show one on every refresh. Two, and the
    /// last drawable is left to the scene. A display that never shows one sooner
    /// than two refreshes after its hand-over needs three. Behind two others every
    /// picture takes that long, so three for a passing delay would keep themselves.
    pub(super) fn depth(&self) -> usize {
        #[cfg(feature = "blood")]
        {
            crate::blood::checked(|| unsafe { crystal_metal_output_depth(self.late) })
        }
        #[cfg(not(feature = "blood"))]
        {
            if self.late < SLOW_DISPLAY {
                MAX_DISPLAY_DEPTH - 1
            } else {
                MAX_DISPLAY_DEPTH
            }
        }
    }

    /// The moment the next picture is due, `now` at the earliest, or `None`
    /// when the display's rhythm is unknown. `patient` pictures wait for a
    /// newer camera or scene as long as the refresh allows.
    #[cfg(not(feature = "blood"))]
    pub(super) fn due(&self, now: f64, patient: bool) -> Option<f64> {
        let interval = self.interval()?;
        let latest = LATEST_MS.min(interval * 0.3);
        let refresh_for = |at: f64| self.display.refresh_from(at + latest, interval);
        let mut refresh = refresh_for(now)?;
        if let Some(taken) = self.handed_over.and_then(refresh_for) {
            refresh = refresh.max(taken + interval);
        }
        let before = if patient {
            PATIENT_MS.min(interval * 0.6)
        } else {
            interval + latest
        };
        Some(now.max(refresh - before))
    }

    #[cfg(feature = "blood")]
    pub(super) fn due(&self, now: f64, patient: bool) -> Option<f64> {
        self.display
            .output_due(self.fastest_ms?, self.handed_over, now, patient)
    }

    #[cfg(not(feature = "blood"))]
    fn interval(&self) -> Option<f64> {
        let fastest = self.fastest_ms?;
        let seen = self.display.interval().unwrap_or(fastest);
        Some(seen / (seen / fastest).round().max(1.))
    }
}

#[link(name = "CoreGraphics", kind = "framework")]
unsafe extern "C" {
    fn CGGetActiveDisplayList(room: u32, displays: *mut u32, count: *mut u32) -> i32;
    fn CGDisplayCopyDisplayMode(display: u32) -> *mut std::ffi::c_void;
    fn CGDisplayModeGetRefreshRate(mode: *mut std::ffi::c_void) -> f64;
    fn CGDisplayModeRelease(mode: *mut std::ffi::c_void);
}

/// Time between two refreshes of the fastest connected display. The first call
/// of a process can take tens of milliseconds, later ones well under one.
pub(super) fn fastest_display_ms() -> Option<f64> {
    let mut displays = [0u32; 16];
    let mut count = 0;
    // SAFETY: the list has the room it is announced with, and each copied mode
    // is released once.
    let rate = unsafe {
        if CGGetActiveDisplayList(displays.len() as u32, displays.as_mut_ptr(), &mut count) != 0 {
            return None;
        }
        displays[..displays.len().min(count as usize)]
            .iter()
            .filter_map(|&display| {
                let mode = CGDisplayCopyDisplayMode(display);
                (!mode.is_null()).then(|| {
                    let rate = CGDisplayModeGetRefreshRate(mode);
                    CGDisplayModeRelease(mode);
                    rate
                })
            })
            .fold(0., f64::max)
    };
    (rate >= 20.).then(|| 1000. / rate)
}

#[cfg(test)]
mod tests {
    use super::*;

    const HZ60: f64 = 1000. / 60.;
    const HZ120: f64 = 1000. / 120.;

    fn pace(fastest: f64, shown: impl IntoIterator<Item = f64>) -> OutputPace {
        let mut pace = OutputPace::default();
        pace.set_fastest_display(Some(fastest));
        shown.into_iter().for_each(|at| pace.shown(at));
        pace
    }

    fn close(due: Option<f64>, expected: f64) {
        let due = due.expect("the rhythm is known");
        assert!((due - expected).abs() < 0.01, "{due} instead of {expected}");
    }

    #[test]
    fn a_moved_picture_waits_for_its_scene_and_still_makes_the_refresh() {
        let pace = pace(HZ60, [1000.]);
        close(pace.due(1002., true), 1000. + HZ60 - PATIENT_MS);
        // Inside the last moments it goes at once, after them with the next refresh.
        close(pace.due(1012., true), 1012.);
        close(pace.due(1015., true), 1000. + 2. * HZ60 - PATIENT_MS);
        // A fresh scene never waits for the clock.
        close(pace.due(1002., false), 1002.);
        close(pace.due(1015., false), 1015.);
    }

    #[test]
    fn every_refresh_takes_one_picture() {
        let mut pace = pace(HZ60, [1000.]);
        pace.handed_over(1011.);
        // The next refresh opens when this one can no longer be made.
        close(pace.due(1012., false), 1000. + HZ60 - LATEST_MS);
        close(pace.due(1012., true), 1000. + 2. * HZ60 - PATIENT_MS);
        close(pace.due(1016., false), 1016.);
    }

    #[test]
    fn a_slow_stretch_is_not_taken_for_a_slow_display() {
        // Seen at half the rate, handed over for every refresh all the same.
        let half = pace(HZ120, (0..9).map(|i| 1000. + i as f64 * HZ60));
        close(
            half.due(1000. + 8. * HZ60 + 1., true),
            1000. + 8. * HZ60 + HZ120 * 0.4,
        );
        // The measured rate still corrects the nominal one.
        let measured = pace(HZ60, (0..9).map(|i| 1000. + i as f64 * 16.8));
        close(
            measured.due(1000. + 8. * 16.8, true),
            1000. + 9. * 16.8 - PATIENT_MS,
        );
    }

    #[test]
    fn an_unknown_rhythm_gives_no_time() {
        assert_eq!(OutputPace::default().due(1000., true), None);
        assert_eq!(pace(HZ60, []).due(1000., true), None);
        assert_eq!(pace(HZ60, [1000.]).due(1600., true), None, "asleep since");
    }

    #[test]
    fn only_a_display_that_is_always_late_gets_a_third_picture() {
        let mut pace = pace(HZ60, (0..9).map(|i| 1000. + i as f64 * HZ60));
        let mut depth_after = |way: f64| {
            pace.answered(2000. - way * HZ60, 2000.);
            pace.depth()
        };
        for _ in 1..SLOW_DISPLAY {
            assert_eq!(depth_after(2.3), 2);
        }
        assert_eq!(depth_after(2.3), 3);
        assert_eq!(depth_after(4.), 3);
        // One seen sooner proves that the display can do it.
        assert_eq!(depth_after(1.3), 2);
        assert_eq!(depth_after(2.3), 2);
    }

    #[test]
    fn a_connected_display_has_a_rate() {
        if let Some(interval) = fastest_display_ms() {
            assert!((1. ..=50.).contains(&interval), "{interval}");
        }
    }
}
