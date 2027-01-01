//! Which work a frame starts, given what that work has recently cost.
//!
//! A frame runs several resumable passes against one deadline: resource
//! discovery and image uploads, text layout, then tile paint, then compose.
//! Each pass checked the clock only AFTER an item, and tile paint always
//! painted one item even when the passes before it had already spent the
//! budget. On an image-heavy page that is every frame of a zoom, pan or
//! reveal: the upload pass (~6–8 ms) plus one tile (8–20 ms) plus compose made
//! 20–35 ms frames.
//!
//! Admission predicts an item from what work of its kind recently cost and
//! does not start one that would end past the deadline. Progress is still
//! guaranteed, but by the frame rather than by every pass: the first tile is
//! forced unless other resumable work already took a quarter of the frame, and
//! always when visible tiles are blank or the previous frame painted none of
//! the tiles it owed. A
//! frame that owes tiles sets the owed tile's predicted cost aside before
//! discovery and uploads take their slice, so an unaffordable tile and the
//! uploads alternate instead of overrunning together, while cheap tiles leave
//! uploads their time.

#[cfg(feature = "blood")]
unsafe extern "C" {
    fn crystal_tiles_observe_cost(cost: &mut WorkCost, ms: f64, units: f64);
    #[cfg(test)]
    fn crystal_tiles_predict_cost(cost: &WorkCost, units: f64) -> f64;
    #[cfg(test)]
    fn crystal_tiles_cost_fits(
        cost: &WorkCost,
        elapsed_ms: f64,
        budget_ms: f64,
        units: f64,
    ) -> bool;
    fn crystal_tiles_upload_slice(
        cost: &WorkCost,
        owed: bool,
        slice_ms: f64,
        snapshot: bool,
    ) -> f64;
    fn crystal_tiles_admit_upload(
        cost: &WorkCost,
        started: u32,
        elapsed_ms: f64,
        slice_ms: f64,
        bytes: f64,
    ) -> bool;
    fn crystal_tiles_force_first(
        owed: bool,
        blank_visible: bool,
        prior_ms: f64,
        budget_ms: f64,
    ) -> bool;
    #[cfg(test)]
    fn crystal_tiles_admit_paint(
        cost: &WorkCost,
        painted: u64,
        elapsed_ms: f64,
        budget_ms: f64,
        first_forced: bool,
    ) -> bool;
}

/// Weight of a newest sample cheaper than the estimate.
#[cfg(not(feature = "blood"))]
const SMOOTHING_DOWN: f64 = 0.25;
/// Weight of a rise, toward the cheaper of the two newest samples: one dear outlier is not believed.
#[cfg(not(feature = "blood"))]
const SMOOTHING_UP: f64 = 0.5;

/// Share of the frame budget other work may take before the first tile is no
/// longer forced on top of it.
#[cfg(not(feature = "blood"))]
const PRIOR_WORK_SHARE: f64 = 0.25;

/// A running estimate of what work of some kind costs per unit (ms): per item
/// for tiles, per byte for uploads, whose cost follows their size.
#[derive(Debug, Default, Clone, Copy)]
#[cfg_attr(feature = "blood", repr(C))]
pub(crate) struct WorkCost {
    #[cfg(feature = "blood")]
    estimate: f64,
    #[cfg(feature = "blood")]
    last: f64,
    #[cfg(feature = "blood")]
    measured: bool,
    #[cfg(not(feature = "blood"))]
    ms_per_unit: Option<f64>,
    #[cfg(not(feature = "blood"))]
    last_sample: Option<f64>,
}

impl WorkCost {
    #[cfg(feature = "blood")]
    pub(crate) fn observe(&mut self, ms: f64, units: f64) {
        crate::blood::checked(|| unsafe { crystal_tiles_observe_cost(self, ms, units) });
    }

    #[cfg(not(feature = "blood"))]
    pub(crate) fn observe(&mut self, ms: f64, units: f64) {
        if !ms.is_finite() || ms < 0.0 || !units.is_finite() || units <= 0.0 {
            return;
        }
        let sample = ms / units;
        let confirmed = self.last_sample.map_or(sample, |last| sample.min(last));
        self.last_sample = Some(sample);
        self.ms_per_unit = Some(match self.ms_per_unit {
            Some(previous) if sample > previous => {
                previous + SMOOTHING_UP * (confirmed.max(previous) - previous)
            }
            Some(previous) => previous + SMOOTHING_DOWN * (sample - previous),
            None => sample,
        });
    }

    /// The expected cost of `units`; `0` before anything was measured, so a
    /// first item is never refused on a guess.
    #[cfg(all(feature = "blood", test))]
    pub(crate) fn predict(&self, units: f64) -> f64 {
        crate::blood::checked(|| unsafe { crystal_tiles_predict_cost(self, units) })
    }

    #[cfg(not(feature = "blood"))]
    pub(crate) fn predict(&self, units: f64) -> f64 {
        self.ms_per_unit.unwrap_or(0.0) * units.max(0.0)
    }

    /// Whether `units` of work still end inside `budget_ms` when started
    /// `elapsed_ms` into it.
    #[cfg(all(feature = "blood", test))]
    pub(crate) fn fits(&self, elapsed_ms: f64, budget_ms: f64, units: f64) -> bool {
        crate::blood::checked(|| unsafe {
            crystal_tiles_cost_fits(self, elapsed_ms, budget_ms, units)
        })
    }

    #[cfg(not(feature = "blood"))]
    pub(crate) fn fits(&self, elapsed_ms: f64, budget_ms: f64, units: f64) -> bool {
        elapsed_ms + self.predict(units) <= budget_ms
    }
}

/// Per-frame admission state kept across frames.
#[derive(Debug, Default, Clone, Copy)]
pub(crate) struct FrameAdmission {
    /// Per tile-paint work item (a tile or a 2×2 batch, flush included).
    pub(crate) tile: WorkCost,
    /// Per byte of image texture uploaded (mip chain included).
    pub(crate) upload: WorkCost,
    /// The previous frame had tile work scheduled and painted none of it.
    pub(crate) tiles_owed: bool,
}

impl FrameAdmission {
    /// Optional component copies share the allowance for work before the
    /// first tile. Discovery and text have already used part of it.
    #[cfg(feature = "blood")]
    pub(crate) fn snapshot_slice_ms(&self, budget_ms: f64) -> f64 {
        crate::blood::checked(|| unsafe {
            crystal_tiles_upload_slice(&self.tile, self.tiles_owed, budget_ms, true)
        })
    }

    #[cfg(not(feature = "blood"))]
    pub(crate) fn snapshot_slice_ms(&self, budget_ms: f64) -> f64 {
        self.upload_slice_ms(budget_ms.max(0.) * PRIOR_WORK_SHARE)
    }

    /// How much of its `slice_ms` the discovery and upload pass may use. While
    /// tiles are owed the frame belongs to them: the pass keeps only what is
    /// left of its slice once the owed tile's predicted cost is set aside.
    #[cfg(feature = "blood")]
    pub(crate) fn upload_slice_ms(&self, slice_ms: f64) -> f64 {
        crate::blood::checked(|| unsafe {
            crystal_tiles_upload_slice(&self.tile, self.tiles_owed, slice_ms, false)
        })
    }

    #[cfg(not(feature = "blood"))]
    pub(crate) fn upload_slice_ms(&self, slice_ms: f64) -> f64 {
        if self.tiles_owed {
            (slice_ms - self.tile.predict(1.0)).max(0.0)
        } else {
            slice_ms
        }
    }

    /// Whether the upload pass starts an upload of `bytes` `elapsed_ms` into
    /// its slice of `slice_ms`, `started` uploads into this frame. The first
    /// one starts while the slice lasts, whatever it is predicted to cost, so
    /// an upload dearer than the slice still lands.
    #[cfg(feature = "blood")]
    pub(crate) fn admit_upload(
        &self,
        started: u32,
        elapsed_ms: f64,
        slice_ms: f64,
        bytes: f64,
    ) -> bool {
        crate::blood::checked(|| unsafe {
            crystal_tiles_admit_upload(&self.upload, started, elapsed_ms, slice_ms, bytes)
        })
    }

    #[cfg(not(feature = "blood"))]
    pub(crate) fn admit_upload(
        &self,
        started: u32,
        elapsed_ms: f64,
        slice_ms: f64,
        bytes: f64,
    ) -> bool {
        elapsed_ms < slice_ms && (started == 0 || self.upload.fits(elapsed_ms, slice_ms, bytes))
    }

    /// Whether the first tile of this frame is painted whatever it costs, given
    /// `prior_ms` the frame already spent before tile paint in a budget of
    /// `budget_ms`. Withheld only when other resumable work already took a real
    /// share of the frame: then it would stack on top of that work.
    #[cfg(feature = "blood")]
    pub(crate) fn first_tile_forced(
        &self,
        blank_visible: bool,
        prior_ms: f64,
        budget_ms: f64,
    ) -> bool {
        crate::blood::checked(|| unsafe {
            crystal_tiles_force_first(self.tiles_owed, blank_visible, prior_ms, budget_ms)
        })
    }

    #[cfg(not(feature = "blood"))]
    pub(crate) fn first_tile_forced(
        &self,
        blank_visible: bool,
        prior_ms: f64,
        budget_ms: f64,
    ) -> bool {
        self.tiles_owed || blank_visible || prior_ms <= budget_ms.max(0.0) * PRIOR_WORK_SHARE
    }

    /// Whether tile paint starts its next item, `painted` items and
    /// `elapsed_ms` into a paint budget of `budget_ms`.
    #[cfg(all(feature = "blood", test))]
    pub(crate) fn admit_tile(
        &self,
        painted: usize,
        elapsed_ms: f64,
        budget_ms: f64,
        first_forced: bool,
    ) -> bool {
        crate::blood::checked(|| unsafe {
            crystal_tiles_admit_paint(
                &self.tile,
                painted as u64,
                elapsed_ms,
                budget_ms,
                first_forced,
            )
        })
    }

    #[cfg(not(feature = "blood"))]
    pub(crate) fn admit_tile(
        &self,
        painted: usize,
        elapsed_ms: f64,
        budget_ms: f64,
        first_forced: bool,
    ) -> bool {
        (painted == 0 && first_forced) || self.tile.fits(elapsed_ms, budget_ms, 1.0)
    }

    /// Record how the frame's tile work ended.
    pub(crate) fn finish_frame(&mut self, had_tile_work: bool, painted_items: usize) {
        self.tiles_owed = had_tile_work && painted_items == 0;
    }
}

#[cfg(test)]
mod tests {
    use super::{FrameAdmission, WorkCost};

    #[test]
    fn an_unmeasured_kind_is_never_refused() {
        let cost = WorkCost::default();
        assert!(cost.fits(15.9, 16.0, 1.0));
    }

    #[test]
    fn an_item_that_would_end_past_the_deadline_is_not_started() {
        let mut cost = WorkCost::default();
        cost.observe(6.0, 1.0);
        assert!(cost.fits(10.0, 16.0, 1.0));
        assert!(!cost.fits(10.5, 16.0, 1.0));
    }

    #[test]
    fn cost_scales_with_the_units_of_work() {
        // A 4 MB upload measured at 2 ms predicts 8 ms for 16 MB.
        let mut cost = WorkCost::default();
        cost.observe(2.0, 4.0e6);
        assert!((cost.predict(16.0e6) - 8.0).abs() < 1e-9);
        assert!(cost.fits(0.0, 8.0, 16.0e6));
        assert!(!cost.fits(0.5, 8.0, 16.0e6));
    }

    #[test]
    fn one_dear_sample_after_a_cheap_streak_does_not_lift_the_estimate() {
        // A first-use pipeline compile makes one tile dear; the next ones are cheap again.
        let mut cost = WorkCost::default();
        for _ in 0..4 {
            cost.observe(2.0, 1.0);
        }
        cost.observe(200.0, 1.0);
        assert!((cost.predict(1.0) - 2.0).abs() < 1e-9);
        cost.observe(2.0, 1.0);
        assert!((cost.predict(1.0) - 2.0).abs() < 1e-9);
    }

    #[test]
    fn the_estimate_rises_fast_and_falls_slowly() {
        let mut cost = WorkCost::default();
        cost.observe(2.0, 1.0);
        cost.observe(10.0, 1.0);
        cost.observe(10.0, 1.0);
        assert!((cost.predict(1.0) - 6.0).abs() < 1e-9);
        for _ in 0..60 {
            cost.observe(2.0, 1.0);
        }
        assert!((cost.predict(1.0) - 2.0).abs() < 1e-3);
        cost.observe(f64::NAN, 1.0);
        cost.observe(-1.0, 1.0);
        cost.observe(1.0, 0.0);
        assert!((cost.predict(1.0) - 2.0).abs() < 1e-3);
    }

    #[test]
    fn the_first_tile_waits_only_behind_other_work() {
        let mut admission = FrameAdmission::default();
        admission.tile.observe(12.0, 1.0);
        // Uploads spent 8 of 16 ms: the first tile is not forced, and does not fit.
        assert!(!admission.first_tile_forced(false, 8.0, 16.0));
        assert!(!admission.admit_tile(0, 0.0, 6.0, false));
        // Little else ran: a tile costlier than the budget still paints.
        assert!(admission.first_tile_forced(false, 4.0, 16.0));
        assert!(admission.first_tile_forced(false, 0.0, 0.0));
        // Blank visible tiles are always painted.
        assert!(admission.first_tile_forced(true, 8.0, 16.0));
        // A second item is admitted only when it fits.
        assert!(!admission.admit_tile(1, 0.5, 12.0, true));
    }

    #[test]
    fn an_owed_cheap_tile_leaves_uploads_the_rest_of_their_slice() {
        let mut admission = FrameAdmission::default();
        admission.tile.observe(3.0, 1.0);
        admission.finish_frame(true, 0);
        assert_eq!(admission.upload_slice_ms(8.0), 5.0);
    }

    #[test]
    fn component_copies_share_the_first_tiles_allowance() {
        let mut admission = FrameAdmission::default();
        assert_eq!(admission.snapshot_slice_ms(8.), 2.);
        admission.tile.observe(1.5, 1.);
        admission.finish_frame(true, 0);
        assert_eq!(admission.snapshot_slice_ms(8.), 0.5);
        assert_eq!(admission.snapshot_slice_ms(4.), 0.);
    }

    #[test]
    fn a_frame_that_owed_tiles_is_theirs() {
        let mut admission = FrameAdmission::default();
        admission.tile.observe(12.0, 1.0);
        admission.finish_frame(true, 0);
        assert!(admission.tiles_owed);
        assert_eq!(admission.upload_slice_ms(8.0), 0.0);
        assert!(!admission.admit_upload(0, 0.0, admission.upload_slice_ms(8.0), 1.0));
        assert!(admission.first_tile_forced(false, 16.0, 16.0));
        admission.finish_frame(true, 1);
        assert!(!admission.tiles_owed);
        assert_eq!(admission.upload_slice_ms(8.0), 8.0);
        // The first upload of a frame lands whatever it costs.
        admission.upload.observe(3.0, 1.0e6);
        assert!(admission.admit_upload(0, 0.0, 8.0, 1.0e9));
        assert!(admission.admit_upload(1, 5.0, 8.0, 1.0e6));
        assert!(!admission.admit_upload(1, 5.5, 8.0, 1.0e6));
        admission.finish_frame(false, 0);
        assert!(!admission.tiles_owed);
    }
}
