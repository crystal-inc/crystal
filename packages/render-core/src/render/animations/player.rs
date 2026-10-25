//! One relative clock anchor per instance generation. Camera and resource changes
//! never reset phase. The frame owner accepts replacements with its injected clock.
use super::AnimationClip;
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
    pub tints: Vec<u32>,
    pub reduced_motion: bool,
    /// Generic label accessory: shares the chrome owner's held label LOD gate.
    pub labels: bool,
}
pub(super) struct Playing {
    pub instance: AnimationInstance,
    pub accepted_ms: f64,
    pub elapsed_ms: f64,
}
#[derive(Default)]
pub struct AnimationPlayer {
    pub(super) instances: Vec<Playing>,
    pub(super) frame_demand: bool,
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
                    p.instance = instance.clone();
                    p
                } else {
                    Playing {
                        instance: instance.clone(),
                        accepted_ms: now_ms,
                        elapsed_ms: instance.elapsed_ms,
                    }
                }
            })
            .collect();
        if self.instances.is_empty() {
            self.frame_demand = false;
        }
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
    /// The previous paint establishes visible, drawable demand. Keep the terminal
    /// finite frame pending even if the caller wakes after its exact end time.
    pub fn needs_frame(&self, _now_ms: f64) -> bool {
        self.frame_demand
    }
}
impl Playing {
    pub(super) fn elapsed(&self, now: f64) -> f64 {
        self.elapsed_ms + (now - self.accepted_ms).max(0.)
    }
    pub(super) fn moving(&self, clip: &AnimationClip, now: f64) -> bool {
        !self.instance.reduced_motion
            && (clip.looping
                || self.elapsed(now) < (clip.intro_duration_ms + clip.duration_ms) as f64)
    }
}
pub(super) fn phase(clip: &AnimationClip, elapsed: f64) -> f32 {
    let intro = clip.intro_duration_ms as f64;
    let duration = clip.duration_ms as f64;
    if clip.looping && elapsed >= intro {
        (intro + (elapsed - intro) % duration) as f32
    } else {
        elapsed.min(intro + duration) as f32
    }
}
// TODO: A future shader backend belongs behind this generic player, preserving
// the exported clip contract and the same timing, visibility and resource owner.
