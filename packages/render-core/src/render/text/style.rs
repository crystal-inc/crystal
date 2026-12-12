//! Span → Skia `TextStyle` / `Paragraph`: font family + fallback chain, weight
//! and optical-size axes, letter/line spacing, decorations, and the self-painted
//! offset-underline overlays.

use skia_safe::{
    font_arguments::{variation_position::Coordinate, VariationPosition},
    textlayout::{
        Paragraph, ParagraphBuilder, ParagraphStyle, RectHeightStyle, RectWidthStyle, StrutStyle,
        TextDecoration as SkDeco, TextDecorationStyle, TextStyle,
    },
    FontArguments, FourByteTag,
};

use crate::render::paints::rgba_color;
use crate::scene::paint_data::{
    LetterSpacingUnit, LineHeightUnit, TextCase, TextDecoration as Deco,
};
use crate::text::doc::{TextParagraph, TextSpan};
use crate::text::fonts::{font_style, FontStore};

use super::apply_text_case;
use super::DecorationOverlay;

/// The spacing Skia applies to one run, in px. Kept beside style construction so
/// canonical layout removes the exact same value from Skia's two outer edges.
pub(super) fn letter_spacing_px(span: &TextSpan) -> f32 {
    match span.letter_spacing_unit {
        LetterSpacingUnit::Percent => span.letter_spacing / 100.0 * span.font_size,
        LetterSpacingUnit::Px => span.letter_spacing,
    }
}

/// True when this run takes the D5 self-painted-underline path: it has an
/// explicit offset AND carries an underline. (Strike stays Skia's center line.)
pub(super) fn has_offset_underline(span: &TextSpan) -> bool {
    span.decoration_offset != 0.0
        && matches!(span.decoration, Deco::Underline | Deco::UnderlineStrike)
}

/// Measure each D5 offset-underline run's painted x-extent + baseline against an
/// ALREADY-laid-out paragraph and push a `DecorationOverlay`. The span text is
/// added to the builder in order, so each run owns the UTF-16 code-unit range
/// `[cursor, cursor + span.text.len_utf16())`. We accumulate `cursor` as we go.
/// `get_rects_for_range` is called HERE (in the pre-pass), never in paint.
pub(super) fn collect_decoration_overlays(
    paragraph: &Paragraph,
    para: &TextParagraph,
    paragraph_index: usize,
    out: &mut Vec<DecorationOverlay>,
) {
    let mut cursor = 0usize; // running UTF-16 code-unit offset within the paragraph
    for (span_index, span) in para.spans.iter().enumerate() {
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
                    rgba_color(dc)
                } else {
                    rgba_color(super::fills::decoration_rgba(&span.fills))
                };
                out.push(DecorationOverlay {
                    paragraph: paragraph_index,
                    span: span_index,
                    x0,
                    x1,
                    baseline_y,
                    offset: span.decoration_offset,
                    thickness,
                    color,
                    inherited_span: (dc == 0).then_some(span_index),
                    fill_paints: None,
                });
            }
        }
        cursor += len16;
    }
}

/// Rewrites a span's style while a paragraph is built.
pub(super) type SpanStyleTransform<'a> = &'a dyn Fn(&TextStyle, &TextSpan) -> TextStyle;

/// Build (NOT lay out) one `SkParagraph` from a decoded `TextParagraph`. Each
/// span pushes its own `TextStyle` so per-run font/size/color apply. The
/// paragraph's `align` maps to the Skia `TextAlign` (B.3) so Left/Center/Right
/// position the line within `box_w` and Justify stretches inter-word slack on
/// every line but the last. When `max_lines` is `Some`, the paragraph is capped
/// at that many lines with an ellipsis ("…") on the last visible line (B.8
/// truncation): Skia trims the overflow + appends the ellipsis at layout time.
pub(super) fn build_paragraph(
    fonts: &FontStore,
    para: &TextParagraph,
    box_w: f32,
    max_lines: Option<usize>,
    style_transform: Option<SpanStyleTransform<'_>>,
) -> Paragraph {
    use skia_safe::textlayout::TextAlign as SkAlign;
    let mut pstyle = ParagraphStyle::new();
    // Skia's Flutter compatibility mode floors the constraint before breaking
    // lines. A caption that fits a CSS fractional box can then wrap spuriously.
    // Preserve authored fractional widths; integer and auto-width paths retain
    // the existing rounding policy.
    if (box_w.is_finite() && box_w.fract() != 0.0)
        || (box_w.is_finite()
            && box_w != f32::MAX
            && !matches!(para.wrap_strategy, crate::text::doc::TextWrapStrategy::Wrap))
    {
        pstyle.set_apply_rounding_hack(false);
    }
    pstyle.set_text_align(match para.align {
        crate::scene::paint_data::TextAlign::Left => SkAlign::Left,
        crate::scene::paint_data::TextAlign::Center => SkAlign::Center,
        crate::scene::paint_data::TextAlign::Right => SkAlign::Right,
        crate::scene::paint_data::TextAlign::Justify => SkAlign::Justify,
    });
    // B.8: cap + ellipsize. `set_max_lines` trims the laid-out lines and
    // `set_ellipsis` makes Skia place "…" on the last visible line.
    if let Some(n) = max_lines {
        pstyle.set_max_lines(n);
        pstyle.set_ellipsis("\u{2026}");
    }
    // A missing-glyph fallback supplies outlines, not authored line geometry.
    // When every run shares one Auto line-box signature, force SkParagraph's
    // strut to the authored family so its ascent, descent and baseline remain
    // stable while fallback ink may naturally overflow the box. A rich-text
    // paragraph with competing signatures deliberately stays on Skia's normal
    // run-union metrics; choosing one run there would be arbitrary.
    if let Some(first) = para.spans.first().filter(|first| {
        matches!(first.line_height_unit, LineHeightUnit::Auto)
            && fonts.uses_family(&first.font_alias)
            && fonts
                .fallback_for(first.font_weight.max(0) as u32, first.italic)
                .is_some()
    }) {
        let uniform_line_box = para.spans.iter().all(|span| {
            matches!(span.line_height_unit, LineHeightUnit::Auto)
                && span.font_alias == first.font_alias
                && span.font_size.to_bits() == first.font_size.to_bits()
                && span.font_weight == first.font_weight
                && span.italic == first.italic
        });
        if uniform_line_box {
            let mut families = vec![first.font_alias.as_str()];
            fonts.append_secondary_family_faces(&first.font_alias, &mut families);
            let mut strut = StrutStyle::new();
            strut
                .set_font_families(&families)
                .set_font_style(font_style(first.font_weight, first.italic))
                .set_font_size(first.font_size)
                .set_strut_enabled(true)
                .set_force_strut_height(true)
                .set_height_override(false);
            pstyle.set_strut_style(strut);
        }
    }
    // Empty-paragraph line box. SkParagraph sizes a paragraph with no
    // TEXT from the ParagraphStyle's DEFAULT text style, never from a pushed run
    // style: a zero-length run is dropped before it can reach line
    // construction. Left unset, that default is Skia's own (≈14 px), so a blank
    // line inside a 100 px document measured 17 px whatever font, size or line
    // height its run declared: a blank line between two paragraphs collapsed to
    // a seventh of its height, and a click-created empty node had no line box to
    // be sized from at all.
    //
    // Seeding the default from the paragraph's first span fixes both. It is
    // INERT for any paragraph that has text, a run's own pushed style always
    // wins, and that was verified rather than assumed: laid-out height, line
    // metrics and intrinsic width are bit-identical with and without it, at two
    // font sizes and under both Auto and explicit line heights.
    if let Some(first) = para.spans.first() {
        let base = span_to_text_style(fonts, first);
        pstyle.set_text_style(&match style_transform {
            Some(transform) => transform(&base, first),
            None => base,
        });
    }
    // `new` takes `impl Into<FontCollection>`; the collection is ref-counted, so
    // a clone is cheap and shares the underlying provider (spike-proven shape).
    let mut builder = ParagraphBuilder::new(&pstyle, fonts.collection().clone());
    for span in &para.spans {
        // B.9: the stroke pass swaps each run's foreground for a stroked paint
        // via `style_transform`; the fill pass (transform `None`) uses the run
        // style as-is. Everything else (font, size, spacing, axes) is identical,
        // so the stroke paragraphs lay out to the SAME glyph positions.
        let base = span_to_text_style(fonts, span);
        let style = match style_transform {
            Some(t) => t(&base, span),
            None => base,
        };
        builder.push_style(&style);
        // textCase: UPPER/LOWER/TITLE transform the string before shaping;
        // SMALL-CAPS leaves it untouched (handled via the `smcp` font feature in
        // `span_to_text_style`). The case map (glyph→source-code-unit) drives the
        // caret read-back's source→painted offset mapping: C.1 builds it
        // per-paragraph in `build_pm_range` (it re-derives the same transform), so
        // we discard it here.
        let (text, _map) = apply_text_case(&span.text, span.text_case);
        builder.add_text(&text);
        builder.pop();
    }
    builder.build()
}

/// Paint variants reuse the canonical final constraint and ellipsis budget.
/// No second balance/pretty width search or derived readback is constructed.
pub(super) fn build_paint_paragraph(
    fonts: &FontStore,
    source: &TextParagraph,
    canonical: &Paragraph,
    truncated: bool,
    transform: &dyn Fn(&TextStyle, &TextSpan) -> TextStyle,
) -> Paragraph {
    let cap = truncated.then(|| canonical.line_number().max(1));
    let mut paragraph = build_paragraph(fonts, source, canonical.max_width(), cap, Some(transform));
    paragraph.layout(canonical.max_width());
    paragraph
}

pub(super) fn build_list_marker(
    fonts: &FontStore,
    text: &str,
    size: f32,
    paint: &skia_safe::Paint,
) -> Paragraph {
    let mut pstyle = ParagraphStyle::new();
    pstyle.set_text_align(skia_safe::textlayout::TextAlign::Left);
    let mut builder = ParagraphBuilder::new(&pstyle, fonts.collection().clone());
    let mut style = TextStyle::new();
    style.set_font_size(size);
    style.set_font_families(&["inter-400-normal"]);
    style.set_foreground_paint(paint);
    builder.push_style(&style);
    builder.add_text(text);
    builder.pop();
    let mut marker = builder.build();
    marker.layout(f32::INFINITY);
    marker
}

/// Map a decoded `TextSpan` to a Skia `TextStyle`. Family resolves by the run's
/// `font_alias` (e.g. `inter-400-normal` for bundled Inter), the key the
/// `FontStore` registers under.
///
/// B.10: PER-GRAPHEME FONT FALLBACK. The run's own family is the FIRST entry of
/// the family list; the `FontStore`'s registered fallback chain (Noto CJK,
/// emoji, …) is appended after it. SkParagraph resolves each grapheme's glyph
/// down this list in order (run family → fallbacks → emoji), so a single run
/// containing mixed scripts + emoji paints correctly: Inter renders the
/// Latin/Cyrillic/Greek graphemes it covers, and graphemes Inter lacks (CJK,
/// emoji) resolve to whichever registered fallback covers them.
///
/// Only Inter is BUNDLED, so for a default `FontStore::with_bundled()` the chain
/// is EMPTY and this appends nothing (the family list is just `[font_alias]`,
/// byte-identical to pre-B.10: existing goldens don't shift). CJK + emoji
/// fonts are registered DYNAMICALLY at runtime (the A.4 `register_font` channel,
/// with `is_fallback` / `is_emoji`); once registered they appear in the chain
/// and missing glyphs resolve down it.
///
/// TOTAL-MISS NOTE (D6 backlog: NOT implemented here): when even
/// the fallback chain has no glyph for a grapheme, Skia paints the matched face's
/// `.notdef` (a tofu box). The desired behavior is to draw NOTHING for a genuine
/// total miss. Full
/// notdef-suppression needs a custom `FontCollection` fallback manager that
/// reports "no coverage" instead of returning a tofu glyph; that is deferred to
/// the D6 quality family. Accepted v1 behavior: a tofu box for a grapheme
/// no registered font (bundled or fallback) covers.
pub(super) fn span_to_text_style(fonts: &FontStore, span: &TextSpan) -> TextStyle {
    let mut style = TextStyle::new();
    style.set_font_size(span.font_size);
    // Family list: the authored logical family (and its physical subsets), then
    // exactly one style-selected logical fallback family (and its subsets).
    let mut families: Vec<&str> = Vec::with_capacity(4);
    families.push(span.font_alias.as_str());
    fonts.append_secondary_family_faces(span.font_alias.as_str(), &mut families);
    fonts.append_fallback_family_faces(span.font_weight.max(0) as u32, span.italic, &mut families);
    if let Some(emoji) = fonts.emoji_alias() {
        if !families.contains(&emoji) {
            families.push(emoji);
        }
    }
    style.set_font_families(&families);
    style.set_color(rgba_color(super::fills::decoration_rgba(&span.fills)));
    style.set_foreground_paint(&super::fills::solid_foreground(&span.fills));

    // Letter spacing: percent is relative to the run's font size; px is absolute.
    style.set_letter_spacing(letter_spacing_px(span));

    // Line height (B.3). Skia's `set_height` is a MULTIPLIER of the font size,
    // so px / percent line heights are converted to a ratio. `Auto` keeps the
    // font's own metrics (the paragraph strut above owns the uniform fallback
    // case). `set_half_leading(true)` centers the glyph band within the line box.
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
    // so `set_font_style` alone can't make 700 heavier: the real weight comes
    // from the `wght` axis below. Italic note: the bundled Inter variable TTF is
    // ROMAN (no slant/italic axis), so true italic isn't available from it;
    // `Slant::Italic` lets Skia SYNTHESIZE an oblique (skew), acceptable for v1.
    // True italic needs the dedicated italic Inter face (deferred: A.3 bundled
    // the roman face only).
    style.set_font_style(font_style(span.font_weight, span.italic));

    // Variable `wght` axis: instances the variable Inter to the run's actual
    // weight (e.g. 700), the only way bold renders heavier than regular off a
    // single variable file. `set_variation_design_position` consumes + borrows
    // the coordinate slice, and `set_font_arguments` COPIES the args' contents
    // into the style, so `coords`/`args` only need to outlive this call.
    //
    // Variable `opsz` axis: automatic optical sizing, as browsers apply it
    // (`font-optical-sizing: auto`, opsz = the font size in CSS px; a document
    // unit is a CSS px at 100%). It is the run's font size in document units,
    // never the zoomed device size, so layout, paint and PDF agree at every
    // zoom. `FontStore::optical_size_for` owns the value (quantized, bounded to
    // the registered faces' ranges, absent when no face has the axis); Skia
    // applies a coordinate only to a face that has the axis and pins it to
    // THAT face's range (CoreText and FreeType both), so Inter's 14–32 turns
    // 12px into 14 and 48px into 32. A span carries no authored variation
    // settings, so nothing overrides this.
    let wght = Coordinate {
        axis: FourByteTag::from_chars('w', 'g', 'h', 't'),
        value: span.font_weight as f32,
    };
    let optical_size = fonts.optical_size_for(span.font_size);
    let with_opsz;
    let coords: &[Coordinate] = match optical_size {
        Some(value) => {
            with_opsz = [
                wght,
                Coordinate {
                    axis: FourByteTag::from_chars('o', 'p', 's', 'z'),
                    value,
                },
            ];
            &with_opsz
        }
        None => std::slice::from_ref(&wght),
    };
    let args = FontArguments::new().set_variation_design_position(VariationPosition {
        coordinates: coords,
    });
    style.set_font_arguments(Some(&args));

    apply_decoration(&mut style, span);

    // Small-caps is the one textCase variant that is NOT a string transform.
    // It renders small-capital letterforms via the OpenType `smcp` feature where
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
/// underline bit here (`layout_text` records a self-painted segment instead so
/// the offset is honored) but KEEP a combined strikethrough (Skia's center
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

    // `decoration_color == 0` means "use the text color": leave Skia's default
    // (it tracks the run color). A non-zero value is a straight 0xRRGGBBAA.
    if span.decoration_color != 0 {
        style.set_decoration_color(rgba_color(span.decoration_color));
    }

    style.set_decoration_style(match span.decoration_style {
        1 => TextDecorationStyle::Wavy,
        2 => TextDecorationStyle::Dotted,
        3 => TextDecorationStyle::Dashed,
        _ => TextDecorationStyle::Solid,
    });

    // `decoration_thickness` is px; Skia wants a MULTIPLIER of the font's own
    // default decoration thickness.
    if span.decoration_thickness > 0.0 {
        style.set_decoration_thickness_multiplier(decoration_thickness_multiplier(span));
    }
}

/// The multiplier of the font's own decoration thickness a span's authored px
/// `decoration_thickness` maps to: the font default approximated as ~7.5% of
/// the font size (floored so tiny fonts don't divide by ~0), so a visibly-thick
/// px value reads thick. `0` keeps the font's default (1.0).
pub(super) fn decoration_thickness_multiplier(span: &TextSpan) -> f32 {
    if span.decoration_thickness <= 0.0 {
        return 1.0;
    }
    let font_default = (span.font_size * 0.075).max(0.5);
    (span.decoration_thickness / font_default).max(0.1)
}
