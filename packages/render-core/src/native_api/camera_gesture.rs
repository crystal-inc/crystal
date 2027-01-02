//! Reconcile the visual camera with ordered editor updates. Only gestures
//! already admitted by the native UI reach this state. These motions never
//! modify the document or the editor's viewport.
use std::collections::VecDeque;

use super::camera_presentation::CameraPose;
#[cfg(feature = "blood")]
use super::present_clock::ClockTime;

// Unacknowledged motions replay exactly onto each editor receipt. A trackpad
// sends about 120 per second, so this keeps a pan continuous through ~30 s of
// a blocked editor (24 B each). Past it the projection holds until a receipt.
#[cfg(any(test, not(feature = "blood")))]
const MAX_PENDING_MOTIONS: usize = 4096;

/// WebKit editor events round to whole milliseconds. Use this uncertainty to
/// match samples or compare clocks, never to consume more native motions.
pub const CAMERA_EVENT_CLOCK_MARGIN_MS: f64 = 2.;

#[derive(Clone, Copy, Debug)]
#[repr(C)]
pub struct CameraMotion {
    pub delta: [f32; 2],
}

// Retain the original input so a zoom clamped at the current scale can still
// take effect when replayed over a corrected editor receipt.
#[repr(C)]
struct MotionSample {
    at: f64,
    delta_or_anchor: [f32; 2],
    factor: f32,
    zoom: bool,
}

#[cfg(not(feature = "blood"))]
impl MotionSample {
    fn project(&self, pose: CameraPose) -> Option<CameraPose> {
        let [tx, ty, scale, width, height, dpr] = pose.values();
        let [x, y] = self.delta_or_anchor;
        if !self.zoom {
            return CameraPose::new([tx + x / scale, ty + y / scale, scale, width, height, dpr]);
        }
        // engine/geometry/zoom.ts anchors screen pixels. CameraPose stores
        // translation in world units, so preserve anchor / scale - translation.
        let next = (scale as f64 * self.factor as f64).clamp(0.0149, 256.) as f32;
        let shift = 1. / next as f64 - 1. / scale as f64;
        CameraPose::new([
            (tx as f64 + x as f64 * shift) as f32,
            (ty as f64 + y as f64 * shift) as f32,
            next,
            width,
            height,
            dpr,
        ])
    }
}

#[derive(Clone, Copy)]
#[repr(C)]
struct CameraAnchor {
    acknowledged_through: f64,
    exact: CameraPose,
    projected: CameraPose,
}

#[cfg(feature = "blood")]
#[repr(C)]
struct CameraReceipt {
    anchor: CameraAnchor,
    discarded: ClockTime,
    consumed: usize,
}

#[cfg(feature = "blood")]
unsafe extern "C" {
    fn crystal_metal_camera_acknowledge(
        initialized: bool,
        through: f64,
        exact: *const CameraPose,
        first: *const MotionSample,
        first_len: usize,
        second: *const MotionSample,
        second_len: usize,
        receipt: *mut CameraReceipt,
    ) -> bool;
    fn crystal_metal_camera_push(
        anchor: *mut CameraAnchor,
        motion: *const MotionSample,
        last: *const ClockTime,
        pending_count: usize,
        discarded: *mut ClockTime,
    ) -> u8;
}

/// A receipt establishes the exact editor camera through its reconciled event
/// time, including any WebKit coalescing.
#[derive(Default)]
pub(super) struct CameraGesture {
    anchor: Option<CameraAnchor>,
    pending: VecDeque<MotionSample>,
    discarded_through: Option<f64>,
}

impl CameraGesture {
    #[cfg(not(feature = "blood"))]
    pub(super) fn acknowledge(&mut self, through: f64, exact: CameraPose) -> Option<CameraPose> {
        if !through.is_finite()
            || self
                .anchor
                .as_ref()
                .is_some_and(|anchor| through < anchor.acknowledged_through)
        {
            return None;
        }
        let resized = self
            .anchor
            .as_ref()
            .is_some_and(|anchor| !anchor.exact.same_surface(exact));
        if resized {
            self.pending.clear();
            self.discarded_through = None;
        } else {
            while self
                .pending
                .front()
                .is_some_and(|sample| sample.at <= through)
            {
                self.pending.pop_front();
            }
            if self
                .discarded_through
                .is_some_and(|discarded| through >= discarded)
            {
                self.discarded_through = None;
            }
        }

        let projected = if self.discarded_through.is_some() {
            // Until the editor covers the discarded interval, neither its
            // older pose nor a partial replay can replace the last projection.
            self.anchor.as_ref()?.projected
        } else {
            self.pending.iter().fold(exact, |current, sample| {
                sample.project(current).unwrap_or(current)
            })
        };
        self.anchor = Some(CameraAnchor {
            acknowledged_through: through,
            exact,
            projected,
        });
        Some(projected)
    }

    #[cfg(feature = "blood")]
    pub(super) fn acknowledge(&mut self, through: f64, exact: CameraPose) -> Option<CameraPose> {
        let mut receipt = CameraReceipt {
            anchor: self.anchor.unwrap_or(CameraAnchor {
                acknowledged_through: 0.,
                exact,
                projected: exact,
            }),
            discarded: self.discarded_through.into(),
            consumed: 0,
        };
        let (first, second) = self.pending.as_slices();
        let accepted = crate::blood::checked(|| unsafe {
            crystal_metal_camera_acknowledge(
                self.anchor.is_some(),
                through,
                &exact,
                first.as_ptr(),
                first.len(),
                second.as_ptr(),
                second.len(),
                &mut receipt,
            )
        });
        if !accepted {
            return None;
        }
        self.pending.drain(..receipt.consumed);
        self.anchor = Some(receipt.anchor);
        self.discarded_through = receipt.discarded.option();
        Some(receipt.anchor.projected)
    }

    pub(super) fn push(&mut self, at: f64, motion: CameraMotion) -> Option<CameraPose> {
        self.push_sample(MotionSample {
            at,
            delta_or_anchor: motion.delta,
            factor: 1.,
            zoom: false,
        })
    }

    pub(super) fn push_zoom(
        &mut self,
        at: f64,
        anchor: [f32; 2],
        factor: f32,
    ) -> Option<CameraPose> {
        if !factor.is_finite() || factor <= 0. || !anchor.iter().all(|v| v.is_finite()) {
            return None;
        }
        self.push_sample(MotionSample {
            at,
            delta_or_anchor: anchor,
            factor,
            zoom: true,
        })
    }

    #[cfg(not(feature = "blood"))]
    fn push_sample(&mut self, sample: MotionSample) -> Option<CameraPose> {
        let at = sample.at;
        let anchor = self.anchor.as_mut()?;
        if !at.is_finite()
            || at <= anchor.acknowledged_through
            || self.pending.back().is_some_and(|last| at < last.at)
        {
            return None;
        }
        if let Some(discarded) = &mut self.discarded_through {
            *discarded = at.max(*discarded);
            return None;
        }
        if self.pending.len() == MAX_PENDING_MOTIONS {
            // Hold the last published projection until an editor receipt
            // covers the discarded interval. The older anchor can rewind it.
            self.pending.clear();
            self.discarded_through = Some(at);
            return None;
        }
        let projected = sample.project(anchor.projected)?;
        self.pending.push_back(sample);
        if projected == anchor.projected {
            return None;
        }
        anchor.projected = projected;
        Some(projected)
    }

    #[cfg(feature = "blood")]
    fn push_sample(&mut self, sample: MotionSample) -> Option<CameraPose> {
        let anchor = self.anchor.as_mut()?;
        let last = self.pending.back().map(|sample| sample.at).into();
        let mut discarded = self.discarded_through.into();
        let action = crate::blood::checked(|| unsafe {
            crystal_metal_camera_push(anchor, &sample, &last, self.pending.len(), &mut discarded)
        });
        self.discarded_through = discarded.option();
        match action {
            0 => None,
            1 => {
                self.pending.clear();
                None
            }
            2 | 3 => {
                self.pending.push_back(sample);
                (action == 3).then_some(anchor.projected)
            }
            _ => unreachable!("invalid camera motion action {action}"),
        }
    }

    pub(super) fn is_projecting(&self) -> bool {
        self.discarded_through.is_some()
            || self
                .anchor
                .as_ref()
                .is_some_and(|anchor| anchor.projected != anchor.exact)
    }

    #[cfg(any(test, feature = "metal"))]
    pub(super) fn projection_frontier_ms(&self) -> Option<f64> {
        if !self.is_projecting() {
            return None;
        }
        self.discarded_through
            .or_else(|| self.pending.back().map(|sample| sample.at))
    }

    pub(super) fn exact_anchor_for(&self, published: CameraPose) -> Option<CameraPose> {
        self.anchor
            .as_ref()
            .filter(|anchor| anchor.projected == published)
            .map(|anchor| anchor.exact)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pose(x: f32, scale: f32, width: f32) -> CameraPose {
        CameraPose::new([x / scale, 0., scale, width, 800., 2.]).unwrap()
    }

    fn pan(x: f32) -> CameraMotion {
        CameraMotion { delta: [x, 0.] }
    }

    #[test]
    fn editor_receipt_replaces_the_acknowledged_prefix_without_rewinding_or_doubling_it() {
        let mut gesture = CameraGesture::default();
        assert_eq!(gesture.push(9., pan(20.)), None);
        assert_eq!(
            gesture.acknowledge(10., pose(10., 1., 600.)),
            Some(pose(10., 1., 600.))
        );
        assert_eq!(gesture.push(11., pan(5.)), Some(pose(15., 1., 600.)));
        assert_eq!(gesture.push(12., pan(4.)), Some(pose(19., 1., 600.)));
        assert_eq!(
            gesture.acknowledge(11., pose(14., 1., 600.)),
            Some(pose(18., 1., 600.))
        );
        assert_eq!(gesture.push(11., pan(400.)), None);
        assert_eq!(gesture.acknowledge(10., pose(40., 1., 600.)), None);
        assert_eq!(
            gesture.acknowledge(12., pose(18., 1., 600.)),
            Some(pose(18., 1., 600.))
        );
        assert!(!gesture.is_projecting());
    }

    #[test]
    fn holds_the_last_projection_through_overflow_until_a_covering_receipt() {
        let mut gesture = CameraGesture::default();
        let base = pose(0., 1., 600.);
        gesture.acknowledge(0., base);
        for at in 1..=MAX_PENDING_MOTIONS {
            assert_eq!(
                gesture.push(at as f64, pan(1.)),
                Some(pose(at as f32, 1., 600.))
            );
        }
        let full = MAX_PENDING_MOTIONS as f32;
        assert_eq!(gesture.push(f64::from(full + 1.), pan(1.)), None);
        assert_eq!(gesture.push(f64::from(full + 2.), pan(1.)), None);
        assert_eq!(
            gesture.acknowledge(f64::from(full + 1.), pose(full + 1., 1., 600.)),
            Some(pose(full, 1., 600.))
        );
        assert!(gesture.is_projecting());
        assert_eq!(
            gesture.acknowledge(f64::from(full + 2.), pose(full + 2., 1., 600.)),
            Some(pose(full + 2., 1., 600.))
        );
        assert_eq!(
            gesture.push(f64::from(full + 5.), pan(5.)),
            Some(pose(full + 7., 1., 600.))
        );
        assert_eq!(
            gesture.acknowledge(f64::from(full + 3.), pose(0., 1., 700.)),
            Some(pose(0., 1., 700.))
        );
        assert!(!gesture.is_projecting());
    }

    #[test]
    fn rebases_an_unacknowledged_drag_over_an_exact_editor_zoom() {
        let mut gesture = CameraGesture::default();
        gesture.acknowledge(0., pose(20., 1., 600.));
        assert_eq!(gesture.push(2., pan(10.)), Some(pose(30., 1., 600.)));
        assert_eq!(
            gesture.acknowledge(1., pose(-60., 2., 600.)),
            Some(pose(-50., 2., 600.))
        );
    }

    #[test]
    fn serial_editor_receipts_can_share_a_rounded_timestamp() {
        let mut gesture = CameraGesture::default();
        gesture.acknowledge(100., pose(0., 1., 600.));
        gesture.push(102., pan(20.));
        assert_eq!(
            gesture.acknowledge(101., pose(10., 1., 600.)),
            Some(pose(30., 1., 600.))
        );
        assert_eq!(
            gesture.acknowledge(101., pose(11., 1., 600.)),
            Some(pose(31., 1., 600.))
        );
    }
}
