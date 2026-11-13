//! Text layout pre-pass (EXPENSIVE, once per node per content/size change):
//! builds + lays out one `SkParagraph` per logical paragraph, stroke paragraphs,
//! truncation fit, and stacks them into the public `CachedText`.

use skia_safe::{
    textlayout::{Paragraph, TextStyle},
    Paint,
};

use crate::render::paints::rgba_color;
use crate::scene::paint_data::{AutoResize, ListStyle, StrokePosition, TextAlign, TextTruncation};
use crate::text::doc::{TextData, TextParagraph};
use crate::text::fonts::FontStore;

use super::fractional::{
    authored_fractional_height, explicit_fractional_height, FractionalParagraph,
};
use super::ink::{decoration_ink, paragraph_ink, union_ink, InkBounds};
use super::lists::{compute_list_item_indices, list_indent, list_prefix};
use super::style::{build_paragraph, collect_decoration_overlays, letter_spacing_px};
use super::textcase::build_pm_range;
use super::{CachedText, DecorationOverlay, ListPrefix, ParagraphPmRange, TextStroke};

/// The constraint width to lay out at, by the node's auto-resize mode. Auto-width
/// modes hug the content (no wrapping — break only on hard newlines) by laying
/// out at an effectively unbounded width; fixed / auto-height modes wrap inside
/// the box width. The pre-pass keys staleness on this EFFECTIVE width, not the
/// raw box width, so toggling auto-width re-lays-out.
pub fn layout_width(mode: AutoResize, box_w: f32) -> f32 {
    match mode {
        AutoResize::AutoWidth | AutoResize::AutoBoth => f32::MAX,
        AutoResize::Fixed | AutoResize::AutoHeight => box_w,
    }
}

/// The constraint `(box_w, box_h)` a text node lays out at, honoring an ACTIVE
/// RESIZE MODIFIER box. During a resize gesture the renderer writes a per-id box
/// override (`set_modifier_box`) every frame with the LIVE width/height — the
/// graph isn't mutated until commit. The text layout must re-wrap to that live
/// width so wrapping updates per frame; without this the
/// paragraph stays wrapped to the COMMITTED width until pointerup.
///
/// `committed` is the node's committed `(w, h)`; `modifier_box` is the active
/// gesture box's `(w, h)` (`None` when no resize/scale/rotate gesture is on this
/// node). When a modifier is active its dimensions win; otherwise the committed
/// dimensions are used. The returned width is run through `layout_width` so the
/// auto-resize mode (auto-width hugs content) still governs wrapping — a resized
/// auto-width box keeps laying out unbounded, a resized fixed box re-wraps to the
/// dragged width. The height is the effective box height verbatim (drives the
/// truncation height-fit budget + staleness key, same as the committed path).
pub fn effective_layout_box(
    mode: AutoResize,
    committed: (f32, f32),
    modifier_box: Option<(f32, f32)>,
) -> (f32, f32) {
    let (w, h) = modifier_box.unwrap_or(committed);
    (layout_width(mode, w), h)
}

// SkParagraph owns native shaping/line-breaking structures whose allocator is
// opaque to Rust. Export admission therefore reserves a conservative 64 KiB
// allowance for every constructed paragraph in addition to exact Rust container
// and UTF-8-driven slots. This is an input admission bound, not a claim about the
// opaque allocator's internal byte count. Truncation can construct a replacement
// paragraph and text stroke builds a second retained set, so both passes are
// admitted before layout begins.
const OPAQUE_PARAGRAPH_WORKING_BYTES: usize = 64 * 1024;
const TEXT_INPUT_WORKING_BYTES_PER_BYTE: usize = 256;
// Copied glyph blobs and line metadata are charged only for paragraphs whose
// first style could activate replay; the full eligibility scan stays in layout.
const FRACTIONAL_INPUT_WORKING_BYTES_PER_BYTE: usize = 256;

/// Resumable admission calculation for one text payload. Each `advance` call
/// inspects at most one paragraph or span, so export preparation can honour its
/// deadline even when a single node carries a very large document.
pub(crate) struct TextLayoutWorkingBytesCursor {
    paragraph: usize,
    span: usize,
    paragraph_admitted: bool,
    paragraph_passes: usize,
    per_paragraph: usize,
    bytes: usize,
    paragraph_input: usize,
    fill_layers: usize,
    complex_fills: bool,
    decoration_masks: usize,
}

pub(crate) enum TextLayoutWorkingBytesStep {
    Inspected { font_id: Option<u32> },
    Complete(usize),
}

impl TextLayoutWorkingBytesCursor {
    pub(crate) fn new(text: &TextData, has_stroke: bool) -> Option<Self> {
        let truncation_pass = usize::from(matches!(text.truncation, TextTruncation::Ending));
        let paragraph_passes = 1usize
            .checked_add(truncation_pass)?
            .checked_add(usize::from(has_stroke))?;
        let retained_per_paragraph = std::mem::size_of::<LaidParagraph>()
            .checked_add(std::mem::size_of::<Paragraph>())?
            .checked_add(std::mem::size_of::<Option<FractionalParagraph>>())?
            .checked_add(std::mem::size_of::<ParagraphPmRange>())?
            .checked_add(std::mem::size_of::<Option<ListPrefix>>())?
            .checked_add(std::mem::size_of::<f32>() * 2)?
            .checked_add(std::mem::size_of::<u32>())?;
        let per_paragraph = OPAQUE_PARAGRAPH_WORKING_BYTES
            .checked_mul(paragraph_passes)?
            .checked_add(retained_per_paragraph.checked_mul(paragraph_passes)?)?;
        Some(Self {
            paragraph: 0,
            span: 0,
            paragraph_admitted: false,
            paragraph_passes,
            per_paragraph,
            bytes: 0,
            paragraph_input: 0,
            fill_layers: 0,
            complex_fills: false,
            decoration_masks: 0,
        })
    }

    pub(crate) fn advance(&mut self, text: &TextData) -> Option<TextLayoutWorkingBytesStep> {
        loop {
            let Some(paragraph) = text.paragraphs.get(self.paragraph) else {
                return Some(TextLayoutWorkingBytesStep::Complete(self.bytes));
            };
            if !self.paragraph_admitted {
                self.bytes = self.bytes.checked_add(self.per_paragraph)?;
                if !matches!(paragraph.list_style, ListStyle::None) {
                    // Roman ordinals can exceed a fixed digit count. This bounds
                    // their input without allocating or scanning a marker string.
                    let marker_input = text.paragraphs.len().checked_div(1000)?.checked_add(16)?;
                    let marker_bytes = OPAQUE_PARAGRAPH_WORKING_BYTES.checked_add(
                        marker_input.checked_mul(TEXT_INPUT_WORKING_BYTES_PER_BYTE)?,
                    )?;
                    self.bytes = self.bytes.checked_add(marker_bytes.checked_mul(
                        1 + usize::from(matches!(text.truncation, TextTruncation::Ending)),
                    )?)?;
                }
                self.paragraph_admitted = true;
                return Some(TextLayoutWorkingBytesStep::Inspected { font_id: None });
            }
            if let Some(span) = paragraph.spans.get(self.span) {
                let mut input = span.text.len().checked_add(span.font_alias.len())?;
                for fill in &span.fills {
                    use crate::scene::paint_data::Paint;
                    let stops = match &fill.paint {
                        Paint::Linear { stops, .. } | Paint::Radial { stops, .. }
                        | Paint::Angular { stops, .. } | Paint::Diamond { stops, .. } => stops.len(),
                        // Program knobs are not counted yet; a later P3 task
                        // accounts for them with the program store.
                        Paint::Program { .. } => 0,
                        _ => 0,
                    };
                    input = input.checked_add(std::mem::size_of::<crate::scene::paint_data::Fill>())?
                        .checked_add(stops.checked_mul(std::mem::size_of::<crate::scene::paint_data::GradientStop>())?)?;
                }
                let fractional_candidate = paragraph
                    .spans
                    .first()
                    .and_then(explicit_fractional_height)
                    .is_some();
                let per_byte = TEXT_INPUT_WORKING_BYTES_PER_BYTE
                    + if fractional_candidate {
                        FRACTIONAL_INPUT_WORKING_BYTES_PER_BYTE
                    } else {
                        0
                    };
                self.paragraph_input = self.paragraph_input.checked_add(input.checked_mul(per_byte)?)?;
                self.fill_layers = self.fill_layers.max(span.fills.len());
                self.complex_fills |= span.fills.len() > 1 || span.fills.iter().any(|fill| !matches!(fill.paint, crate::scene::paint_data::Paint::Solid { .. }));
                use crate::scene::paint_data::TextDecoration as Deco;
                let native_decoration = matches!(span.decoration, Deco::Strike | Deco::UnderlineStrike)
                    || (span.decoration == Deco::Underline && span.decoration_offset == 0.);
                if native_decoration && span.decoration_color == 0 { self.decoration_masks = self.decoration_masks.checked_add(1)?; }
                self.bytes = self.bytes.checked_add(
                    input
                        .checked_mul(per_byte)?
                        .checked_mul(self.paragraph_passes)?,
                )?;
                self.span += 1;
                return Some(TextLayoutWorkingBytesStep::Inspected {
                    font_id: Some(span.font_id),
                });
            }
            if self.complex_fills {
                let extra_passes = self.fill_layers.checked_add(self.decoration_masks)?;
                self.bytes = self.bytes.checked_add(self.per_paragraph.checked_add(self.paragraph_input)?.checked_mul(extra_passes)?)?;
                if !matches!(paragraph.list_style, ListStyle::None) {
                    let marker_input = text.paragraphs.len().checked_div(1000)?.checked_add(16)?;
                    let marker_bytes = OPAQUE_PARAGRAPH_WORKING_BYTES.checked_add(marker_input.checked_mul(TEXT_INPUT_WORKING_BYTES_PER_BYTE)?)?;
                    self.bytes = self.bytes.checked_add(marker_bytes.checked_mul(self.fill_layers)?)?;
                }
            }
            self.paragraph_input = 0;
            self.fill_layers = 0;
            self.complex_fills = false;
            self.decoration_masks = 0;
            self.paragraph += 1;
            self.span = 0;
            self.paragraph_admitted = false;
        }
    }
}

pub(crate) fn text_layout_working_bytes(text: &TextData, has_stroke: bool) -> Option<usize> {
    let mut cursor = TextLayoutWorkingBytesCursor::new(text, has_stroke)?;
    loop {
        match cursor.advance(text)? {
            TextLayoutWorkingBytesStep::Inspected { .. } => {}
            TextLayoutWorkingBytesStep::Complete(bytes) => return Some(bytes),
        }
    }
}

/// PRE-PASS (EXPENSIVE): lay out `text` at constraint width `box_w` × `box_h`,
/// stamping `version` onto the result. Builds + lays out one `SkParagraph` per
/// logical paragraph. Call ONLY when a node's cache is missing or stale — NEVER
/// from `paint_text`.
///
/// TRUNCATION (B.8): when `text.truncation == Ending`, the layout is a TWO-PASS
/// fit. Pass 1 lays out every paragraph unbounded (as before) to learn each
/// paragraph's line count + height; from those we derive a NODE-LEVEL line
/// budget = `min(max_lines, lines-that-fit-in-box_h).max(1)`. Pass 2 distributes
/// the budget across paragraphs in order — paragraphs fully within the budget are
/// kept as-is, the paragraph where the budget runs out is REBUILT with
/// `set_max_lines(remaining) + set_ellipsis("…")` and re-laid-out (so the "…"
/// lands on its last visible line), and paragraphs entirely beyond the budget are
/// DROPPED from the cache. With `truncation == None` this reduces to the original
/// single-pass behavior (the common case + every non-truncated node — they get
/// `box_h` but ignore it). The truncated paragraphs are what's cached, so
/// `paint_text` stays layout-free.
// TODO: Add text-on-path projection after the text editing model is approved.
pub fn layout_text(
    fonts: &FontStore,
    text: &TextData,
    box_w: f32,
    box_h: f32,
    version: u64,
    stroke: Option<TextStroke>,
) -> CachedText {
    // P0 #11: the per-list-run ordinal for every paragraph, computed ONCE from
    // the full flat sequence (document order) — see `compute_list_item_indices`.
    // Threaded into the fill and truncation re-fit so a marker's number always
    // reflects its position within its OWN list run, not its nesting level.
    let item_indices = compute_list_item_indices(&text.paragraphs);

    // PASS 1 — lay out every paragraph at its full (unbudgeted) line count.
    let mut laid = Vec::with_capacity(text.paragraphs.len());
    for (pi, para) in text.paragraphs.iter().enumerate() {
        laid.push(lay_out_paragraph(
            fonts,
            para,
            pi,
            box_w,
            None,
            item_indices[pi],
        ));
    }

    // Compute the node-level line budget for Ending truncation, then re-fit any
    // paragraph that straddles / overruns the budget. `None` (no truncation) skips
    // the whole pass — the laid paragraphs from pass 1 are final.
    if matches!(text.truncation, TextTruncation::Ending) {
        apply_truncation(fonts, text, box_w, box_h, &item_indices, &mut laid);
    }

    let mut cached = assemble(version, box_w, box_h, laid);

    // STROKE PASS (B.9, D15): build a parallel paragraph set whose runs carry a
    // stroked foreground paint, at the SAME box width so positions match the
    // fill paragraphs. Only the laid-out `Paragraph`s are needed — overlays /
    // prefixes / metrics are painted with the FILL pass, so the stroke set is a
    // pure visual underlay. The line budget that truncation produced is mirrored
    // by capping each stroke paragraph at the matching fill paragraph's line
    // count (so a truncated heading's stroke ends with the glyphs, not beyond).
    if let Some(stroke) = stroke {
        if stroke.width > 0.0 {
            cached.stroke_paragraphs = Some(build_stroke_paragraphs(
                fonts,
                text,
                &mut cached,
                stroke,
            ));
            cached.stroke_position = stroke.position;
        }
    }

    cached.fill_paint_simple = !text.paragraphs.iter().any(super::fills::paragraph_has_complex_fills);
    cached
}

/// Build the STROKE paragraph set (B.9): one laid-out `Paragraph` per FILL
/// paragraph slot, each run's foreground swapped for a stroked `SkPaint`. Laid
/// out at the same `box_w`, and capped at the fill paragraph's final line count
/// (post-truncation) with an ellipsis so a truncated node's stroke matches its
/// fill. Source paragraphs are taken in fill-cache slot order; truncation only
/// ever DROPS trailing paragraphs, so the first `cached.paragraphs.len()` source
/// paragraphs line up 1:1 with the cached slots.
fn build_stroke_paragraphs(
    fonts: &FontStore,
    text: &TextData,
    cached: &mut CachedText,
    stroke: TextStroke,
) -> Vec<Paragraph> {
    // Center strokes at the raw width (the stroke straddles the glyph outline).
    // Inside/outside bake a DOUBLED band that `paint_text` masks by the fill to
    // keep only the inner / outer half (the double-width + mask-by-fill model).
    let stroke_w = if matches!(stroke.position, StrokePosition::Center) {
        stroke.width
    } else {
        stroke.width * 2.0
    };
    let transform = move |base: &TextStyle, _: &crate::text::doc::TextSpan| stroke_text_style(base, stroke.color, stroke_w);
    let mut out = Vec::with_capacity(cached.paragraphs.len());
    for (slot, fill_para) in cached.paragraphs.iter().enumerate() {
        let Some(src) = text.paragraphs.get(slot) else {
            break; // fill cache never has more slots than source paragraphs
        };
        // Match the fill paragraph's (possibly truncated) line count.
        // Stroke paint only consumes glyphs; do not prepare unused markers,
        // decorations or readback geometry for this parallel paragraph set.
        // Replay the fill's final constraint so a truncation cap cannot bypass
        // its authored balance/pretty policy or run a second width search.
        let mut paragraph = super::style::build_paint_paragraph(
            fonts, src, fill_para, matches!(text.truncation, TextTruncation::Ending), &transform,
        );
        let fractional = cached.fractional_paragraphs[slot]
            .as_ref()
            .and_then(|fill| {
                let style = stroke_text_style(
                    &super::style::span_to_text_style(fonts, &src.spans[0]),
                    stroke.color,
                    stroke_w,
                );
                FractionalParagraph::build(&mut paragraph, fill.lines[0].height, style.foreground())
            });
        cached.fractional_stroke_paragraphs.push(fractional);
        out.push(paragraph);
    }
    out
}

/// Build a stroked-foreground `TextStyle` from a fill run's `base` style: clone
/// it (so font / size / spacing / variation axes are preserved) and replace its
/// foreground paint with a Stroke-style `SkPaint` of exactly `width`. The caller
/// (`build_stroke_paragraphs`) passes the position-adjusted width — raw for
/// center, doubled for inside/outside (the doubled band is masked by the fill in
/// `paint_text`). No blend mode here: `paint_text` does the per-position layering.
fn stroke_text_style(base: &TextStyle, stroke_color: u32, width: f32) -> TextStyle {
    let mut s = base.clone();
    let mut p = Paint::default();
    p.set_style(skia_safe::paint::Style::Stroke);
    p.set_stroke_width(width);
    p.set_color(rgba_color(stroke_color));
    p.set_anti_alias(true);
    s.set_foreground_paint(&p);
    s
}

/// One paragraph laid out, plus the geometry `layout_text` derives from it. Kept
/// internal — `layout_text` stacks these into the public `CachedText`.
struct LaidParagraph {
    paragraph: Paragraph,
    fractional: Option<FractionalParagraph>,
    alignment_correction: f32,
    /// Index of the source paragraph (used by decoration overlays).
    source_index: usize,
    x_origin: f32,
    inline_spacing_edges: InlineSpacingEdges,
    prefix: Option<ListPrefix>,
    /// Inter-paragraph gap ABOVE this paragraph (0 for the first).
    gap_above: f32,
    /// Decoration overlays measured against THIS layout (re-measured on re-fit).
    overlays: Vec<DecorationOverlay>,
    /// The band this paragraph's AUTHORED decorations paint, paragraph-local and
    /// measured against THIS layout — the half of the node's ink that is not a
    /// glyph, so `paragraph_ink` cannot see it. `None` when no run authors a
    /// decoration offset or thickness.
    decoration_ink: Option<InkBounds>,
    /// PM range + source→painted code-unit map for the caret read-back (C.1).
    pm_range: ParagraphPmRange,
}

/// SkParagraph contributes half of a run's letter spacing outside each end of
/// an unwrapped paragraph. Auto-width layouts remove those two outer half-gaps
/// once here so every cache consumer shares the same logical and paint origin.
#[derive(Clone, Copy, Debug, Default)]
struct InlineSpacingEdges {
    leading: f32,
    trailing: f32,
}

impl InlineSpacingEdges {
    fn for_unwrapped_paragraph(para: &TextParagraph) -> Self {
        let mut runs = para.spans.iter().filter(|span| !span.text.is_empty());
        let Some(first) = runs.next() else {
            return Self::default();
        };
        let last = runs.next_back().unwrap_or(first);
        let leading = letter_spacing_px(first) / 2.0;
        let trailing = letter_spacing_px(last) / 2.0;
        Self {
            leading: if leading.is_finite() { leading } else { 0.0 },
            trailing: if trailing.is_finite() { trailing } else { 0.0 },
        }
    }
}

/// The effective layout width of a paragraph: `box_w` minus its first-line indent
/// (left-aligned only) and its list gutter. Both narrow the column so the body
/// wraps inside the reduced width. Returns `(indent + gutter, available_width)`.
fn paragraph_inset(para: &TextParagraph, box_w: f32) -> (f32, f32) {
    let indent = if matches!(para.align, TextAlign::Left) {
        para.paragraph_indent
    } else {
        0.0
    };
    let li = list_indent(para);
    let avail = (box_w - indent - li).max(1.0);
    (indent + li, avail)
}

/// Build + lay out ONE paragraph at constraint width derived from `box_w`,
/// capping it at `max_lines` (with an ellipsis on the last visible line) when
/// `Some`. Derives the x origin, list marker, and decoration overlays. The
/// inter-paragraph gap-above is recorded so the stack in `assemble` can place it.
fn lay_out_paragraph(
    fonts: &FontStore,
    para: &TextParagraph,
    source_index: usize,
    box_w: f32,
    max_lines: Option<usize>,
    item_index: u32,
) -> LaidParagraph {
    let (x_origin, avail) = paragraph_inset(para, box_w);
    // Only auto-width/auto-both reach layout with the sentinel unbounded width.
    // Wrapped fixed/auto-height needs visual-line edge data; preserve its
    // existing behavior until the cache represents those lines explicitly.
    let inline_spacing_edges = if box_w == f32::MAX {
        InlineSpacingEdges::for_unwrapped_paragraph(para)
    } else {
        InlineSpacingEdges::default()
    };
    let mut paragraph = build_paragraph(fonts, para, avail, max_lines, None);
    let alignment_correction =
        super::wrapping::layout_paragraph(&mut paragraph, para, avail, max_lines);

    let fractional = authored_fractional_height(para).and_then(|height| {
        let paint = super::fills::solid_foreground(&para.spans[0].fills);
        FractionalParagraph::build(&mut paragraph, height, paint)
    });

    // D5: measure the self-painted offset-underline segments against THIS layout.
    let mut overlays = Vec::new();
    collect_decoration_overlays(&paragraph, para, source_index, &mut overlays);
    // …and, against the SAME layout, the band every authored decoration paints —
    // Skia's own underline/strike included, which the overlays do not describe.
    let decoration_ink = decoration_ink(&paragraph, para);

    // Marker geometry: gutter inline x, body first-line baseline (0.7× size).
    let first_span = para.spans.first();
    let body_font_size = first_span.map(|s| s.font_size).unwrap_or(16.0);
    let body_color = first_span.map(|s| super::fills::decoration_rgba(&s.fills)).unwrap_or(0);
    let baseline_y = paragraph
        .get_line_metrics_at(0)
        .map(|m| m.baseline as f32)
        .unwrap_or(body_font_size * 0.8);
    let li = list_indent(para);
    let indent = x_origin - li;
    let prefix = list_prefix(para, item_index).map(|glyph| {
        let font_size = body_font_size * 0.7;
        let mut marker_paint = Paint::default();
        marker_paint.set_color(rgba_color(body_color));
        let marker = super::style::build_list_marker(fonts, &glyph, font_size, &marker_paint);
        let marker_baseline = marker
            .get_line_metrics_at(0)
            .map(|m| m.baseline as f32)
            .unwrap_or(font_size * 0.8);
        ListPrefix {
            paragraph: marker,
            text: glyph,
            x: indent + li / 3.0,
            y: baseline_y - marker_baseline,
        }
    });

    LaidParagraph {
        paragraph,
        fractional,
        alignment_correction,
        source_index,
        x_origin: x_origin - inline_spacing_edges.leading + alignment_correction,
        inline_spacing_edges,
        prefix,
        gap_above: if source_index > 0 {
            para.paragraph_spacing
        } else {
            0.0
        },
        overlays,
        decoration_ink,
        pm_range: build_pm_range(para),
    }
}
/// Painted code-unit count of a laid-out paragraph's LAST VISIBLE LINE end (the
/// 9b.8 truncated-tail clamp source). For an ellipsized paragraph the painted
/// text stops on the last visible line BEFORE the source end; this returns that
/// painted end-index (the last line metric's `end_index`, which is a UTF-16
/// code-unit offset into the PAINTED text). `None` when the paragraph has no
/// line metrics. The ellipsis glyph itself is appended by Skia past
/// `end_index`, so clamping to `end_index` keeps the caret at the last REAL
/// painted glyph's trailing edge, not inside the "…".
fn painted_last_visible_end(paragraph: &Paragraph) -> Option<u32> {
    paragraph
        .get_line_metrics()
        .last()
        .map(|m| m.end_index as u32)
}

/// Apply Ending truncation IN PLACE on the pass-1 paragraphs. Computes the
/// node-level line budget from the pass-1 line counts + heights, then distributes
/// it: full paragraphs kept, the straddling paragraph re-fit with an ellipsis,
/// the rest dropped.
///
/// MULTI-PARAGRAPH BEHAVIOR (documented choice): the budget is a single line
/// count shared across the stacked paragraphs, consumed in document order — so a
/// node with several short paragraphs ellipsizes on whichever paragraph the line
/// budget runs out in, and later paragraphs vanish entirely. The
/// height-fit count walks the SAME stacked heights the paint uses (each
/// paragraph's measured height plus its gap-above), so the cut lands where the
/// box actually overflows. Single-paragraph nodes (the common case) reduce to
/// `set_max_lines(budget) + set_ellipsis` on the one paragraph.
fn apply_truncation(
    fonts: &FontStore,
    text: &TextData,
    box_w: f32,
    box_h: f32,
    item_indices: &[u32],
    laid: &mut Vec<LaidParagraph>,
) {
    // Lines that fit in the fixed box height: walk the stacked paragraphs adding
    // each line's height (+ the gap above each paragraph) until the box is full.
    let mut lines_fit_in_height = 0usize;
    let mut acc_h = 0.0_f32;
    'outer: for lp in laid.iter() {
        acc_h += lp.gap_above;
        for (index, m) in lp.paragraph.get_line_metrics().into_iter().enumerate() {
            let height = lp
                .fractional
                .as_ref()
                .map_or(m.height as f32, |p| p.lines[index].height);
            if acc_h + height > box_h {
                break 'outer;
            }
            acc_h += height;
            lines_fit_in_height += 1;
        }
    }

    let max_lines = text.max_lines.map(|n| n as usize).unwrap_or(usize::MAX);
    let budget = max_lines.min(lines_fit_in_height).max(1);

    // Distribute the budget across paragraphs in order.
    let mut remaining = budget;
    let mut kept: Vec<LaidParagraph> = Vec::with_capacity(laid.len());
    for lp in laid.drain(..) {
        if remaining == 0 {
            // Budget exhausted — this and every later paragraph is dropped.
            break;
        }
        let line_count = lp.paragraph.get_line_metrics().len();
        if line_count <= remaining {
            // Fits whole — keep it and consume its lines.
            remaining -= line_count;
            kept.push(lp);
        } else {
            // The budget runs out inside this paragraph: re-fit it capped at the
            // remaining budget with an ellipsis on the last visible line, then
            // stop (every later paragraph is beyond the budget).
            let para = &text.paragraphs[lp.source_index];
            let mut refit = lay_out_paragraph(
                fonts,
                para,
                lp.source_index,
                box_w,
                Some(remaining),
                item_indices[lp.source_index],
            );
            // 9b.8 truncated-tail clamp: the re-fit paragraph's PAINTED text ends
            // at the last visible line; record that painted end so caret /
            // selection queries for a PM pos in the hidden tail clamp to the
            // visible trailing edge instead of indexing past the painted glyphs.
            refit.pm_range.painted_code_unit_len = painted_last_visible_end(&refit.paragraph);
            kept.push(refit);
            break;
        }
    }
    *laid = kept;
}

/// Stack the laid-out paragraphs into the public `CachedText` — compute block
/// offsets (gap-above + measured height), the widest content, and gather the
/// per-paragraph fields. The same for the truncated and non-truncated paths.
fn assemble(version: u64, box_w: f32, box_h: f32, laid: Vec<LaidParagraph>) -> CachedText {
    let mut paragraphs = Vec::with_capacity(laid.len());
    let mut fractional_paragraphs = Vec::with_capacity(laid.len());
    let mut block_offsets = Vec::with_capacity(laid.len());
    let mut x_origins = Vec::with_capacity(laid.len());
    let mut prefixes = Vec::with_capacity(laid.len());
    let mut pm_ranges = Vec::with_capacity(laid.len());
    let mut decoration_overlays = Vec::new();
    let mut paint_ink: Option<InkBounds> = None;
    // Widest canonical inline extent across paragraphs. For unwrapped auto
    // modes this excludes Skia's leading/trailing outer half-gaps; wrapped
    // modes retain their paragraph-wide intrinsic extent.
    let mut content_width = 0.0_f32;
    let mut block_y = 0.0_f32;
    // Overlays carry the SOURCE paragraph index; after dropping/reordering on
    // truncation they must point at the cache slot, so remap source → slot.
    for (slot, mut lp) in laid.into_iter().enumerate() {
        block_y += lp.gap_above;
        for ov in lp.overlays.iter_mut() {
            ov.paragraph = slot;
        }
        decoration_overlays.append(&mut lp.overlays);
        x_origins.push(lp.x_origin);
        prefixes.push(lp.prefix);
        pm_ranges.push(lp.pm_range);
        block_offsets.push(block_y);
        // The node-local ink of this paragraph: glyphs and authored decoration
        // bands, carried from paragraph space into node space by the same
        // `(x_origin, block_offset)` pair `paint_text` places the paragraph at.
        let placed = union_ink(
            paragraph_ink(&mut lp.paragraph, lp.fractional.as_ref()),
            lp.decoration_ink,
        )
        .map(|ink| ink.translate(lp.x_origin, block_y));
        paint_ink = union_ink(paint_ink, placed);
        content_width = content_width.max(
            (lp.paragraph.max_intrinsic_width() + lp.x_origin
                - lp.alignment_correction
                - lp.inline_spacing_edges.trailing)
                .max(0.0),
        );
        block_y += lp
            .fractional
            .as_ref()
            .map_or_else(|| lp.paragraph.height(), |p| p.height);
        fractional_paragraphs.push(lp.fractional);
        paragraphs.push(lp.paragraph);
    }
    CachedText {
        version,
        box_w,
        box_h,
        paragraphs,
        fractional_paragraphs,
        fractional_stroke_paragraphs: Vec::new(),
        // Filled by `layout_text` after assembly when the node carries a stroke.
        stroke_paragraphs: None,
        stroke_position: StrokePosition::Center,
        block_offsets,
        x_origins,
        prefixes,
        total_height: block_y,
        content_width,
        decoration_overlays,
        paint_ink,
        pm_ranges,
        fill_layers: Vec::new(),
        fill_paint_key: None,
        fill_paint_simple: false,
        fill_decorations: Vec::new(),
        fill_prefixes: Vec::new(),
    }
}

#[cfg(test)]
mod memory_tests {
    use super::*;
    use crate::scene::paint_data::{ListStyle, TextAlign};

    fn empty_paragraph() -> TextParagraph {
        TextParagraph {
            align: TextAlign::default(),
            list_style: ListStyle::default(),
            paragraph_spacing: 0.0,
            paragraph_indent: 0.0,
            list_level: 0,
            wrap_strategy: Default::default(),
            spans: Vec::new(),
        }
    }

    #[test]
    fn prelayout_admission_charges_empty_paragraphs_and_the_stroke_pass() {
        let text = TextData {
            paragraphs: (0..100).map(|_| empty_paragraph()).collect(),
            ..TextData::default()
        };
        let fill = text_layout_working_bytes(&text, false).expect("bounded text");
        let stroked = text_layout_working_bytes(&text, true).expect("bounded text");

        assert!(
            fill > 1024 * 1024,
            "opaque empty paragraphs must not be free"
        );
        assert!(stroked > fill, "stroke builds a second paragraph set");
    }
}
