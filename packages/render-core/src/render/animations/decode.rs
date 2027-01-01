use super::AnimationClip;
#[cfg(not(feature = "blood"))]
use super::{ImageFrame, ImageVariant, Primitive, Sample};
#[cfg(any(test, not(feature = "blood")))]
use crate::delta::generated_layout_v2::*;

#[cfg(feature = "blood")]
#[path = "decode_blood.rs"]
mod blood_decode;

#[derive(Debug, PartialEq)]
pub enum DecodeError {
    Truncated,
    Version,
    Invalid,
    Limit,
}
#[cfg(not(feature = "blood"))]
struct Reader<'a> {
    bytes: &'a [u8],
    offset: usize,
}
#[cfg(not(feature = "blood"))]
impl<'a> Reader<'a> {
    fn record(&mut self, size: usize) -> Result<Reader<'a>, DecodeError> {
        let end = self.offset.checked_add(size).ok_or(DecodeError::Limit)?;
        let bytes = self
            .bytes
            .get(self.offset..end)
            .ok_or(DecodeError::Truncated)?;
        self.offset = end;
        Ok(Reader { bytes, offset: 0 })
    }
    fn at(&mut self, offset: usize) -> &mut Self {
        self.offset = offset;
        self
    }

    fn u(&mut self) -> Result<u32, DecodeError> {
        let end = self.offset.checked_add(4).ok_or(DecodeError::Limit)?;
        let bytes = self
            .bytes
            .get(self.offset..end)
            .ok_or(DecodeError::Truncated)?;
        self.offset = end;
        Ok(u32::from_le_bytes(bytes.try_into().unwrap()))
    }
    fn f(&mut self) -> Result<f32, DecodeError> {
        let v = f32::from_bits(self.u()?);
        if !v.is_finite() {
            return Err(DecodeError::Invalid);
        }
        Ok(v)
    }
    fn rect(&mut self) -> Result<[f32; 4], DecodeError> {
        let rect = [self.f()?, self.f()?, self.f()?, self.f()?];
        if rect[2] < 0. || rect[3] < 0. {
            return Err(DecodeError::Invalid);
        }
        Ok(rect)
    }
    fn count(&self, value: u32, max: usize, stride: usize) -> Result<usize, DecodeError> {
        let n = value as usize;
        if n > max {
            return Err(DecodeError::Limit);
        }
        let size = n.checked_mul(stride).ok_or(DecodeError::Limit)?;
        if size > self.bytes.len().saturating_sub(self.offset) {
            return Err(DecodeError::Truncated);
        }
        Ok(n)
    }
    fn time(&mut self, prev: &mut f32, end: f32) -> Result<f32, DecodeError> {
        let t = self.f()?;
        if t < 0. || t <= *prev || t > end {
            return Err(DecodeError::Invalid);
        }
        *prev = t;
        Ok(t)
    }
    fn primitive(&mut self, end: f32) -> Result<Primitive, DecodeError> {
        let mut h = self.record(ANIMATION_PRIMITIVE_SIZE)?;
        let kind = h.at(ANIMATION_PRIMITIVE_OFFSET_KIND).u()?;
        let tint_slot = h.at(ANIMATION_PRIMITIVE_OFFSET_TINT_SLOT).u()?;
        if kind > 3 || tint_slot > 15 {
            return Err(DecodeError::Invalid);
        }
        let bounds = h.at(ANIMATION_PRIMITIVE_OFFSET_BOUNDS).rect()?;
        let sample_count = self.count(
            h.at(ANIMATION_PRIMITIVE_OFFSET_SAMPLE_COUNT).u()?,
            ANIMATION_MAX_SAMPLES,
            ANIMATION_SAMPLE_SIZE,
        )?;
        let variant_count = self.count(
            h.at(ANIMATION_PRIMITIVE_OFFSET_VARIANT_COUNT).u()?,
            ANIMATION_MAX_VARIANTS,
            ANIMATION_VARIANT_SIZE,
        )?;
        let point_count = self.count(
            h.at(ANIMATION_PRIMITIVE_OFFSET_POINT_COUNT).u()?,
            ANIMATION_MAX_POINTS,
            ANIMATION_POINT_SIZE,
        )?;
        let closed = h.at(ANIMATION_PRIMITIVE_OFFSET_CLOSED).u()?;
        let width_css_px = h.at(ANIMATION_PRIMITIVE_OFFSET_WIDTH_CSS_PX).f()?;
        let radius = h.at(ANIMATION_PRIMITIVE_OFFSET_RADIUS).f()?;
        if sample_count == 0
            || (kind != 3 && radius != 0.)
            || (kind == 3
                && (radius < 0.
                    || radius > bounds[2].min(bounds[3]) / 2.
                    || point_count != 0
                    || variant_count != 0
                    || closed != 0
                    || width_css_px != 0.))
            || closed > 1
            || (kind == 2 && (point_count < 2 || variant_count != 0 || width_css_px <= 0.))
            || (kind < 2
                && (variant_count == 0 || point_count != 0 || closed != 0 || width_css_px != 0.))
        {
            return Err(DecodeError::Invalid);
        }
        let mut samples = Vec::with_capacity(sample_count);
        let mut prev = -1.;
        for _ in 0..sample_count {
            let mut sample = self.record(ANIMATION_SAMPLE_SIZE)?;
            let time_ms = sample
                .at(ANIMATION_SAMPLE_OFFSET_TIME_MS)
                .time(&mut prev, end)?;
            let transform = [
                sample.at(ANIMATION_SAMPLE_OFFSET_A).f()?,
                sample.at(ANIMATION_SAMPLE_OFFSET_B).f()?,
                sample.at(ANIMATION_SAMPLE_OFFSET_C).f()?,
                sample.at(ANIMATION_SAMPLE_OFFSET_D).f()?,
                sample.at(ANIMATION_SAMPLE_OFFSET_E).f()?,
                sample.at(ANIMATION_SAMPLE_OFFSET_F).f()?,
            ];
            let opacity = sample.at(ANIMATION_SAMPLE_OFFSET_OPACITY).f()?;
            if !(0. ..=1.).contains(&opacity) {
                return Err(DecodeError::Invalid);
            }
            samples.push(Sample {
                time_ms,
                transform,
                opacity,
            });
        }
        let mut variants = Vec::with_capacity(variant_count);
        let mut density_prev = 0.;
        for _ in 0..variant_count {
            let mut v = self.record(ANIMATION_VARIANT_SIZE)?;
            let density = v.at(ANIMATION_VARIANT_OFFSET_DENSITY).f()?;
            let asset_id = v.at(ANIMATION_VARIANT_OFFSET_ASSET_ID).u()?;
            let width = v.at(ANIMATION_VARIANT_OFFSET_WIDTH).u()?;
            let height = v.at(ANIMATION_VARIANT_OFFSET_HEIGHT).u()?;
            let padding = v.at(ANIMATION_VARIANT_OFFSET_PADDING).u()?;
            if density <= density_prev
                || asset_id == 0
                || width == 0
                || height == 0
                || u64::from(padding) * 2 >= u64::from(width.min(height))
            {
                return Err(DecodeError::Invalid);
            }
            density_prev = density;
            let count = self.count(
                v.at(ANIMATION_VARIANT_OFFSET_FRAME_COUNT).u()?,
                ANIMATION_MAX_FRAMES,
                ANIMATION_FRAME_SIZE,
            )?;
            if count == 0 {
                return Err(DecodeError::Invalid);
            }
            let mut frames = Vec::with_capacity(count);
            let mut prev = -1.;
            for _ in 0..count {
                let mut frame = self.record(ANIMATION_FRAME_SIZE)?;
                let time_ms = frame
                    .at(ANIMATION_FRAME_OFFSET_TIME_MS)
                    .time(&mut prev, end)?;
                let rect = frame.at(ANIMATION_FRAME_OFFSET_RECT).rect()?;
                if rect[0] < 0.
                    || rect[1] < 0.
                    || rect[2] <= 0.
                    || rect[3] <= 0.
                    || f64::from(rect[0]) + f64::from(rect[2]) > f64::from(width)
                    || f64::from(rect[1]) + f64::from(rect[3]) > f64::from(height)
                {
                    return Err(DecodeError::Invalid);
                }
                frames.push(ImageFrame { time_ms, rect });
            }
            variants.push(ImageVariant {
                density,
                asset_id,
                width,
                height,
                padding,
                frames,
            });
        }
        let mut points = Vec::with_capacity(point_count);
        for _ in 0..point_count {
            let mut point = self.record(ANIMATION_POINT_SIZE)?;
            points.push([
                point.at(ANIMATION_POINT_OFFSET_X).f()?,
                point.at(ANIMATION_POINT_OFFSET_Y).f()?,
            ]);
        }
        Ok(Primitive {
            kind,
            tint_slot,
            bounds,
            samples: samples.into(),
            variants,
            points,
            closed: closed != 0,
            width_css_px,
            radius,
        })
    }
}

#[cfg(not(feature = "blood"))]
pub fn decode_animation_clip(bytes: &[u8]) -> Result<AnimationClip, DecodeError> {
    if bytes.len() > ANIMATION_MAX_BYTES {
        return Err(DecodeError::Limit);
    }
    let mut r = Reader { bytes, offset: 0 };
    let mut h = r.record(ANIMATION_HEADER_SIZE)?;
    if h.at(ANIMATION_HEADER_OFFSET_MAGIC).u()? != ANIMATION_MAGIC {
        return Err(DecodeError::Invalid);
    }
    if h.at(ANIMATION_HEADER_OFFSET_VERSION).u()? != ANIMATION_VERSION {
        return Err(DecodeError::Version);
    }
    if h.at(ANIMATION_HEADER_OFFSET_BYTE_LENGTH).u()? as usize != bytes.len() {
        return Err(DecodeError::Truncated);
    }
    let duration_ms = h.at(ANIMATION_HEADER_OFFSET_DURATION_MS).f()?;
    let intro_duration_ms = h.at(ANIMATION_HEADER_OFFSET_INTRO_DURATION_MS).f()?;
    let flags = h.at(ANIMATION_HEADER_OFFSET_FLAGS).u()?;
    let end = duration_ms + intro_duration_ms;
    if duration_ms <= 0.
        || intro_duration_ms < 0.
        || !end.is_finite()
        || flags & !7 != 0
        || (flags & 1 == 0 && intro_duration_ms != 0.)
    {
        return Err(DecodeError::Invalid);
    }
    let bounds = h.at(ANIMATION_HEADER_OFFSET_BOUNDS).rect()?;
    let clip_rect = h.at(ANIMATION_HEADER_OFFSET_CLIP).rect()?;
    let count = r.count(
        h.at(ANIMATION_HEADER_OFFSET_PRIMITIVE_COUNT).u()?,
        ANIMATION_MAX_PRIMITIVES,
        ANIMATION_PRIMITIVE_SIZE,
    )?;
    let reduced_count = r.count(
        h.at(ANIMATION_HEADER_OFFSET_REDUCED_PRIMITIVE_COUNT).u()?,
        ANIMATION_MAX_PRIMITIVES,
        ANIMATION_PRIMITIVE_SIZE,
    )?;
    let mut primitives = Vec::with_capacity(count);
    let mut reduced_primitives = Vec::with_capacity(reduced_count);
    for _ in 0..count {
        primitives.push(r.primitive(end)?);
    }
    for _ in 0..reduced_count {
        reduced_primitives.push(r.primitive(end)?);
    }
    if r.offset != bytes.len() {
        return Err(DecodeError::Invalid);
    }
    Ok(AnimationClip {
        duration_ms,
        intro_duration_ms,
        looping: flags & 1 != 0,
        screen_space: flags & 2 != 0,
        bounds,
        clip: (flags & 4 != 0).then_some(clip_rect),
        primitives,
        reduced_primitives,
    })
}

#[cfg(feature = "blood")]
pub fn decode_animation_clip(bytes: &[u8]) -> Result<AnimationClip, DecodeError> {
    blood_decode::decode_animation_clip(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;
    const FIXTURE: &[u8] = include_bytes!("../../../tests/fixtures/animations/clip.bin");
    #[test]
    fn generic_fill_radius_and_reduced_pose_are_versioned_and_bounded() {
        let bytes = include_bytes!("../../../tests/fixtures/animations/fill.bin");
        let clip = decode_animation_clip(bytes).unwrap();
        assert_eq!(clip.primitives[0].kind, 3);
        assert_eq!(clip.primitives[0].radius, 0.5);
        assert_eq!(clip.reduced_primitives[0].samples.frames[0].opacity, 0.4);
        for value in [-1., f32::NAN, 2.] {
            let mut invalid = bytes.to_vec();
            let offset = ANIMATION_HEADER_SIZE + ANIMATION_PRIMITIVE_OFFSET_RADIUS;
            invalid[offset..offset + 4].copy_from_slice(&value.to_le_bytes());
            assert!(decode_animation_clip(&invalid).is_err());
        }
    }
    #[test]
    fn shared_fixture_round_trip() {
        let clip = decode_animation_clip(FIXTURE).unwrap();
        assert_eq!(clip.duration_ms, 650.0);
        assert_eq!(clip.intro_duration_ms, 650.0);
        assert!(clip.looping && clip.screen_space);
        let variant = &clip.primitives[0].variants[0];
        assert_eq!(
            (variant.asset_id, variant.width, variant.height),
            (7, 32, 32)
        );
        assert_eq!(variant.frames[0].rect, [2., 2., 16., 16.]);
        assert!(clip.reduced_primitives.is_empty());
    }
    #[test]
    fn rejects_every_truncation_and_trailing_bytes() {
        for len in 0..FIXTURE.len() {
            assert!(decode_animation_clip(&FIXTURE[..len]).is_err(), "{len}");
        }
        let mut bytes = FIXTURE.to_vec();
        bytes.push(0);
        assert!(decode_animation_clip(&bytes).is_err());
    }
    #[test]
    fn rejects_version_nonfinite_overflow_and_invalid_rect() {
        for (offset, value) in [
            (4, ANIMATION_VERSION + 1),
            (12, f32::NAN.to_bits()),
            (56, u32::MAX),
            (116, f32::INFINITY.to_bits()),
            (176, (-1f32).to_bits()),
        ] {
            let mut bytes = FIXTURE.to_vec();
            bytes[offset..offset + 4].copy_from_slice(&value.to_le_bytes());
            assert!(decode_animation_clip(&bytes).is_err(), "offset {offset}");
        }
    }
}
