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

use crate::scene::paint_data::{LetterSpacingUnit, LineHeightUnit, TextCase, TextDecoration as Deco};
use crate::text::doc::{TextData, TextParagraph, TextSpan};
use crate::text::fonts::{font_style, FontStore};
use skia_safe::{
    font_arguments::{variation_position::Coordinate, VariationPosition},
    textlayout::{
        Paragraph, ParagraphBuilder, ParagraphStyle, RectHeightStyle, RectWidthStyle,
        TextDecoration as SkDeco, TextDecorationStyle, TextStyle,
    },
    Canvas, Color, FontArguments, FourByteTag, Paint, Rect,
};

/// A list marker (bullet / number) prefix for a paragraph. B.6 fills this in;
/// B.1 always leaves it `None` (no list rendering yet).
pub struct ListPrefix {
    pub glyph: String,
    pub x: f32,
    pub font_size: f32,
}

/// One self-painted underline segment for decision D5 — a run that carries an
/// explicit `decoration_offset`. SkParagraph has no underline-offset control, so
/// for these runs we SUPPRESS Skia's underline and draw it ourselves at the
/// requested offset. The geometry is computed ONCE in `layout_text` (from the
/// run's painted rects) and only blitted as a thin rect in `paint_text` — the
/// layout-vs-paint split holds (no `get_rects_for_range` in the paint path).
/// Coordinates are PARAGRAPH-LOCAL: x0/x1 along the inline axis, `baseline_y`
/// the run's baseline within the paragraph; `paint_text` adds the node origin +
/// the paragraph's block offset. Common case (no offset) leaves the vec empty.
pub struct DecorationOverlay {
    /// Index of the owning paragraph in `CachedText.paragraphs`.
    pub paragraph: usize,
    pub x0: f32,
    pub x1: f32,
    /// Run baseline (paragraph-local y); the line sits at `baseline_y + offset`.
    pub baseline_y: f32,
    pub offset: f32,
    pub thickness: f32,
    /// Premultiplied-source ARGB color for the line.
    pub color: Color,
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
    /// Self-painted underline segments for D5 offset runs (empty in the common
    /// no-offset case — those runs use Skia's native decoration instead).
    pub decoration_overlays: Vec<DecorationOverlay>,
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
    let mut decoration_overlays = Vec::new();
    let mut block_y = 0.0_f32;
    for (pi, para) in text.paragraphs.iter().enumerate() {
        let mut paragraph = build_paragraph(fonts, para, box_w);
        paragraph.layout(box_w);
        // D5: for any run carrying an explicit `decoration_offset` + underline,
        // Skia's underline was suppressed in `span_to_text_style` — measure the
        // run's painted extent now (cached) so `paint_text` can draw it itself.
        collect_decoration_overlays(&paragraph, para, pi, &mut decoration_overlays);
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
        decoration_overlays,
    }
}

/// True when this run takes the D5 self-painted-underline path: it has an
/// explicit offset AND carries an underline. (Strike stays Skia's center line.)
fn has_offset_underline(span: &TextSpan) -> bool {
    span.decoration_offset != 0.0
        && matches!(span.decoration, Deco::Underline | Deco::UnderlineStrike)
}

/// Measure each D5 offset-underline run's painted x-extent + baseline against an
/// ALREADY-laid-out paragraph and push a `DecorationOverlay`. The span text is
/// added to the builder in order, so each run owns the UTF-16 code-unit range
/// `[cursor, cursor + span.text.len_utf16())` — we accumulate `cursor` as we go.
/// `get_rects_for_range` is called HERE (in the pre-pass), never in paint.
fn collect_decoration_overlays(
    paragraph: &Paragraph,
    para: &TextParagraph,
    paragraph_index: usize,
    out: &mut Vec<DecorationOverlay>,
) {
    let mut cursor = 0usize; // running UTF-16 code-unit offset within the paragraph
    for span in &para.spans {
        let len16 = span.text.encode_utf16().count();
        if has_offset_underline(span) && len16 > 0 {
            let rects = paragraph.get_rects_for_range(
                cursor..cursor + len16,
                RectHeightStyle::Max,
                RectWidthStyle::Tight,
            );
            if let (Some(first), Some(last)) = (rects.first(), rects.last()) {
                // The run's painted band: left of the first box, right of the
                // last, baseline approximated as the box bottom (Max height
                // style → glyph descent edge, where an underline naturally sits).
                let x0 = first.rect.left;
                let x1 = last.rect.right;
                let baseline_y = first.rect.bottom;
                let thickness = if span.decoration_thickness > 0.0 {
                    span.decoration_thickness
                } else {
                    (span.font_size * 0.075).max(1.0)
                };
                let dc = span.decoration_color;
                let color = if dc != 0 {
                    Color::from_argb(
                        (dc & 0xff) as u8,
                        ((dc >> 24) & 0xff) as u8,
                        ((dc >> 16) & 0xff) as u8,
                        ((dc >> 8) & 0xff) as u8,
                    )
                } else {
                    let c = span.color;
                    Color::from_argb(
                        (c & 0xff) as u8,
                        ((c >> 24) & 0xff) as u8,
                        ((c >> 16) & 0xff) as u8,
                        ((c >> 8) & 0xff) as u8,
                    )
                };
                out.push(DecorationOverlay {
                    paragraph: paragraph_index,
                    x0,
                    x1,
                    baseline_y,
                    offset: span.decoration_offset,
                    thickness,
                    color,
                });
            }
        }
        cursor += len16;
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

    // D5: blit the cached self-painted underline segments (offset runs). The
    // line sits at the run's baseline + the requested offset, in the SAME space
    // the glyphs were painted (node origin + the paragraph's block offset). This
    // is pure draw — geometry was measured in `layout_text`, none here.
    for ov in &cached.decoration_overlays {
        let px = x + cached.x_origins[ov.paragraph];
        let py = y + v_offset + cached.block_offsets[ov.paragraph];
        let top = py + ov.baseline_y + ov.offset;
        let mut paint = Paint::default();
        paint.set_anti_alias(true);
        paint.set_color(ov.color);
        canvas.draw_rect(
            Rect::from_xywh(px + ov.x0, top, ov.x1 - ov.x0, ov.thickness),
            &paint,
        );
    }
}

/// Transform a run's source text per `text_case`, returning the transformed
/// string AND a glyph→source-code-unit map (each output char → its source char
/// index), so the caret read-back (C.1) can map painted positions back to PM
/// source positions even when the transform changes length (e.g. 'ß' → "SS"
/// under UPPER). SmallCaps does NOT transform the string (it's an OpenType
/// `smcp` font feature) → identity. Title/Upper/Lower are our own logic.
pub fn apply_text_case(src: &str, case: TextCase) -> (String, Vec<u32>) {
    match case {
        TextCase::None | TextCase::SmallCaps => {
            (src.to_string(), (0..src.chars().count() as u32).collect())
        }
        TextCase::Upper => map_transform(src, |c| c.to_uppercase().collect::<String>()),
        TextCase::Lower => map_transform(src, |c| c.to_lowercase().collect::<String>()),
        TextCase::Title => title_case_with_map(src),
    }
}

/// Apply a per-char transform `f` (whose output may be 0+ chars, e.g. 'ß' →
/// "SS") and build the parallel source-index map: every output char records the
/// source char index it derived from.
fn map_transform(src: &str, f: impl Fn(char) -> String) -> (String, Vec<u32>) {
    let mut out = String::new();
    let mut map = Vec::new();
    for (i, ch) in src.chars().enumerate() {
        let t = f(ch);
        for _ in t.chars() {
            map.push(i as u32);
        }
        out.push_str(&t);
    }
    (out, map)
}

/// Title case: uppercase the first letter of each whitespace-delimited word,
/// lowercase the rest — same source-index map mechanics as `map_transform`
/// (one map entry per output char). Word boundary resets on any whitespace.
fn title_case_with_map(src: &str) -> (String, Vec<u32>) {
    let mut out = String::new();
    let mut map = Vec::new();
    let mut at_word_start = true;
    for (i, ch) in src.chars().enumerate() {
        let t = if ch.is_whitespace() {
            at_word_start = true;
            ch.to_string()
        } else if at_word_start {
            at_word_start = false;
            ch.to_uppercase().collect::<String>()
        } else {
            ch.to_lowercase().collect::<String>()
        };
        for _ in t.chars() {
            map.push(i as u32);
        }
        out.push_str(&t);
    }
    (out, map)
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
        // textCase: UPPER/LOWER/TITLE transform the string before shaping;
        // SMALL-CAPS leaves it untouched (handled via the `smcp` font feature in
        // `span_to_text_style`). The `_map` (glyph→source-code-unit) is for the
        // caret read-back C.1, which isn't built yet.
        // TODO(C.1): thread the case map for caret mapping (store alongside the
        // span in the layout cache once the read-back consumer lands).
        let (text, _map) = apply_text_case(&span.text, span.text_case);
        builder.add_text(&text);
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

    apply_decoration(&mut style, span);

    // Small-caps is the one textCase variant that is NOT a string transform —
    // it renders small-capital letterforms via the OpenType `smcp` feature where
    // the font supports it (Inter does). UPPER/LOWER/TITLE need no feature: they
    // already arrive as transformed strings (see `apply_text_case`).
    if span.text_case == TextCase::SmallCaps {
        style.add_font_feature("smcp", 1);
    }

    style
}

/// Decoration (underline / strikethrough / combined) + sub-marks (style, color,
/// thickness), the SkParagraph-native default path. D5 hybrid: when the run
/// carries an explicit `decoration_offset` (and an underline), SUPPRESS Skia's
/// underline bit here — `layout_text` records a self-painted segment instead so
/// the offset is honored — but KEEP a combined strikethrough (Skia's center
/// line, which the schema doesn't offset). No offset → fully Skia-native.
fn apply_decoration(style: &mut TextStyle, span: &TextSpan) {
    let suppress_underline = has_offset_underline(span);
    let deco = match span.decoration {
        Deco::Underline => {
            if suppress_underline {
                SkDeco::NO_DECORATION
            } else {
                SkDeco::UNDERLINE
            }
        }
        Deco::Strike => SkDeco::LINE_THROUGH,
        Deco::UnderlineStrike => {
            if suppress_underline {
                // Offset underline goes to the overlay; Skia still draws strike.
                SkDeco::LINE_THROUGH
            } else {
                SkDeco::UNDERLINE | SkDeco::LINE_THROUGH
            }
        }
        Deco::None => SkDeco::NO_DECORATION,
    };

    if deco == SkDeco::NO_DECORATION {
        return;
    }
    style.set_decoration_type(deco);

    // `decoration_color == 0` means "use the text color" — leave Skia's default
    // (it tracks the run color). A non-zero value is a straight 0xRRGGBBAA.
    if span.decoration_color != 0 {
        let c = span.decoration_color;
        style.set_decoration_color(Color::from_argb(
            (c & 0xff) as u8,
            ((c >> 24) & 0xff) as u8,
            ((c >> 16) & 0xff) as u8,
            ((c >> 8) & 0xff) as u8,
        ));
    }

    style.set_decoration_style(match span.decoration_style {
        1 => TextDecorationStyle::Wavy,
        2 => TextDecorationStyle::Dotted,
        3 => TextDecorationStyle::Dashed,
        _ => TextDecorationStyle::Solid,
    });

    // `decoration_thickness` is px; Skia wants a MULTIPLIER of the font's own
    // default decoration thickness. Approximate the font default as ~7.5% of the
    // font size (floored so tiny fonts don't divide by ~0) and map px → ratio so
    // a visibly-thick px value reads thick. `0` keeps Skia's default (1.0).
    if span.decoration_thickness > 0.0 {
        let font_default = (span.font_size * 0.075).max(0.5);
        style.set_decoration_thickness_multiplier(
            (span.decoration_thickness / font_default).max(0.1),
        );
    }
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
    fn upper_preserves_grapheme_count_mapping() {
        let (t, map) = apply_text_case("aß", TextCase::Upper); // ß → "SS"
        assert_eq!(t, "ASS");
        assert_eq!(map, vec![0, 1, 1]); // out chars A,S,S → source idx 0,1,1
    }

    #[test]
    fn lower_and_title_and_smallcaps_map_correctly() {
        // Lower: identity-length mapping.
        let (t, map) = apply_text_case("HeLLo", TextCase::Lower);
        assert_eq!(t, "hello");
        assert_eq!(map, vec![0, 1, 2, 3, 4]);

        // Title: first letter of each whitespace word uppercased, rest lower.
        let (t, map) = apply_text_case("hello world", TextCase::Title);
        assert_eq!(t, "Hello World");
        assert_eq!(map, vec![0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);

        // SmallCaps does NOT transform the string (it's a font feature) → identity.
        let (t, map) = apply_text_case("abc", TextCase::SmallCaps);
        assert_eq!(t, "abc");
        assert_eq!(map, vec![0, 1, 2]);

        // None → identity.
        let (t, map) = apply_text_case("abc", TextCase::None);
        assert_eq!(t, "abc");
        assert_eq!(map, vec![0, 1, 2]);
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
