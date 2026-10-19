//! Revision-bearing layout snapshot derived from the cached paragraphs that paint.

use skia_safe::textlayout::{RectHeightStyle, RectWidthStyle};

use crate::text::doc::{TextData, TextSpan};

use super::textcase::run_source_to_painted_map;
use super::{CachedText, ParagraphPmRange};

/// v4 carries the writer-visible revision, authored source text and the exact painted
/// (textCase-applied) text for every run.
pub const LAYOUT_SNAPSHOT_VERSION: u8 = 4;

fn painted_offset_to_source(range: &ParagraphPmRange, painted: usize) -> usize {
    match &range.source_to_painted {
        None => painted.min(range.code_unit_len as usize),
        Some(map) => {
            let mut source = 0;
            for (index, &boundary) in map.iter().enumerate() {
                if boundary as usize <= painted {
                    source = index;
                } else {
                    break;
                }
            }
            source
        }
    }
}

fn utf16_slice(text: &str, start: usize, end: usize) -> String {
    let units: Vec<u16> = text.encode_utf16().collect();
    String::from_utf16_lossy(&units[start.min(units.len())..end.min(units.len())])
}

#[allow(clippy::too_many_arguments)]
fn serialize_visual_line(
    buf: &mut Vec<u8>,
    paragraph: &skia_safe::textlayout::Paragraph,
    range: &ParagraphPmRange,
    spans: &[TextSpan],
    painted_start: usize,
    painted_end: usize,
    block_start: f32,
    baseline: f32,
    height: f32,
    x_origin: f32,
    line_left: f32,
) {
    let source_start = painted_offset_to_source(range, painted_start);
    let source_end = painted_offset_to_source(range, painted_end);
    buf.extend_from_slice(&block_start.to_le_bytes());
    buf.extend_from_slice(&baseline.to_le_bytes());
    buf.extend_from_slice(&height.to_le_bytes());
    buf.extend_from_slice(&x_origin.to_le_bytes());
    buf.extend_from_slice(&(range.pm_start + source_start as u32).to_le_bytes());
    buf.extend_from_slice(&(range.pm_start + source_end as u32).to_le_bytes());

    // Split authored spans at the cached visual-line boundaries. Pieces retain
    // authored PM identity; all placement comes from SkParagraph readback.
    let mut pieces = Vec::new();
    let mut span_painted_cursor = 0usize;
    for span in spans {
        let source_len = span.text.encode_utf16().count();
        let (painted, source_to_painted) = run_source_to_painted_map(&span.text, span.text_case);
        let painted_len = painted.encode_utf16().count();
        let fragment_start = painted_start.max(span_painted_cursor);
        let fragment_end = painted_end.min(span_painted_cursor + painted_len);
        if fragment_end > fragment_start {
            let local_start = fragment_start - span_painted_cursor;
            let local_end = fragment_end - span_painted_cursor;
            let source_start = source_to_painted
                .iter()
                .rposition(|&boundary| boundary as usize <= local_start)
                .unwrap_or(0)
                .min(source_len);
            let source_end = source_to_painted
                .iter()
                .rposition(|&boundary| boundary as usize <= local_end)
                .unwrap_or(source_len)
                .min(source_len);
            if source_end > source_start {
                pieces.push((
                    span,
                    span_painted_cursor,
                    painted,
                    source_to_painted,
                    source_start,
                    source_end,
                ));
            }
        }
        span_painted_cursor += painted_len;
    }

    buf.extend_from_slice(&(pieces.len() as u32).to_le_bytes());
    for (span, span_painted_start, painted, source_to_painted, source_start, source_end) in pieces {
        let painted_start = span_painted_start + source_to_painted[source_start] as usize;
        let painted_end = span_painted_start + source_to_painted[source_end] as usize;
        let boxes = paragraph.get_rects_for_range(
            painted_start..painted_end,
            RectHeightStyle::Max,
            RectWidthStyle::Tight,
        );
        let run_left = boxes.first().map(|b| b.rect.left).unwrap_or(line_left);
        let run_right = boxes.last().map(|b| b.rect.right).unwrap_or(run_left);
        let x_offset = run_left - line_left;
        let width = run_right - run_left;

        buf.extend_from_slice(&(span.pm_start + source_start as u32).to_le_bytes());
        buf.extend_from_slice(&(span.pm_start + source_end as u32).to_le_bytes());
        buf.extend_from_slice(&x_offset.to_le_bytes());
        buf.extend_from_slice(&width.to_le_bytes());

        let source_text = utf16_slice(&span.text, source_start, source_end);
        let source_bytes = source_text.as_bytes();
        buf.extend_from_slice(&(source_bytes.len() as u32).to_le_bytes());
        buf.extend_from_slice(source_bytes);

        let painted_text = utf16_slice(
            &painted,
            source_to_painted[source_start] as usize,
            source_to_painted[source_end] as usize,
        );
        let painted_bytes = painted_text.as_bytes();
        buf.extend_from_slice(&(painted_bytes.len() as u32).to_le_bytes());
        buf.extend_from_slice(painted_bytes);

        buf.extend_from_slice(&((source_end - source_start) as u32).to_le_bytes());
        for source_index in source_start..source_end {
            let prefix_end = span_painted_start + source_to_painted[source_index + 1] as usize;
            let advance = if prefix_end > painted_start {
                paragraph
                    .get_rects_for_range(
                        painted_start..prefix_end,
                        RectHeightStyle::Max,
                        RectWidthStyle::Tight,
                    )
                    .last()
                    .map(|b| b.rect.right - run_left)
                    .unwrap_or(0.0)
            } else {
                0.0
            };
            buf.extend_from_slice(&((source_index - source_start) as u32).to_le_bytes());
            buf.extend_from_slice(&advance.to_le_bytes());
        }
    }
}

/// Serialize cached layout in node-local PAINT coordinates. `v_offset` is the
/// exact vertical-alignment translation used by `paint_text` and direct queries.
pub fn serialize_layout_snapshot(
    cached: &CachedText,
    source: &TextData,
    v_offset: f32,
    revision: u64,
) -> Vec<u8> {
    let mut buf = Vec::new();
    buf.push(LAYOUT_SNAPSHOT_VERSION);
    buf.extend_from_slice(&revision.to_le_bytes());
    let line_count: usize = cached
        .paragraphs
        .iter()
        .map(|paragraph| paragraph.get_line_metrics().len().max(1))
        .sum();
    buf.extend_from_slice(&(line_count as u32).to_le_bytes());

    for slot in 0..cached.paragraphs.len() {
        let paragraph = &cached.paragraphs[slot];
        let range = &cached.pm_ranges[slot];
        let spans = source
            .paragraphs
            .get(slot)
            .map(|paragraph| paragraph.spans.as_slice())
            .unwrap_or(&[]);
        let paragraph_y = v_offset + cached.block_offsets[slot];
        let paragraph_x = cached.x_origins[slot];
        let metrics = paragraph.get_line_metrics();

        if metrics.is_empty() {
            serialize_visual_line(
                &mut buf,
                paragraph,
                range,
                spans,
                0,
                0,
                paragraph_y,
                paragraph_y,
                cached.paragraph_height(slot),
                paragraph_x,
                0.0,
            );
            continue;
        }

        for (index, line) in metrics.into_iter().enumerate() {
            let translation = cached.line_translation(slot, index);
            let precise = cached.fractional_paragraphs[slot]
                .as_ref()
                .map(|p| &p.lines[index]);
            let height = precise.map_or(line.height as f32, |p| p.height);
            let painted_start = precise.map_or(line.start_index, |p| p.start);
            let painted_end = line.end_index.max(painted_start);
            let line_top = line.baseline as f32 - line.ascent as f32;
            let line_left = line.left as f32;
            serialize_visual_line(
                &mut buf,
                paragraph,
                range,
                spans,
                painted_start,
                painted_end,
                paragraph_y + line_top + translation,
                paragraph_y + line.baseline as f32 + translation,
                height,
                paragraph_x + line_left,
                line_left,
            );
        }
    }
    buf
}
