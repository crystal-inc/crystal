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
pub(super) fn world_to_device(wx: f32, wy: f32, vp: &Viewport) -> (f32, f32) {
    let factor = vp.factor();
    ((wx + vp.tx) * factor, (wy + vp.ty) * factor)
}

/// Map a box-centred local offset through the same rotation + shear as chrome
/// outlines and inset controls.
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
/// `R(rotation)·K(skew)` pair — see `render/transform.rs`): X stays
/// `(cos θ, sin θ)` and Y becomes `(cos(θ + 90° − s), sin(θ + 90° − s))`, both
/// unit vectors, so `w`/`h` remain the parallelogram's SIDE LENGTHS. Applying
/// the shear here rather than pre-baking corners on the wire is what keeps the
/// chrome record the same five numbers the engine's transform holds.
///
/// `skew == 0` is the exact identity (`sin 0`/`cos 0` are exactly `0`/`1`), so
/// an unsheared box maps bit-for-bit to what it did before the field existed.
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
/// straight line otherwise. An absent handle stands at its own anchor — the
/// same degenerate cubic the engine's contour walk uses — so the two agree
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
