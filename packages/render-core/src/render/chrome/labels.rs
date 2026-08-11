//! Text overlays: container-name labels and selection size badges above their
//! box + remote-collaborator cursors (pointer arrow + name). All run LAST in the
//! `paint_chrome` back-to-front pass (on top of every other chrome element).

use super::consts::{CONTAINER_LABEL_GAP_PX, CURSOR_ARROW_PX, HAIRLINE_PX, TEXT_GAP_PX};
use super::project::{device_corners, world_to_device};
use crate::render::Viewport;
use crate::render::paints::rgba_color;
use crate::scene::chrome_state::ChromeState;
use crate::text::fonts::FontStore;
use skia_safe::{Canvas, Color, Font, Paint, PaintStyle, PathBuilder, TextBlob};

/// Draw the container-name labels above their boxes. Caller applies the LOD gate
/// (`show_labels` + non-empty) before calling — this draws whatever labels it's
/// handed, exactly as the inline `paint_chrome` loop did.
pub(super) fn draw_labels(
    canvas: &Canvas,
    chrome: &ChromeState,
    viewport: &Viewport,
    fonts: &FontStore,
    dpr: f32,
) {
    if let Some(typeface) = fonts.inter_typeface() {
        for label in &chrome.labels {
            if label.text.is_empty() {
                continue;
            }
            let corners = device_corners(&label.bbox, viewport);
            // The text's bottom-left sits `CONTAINER_LABEL_GAP_PX` above the
            // node's rotated top-left corner. Skia's draw_text_blob anchors
            // at the alphabetic BASELINE, so lift by the font's descent —
            // without it every label sits roughly one descent too low.
            let font_px = label.font_size * dpr;
            let font = Font::from_typeface(typeface.clone(), font_px);
            let (_, metrics) = font.metrics();
            let (tl, tr) = (corners[0], corners[1]);
            // The size badge right-aligns to the top-RIGHT corner (its advance
            // width pulled back from it), every other label left-aligns at the
            // top-LEFT — so a selected container's name and its size badge sit
            // at opposite ends of the same edge and never overlap.
            let (anchor, baseline_x) = if label.size_badge {
                let (advance, _) = font.measure_str(&label.text, None);
                (tr, tr.0 - advance)
            } else {
                (tl, tl.0)
            };
            let baseline_y = anchor.1 - CONTAINER_LABEL_GAP_PX * dpr - metrics.descent;
            let mut paint = Paint::default();
            paint.set_anti_alias(true);
            paint.set_color(rgba_color(label.color));
            if let Some(blob) = TextBlob::from_str(&label.text, &font) {
                canvas.draw_text_blob(&blob, (baseline_x, baseline_y), &paint);
            }
        }
    }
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
