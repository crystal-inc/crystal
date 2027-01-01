// The TEXT section: one linear container → paragraph → span → trailing-blob
// pass, with a `checked_add` overflow guard so a malformed/adversarial byteLen
// can never drive a slice past `end` into a panic. Kept whole: the read order
// IS the wire contract.

#[cfg(feature = "blood")]
pub(super) use super::blood_text::parse_text;
#[cfg(not(feature = "blood"))]
use super::error::DeltaError;
#[cfg(not(feature = "blood"))]
use super::reader::{f32_at, i32_at, u16_at, u32_at, Cursor};
#[cfg(not(feature = "blood"))]
use crate::delta::generated_layout_v2::{
    TEXT_CONTAINER_HEADER_SIZE, TEXT_CONTAINER_OFFSET_AUTORESIZE, TEXT_CONTAINER_OFFSET_MAXLINES,
    TEXT_CONTAINER_OFFSET_PARAGRAPHCOUNT, TEXT_CONTAINER_OFFSET_TEXTTRUNCATION,
    TEXT_CONTAINER_OFFSET_VERTICALALIGN, TEXT_PARAGRAPH_HEADER_SIZE, TEXT_PARAGRAPH_OFFSET_FLAGS,
    TEXT_PARAGRAPH_OFFSET_LISTLEVEL, TEXT_PARAGRAPH_OFFSET_LISTSTYLE,
    TEXT_PARAGRAPH_OFFSET_PARAGRAPHINDENT, TEXT_PARAGRAPH_OFFSET_PARAGRAPHSPACING,
    TEXT_PARAGRAPH_OFFSET_SPANCOUNT, TEXT_PARAGRAPH_OFFSET_TEXTALIGN, TEXT_SPAN_OFFSET_BYTELEN,
    TEXT_SPAN_OFFSET_DECORATIONCOLOR, TEXT_SPAN_OFFSET_DECORATIONOFFSET,
    TEXT_SPAN_OFFSET_DECORATIONSTYLE, TEXT_SPAN_OFFSET_DECORATIONTHICKNESS,
    TEXT_SPAN_OFFSET_FILLSBYTELENGTH, TEXT_SPAN_OFFSET_FONTID, TEXT_SPAN_OFFSET_FONTSIZE,
    TEXT_SPAN_OFFSET_FONTSTYLE, TEXT_SPAN_OFFSET_FONTWEIGHT, TEXT_SPAN_OFFSET_LETTERSPACING,
    TEXT_SPAN_OFFSET_LETTERSPACINGUNIT, TEXT_SPAN_OFFSET_LINEHEIGHT,
    TEXT_SPAN_OFFSET_LINEHEIGHTUNIT, TEXT_SPAN_OFFSET_PMSTART, TEXT_SPAN_OFFSET_TEXTCASE,
    TEXT_SPAN_OFFSET_TEXTDECORATION, TEXT_SPAN_RECORD_SIZE,
};
#[cfg(not(feature = "blood"))]
use crate::scene::paint_data::{
    AutoResize, LetterSpacingUnit, LineHeightUnit, ListStyle, TextAlign, TextCase, TextDecoration,
    TextTruncation, VerticalAlign,
};
#[cfg(not(feature = "blood"))]
use crate::text::doc::{TextData, TextParagraph, TextSpan, TextWrapStrategy};

/// The font alias the FontStore is keyed by: `{font_id}-{weight}-{style}`,
/// style = "italic"/"normal". MUST match the render engine's `font_alias` and
/// the TS `fontAlias`: derived here from the span's `fontId`/`fontWeight`/
/// `fontStyle` (the wire doesn't carry the resolved alias).
pub(super) fn font_alias(font_id: u32, font_weight: i32, font_style: u8) -> String {
    let style = if font_style == 1 { "italic" } else { "normal" };
    format!("{font_id}-{font_weight}-{style}")
}

/// Parse the TEXT section: a 12 B container header, then `paragraphCount`
/// paragraphs (each a 16 B header + `spanCount` 52 B span records), then ONE
/// trailing UTF-8 blob the spans index into by accumulating `byteLen` in span
/// order. The spans PRECEDE the blob, so we read records off `buf` at the
/// section's fixed offsets, then slice the blob; `c` is advanced past the whole
/// section. Every read is bounds-checked against the cursor's `end` so a
/// malformed section returns `Truncated`, never a panic. Unknown enum bytes are
/// `UnknownKind` (fail-fast, like every other section).
#[cfg(not(feature = "blood"))]
pub(super) fn parse_text(c: &mut Cursor) -> Result<TextData, DeltaError> {
    let base = c.pos;
    let end = c.end;

    // Bounds-checked unaligned LE reads relative to the section, validated
    // against the cursor's `end`. A read past `end` is `Truncated`, and so is
    // an `off + n` that would OVERFLOW `usize` (P0 #12): on wasm32 (32-bit
    // `usize`) a malformed/adversarial `byteLen` near `u32::MAX` can wrap
    // `off + n` around to a small value, defeating a plain `>` comparison and
    // driving a later raw slice (`&buf[blob_off..blob_off + len]`) to a
    // `start > end` panic that aborts the whole WASM module instead of
    // returning `Err`. `checked_add` makes an overflow itself `Truncated`,
    // matching the same fail-fast contract `Cursor::take` gets for free from
    // its subtraction-first check (`end - pos < n`).
    let need = |off: usize, n: usize| -> Result<(), DeltaError> {
        match off.checked_add(n) {
            Some(sum) if sum <= end => Ok(()),
            _ => Err(DeltaError::Truncated),
        }
    };

    // -- container header --------------------------------------------------
    need(base, TEXT_CONTAINER_HEADER_SIZE)?;
    let buf = c.buf;
    let auto_byte = buf[base + TEXT_CONTAINER_OFFSET_AUTORESIZE];
    let auto_resize = AutoResize::from_byte(auto_byte).ok_or(DeltaError::UnknownKind(auto_byte))?;
    let va_byte = buf[base + TEXT_CONTAINER_OFFSET_VERTICALALIGN];
    let vertical_align =
        VerticalAlign::from_byte(va_byte).ok_or(DeltaError::UnknownKind(va_byte))?;
    let tr_byte = buf[base + TEXT_CONTAINER_OFFSET_TEXTTRUNCATION];
    let truncation = TextTruncation::from_byte(tr_byte).ok_or(DeltaError::UnknownKind(tr_byte))?;
    // _pad u8 @3.
    let max_lines_raw = i32_at(buf, base + TEXT_CONTAINER_OFFSET_MAXLINES);
    let max_lines = if max_lines_raw < 0 {
        None
    } else {
        Some(max_lines_raw as u32)
    };
    // _pad2 u16 @10.

    // The length a count field stands for and where its list starts: a
    // `LONG_COUNT` puts a u32 between the header that ends at `off` and the list.
    let list_at = |field: u16, off: usize| -> Result<(usize, usize), DeltaError> {
        let mut header_end = Cursor::new(buf, off, end);
        Ok((header_end.list_len(field)?, header_end.pos))
    };
    let (paragraph_count, mut off) = list_at(
        u16_at(buf, base + TEXT_CONTAINER_OFFSET_PARAGRAPHCOUNT),
        base + TEXT_CONTAINER_HEADER_SIZE,
    )?;

    // Reject an impossible declared count before reserving its Vec. The wire
    // owes at least one fixed paragraph header per item; a tiny hostile buffer
    // with a huge `paragraphCount` must not allocate for all those paragraphs
    // merely to discover on the first iteration that the section is truncated.
    let minimum_paragraph_bytes = paragraph_count
        .checked_mul(TEXT_PARAGRAPH_HEADER_SIZE)
        .ok_or(DeltaError::Truncated)?;
    need(off, minimum_paragraph_bytes)?;

    // -- paragraph + span records (the blob follows them) ------------------
    let mut paragraphs: Vec<TextParagraph> = Vec::with_capacity(paragraph_count);
    // Per-span byte lengths in span order: used to slice the trailing blob.
    let mut span_byte_lens: Vec<usize> = Vec::new();
    for _ in 0..paragraph_count {
        need(off, TEXT_PARAGRAPH_HEADER_SIZE)?;
        let span_field = u16_at(buf, off + TEXT_PARAGRAPH_OFFSET_SPANCOUNT);
        let align_byte = buf[off + TEXT_PARAGRAPH_OFFSET_TEXTALIGN];
        let align = TextAlign::from_byte(align_byte).ok_or(DeltaError::UnknownKind(align_byte))?;
        let list_byte = buf[off + TEXT_PARAGRAPH_OFFSET_LISTSTYLE];
        let list_style =
            ListStyle::from_byte(list_byte).ok_or(DeltaError::UnknownKind(list_byte))?;
        let paragraph_spacing = f32_at(buf, off + TEXT_PARAGRAPH_OFFSET_PARAGRAPHSPACING);
        let paragraph_indent = f32_at(buf, off + TEXT_PARAGRAPH_OFFSET_PARAGRAPHINDENT);
        let list_level = u16_at(buf, off + TEXT_PARAGRAPH_OFFSET_LISTLEVEL);
        let flags = u16_at(buf, off + TEXT_PARAGRAPH_OFFSET_FLAGS);
        let wrap_strategy = match flags {
            0 => TextWrapStrategy::Wrap,
            1 => TextWrapStrategy::Balance,
            2 => TextWrapStrategy::Pretty,
            _ => return Err(DeltaError::UnknownKind(flags.min(u8::MAX as u16) as u8)),
        };
        let (span_count, spans_at) = list_at(span_field, off + TEXT_PARAGRAPH_HEADER_SIZE)?;
        off = spans_at;

        // Same preflight for spans: validate all fixed records before a
        // capacity reservation based on the untrusted count.
        let minimum_span_bytes = span_count
            .checked_mul(TEXT_SPAN_RECORD_SIZE)
            .ok_or(DeltaError::Truncated)?;
        need(off, minimum_span_bytes)?;

        let mut spans: Vec<TextSpan> = Vec::with_capacity(span_count);
        for _ in 0..span_count {
            need(off, TEXT_SPAN_RECORD_SIZE)?;
            let font_id = u32_at(buf, off + TEXT_SPAN_OFFSET_FONTID);
            let pm_start = u32_at(buf, off + TEXT_SPAN_OFFSET_PMSTART);
            let byte_len = u32_at(buf, off + TEXT_SPAN_OFFSET_BYTELEN) as usize;
            let font_size = f32_at(buf, off + TEXT_SPAN_OFFSET_FONTSIZE);
            let font_weight = i32_at(buf, off + TEXT_SPAN_OFFSET_FONTWEIGHT);
            let fills_bytes = u32_at(buf, off + TEXT_SPAN_OFFSET_FILLSBYTELENGTH) as usize;
            let letter_spacing = f32_at(buf, off + TEXT_SPAN_OFFSET_LETTERSPACING);
            let line_height = f32_at(buf, off + TEXT_SPAN_OFFSET_LINEHEIGHT);
            let lh_byte = buf[off + TEXT_SPAN_OFFSET_LINEHEIGHTUNIT];
            let line_height_unit =
                LineHeightUnit::from_byte(lh_byte).ok_or(DeltaError::UnknownKind(lh_byte))?;
            let ls_byte = buf[off + TEXT_SPAN_OFFSET_LETTERSPACINGUNIT];
            let letter_spacing_unit =
                LetterSpacingUnit::from_byte(ls_byte).ok_or(DeltaError::UnknownKind(ls_byte))?;
            let font_style = buf[off + TEXT_SPAN_OFFSET_FONTSTYLE];
            let tc_byte = buf[off + TEXT_SPAN_OFFSET_TEXTCASE];
            let text_case = TextCase::from_byte(tc_byte).ok_or(DeltaError::UnknownKind(tc_byte))?;
            let td_byte = buf[off + TEXT_SPAN_OFFSET_TEXTDECORATION];
            let decoration =
                TextDecoration::from_byte(td_byte).ok_or(DeltaError::UnknownKind(td_byte))?;
            let decoration_style = buf[off + TEXT_SPAN_OFFSET_DECORATIONSTYLE];
            // _pad u16 @38.
            let decoration_color = u32_at(buf, off + TEXT_SPAN_OFFSET_DECORATIONCOLOR);
            let decoration_thickness = f32_at(buf, off + TEXT_SPAN_OFFSET_DECORATIONTHICKNESS);
            let decoration_offset = f32_at(buf, off + TEXT_SPAN_OFFSET_DECORATIONOFFSET);
            off += TEXT_SPAN_RECORD_SIZE;
            need(off, fills_bytes)?;
            let mut fill_cursor = Cursor::new(buf, off, off + fills_bytes);
            let fills = super::sections::parse_fills(&mut fill_cursor)?;
            if fill_cursor.pos != fill_cursor.end {
                return Err(DeltaError::Truncated);
            }
            off += fills_bytes;

            span_byte_lens.push(byte_len);
            spans.push(TextSpan {
                font_id,
                font_alias: font_alias(font_id, font_weight, font_style),
                pm_start,
                text: String::new(), // filled from the blob below
                font_size,
                font_weight,
                fills,
                letter_spacing,
                letter_spacing_unit,
                line_height,
                line_height_unit,
                italic: font_style == 1,
                text_case,
                decoration,
                decoration_style,
                decoration_color,
                decoration_thickness,
                decoration_offset,
            });
        }
        paragraphs.push(TextParagraph {
            align,
            list_style,
            paragraph_spacing,
            paragraph_indent,
            list_level,
            wrap_strategy,
            spans,
        });
    }

    // -- trailing UTF-8 blob: slice each span's text in span order ---------
    let mut blob_off = off;
    let mut flat_index = 0usize;
    for paragraph in &mut paragraphs {
        for span in &mut paragraph.spans {
            let len = span_byte_lens[flat_index];
            flat_index += 1;
            need(blob_off, len)?;
            let slice = &buf[blob_off..blob_off + len];
            // Invalid UTF-8 in the blob is a malformed section: fail fast.
            let text = std::str::from_utf8(slice).map_err(|_| DeltaError::Truncated)?;
            span.text = text.to_owned();
            blob_off += len;
        }
    }

    // Advance the section cursor past the header + records + blob.
    c.skip(blob_off - base)?;

    Ok(TextData {
        auto_resize,
        vertical_align,
        truncation,
        max_lines,
        paragraphs,
    })
}
