//! A laid-out text node as OUTLINES: every mark `paint_text` draws — body glyphs,
//! list markers, underlines and strikethroughs — as vector paths in NODE-LOCAL
//! space, grouped by the span whose paint fills them. A vector export that must
//! not depend on the reader having the fonts (SVG) draws these instead of text.
//!
//! Glyphs come from the exact font each run was shaped with (`Font::get_path`),
//! placed by `runs.rs` exactly where paint places them. Decorations follow
//! SkParagraph's own rule (the run font's underline / strikeout metrics, the
//! authored thickness multiplier, the decoration style's dash or wave), and a D5
//! offset underline takes the self-painted overlay geometry `layout_text`
//! recorded. A glyph with no outline (a colour-bitmap emoji) has nothing to draw.

use skia_safe::{dash_path_effect, path_utils, Paint, PaintStyle, Path, PathBuilder};

use super::runs::{positioned_runs, visit_runs, PositionedRun};
use super::style::{decoration_thickness_multiplier, has_offset_underline};
use super::CachedText;
use crate::scene::paint_data::TextDecoration as Deco;
use crate::text::doc::{TextData, TextSpan};

/// Most dashes, dots or wave periods one decoration line is drawn with.
const MAX_DECORATION_PERIODS: usize = 4096;

/// Wire version of the encoded outlines record.
pub const TEXT_OUTLINES_VERSION: u32 = 1;

/// One filled shape of a text node, node-local.
pub struct TextOutline {
    pub paragraph: u32,
    /// The span whose paint fills it (a list marker takes its paragraph's first
    /// span, as paint does).
    pub span: u32,
    /// `0` fills with the span's own paint; otherwise a straight `0xRRGGBBAA`
    /// (an authored decoration colour).
    pub rgba: u32,
    pub path: Path,
}

/// Every mark of `cached` as outlines, `v_offset` being the vertical-align shift
/// paint draws the block at.
pub fn text_outlines(cached: &mut CachedText, text: &TextData, v_offset: f32) -> Vec<TextOutline> {
    let mut out = Vec::new();

    for run in positioned_runs(cached, text, v_offset) {
        let Some(span) = text.paragraphs[run.paragraph].spans.get(run.span) else {
            continue;
        };
        let (paragraph, span_index) = (run.paragraph as u32, run.span as u32);
        push(&mut out, paragraph, span_index, 0, glyph_outlines(&run));
        for path in native_decorations(&run, span) {
            push(
                &mut out,
                paragraph,
                span_index,
                span.decoration_color,
                Some(path),
            );
        }
    }

    for (index, prefix) in cached.prefixes.iter_mut().enumerate() {
        let Some(prefix) = prefix else { continue };
        let top = v_offset + cached.block_offsets.get(index).copied().unwrap_or(0.0);
        let mut runs = Vec::new();
        visit_runs(
            &mut prefix.paragraph,
            (prefix.x, top + prefix.y),
            &[],
            index,
            &mut runs,
        );
        for run in &runs {
            push(&mut out, index as u32, 0, 0, glyph_outlines(run));
        }
    }

    for overlay in &cached.decoration_overlays {
        let Some(span) = text
            .paragraphs
            .get(overlay.paragraph)
            .and_then(|p| p.spans.get(overlay.span))
        else {
            continue;
        };
        let x = cached
            .x_origins
            .get(overlay.paragraph)
            .copied()
            .unwrap_or(0.0);
        let top = v_offset
            + cached
                .block_offsets
                .get(overlay.paragraph)
                .copied()
                .unwrap_or(0.0);
        let y = top + overlay.baseline_y + overlay.offset + overlay.thickness / 2.0;
        // Paint draws the overlay as a solid band whatever the style.
        let path = stroked_line(
            x + overlay.x0,
            x + overlay.x1,
            y,
            overlay.thickness,
            0,
            span.font_size,
        );
        push(
            &mut out,
            overlay.paragraph as u32,
            overlay.span as u32,
            span.decoration_color,
            path,
        );
    }
    out
}

/// Encode outlines for the cross-host wire, little-endian:
///
/// ```text
/// u32 version (= TEXT_OUTLINES_VERSION)
/// u32 revision
/// u32 count
/// count × { u32 paragraph, u32 span, u32 rgba, f32 left, f32 top, f32 right, f32 bottom,
///           u32 d_len, d_len bytes of SVG path data }
/// ```
pub fn encode_text_outlines(outlines: &[TextOutline], revision: u32) -> Vec<u8> {
    let mut out = Vec::new();
    for word in [TEXT_OUTLINES_VERSION, revision, outlines.len() as u32] {
        out.extend_from_slice(&word.to_le_bytes());
    }
    for outline in outlines {
        let d = outline.path.to_svg();
        let bounds = outline.path.bounds();
        for word in [outline.paragraph, outline.span, outline.rgba] {
            out.extend_from_slice(&word.to_le_bytes());
        }
        for edge in [bounds.left, bounds.top, bounds.right, bounds.bottom] {
            out.extend_from_slice(&edge.to_le_bytes());
        }
        out.extend_from_slice(&(d.len() as u32).to_le_bytes());
        out.extend_from_slice(d.as_bytes());
    }
    out
}

fn push(out: &mut Vec<TextOutline>, paragraph: u32, span: u32, rgba: u32, path: Option<Path>) {
    if let Some(path) = path.filter(|path| !path.is_empty()) {
        out.push(TextOutline {
            paragraph,
            span,
            rgba,
            path,
        });
    }
}

/// The run's glyphs as one path, each glyph's outline at `origin + position`.
fn glyph_outlines(run: &PositionedRun) -> Option<Path> {
    let mut builder = PathBuilder::new();
    for (glyph, (x, y)) in run.glyphs.iter().zip(&run.positions) {
        if let Some(path) = run.font.get_path(*glyph) {
            builder.add_path_with_offset(&path, (run.origin.0 + x, run.origin.1 + y), None);
        }
    }
    Some(builder.detach())
}

/// The underline and strikethrough SkParagraph draws under this run itself (a D5
/// offset underline is the overlay's, not the run's).
fn native_decorations(run: &PositionedRun, span: &TextSpan) -> Vec<Path> {
    let underline = matches!(span.decoration, Deco::Underline | Deco::UnderlineStrike)
        && !has_offset_underline(span);
    let strike = matches!(span.decoration, Deco::Strike | Deco::UnderlineStrike);
    if !(underline || strike) {
        return Vec::new();
    }
    let Some((x0, x1)) = run_extent(run) else {
        return Vec::new();
    };
    let (_, metrics) = run.font.metrics();
    let size = run.font.size();
    let multiplier = decoration_thickness_multiplier(span);
    let baseline = run.origin.1;
    let mut paths = Vec::new();
    if underline {
        let thickness = metrics
            .underline_thickness()
            .filter(|t| *t > 0.0)
            .unwrap_or(size / 14.0)
            * multiplier;
        let position = metrics
            .underline_position()
            .filter(|p| *p > 0.0)
            .unwrap_or(thickness);
        paths.extend(stroked_line(
            x0,
            x1,
            baseline + position,
            thickness,
            span.decoration_style,
            size,
        ));
    }
    if strike {
        let thickness = metrics
            .strikeout_thickness()
            .filter(|t| *t > 0.0)
            .unwrap_or(size / 14.0)
            * multiplier;
        // Metrics are y-down: the strikeout sits above the baseline (negative).
        let position = metrics
            .strikeout_position()
            .unwrap_or(metrics.x_height / -2.0);
        paths.extend(stroked_line(
            x0,
            x1,
            baseline + position,
            thickness,
            span.decoration_style,
            size,
        ));
    }
    paths
}

/// The run's inline extent, node-local: its first glyph's left to its last
/// glyph's advance end.
fn run_extent(run: &PositionedRun) -> Option<(f32, f32)> {
    let first = run.positions.first()?.0;
    let last = run.positions.last()?.0;
    let mut width = [0.0];
    run.font
        .get_widths(&run.glyphs[run.glyphs.len() - 1..], &mut width);
    Some((run.origin.0 + first, run.origin.0 + last + width[0]))
}

/// A decoration line from `x0` to `x1` centred on `y`, `thickness` thick, in the
/// span's decoration style (0 solid, 1 wavy, 2 dotted, 3 dashed), as a fill —
/// SkParagraph's own geometry (`Decorations.cpp`): a dash or dot pattern scaled by
/// `font_size / 14`, a wave of quarter-length `thickness`.
fn stroked_line(
    x0: f32,
    x1: f32,
    y: f32,
    thickness: f32,
    style: u8,
    font_size: f32,
) -> Option<Path> {
    if !(x0.is_finite() && x1.is_finite() && y.is_finite() && thickness.is_finite())
        || x1 <= x0
        || thickness <= 0.0
    {
        return None;
    }
    // A pattern whose period is tiny next to the line (a microscopic font under a
    // long decoration) would emit a path per period; past the cap it is drawn
    // solid, which at that scale is what it looks like anyway.
    let scale = font_size / 14.0;
    let period = match style {
        1 => thickness * 2.0,
        2 => scale * 2.5,
        3 => scale * 6.0,
        _ => f32::INFINITY,
    };
    let style = if (x1 - x0) / period > MAX_DECORATION_PERIODS as f32 {
        0
    } else {
        style
    };
    let mut line = PathBuilder::new();
    line.move_to((x0, y));
    if style == 1 {
        let quarter = thickness;
        let width = x1 - x0;
        let mut x = 0.0;
        let mut count = 0;
        while x + quarter * 2.0 < width {
            let rise = if count % 2 != 0 { quarter } else { -quarter };
            line.r_quad_to((quarter, rise), (quarter * 2.0, 0.0));
            x += quarter * 2.0;
            count += 1;
        }
        let rest = width - x;
        if rest > 0.0 {
            let sign = if count % 2 == 0 { -1.0 } else { 1.0 };
            line.r_quad_to(
                (rest / 2.0, rest / 2.0 * sign),
                (rest, (rest - rest * rest / (quarter * 2.0)) * sign),
            );
        }
    } else {
        line.line_to((x1, y));
    }
    let mut paint = Paint::default();
    paint.set_style(PaintStyle::Stroke);
    paint.set_stroke_width(thickness);
    let intervals = match style {
        2 => Some([scale, scale * 1.5]),
        3 => Some([scale * 4.0, scale * 2.0]),
        _ => None,
    };
    if let Some(intervals) = intervals {
        paint.set_path_effect(dash_path_effect::new(&intervals, 0.0));
    }
    let mut filled = PathBuilder::new();
    path_utils::fill_path_with_paint(&line.detach(), &paint, &mut filled, None, None);
    Some(filled.detach())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_pattern_too_fine_for_its_line_is_drawn_solid() {
        // A 0.01 px font under a 10 000 px line: millions of dashes or waves.
        for style in [1, 2, 3] {
            let path = stroked_line(0.0, 10_000.0, 0.0, 0.001, style, 0.01).expect("a line");
            assert!(
                path.count_points() <= 8,
                "style {style}: {} points",
                path.count_points()
            );
        }
        // At an ordinary size the pattern is kept.
        let dashed = stroked_line(0.0, 200.0, 0.0, 2.0, 3, 28.0).expect("a line");
        assert!(dashed.count_points() > 8);
    }

    #[test]
    fn a_non_finite_line_draws_nothing() {
        assert!(stroked_line(0.0, f32::INFINITY, 0.0, 1.0, 0, 14.0).is_none());
        assert!(stroked_line(0.0, 10.0, f32::NAN, 1.0, 0, 14.0).is_none());
    }
}
