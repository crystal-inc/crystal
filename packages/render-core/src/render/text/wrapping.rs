//! Authored wrapping policy, applied only in the existing layout pre-pass.
//! Searches reuse one shaped Paragraph; paint and every readback consume its
//! final layout plus the shared full-column x origin. The default integer Wrap
//! path is unchanged. Strategy searches are bounded in line count and iterations.
use skia_safe::textlayout::Paragraph;

#[cfg(not(feature = "blood"))]
use crate::scene::paint_data::{ListStyle, TextAlign};
#[cfg(not(feature = "blood"))]
use crate::text::doc::{TextParagraph, TextWrapStrategy};

use super::textcase::apply_text_case;

#[cfg(feature = "blood")]
#[path = "wrapping_blood.rs"]
mod blood_wrapping;
#[cfg(feature = "blood")]
pub(super) use blood_wrapping::layout_paragraph;

#[cfg(not(feature = "blood"))]
const CSS_LAYOUT_QUANTUM: f32 = 1.0 / 64.0;
#[cfg(not(feature = "blood"))]
const MAX_SEARCH_STEPS: usize = 16;

/// Lay out and return the inline-origin correction from the final paragraph
/// width to the authored full column. Neither the node box nor glyphs scale.
#[cfg(not(feature = "blood"))]
pub(super) fn layout_paragraph(
    paragraph: &mut Paragraph,
    source: &TextParagraph,
    width: f32,
    max_lines: Option<usize>,
) -> f32 {
    paragraph.layout(width);
    if width == f32::MAX {
        paragraph.layout(paragraph.max_intrinsic_width().ceil().max(1.0));
        return 0.0;
    }

    let mut available = width;
    let intrinsic = paragraph.max_intrinsic_width();
    // Browser layout rectangles have 1/64-pixel precision. A shaped advance
    // inside that quantization band must not turn a source's one line into two.
    // Restrict this admission tolerance to finite fractional constraints.
    if width.is_finite()
        && width.fract() != 0.0
        && !matches!(source.align, TextAlign::Justify)
        && intrinsic.is_finite()
        && intrinsic > width
        && intrinsic - width <= CSS_LAYOUT_QUANTUM
    {
        available = intrinsic;
        paragraph.layout(available);
    }

    let target_lines = paragraph.line_number();
    let line_limit = match source.wrap_strategy {
        TextWrapStrategy::Wrap => 0,
        TextWrapStrategy::Balance => 6,
        TextWrapStrategy::Pretty => 10,
    };
    let supported = width.is_finite()
        && target_lines > 1
        && target_lines <= line_limit
        && max_lines.is_none()
        && matches!(source.list_style, ListStyle::None)
        && source.list_level == 0
        && source.paragraph_indent == 0.0
        && !matches!(source.align, TextAlign::Justify)
        && !source
            .spans
            .iter()
            .any(|span| span.text.contains(['\n', '\r']));

    if supported {
        let painted: String = source
            .spans
            .iter()
            .map(|span| apply_text_case(&span.text, span.text_case).0)
            .collect();
        // Pretty only changes an actual orphan; a good final line stays greedy.
        if source.wrap_strategy != TextWrapStrategy::Pretty
            || last_line_words(paragraph, &painted) < 2
        {
            let final_width = match source.wrap_strategy {
                TextWrapStrategy::Balance => {
                    smallest_width_for_lines(paragraph, available, target_lines)
                }
                TextWrapStrategy::Pretty => {
                    largest_width_without_orphan(paragraph, &painted, available, target_lines)
                }
                TextWrapStrategy::Wrap => available,
            };
            paragraph.layout(final_width);
            // Skia's line breaker floors advances to hundredths even when its
            // paragraph rounding hack is disabled. The accepted line can be a
            // few thousandths wider than the search result; with negative
            // spacing that activates a clipped half-gap instead of centering.
            let longest = paragraph
                .get_line_metrics()
                .iter()
                .map(|line| line.width as f32)
                .fold(0.0_f32, f32::max);
            let aligned_width = (longest + CSS_LAYOUT_QUANTUM).min(available);
            if longest >= final_width
                && longest - final_width <= CSS_LAYOUT_QUANTUM
                && aligned_width > longest
            {
                // A strictly positive slack makes TextLine::format replace its
                // constructor's half-spacing shift with actual center/right alignment.
                paragraph.layout(aligned_width);
                if paragraph.line_number() != target_lines
                    || (source.wrap_strategy == TextWrapStrategy::Pretty
                        && last_line_words(paragraph, &painted) < 2)
                {
                    paragraph.layout(final_width);
                }
            }
        }
    }

    let slack = width - paragraph.max_width();
    match source.align {
        TextAlign::Center => slack / 2.0,
        TextAlign::Right => slack,
        TextAlign::Left | TextAlign::Justify => 0.0,
    }
}

#[cfg(not(feature = "blood"))]
fn smallest_width_for_lines(paragraph: &mut Paragraph, width: f32, lines: usize) -> f32 {
    let mut low = paragraph.min_intrinsic_width().min(width).max(1.0);
    let mut high = width;
    for _ in 0..MAX_SEARCH_STEPS {
        if high - low <= CSS_LAYOUT_QUANTUM {
            break;
        }
        let candidate = low + (high - low) / 2.0;
        paragraph.layout(candidate);
        if paragraph.line_number() <= lines {
            high = candidate;
        } else {
            low = candidate;
        }
    }
    high
}

#[cfg(not(feature = "blood"))]
fn largest_width_without_orphan(
    paragraph: &mut Paragraph,
    text: &str,
    width: f32,
    lines: usize,
) -> f32 {
    let mut low = paragraph.min_intrinsic_width().min(width).max(1.0);
    let mut high = width;
    let mut best = None;
    for _ in 0..MAX_SEARCH_STEPS {
        if high - low <= CSS_LAYOUT_QUANTUM {
            break;
        }
        let candidate = low + (high - low) / 2.0;
        paragraph.layout(candidate);
        let count = paragraph.line_number();
        if count > lines {
            low = candidate;
        } else if count == lines && last_line_words(paragraph, text) >= 2 {
            best = Some(candidate);
            low = candidate;
        } else {
            high = candidate;
        }
    }
    best.unwrap_or(width)
}

fn last_line_words(paragraph: &Paragraph, text: &str) -> usize {
    let range = paragraph.get_actual_text_range(paragraph.line_number().saturating_sub(1), false);
    text.get(range.start..range.end)
        .map_or(0, |line| line.split_whitespace().count())
}
