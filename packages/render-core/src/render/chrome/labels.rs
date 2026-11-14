//! Text overlays: container-name labels and selection size badges on the edge
//! each was placed against + remote-collaborator cursors (pointer arrow +
//! name). All run LAST in the `paint_chrome` back-to-front pass (on top of
//! every other chrome element).

use super::consts::{
    CURSOR_ARROW_PX, HAIRLINE_PX, TEXT_GAP_PX,
};
use super::project::world_to_device;
use crate::render::Viewport;
use crate::render::paints::rgba_color;
use crate::scene::chrome_state::{ChromeLabelAlign, ChromeState};
use crate::text::fonts::FontStore;
use skia_safe::{
    Canvas, Color, Font, Matrix, Paint, PaintStyle, PathBuilder, RRect, Rect, TextBlob,
};

/// Draw the labels hanging off their edges. Fit-based labels already have a
/// screen-space visibility decision. Other labels follow the held LOD flag.
///
/// Each label arrives as a RESOLVED PLACEMENT (see `ChromeLabel`), so this pass
/// chooses no edge, corner or side: it projects the anchor, builds the label's
/// own frame from the tangent and the outward normal, pushes the label off the
/// edge by the record's gap, and paints. A plain label is its glyphs; a pill
/// label (a section's name) is the same glyphs inside a filled, hairline-bordered
/// tag the producer sized, with the gap measured to the tag's near side.
pub(super) fn draw_labels(
    canvas: &Canvas,
    chrome: &ChromeState,
    viewport: &Viewport,
    fonts: &FontStore,
    dpr: f32,
    show_labels: bool,
) {
    let Some(typeface) = fonts.inter_typeface() else {
        return;
    };

    for label in &chrome.labels {
        if label.text.is_empty() || (!show_labels && !label.fit_based_visibility) {
            continue;
        }

        let (ax, ay) = world_to_device(label.anchor_x, label.anchor_y, viewport);
        // The label's own axes, in DEVICE space. `ux` is the direction the text
        // reads along; `uy` is glyph-DOWN, its perpendicular. The wire's normal
        // is parallel to `uy` but says nothing about which of the two signs
        // points away from the box, so `outward` reads that off it — which is
        // what puts a name ABOVE its frame and a badge BELOW its selection
        // without either side naming a "top" or a "bottom". Only the SIGN of
        // that agreement is read, so the normal needs no normalizing.
        let ux = unit(label.tangent_x, label.tangent_y);
        let uy = (-ux.1, ux.0);
        let outward = if uy.0 * label.normal_x + uy.1 * label.normal_y >= 0.0 {
            1.0
        } else {
            -1.0
        };

        let font_px = label.font_size * dpr;
        let font = Font::from_typeface(typeface.clone(), font_px);
        // Shaped once per (text, size): labels repaint every frame.
        let glyphs = fonts.label_glyphs(&font, &label.text, font_px);
        let metrics = glyphs.metrics;
        // Skia's ascent is NEGATIVE (up from the baseline) and its descent
        // positive, so the line's height is the difference.
        let text_h = metrics.descent - metrics.ascent;
        let advance = metrics.advance;

        // A plain label hugs its glyphs; a pill insets them by the producer's
        // padding, which is what its click quad was measured with.
        let (pad_x, pad_y) = label
            .pill
            .map_or((0.0f32, 0.0f32), |pill| (pill.pad_x * dpr, pill.pad_y * dpr));
        let glyph_color = rgba_color(label.color);
        let w = advance + 2.0 * pad_x;
        let h = text_h + 2.0 * pad_y;

        // Along the tangent, the alignment decides where the anchor sits in the
        // label; across it, the gap is a clearance to the NEAREST side, so the
        // far side lands a whole label-height further out.
        let x0 = match label.align {
            ChromeLabelAlign::Start => 0.0,
            ChromeLabelAlign::Center => -w * 0.5,
            ChromeLabelAlign::End => -w,
        };
        let gap_dev = label.gap_px * dpr;
        let near = outward * gap_dev;
        let far = outward * (gap_dev + h);
        // The baseline is lifted off the far side by the descent; a pill is
        // filled between the two sides.
        let y0 = near.min(far);
        let y1 = near.max(far);

        // Paint INSIDE the label's frame: everything below is stated in the
        // label's own coordinates, so a turned label is the upright one drawn
        // through a different basis rather than a second set of arithmetic.
        canvas.save();
        canvas.concat(&Matrix::new_all(
            ux.0, uy.0, ax, //
            ux.1, uy.1, ay, //
            0.0, 0.0, 1.0,
        ));

        if let Some(pill) = label.pill {
            let radius = pill.radius * dpr;
            let tag = RRect::new_rect_xy(Rect::new(x0, y0, x0 + w, y1), radius, radius);
            let mut fill = Paint::default();
            fill.set_anti_alias(true);
            fill.set_style(PaintStyle::Fill);
            fill.set_color(rgba_color(pill.background));
            canvas.draw_rrect(tag, &fill);
            // A hairline drawn inside the tag, so the painted size is the size
            // the producer hit-tests.
            let hairline = HAIRLINE_PX * dpr;
            let mut border = Paint::default();
            border.set_anti_alias(true);
            border.set_style(PaintStyle::Stroke);
            border.set_stroke_width(hairline);
            border.set_color(rgba_color(pill.border));
            let inset = hairline * 0.5;
            let edge = RRect::new_rect_xy(
                Rect::new(x0 + inset, y0 + inset, x0 + w - inset, y1 - inset),
                (radius - inset).max(0.0),
                (radius - inset).max(0.0),
            );
            canvas.draw_rrect(edge, &border);
        }

        let mut paint = Paint::default();
        paint.set_anti_alias(true);
        paint.set_color(glyph_color);
        // `draw_text_blob` anchors at the alphabetic BASELINE, so lift off the
        // label's far side by the descent — without it every label sits roughly
        // one descent too low.
        if let Some(blob) = &glyphs.blob {
            canvas.draw_text_blob(blob, (x0 + pad_x, y1 - pad_y - metrics.descent), &paint);
        }

        canvas.restore();
    }
}

/// Normalize the direction the text reads along. The decoder has already
/// refused a label whose tangent is the origin, so the length here is positive.
fn unit(x: f32, y: f32) -> (f32, f32) {
    let len = x.hypot(y);
    (x / len, y / len)
}

/// Draw the remote-collaborator cursors: each a pointer arrow at the peer's
/// device position plus their name to its lower-right. Extracted verbatim from
/// the inline `paint_chrome` cursor loop.
pub(super) fn draw_cursors(
    canvas: &Canvas,
    chrome: &ChromeState,
    viewport: &Viewport,
    fonts: &FontStore,
    dpr: f32,
) {
    let typeface = fonts.inter_typeface();
    for cursor in &chrome.cursors {
        let (px, py) = world_to_device(cursor.x, cursor.y, viewport);
        let color = rgba_color(cursor.color);
        draw_cursor_arrow(canvas, px, py, color, dpr);

        if let Some(typeface) = typeface {
            if !cursor.name.is_empty() {
                let font_px = 11.0 * dpr;
                let font = Font::from_typeface(typeface.clone(), font_px);
                let mut paint = Paint::default();
                paint.set_anti_alias(true);
                paint.set_color(color);
                // Name sits to the lower-right of the arrow tip.
                let nx = px + CURSOR_ARROW_PX * dpr;
                let ny = py + (CURSOR_ARROW_PX + TEXT_GAP_PX) * dpr;
                if let Some(blob) = TextBlob::from_str(&cursor.name, &font) {
                    canvas.draw_text_blob(&blob, (nx, ny), &paint);
                }
            }
        }
    }
}

/// A small filled arrow (pointer) at device `(px, py)`, pointing down-right like a
/// standard OS cursor. Size is constant device px (`* dpr`).
fn draw_cursor_arrow(canvas: &Canvas, px: f32, py: f32, color: Color, dpr: f32) {
    let s = CURSOR_ARROW_PX * dpr;
    let mut pb = PathBuilder::new();
    // Tip at (px, py); a narrow arrowhead with a tail notch (classic pointer).
    pb.move_to((px, py));
    pb.line_to((px, py + s));
    pb.line_to((px + s * 0.30, py + s * 0.72));
    pb.line_to((px + s * 0.72, py + s * 0.72));
    pb.close();
    let path = pb.detach();

    let mut fill = Paint::default();
    fill.set_anti_alias(true);
    fill.set_style(PaintStyle::Fill);
    fill.set_color(color);
    canvas.draw_path(&path, &fill);

    // A thin white outline so the arrow stays visible over any content.
    let mut border = Paint::default();
    border.set_anti_alias(true);
    border.set_style(PaintStyle::Stroke);
    border.set_color(Color::WHITE);
    border.set_stroke_width(HAIRLINE_PX * dpr);
    canvas.draw_path(&path, &border);
}
