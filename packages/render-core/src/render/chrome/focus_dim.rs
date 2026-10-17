//! Focus mode's wash: plain black at the record's alpha over the whole surface,
//! with the focused frame's projected outline left clear.
//!
//! Drawn FIRST in the chrome pass — after the composed scene, before every other
//! chrome element — so it dims the artwork outside the frame and never the
//! interaction affordances drawn on top of it. Shared by both hosts: WASM and
//! Metal reach it through the same `decode_chrome` → `paint_chrome`.

use super::project::device_corners;
use crate::render::Viewport;
use crate::scene::chrome_state::ChromeFocusDim;
use skia_safe::{Canvas, Color, Paint, PaintStyle, PathBuilder, PathFillType, Rect};

/// Fill the surface minus the frame's device quad with `alpha` black.
///
/// One even-odd path (surface rect + frame quad) rather than four rects around
/// the frame: the clear region is a rotated or sheared parallelogram, which
/// axis-aligned rects cannot leave clear without seams.
pub(super) fn draw_focus_dim(canvas: &Canvas, dim: &ChromeFocusDim, viewport: &Viewport) {
    let alpha = (dim.alpha.clamp(0.0, 1.0) * 255.0).round() as u8;
    if alpha == 0 {
        return;
    }
    let mut pb = PathBuilder::new_with_fill_type(PathFillType::EvenOdd);
    pb.add_rect(
        Rect::from_wh(viewport.surface_w, viewport.surface_h),
        None,
        None,
    );
    let [tl, tr, br, bl] = device_corners(&dim.rect, viewport);
    pb.move_to(tl);
    pb.line_to(tr);
    pb.line_to(br);
    pb.line_to(bl);
    pb.close();

    let mut paint = Paint::default();
    paint.set_anti_alias(true);
    paint.set_style(PaintStyle::Fill);
    paint.set_color(Color::from_argb(alpha, 0, 0, 0));
    canvas.draw_path(&pb.detach(), &paint);
}
