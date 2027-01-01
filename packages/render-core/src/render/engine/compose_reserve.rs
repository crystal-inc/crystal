//! The share of a frame's budget kept for compose and submit.
//!
//! `render(budget_ms)` promises a frame inside `budget_ms`, but tile paint used
//! to spend everything left of it, and compose (blit + chrome + flush/submit)
//! ran after the deadline: a 16 ms budget produced 17–21 ms frames, each
//! missing a 60 Hz refresh. Paint now stops early by what compose has recently
//! cost. The reserve follows the measured compose time, so it is free when
//! compose is cheap and never claims more than a quarter of the budget.

#[cfg(feature = "blood")]
unsafe extern "C" {
    fn crystal_tiles_compose_observe(estimate: &mut f64, measured: &mut bool, compose_ms: f64);
    fn crystal_tiles_paint_budget(estimate: f64, remaining_ms: f64, budget_ms: f64) -> f64;
}

/// Weight of the newest compose time in the running estimate.
#[cfg(not(feature = "blood"))]
const SMOOTHING: f64 = 0.25;

/// Largest share of the frame budget kept back from paint.
#[cfg(not(feature = "blood"))]
const MAX_SHARE: f64 = 0.25;

#[derive(Debug, Default, Clone, Copy)]
pub(crate) struct ComposeReserve {
    #[cfg(feature = "blood")]
    estimate_ms: f64,
    #[cfg(feature = "blood")]
    measured: bool,
    #[cfg(not(feature = "blood"))]
    estimate_ms: Option<f64>,
}

impl ComposeReserve {
    /// Fold in one frame's measured compose time.
    #[cfg(feature = "blood")]
    pub(crate) fn observe(&mut self, compose_ms: f64) {
        crate::blood::checked(|| unsafe {
            crystal_tiles_compose_observe(&mut self.estimate_ms, &mut self.measured, compose_ms)
        });
    }

    #[cfg(not(feature = "blood"))]
    pub(crate) fn observe(&mut self, compose_ms: f64) {
        if !compose_ms.is_finite() || compose_ms < 0.0 {
            return;
        }
        self.estimate_ms = Some(match self.estimate_ms {
            Some(previous) => previous + SMOOTHING * (compose_ms - previous),
            None => compose_ms,
        });
    }

    /// What tile paint may spend of `remaining_ms` in a frame of `budget_ms`.
    #[cfg(feature = "blood")]
    pub(crate) fn paint_budget_ms(&self, remaining_ms: f64, budget_ms: f64) -> f64 {
        crate::blood::checked(|| unsafe {
            crystal_tiles_paint_budget(self.estimate_ms, remaining_ms, budget_ms)
        })
    }

    #[cfg(not(feature = "blood"))]
    pub(crate) fn paint_budget_ms(&self, remaining_ms: f64, budget_ms: f64) -> f64 {
        let reserve = self
            .estimate_ms
            .unwrap_or(0.0)
            .min(budget_ms.max(0.0) * MAX_SHARE);
        (remaining_ms - reserve).max(0.0)
    }
}

#[cfg(test)]
mod tests {
    use super::ComposeReserve;

    #[test]
    fn nothing_is_reserved_before_a_compose_was_measured() {
        assert_eq!(ComposeReserve::default().paint_budget_ms(12.0, 16.0), 12.0);
    }

    #[test]
    fn paint_stops_early_by_the_measured_compose_cost() {
        let mut reserve = ComposeReserve::default();
        reserve.observe(3.0);
        assert_eq!(reserve.paint_budget_ms(12.0, 16.0), 9.0);
    }

    #[test]
    fn the_reserve_follows_recent_compose_times() {
        let mut reserve = ComposeReserve::default();
        reserve.observe(4.0);
        for _ in 0..40 {
            reserve.observe(1.0);
        }
        assert!((reserve.paint_budget_ms(10.0, 16.0) - 9.0).abs() < 1e-3);
    }

    #[test]
    fn the_reserve_never_takes_more_than_a_quarter_of_the_budget() {
        let mut reserve = ComposeReserve::default();
        reserve.observe(30.0);
        assert_eq!(reserve.paint_budget_ms(16.0, 16.0), 12.0);
        assert_eq!(reserve.paint_budget_ms(2.0, 16.0), 0.0);
    }

    #[test]
    fn a_non_finite_sample_is_ignored() {
        let mut reserve = ComposeReserve::default();
        reserve.observe(2.0);
        reserve.observe(f64::NAN);
        reserve.observe(-1.0);
        assert_eq!(reserve.paint_budget_ms(10.0, 16.0), 8.0);
    }
}
