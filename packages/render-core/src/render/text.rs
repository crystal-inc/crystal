//! Production text painting (phase 5, B.1) — the SPEED MECHANISM.
//!
//! The hard invariant of this module is the LAYOUT-vs-PAINT split:
//!
//!   * `layout_text(...)` is EXPENSIVE — it builds + lays out one `SkParagraph`
//!     per logical paragraph (HarfBuzz shaping + ICU line breaking). It runs in
//!     the `render()` PRE-PASS, ONCE per node, only when that node's cache is
//!     missing or stale (its content version or its layout box width changed).
//!     The result is a `CachedText` keyed by node id in the render-side cache.
//!
//!   * `paint_text(...)` is CHEAP and runs PER DIRTY TILE — it ONLY calls
//!     `paragraph.paint()` on the already-laid-out paragraphs (reusing cached
//!     glyph blobs). It NEVER lays out. The tile clip discards off-tile parts.
//!
//! This is how Figma/Penpot stay fast: shaping is paid once, painting is paid
//! per tile but is just a blob blit. Getting this split right is foundational —
//! every later Part-B task builds on it.
//!
//! TWIN INVARIANT: the cached `Paragraph` is a Skia handle, so `CachedText`
//! lives in the render-side cache (`wasm_api.rs` `RenderState.text_layout`),
//! NEVER in `scene/` (the scene mirror stays Skia-free).

use crate::scene::paint_data::{LetterSpacingUnit, LineHeightUnit};
use crate::text::doc::{TextData, TextParagraph, TextSpan};
use crate::text::fonts::{font_style, FontStore};
use skia_safe::{
    font_arguments::{variation_position::Coordinate, VariationPosition},
    textlayout::{Paragraph, ParagraphBuilder, ParagraphStyle, TextStyle},
    Canvas, Color, FontArguments, FourByteTag,
};

/// A list marker (bullet / number) prefix for a paragraph. B.6 fills this in;
/// B.1 always leaves it `None` (no list rendering yet).
pub struct ListPrefix {
    pub glyph: String,
    pub x: f32,
    pub font_size: f32,
}

/// A text node's laid-out paragraphs + derived metrics. Built ONCE per
/// content/size change by `layout_text` (the pre-pass); `paint_text` reads it.
/// Holds Skia `Paragraph` handles → lives render-side (the scene mirror stays
/// Skia-free, per the twin invariant).
pub struct CachedText {
    /// Matches the node's text-upsert version (`ShapesPool::version_of`). The
    /// pre-pass re-lays out when the live version diverges from this.
    pub version: u64,
    /// The constraint width the paragraphs were laid out at. A change to the
    /// node's box width forces a re-layout (wrapping depends on it).
    pub box_w: f32,
    /// One laid-out paragraph per logical paragraph, in document order.
    pub paragraphs: Vec<Paragraph>,
    /// Cumulative block-axis (y) offset of each paragraph's top. B.6 adds
    /// paragraph spacing; B.1 stacks paragraphs by their measured heights.
    pub block_offsets: Vec<f32>,
    /// Per-paragraph x origin. B.6 fills indent / list-marker offsets; 0.0 here.
    pub x_origins: Vec<f32>,
    /// List markers per paragraph. B.6 fills these; `None` everywhere in B.1.
    pub prefixes: Vec<Option<ListPrefix>>,
    /// Total block height of all paragraphs stacked. B.7 (vertical-align) and
    /// the textExtents read-back consume this.
    pub total_height: f32,
}

/// Read-only access to the laid-out text of a node, handed to the paint walk
/// for one frame (mirrors `ImageProvider` / `InstanceProvider`). The pre-pass in
/// `wasm_api` owns the `CachedText` map (`RenderState.text_layout`) + the layout
/// pre-pass and passes a read-only provider in; a miss (node not yet laid out /
/// greeked) paints nothing. Keeps `paint.rs` free of the wasm_api cache type.
pub trait TextLayoutProvider {
    fn layout(&self, node_id: u32) -> Option<&CachedText>;
}

/// A `TextLayoutProvider` that always misses — for tests / snapshots that don't
/// drive a layout cache (text in an instance snapshot is deferred).
pub struct EmptyTextLayoutProvider;

impl TextLayoutProvider for EmptyTextLayoutProvider {
    fn layout(&self, _node_id: u32) -> Option<&CachedText> {
        None
    }
}

/// PRE-PASS (EXPENSIVE): lay out `text` at constraint width `box_w`, stamping
/// `version` onto the result. Builds + lays out one `SkParagraph` per logical
/// paragraph. Call ONLY when a node's cache is missing or stale — NEVER from
/// `paint_text`.
pub fn layout_text(fonts: &FontStore, text: &TextData, box_w: f32, version: u64) -> CachedText {
    let mut paragraphs = Vec::with_capacity(text.paragraphs.len());
    let mut block_offsets = Vec::with_capacity(text.paragraphs.len());
    let mut x_origins = Vec::with_capacity(text.paragraphs.len());
    let mut prefixes = Vec::with_capacity(text.paragraphs.len());
    let mut block_y = 0.0_f32;
    for para in &text.paragraphs {
        let mut paragraph = build_paragraph(fonts, para, box_w);
        paragraph.layout(box_w);
        block_offsets.push(block_y);
        x_origins.push(0.0);
        prefixes.push(None);
        block_y += paragraph.height();
        paragraphs.push(paragraph);
    }
    CachedText {
        version,
        box_w,
        paragraphs,
        block_offsets,
        x_origins,
        prefixes,
        total_height: block_y,
    }
}

/// PER-TILE PAINT (CHEAP): draw the already-laid-out paragraphs at node-local
/// origin `(x, y)`, shifted by the vertical-align offset `v_offset` (B.7; 0.0
/// in B.1). Reuses the cached glyph blobs — the tile clip on the canvas
/// discards the off-tile parts. Does NO layout. `fonts` is taken for the
/// list-marker prefix path (B.6); B.1 doesn't read it yet.
pub fn paint_text(
    canvas: &Canvas,
    _fonts: &FontStore,
    cached: &CachedText,
    x: f32,
    y: f32,
    v_offset: f32,
) {
    for (i, para) in cached.paragraphs.iter().enumerate() {
        para.paint(
            canvas,
            (x + cached.x_origins[i], y + v_offset + cached.block_offsets[i]),
        );
    }
}

/// Build (NOT lay out) one `SkParagraph` from a decoded `TextParagraph`. Each
/// span pushes its own `TextStyle` so per-run font/size/color apply. The
/// paragraph's `align` maps to the Skia `TextAlign` (B.3) so Left/Center/Right
/// position the line within `box_w` and Justify stretches inter-word slack on
/// every line but the last.
fn build_paragraph(fonts: &FontStore, para: &TextParagraph, _box_w: f32) -> Paragraph {
    use skia_safe::textlayout::TextAlign as SkAlign;
    let mut pstyle = ParagraphStyle::new();
    pstyle.set_text_align(match para.align {
        crate::scene::paint_data::TextAlign::Left => SkAlign::Left,
        crate::scene::paint_data::TextAlign::Center => SkAlign::Center,
        crate::scene::paint_data::TextAlign::Right => SkAlign::Right,
        crate::scene::paint_data::TextAlign::Justify => SkAlign::Justify,
    });
    // `new` takes `impl Into<FontCollection>`; the collection is ref-counted, so
    // a clone is cheap and shares the underlying provider (spike-proven shape).
    let mut builder = ParagraphBuilder::new(&pstyle, fonts.collection().clone());
    for span in &para.spans {
        builder.push_style(&span_to_text_style(span));
        builder.add_text(&span.text);
        builder.pop();
    }
    builder.build()
}

/// Map a decoded `TextSpan` to a Skia `TextStyle`. Family resolves by the run's
/// `font_alias` (e.g. `inter-400-normal` for bundled Inter), the key the
/// `FontStore` registers under. The fallback chain is appended in B.10.
fn span_to_text_style(span: &TextSpan) -> TextStyle {
    let mut style = TextStyle::new();
    style.set_font_size(span.font_size);
    style.set_font_families(&[span.font_alias.as_str()]);
    // Wire color is straight `0xRRGGBBAA`; Skia ARGB wants (a, r, g, b).
    let c = span.color;
    style.set_color(Color::from_argb(
        (c & 0xff) as u8,
        ((c >> 24) & 0xff) as u8,
        ((c >> 16) & 0xff) as u8,
        ((c >> 8) & 0xff) as u8,
    ));

    // Letter spacing: percent is relative to the run's font size; px is absolute.
    let letter_spacing = match span.letter_spacing_unit {
        LetterSpacingUnit::Percent => span.letter_spacing / 100.0 * span.font_size,
        LetterSpacingUnit::Px => span.letter_spacing,
    };
    style.set_letter_spacing(letter_spacing);

    // Line height (B.3). Skia's `set_height` is a MULTIPLIER of the font size,
    // so px / percent line heights are converted to a ratio. `Auto` keeps the
    // font's own metrics (no override). `set_half_leading(true)` centers the
    // glyph band within the line box — matches Figma's centered leading and the
    // current PixiJS renderer's vertical centering.
    match span.line_height_unit {
        LineHeightUnit::Auto => {
            style.set_height_override(false);
        }
        LineHeightUnit::Px => {
            style.set_height(span.line_height / span.font_size.max(1.0));
            style.set_height_override(true);
            style.set_half_leading(true);
        }
        LineHeightUnit::Percent => {
            style.set_height(span.line_height / 100.0);
            style.set_height_override(true);
            style.set_half_leading(true);
        }
    }

    // Weight + slant. For the bundled VARIABLE Inter all four weight/style
    // aliases resolve the SAME variable typeface at its default instance (≈400),
    // so `set_font_style` alone can't make 700 heavier — the real weight comes
    // from the `wght` axis below. Italic note: the bundled Inter variable TTF is
    // ROMAN (no slant/italic axis), so true italic isn't available from it;
    // `Slant::Italic` lets Skia SYNTHESIZE an oblique (skew), acceptable for v1.
    // True italic needs the dedicated italic Inter face (deferred — A.3 bundled
    // the roman face only).
    style.set_font_style(font_style(span.font_weight, span.italic));

    // Variable `wght` axis — instances the variable Inter to the run's actual
    // weight (e.g. 700), the only way bold renders heavier than regular off a
    // single variable file. `set_variation_design_position` consumes + borrows
    // the coordinate slice, and `set_font_arguments` COPIES the args' contents
    // into the style, so `coords`/`args` only need to outlive this call.
    let coords = [Coordinate {
        axis: FourByteTag::from_chars('w', 'g', 'h', 't'),
        value: span.font_weight as f32,
    }];
    let args = FontArguments::new().set_variation_design_position(VariationPosition {
        coordinates: &coords,
    });
    style.set_font_arguments(Some(&args));

    style
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::scene::paint_data::{
        LetterSpacingUnit, LineHeightUnit, ListStyle, TextAlign, TextCase, TextDecoration,
    };

    fn span(text: &str, alias: &str, size: f32, color: u32) -> TextSpan {
        TextSpan {
            font_id: 0,
            font_alias: alias.to_string(),
            pm_start: 0,
            text: text.to_string(),
            font_size: size,
            font_weight: 400,
            color,
            letter_spacing: 0.0,
            letter_spacing_unit: LetterSpacingUnit::default(),
            line_height: 0.0,
            line_height_unit: LineHeightUnit::default(),
            italic: false,
            text_case: TextCase::default(),
            decoration: TextDecoration::default(),
            decoration_style: 0,
            decoration_color: 0,
            decoration_thickness: 0.0,
            decoration_offset: 0.0,
        }
    }

    fn paragraph(spans: Vec<TextSpan>) -> TextParagraph {
        TextParagraph {
            align: TextAlign::default(),
            list_style: ListStyle::default(),
            paragraph_spacing: 0.0,
            paragraph_indent: 0.0,
            list_level: 0,
            spans,
        }
    }

    #[test]
    fn layout_produces_one_paragraph_per_logical_paragraph_with_stacked_offsets() {
        let fonts = FontStore::with_bundled();
        let text = TextData {
            paragraphs: vec![
                paragraph(vec![span("The quick brown fox", "inter-400-normal", 24.0, 0x000000FF)]),
                paragraph(vec![span("jumps over", "inter-400-normal", 24.0, 0x000000FF)]),
            ],
            ..Default::default()
        };
        let cached = layout_text(&fonts, &text, 1000.0, 7);

        assert_eq!(cached.version, 7);
        assert_eq!(cached.box_w, 1000.0);
        assert_eq!(cached.paragraphs.len(), 2);
        assert_eq!(cached.block_offsets.len(), 2);
        // First paragraph sits at the top; the second is below it.
        assert_eq!(cached.block_offsets[0], 0.0);
        assert!(cached.block_offsets[1] > 0.0);
        assert!(cached.total_height >= cached.block_offsets[1]);
        // B.1 leaves indent + list markers untouched.
        assert_eq!(cached.x_origins, vec![0.0, 0.0]);
        assert!(cached.prefixes.iter().all(|p| p.is_none()));
    }

    #[test]
    fn empty_text_lays_out_to_zero_paragraphs() {
        let fonts = FontStore::with_bundled();
        let cached = layout_text(&fonts, &TextData::default(), 500.0, 1);
        assert!(cached.paragraphs.is_empty());
        assert_eq!(cached.total_height, 0.0);
    }

    #[test]
    fn narrower_box_wraps_to_a_taller_layout() {
        // The layout box width drives wrapping — a narrow box is taller. This
        // is exactly why a box-width change must invalidate the cache.
        let fonts = FontStore::with_bundled();
        let text = TextData {
            paragraphs: vec![paragraph(vec![span(
                "The quick brown fox jumps over the lazy dog",
                "inter-400-normal",
                24.0,
                0x000000FF,
            )])],
            ..Default::default()
        };
        let wide = layout_text(&fonts, &text, 2000.0, 1);
        let narrow = layout_text(&fonts, &text, 120.0, 1);
        assert!(narrow.total_height > wide.total_height);
    }
}
