use super::blood_sections::read_record;
use super::error::DeltaError;
use super::reader::Cursor;
use super::sections::parse_fills;
use super::text::font_alias;
use crate::delta::generated_layout_v2::TEXT_SPAN_RECORD_SIZE;
use crate::scene::paint_data::{
    AutoResize, LetterSpacingUnit, LineHeightUnit, ListStyle, TextAlign, TextCase, TextDecoration,
    TextTruncation, VerticalAlign,
};
use crate::text::doc::{TextData, TextParagraph, TextSpan, TextWrapStrategy};

#[derive(Default)]
#[repr(C)]
struct WireTextHeader {
    paragraph_count: u32,
    header_len: u32,
    max_lines: u32,
    has_max_lines: bool,
    auto_resize: u8,
    alignment: u8,
    truncation: u8,
}

#[derive(Default)]
#[repr(C)]
struct WireParagraph {
    span_count: u32,
    header_len: u32,
    spacing: f32,
    indent: f32,
    level: u16,
    align: u8,
    list: u8,
    wrap: u8,
}

#[derive(Default)]
#[repr(C)]
struct WireSpan {
    font_id: u32,
    pm_start: u32,
    text_len: u32,
    font_size: f32,
    font_weight_bits: u32,
    fill_len: u32,
    letter_spacing: f32,
    line_height: f32,
    decoration_color: u32,
    decoration_thickness: f32,
    decoration_offset: f32,
    line_height_unit: u8,
    letter_spacing_unit: u8,
    text_case: u8,
    decoration: u8,
    decoration_style: u8,
    italic: bool,
}

unsafe extern "C" {
    fn crystal_scene_text_header(bytes: *const u8, len: usize, out: *mut WireTextHeader) -> u32;
    fn crystal_scene_text_paragraph(bytes: *const u8, len: usize, out: *mut WireParagraph) -> u32;
    fn crystal_scene_text_span(bytes: *const u8, len: usize, out: *mut WireSpan) -> u32;
    fn crystal_scene_text_utf8(bytes: *const u8, len: usize) -> bool;
}

pub(crate) fn utf8_string(bytes: &[u8]) -> Result<String, DeltaError> {
    // SAFETY: the bytes are an immutable slice borrowed for the call.
    let valid =
        crate::blood::checked(|| unsafe { crystal_scene_text_utf8(bytes.as_ptr(), bytes.len()) });
    if !valid {
        return Err(DeltaError::Truncated);
    }
    // SAFETY: Blood validated these exact bytes as UTF-8.
    Ok(unsafe { std::str::from_utf8_unchecked(bytes) }.to_owned())
}

pub(super) fn parse_text(c: &mut Cursor) -> Result<TextData, DeltaError> {
    let container = read_record(c, crystal_scene_text_header)?;
    c.skip(container.header_len as usize)?;

    let mut paragraphs = Vec::with_capacity(container.paragraph_count as usize);
    let mut text_lengths = Vec::new();
    for _ in 0..container.paragraph_count {
        let wire = read_record(c, crystal_scene_text_paragraph)?;
        c.skip(wire.header_len as usize)?;
        let mut spans = Vec::with_capacity(wire.span_count as usize);
        for _ in 0..wire.span_count {
            let span = read_record(c, crystal_scene_text_span)?;
            c.skip(TEXT_SPAN_RECORD_SIZE)?;
            let fills_bytes = c.take(span.fill_len as usize)?;
            let mut fills_cursor = Cursor::new(fills_bytes, 0, fills_bytes.len());
            let fills = parse_fills(&mut fills_cursor)?;
            if fills_cursor.remaining() != 0 {
                return Err(DeltaError::Truncated);
            }
            text_lengths.push(span.text_len as usize);
            let font_weight = span.font_weight_bits as i32;
            spans.push(TextSpan {
                font_id: span.font_id,
                font_alias: font_alias(span.font_id, font_weight, u8::from(span.italic)),
                pm_start: span.pm_start,
                text: String::new(),
                font_size: span.font_size,
                font_weight,
                fills,
                letter_spacing: span.letter_spacing,
                letter_spacing_unit: LetterSpacingUnit::from_byte(span.letter_spacing_unit)
                    .expect("validated letter spacing unit"),
                line_height: span.line_height,
                line_height_unit: LineHeightUnit::from_byte(span.line_height_unit)
                    .expect("validated line height unit"),
                italic: span.italic,
                text_case: TextCase::from_byte(span.text_case).expect("validated text case"),
                decoration: TextDecoration::from_byte(span.decoration)
                    .expect("validated text decoration"),
                decoration_style: span.decoration_style,
                decoration_color: span.decoration_color,
                decoration_thickness: span.decoration_thickness,
                decoration_offset: span.decoration_offset,
            });
        }
        paragraphs.push(TextParagraph {
            align: TextAlign::from_byte(wire.align).expect("validated paragraph alignment"),
            list_style: ListStyle::from_byte(wire.list).expect("validated list style"),
            paragraph_spacing: wire.spacing,
            paragraph_indent: wire.indent,
            list_level: wire.level,
            wrap_strategy: match wire.wrap {
                0 => TextWrapStrategy::Wrap,
                1 => TextWrapStrategy::Balance,
                2 => TextWrapStrategy::Pretty,
                kind => unreachable!("validated text wrap strategy {kind}"),
            },
            spans,
        });
    }

    // Span records precede a shared blob. Validate each individual string,
    // since a wire length can split a codepoint even in an otherwise valid blob.
    for (span, len) in paragraphs
        .iter_mut()
        .flat_map(|p| &mut p.spans)
        .zip(text_lengths)
    {
        span.text = utf8_string(c.take(len)?)?;
    }

    Ok(TextData {
        auto_resize: AutoResize::from_byte(container.auto_resize)
            .expect("validated text resize mode"),
        vertical_align: VerticalAlign::from_byte(container.alignment)
            .expect("validated text vertical alignment"),
        truncation: TextTruncation::from_byte(container.truncation).expect("validated truncation"),
        max_lines: container.has_max_lines.then_some(container.max_lines),
        paragraphs,
    })
}
