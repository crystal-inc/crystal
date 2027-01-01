//! Assemble the clip graph from the Blood decoder's call-local record stream.
use super::super::{AnimationClip, ImageFrame, ImageVariant, Primitive, Sample};
use super::DecodeError;
use crate::blood::CallbackHost;
use crate::delta::generated_layout_v2::*;

// The Blood parser implements version 2's record layouts. A new schema
// version must explicitly update or coexist with this decoder.
const _: () = {
    assert!(ANIMATION_VERSION == 2);
    assert!(ANIMATION_HEADER_SIZE == 64);
    assert!(ANIMATION_PRIMITIVE_SIZE == 48);
    assert!(ANIMATION_SAMPLE_SIZE == 32);
    assert!(ANIMATION_VARIANT_SIZE == 24);
    assert!(ANIMATION_FRAME_SIZE == 20);
    assert!(ANIMATION_POINT_SIZE == 8);
};

#[repr(C)]
struct WireLimits {
    bytes: usize,
    primitives: usize,
    variants: usize,
    samples: usize,
    frames: usize,
    points: usize,
    magic: u32,
    version: u32,
}

const LIMITS: WireLimits = WireLimits {
    bytes: ANIMATION_MAX_BYTES,
    primitives: ANIMATION_MAX_PRIMITIVES,
    variants: ANIMATION_MAX_VARIANTS,
    samples: ANIMATION_MAX_SAMPLES,
    frames: ANIMATION_MAX_FRAMES,
    points: ANIMATION_MAX_POINTS,
    magic: ANIMATION_MAGIC,
    version: ANIMATION_VERSION,
};

#[derive(Default)]
#[repr(C)]
struct WireClip {
    bounds: [f32; 4],
    clip: [f32; 4],
    duration: f32,
    intro: f32,
    flags: u32,
    primitives: u32,
}

#[derive(Clone, Copy)]
#[repr(C)]
struct WirePrimitive {
    bounds: [f32; 4],
    kind: u32,
    tint_slot: u32,
    width: f32,
    radius: f32,
    closed: bool,
}

#[repr(C)]
struct WireVariant {
    density: f32,
    asset_id: u32,
    width: u32,
    height: u32,
    padding: u32,
}

struct PrimitiveDraft {
    head: WirePrimitive,
    samples: Vec<Sample>,
    variants: Vec<ImageVariant>,
    points: Vec<[f32; 2]>,
}

impl From<PrimitiveDraft> for Primitive {
    fn from(draft: PrimitiveDraft) -> Primitive {
        Primitive {
            kind: draft.head.kind,
            tint_slot: draft.head.tint_slot,
            bounds: draft.head.bounds,
            width_css_px: draft.head.width,
            radius: draft.head.radius,
            closed: draft.head.closed,
            samples: draft.samples.into(),
            variants: draft.variants,
            points: draft.points,
        }
    }
}

unsafe extern "C" {
    fn crystal_animation_decode_clip(
        bytes: *const u8,
        len: usize,
        limits: *const WireLimits,
        handle: u64,
        out: *mut WireClip,
    ) -> u8;
}

pub(in super::super) fn decode_animation_clip(bytes: &[u8]) -> Result<AnimationClip, DecodeError> {
    let mut drafts = CallbackHost::new(Vec::<PrimitiveDraft>::new());
    let handle = std::ptr::from_mut(&mut drafts).expose_provenance() as u64;
    let mut header = WireClip::default();
    // SAFETY: the parser borrows the payload and calls the sink only during
    // this export. Partial drafts are discarded on every decode failure.
    let status = crate::blood::checked(|| unsafe {
        crystal_animation_decode_clip(bytes.as_ptr(), bytes.len(), &LIMITS, handle, &mut header)
    });
    let drafts = drafts.finish();
    match status {
        0 => {}
        1 => return Err(DecodeError::Truncated),
        2 => return Err(DecodeError::Version),
        3 => return Err(DecodeError::Invalid),
        4 => return Err(DecodeError::Limit),
        other => unreachable!("invalid animation decoder status {other}"),
    }
    let mut primitives: Vec<Primitive> = drafts.into_iter().map(Primitive::from).collect();
    let reduced_primitives = primitives.split_off(header.primitives as usize);
    Ok(AnimationClip {
        duration_ms: header.duration,
        intro_duration_ms: header.intro,
        looping: header.flags & 1 != 0,
        screen_space: header.flags & 2 != 0,
        bounds: header.bounds,
        clip: (header.flags & 4 != 0).then_some(header.clip),
        primitives,
        reduced_primitives,
    })
}

// Each callback is called on the same thread while the decoder has this
// exclusive pointer. The parser begins a primitive and variant before
// emitting its corresponding children.
unsafe fn drafts<'a>(handle: u64) -> &'a mut CallbackHost<Vec<PrimitiveDraft>> {
    unsafe { &mut *std::ptr::with_exposed_provenance_mut(handle as usize) }
}

#[unsafe(no_mangle)]
unsafe extern "C" fn crystal_animation_receive_primitive(
    handle: u64,
    primitive: *const WirePrimitive,
) {
    unsafe { drafts(handle) }.invoke(|drafts| {
        drafts.push(PrimitiveDraft {
            head: unsafe { *primitive },
            samples: Vec::new(),
            variants: Vec::new(),
            points: Vec::new(),
        });
    });
}

#[unsafe(no_mangle)]
unsafe extern "C" fn crystal_animation_receive_sample(handle: u64, sample: *const Sample) {
    unsafe { drafts(handle) }.invoke(|drafts| {
        drafts
            .last_mut()
            .expect("began primitive")
            .samples
            .push(unsafe { (*sample).clone() });
    });
}

#[unsafe(no_mangle)]
unsafe extern "C" fn crystal_animation_receive_variant(handle: u64, variant: *const WireVariant) {
    unsafe { drafts(handle) }.invoke(|drafts| {
        let variant = unsafe { &*variant };
        drafts
            .last_mut()
            .expect("began primitive")
            .variants
            .push(ImageVariant {
                density: variant.density,
                asset_id: variant.asset_id,
                width: variant.width,
                height: variant.height,
                padding: variant.padding,
                frames: Vec::new(),
            });
    });
}

#[unsafe(no_mangle)]
unsafe extern "C" fn crystal_animation_receive_frame(handle: u64, frame: *const ImageFrame) {
    unsafe { drafts(handle) }.invoke(|drafts| {
        drafts
            .last_mut()
            .expect("began primitive")
            .variants
            .last_mut()
            .expect("began variant")
            .frames
            .push(unsafe { (*frame).clone() });
    });
}

#[unsafe(no_mangle)]
unsafe extern "C" fn crystal_animation_receive_point(handle: u64, x: f32, y: f32) {
    unsafe { drafts(handle) }.invoke(|drafts| {
        drafts
            .last_mut()
            .expect("began primitive")
            .points
            .push([x, y]);
    });
}
