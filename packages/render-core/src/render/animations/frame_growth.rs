//! One sampled frame height drives scene clipping and every linked chrome placement.
use super::player::Placement;
use crate::scene::chrome_state::ChromeSceneReveal;
use std::{borrow::Cow, collections::HashMap};

#[derive(Clone, Debug, PartialEq)]
pub struct FrameHeightTransition {
    pub id: u32,
    pub generation: u32,
    pub previous_generation: u32,
    pub from: f64,
    pub to: f64,
    pub elapsed: f64,
    pub duration: f64,
}

#[derive(Clone, Debug, PartialEq)]
pub struct FrameGrowthPlacement {
    pub node: u32,
    pub quad: [f64; 8],
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct FrameGrowthSnapshot {
    pub tracks: Vec<FrameHeightTransition>,
    pub placements: HashMap<u32, FrameGrowthPlacement>,
}

#[derive(Clone)]
struct Height {
    generation: u32,
    from: f64,
    to: f64,
    start: f64,
    duration: f64,
    fraction: f64,
}

impl Height {
    #[cfg(not(feature = "blood"))]
    fn sample(&self, now: f64) -> f64 {
        if now >= self.start + self.duration {
            return self.to;
        }
        let progress = ((now - self.start) / self.duration).clamp(0., 1.);
        self.from + (self.to - self.from) * (1. - (1. - progress).powi(3))
    }

    #[cfg(feature = "blood")]
    fn sample(&self, now: f64) -> f64 {
        super::blood_timeline::growth(self.from, self.to, self.start, self.duration, now)
    }
}

#[derive(Clone, Default)]
pub(crate) struct FrameGrowthPlayer {
    tracks: HashMap<u32, Height>,
    placements: HashMap<u32, FrameGrowthPlacement>,
    rows: Vec<ChromeSceneReveal>,
    pub(crate) needs_frame: bool,
}

impl FrameGrowthPlayer {
    pub(super) fn links_instance(&self, id: u32) -> bool {
        self.placements.contains_key(&id)
    }

    pub(crate) fn replace(&mut self, snapshot: &FrameGrowthSnapshot, now: f64) {
        let mut old = std::mem::take(&mut self.tracks);
        self.tracks = snapshot
            .tracks
            .iter()
            .map(|t| {
                let previous = old.remove(&t.id);
                let previous = match previous {
                    Some(height) if height.generation == t.generation => return (t.id, height),
                    other => other,
                };
                let mut height = Height {
                    generation: t.generation,
                    from: t.from,
                    to: t.to,
                    start: now - t.elapsed,
                    duration: t.duration,
                    fraction: 1.,
                };
                if let Some(old) = previous.filter(|old| {
                    t.previous_generation == old.generation
                        && now < old.start + old.duration
                        && t.elapsed < t.duration
                }) {
                    height.from = old.sample(now);
                    height.start = now;
                    height.duration = t.duration - t.elapsed;
                }
                (t.id, height)
            })
            .collect();
        self.placements.clone_from(&snapshot.placements);
    }

    pub(crate) fn sample(
        &mut self,
        base: &[ChromeSceneReveal],
        now: f64,
        mut visible: impl FnMut(&ChromeSceneReveal) -> bool,
    ) -> (bool, bool) {
        self.needs_frame = false;
        let was_active = !self.rows.is_empty();
        let mut count = 0;
        let mut changed = false;
        if self.tracks.is_empty() {
            self.rows.clear();
            return (was_active, was_active);
        }
        for row in base {
            let mut sample = row.clone();
            if let Some(track) = self.tracks.get_mut(&row.id) {
                track.fraction = (track.sample(now) / track.to).min(1.);
                sample.clip = track.fraction as f32;
                self.needs_frame |= now < track.start + track.duration
                    && track.from != track.to
                    && visible(&sample);
                if now >= track.start + track.duration && sample.opacity == 1. {
                    continue;
                }
            }
            if self.rows.get(count) != Some(&sample) {
                changed = true;
                if count < self.rows.len() {
                    self.rows[count] = sample;
                } else {
                    self.rows.push(sample);
                }
            }
            count += 1;
        }
        changed |= self.rows.len() != count;
        self.rows.truncate(count);
        (changed, was_active && count == 0)
    }

    pub(crate) fn reveals<'a>(&'a self, base: &'a [ChromeSceneReveal]) -> &'a [ChromeSceneReveal] {
        if self.tracks.is_empty() {
            base
        } else {
            &self.rows
        }
    }

    pub(super) fn placement<'a>(
        &self,
        id: u32,
        fallback: Cow<'a, Placement>,
    ) -> Cow<'a, Placement> {
        let Some(link) = self.placements.get(&id) else {
            return fallback;
        };
        let Some(height) = self.tracks.get(&link.node) else {
            return fallback;
        };
        let f = height.fraction;
        if f >= 1. {
            return fallback;
        }
        #[cfg(not(feature = "blood"))]
        let quad = {
            let q = link.quad;
            std::array::from_fn(|i| {
                let source = [0, 1, 2, 3, 2, 3, 0, 1][i];
                (q[source] + (q[i] - q[source]) * f) as f32
            })
        };
        #[cfg(feature = "blood")]
        let quad = super::blood_timeline::growth_quad(&link.quad, f);
        Cow::Owned(Placement::World(quad))
    }
}
