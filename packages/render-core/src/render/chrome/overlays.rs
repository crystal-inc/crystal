//! Chrome overlays outside transient selection: world-scaled layout-grid bands
//! and Component Set wrappers, plus live-measurement lines whose endpoints are
//! world-projected while their stroke and markers remain screen-stable.

use super::consts::{
    AUTO_LAYOUT_CONTENT_DASH_STROKE_PX, COMPONENT_SET_OUTLINE_CORNER_RADIUS_WORLD,
    COMPONENT_SET_OUTLINE_DASH_WORLD, COMPONENT_SET_OUTLINE_GAP_WORLD,
    COMPONENT_SET_OUTLINE_STROKE_WORLD, EQUAL_MARK_GAP_PX, EQUAL_MARK_HALF_PX, HAIRLINE_PX,
    MEASURE_TICK_PX, SNAP_GUIDE_RED, SNAP_RED,
};
use super::project::world_to_device;
use crate::render::paints::rgba_color;
use crate::render::primitives::{draw_dashed_rounded_rect, DashedRoundedRect};
use crate::render::Viewport;
use crate::scene::chrome_state::{ChromeBox, ChromeLayoutGrid, ChromeMeasureLine};
use skia_safe::{Canvas, Color, Paint, PaintStyle, Rect};

/// Draw the layout-grid overlay bands (L2b): each band is an axis-aligned WORLD
/// rect projected with the SAME `world_to_device` as everything else (no swim),
/// filled with the grid's own color (RGBA straight, usually low alpha → the
/// translucent overlay look). Bands scale with content (world→device), unlike the
/// constant-px interaction chrome: a grid line tracks the frame at every zoom.
/// The producer already skipped invisible grids + frames without a grid, so this
/// unconditionally fills whatever bands it's handed.
pub(super) fn draw_layout_grids(canvas: &Canvas, grids: &[ChromeLayoutGrid], vp: &Viewport) {
    let mut fill = Paint::default();
    fill.set_anti_alias(true);
    fill.set_style(PaintStyle::Fill);
    for g in grids {
        fill.set_color(rgba_color(g.color));
        let (x0, y0) = world_to_device(g.x, g.y, vp);
        let (x1, y1) = world_to_device(g.x + g.w, g.y + g.h, vp);
        canvas.draw_rect(Rect::new(x0, y0, x1, y1), &fill);
    }
}

/// Draw persistent Component Set wrappers in device space. Both geometry and
/// caller-owned style values follow the world-to-device viewport transform.
pub(super) fn draw_component_set_outlines(
    canvas: &Canvas,
    outlines: &[ChromeBox],
    vp: &Viewport,
    color: Color,
) {
    let style_scale = vp.factor();
    for outline in outlines {
        let (x0, y0) = world_to_device(outline.x, outline.y, vp);
        let (x1, y1) = world_to_device(outline.x + outline.w, outline.y + outline.h, vp);
        draw_dashed_rounded_rect(
            canvas,
            &DashedRoundedRect {
                rect: Rect::new(x0, y0, x1, y1),
                corner_radius: COMPONENT_SET_OUTLINE_CORNER_RADIUS_WORLD * style_scale,
                dash_length: COMPONENT_SET_OUTLINE_DASH_WORLD * style_scale,
                gap_length: COMPONENT_SET_OUTLINE_GAP_WORLD * style_scale,
                stroke_width: COMPONENT_SET_OUTLINE_STROKE_WORLD * style_scale,
                color,
                opacity: 1.0,
                anti_alias: true,
            },
        );
    }
}

/// Draw the live-measurement dimension lines (7c.2): each segment is a `1*dpr`
/// line between two PURE WORLD endpoints, projected with the SAME
/// `world_to_device` as everything else (no swim), with a short perpendicular
/// end-tick (`MEASURE_TICK_PX*dpr` half-length) at whichever end carries the tick
/// flag. An equal-spacing segment is part of a snap, so it draws in the snap
/// colour (`SNAP_GUIDE_RED`); an Option-hover measure draws in `SNAP_RED`. The
/// distance NUMBER is a separate label in the same colour (the label path), so
/// this fn only draws geometry. The tick direction is the segment's perpendicular
/// in DEVICE space, so it stays a constant on-screen length at any zoom.
pub(super) fn draw_measure_lines(
    canvas: &Canvas,
    lines: &[ChromeMeasureLine],
    vp: &Viewport,
    dpr: f32,
) {
    let tick = MEASURE_TICK_PX * dpr;

    let mut paint = Paint::default();
    paint.set_anti_alias(true);
    paint.set_style(PaintStyle::Stroke);
    paint.set_stroke_width(HAIRLINE_PX * dpr);

    for line in lines {
        // An equal-spacing mark belongs to the snap that found it, so it shares
        // the snap line's colour; an on-demand measure keeps its own.
        paint.set_color(Color::from(if line.equal_mark {
            SNAP_GUIDE_RED
        } else {
            SNAP_RED
        }));

        let (x1, y1) = world_to_device(line.x1, line.y1, vp);
        let (x2, y2) = world_to_device(line.x2, line.y2, vp);
        canvas.draw_line((x1, y1), (x2, y2), &paint);

        // Perpendicular unit vector in DEVICE space (constant on-screen tick).
        let dx = x2 - x1;
        let dy = y2 - y1;
        let len = (dx * dx + dy * dy).sqrt();
        if len > f32::EPSILON {
            let (px, py) = (-dy / len, dx / len);
            if line.start_tick {
                canvas.draw_line(
                    (x1 - px * tick, y1 - py * tick),
                    (x1 + px * tick, y1 + py * tick),
                    &paint,
                );
            }
            if line.end_tick {
                canvas.draw_line(
                    (x2 - px * tick, y2 - py * tick),
                    (x2 + px * tick, y2 + py * tick),
                    &paint,
                );
            }

            // Equal-spacing affordance (7c.3): a small `=` marker at the segment
            // midpoint; two short parallel ticks running ALONG the segment,
            // offset to either side of its perpendicular center. Constant
            // on-screen size at any zoom (device-space px). The unit vectors are
            // `(dx/len, dy/len)` (along) and `(px, py)` (perpendicular).
            if line.equal_mark {
                let (ax, ay) = (dx / len, dy / len);
                let mx = (x1 + x2) * 0.5;
                let my = (y1 + y2) * 0.5;
                let half = EQUAL_MARK_HALF_PX * dpr;
                let off = EQUAL_MARK_GAP_PX * dpr;
                for s in [-off, off] {
                    let cx = mx + px * s;
                    let cy = my + py * s;
                    canvas.draw_line(
                        (cx - ax * half, cy - ay * half),
                        (cx + ax * half, cy + ay * half),
                        &paint,
                    );
                }
            }
        }
    }
}

/// Transient Auto Layout marks sit above selection. Fill every band before any
/// line/handle so wire ordering cannot cover a handle with a translucent band.
/// Geometry is projected once; stroke widths, dashes and handles scale by DPR.
pub(super) fn draw_auto_layout_marks(
    canvas: &Canvas,
    marks: &[crate::scene::chrome_state::ChromeAutoLayoutMark],
    vp: &Viewport,
    dpr: f32,
) {
    use crate::scene::chrome_state::ChromeAutoLayoutMarkKind as Kind;
    for bands in [true, false] {
        for mark in marks {
            if (mark.kind == Kind::GapBand) != bands {
                continue;
            }
            let points = mark.points.map(|(x, y)| world_to_device(x, y, vp));
            let mut paint = Paint::default();
            paint.set_anti_alias(true);
            paint.set_color(rgba_color(mark.color));
            if !mark.emphasized {
                paint.set_alpha_f(paint.alpha_f() * 0.45);
            }
            let mut path = skia_safe::PathBuilder::new();
            if matches!(mark.kind, Kind::GapBand | Kind::ContentDash) {
                path.move_to(points[0]);
                for point in &points[1..] {
                    path.line_to(*point);
                }
                path.close();
                if mark.kind == Kind::ContentDash {
                    paint.set_style(PaintStyle::Stroke);
                    paint.set_stroke_width(AUTO_LAYOUT_CONTENT_DASH_STROKE_PX * dpr);
                    paint
                        .set_path_effect(skia_safe::PathEffect::dash(&[4.0 * dpr, 3.0 * dpr], 0.0));
                }
                let path = path.detach();
                if mark.kind == Kind::GapBand {
                    let first_edge = (points[1].0 - points[0].0).hypot(points[1].1 - points[0].1);
                    let second_edge = (points[2].0 - points[1].0).hypot(points[2].1 - points[1].1);
                    // A one-pixel signed/zero-gap seam needs a continuous line;
                    // hatching it would turn the only visible pixel into dots.
                    if first_edge.min(second_edge) <= 2.0 * dpr {
                        canvas.draw_path(&path, &paint);
                    } else {
                        draw_auto_layout_hatch(canvas, &path, &paint, dpr);
                    }
                } else {
                    canvas.draw_path(&path, &paint);
                }
                continue;
            }
            paint.set_style(PaintStyle::Stroke);
            if mark.kind == Kind::InsertionSlot {
                paint.set_stroke_width(2.0 * dpr);
                canvas.draw_line(points[0], points[1], &paint);
                continue;
            }
            let midpoint = (
                (points[0].0 + points[1].0) * 0.5,
                (points[0].1 + points[1].1) * 0.5,
            );
            let (dx, dy) = (points[1].0 - points[0].0, points[1].1 - points[0].1);
            let length = dx.hypot(dy);
            let (mut ux, mut uy) = if length > f32::EPSILON {
                (dx / length, dy / length)
            } else {
                (1.0, 0.0)
            };
            if mark.kind == Kind::PaddingHandle {
                (ux, uy) = (-uy, ux);
            }
            let half = 5.0 * dpr;
            paint.set_stroke_width(3.0 * dpr);
            paint.set_stroke_cap(skia_safe::paint::Cap::Round);
            let start = (midpoint.0 - ux * half, midpoint.1 - uy * half);
            let end = (midpoint.0 + ux * half, midpoint.1 + uy * half);
            let mut backing = paint.clone();
            backing.set_color(Color::WHITE);
            backing.set_alpha_f(paint.alpha_f());
            backing.set_stroke_width(5.0 * dpr);
            canvas.draw_line(start, end, &backing);
            canvas.draw_line(start, end, &paint);
        }
    }
}

/// Hatch spacing is screen-stable and clipped to the projected quad. Limit the
/// stripe walk to the visible clip so a large offscreen band stays cheap.
fn draw_auto_layout_hatch(canvas: &Canvas, path: &skia_safe::Path, paint: &Paint, dpr: f32) {
    let mut wash = paint.clone();
    wash.set_alpha_f(paint.alpha_f() * 0.12);
    canvas.draw_path(path, &wash);

    canvas.save();
    canvas.clip_path(path, skia_safe::ClipOp::Intersect, true);
    if let Some(bounds) = canvas.local_clip_bounds() {
        let spacing = 6.0 * dpr;
        let first = ((bounds.left() + bounds.top()) / spacing).floor() as i32;
        let last = ((bounds.right() + bounds.bottom()) / spacing).ceil() as i32;
        let mut stripe = paint.clone();
        stripe.set_style(PaintStyle::Stroke);
        stripe.set_stroke_width(dpr);
        for index in first..=last {
            let intercept = index as f32 * spacing;
            canvas.draw_line(
                (intercept - bounds.bottom(), bounds.bottom()),
                (intercept - bounds.top(), bounds.top()),
                &stripe,
            );
        }
    }
    canvas.restore();
}
