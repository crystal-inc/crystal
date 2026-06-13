//! THROWAWAY phase-5 GATE-2 caret spike.
//!
//! Proves that the caret/selection GEOMETRY can come from the SAME `SkParagraph`
//! layout that paints the glyphs — so a DOM caret overlay positioned from
//! `caret_rect_for_pos` can never drift from the painted text.
//!
//! This is deliberately minimal: ONE paragraph, Inter 24px black, no tile
//! pipeline, no run styling. The production text subsystem (C.1–C.4) supersedes
//! all of this; nothing here should be treated as the real design.

use crate::text::fonts::FontStore;
use skia_safe::{
    textlayout::{
        Paragraph, ParagraphBuilder, ParagraphStyle, RectHeightStyle, RectWidthStyle, TextStyle,
    },
    Color,
};

/// Spike layout constants — must match the JS-side paint origin so the returned
/// caret rect lands in the SAME coordinate space the glyphs were painted in.
pub const PAINT_ORIGIN_X: f32 = 40.0;
pub const PAINT_ORIGIN_Y: f32 = 80.0;
pub const FONT_SIZE: f32 = 24.0;

/// Build ONE laid-out `Paragraph` from `text`, wrapped at `box_w`.
/// Inter 24px black, family `inter-400-normal` (a bundled alias).
pub fn layout_text(fonts: &FontStore, text: &str, box_w: f32) -> Paragraph {
    let para_style = ParagraphStyle::new();
    // `new` takes `impl Into<FontCollection>`; FontCollection is ref-counted, so
    // a clone is cheap and shares the underlying provider.
    let mut builder = ParagraphBuilder::new(&para_style, fonts.collection().clone());

    let mut text_style = TextStyle::new();
    text_style.set_font_families(&["inter-400-normal"]);
    text_style.set_font_size(FONT_SIZE);
    text_style.set_color(Color::BLACK);
    builder.push_style(&text_style);

    builder.add_text(text);
    let mut paragraph = builder.build();
    paragraph.layout(box_w);
    paragraph
}

/// Caret rect for UTF-16-code-unit `pos` against `paragraph`, in the SAME coords
/// the glyphs were painted (offset by the paint origin).
///
/// Penpot's exact `get_rects_for_range` call. For `pos` at/after end-of-text we
/// fall back to `pos-1..pos` and take the RIGHT edge (the trailing caret).
/// Returns `(x, y, height)`.
pub fn caret_rect_for_pos(paragraph: &Paragraph, pos: usize) -> (f32, f32, f32) {
    // skia paragraph ranges are over UTF-16 code units (Dart/Flutter heritage),
    // which the JS side also speaks — so `pos` from a JS string index maps 1:1.
    let leading = paragraph.get_rects_for_range(
        pos..pos + 1,
        RectHeightStyle::Max,
        RectWidthStyle::Tight,
    );
    if let Some(tb) = leading.first() {
        let r = tb.rect;
        return (
            r.left + PAINT_ORIGIN_X,
            r.top + PAINT_ORIGIN_Y,
            r.height(),
        );
    }

    // End-of-text (or empty range): take the trailing edge of the preceding cluster.
    if pos > 0 {
        let trailing = paragraph.get_rects_for_range(
            pos - 1..pos,
            RectHeightStyle::Max,
            RectWidthStyle::Tight,
        );
        if let Some(tb) = trailing.first() {
            let r = tb.rect;
            return (
                r.right + PAINT_ORIGIN_X,
                r.top + PAINT_ORIGIN_Y,
                r.height(),
            );
        }
    }

    // Empty paragraph: caret sits at the origin with a nominal line height.
    (PAINT_ORIGIN_X, PAINT_ORIGIN_Y, FONT_SIZE * 1.2)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn caret_advances_across_glyphs() {
        let fonts = FontStore::with_bundled();
        let para = layout_text(&fonts, "The quick brown fox", 1000.0);
        let (x0, _, h0) = caret_rect_for_pos(&para, 0);
        let (x1, _, _) = caret_rect_for_pos(&para, 1);
        let (x_end, _, _) = caret_rect_for_pos(&para, 19);
        // Caret must advance left-to-right and have a positive line height.
        assert!(x1 > x0, "caret should advance: {x0} -> {x1}");
        assert!(x_end > x1, "end caret should be past char 1");
        assert!(h0 > 0.0, "caret height should be positive");
        // Origin offset is applied.
        assert!(x0 >= PAINT_ORIGIN_X - 0.5);
    }
}
