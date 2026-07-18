//! World→device projection shared by every chrome draw pass. The SAME mapping
//! `blit_visible` uses for content, so the chrome lands exactly on the painted
//! pixels (no drift).

use crate::render::Viewport;
use crate::scene::chrome_state::ChromeBox;
use skia_safe::{Canvas, Paint};

/// Project a WORLD point to SCREEN DEVICE px using the SAME mapping
/// `blit_visible` uses for content: `device = (world + pan) * factor`, where
/// `factor = scale × dpr`. Identical projection ⇒ the chrome lands exactly on the
/// painted pixels (no drift).
#[inline]
pub(super) fn world_to_device(wx: f32, wy: f32, vp: &Viewport) -> (f32, f32) {
    let factor = vp.factor();
    ((wx + vp.tx) * factor, (wy + vp.ty) * factor)
}

/// The four corners of a rotated world box, projected to device px, in
/// TL/TR/BR/BL order. Rotation is about the box center, applied in WORLD space
/// BEFORE projection (GATE 7's approach) so a rotated box gets a tight outline.
pub(super) fn device_corners(b: &ChromeBox, vp: &Viewport) -> [(f32, f32); 4] {
    let cx = b.x + b.w * 0.5;
    let cy = b.y + b.h * 0.5;
    let (sin, cos) = b.rotation.sin_cos();
    let rotate = |px: f32, py: f32| -> (f32, f32) {
        let ox = px - cx;
        let oy = py - cy;
        (cx + ox * cos - oy * sin, cy + ox * sin + oy * cos)
    };
    let tl = rotate(b.x, b.y);
    let tr = rotate(b.x + b.w, b.y);
    let br = rotate(b.x + b.w, b.y + b.h);
    let bl = rotate(b.x, b.y + b.h);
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
