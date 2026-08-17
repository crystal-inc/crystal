// Box silhouettes: rect / rounded-rect / squircle / ellipse LOCAL-space paths,
// plus the per-corner radius budget and the shared Skia `RRect` builder.
//
// The corners are NOT this module's mathematics. Both the radius each corner
// may have and the smoothed corner itself come from `super::corner_kernel`,
// the Rust twin of `@repo/engine`'s `geometry/cornerKernel.ts`, which is also
// where a polygon's and a star's corners come from. A rectangle and a hexagon
// at the same smoothing therefore get the same corner, and the shape a click
// lands on is the shape painted under it.

use skia_safe::{Path, PathBuilder, RRect, Rect, Vector};

use crate::scene::paint_data::{FillRule, PathData, SubPath};

use super::corner_kernel::{contour_corner_budgets, round_contour_corners};
use super::paths::bezier_path;

/// The box's four corner points, clockwise from the top-left — the ring the
/// corner kernel rounds. Corner order is the engine's `[tl, tr, br, bl]`, so a
/// radius and the corner it belongs to travel together from the wire to here.
fn box_ring(w: f64, h: f64) -> [(f64, f64); 4] {
    [(0.0, 0.0), (w, 0.0), (w, h), (0.0, h)]
}

/// The radius each corner actually gets (corner order `[tl, tr, br, bl]`): what
/// it asked for, or its share of the two edges it sits on, whichever is
/// smaller. The share comes from the corner kernel's budget, so this is the
/// model's own answer rather than a second policy — the two corners of an edge
/// split it in PROPORTION to what they ask for, which lets a lone large radius
/// beside a zero one take the whole edge, and cuts two greedy neighbours to
/// their shares rather than each to half the edge.
///
/// Every RRect-shaped consumer goes through here — the unsmoothed fill
/// silhouette below, the outside-stroke ring (`render/strokes.rs`), the
/// drop-shadow mask (`render/effects/drop_shadow.rs`) and the dashed slice
/// marker (`render/primitives.rs`) — because an `RRect` carries per-corner
/// radii rather than a contour and all of them have to be the same rectangle.
///
/// Radii come back non-negative and finite for ANY box: a box that cannot be
/// measured (non-finite, or with an edge too short to tell from zero) budgets
/// nothing and its corners stay sharp.
pub fn clamp_radii(w: f32, h: f32, radii: [f32; 4]) -> [f32; 4] {
    let requested = radii.map(|r| if r.is_finite() { f64::from(r.max(0.0)) } else { 0.0 });
    let budgets = contour_corner_budgets(&box_ring(f64::from(w), f64::from(h)), &requested);
    let mut effective = [0.0f32; 4];
    for (index, slot) in effective.iter_mut().enumerate() {
        let budget = if budgets[index].is_finite() {
            budgets[index].max(0.0)
        } else {
            0.0
        };
        *slot = requested[index].min(budget) as f32;
    }
    effective
}

/// Build the Skia `RRect` for `rect` with engine-order `[tl, tr, br, bl]`
/// radii (callers pass ALREADY-budgeted radii — see `clamp_radii`).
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

/// Rounded-rect silhouette at LOCAL (0, 0, w, h).
///
/// * no corner survives its budget → a plain rect;
/// * `smoothing > 0` → the kernel's contour, drawn verbatim;
/// * `smoothing == 0` → a Skia `RRect` at the kernel's radii.
///
/// THE ONE PLACE THE MODEL AND THE PAINT DIFFER, stated deliberately. Without
/// smoothing the kernel emits its corner as a cubic approximating a quarter
/// arc; an `RRect` draws that arc EXACTLY, so the two agree to within
/// `2.7e-4 · r` — a known property of the approximation, roughly a hundredth of
/// a pixel at any radius a designer types. The exact arc is what is painted
/// because it is what the other three RRect consumers above paint, and because
/// Skia rasterizes an `RRect` analytically; routing the commonest shape in the
/// product through a generic path to gain that hundredth of a pixel would cost
/// that, and would put the fill and its own stroke ring on two different
/// curves. `tests/box_geometry_parity.rs` measures the gap against the corpus's
/// stated bound rather than leaving it as a claim.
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

/// The smoothed box contour: the box's ring through the shared corner kernel.
/// The radii arrive already budgeted, and the kernel re-derives the same budget
/// from them, so a corner reaches at most as far as it may along each edge.
fn squircle_path(w: f32, h: f32, radii: [f32; 4], smoothing: f32) -> Path {
    let ring = box_ring(f64::from(w), f64::from(h));
    let radii = radii.map(f64::from);
    let vertices = round_contour_corners(&ring, &radii, f64::from(smoothing));
    let data = PathData {
        fill_rule: FillRule::NonZero,
        sub_paths: vec![SubPath::new(true, vertices)],
    };
    bezier_path(&data, 0.0)
}

/// Ellipse silhouette inscribed in LOCAL (0, 0, w, h).
pub fn ellipse_path(w: f32, h: f32) -> Path {
    PathBuilder::new()
        .add_oval(Rect::from_wh(w, h), None, None)
        .detach()
}
