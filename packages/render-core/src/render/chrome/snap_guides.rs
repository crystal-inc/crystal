use super::consts::{HAIRLINE_PX, SNAP_CONTACT_HALF_PX, SNAP_GUIDE_RED};
use super::project::world_to_device;
use crate::render::Viewport;
use crate::scene::chrome_state::SnapLine;
use skia_safe::{Canvas, Color, Paint, PaintStyle};
use std::collections::HashSet;

pub(super) fn draw_snap_lines(canvas: &Canvas, lines: &[SnapLine], viewport: &Viewport) {
    let mut paint = Paint::default();
    paint.set_anti_alias(true);
    paint.set_style(PaintStyle::Stroke);
    paint.set_color(Color::from(SNAP_GUIDE_RED));
    paint.set_stroke_width(HAIRLINE_PX * viewport.dpr);
    for line in lines {
        let (start, end) = if line.axis == 0 {
            (
                world_to_device(line.value, line.from, viewport),
                world_to_device(line.value, line.to, viewport),
            )
        } else {
            (
                world_to_device(line.from, line.value, viewport),
                world_to_device(line.to, line.value, viewport),
            )
        };
        canvas.draw_line(start, end, &paint);
    }
}

pub(super) fn draw_snap_contacts(canvas: &Canvas, lines: &[SnapLine], viewport: &Viewport) {
    let mut paint = Paint::default();
    paint.set_anti_alias(true);
    paint.set_style(PaintStyle::Stroke);
    paint.set_color(Color::from(SNAP_GUIDE_RED));
    paint.set_stroke_width(HAIRLINE_PX * viewport.dpr);
    let half = SNAP_CONTACT_HALF_PX * viewport.dpr;
    let mut contacts = HashSet::new();
    for line in lines {
        for &(x, y) in &line.contacts {
            if !contacts.insert((x.to_bits(), y.to_bits())) {
                continue;
            }
            let (sx, sy) = world_to_device(x, y, viewport);
            canvas.draw_line((sx - half, sy - half), (sx + half, sy + half), &paint);
            canvas.draw_line((sx - half, sy + half), (sx + half, sy - half), &paint);
        }
    }
}
