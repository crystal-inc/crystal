//! Preserve explicit fractional advances without reshaping or scaling glyphs.
//!
//! Owned by CachedText, valid for exactly its version/layout box/font inputs,
//! rebuilt by the existing pre-pass and dropped with that cache entry. Storage
//! is bounded by the admitted input glyph/line count, including the stroke pass.
//! SkParagraph.visit omits decoration and partial-glyph paint clips, so only a
//! uniform, undecorated authored style uses this replay; every other paragraph
//! keeps Paragraph.paint and its original readback untouched.

use skia_safe::{textlayout::Paragraph, Canvas, Paint, Point, TextBlob};

use crate::scene::paint_data::{LineHeightUnit, TextDecoration};
use crate::text::doc::{TextParagraph, TextSpan};

#[derive(Clone, Copy)]
pub(super) struct FractionalLine {
    pub start: usize,
    pub end: usize,
    pub top: f32,
    pub height: f32,
    pub translation: f32,
}

struct PositionedRun {
    line: usize,
    blob: TextBlob,
    origin: Point,
}

pub(super) struct FractionalParagraph {
    pub lines: Vec<FractionalLine>,
    pub height: f32,
    paint: Paint,
    runs: Vec<PositionedRun>,
}

pub(super) fn authored_fractional_height(para: &TextParagraph) -> Option<f32> {
    let first = para.spans.first()?;
    let height = explicit_fractional_height(first)?;
    // Uniform paint/style prevents partial ligature clips that visit omits.
    let uniform = para.spans.iter().all(|span| {
        span.font_alias == first.font_alias
            && span.font_size.to_bits() == first.font_size.to_bits()
            && span.font_weight == first.font_weight
            && span.italic == first.italic
            && span.color == first.color
            && span.line_height_unit == first.line_height_unit
            && span.line_height.to_bits() == first.line_height.to_bits()
            && span.letter_spacing_unit == first.letter_spacing_unit
            && span.letter_spacing.to_bits() == first.letter_spacing.to_bits()
            && span.text_case == first.text_case
            && matches!(span.decoration, TextDecoration::None)
    });
    uniform.then_some(height)
}

/// Constant-time admission predicate; the complete style check is layout-only.
pub(super) fn explicit_fractional_height(first: &TextSpan) -> Option<f32> {
    let height = match first.line_height_unit {
        LineHeightUnit::Px => first.line_height,
        LineHeightUnit::Percent => first.font_size * first.line_height / 100.0,
        LineHeightUnit::Auto => return None,
    };
    if !height.is_finite() || height <= 0.0 || height.fract() == 0.0 || first.font_size < 1.0 {
        return None;
    }
    Some(height)
}

impl FractionalParagraph {
    pub fn build(paragraph: &mut Paragraph, height: f32, paint: Paint) -> Option<Self> {
        let metrics = paragraph.get_line_metrics();
        // Competing fallback metrics may expand a line even at a shared height.
        // Do not replace that run union with a smaller authored box.
        if metrics
            .iter()
            .any(|m| ((m.ascent + m.descent) as f32 - height).abs() > 0.001)
        {
            return None;
        }
        let mut old_top = 0.0;
        let mut previous_end = 0;
        let mut lines = Vec::with_capacity(metrics.len().max(1));
        for (index, metric) in metrics.iter().enumerate() {
            let top = index as f32 * height;
            // Skia's synthetic final empty line can start at the preceding
            // newline's index. Visual ranges must remain disjoint or a caret
            // before that newline receives the following line's translation.
            let start = metric.start_index.max(previous_end);
            let end = metric.end_including_newline.max(start);
            previous_end = end;
            lines.push(FractionalLine {
                start,
                end,
                top,
                height,
                translation: top - old_top,
            });
            old_top += metric.height as f32;
        }
        if lines.is_empty() {
            lines.push(FractionalLine {
                start: 0,
                end: 0,
                top: 0.0,
                height,
                translation: 0.0,
            });
        }
        let mut runs = Vec::new();
        paragraph.visit(|line, info| {
            if let Some(info) = info {
                if let Some(blob) =
                    TextBlob::from_pos_text(info.glyphs(), info.positions(), info.font())
                {
                    runs.push(PositionedRun {
                        line,
                        blob,
                        origin: info.origin(),
                    });
                }
            }
        });
        Some(Self {
            height: lines.len() as f32 * height,
            lines,
            paint,
            runs,
        })
    }

    pub fn paint(&self, canvas: &Canvas, origin: Point) {
        for run in &self.runs {
            canvas.draw_text_blob(
                &run.blob,
                (
                    origin.x + run.origin.x,
                    origin.y + run.origin.y + self.lines[run.line].translation,
                ),
                &self.paint,
            );
        }
    }

    pub fn line_at_offset(&self, offset: usize) -> &FractionalLine {
        self.lines
            .iter()
            .rev()
            .find(|line| offset >= line.start)
            .unwrap_or(&self.lines[0])
    }

    pub fn original_y(&self, y: f32) -> f32 {
        let line = self
            .lines
            .iter()
            .rev()
            .find(|line| y >= line.top)
            .unwrap_or(&self.lines[0]);
        y - line.translation
    }
}
