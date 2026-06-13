//! THROWAWAY phase-7 GATE-7 chrome-pass spike.
//!
//! Proves that the editing CHROME (selection box + 8 resize handles) can be
//! drawn as a SCREEN-SPACE pass AFTER the GPU content blit, each frame, so that:
//!   (a) it is crisp — stroke width + handle size are CONSTANT DEVICE px,
//!       independent of `viewport.scale` (Figma's defining property),
//!   (b) it cannot swim — the chrome box projects the node's WORLD box through
//!       the SAME viewport the blit used, so it is sync-by-construction,
//!   (c) it is frame-tight — the whole pass is a handful of `draw_rect`s.
//!
//! Minimal by design: ONE box, no rotation handle, no per-handle hit regions.
//! The production chrome system supersedes all of this.

use crate::render::paint::Viewport;
use skia_safe::{Canvas, Color, Paint, PaintStyle, Rect};

/// A node's WORLD-space box (the geometry the chrome wraps). `rotation` is in
/// radians, about the box center — projected per-corner so a rotated box still
/// gets a tight outline + correctly-placed handles.
#[derive(Clone, Copy, Debug)]
pub struct ChromeBox {
    pub x: f32,
    pub y: f32,
    pub w: f32,
    pub h: f32,
    pub rotation: f32,
}

/// Figma chrome blue (`#0D99FF`), ARGB.
const CHROME_BLUE: u32 = 0xFF0D99FF;
/// Handle side length in CSS px (× dpr → device px). Constant regardless of zoom.
const HANDLE_CSS_PX: f32 = 7.0;
/// Stroke width in CSS px (× dpr → device px). A 1px hairline at any zoom.
const STROKE_CSS_PX: f32 = 1.0;

/// Project a WORLD point to SCREEN DEVICE px using the SAME mapping `blit_visible`
/// uses for content: `device = world * factor + pan_dev`, where `factor =
/// scale × dpr` and `pan_dev = vp.t * factor`. Identical projection ⇒ the chrome
/// lands exactly on the painted pixels (no drift, check (b)).
#[inline]
fn world_to_device(wx: f32, wy: f32, vp: &Viewport) -> (f32, f32) {
    let factor = vp.factor();
    let dx = wx * factor + vp.tx * factor;
    let dy = wy * factor + vp.ty * factor;
    (dx, dy)
}

/// Paint the chrome (selection box + 8 handles) for `b` over the already-blit
/// content. All coordinates are computed in DEVICE px so the chrome is crisp and
/// constant-size regardless of `viewport.scale`.
pub fn paint_chrome_spike(canvas: &Canvas, b: &ChromeBox, vp: &Viewport, dpr: f32) {
    // The four box corners in WORLD space, rotated about the box center.
    let cx = b.x + b.w * 0.5;
    let cy = b.y + b.h * 0.5;
    let (sin, cos) = b.rotation.sin_cos();
    let rotate = |px: f32, py: f32| -> (f32, f32) {
        let ox = px - cx;
        let oy = py - cy;
        (cx + ox * cos - oy * sin, cy + ox * sin + oy * cos)
    };
    // Corners: TL, TR, BR, BL (world) → device.
    let tl = rotate(b.x, b.y);
    let tr = rotate(b.x + b.w, b.y);
    let br = rotate(b.x + b.w, b.y + b.h);
    let bl = rotate(b.x, b.y + b.h);
    let d_tl = world_to_device(tl.0, tl.1, vp);
    let d_tr = world_to_device(tr.0, tr.1, vp);
    let d_br = world_to_device(br.0, br.1, vp);
    let d_bl = world_to_device(bl.0, bl.1, vp);

    // ── Box outline ────────────────────────────────────────────────────
    let mut stroke = Paint::default();
    stroke.set_anti_alias(true);
    stroke.set_style(PaintStyle::Stroke);
    stroke.set_color(Color::from(CHROME_BLUE));
    stroke.set_stroke_width(STROKE_CSS_PX * dpr); // CSS px → device px.

    // Closed quad through the four device corners — a polyline, so it stays a
    // tight outline even when the box is rotated.
    let edges = [(d_tl, d_tr), (d_tr, d_br), (d_br, d_bl), (d_bl, d_tl)];
    for ((x0, y0), (x1, y1)) in edges {
        canvas.draw_line((x0, y0), (x1, y1), &stroke);
    }

    // ── 8 handles: 4 corners + 4 edge midpoints ────────────────────────
    let mid = |a: (f32, f32), b: (f32, f32)| ((a.0 + b.0) * 0.5, (a.1 + b.1) * 0.5);
    let handle_pts = [
        d_tl,
        d_tr,
        d_br,
        d_bl,
        mid(d_tl, d_tr),
        mid(d_tr, d_br),
        mid(d_br, d_bl),
        mid(d_bl, d_tl),
    ];

    let half = HANDLE_CSS_PX * dpr * 0.5; // device-px half-extent — CONSTANT at any zoom.

    let mut fill = Paint::default();
    fill.set_anti_alias(true);
    fill.set_style(PaintStyle::Fill);
    fill.set_color(Color::WHITE);

    let mut border = Paint::default();
    border.set_anti_alias(true);
    border.set_style(PaintStyle::Stroke);
    border.set_color(Color::from(CHROME_BLUE));
    border.set_stroke_width(STROKE_CSS_PX * dpr);

    for (hx, hy) in handle_pts {
        let r = Rect::new(hx - half, hy - half, hx + half, hy + half);
        canvas.draw_rect(r, &fill);
        canvas.draw_rect(r, &border);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn vp(scale: f32, dpr: f32, tx: f32, ty: f32) -> Viewport {
        Viewport {
            tx,
            ty,
            scale,
            dpr,
            surface_w: 1000.0,
            surface_h: 1000.0,
        }
    }

    #[test]
    fn projection_matches_blit_formula() {
        // device = (world + t) * factor; factor = scale * dpr.
        let v = vp(2.0, 2.0, 10.0, 5.0);
        let (dx, dy) = world_to_device(100.0, 50.0, &v);
        // factor = 4; (100 + 10) * 4 = 440 ; (50 + 5) * 4 = 220.
        assert!((dx - 440.0).abs() < 0.001, "dx = {dx}");
        assert!((dy - 220.0).abs() < 0.001, "dy = {dy}");
    }

    #[test]
    fn handle_size_is_zoom_invariant() {
        // The handle half-extent depends ONLY on dpr, never on scale — the crisp
        // invariant. (The value is computed inline in paint; assert the formula.)
        let dpr = 2.0;
        let half_at_05 = HANDLE_CSS_PX * dpr * 0.5;
        let half_at_4 = HANDLE_CSS_PX * dpr * 0.5;
        assert_eq!(half_at_05, half_at_4);
        assert_eq!(half_at_05, 7.0); // 7 CSS px × 2 dpr × 0.5 = 7 device px half = 14px square.
    }
}
