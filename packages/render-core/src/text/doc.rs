// Pure (Skia-free) decoded text-document mirror, built from the v2 delta TEXT
// section by `apply_delta_v2`. Mirrors the engine text-schema unions; the
// render layer (phase 5) lays these out + shapes glyphs at paint time.
//
// The wire span carries `fontId`, `fontWeight`, `fontStyle` (byte); the reader
// derives the canonical `font_alias` (`{font_id}-{weight}-{style}`, style =
// "italic"/"normal") so it matches the render engine's `font_alias` and the TS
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
    pub fills: Vec<crate::scene::paint_data::Fill>,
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

/// Authored line-breaking policy; Wrap preserves the historical greedy path.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum TextWrapStrategy {
    #[default]
    Wrap,
    Balance,
    Pretty,
}

/// One paragraph: its block-level attrs + the ordered spans it owns.
#[derive(Clone, Debug, PartialEq)]
pub struct TextParagraph {
    pub align: TextAlign,
    pub list_style: ListStyle,
    pub paragraph_spacing: f32,
    pub paragraph_indent: f32,
    pub list_level: u16,
    pub wrap_strategy: TextWrapStrategy,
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

impl TextData {
    /// True if any run in any paragraph resolves to `family_alias`.
    pub fn uses_family(&self, family_alias: &str) -> bool {
        self.paragraphs
            .iter()
            .flat_map(|p| p.spans.iter())
            .any(|s| s.font_alias == family_alias)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn span(font_alias: &str) -> TextSpan {
        TextSpan {
            font_id: 0,
            font_alias: font_alias.to_string(),
            pm_start: 0,
            text: String::new(),
            font_size: 16.0,
            font_weight: 400,
            fills: vec![crate::scene::paint_data::Fill {
                visible: true,
                opacity: 1.0,
                blend_mode: crate::scene::paint_data::BlendMode::Normal,
                paint: crate::scene::paint_data::Paint::Solid { rgba: 0 },
            }],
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

    #[test]
    fn uses_family_matches_a_present_alias_and_rejects_an_absent_one() {
        let data = TextData {
            paragraphs: vec![TextParagraph {
                align: TextAlign::default(),
                list_style: ListStyle::default(),
                paragraph_spacing: 0.0,
                paragraph_indent: 0.0,
                list_level: 0,
                wrap_strategy: Default::default(),
                spans: vec![span("1-400-normal"), span("2-700-italic")],
            }],
            ..Default::default()
        };

        assert!(data.uses_family("1-400-normal"));
        assert!(data.uses_family("2-700-italic"));
        assert!(!data.uses_family("3-400-normal"));
    }
}
