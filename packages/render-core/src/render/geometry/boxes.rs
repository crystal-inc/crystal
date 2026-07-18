// Box silhouettes: rect / rounded-rect / squircle / ellipse LOCAL-space paths,
// plus the per-edge corner-radius clamp and the shared Skia `RRect` builder.

use skia_safe::{Path, PathBuilder, RRect, Rect, Vector};

use super::squircle::squircle_path;

/// Per-edge corner-radius clamp (corner order `[tl, tr, br, bl]`):
/// every corner on an edge shorter than twice its radius is clamped to half
/// that edge — each corner independently, against BOTH of its adjacent edges.
/// Net per corner: `min(r, w/2, h/2)`, with negatives floored to 0. No CSS
/// proportional scaling.
pub fn clamp_radii(w: f32, h: f32, radii: [f32; 4]) -> [f32; 4] {
    let [mut tl, mut tr, mut br, mut bl] = radii.map(|r| r.max(0.0));
    // Top edge (length w) clamps tl + tr; bottom edge clamps bl + br.
    let half_w = w / 2.0;
    tl = tl.min(half_w);
    tr = tr.min(half_w);
    br = br.min(half_w);
    bl = bl.min(half_w);
    // Left edge (length h) clamps tl + bl; right edge clamps tr + br.
    let half_h = h / 2.0;
    tl = tl.min(half_h);
    bl = bl.min(half_h);
    tr = tr.min(half_h);
    br = br.min(half_h);
    [tl, tr, br, bl]
}

/// Build the Skia `RRect` for `rect` with engine-order `[tl, tr, br, bl]`
/// radii (callers pass ALREADY-clamped radii — see `clamp_radii`).
/// Single construction point shared by the fill silhouette and the stroke
/// pass's outside-ring builder (`render/strokes.rs`), so the Skia corner-order
/// mapping can't drift between the two.
pub fn rrect_with_radii(rect: Rect, radii: [f32; 4]) -> RRect {
    let [tl, tr, br, bl] = radii;
    // Skia radii order matches the engine's [tl, tr, br, bl] tuple.
    RRect::new_rect_radii(
        rect,
        &[
            Vector::new(tl, tl),
            Vector::new(tr, tr),
            Vector::new(br, br),
            Vector::new(bl, bl),
        ],
    )
}

/// Rounded-rect silhouette at LOCAL (0, 0, w, h). Radii go through the
/// per-edge clamp. `smoothing == 0` → a plain rect (all radii 0) or an
/// `RRect`-backed path; `smoothing > 0` → the squircle path.
pub fn rounded_rect_path(w: f32, h: f32, radii: [f32; 4], smoothing: f32) -> Path {
    let radii = clamp_radii(w, h, radii);
    if radii.iter().all(|&r| r <= 0.0) {
        return PathBuilder::new()
            .add_rect(Rect::from_wh(w, h), None, None)
            .detach();
    }
    if smoothing > 0.0 {
        return squircle_path(w, h, radii, smoothing);
    }
    let rrect = rrect_with_radii(Rect::from_wh(w, h), radii);
    PathBuilder::new().add_rrect(rrect, None, None).detach()
}

/// Ellipse silhouette inscribed in LOCAL (0, 0, w, h).
pub fn ellipse_path(w: f32, h: f32) -> Path {
    PathBuilder::new()
        .add_oval(Rect::from_wh(w, h), None, None)
        .detach()
}
