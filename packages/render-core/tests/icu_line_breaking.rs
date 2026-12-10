//! Line breaking through Skia's ICU data on render-core's text path
//! (`layout_text`). Thai and Khmer write no spaces between words, so a line can
//! only break between words with ICU's dictionary for the script; without it,
//! an over-wide line is broken wherever it overflows. A line never starts with
//! closing punctuation such as `、` or `。` (UAX #14 class CL).
//!
//! The text is laid out with the bundled store only, so these scripts draw as
//! missing glyphs that all advance by Inter's `.notdef` width. That makes every
//! break computable: the widths below are chosen so that a break forced at the
//! line's overflow lands inside a word, while ICU's dictionary breaks land
//! between words. A word-joiner control proves the difference is observable.

use render_core::render::text::layout_text;
use render_core::scene::paint_data::{
    AutoResize, BlendMode, Fill, LetterSpacingUnit, LineHeightUnit, ListStyle, Paint, TextAlign,
    TextCase, TextDecoration,
};
use render_core::text::doc::{TextData, TextParagraph, TextSpan};
use render_core::text::fonts::FontStore;
use skia_safe::Font;

const FONT_SIZE: f32 = 16.0;
/// U+2060 WORD JOINER: no line break is allowed on either side of it.
const WORD_JOINER: char = '\u{2060}';

/// The advance of the bundled Inter's `.notdef` glyph at `FONT_SIZE`: the width
/// every character of these scripts draws with.
fn notdef_advance(store: &FontStore) -> f32 {
    let font = Font::from_typeface(store.inter_typeface().expect("bundled Inter"), FONT_SIZE);
    let mut width = [0.0];
    font.get_widths(&[0], &mut width);
    width[0]
}

/// A width that holds `glyphs` missing glyphs and half of one more.
fn width_for(store: &FontStore, glyphs: f32) -> f32 {
    notdef_advance(store) * (glyphs + 0.5)
}

fn payload(text: &str) -> TextData {
    TextData {
        auto_resize: AutoResize::AutoHeight,
        paragraphs: vec![TextParagraph {
            align: TextAlign::Left,
            list_style: ListStyle::default(),
            paragraph_spacing: 0.0,
            paragraph_indent: 0.0,
            list_level: 0,
            wrap_strategy: Default::default(),
            spans: vec![TextSpan {
                font_id: 0,
                font_alias: "inter-400-normal".to_string(),
                pm_start: 0,
                text: text.to_string(),
                font_size: FONT_SIZE,
                font_weight: 400,
                fills: vec![Fill {
                    visible: true,
                    opacity: 1.0,
                    blend_mode: BlendMode::Normal,
                    paint: Paint::Solid { rgba: 0x000000FF },
                }],
                letter_spacing: 0.0,
                letter_spacing_unit: LetterSpacingUnit::Percent,
                line_height: 0.0,
                line_height_unit: LineHeightUnit::Auto,
                italic: false,
                text_case: TextCase::default(),
                decoration: TextDecoration::default(),
                decoration_style: 0,
                decoration_color: 0,
                decoration_thickness: 0.0,
                decoration_offset: 0.0,
            }],
        }],
        ..Default::default()
    }
}

/// The UTF-16 offsets at which the laid-out text starts a new line.
fn line_starts(store: &FontStore, text: &str, width: f32) -> Vec<usize> {
    let cached = layout_text(store, &payload(text), width, f32::MAX, 1, None);
    cached.paragraphs[0]
        .get_line_metrics()
        .iter()
        .skip(1)
        .map(|line| line.start_index)
        .collect()
}

/// The line starts of `words` repeated `copies` times, and of the same text with
/// a word joiner between its words, mapped back to offsets in the plain text.
fn dictionary_and_joined_starts(
    store: &FontStore,
    words: &[&str],
    copies: usize,
    width: f32,
) -> (Vec<usize>, Vec<usize>) {
    let plain = words.concat().repeat(copies);
    let joined_words = words.join(&WORD_JOINER.to_string());
    let joined = vec![joined_words; copies].join(&WORD_JOINER.to_string());
    let joiners_before = |offset: usize| {
        joined
            .encode_utf16()
            .take(offset)
            .filter(|&unit| unit == 0x2060)
            .count()
    };
    let joined_starts = line_starts(store, &joined, width)
        .into_iter()
        .map(|start| start - joiners_before(start))
        .collect();
    (line_starts(store, &plain, width), joined_starts)
}

#[test]
fn thai_breaks_at_dictionary_word_boundaries() {
    let store = FontStore::with_bundled();
    // แมว|กิน|ปลา, "the cat eats fish": three code points per word. Four glyphs
    // fit on a line, so one word fits and a forced break would split the next.
    let width = width_for(&store, 4.0);
    let (dictionary, joined) =
        dictionary_and_joined_starts(&store, &["แมว", "กิน", "ปลา"], 3, width);
    assert_eq!(dictionary, [3, 6, 9, 12, 15, 18, 21, 24]);
    assert_ne!(
        joined, dictionary,
        "without break opportunities the lines must differ"
    );
}

#[test]
fn khmer_breaks_at_dictionary_word_boundaries() {
    let store = FontStore::with_bundled();
    // ខ្ញុំ|ស្រលាញ់|អ្នក, "I love you": 5, 7 and 4 code units. Seven glyphs fit on
    // a line, so only one word fits and a forced break at 7 would split the
    // second.
    let width = width_for(&store, 7.0);
    let (dictionary, joined) =
        dictionary_and_joined_starts(&store, &["ខ្ញុំ", "ស្រលាញ់", "អ្នក"], 3, width);
    assert_eq!(dictionary, [5, 12, 16, 21, 28, 32, 37, 44]);
    assert_ne!(
        joined, dictionary,
        "without break opportunities the lines must differ"
    );
}

#[test]
fn a_line_never_starts_with_closing_punctuation() {
    let store = FontStore::with_bundled();
    // 19 code points per sentence, 、 at 7 and 。 at 18 (and 26/37, 45/56). Eight
    // glyphs fit on a line: lines would start every 8, but 56 is the third 。,
    // so the line before it gives up its last character and 55 starts instead.
    let text = "日本語の文章を、狭い幅で折り返します。".repeat(3);
    let starts = line_starts(&store, &text, width_for(&store, 8.0));
    assert_eq!(starts, [8, 16, 24, 32, 40, 48, 55]);
}
