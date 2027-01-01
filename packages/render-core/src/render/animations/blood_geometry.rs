//! Borrowed geometry inputs for the Blood animation compositor. Skia draws
//! the returned placements and clips through its ordinary canvas API.
use skia_safe::Point;

use super::{follow::NodeBox, player::Placement, ImageVariant, Primitive, Sample};
use crate::{blood::CallbackHost, render::Viewport};

type Affine = [f32; 6];
type Quad = [[f32; 2]; 4];

#[repr(C)]
struct View {
    tx: f32,
    ty: f32,
    factor: f32,
    dpr: f32,
    width: f32,
    height: f32,
}

impl From<&Viewport> for View {
    fn from(vp: &Viewport) -> Self {
        Self {
            tx: vp.tx,
            ty: vp.ty,
            factor: vp.factor(),
            dpr: vp.dpr,
            width: vp.surface_w,
            height: vp.surface_h,
        }
    }
}

#[repr(C)]
struct Stroke {
    enabled: bool,
    closed: bool,
    width: f32,
}

impl From<&Primitive> for Stroke {
    fn from(p: &Primitive) -> Self {
        Self {
            enabled: p.kind == 2,
            closed: p.closed,
            width: p.width_css_px,
        }
    }
}

unsafe extern "C" {
    fn crystal_animation_compose(a: *const Affine, b: *const Affine, out: *mut Affine);
    fn crystal_animation_placement(
        world: bool,
        pose: *const [f32; 8],
        bounds: *const [f32; 4],
        vp: *const View,
        out: *mut Affine,
    );
    fn crystal_animation_atlas_split(handle: u64, count: u64, m: *const Affine) -> u64;
    fn crystal_animation_project_rect(rect: *const [f32; 4], m: *const Affine, out: *mut Quad);
    fn crystal_animation_bounds_visible(
        rect: *const [f32; 4],
        from: *const Affine,
        to: *const Affine,
        sweep: bool,
        vp: *const View,
    ) -> bool;
    fn crystal_animation_primitive_visible(
        bounds: *const [f32; 4],
        points: *const [f32; 2],
        points_len: usize,
        stroke: *const Stroke,
        m: *const Affine,
        vp: *const View,
        clip: *const Quad,
        has_clip: bool,
    ) -> bool;
    fn crystal_animation_track_visible(
        bounds: *const [f32; 4],
        points: *const [f32; 2],
        points_len: usize,
        stroke: *const Stroke,
        frames: *const Sample,
        frames_len: usize,
        from: *const Affine,
        to: *const Affine,
        sweep: bool,
        vp: *const View,
        clip: *const Quad,
        has_clip: bool,
    ) -> bool;
    fn crystal_animation_follow_delta(
        from: *const NodeBox,
        to: *const NodeBox,
        out: *mut Affine,
    ) -> bool;
    fn crystal_animation_follow_quad(
        delta: *const Affine,
        pose: *const [f32; 8],
        out: *mut [f32; 8],
    );
    fn crystal_animation_unfollow_quad(
        delta: *const Affine,
        pose: *const [f32; 8],
        out: *mut [f32; 8],
    ) -> bool;
}

pub(super) fn compose(a: Affine, b: Affine) -> Affine {
    let mut out = [0.; 6];
    crate::blood::checked(|| unsafe { crystal_animation_compose(&a, &b, &mut out) });
    out
}

pub(super) fn placement(p: &Placement, bounds: [f32; 4], vp: &Viewport) -> Affine {
    let (world, pose) = match p {
        Placement::World(pose) => (true, *pose),
        Placement::Screen {
            anchor,
            offset,
            size,
            rotation,
        } => {
            let (sine, cosine) = rotation.sin_cos();
            (
                false,
                [
                    anchor[0], anchor[1], offset[0], offset[1], size[0], size[1], sine, cosine,
                ],
            )
        }
    };
    let mut out = [0.; 6];
    crate::blood::checked(|| unsafe {
        crystal_animation_placement(world, &pose, &bounds, &vp.into(), &mut out)
    });
    out
}

pub(super) fn atlas_split(variants: &[ImageVariant], m: &Affine) -> usize {
    let mut host = CallbackHost::new(variants);
    let handle = std::ptr::from_mut(&mut host).expose_provenance() as u64;
    // SAFETY: the density export reads this slice only during the call.
    let split = crate::blood::checked(|| unsafe {
        crystal_animation_atlas_split(handle, variants.len() as u64, m)
    });
    host.finish();
    split as usize
}

#[unsafe(no_mangle)]
unsafe extern "C" fn crystal_animation_atlas_density(handle: u64, index: u64) -> f32 {
    // SAFETY: the caller keeps the slice alive and accesses indices below its length.
    let host = unsafe {
        &mut *std::ptr::with_exposed_provenance_mut::<CallbackHost<&[ImageVariant]>>(
            handle as usize,
        )
    };
    host.invoke(|variants| variants[index as usize].density)
}

pub(super) fn projected_bounds(rect: [f32; 4], m: Affine) -> [Point; 4] {
    let mut out = [[0.; 2]; 4];
    crate::blood::checked(|| unsafe { crystal_animation_project_rect(&rect, &m, &mut out) });
    out.map(|[x, y]| Point::new(x, y))
}

pub(super) fn bounds_visible(
    rect: [f32; 4],
    from: Affine,
    to: Option<Affine>,
    vp: &Viewport,
) -> bool {
    crate::blood::checked(|| unsafe {
        crystal_animation_bounds_visible(
            &rect,
            &from,
            &to.unwrap_or(from),
            to.is_some(),
            &vp.into(),
        )
    })
}

fn quad(clip: Option<&[Point; 4]>) -> Quad {
    clip.map_or([[0.; 2]; 4], |points| points.map(|p| [p.x, p.y]))
}

pub(super) fn visible(p: &Primitive, m: Affine, vp: &Viewport, clip: Option<&[Point; 4]>) -> bool {
    crate::blood::checked(|| unsafe {
        crystal_animation_primitive_visible(
            &p.bounds,
            p.points.as_ptr(),
            p.points.len(),
            &p.into(),
            &m,
            &vp.into(),
            &quad(clip),
            clip.is_some(),
        )
    })
}

pub(super) fn track_visible(
    p: &Primitive,
    from: Affine,
    to: Option<Affine>,
    vp: &Viewport,
    clip: Option<&[Point; 4]>,
) -> bool {
    let frames = &p.samples.frames[p.samples.visibility.clone()];
    crate::blood::checked(|| unsafe {
        crystal_animation_track_visible(
            &p.bounds,
            p.points.as_ptr(),
            p.points.len(),
            &p.into(),
            frames.as_ptr(),
            frames.len(),
            &from,
            &to.unwrap_or(from),
            to.is_some(),
            &vp.into(),
            &quad(clip),
            clip.is_some(),
        )
    })
}

pub(super) fn follow_delta(from: &NodeBox, to: &NodeBox) -> Option<Affine> {
    let mut out = [0.; 6];
    let moved =
        crate::blood::checked(|| unsafe { crystal_animation_follow_delta(from, to, &mut out) });
    moved.then_some(out)
}

pub(super) fn follow_quad(delta: &Affine, pose: &[f32; 8]) -> [f32; 8] {
    let mut out = [0.; 8];
    crate::blood::checked(|| unsafe { crystal_animation_follow_quad(delta, pose, &mut out) });
    out
}

pub(super) fn unfollow_quad(delta: &Affine, pose: &[f32; 8]) -> Option<[f32; 8]> {
    let mut out = [0.; 8];
    let valid =
        crate::blood::checked(|| unsafe { crystal_animation_unfollow_quad(delta, pose, &mut out) });
    valid.then_some(out)
}
