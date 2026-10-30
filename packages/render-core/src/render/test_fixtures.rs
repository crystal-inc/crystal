//! Shared text input for paint and resource-lifecycle tests; no renderer or oracle state.
use crate::text::doc::{TextData, TextParagraph, TextSpan};

pub(crate) fn single_text(
    content: &str,
    font_id: u32,
    font_alias: &str,
    font_size: f32,
    color: u32,
) -> TextData {
    TextData {
        paragraphs: vec![TextParagraph {
            align: Default::default(),
            list_style: Default::default(),
            paragraph_spacing: 0.,
            paragraph_indent: 0.,
            list_level: 0,
            wrap_strategy: Default::default(),
            spans: vec![TextSpan {
                font_id,
                font_alias: font_alias.into(),
                pm_start: 0,
                text: content.into(),
                font_size,
                font_weight: 400,
                fills: vec![crate::scene::paint_data::Fill { visible: true, opacity: 1.0, blend_mode: crate::scene::paint_data::BlendMode::Normal, paint: crate::scene::paint_data::Paint::Solid { rgba: color } }],
                letter_spacing: 0.,
                letter_spacing_unit: Default::default(),
                line_height: 0.,
                line_height_unit: Default::default(),
                italic: false,
                text_case: Default::default(),
                decoration: Default::default(),
                decoration_style: 0,
                decoration_color: 0,
                decoration_thickness: 0.,
                decoration_offset: 0.,
            }],
        }],
        ..Default::default()
    }
}
