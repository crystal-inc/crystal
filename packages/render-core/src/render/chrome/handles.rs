//! Draggable handle and guide overlays: corner-radius handles, path-edit
//! vertices with bezier control handles, and the pen-creation rubber band,
//! hint ring, and connect cross. All project through the shared
//! `world_to_device` (no swim) and draw at constant device px (`* dpr`).

use super::consts::{
    CORNER_FRACS, CORNER_HANDLE_MIN_OFFSET_PX, CORNER_HANDLE_RADIUS_PX, CORNER_INWARD_DIRS,
    HAIRLINE_PX, PATH_HANDLE_RADIUS_PX, PATH_VERTEX_PX, PATH_VERTEX_STROKE_PX, PEN_CONNECT_AMBER,
    PEN_CONNECT_CROSS_HALF_PX, PEN_CONNECT_CROSS_STROKE_PX, PEN_HINT_RING_RADIUS_PX,
    PEN_HINT_RING_STROKE_PX, PEN_RUBBER_BAND_ALPHA,
};
use super::project::world_to_device;
use crate::render::Viewport;
use crate::scene::chrome_state::{ChromeCornerHandles, ChromePathVertex, ChromePenGuide};
use skia_safe::{Canvas, Color, Paint, PaintStyle, Rect};

/// Draw the four corner-radius drag handles for a single rounded node. Each
/// handle is a small white circle (selection-color hairline border) inset from
/// its corner along the inward diagonal. The inset math is RENDER-side (the wire
/// carries pure world geometry): `offset = max(clamp(r_i, 0, min(w,h)/2),
/// 16px/scale)` so a near-zero-radius corner still shows a handle a constant 16
/// SCREEN-px inside. The local handle point is rotated about the box center in
/// WORLD space, then projected with the SAME `world_to_device` as everything
/// else (no swim). Circle radius is constant device px (`* dpr`). Mirrors the TS
/// `CornerRadiusRenderer` geometry exactly.
pub(super) fn draw_corner_handles(
    canvas: &Canvas,
    ch: &ChromeCornerHandles,
    vp: &Viewport,
    accent: Color,
    dpr: f32,
) {
    let b = &ch.bbox;
    let cx = b.x + b.w * 0.5;
    let cy = b.y + b.h * 0.5;
    let (sin, cos) = b.rotation.sin_cos();

    // `scale` drives the world floor; guard against a non-positive scale so the
    // floor stays finite (the projection factor folds dpr in separately).
    let scale = if vp.scale.is_finite() && vp.scale > 0.0 {
        vp.scale
    } else {
        1.0
    };
    let world_floor = CORNER_HANDLE_MIN_OFFSET_PX / scale;
    let max_radius = b.w.min(b.h) * 0.5;

    let circle_r = CORNER_HANDLE_RADIUS_PX * dpr;

    let mut fill = Paint::default();
    fill.set_anti_alias(true);
    fill.set_style(PaintStyle::Fill);
    fill.set_color(Color::WHITE);

    let mut border = Paint::default();
    border.set_anti_alias(true);
    border.set_style(PaintStyle::Stroke);
    border.set_color(accent);
    border.set_stroke_width(HAIRLINE_PX * dpr);

    for i in 0..4 {
        let r = ch.radii[i].clamp(0.0, max_radius);
        let offset = r.max(world_floor);
        let (frac_x, frac_y) = CORNER_FRACS[i];
        let (dir_x, dir_y) = CORNER_INWARD_DIRS[i];
        // Corner position relative to the box center, then inset inward.
        let local_x = (frac_x - 0.5) * b.w + dir_x * offset;
        let local_y = (frac_y - 0.5) * b.h + dir_y * offset;
        // Rotate about the center in world space, then project to device px.
        let wx = cx + local_x * cos - local_y * sin;
        let wy = cy + local_x * sin + local_y * cos;
        let (px, py) = world_to_device(wx, wy, vp);
        canvas.draw_circle((px, py), circle_r, &fill);
        canvas.draw_circle((px, py), circle_r, &border);
    }
}

/// Draw the path-edit overlay: for each vertex, an anchor square plus a stub
/// line + circle for each present bezier control handle. The wire carries PURE
/// WORLD points (anchor + handle ENDPOINTS — TS already applied the node's
/// effective world affine, the bug-fix locus), so this just projects each point
/// with the SAME `world_to_device` as the rest of the chrome (no swim) and applies
/// the constant device-px sizes. Uses `accent` (the theme selection color) for
/// strokes — the PixiJS literal `0x0d99ff` is the selection blue ≈ the light-theme
/// selectionColor, so routing through the theme keeps the two passes consistent.
pub(super) fn draw_path_edit_vertices(
    canvas: &Canvas,
    vertices: &[ChromePathVertex],
    vp: &Viewport,
    accent: Color,
    dpr: f32,
) {
    let half = PATH_VERTEX_PX * dpr * 0.5;
    let circle_r = PATH_HANDLE_RADIUS_PX * dpr;

    let mut fill = Paint::default();
    fill.set_anti_alias(true);
    fill.set_style(PaintStyle::Fill);
    fill.set_color(Color::WHITE);

    let mut handle_line = Paint::default();
    handle_line.set_anti_alias(true);
    handle_line.set_style(PaintStyle::Stroke);
    handle_line.set_color(accent);
    handle_line.set_stroke_width(HAIRLINE_PX * dpr);

    let mut handle_border = Paint::default();
    handle_border.set_anti_alias(true);
    handle_border.set_style(PaintStyle::Stroke);
    handle_border.set_color(accent);
    handle_border.set_stroke_width(HAIRLINE_PX * dpr);

    let mut vertex_border = Paint::default();
    vertex_border.set_anti_alias(true);
    vertex_border.set_style(PaintStyle::Stroke);
    vertex_border.set_color(accent);
    vertex_border.set_stroke_width(PATH_VERTEX_STROKE_PX * dpr);

    for v in vertices {
        let (ax, ay) = world_to_device(v.ax, v.ay, vp);

        // Bezier control handles: a stub line anchor→handle, then a small circle
        // at the handle endpoint (drawn first so the anchor square sits on top).
        if v.has_in {
            let (hx, hy) = world_to_device(v.in_x, v.in_y, vp);
            canvas.draw_line((ax, ay), (hx, hy), &handle_line);
            canvas.draw_circle((hx, hy), circle_r, &fill);
            canvas.draw_circle((hx, hy), circle_r, &handle_border);
        }
        if v.has_out {
            let (hx, hy) = world_to_device(v.out_x, v.out_y, vp);
            canvas.draw_line((ax, ay), (hx, hy), &handle_line);
            canvas.draw_circle((hx, hy), circle_r, &fill);
            canvas.draw_circle((hx, hy), circle_r, &handle_border);
        }

        // Anchor square (constant device px, white fill + accent stroke).
        let r = Rect::new(ax - half, ay - half, ax + half, ay + half);
        canvas.draw_rect(r, &fill);
        canvas.draw_rect(r, &vertex_border);
    }
}

/// Draw the pen-creation guides (9b.12): the rubber-band segment + each vertex
/// hint ring / connect cross. The wire carries PURE WORLD anchors (TS resolved
/// local→world), projected with the SAME `world_to_device` as everything else (no
/// swim). Every size is constant device px (`* dpr`). Mirrors the PixiJS
/// `PenPreviewRenderer`:
/// - `is_rubber_band` — a `selection_color` line at `PEN_RUBBER_BAND_ALPHA` from
///   `(x1,y1)` to `(x2,y2)`.
/// - `is_hint` — a `selection_color` ring at `(x1,y1)` (the "vertex here" hint).
/// - `is_hint` + `is_connect` — additionally an amber `×` close-path cross at
///   `(x1,y1)`.
pub(super) fn draw_pen_guides(
    canvas: &Canvas,
    guides: &[ChromePenGuide],
    vp: &Viewport,
    selection_color: Color,
    dpr: f32,
) {
    // Rubber-band line paint (selection color, low alpha).
    let mut rubber = Paint::default();
    rubber.set_anti_alias(true);
    rubber.set_style(PaintStyle::Stroke);
    rubber.set_color(selection_color);
    rubber.set_alpha(PEN_RUBBER_BAND_ALPHA);
    rubber.set_stroke_width(HAIRLINE_PX * dpr);

    // Hint ring paint (selection color, thicker stroke).
    let mut ring = Paint::default();
    ring.set_anti_alias(true);
    ring.set_style(PaintStyle::Stroke);
    ring.set_color(selection_color);
    ring.set_stroke_width(PEN_HINT_RING_STROKE_PX * dpr);

    // Connect `×` paint (amber, ~0.8 alpha via the ARGB constant).
    let mut cross = Paint::default();
    cross.set_anti_alias(true);
    cross.set_style(PaintStyle::Stroke);
    cross.set_color(Color::from(PEN_CONNECT_AMBER));
    cross.set_stroke_width(PEN_CONNECT_CROSS_STROKE_PX * dpr);

    let ring_r = PEN_HINT_RING_RADIUS_PX * dpr;
    let cross_half = PEN_CONNECT_CROSS_HALF_PX * dpr;

    for g in guides {
        let (x1, y1) = world_to_device(g.x1, g.y1, vp);
        if g.is_rubber_band {
            let (x2, y2) = world_to_device(g.x2, g.y2, vp);
            canvas.draw_line((x1, y1), (x2, y2), &rubber);
            continue;
        }
        if g.is_hint {
            canvas.draw_circle((x1, y1), ring_r, &ring);
            if g.is_connect {
                canvas.draw_line(
                    (x1 - cross_half, y1 - cross_half),
                    (x1 + cross_half, y1 + cross_half),
                    &cross,
                );
                canvas.draw_line(
                    (x1 + cross_half, y1 - cross_half),
                    (x1 - cross_half, y1 + cross_half),
                    &cross,
                );
            }
        }
    }
}
