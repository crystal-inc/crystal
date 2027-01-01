//! When a frame being started now will reach the screen.
//!
//! An animation pose is a function of time, and the time it should show is
//! the moment its pixels are on screen. Sampled when the frame starts
//! rendering instead, every frame's pose lands a different distance ahead of
//! the display (the start varies with message handling, other work and the
//! scheduler, the display does not) so motion advances unevenly even when no
//! frame is dropped.
//!
//! This learns the display's refresh grid from the `presentedTime` of shown
//! drawables and predicts, for a frame started now, the first refresh it can
//! still make and that no earlier frame already took. It answers `None` when
//! it cannot do so honestly (no display, too few or too irregular samples, a
//! display that has not shown anything for a while); the caller then samples
//! at render start as before.
//!
//! All times are milliseconds on one monotonic clock chosen by the owner.

#[cfg(feature = "blood")]
#[path = "present_clock_blood.rs"]
mod blood_clock;
#[cfg(feature = "blood")]
pub(crate) use blood_clock::ClockTime;
#[cfg(feature = "blood")]
pub(crate) use blood_clock::PresentClock;

#[cfg(not(feature = "blood"))]
use std::collections::VecDeque;

/// Shown frames remembered for the interval estimate.
#[cfg(not(feature = "blood"))]
const MAX_SAMPLES: usize = 9;
/// Gaps the interval is estimated from need at least this many.
#[cfg(not(feature = "blood"))]
const MIN_GAPS: usize = 3;
/// Two gaps are "the same interval" within this relative tolerance.
#[cfg(not(feature = "blood"))]
const SAME_INTERVAL: f64 = 0.12;
/// Shortest and longest refresh interval believed (480 Hz … 20 Hz). Longer
/// gaps are idle periods or missed refreshes, never a period.
#[cfg(not(feature = "blood"))]
const MIN_INTERVAL_MS: f64 = 2.;
#[cfg(not(feature = "blood"))]
const MAX_INTERVAL_MS: f64 = 50.;
/// Gaps longer than this are an idle period and say nothing about the rate.
#[cfg(not(feature = "blood"))]
const MAX_GAP_MS: f64 = 100.;
/// Without a shown frame for this long the grid's phase is not trusted.
#[cfg(not(feature = "blood"))]
const STALE_MS: f64 = 500.;
/// Share of recent gaps that must be a whole number of intervals.
#[cfg(not(feature = "blood"))]
const MIN_REGULAR_SHARE: f64 = 0.5;
/// Gaps up to this many intervals count as regular (missed refreshes).
#[cfg(not(feature = "blood"))]
const MAX_MULTIPLE: f64 = 6.;
/// Frames predicted but not shown yet that are remembered for feedback.
#[cfg(not(feature = "blood"))]
const MAX_PENDING: usize = 16;

#[cfg(not(feature = "blood"))]
#[derive(Debug, Default)]
pub(crate) struct PresentClock {
    /// Present times of recently shown frames, ascending.
    shown: VecDeque<f64>,
    /// Predicted present time per submitted frame awaiting its outcome.
    pending: VecDeque<(u64, f64)>,
    /// The present time the latest started frame was predicted for.
    last_target: Option<f64>,
    /// When the frame now rendering started, until it is submitted.
    started: Option<f64>,
    /// The prediction made for the frame now rendering, until it is submitted.
    rendering: Option<f64>,
    /// Typical start-to-submit time of a frame.
    render_ms: f64,
    /// Learned extra time between submission and the earliest refresh a frame
    /// makes (compositor deadline, drawable acquisition).
    margin_ms: f64,
}

#[cfg(not(feature = "blood"))]
impl PresentClock {
    /// The refresh interval, or `None` when the recent presents do not agree
    /// on one. Robust to missed refreshes (gaps of whole multiples), to a
    /// single early or late timestamp, and to a rate change: a new rate takes
    /// over once it is most of the recent gaps.
    pub(crate) fn interval(&self) -> Option<f64> {
        let gaps: Vec<f64> = self
            .shown
            .iter()
            .zip(self.shown.iter().skip(1))
            .map(|(a, b)| b - a)
            .filter(|gap| (MIN_INTERVAL_MS..=MAX_GAP_MS).contains(gap))
            .collect();
        if gaps.len() < MIN_GAPS {
            return None;
        }
        let mut sorted = gaps.clone();
        sorted.sort_by(f64::total_cmp);
        // The shortest interval at least two gaps agree on: one stray short
        // gap (a late timestamp followed by an on-time one) is not a rate.
        let interval = sorted.iter().find_map(|&candidate| {
            if candidate > MAX_INTERVAL_MS {
                return None;
            }
            let agree: Vec<f64> = sorted
                .iter()
                .copied()
                .filter(|gap| (gap - candidate).abs() <= candidate * SAME_INTERVAL)
                .collect();
            (agree.len() >= 2).then(|| agree.iter().sum::<f64>() / agree.len() as f64)
        })?;
        // A rate that dropped (120 → 60 Hz) leaves the old short gaps behind;
        // once the latest gaps are all longer, the cadence is theirs.
        let recent = &gaps[gaps.len().saturating_sub(MIN_GAPS + 1)..];
        let interval = if recent.len() > MIN_GAPS
            && recent
                .iter()
                .all(|gap| *gap > interval * (1. + SAME_INTERVAL) * 1.5)
        {
            let shortest = recent.iter().copied().fold(f64::INFINITY, f64::min);
            if shortest > MAX_INTERVAL_MS {
                return None;
            }
            let agree: Vec<f64> = recent
                .iter()
                .copied()
                .filter(|gap| (gap - shortest).abs() <= shortest * SAME_INTERVAL)
                .collect();
            if agree.len() < 2 {
                return None;
            }
            agree.iter().sum::<f64>() / agree.len() as f64
        } else {
            interval
        };
        let regular = gaps
            .iter()
            .filter(|gap| {
                let multiple = (*gap / interval).round();
                (1. ..=MAX_MULTIPLE).contains(&multiple)
                    && (*gap - multiple * interval).abs() <= interval * SAME_INTERVAL
            })
            .count();
        (regular as f64 >= gaps.len() as f64 * MIN_REGULAR_SHARE).then_some(interval)
    }

    /// The refresh a frame started at `now` will be shown on, or `None` when
    /// it cannot be predicted. Remembers the prediction for that frame.
    pub(crate) fn predict(&mut self, now: f64) -> Option<f64> {
        // A prediction whose frame was never submitted reserved nothing.
        if self.rendering.take().is_some() {
            self.last_target = self.pending.back().map(|(_, target)| *target);
        }
        self.started = Some(now);
        let last = *self.shown.back()?;
        if now - last > STALE_MS || now < last - MAX_GAP_MS {
            return None;
        }
        let interval = self.interval()?;
        let earliest = now + self.render_ms + self.margin_ms;
        let mut target = last + ((earliest - last) / interval).ceil().max(1.) * interval;
        // One frame per refresh: never the refresh an earlier frame took.
        if let Some(previous) = self.last_target {
            let after = previous + interval * 0.5;
            if target < after {
                target += ((after - target) / interval).ceil() * interval;
            }
        }
        // A prediction far ahead means the queue or the grid is not what it
        // seems; render-start sampling is the honest answer then.
        if target - now > interval * 6. {
            return None;
        }
        self.last_target = Some(target);
        self.rendering = Some(target);
        Some(target)
    }

    /// The frame predicted last was submitted as `ordinal` at `now`.
    pub(crate) fn submitted(&mut self, ordinal: u64, now: f64) {
        // Every frame teaches how long frames take, predicted or not, so a
        // slow spell that suspended prediction does not outlive itself.
        if let Some(started) = self.started.take() {
            let took = (now - started).max(0.);
            // Quicker to grow than to shrink: slow frames come in runs.
            self.render_ms = if took > self.render_ms {
                self.render_ms + (took - self.render_ms) * 0.5
            } else {
                self.render_ms * 0.85 + took * 0.15
            };
        }
        let Some(target) = self.rendering.take() else {
            return;
        };
        self.pending.push_back((ordinal, target));
        while self.pending.len() > MAX_PENDING {
            self.pending.pop_front();
        }
    }

    /// Frame `ordinal` was shown at `presented`.
    pub(crate) fn shown(&mut self, ordinal: u64, presented: f64) {
        if !presented.is_finite() {
            return;
        }
        if !self.observe_display(presented) {
            self.forget(ordinal);
            return;
        }
        if let Some(target) = self.forget(ordinal) {
            if let Some(interval) = self.interval() {
                let late = presented - target;
                if late.abs() > interval * 0.5 {
                    // The frames queued behind it, and the refresh the next
                    // frame must follow, moved with it.
                    let shift = (late / interval).round() * interval;
                    for (_, queued) in &mut self.pending {
                        *queued += shift;
                    }
                    if let Some(previous) = &mut self.last_target {
                        *previous += shift;
                    }
                }
                if late > interval * 0.5 {
                    // Shown a refresh later than planned: plan further ahead.
                    self.margin_ms = (self.margin_ms + late.min(interval) * 0.5).min(interval * 2.);
                } else if late < -interval * 0.5 {
                    self.margin_ms = (self.margin_ms - interval * 0.5).max(0.);
                } else {
                    self.margin_ms *= 0.98;
                }
            }
        }
    }

    /// The first refresh at or after `at` when refreshes are `interval` apart,
    /// or `None` when nothing was shown for so long that the phase is lost.
    #[cfg(any(test, all(feature = "metal", target_os = "macos")))]
    pub(crate) fn refresh_from(&self, at: f64, interval: f64) -> Option<f64> {
        let last = *self.shown.back()?;
        (-MAX_GAP_MS..=STALE_MS)
            .contains(&(at - last))
            .then(|| last + ((at - last) / interval).ceil() * interval)
    }

    /// Camera projections share this display, but own no scene prediction.
    pub(crate) fn observe_display(&mut self, presented: f64) -> bool {
        if !presented.is_finite()
            || self
                .shown
                .back()
                .is_some_and(|last| presented <= *last + 0.5)
        {
            return false;
        }
        self.shown.push_back(presented);
        while self.shown.len() > MAX_SAMPLES {
            self.shown.pop_front();
        }
        true
    }

    /// Frame `ordinal` was never shown (a discarded drawable).
    pub(crate) fn dropped(&mut self, ordinal: u64) {
        let target = self.forget(ordinal);
        // The refresh it reserved is free again for the next frame.
        if target.is_some() && target == self.last_target {
            self.last_target = self.pending.back().map(|(_, target)| *target);
        }
    }

    fn forget(&mut self, ordinal: u64) -> Option<f64> {
        let mut target = None;
        self.pending.retain(|(pending, predicted)| {
            if *pending == ordinal {
                target = Some(*predicted);
            }
            // Presents are ordered: an older frame's outcome is past.
            *pending > ordinal
        });
        target
    }
}

#[cfg(all(test, not(feature = "blood")))]
mod tests {
    use super::*;

    #[cfg(not(feature = "blood"))]
    const HZ60: f64 = 1000. / 60.;
    const HZ120: f64 = 1000. / 120.;

    /// Show `count` frames every `interval` from `start`, as `PresentClock`
    /// learns them (prediction, submission, present).
    fn show(
        clock: &mut PresentClock,
        start: f64,
        interval: f64,
        count: u64,
        ordinal: &mut u64,
    ) -> f64 {
        let mut at = start;
        for _ in 0..count {
            *ordinal += 1;
            clock.shown(*ordinal, at);
            at += interval;
        }
        at - interval
    }

    #[test]
    fn learns_60_and_120_hz() {
        for interval in [HZ60, HZ120] {
            let mut clock = PresentClock::default();
            let mut n = 0;
            show(&mut clock, 1000., interval, 6, &mut n);
            assert!((clock.interval().unwrap() - interval).abs() < 0.01);
        }
    }

    #[test]
    fn needs_a_few_presents_before_it_trusts_a_rate() {
        let mut clock = PresentClock::default();
        let mut n = 0;
        show(&mut clock, 1000., HZ60, 3, &mut n);
        assert_eq!(clock.interval(), None);
        assert_eq!(clock.predict(1040.), None);
    }

    #[test]
    fn missed_refreshes_and_a_stray_timestamp_do_not_change_the_rate() {
        let mut clock = PresentClock::default();
        for (n, at) in [0., 16.7, 50., 66.7, 83.3, 90.0, 116.7, 133.3]
            .iter()
            .enumerate()
        {
            clock.shown(n as u64 + 1, 1000. + at);
        }
        assert!((clock.interval().unwrap() - HZ60).abs() < 0.2);
    }

    #[test]
    fn follows_a_promotion_rate_change_both_ways() {
        let mut clock = PresentClock::default();
        let mut n = 0;
        let end = show(&mut clock, 1000., HZ120, 8, &mut n);
        assert!((clock.interval().unwrap() - HZ120).abs() < 0.01);
        let end = show(&mut clock, end + HZ60, HZ60, 5, &mut n);
        assert!(
            (clock.interval().unwrap() - HZ60).abs() < 0.01,
            "{:?}",
            clock.interval()
        );
        show(&mut clock, end + HZ120, HZ120, 3, &mut n);
        assert!((clock.interval().unwrap() - HZ120).abs() < 0.01);
    }

    #[test]
    fn irregular_presents_are_not_a_rate() {
        let mut clock = PresentClock::default();
        for (n, at) in [0., 7., 21., 26., 44., 47., 70.].iter().enumerate() {
            clock.shown(n as u64 + 1, 1000. + at);
        }
        assert_eq!(clock.interval(), None);
    }

    #[test]
    fn predicts_the_next_free_refresh_after_the_frame_can_be_done() {
        let mut clock = PresentClock::default();
        let mut n = 0;
        let last = show(&mut clock, 1000., HZ60, 6, &mut n);
        // Started 2 ms after a refresh: the next one is in reach.
        let target = clock.predict(last + 2.).unwrap();
        assert!((target - (last + HZ60)).abs() < 0.01);
        clock.submitted(n + 1, last + 3.);
        // A second frame started before that refresh takes the one after.
        let next = clock.predict(last + 4.).unwrap();
        assert!((next - (last + 2. * HZ60)).abs() < 0.01);
    }

    #[test]
    fn a_preview_display_updates_cadence_without_retiring_scene_predictions() {
        let mut clock = PresentClock::default();
        let mut ordinal = 0;
        let last = show(&mut clock, 1000., HZ60, 6, &mut ordinal);
        let target = clock.predict(last + 1.).unwrap();
        clock.submitted(ordinal + 1, last + 2.);
        assert!(clock.observe_display(target));
        assert_eq!(clock.pending.front(), Some(&(ordinal + 1, target)));
        clock.shown(ordinal + 1, target + HZ60);
        assert!(clock.margin_ms > 0.);
    }

    #[test]
    fn a_slow_frame_widens_the_plan_and_fast_ones_narrow_it_again() {
        let mut clock = PresentClock::default();
        let mut n = 0;
        let mut last = show(&mut clock, 1000., HZ60, 6, &mut n);
        n += 1;
        clock.predict(last + 1.);
        clock.submitted(n, last + 21.); // took 20 ms
        clock.dropped(n);
        let target = clock.predict(last + HZ60 + 1.).unwrap();
        assert!(target >= last + 2. * HZ60 - 0.01, "{target}");
        // Even with predictions suspended, quick frames bring it back.
        for _ in 0..20 {
            n += 1;
            let target = clock.predict(last + 1.);
            clock.submitted(n, last + 1.5);
            last = target.unwrap_or(last + HZ60);
            clock.shown(n, last);
        }
        let target = clock.predict(last + 1.).unwrap();
        assert!((target - (last + HZ60)).abs() < 0.01, "{target} {last}");
    }

    #[test]
    fn a_frame_shown_earlier_than_predicted_moves_the_queue_back() {
        let mut clock = PresentClock::default();
        let mut n = 0;
        let last = show(&mut clock, 1000., HZ60, 6, &mut n);
        clock.margin_ms = 20.;
        n += 1;
        let target = clock.predict(last + 2.).unwrap();
        assert!((target - (last + 2. * HZ60)).abs() < 0.01);
        clock.submitted(n, last + 3.);
        clock.shown(n, last + HZ60);
        // Not one refresh behind for good: the next frame takes the next one.
        let next = clock.predict(last + HZ60 + 2.).unwrap();
        assert!((next - (last + 2. * HZ60)).abs() < 0.01, "{next}");
    }

    #[test]
    fn frames_shown_later_than_predicted_widen_the_margin() {
        let mut clock = PresentClock::default();
        let mut n = 0;
        let origin = 1000.;
        let mut last = show(&mut clock, origin, HZ60, 6, &mut n);
        // The compositor shows a frame on the first refresh 8 ms after it
        // was submitted, which the frame's own time does not account for.
        let compositor = |submitted: f64| origin + ((submitted + 8. - origin) / HZ60).ceil() * HZ60;
        let mut late = 0;
        for _ in 0..4 {
            n += 1;
            let target = clock.predict(last + 10.).unwrap();
            clock.submitted(n, last + 11.);
            let shown = compositor(last + 11.);
            late += usize::from(shown > target + 1.);
            clock.shown(n, shown);
            last = shown;
        }
        assert_eq!(late, 1, "only the first frame is mispredicted");
        let target = clock.predict(last + 10.).unwrap();
        assert!(
            (target - compositor(last + 11.)).abs() < 0.01,
            "{target} {last}"
        );
    }

    #[test]
    fn an_idle_display_is_not_trusted() {
        let mut clock = PresentClock::default();
        let mut n = 0;
        let last = show(&mut clock, 1000., HZ60, 6, &mut n);
        assert_eq!(clock.predict(last + STALE_MS + 1.), None);
        // After the idle gap one present restores the phase; the rate stands.
        n += 1;
        let resumed = last + 2000.;
        clock.shown(n, resumed);
        let target = clock.predict(resumed + 2.).unwrap();
        assert!((target - (resumed + HZ60)).abs() < 0.01);
    }

    #[test]
    fn late_duplicate_or_missing_timestamps_are_ignored() {
        let mut clock = PresentClock::default();
        let mut n = 0;
        let last = show(&mut clock, 1000., HZ60, 6, &mut n);
        clock.shown(n + 1, last); // duplicate
        clock.shown(n + 2, last - 5.); // out of order
        clock.shown(n + 3, f64::NAN);
        assert!((clock.interval().unwrap() - HZ60).abs() < 0.01);
        assert_eq!(clock.shown.len(), 6);
    }

    #[test]
    fn a_dropped_frame_frees_its_refresh() {
        let mut clock = PresentClock::default();
        let mut n = 0;
        let last = show(&mut clock, 1000., HZ60, 6, &mut n);
        let first = clock.predict(last + 2.).unwrap();
        clock.submitted(n + 1, last + 3.);
        clock.dropped(n + 1);
        let again = clock.predict(last + 4.).unwrap();
        assert_eq!(first, again);
    }
}
