// ── Placeholder (gray silhouette + photo icon) ───────────────────────────────
//
// Painted when no asset is registered for the node (TS parity: `drawPlaceholder`
// in `packages/renderer/src/traits/ImageLoader.ts`).

use skia_safe::{Canvas, Color, Paint, PaintStyle, Path, PathBuilder, Point, Rect};

use crate::render::geometry::rounded_rect_path;
use crate::render::paints::apply_user_blend;
use crate::scene::modifiers::EffectiveLocal;
use crate::scene::paint_data::BlendMode;

/// ImageLoader.ts placeholder fill `#E8E8E8` (line 36).
const PLACEHOLDER_FILL: Color = Color::new(0xFF_E8_E8_E8);
/// ImageLoader.ts photo-icon frame stroke `#AAAAAA` (line 44).
const ICON_STROKE: Color = Color::new(0xFF_AA_AA_AA);
/// ImageLoader.ts photo-icon mountain + sun fill `#CCCCCC` (lines 52/55).
const ICON_FILL: Color = Color::new(0xFF_CC_CC_CC);

/// The photo-icon glyph (TS parity: `drawPlaceholder` lines 42-56), drawn
/// centered in the box. `icon_size = min(w, h) * 0.25`; suppressed when
/// `icon_size <= 4` (ImageLoader.ts:42). All coordinates are LOCAL.
fn draw_placeholder_icon(
    canvas: &Canvas,
    w: f32,
    h: f32,
    world_opacity: f32,
    blend_mode: Option<BlendMode>,
) {
    let icon_size = w.min(h) * 0.25;
    if icon_size <= 4.0 {
        return;
    }
    let cx = w * 0.5;
    let cy = h * 0.5;

    // Frame rect — stroke `#AAAAAA`, width 1.5 (ImageLoader.ts:43-44).
    let frame = Rect::from_xywh(
        cx - icon_size,
        cy - icon_size * 0.75,
        icon_size * 2.0,
        icon_size * 1.5,
    );
    let mut stroke_paint = Paint::default();
    stroke_paint.set_anti_alias(true);
    stroke_paint.set_style(PaintStyle::Stroke);
    stroke_paint.set_stroke_width(1.5);
    stroke_paint.set_color(ICON_STROKE);
    stroke_paint.set_alpha_f(stroke_paint.alpha_f() * world_opacity);
    if let Some(blend_mode) = blend_mode {
        apply_user_blend(&mut stroke_paint, blend_mode);
    }
    canvas.draw_rect(frame, &stroke_paint);

    // Mountain polygon — fill `#CCCCCC`. Close the source polyline explicitly.
    let mut pb = PathBuilder::new();
    pb.move_to((cx - icon_size * 0.6, cy + icon_size * 0.4));
    pb.line_to((cx - icon_size * 0.1, cy - icon_size * 0.1));
    pb.line_to((cx + icon_size * 0.3, cy + icon_size * 0.1));
    pb.line_to((cx + icon_size * 0.6, cy - icon_size * 0.2));
    pb.line_to((cx + icon_size * 0.6, cy + icon_size * 0.4));
    pb.line_to((cx - icon_size * 0.6, cy + icon_size * 0.4));
    pb.close();
    let mountain: Path = pb.detach();

    let mut fill_paint = Paint::default();
    fill_paint.set_anti_alias(true);
    fill_paint.set_color(ICON_FILL);
    fill_paint.set_alpha_f(fill_paint.alpha_f() * world_opacity);
    if let Some(blend_mode) = blend_mode {
        apply_user_blend(&mut fill_paint, blend_mode);
    }
    canvas.draw_path(&mountain, &fill_paint);

    // Sun dot — fill `#CCCCCC` (ImageLoader.ts:54-55).
    canvas.draw_circle(
        Point::new(cx - icon_size * 0.3, cy - icon_size * 0.25),
        icon_size * 0.15,
        &fill_paint,
    );
}

/// Paint the gray placeholder (silhouette fill `#E8E8E8` + photo icon). Used
/// when no asset is registered for the node (TS parity: `drawPlaceholder`).
pub(super) fn draw_placeholder(
    canvas: &Canvas,
    eff: &EffectiveLocal,
    smoothing: f32,
    world_opacity: f32,
    blend_mode: Option<BlendMode>,
) {
    let path = rounded_rect_path(eff.w, eff.h, eff.corner_radius, smoothing);
    let mut paint = Paint::default();
    paint.set_anti_alias(true);
    paint.set_color(PLACEHOLDER_FILL);
    paint.set_alpha_f(paint.alpha_f() * world_opacity);
    if let Some(blend_mode) = blend_mode {
        apply_user_blend(&mut paint, blend_mode);
    }
    canvas.draw_path(&path, &paint);

    draw_placeholder_icon(canvas, eff.w, eff.h, world_opacity, blend_mode);
}
