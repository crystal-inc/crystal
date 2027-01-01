//! Value-only bindings for animation tracks. Rust owns the samples and their
//! registrations; Blood samples the borrowed records on the current clock.
use super::{ImageFrame, Sample};

unsafe extern "C" {
    fn crystal_animation_sample(frames: *const Sample, len: usize, time: f32, out: *mut Sample);
    fn crystal_animation_atlas_rects(
        frames: *const ImageFrame,
        len: usize,
        time: f32,
        bounds: *const [f32; 4],
        padding: u32,
        source: *mut [f32; 4],
        destination: *mut [f32; 4],
    );
    fn crystal_animation_visibility_samples(
        frames: *const Sample,
        len: usize,
        first: *mut usize,
    ) -> usize;
    fn crystal_animation_elapsed(accepted: f64, elapsed: f64, now: f64) -> f64;
    fn crystal_animation_phase(looping: bool, intro_ms: f32, duration_ms: f32, elapsed: f64)
        -> f32;
    fn crystal_animation_timeline_moving(
        looping: bool,
        intro: f32,
        duration: f32,
        elapsed: f64,
    ) -> bool;
    fn crystal_animation_placement_sample(
        from: *const [f32; 8],
        to: *const [f32; 8],
        elapsed: f64,
        start: f64,
        duration: f64,
        out: *mut [f32; 8],
    ) -> bool;
    fn crystal_animation_tint_sample(
        tint: u32,
        cubic: bool,
        elapsed: f64,
        start: f64,
        duration: f64,
        opacity: f64,
    ) -> u32;
    fn crystal_animation_growth_sample(
        from: f64,
        to: f64,
        start: f64,
        duration: f64,
        now: f64,
    ) -> f64;
    fn crystal_animation_growth_quad(target: *const [f64; 8], fraction: f64, out: *mut [f32; 8]);
    fn crystal_animation_track_retarget(
        start: f64,
        duration: f64,
        elapsed: f64,
        duration_left: *mut f64,
    ) -> bool;
}

pub(super) fn sample(frames: &[Sample], time: f32) -> Sample {
    let mut out = Sample {
        time_ms: 0.,
        transform: [0.; 6],
        opacity: 0.,
    };
    crate::blood::checked(|| unsafe {
        crystal_animation_sample(frames.as_ptr(), frames.len(), time, &mut out)
    });
    out
}

pub(super) fn atlas_rects(
    frames: &[ImageFrame],
    time: f32,
    bounds: &[f32; 4],
    padding: u32,
) -> ([f32; 4], [f32; 4]) {
    let mut source = [0.; 4];
    let mut destination = [0.; 4];
    crate::blood::checked(|| unsafe {
        crystal_animation_atlas_rects(
            frames.as_ptr(),
            frames.len(),
            time,
            bounds,
            padding,
            &mut source,
            &mut destination,
        )
    });
    (source, destination)
}

pub(super) fn visible_range(frames: &[Sample]) -> std::ops::Range<usize> {
    let mut start = 0;
    let end = crate::blood::checked(|| unsafe {
        crystal_animation_visibility_samples(frames.as_ptr(), frames.len(), &mut start)
    });
    start..end
}

pub(super) fn elapsed(accepted: f64, elapsed: f64, now: f64) -> f64 {
    crate::blood::checked(|| unsafe { crystal_animation_elapsed(accepted, elapsed, now) })
}

pub(super) fn phase(looping: bool, intro: f32, duration: f32, elapsed: f64) -> f32 {
    crate::blood::checked(|| unsafe { crystal_animation_phase(looping, intro, duration, elapsed) })
}

pub(super) fn moving(looping: bool, intro: f32, duration: f32, elapsed: f64) -> bool {
    crate::blood::checked(|| unsafe {
        crystal_animation_timeline_moving(looping, intro, duration, elapsed)
    })
}

pub(super) fn placement(
    from: &[f32; 8],
    to: &[f32; 8],
    elapsed: f64,
    start: f64,
    duration: f64,
) -> Option<[f32; 8]> {
    let mut out = [0.; 8];
    let active = crate::blood::checked(|| unsafe {
        crystal_animation_placement_sample(from, to, elapsed, start, duration, &mut out)
    });
    active.then_some(out)
}

pub(super) fn tint(
    tint: u32,
    cubic: bool,
    elapsed: f64,
    start: f64,
    duration: f64,
    opacity: f64,
) -> u32 {
    crate::blood::checked(|| unsafe {
        crystal_animation_tint_sample(tint, cubic, elapsed, start, duration, opacity)
    })
}

pub(super) fn growth(from: f64, to: f64, start: f64, duration: f64, now: f64) -> f64 {
    crate::blood::checked(|| unsafe {
        crystal_animation_growth_sample(from, to, start, duration, now)
    })
}

pub(super) fn growth_quad(target: &[f64; 8], fraction: f64) -> [f32; 8] {
    let mut out = [0.; 8];
    crate::blood::checked(|| unsafe { crystal_animation_growth_quad(target, fraction, &mut out) });
    out
}

pub(super) fn retarget(start: f64, duration: f64, elapsed: f64) -> Option<f64> {
    let mut left = 0.;
    let active = crate::blood::checked(|| unsafe {
        crystal_animation_track_retarget(start, duration, elapsed, &mut left)
    });
    active.then_some(left)
}
