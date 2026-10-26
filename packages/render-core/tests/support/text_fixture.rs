//! TEXT wire fixtures shared by integration tests, independent of the decoder.
use render_core::delta::generated_layout_v2::{
    AUTO_RESIZE_FIXED, BLEND_NORMAL, PAINT_SOLID, TEXT_ALIGN_LEFT, TEXT_CONTAINER_HEADER_SIZE,
    TEXT_CONTAINER_OFFSET_AUTORESIZE, TEXT_CONTAINER_OFFSET_MAXLINES,
    TEXT_CONTAINER_OFFSET_PARAGRAPHCOUNT, TEXT_CONTAINER_OFFSET_TEXTTRUNCATION,
    TEXT_CONTAINER_OFFSET_VERTICALALIGN, TEXT_PARAGRAPH_HEADER_SIZE,
    TEXT_PARAGRAPH_OFFSET_SPANCOUNT, TEXT_PARAGRAPH_OFFSET_TEXTALIGN, TEXT_SPAN_OFFSET_BYTELEN,
    TEXT_SPAN_OFFSET_FILLSBYTELENGTH, TEXT_SPAN_OFFSET_FONTID, TEXT_SPAN_OFFSET_FONTSIZE,
    TEXT_SPAN_OFFSET_FONTWEIGHT, TEXT_SPAN_RECORD_SIZE, TEXT_TRUNCATION_NONE, VERTICAL_ALIGN_TOP,
};

/// One span per paragraph. Fill records follow each span; UTF-8 is one trailing blob.
/// Byte input also supports deliberately malformed UTF-8 fixtures in decoder fuzz tests.
pub fn solid_text_section(
    text: impl AsRef<[u8]>,
    font_id: u32,
    font_size: f32,
    rgba: u32,
    paragraphs: u16,
) -> Vec<u8> {
    let text = text.as_ref();
    let mut out = vec![0; TEXT_CONTAINER_HEADER_SIZE];
    out[TEXT_CONTAINER_OFFSET_AUTORESIZE] = AUTO_RESIZE_FIXED;
    out[TEXT_CONTAINER_OFFSET_VERTICALALIGN] = VERTICAL_ALIGN_TOP;
    out[TEXT_CONTAINER_OFFSET_TEXTTRUNCATION] = TEXT_TRUNCATION_NONE;
    out[TEXT_CONTAINER_OFFSET_MAXLINES..TEXT_CONTAINER_OFFSET_MAXLINES + 4]
        .copy_from_slice(&(-1i32).to_le_bytes());
    out[TEXT_CONTAINER_OFFSET_PARAGRAPHCOUNT..TEXT_CONTAINER_OFFSET_PARAGRAPHCOUNT + 2]
        .copy_from_slice(&paragraphs.to_le_bytes());
    // FILL collection: count, visibility/blend/padding, opacity, then solid paint.
    let mut fills = vec![1, 0, 1, BLEND_NORMAL, 0, 0];
    fills.extend_from_slice(&1f32.to_le_bytes());
    fills.push(PAINT_SOLID);
    fills.extend_from_slice(&rgba.to_le_bytes());
    for _ in 0..paragraphs {
        let mut paragraph = vec![0; TEXT_PARAGRAPH_HEADER_SIZE];
        paragraph[TEXT_PARAGRAPH_OFFSET_SPANCOUNT..TEXT_PARAGRAPH_OFFSET_SPANCOUNT + 2]
            .copy_from_slice(&1u16.to_le_bytes());
        paragraph[TEXT_PARAGRAPH_OFFSET_TEXTALIGN] = TEXT_ALIGN_LEFT;
        out.extend_from_slice(&paragraph);
        let mut span = vec![0; TEXT_SPAN_RECORD_SIZE];
        span[TEXT_SPAN_OFFSET_FONTID..TEXT_SPAN_OFFSET_FONTID + 4]
            .copy_from_slice(&font_id.to_le_bytes());
        span[TEXT_SPAN_OFFSET_BYTELEN..TEXT_SPAN_OFFSET_BYTELEN + 4]
            .copy_from_slice(&(text.len() as u32).to_le_bytes());
        span[TEXT_SPAN_OFFSET_FONTSIZE..TEXT_SPAN_OFFSET_FONTSIZE + 4]
            .copy_from_slice(&font_size.to_le_bytes());
        span[TEXT_SPAN_OFFSET_FONTWEIGHT..TEXT_SPAN_OFFSET_FONTWEIGHT + 4]
            .copy_from_slice(&400i32.to_le_bytes());
        span[TEXT_SPAN_OFFSET_FILLSBYTELENGTH..TEXT_SPAN_OFFSET_FILLSBYTELENGTH + 4]
            .copy_from_slice(&(fills.len() as u32).to_le_bytes());
        out.extend_from_slice(&span);
        out.extend_from_slice(&fills);
    }
    for _ in 0..paragraphs {
        out.extend_from_slice(text);
    }
    out
}
