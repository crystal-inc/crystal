//! Selection chrome: transform handles, the bounded per-frame draw plan, and a
//! remote peer's plain colored selection box.

use super::consts::{HAIRLINE_PX, HANDLE_PX, REMOTE_SELECTION_STROKE_PX};
use super::project::{device_corners, stroke_corner_quad};
use crate::render::Viewport;
use crate::render::paints::rgba_color;
use crate::scene::chrome_state::ChromeRemoteSelection;
use skia_safe::{Canvas, Color, Paint, PaintStyle, Rect};

/// The 8 handle device positions for a rotated box, from its 4 device corners:
/// 4 corners (bits 0–3) + 4 edge midpoints (bits 4–7). A handle is drawn iff its
/// bit is set in `handle_mask` (0 = none, 0xFF = all eight).
pub(super) fn draw_handles(
    canvas: &Canvas,
    corners: &[(f32, f32); 4],
    handle_mask: u8,
    accent: Color,
    dpr: f32,
) {
    let [tl, tr, br, bl] = *corners;
    let mid = |a: (f32, f32), b: (f32, f32)| ((a.0 + b.0) * 0.5, (a.1 + b.1) * 0.5);
    // Bit order: 0=TL 1=TR 2=BR 3=BL 4=top-mid 5=right-mid 6=bottom-mid 7=left-mid.
    let pts = [
        tl,
        tr,
        br,
        bl,
        mid(tl, tr),
        mid(tr, br),
        mid(br, bl),
        mid(bl, tl),
    ];

    // Constant device-px half-extent — independent of viewport.scale.
    let half = HANDLE_PX * dpr * 0.5;

    let mut fill = Paint::default();
    fill.set_anti_alias(true);
    fill.set_style(PaintStyle::Fill);
    fill.set_color(Color::WHITE);

    let mut border = Paint::default();
    border.set_anti_alias(true);
    border.set_style(PaintStyle::Stroke);
    border.set_color(accent);
    border.set_stroke_width(HAIRLINE_PX * dpr);

    for (i, (hx, hy)) in pts.into_iter().enumerate() {
        if handle_mask & (1 << i) == 0 {
            continue;
        }
        let r = Rect::new(hx - half, hy - half, hx + half, hy + half);
        canvas.draw_rect(r, &fill);
        canvas.draw_rect(r, &border);
    }
}

/// BLOK 3.4: cap on the SECONDARY (non-primary, handle-less) per-node outline
/// boxes drawn per frame. With hundreds of nodes selected the per-node outlines
/// are visual noise anyway — the primary, handle-bearing boxes (always drawn)
/// carry the selection; a stable first-N subset avoids any frame-to-frame
/// blinking.
pub const MAX_SECONDARY_SELECTION_BOXES: usize = 128;

/// The bounded draw plan for the selection pass: indices into `selection` that
/// actually stroke this frame, preserving order. Rules:
///   * OFF-SCREEN boxes are culled (their device AABB misses the surface — a
///     rotated box is culled by the AABB of its rotated corners, conservative);
///   * PRIMARY / handle-bearing / drop-target boxes always draw (bounded by
///     nature — one primary per transform scope, a handful of drop targets);
///   * secondary outlines draw up to `cap` (stable first-N — no blinking).
///
/// Pure — unit-tested without a GPU.
pub fn selection_draw_plan(
    selection: &[crate::scene::chrome_state::ChromeSelection],
    viewport: &Viewport,
    cap: usize,
) -> Vec<usize> {
    let mut out = Vec::new();
    let mut secondary = 0usize;
    for (i, sel) in selection.iter().enumerate() {
        let corners = device_corners(&sel.bbox, viewport);
        let (mut min_x, mut min_y) = corners[0];
        let (mut max_x, mut max_y) = corners[0];
        for &(x, y) in &corners[1..] {
            min_x = min_x.min(x);
            min_y = min_y.min(y);
            max_x = max_x.max(x);
            max_y = max_y.max(y);
        }
        let on_screen =
            max_x >= 0.0 && max_y >= 0.0 && min_x <= viewport.surface_w && min_y <= viewport.surface_h;
        if !on_screen {
            continue;
        }
        let is_secondary = !sel.is_primary && !sel.show_handles && !sel.is_drop_target;
        if is_secondary && sel.contour.is_empty() {
            if secondary >= cap {
                continue;
            }
            secondary += 1;
        }
        out.push(i);
    }
    out
}

/// Draw one remote collaborator's selection box: a rotated world box stroked in
/// THAT user's color (constant device-px width). No fill, no handles — a plain
/// colored outline so a peer's selection reads distinctly from the local one
/// without disturbing the local-selection draw. Projects through the SAME
/// `device_corners` as everything else (no swim).
pub(super) fn draw_remote_selection(
    canvas: &Canvas,
    remote: &ChromeRemoteSelection,
    vp: &Viewport,
    dpr: f32,
) {
    let corners = device_corners(&remote.bbox, vp);
    let mut stroke = Paint::default();
    stroke.set_anti_alias(true);
    stroke.set_style(PaintStyle::Stroke);
    stroke.set_color(rgba_color(remote.color));
    stroke.set_stroke_width(REMOTE_SELECTION_STROKE_PX * dpr);
    stroke_corner_quad(canvas, &corners, &stroke);
}

#[cfg(test)]
mod selection_plan_tests {
    use super::*;
    use crate::scene::chrome_state::{ChromeBox, ChromeSelection};

    fn vp() -> Viewport {
        Viewport {
            scale: 1.0,
            dpr: 1.0,
            surface_w: 1000.0,
            surface_h: 1000.0,
            ..Viewport::default()
        }
    }

    #[test]
    fn member_contours_are_not_dropped_by_the_legacy_box_cap() {
        let mut item = sel(1.0, false);
        item.contour = vec![crate::scene::chrome_state::ChromeContourVertex::default(); 4];
        let selections = vec![item; 200];
        assert_eq!(selection_draw_plan(&selections, &vp(), 0).len(), 200);
    }

    fn sel(x: f32, primary: bool) -> ChromeSelection {
        ChromeSelection {
            contour: Vec::new(),
            bbox: ChromeBox { x, y: 10.0, w: 50.0, h: 50.0, rotation: 0.0, skew: 0.0 },
            uses_component_accent: false,
            is_primary: primary,
            show_handles: primary,
            is_drop_target: false,
            handle_mask: 0,
        }
    }

    #[test]
    fn off_screen_boxes_are_culled() {
        // One on-screen primary, one FAR off-screen secondary.
        let selection = vec![sel(10.0, true), sel(50_000.0, false)];
        let plan = selection_draw_plan(&selection, &vp(), 128);
        assert_eq!(plan, vec![0], "the off-screen box must be culled");
    }

    #[test]
    fn secondary_outlines_cap_but_primary_always_draws() {
        // Primary LAST so the cap logic can't ride on ordering.
        let mut selection: Vec<ChromeSelection> =
            (0..300).map(|i| sel(10.0 + (i % 15) as f32, false)).collect();
        selection.push(sel(20.0, true));
        let plan = selection_draw_plan(&selection, &vp(), 128);
        // 128 secondary + the primary.
        assert_eq!(plan.len(), 129);
        assert!(plan.contains(&300), "a primary, handle-bearing box always draws");
        // Stable first-N subset: the first 128 secondaries, in order.
        assert_eq!(&plan[..128], &(0..128).collect::<Vec<_>>()[..]);
    }

    #[test]
    fn zero_cap_still_draws_the_primary() {
        let selection = vec![sel(10.0, false), sel(20.0, true)];
        let plan = selection_draw_plan(&selection, &vp(), 0);
        assert_eq!(plan, vec![1]);
    }
}
