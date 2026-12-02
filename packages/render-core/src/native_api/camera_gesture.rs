//! Reconcile the visual camera with ordered editor updates. Only gestures
//! already admitted by the native UI reach this state. These motions never
//! modify the document or the editor's viewport.
use std::collections::VecDeque;

use super::CameraPose;

const MAX_PENDING_MOTIONS: usize = 128;

#[derive(Clone, Copy, Debug)]
pub enum CameraMotion {
    Pan {
        delta: [f32; 2],
    },
    Zoom {
        anchor: [f32; 2],
        factor: f32,
        limits: [f32; 2],
    },
}

impl CameraMotion {
    pub(super) fn project(self, pose: CameraPose) -> Option<CameraPose> {
        let [tx, ty, scale, width, height, dpr] = pose.values();
        let screen = [tx * scale, ty * scale];
        let (screen, next_scale) = match self {
            Self::Pan { delta: [x, y] } => ([screen[0] + x, screen[1] + y], scale),
            Self::Zoom {
                anchor: [x, y],
                factor,
                limits: [min, max],
            } => {
                if !factor.is_finite()
                    || factor <= 0.
                    || !min.is_finite()
                    || !max.is_finite()
                    || min <= 0.
                    || min > max
                {
                    return None;
                }
                let next_scale = (scale * factor).clamp(min, max);
                let ratio = next_scale / scale;
                (
                    [x + (screen[0] - x) * ratio, y + (screen[1] - y) * ratio],
                    next_scale,
                )
            }
        };
        CameraPose::new([
            screen[0] / next_scale,
            screen[1] / next_scale,
            next_scale,
            width,
            height,
            dpr,
        ])
    }
}

struct MotionSample {
    at: f64,
    motion: CameraMotion,
}

struct CameraAnchor {
    acknowledged_through: f64,
    exact: CameraPose,
    projected: CameraPose,
}

/// All times use the same event clock. A receipt establishes the exact
/// editor camera through its timestamp, including any WebKit coalescing.
#[derive(Default)]
pub(super) struct CameraGesture {
    anchor: Option<CameraAnchor>,
    pending: VecDeque<MotionSample>,
    discarded_through: Option<f64>,
}

impl CameraGesture {
    pub(super) fn acknowledge(&mut self, through: f64, exact: CameraPose) -> Option<CameraPose> {
        if !through.is_finite()
            || self
                .anchor
                .as_ref()
                .is_some_and(|anchor| through <= anchor.acknowledged_through)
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
            exact
        } else {
            self.pending.iter().fold(exact, |current, sample| {
                sample.motion.project(current).unwrap_or(current)
            })
        };
        self.anchor = Some(CameraAnchor {
            acknowledged_through: through,
            exact,
            projected,
        });
        Some(projected)
    }

    pub(super) fn push(&mut self, at: f64, motion: CameraMotion) -> Option<CameraPose> {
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
            // A partial history cannot be rebased safely. Display the exact
            // pose until an editor receipt covers the discarded interval.
            self.pending.clear();
            self.discarded_through = Some(at);
            anchor.projected = anchor.exact;
            return Some(anchor.exact);
        }
        let projected = motion.project(anchor.projected)?;
        // Keep even motion clamped at a zoom limit: it may have an effect
        // when replayed over a different, newly acknowledged camera.
        self.pending.push_back(MotionSample { at, motion });
        if projected == anchor.projected {
            return None;
        }
        anchor.projected = projected;
        Some(projected)
    }

    pub(super) fn is_projecting(&self) -> bool {
        self.anchor
            .as_ref()
            .is_some_and(|anchor| anchor.projected != anchor.exact)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pose(x: f32, scale: f32, width: f32) -> CameraPose {
        CameraPose::new([x / scale, 0., scale, width, 800., 2.]).unwrap()
    }

    fn pan(x: f32) -> CameraMotion {
        CameraMotion::Pan { delta: [x, 0.] }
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
    fn recovers_from_overflow_only_after_acknowledgement_and_discards_motion_on_resize() {
        let mut gesture = CameraGesture::default();
        let base = pose(0., 1., 600.);
        gesture.acknowledge(0., base);
        for at in 1..=MAX_PENDING_MOTIONS {
            assert_eq!(
                gesture.push(at as f64, pan(1.)),
                Some(pose(at as f32, 1., 600.))
            );
        }
        assert_eq!(gesture.push(129., pan(1.)), Some(base));
        assert_eq!(gesture.push(130., pan(1.)), None);
        assert_eq!(
            gesture.acknowledge(129., pose(10., 1., 600.)),
            Some(pose(10., 1., 600.))
        );
        assert_eq!(
            gesture.acknowledge(130., pose(20., 1., 600.)),
            Some(pose(20., 1., 600.))
        );
        assert_eq!(gesture.push(133., pan(5.)), Some(pose(25., 1., 600.)));
        assert_eq!(
            gesture.acknowledge(131., pose(0., 1., 700.)),
            Some(pose(0., 1., 700.))
        );
        assert!(!gesture.is_projecting());
    }

    #[test]
    fn preserves_the_zoom_anchor_and_rechecks_clamp_after_reconciliation() {
        let mut gesture = CameraGesture::default();
        let zoom = CameraMotion::Zoom {
            anchor: [100., 0.],
            factor: 2.,
            limits: [0.5, 2.],
        };
        gesture.acknowledge(0., pose(20., 2., 600.));
        assert_eq!(gesture.push(2., zoom), None);
        // From x=20 the world coordinate anchored at canvas x=100 is 80.
        // At double zoom, its camera translation must be -60.
        assert_eq!(
            gesture.acknowledge(1., pose(20., 1., 600.)),
            Some(pose(-60., 2., 600.))
        );
    }
}
