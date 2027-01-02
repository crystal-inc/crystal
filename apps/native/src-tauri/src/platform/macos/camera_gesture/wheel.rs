//! Continue a wheel stream only after the editor has accepted its DOM target.
//! AppKit never consumes an event. WebKit still owns editing and the absolute pose.
use super::{PointerSample, Route, CAMERA_EVENT_CLOCK_MARGIN_MS, MAX_PENDING_POINTS};
use objc2_app_kit::{NSEvent, NSEventModifierFlags as Flags, NSEventPhase as Phase};
use render_core::native_api::CameraMotion;
use std::collections::VecDeque;
use std::sync::OnceLock;

pub(super) fn enabled() -> bool {
    static ENABLED: OnceLock<bool> = OnceLock::new();
    *ENABLED.get_or_init(|| std::env::var("CRYSTAL_NATIVE_WHEEL").as_deref() == Ok("1"))
}

#[derive(Default)]
pub(super) struct Wheel {
    raw: VecDeque<PointerSample>,
    accepted: Option<PointerSample>,
}

impl Wheel {
    // Match an actual observed input, never a later point inferred from a
    // tolerance window. Ambiguous receipts remain on the ordinary editor path.
    pub(super) fn confirm(&mut self, receipt: PointerSample) -> Option<f64> {
        let mut matches = self
            .raw
            .iter()
            .enumerate()
            .filter(|(_, s)| s.matches(receipt.point, receipt.at));
        let (index, &sample) = matches.next()?;
        if matches.next().is_some() {
            return None;
        }
        self.raw.drain(..=index);
        self.accepted = Some(sample);
        Some(sample.at)
    }

    pub(super) fn observe(
        &mut self,
        event: &NSEvent,
        sample: PointerSample,
        route: Option<&Route>,
        synthetic: bool,
    ) -> bool {
        let phase = event.phase();
        let momentum = event.momentumPhase();
        if phase.intersects(Phase::Began | Phase::MayBegin | Phase::Cancelled)
            || momentum.contains(Phase::Cancelled)
            || self
                .accepted
                .is_some_and(|p| !p.matches(sample.point, p.at))
        {
            *self = Self::default();
        }
        if self.raw.len() == MAX_PENDING_POINTS {
            self.raw.pop_front();
        }
        self.raw.push_back(sample);
        // The embedded wheel driver has pixel deltas but no trackpad phase.
        // Ordinary phase-less mouse wheels require a fresh DOM hit every time.
        if !synthetic && !phase.contains(Phase::Changed) && !momentum.contains(Phase::Changed) {
            return false;
        }
        let (Some(accepted), Some(route)) = (self.accepted, route) else {
            return false;
        };
        if route.drag.is_some()
            || !event.hasPreciseScrollingDeltas()
            || sample.at <= accepted.at
            || (accepted.at - route.last_receipt).abs() > CAMERA_EVENT_CLOCK_MARGIN_MS
        {
            return false;
        }
        let [left, top, width, height] = route.bounds;
        let [x, y] = [sample.point[0] - left, sample.point[1] - top];
        if !(0.0..width).contains(&x) || !(0.0..height).contains(&y) {
            return false;
        }
        let Some(host) = route.host.upgrade() else {
            return false;
        };
        let flags = event.modifierFlags();
        let (mut dx, mut dy) = (event.scrollingDeltaX(), event.scrollingDeltaY());
        if !dx.is_finite() || !dy.is_finite() || (dx == 0. && dy == 0.) {
            return false;
        }
        // AppKit deltas have the opposite sign from DOM deltas. Keep the
        // coefficients in sync with renderer/config.ts and wheelToViewport.
        if flags.intersects(Flags::Control | Flags::Command) {
            let factor = (dy.clamp(-25., 25.) * 0.02).exp2() as f32;
            host.offer_camera_gesture_zoom(
                route.owner,
                route.camera_generation,
                sample.at,
                [x, y],
                factor,
            )
        } else {
            if flags.contains(Flags::Shift) {
                if dx == 0. {
                    dx = dy;
                }
                dy = 0.;
            }
            host.offer_camera_gesture_motion(
                route.owner,
                route.camera_generation,
                sample.at,
                CameraMotion {
                    delta: [(1.6 * dx) as f32, (1.6 * dy) as f32],
                },
            )
        }
    }
}
