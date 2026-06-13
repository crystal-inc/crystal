// Pure (Skia-free) decoded text-document mirror, built from the v2 delta TEXT
// section by `apply_delta_v2`. Mirrors the engine text-schema unions; the
// render layer (phase 5) lays these out + shapes glyphs at paint time.
//
// The wire span carries `fontId`, `fontWeight`, `fontStyle` (byte); the reader
// derives the canonical `font_alias` (`{font_id}-{weight}-{style}`, style =
// "italic"/"normal") so it matches A.4's `font_alias` in wasm_api.rs and the TS
// `fontAlias` — that's the key the FontStore is registered under.

use crate::scene::paint_data::{
    AutoResize, LetterSpacingUnit, LineHeightUnit, ListStyle, TextAlign, TextCase, TextDecoration,
    TextTruncation, VerticalAlign,
};

/// One styled run of text within a paragraph.
#[derive(Clone, Debug, PartialEq)]
pub struct TextSpan {
    pub font_id: u32,
    /// Resolved `{font_id}-{weight}-{style}` — matches the FontStore key.
    pub font_alias: String,
    pub pm_start: u32,
    pub text: String,
    pub font_size: f32,
    pub font_weight: i32,
    /// Straight `0xRRGGBBAA`.
    pub color: u32,
    pub letter_spacing: f32,
    pub letter_spacing_unit: LetterSpacingUnit,
    pub line_height: f32,
    pub line_height_unit: LineHeightUnit,
    pub italic: bool,
    pub text_case: TextCase,
    pub decoration: TextDecoration,
    pub decoration_style: u8,
    pub decoration_color: u32,
    pub decoration_thickness: f32,
    pub decoration_offset: f32,
}

/// One paragraph: its block-level attrs + the ordered spans it owns.
#[derive(Clone, Debug, PartialEq)]
pub struct TextParagraph {
    pub align: TextAlign,
    pub list_style: ListStyle,
    pub paragraph_spacing: f32,
    pub paragraph_indent: f32,
    pub list_level: u16,
    pub spans: Vec<TextSpan>,
}

/// The whole decoded text container of a `text` node.
#[derive(Clone, Debug, PartialEq, Default)]
pub struct TextData {
    pub auto_resize: AutoResize,
    pub vertical_align: VerticalAlign,
    pub truncation: TextTruncation,
    /// `None` when the wire `maxLines` was the sentinel `-1` (no cap).
    pub max_lines: Option<u32>,
    pub paragraphs: Vec<TextParagraph>,
}
