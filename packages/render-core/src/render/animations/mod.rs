//! Immutable sampled animation definitions shared by every rendering backend.
pub mod decode;
pub mod follow;
pub mod frame_growth;
pub mod paint;
pub mod player;
pub mod transition;

#[cfg(feature = "blood")]
mod blood_geometry;
#[cfg(feature = "blood")]
mod blood_timeline;

#[derive(Clone, Debug)]
pub struct AnimationClip {
    pub duration_ms: f32,
    pub intro_duration_ms: f32,
    pub looping: bool,
    pub screen_space: bool,
    pub bounds: [f32; 4],
    pub clip: Option<[f32; 4]>,
    pub primitives: Vec<Primitive>,
    pub reduced_primitives: Vec<Primitive>,
}
#[derive(Clone, Debug)]
pub struct Primitive {
    /// 0=image, 1=tinted mask, 2=non-scaling stroke, 3=rounded-rectangle fill.
    pub kind: u32,
    pub tint_slot: u32,
    pub bounds: [f32; 4],
    pub samples: SampleTrack,
    pub variants: Vec<ImageVariant>,
    pub points: Vec<[f32; 2]>,
    pub closed: bool,
    pub width_css_px: f32,
    pub radius: f32,
}
/// The full opacity/transform timeline and the keyframes needed for visibility.
#[derive(Clone, Debug)]
pub struct SampleTrack {
    frames: Vec<Sample>,
    visibility: std::ops::Range<usize>,
}

impl From<Vec<Sample>> for SampleTrack {
    #[cfg(not(feature = "blood"))]
    fn from(frames: Vec<Sample>) -> Self {
        let mut visible = frames
            .iter()
            .enumerate()
            .filter(|(_, frame)| frame.opacity > 0.);
        let visibility = match visible.next() {
            None => 0..0,
            Some((first, pose)) if visible.all(|(_, frame)| frame.transform == pose.transform) => {
                first..first + 1
            }
            Some(_) => 0..frames.len(),
        };
        Self { frames, visibility }
    }

    #[cfg(feature = "blood")]
    fn from(frames: Vec<Sample>) -> Self {
        let visibility = blood_timeline::visible_range(&frames);
        Self { frames, visibility }
    }
}

#[cfg(any(test, not(feature = "blood")))]
impl SampleTrack {
    fn any_visible_pose(&self, mut visible: impl FnMut([f32; 6]) -> bool) -> bool {
        self.frames[self.visibility.clone()]
            .iter()
            .any(|s| s.opacity > 0. && visible(s.transform))
    }
}

#[derive(Clone, Debug)]
#[repr(C)]
pub struct Sample {
    pub time_ms: f32,
    pub transform: [f32; 6],
    pub opacity: f32,
}
#[derive(Clone, Debug)]
#[repr(C)]
pub struct ImageFrame {
    pub time_ms: f32,
    pub rect: [f32; 4],
}
#[derive(Clone, Debug)]
pub struct ImageVariant {
    pub density: f32,
    pub asset_id: u32,
    /// Full atlas extent for admission. Never infer upload size from a frame cell.
    pub width: u32,
    pub height: u32,
    pub padding: u32,
    pub frames: Vec<ImageFrame>,
}

impl AnimationClip {
    /// Admission seam: callers select visible instances/densities; images remain
    /// in the existing engine asset pool. Atlas uploads need full resolution and
    /// no mipmaps unless the exporter supplies a mip-safe gutter contract.
    pub fn image_variants(&self, reduced_motion: bool) -> impl Iterator<Item = &ImageVariant> {
        let primitives = if reduced_motion {
            &self.reduced_primitives
        } else {
            &self.primitives
        };
        primitives.iter().flat_map(|p| p.variants.iter())
    }
}

impl crate::render::RenderState {
    /// Decode before replacing a definition: malformed updates retain the last
    /// valid resource, matching the registration channel's nonfatal policy.
    pub fn register_animation_clip(
        &mut self,
        id: u32,
        bytes: &[u8],
    ) -> Result<(), decode::DecodeError> {
        if id == 0
            || (!self.animation_clips.contains_key(&id)
                && self.animation_clips.len()
                    >= crate::delta::generated_layout_v2::ANIMATION_MAX_CLIPS)
        {
            return Err(decode::DecodeError::Limit);
        }
        let clip = decode::decode_animation_clip(bytes)?;
        std::sync::Arc::make_mut(&mut self.animation_clips).insert(id, clip);
        Ok(())
    }
    pub fn animation_clip(&self, id: u32) -> Option<&AnimationClip> {
        self.animation_clips.get(&id)
    }
}

#[cfg(test)]
mod follow_tests;
#[cfg(test)]
mod tests;
