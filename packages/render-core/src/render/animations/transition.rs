//! Sample per-instance presentation tracks in unwrapped sender time.
use super::player::{AnimationInstance, Placement};
use std::borrow::Cow;

#[derive(Clone, Debug, PartialEq)]
pub struct WorldPlacementTransition {
    pub start_ms: f64,
    pub duration_ms: f64,
    pub from: [f32; 8],
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum FadeCurve {
    Linear,
    CubicOut,
}

#[derive(Clone, Debug, PartialEq)]
pub struct TintFade {
    pub start_ms: f64,
    pub duration_ms: f64,
    pub opacity: f64,
    pub curve: FadeCurve,
}

#[cfg(not(feature = "blood"))]
fn remaining(elapsed: f64, start: f64, duration: f64) -> f64 {
    1. - ((elapsed - start) / duration).clamp(0., 1.)
}

impl WorldPlacementTransition {
    #[cfg(not(feature = "blood"))]
    pub(super) fn sample<'a>(&self, target: &'a Placement, elapsed: f64) -> Cow<'a, Placement> {
        if let Placement::World(to) = target {
            let left = remaining(elapsed, self.start_ms, self.duration_ms);
            if left > 0. && self.from != *to {
                let eased = 1. - left.powi(3);
                let quad = std::array::from_fn(|n| {
                    let from = f64::from(self.from[n]);
                    (from + (f64::from(to[n]) - from) * eased) as f32
                });
                return Cow::Owned(Placement::World(quad));
            }
        }
        Cow::Borrowed(target)
    }

    #[cfg(feature = "blood")]
    pub(super) fn sample<'a>(&self, target: &'a Placement, elapsed: f64) -> Cow<'a, Placement> {
        if let Placement::World(to) = target {
            if let Some(quad) = super::blood_timeline::placement(
                &self.from,
                to,
                elapsed,
                self.start_ms,
                self.duration_ms,
            ) {
                return Cow::Owned(Placement::World(quad));
            }
        }
        Cow::Borrowed(target)
    }
}

impl AnimationInstance {
    pub(super) fn sampled_tint(&self, slot: u32, elapsed: f64) -> u32 {
        let Some(&tint) = self.tints.get(slot as usize) else {
            return 0xffffffff;
        };
        let Some(fade) = self.tint_fade.as_ref().filter(|_| !self.reduced_motion) else {
            return tint;
        };
        #[cfg(feature = "blood")]
        {
            super::blood_timeline::tint(
                tint,
                fade.curve == FadeCurve::CubicOut,
                elapsed,
                fade.start_ms,
                fade.duration_ms,
                fade.opacity,
            )
        }
        #[cfg(not(feature = "blood"))]
        {
            let left = remaining(elapsed, fade.start_ms, fade.duration_ms);
            let factor = match fade.curve {
                FadeCurve::Linear => {
                    ((fade.start_ms + fade.duration_ms - elapsed) / fade.duration_ms).clamp(0., 1.)
                }
                FadeCurve::CubicOut => left.powi(3),
            };
            // Match the host's straight RGBA byte rounding before Skia premultiplies.
            (tint & !255) | (f64::from(tint as u8) * (fade.opacity * factor)).round() as u32
        }
    }
}
