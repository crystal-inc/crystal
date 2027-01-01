//! World→device projection shared by every chrome draw pass. The SAME mapping
//! `blit_visible` uses for content, so the chrome lands exactly on the painted
//! pixels (no drift).

use crate::render::Viewport;
use crate::scene::chrome_state::{ChromeBox, ChromeContourVertex};
use skia_safe::{Canvas, Paint, Path, PathBuilder};

/// Project a WORLD point to SCREEN DEVICE px using the SAME mapping
/// `blit_visible` uses for content: `device = (world + pan) * factor`, where
/// `factor = scale × dpr`. Identical projection ⇒ the chrome lands exactly on the
/// painted pixels (no drift).
#[inline]
#[cfg(not(feature = "blood"))]
pub(super) fn world_to_device(wx: f32, wy: f32, vp: &Viewport) -> (f32, f32) {
    let factor = vp.factor();
    ((wx + vp.tx) * factor, (wy + vp.ty) * factor)
}

/// Map a box-centred local offset through the same rotation + shear as chrome
/// outlines and inset controls.
#[cfg(not(feature = "blood"))]
pub(super) fn box_centered_to_world(b: &ChromeBox, ox: f32, oy: f32) -> (f32, f32) {
    let cx = b.x + b.w * 0.5;
    let cy = b.y + b.h * 0.5;
    let (sin, cos) = b.rotation.sin_cos();
    let (sin_k, cos_k) = b.skew.sin_cos();
    // K first (the Y axis tilts off perpendicular), then R.
    let sx = ox + oy * sin_k;
    let sy = oy * cos_k;
    (cx + sx * cos - sy * sin, cy + sx * sin + sy * cos)
}

/// The four corners of a world box, projected to device px, in TL/TR/BR/BL
/// order. Rotation and shear are applied about the box center in WORLD space
/// BEFORE projection (GATE 7's approach) so the outline is tight.
///
/// The shear is the SAME factor the body's local matrix carries (the D10
/// `R(rotation)·K(skew)` pair; see `render/transform.rs`): X stays
/// `(cos θ, sin θ)` and Y becomes `(cos(θ + 90° − s), sin(θ + 90° − s))`, both
/// unit vectors, so `w`/`h` remain the parallelogram's SIDE LENGTHS. Applying
/// the shear here rather than pre-baking corners on the wire is what keeps the
/// chrome record the same five numbers the engine's transform holds.
///
/// `skew == 0` is the exact identity (`sin 0`/`cos 0` are exactly `0`/`1`), so
/// an unsheared box maps bit-for-bit to what it did before the field existed.
#[cfg(not(feature = "blood"))]
pub(super) fn device_corners(b: &ChromeBox, vp: &Viewport) -> [(f32, f32); 4] {
    let cx = b.x + b.w * 0.5;
    let cy = b.y + b.h * 0.5;
    let map = |px: f32, py: f32| -> (f32, f32) {
        let ox = px - cx;
        let oy = py - cy;
        box_centered_to_world(b, ox, oy)
    };
    let tl = map(b.x, b.y);
    let tr = map(b.x + b.w, b.y);
    let br = map(b.x + b.w, b.y + b.h);
    let bl = map(b.x, b.y + b.h);
    [
        world_to_device(tl.0, tl.1, vp),
        world_to_device(tr.0, tr.1, vp),
        world_to_device(br.0, br.1, vp),
        world_to_device(bl.0, bl.1, vp),
    ]
}

/// Stroke a closed quad through the four device corners as a polyline (stays a
/// tight outline even when the box is rotated).
pub(super) fn stroke_corner_quad(canvas: &Canvas, corners: &[(f32, f32); 4], paint: &Paint) {
    let [tl, tr, br, bl] = *corners;
    for ((x0, y0), (x1, y1)) in [(tl, tr), (tr, br), (br, bl), (bl, tl)] {
        canvas.draw_line((x0, y0), (x1, y1), paint);
    }
}

/// Build the device-space path for a world-space chrome CONTOUR.
///
/// Rings are the runs between `starts_sub_path` marks (the first vertex always
/// opens one, whatever its flag says, so a malformed buffer still yields a
/// well-formed path). Each ring is walked segment by segment and CLOSED: the
/// wrap-around edge from the last anchor back to the first is drawn like any
/// other, which is what the region the hit test measures does too.
///
/// A segment is a cubic when either of its endpoints carries a handle, and a
/// straight line otherwise. An absent handle stands at its own anchor, the
/// same degenerate cubic the engine's contour walk uses, so the two agree
/// segment for segment. Control points are projected individually, which is
/// exact: the projection is affine, and an affine maps a cubic to a cubic.
///
/// A ring of one vertex is skipped. It encloses nothing and a stroked
/// zero-length contour paints nothing under the default butt cap, so drawing it
/// would only add a moveTo the rasterizer has to walk.
pub(super) fn contour_device_path(vertices: &[ChromeContourVertex], vp: &Viewport) -> Path {
    let mut pb = PathBuilder::new();
    append_contour_device_path(&mut pb, vertices, vp);
    pb.detach()
}

#[cfg(not(feature = "blood"))]
pub(super) fn append_contour_device_path(
    pb: &mut PathBuilder,
    vertices: &[ChromeContourVertex],
    vp: &Viewport,
) {
    let device = |x: f32, y: f32| world_to_device(x, y, vp);

    let mut start = 0usize;
    while start < vertices.len() {
        let mut end = start + 1;
        while end < vertices.len() && !vertices[end].starts_sub_path {
            end += 1;
        }
        let ring = &vertices[start..end];
        start = end;
        if ring.len() < 2 {
            continue;
        }

        let first = ring[0];
        pb.move_to(device(first.ax, first.ay));
        for (index, from) in ring.iter().enumerate() {
            let to = ring[(index + 1) % ring.len()];
            let anchor = device(to.ax, to.ay);
            if from.has_out || to.has_in {
                let c1 = if from.has_out {
                    device(from.out_x, from.out_y)
                } else {
                    device(from.ax, from.ay)
                };
                let c2 = if to.has_in {
                    device(to.in_x, to.in_y)
                } else {
                    device(to.ax, to.ay)
                };
                pb.cubic_to(c1, c2, anchor);
            } else {
                pb.line_to(anchor);
            }
        }
        pb.close();
    }
}

#[cfg(feature = "blood")]
#[repr(C)]
#[derive(Clone, Copy, Default)]
struct BloodChromePoint {
    x: f32,
    y: f32,
}

#[cfg(feature = "blood")]
#[repr(C)]
pub(super) struct BloodChromeView {
    tx: f32,
    ty: f32,
    factor: f32,
}

#[cfg(feature = "blood")]
impl From<&Viewport> for BloodChromeView {
    fn from(vp: &Viewport) -> Self {
        Self {
            tx: vp.tx,
            ty: vp.ty,
            factor: vp.factor(),
        }
    }
}

#[cfg(feature = "blood")]
#[repr(C)]
pub(super) struct BloodChromeBox {
    x: f32,
    y: f32,
    w: f32,
    h: f32,
    rotation: f32,
    skew: f32,
}

#[cfg(feature = "blood")]
impl From<&ChromeBox> for BloodChromeBox {
    fn from(b: &ChromeBox) -> Self {
        Self {
            x: b.x,
            y: b.y,
            w: b.w,
            h: b.h,
            rotation: b.rotation,
            skew: b.skew,
        }
    }
}

#[cfg(feature = "blood")]
#[repr(C)]
struct BloodChromeVertex {
    ax: f32,
    ay: f32,
    in_x: f32,
    in_y: f32,
    out_x: f32,
    out_y: f32,
    has_in: bool,
    has_out: bool,
    starts_subpath: bool,
}

#[cfg(feature = "blood")]
unsafe extern "C" {
    fn crystal_paint_chrome_point(x: f32, y: f32, view: *const BloodChromeView)
        -> BloodChromePoint;
    fn crystal_paint_chrome_centered_to_world(
        bounds: *const BloodChromeBox,
        ox: f32,
        oy: f32,
    ) -> BloodChromePoint;
    fn crystal_paint_chrome_corners(
        bounds: *const BloodChromeBox,
        view: *const BloodChromeView,
        result: *mut BloodChromePoint,
        result_len: usize,
    );
    fn crystal_paint_chrome_contour(
        vertices: *const BloodChromeVertex,
        vertices_len: usize,
        view: *const BloodChromeView,
        context: u64,
    );
}

#[cfg(feature = "blood")]
pub(super) fn world_to_device(wx: f32, wy: f32, vp: &Viewport) -> (f32, f32) {
    // SAFETY: the view is initialized and lent read-only for the call.
    let p = crate::blood::checked(|| unsafe { crystal_paint_chrome_point(wx, wy, &vp.into()) });
    (p.x, p.y)
}

#[cfg(feature = "blood")]
pub(super) fn box_centered_to_world(b: &ChromeBox, ox: f32, oy: f32) -> (f32, f32) {
    // SAFETY: the bounds are initialized and lent read-only for the call.
    let p = crate::blood::checked(|| unsafe {
        crystal_paint_chrome_centered_to_world(&b.into(), ox, oy)
    });
    (p.x, p.y)
}

#[cfg(feature = "blood")]
pub(super) fn device_corners(b: &ChromeBox, vp: &Viewport) -> [(f32, f32); 4] {
    let mut result = [BloodChromePoint::default(); 4];
    // SAFETY: inputs and output are initialized, live and disjoint.
    crate::blood::checked(|| unsafe {
        crystal_paint_chrome_corners(&b.into(), &vp.into(), result.as_mut_ptr(), result.len())
    });
    result.map(|p| (p.x, p.y))
}

#[cfg(feature = "blood")]
pub(super) fn append_contour_device_path(
    pb: &mut PathBuilder,
    vertices: &[ChromeContourVertex],
    vp: &Viewport,
) {
    let vertices: Vec<_> = vertices
        .iter()
        .map(|v| BloodChromeVertex {
            ax: v.ax,
            ay: v.ay,
            in_x: v.in_x,
            in_y: v.in_y,
            out_x: v.out_x,
            out_y: v.out_y,
            has_in: v.has_in,
            has_out: v.has_out,
            starts_subpath: v.starts_sub_path,
        })
        .collect();
    let context = (pb as *mut PathBuilder) as u64;
    // SAFETY: vertices spans its length, the view is live, and the callback context is exclusive.
    crate::blood::checked(|| unsafe {
        crystal_paint_chrome_contour(vertices.as_ptr(), vertices.len(), &vp.into(), context)
    });
}
