//! Clip phase survives same-generation updates. Each changed presentation segment
//! adopts its own sender elapsed time at acceptance on the host clock.
use super::{transition::WorldPlacementTransition, AnimationClip};
use std::borrow::Cow;
use std::collections::HashMap;

#[derive(Clone, Debug, PartialEq)]
pub enum Placement {
    World([f32; 8]),
    Screen {
        anchor: [f32; 2],
        offset: [f32; 2],
        size: [f32; 2],
        rotation: f32,
    },
}
#[derive(Clone, Debug, PartialEq)]
pub struct AnimationInstance {
    pub id: u32,
    pub generation: u32,
    pub clip_id: u32,
    pub elapsed_ms: f64,
    pub placement: Placement,
    pub placement_transition: Option<super::transition::WorldPlacementTransition>,
    pub tints: Vec<u32>,
    pub tint_fade: Option<super::transition::TintFade>,
    pub reduced_motion: bool,
    /// Generic label accessory: shares the chrome owner's held label LOD gate.
    pub labels: bool,
    /// Scene node whose live box the world placement follows (`follow.rs`).
    pub follow_node: Option<u32>,
}
#[derive(Clone, Copy)]
struct PlaybackClock {
    accepted_ms: f64,
    elapsed_ms: f64,
}
impl PlaybackClock {
    #[cfg(not(feature = "blood"))]
    fn elapsed(self, now: f64) -> f64 {
        self.elapsed_ms + (now - self.accepted_ms).max(0.)
    }

    #[cfg(feature = "blood")]
    fn elapsed(self, now: f64) -> f64 {
        super::blood_timeline::elapsed(self.accepted_ms, self.elapsed_ms, now)
    }
}
#[derive(Clone)]
struct PlayingPlacement {
    track: WorldPlacementTransition,
    clock: PlaybackClock,
}
#[derive(Clone)]
pub(super) struct Playing {
    pub instance: AnimationInstance,
    clip_clock: PlaybackClock,
    placement: Option<PlayingPlacement>,
    fade_clock: PlaybackClock,
    /// The followed node's box when this placement was accepted.
    pub(super) follow_reference: Option<super::follow::NodeBox>,
    /// This frame's world affine from that box to the node's live box.
    pub(super) follow_delta: Option<[f32; 6]>,
    /// The transition departs from a pose drawn in the world, which the next
    /// follow sync re-expresses against the newly measured box.
    pub(super) departs_from_drawn: bool,
}
#[derive(Clone, Default)]
pub struct AnimationPlayer {
    pub(super) instances: Vec<Playing>,
    pub(crate) frame_demand: bool,
    pub(crate) growth: super::frame_growth::FrameGrowthPlayer,
}
impl AnimationPlayer {
    pub fn replace(&mut self, instances: &[AnimationInstance], now_ms: f64) {
        let mut old: HashMap<_, _> = std::mem::take(&mut self.instances)
            .into_iter()
            .map(|p| (p.instance.id, p))
            .collect();
        self.instances = instances
            .iter()
            .map(|instance| {
                if let Some(mut p) = old.remove(&instance.id).filter(|p| {
                    p.instance.generation == instance.generation
                        && p.instance.clip_id == instance.clip_id
                }) {
                    p.replace_presentation(instance, now_ms);
                    p
                } else {
                    Playing::new(instance, now_ms)
                }
            })
            .collect();
        if self.instances.is_empty() {
            self.frame_demand = false;
        }
    }
    pub(crate) fn discard_frame_growth(
        &mut self,
        previous: &super::frame_growth::FrameGrowthSnapshot,
    ) {
        self.instances.retain(|playing| {
            !previous.placements.contains_key(&playing.instance.id)
                && !self.growth.links_instance(playing.instance.id)
        });
        self.growth = Default::default();
    }
    pub fn elapsed(&self, id: u32, now_ms: f64) -> Option<f64> {
        self.instances
            .iter()
            .find(|p| p.instance.id == id)
            .map(|p| p.elapsed(now_ms))
    }
    pub fn phase(&self, id: u32, clip: &AnimationClip, now_ms: f64) -> Option<f32> {
        self.elapsed(id, now_ms).map(|elapsed| phase(clip, elapsed))
    }
    pub(crate) fn is_playing(&self) -> bool {
        !self.instances.is_empty()
    }
    /// The previous paint establishes visible, drawable demand. Keep the terminal
    /// finite frame pending even if the caller wakes after its exact end time.
    pub fn needs_frame(&self, _now_ms: f64) -> bool {
        self.frame_demand
    }
}
impl Playing {
    fn new(instance: &AnimationInstance, now: f64) -> Self {
        let clock = PlaybackClock {
            accepted_ms: now,
            elapsed_ms: instance.elapsed_ms,
        };
        Self {
            instance: instance.clone(),
            clip_clock: clock,
            placement: instance
                .placement_transition
                .clone()
                .map(|track| PlayingPlacement { track, clock }),
            fade_clock: clock,
            follow_reference: None,
            follow_delta: None,
            departs_from_drawn: false,
        }
    }
    fn replace_presentation(&mut self, next: &AnimationInstance, now: f64) {
        let clock = PlaybackClock {
            accepted_ms: now,
            elapsed_ms: next.elapsed_ms,
        };
        if self.instance.placement_transition != next.placement_transition
            || self.instance.placement != next.placement
            || self.instance.reduced_motion != next.reduced_motion
        {
            // What is on screen now, the node's live preview included.
            let drawn =
                match super::follow::followed(self.follow_delta, self.sampled_placement(now)) {
                    Cow::Owned(Placement::World(from)) => Some(from),
                    _ => None,
                };
            self.departs_from_drawn = false;
            self.placement = next.placement_transition.clone().map(|mut track| {
                // The clip can have arrived long before this command. A new
                // segment uses its sender's current unwrapped time, and an
                // overlapping retarget departs from the actual native pose.
                #[cfg(not(feature = "blood"))]
                let remaining = {
                    let end = track.start_ms + track.duration_ms;
                    (track.start_ms..end)
                        .contains(&next.elapsed_ms)
                        .then_some(end - next.elapsed_ms)
                };
                #[cfg(feature = "blood")]
                let remaining = super::blood_timeline::retarget(
                    track.start_ms,
                    track.duration_ms,
                    next.elapsed_ms,
                );
                if let (Some(left), Some(from)) = (remaining, drawn) {
                    track.from = from;
                    track.start_ms = next.elapsed_ms;
                    track.duration_ms = left;
                    self.departs_from_drawn = next.follow_node.is_some();
                }
                PlayingPlacement { track, clock }
            });
        }
        // A new placement was measured against the node as it stands now.
        if self.instance.placement != next.placement
            || self.instance.placement_transition != next.placement_transition
            || self.instance.follow_node != next.follow_node
        {
            self.follow_reference = None;
            self.follow_delta = None;
        }
        if self.instance.tint_fade != next.tint_fade
            || self.instance.reduced_motion != next.reduced_motion
        {
            self.fade_clock = clock;
        }
        self.instance = next.clone();
    }
    pub(super) fn sampled_placement(&self, now: f64) -> Cow<'_, Placement> {
        if let Some(placement) = self
            .placement
            .as_ref()
            .filter(|_| !self.instance.reduced_motion)
        {
            return placement
                .track
                .sample(&self.instance.placement, placement.clock.elapsed(now));
        }
        Cow::Borrowed(&self.instance.placement)
    }
    /// Re-express a departure drawn in the world against the new follow delta,
    /// so a drop the sender re-measures after the commit does not jump back.
    pub(super) fn rebase_departure(&mut self) {
        if !std::mem::take(&mut self.departs_from_drawn) {
            return;
        }
        if let (Some(placement), Some(delta)) = (self.placement.as_mut(), self.follow_delta) {
            if let Some(from) = super::follow::unfollowed(delta, placement.track.from) {
                placement.track.from = from;
            }
        }
    }
    /// The placement this frame draws at: the sampled track, then the node's
    /// live preview. `transitioning` is whether the sampled track itself moves.
    pub(super) fn placed<'a>(
        &'a self,
        growth: &super::frame_growth::FrameGrowthPlayer,
        now: f64,
    ) -> (Cow<'a, Placement>, bool) {
        let sampled = growth.placement(self.instance.id, self.sampled_placement(now));
        let transitioning = matches!(sampled, Cow::Owned(_));
        (
            super::follow::followed(self.follow_delta, sampled),
            transitioning,
        )
    }
    /// Where a transition lands, under the same live preview.
    pub(super) fn target(&self) -> Cow<'_, Placement> {
        super::follow::followed(self.follow_delta, Cow::Borrowed(&self.instance.placement))
    }
    pub(super) fn elapsed(&self, now: f64) -> f64 {
        self.clip_clock.elapsed(now)
    }
    pub(super) fn fade_elapsed(&self, now: f64) -> f64 {
        self.fade_clock.elapsed(now)
    }
    pub(super) fn moving(&self, clip: &AnimationClip, now: f64) -> bool {
        #[cfg(not(feature = "blood"))]
        {
            !self.instance.reduced_motion
                && (clip.looping
                    || self.elapsed(now) < (clip.intro_duration_ms + clip.duration_ms) as f64)
        }
        #[cfg(feature = "blood")]
        {
            !self.instance.reduced_motion
                && super::blood_timeline::moving(
                    clip.looping,
                    clip.intro_duration_ms,
                    clip.duration_ms,
                    self.elapsed(now),
                )
        }
    }
}
#[cfg(not(feature = "blood"))]
pub(super) fn phase(clip: &AnimationClip, elapsed: f64) -> f32 {
    let intro = clip.intro_duration_ms as f64;
    let duration = clip.duration_ms as f64;
    if clip.looping && elapsed >= intro {
        (intro + (elapsed - intro) % duration) as f32
    } else {
        elapsed.min(intro + duration) as f32
    }
}
#[cfg(feature = "blood")]
pub(super) fn phase(clip: &AnimationClip, elapsed: f64) -> f32 {
    super::blood_timeline::phase(
        clip.looping,
        clip.intro_duration_ms,
        clip.duration_ms,
        elapsed,
    )
}
// TODO: A future shader backend belongs behind this generic player, preserving
// the exported clip contract and the same timing, visibility and resource owner.
