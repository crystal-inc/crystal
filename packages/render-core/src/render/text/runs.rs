//! The positioned glyph runs a laid-out text node paints, in NODE-LOCAL space: what
//! every consumer turning text into another vector form reads (PDF glyphs, SVG
//! outlines), so each places glyphs exactly where `paint_text` does.

use skia_safe::textlayout::Paragraph;
use skia_safe::Font;

use super::{apply_text_case, CachedText};
use crate::text::doc::{TextData, TextParagraph};

/// One run of glyphs one face shaped for one span, copied out of
/// `Paragraph::visit` (whose slices live only inside its closure).
pub struct PositionedRun {
    /// Index of the paragraph in `CachedText.paragraphs` / `TextData.paragraphs`.
    pub paragraph: usize,
    /// Index of the span in that paragraph whose text and paint these glyphs are.
    pub span: usize,
    /// The exact font Skia shaped the run with: its face (a family, a fallback or
    /// emoji, at its instanced variation), size and synthetic bold/oblique.
    pub font: Font,
    /// The run's baseline origin, node-local.
    pub origin: (f32, f32),
    pub glyphs: Vec<u16>,
    /// Per-glyph positions relative to `origin`.
    pub positions: Vec<(f32, f32)>,
    /// `glyphs.len() + 1` utf8 byte offsets into the paragraph's shaped text
    /// (`paragraph_text`).
    pub utf8_starts: Vec<u32>,
}

/// Every body run of `cached` (list markers excluded), placed as `paint_text` places
/// them: the paragraph's `(x_origin, v_offset + block_offset)` frame, its authored
/// fractional line translation, then each glyph at `origin + position`. Skia runs
/// one face across spans that differ only in paint, so a run is split wherever its
/// glyphs move into another span of `text`.
pub fn positioned_runs(
    cached: &mut CachedText,
    text: &TextData,
    v_offset: f32,
) -> Vec<PositionedRun> {
    let mut runs = Vec::new();
    for paragraph in 0..cached.paragraphs.len() {
        let Some(source) = text.paragraphs.get(paragraph) else {
            continue;
        };
        let translations: Vec<f32> = (0..cached.paragraphs[paragraph].line_number())
            .map(|line| cached.line_translation(paragraph, line))
            .collect();
        let x0 = cached.x_origins.get(paragraph).copied().unwrap_or(0.0);
        let y0 = v_offset + cached.block_offsets.get(paragraph).copied().unwrap_or(0.0);
        let mut visited = Vec::new();
        visit_runs(
            &mut cached.paragraphs[paragraph],
            (x0, y0),
            &translations,
            paragraph,
            &mut visited,
        );
        let (_, span_ends) = paragraph_text(source);
        for run in visited {
            split_at_spans(run, &span_ends, &mut runs);
        }
    }
    runs
}

/// Split `run` into maximal glyph ranges that fall in one span each.
fn split_at_spans(run: PositionedRun, span_ends: &[usize], out: &mut Vec<PositionedRun>) {
    let span_of = |glyph: usize| span_at(span_ends, run.utf8_starts[glyph] as usize);
    let mut start = 0;
    while start < run.glyphs.len() {
        let span = span_of(start);
        let mut end = start + 1;
        while end < run.glyphs.len() && span_of(end) == span {
            end += 1;
        }
        if let Some(span) = span {
            out.push(PositionedRun {
                paragraph: run.paragraph,
                span,
                font: run.font.clone(),
                origin: run.origin,
                glyphs: run.glyphs[start..end].to_vec(),
                positions: run.positions[start..end].to_vec(),
                utf8_starts: run.utf8_starts[start..=end].to_vec(),
            });
        }
        start = end;
    }
}

/// The runs of one laid-out Skia paragraph placed at `frame`, appended to `out`,
/// each attributed to span 0 (a list marker's paragraph has one).
pub(super) fn visit_runs(
    paragraph: &mut Paragraph,
    frame: (f32, f32),
    line_translations: &[f32],
    index: usize,
    out: &mut Vec<PositionedRun>,
) {
    paragraph.visit(|line, info| {
        let Some(info) = info else { return };
        if info.count() == 0 {
            return;
        }
        let origin = info.origin();
        let translation = line_translations.get(line).copied().unwrap_or(0.0);
        out.push(PositionedRun {
            paragraph: index,
            span: 0,
            font: info.font().clone(),
            origin: (frame.0 + origin.x, frame.1 + origin.y + translation),
            glyphs: info.glyphs().to_vec(),
            positions: info.positions().iter().map(|p| (p.x, p.y)).collect(),
            utf8_starts: info.utf8_starts().to_vec(),
        });
    });
}

/// The paragraph's shaped text (each span's `apply_text_case` output, in order —
/// exactly what `Paragraph` shaped, so `utf8_starts` index into it) and each span's
/// byte end in it.
pub fn paragraph_text(paragraph: &TextParagraph) -> (String, Vec<usize>) {
    let mut text = String::new();
    let mut ends = Vec::with_capacity(paragraph.spans.len());
    for span in &paragraph.spans {
        let (cased, _) = apply_text_case(&span.text, span.text_case);
        text.push_str(&cased);
        ends.push(text.len());
    }
    (text, ends)
}

/// The span a utf8 byte offset of the shaped text falls in (`paragraph_text` ends).
fn span_at(span_ends: &[usize], at: usize) -> Option<usize> {
    span_ends.iter().position(|end| at < *end)
}
