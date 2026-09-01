//! CRY-165 — the CANONICAL text-layout metrics: the one answer to "how big is
//! this text", taken from the SAME `SkParagraph` layout that paints the glyphs.
//!
//! This module is the render-core half of the `TextLayoutMetricsProvider` seam.
//! It is a PURE function of a text payload plus a font store: no `RenderState`,
//! no scene, no node id, and nothing that was ever painted. That is what lets
//! Scene Geometry size a text node in the SAME frame the payload arrives,
//! instead of reading back a cached layout one frame late.
//!
//! Three things it returns, and why each is a separate field:
//!
//!   * **logical size** — the node's box. Derived from shaped advances
//!     (`max_intrinsic_width`) and the stacked line-box heights, never from
//!     raster ink and never from separately measured characters.
//!   * **first line** — block size + baseline, so a caller can align the first
//!     line without re-deriving font metrics.
//!   * **ink bounds** — where the glyphs actually LAND, node-local. Legal
//!     overhang (a swash, an accent at a small line height, a synthesized
//!     oblique) sits OUTSIDE the logical box: `x`/`y` may be negative and the
//!     extent may exceed the logical size. That is not a bug to clamp — it is
//!     what paint invalidation and export attribution need in order to not clip
//!     a glyph the node legitimately draws outside itself.
//!
//! ## Ink bounds are RASTER-FREE
//!
//! The Task-1 spike derived ink by rasterising the payload and scanning for
//! dark pixels. That mirrored how the Figma reference corpus was measured, and
//! it was the right instrument for a spike — but allocating a surface and
//! reading pixels per text node per frame would be catastrophic on the geometry
//! path, and it makes the answer resolution-dependent. Here the bounds are
//! unioned from POSITIONED GLYPH BOUNDS off the already-laid-out paragraph
//! (`Paragraph::extended_visit` → per-run `origin` + per-glyph `positions` and
//! tight `bounds`), which is exact, cheap and independent of any surface.
//!
//! `readback.rs`'s `get_rects_for_range(.., RectHeightStyle::Max, ..)` is NOT
//! the primitive wanted here: it yields LINE boxes, not ink.
//!
//! The raster-free result is a slight SUPERSET of the dark-pixel scan — Skia's
//! glyph bounds are integral and include the anti-aliased fringe the scan's
//! threshold drops — by about one pixel per side, which is the tolerance the
//! reference corpus itself declares. Conservative is the correct direction for
//! an invalidation input.
//!
//! Two things the ink bounds deliberately do NOT cover, because neither is a
//! glyph: the text STROKE (metrics lay out with `stroke: None`; stroke reach is
//! a separate, uniform outset the caller already owns) and DECORATIONS
//! (underline / strike / the D5 self-painted offset segments).
//!
//! ## The trailing-letter-spacing correction (spec invariant 6)
//!
//! SkParagraph distributes letter spacing as a half-gap on EACH side of every
//! glyph cluster, so an N-cluster line is widened by N full spacings and its
//! first glyph is pushed right by half a spacing. The product contract — and
//! the reference tool — puts spacing only at the N−1 INTERNAL boundaries, with
//! no leading and no trailing gap.
//!
//! Measured three ways by the Task-1 spike, at 100 px Inter:
//!
//! | payload | Skia delta | reference delta |
//! | --- | ---: | ---: |
//! | 13-cluster string at +20 % | +260 (13 gaps) | +240 (12 gaps) |
//! | 13-cluster string at −10 % | −130 (13 gaps) | −120 (12 gaps) |
//! | single cluster `é` at +20 % | +20.00 | 0.00 |
//!
//! So the correction is exactly ONE spacing unit per laid-out line, taken from
//! the run that ends it — which for the single-cluster case removes the entire
//! difference, and for the 13-cluster case turns 13 gaps into 12.
//!
//! It is applied HERE, in the metrics extraction, and not in `layout.rs`: the
//! paint path still draws Skia's own distribution, so a spaced node's ink can
//! sit outside its (correct) logical box. The ink bounds report that honestly
//! rather than being shifted to match a layout nobody painted.
//!
//! The correction does not touch heights. Auto line height for the bundled
//! Inter at 100 px measures exactly the reference tool's 121 px, and an explicit
//! 150 px line height measures exactly 150 — those are already right and must
//! stay bit-for-bit unchanged.

use skia_safe::textlayout::Paragraph;

use crate::scene::paint_data::LetterSpacingUnit;
use crate::text::doc::{TextData, TextParagraph, TextSpan};
use crate::text::fonts::FontStore;

use super::layout::{layout_text, layout_width};
use super::style::build_paragraph;
use super::CachedText;

/// Wire version of the encoded metrics record. A decoder that does not know
/// this version MUST reject the buffer rather than guess at its fields.
pub const TEXT_LAYOUT_METRICS_VERSION: u32 = 1;

/// Encoded size of one metrics record: twelve little-endian 4-byte fields.
pub const TEXT_LAYOUT_METRICS_BYTES: usize = 48;

/// First-line metrics, node-local. `baseline_from_top` is measured from the top
/// of the first line box, so a caller aligning to the baseline never has to
/// re-derive ascent/descent from the font.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct FirstLineMetrics {
    pub block_size: f32,
    pub baseline_from_top: f32,
}

/// Where the glyphs land, in the node's own space. May be negative and may
/// exceed the logical size — see the module doc.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct InkBounds {
    pub x: f32,
    pub y: f32,
    pub width: f32,
    pub height: f32,
}

/// One coherent measurement of one text payload.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct TextLayoutMetrics {
    /// Echoes the caller's request revision, so a consumer can assert the
    /// metrics it received were measured against the state it asked about.
    pub revision: u32,
    pub logical_width: f32,
    pub logical_height: f32,
    /// `None` when the payload has no line to report.
    pub first_line: Option<FirstLineMetrics>,
    /// `None` when the payload paints no glyph (empty or whitespace-only).
    pub ink_bounds: Option<InkBounds>,
}

/// One run's letter spacing in px. Percent is relative to that run's own font
/// size — the same conversion `span_to_text_style` hands to Skia.
fn span_letter_spacing_px(span: &TextSpan) -> f32 {
    let spacing = match span.letter_spacing_unit {
        LetterSpacingUnit::Percent => span.letter_spacing / 100.0 * span.font_size,
        LetterSpacingUnit::Px => span.letter_spacing,
    };
    if spacing.is_finite() {
        spacing
    } else {
        0.0
    }
}

/// The width Skia spends on the two ENDS of this paragraph's line — the half-gap
/// before its first cluster plus the half-gap after its last. That sum is the
/// whole of what the product contract does not want.
///
/// **The convention, stated because a MIXED-spacing paragraph makes it
/// observable.** Skia places `S/2` on each side of every cluster, where `S` is
/// that cluster's own run's spacing. An internal boundary between clusters from
/// runs A and B therefore receives `(S_A + S_B)/2` — the average of its two
/// sides — while the two ends receive `S_first/2` and `S_last/2`. Removing
/// `(S_first + S_last)/2` leaves exactly the internal boundaries whatever mix of
/// rates the runs carry, and collapses to one full spacing unit in the uniform
/// case every other row here exercises.
///
/// Taking only the LAST run's rate would be exact under a DIFFERENT convention
/// ("the left cluster owns the whole boundary") and wrong by
/// `(S_last − S_first)/2` under this one — 20 px for a run at +40 % followed by
/// a run at 0 %. Skia's own half-gaps are what the product paints, so this is
/// the convention used, and it is not an oversight:
/// `mixed_span_letter_spacing_removes_only_the_two_ends` pins it.
///
/// A paragraph with no glyph-bearing run has no ends to remove.
fn end_letter_spacing(para: &TextParagraph) -> f32 {
    let mut runs = para.spans.iter().filter(|span| !span.text.is_empty());
    let Some(first) = runs.next() else {
        return 0.0;
    };
    let last = runs.next_back().unwrap_or(first);
    (span_letter_spacing_px(first) + span_letter_spacing_px(last)) / 2.0
}

/// The line box an EMPTY paragraph would have if the caret typed one character
/// into it, or `None` when the paragraph declares no style to type in.
///
/// Needed because Skia emits NO `LineMetrics` for a paragraph with no text —
/// `build_paragraph` now seeds the ParagraphStyle default so the paragraph's
/// HEIGHT is right, but `get_line_metrics_at(0)` is still empty, and
/// `alphabetic_baseline()` is not a substitute: for an empty paragraph it
/// distributes an explicit line height PROPORTIONALLY rather than as
/// half-leading, which put the baseline 8.7 px low at 100 px / 150 px line
/// height (120.09 against the 111.38 a real line reports).
///
/// So the line is measured rather than derived: the same paragraph, through the
/// same `build_paragraph`, carrying one space. That is exact by construction —
/// it IS the line this style produces — and it was checked against the
/// text-bearing reference at 100 px Auto, 24 px Auto and 100 px / 150 px, where
/// it reproduces `(block_size, baseline)` bit for bit.
///
/// The probe costs one layout of a single space, and only for a paragraph that
/// has no line of its own.
fn empty_paragraph_first_line(
    fonts: &FontStore,
    para: &TextParagraph,
) -> Option<FirstLineMetrics> {
    let mut probe_span = para.spans.first()?.clone();
    probe_span.text = " ".to_string();
    let probe = TextParagraph {
        spans: vec![probe_span],
        ..para.clone()
    };
    let mut paragraph = build_paragraph(fonts, &probe, f32::MAX, None, None);
    paragraph.layout(f32::MAX);
    paragraph
        .get_line_metrics_at(0)
        .map(|line| FirstLineMetrics {
            block_size: line.height as f32,
            baseline_from_top: line.baseline as f32,
        })
}

/// The logical width of one laid-out paragraph, node-local and corrected.
///
/// `max_intrinsic_width` is the shaped advance of the paragraph laid out on one
/// line — the same quantity `CachedText::content_width` is built from, and the
/// quantity that keeps leading/trailing spaces significant. `LineMetrics::width`
/// is deliberately NOT used: it EXCLUDES trailing whitespace (`"A "` measures
/// 68.99 there against 97.12 intrinsic), which would silently break the
/// whitespace invariant.
///
/// The paragraph's own `x_origin` (first-line indent + list gutter) shifts the
/// content right, so it is part of the occupied width.
fn paragraph_logical_width(paragraph: &Paragraph, x_origin: f32, source: &TextParagraph) -> f32 {
    let raw = paragraph.max_intrinsic_width() + x_origin;
    let corrected = raw - end_letter_spacing(source);
    corrected.max(0.0)
}

/// Union the positioned glyph bounds of ONE laid-out paragraph, in that
/// paragraph's own space. `None` when the paragraph draws no glyph with area.
fn paragraph_ink(paragraph: &mut Paragraph) -> Option<InkBounds> {
    let mut min_x = f32::INFINITY;
    let mut min_y = f32::INFINITY;
    let mut max_x = f32::NEG_INFINITY;
    let mut max_y = f32::NEG_INFINITY;

    paragraph.extended_visit(|_line, info| {
        let Some(info) = info else {
            // `None` marks the end of a line; there is no run to measure.
            return;
        };
        let origin = info.origin();
        for (bounds, position) in info.bounds().iter().zip(info.positions().iter()) {
            if bounds.is_empty() {
                // A space (and any zero-area glyph) contributes no ink.
                continue;
            }
            let x = origin.x + position.x;
            let y = origin.y + position.y;
            min_x = min_x.min(x + bounds.left);
            min_y = min_y.min(y + bounds.top);
            max_x = max_x.max(x + bounds.right);
            max_y = max_y.max(y + bounds.bottom);
        }
    });

    if !(min_x.is_finite() && min_y.is_finite() && max_x.is_finite() && max_y.is_finite()) {
        return None;
    }
    Some(InkBounds {
        x: min_x,
        y: min_y,
        width: max_x - min_x,
        height: max_y - min_y,
    })
}

/// Union two ink boxes.
fn union_ink(a: Option<InkBounds>, b: Option<InkBounds>) -> Option<InkBounds> {
    match (a, b) {
        (None, other) | (other, None) => other,
        (Some(a), Some(b)) => {
            let x = a.x.min(b.x);
            let y = a.y.min(b.y);
            let right = (a.x + a.width).max(b.x + b.width);
            let bottom = (a.y + a.height).max(b.y + b.height);
            Some(InkBounds {
                x,
                y,
                width: right - x,
                height: bottom - y,
            })
        }
    }
}

/// Extract the canonical metrics from an ALREADY laid-out `CachedText`.
///
/// `text` is the payload the cache was laid out from; it supplies the per-run
/// letter spacing the end-gap correction needs, and the style an empty
/// paragraph's line box is measured in. Truncation only ever drops TRAILING
/// paragraphs, so cache slot `i` corresponds to `text.paragraphs[i]`.
pub fn metrics_from_cached(
    fonts: &FontStore,
    cached: &mut CachedText,
    text: &TextData,
    revision: u32,
) -> TextLayoutMetrics {
    let mut logical_width = 0.0_f32;
    let mut ink: Option<InkBounds> = None;

    for slot in 0..cached.paragraphs.len() {
        let x_origin = cached.x_origins[slot];
        let block_offset = cached.block_offsets[slot];
        if let Some(source) = text.paragraphs.get(slot) {
            let width = paragraph_logical_width(&cached.paragraphs[slot], x_origin, source);
            logical_width = logical_width.max(width);
        }
        let paragraph_ink = paragraph_ink(&mut cached.paragraphs[slot]).map(|b| InkBounds {
            x: b.x + x_origin,
            y: b.y + block_offset,
            width: b.width,
            height: b.height,
        });
        ink = union_ink(ink, paragraph_ink);
    }

    // The first line, or — for a paragraph Skia emits no line metrics for, which
    // is any paragraph with no text — the line box the caret would type into.
    // A click-created node's FIRST FRAME is exactly that case, so answering it
    // with `None` would leave Scene Geometry nothing to size the new node from.
    let first_line = cached
        .paragraphs
        .first()
        .and_then(|paragraph| paragraph.get_line_metrics_at(0))
        .map(|line| FirstLineMetrics {
            block_size: line.height as f32,
            baseline_from_top: line.baseline as f32,
        })
        .or_else(|| {
            let source = text.paragraphs.first()?;
            empty_paragraph_first_line(fonts, source)
        });

    TextLayoutMetrics {
        revision,
        logical_width,
        logical_height: cached.total_height,
        first_line,
        ink_bounds: ink,
    }
}

/// THE CANONICAL MEASUREMENT. Lay `text` out exactly as paint would — the same
/// `layout_text`, the same font store, the same wrapping constraint derived
/// from the node's auto-resize mode — and read the metrics off that layout.
///
/// `box_w` / `box_h` are the node's transform box. `layout_width` turns the
/// width into the effective wrapping constraint (auto-width modes hug the
/// content at an unbounded width; fixed / auto-height wrap inside the box), so
/// the caller passes the raw box and the mode in the payload decides.
///
/// No stroke is baked: the stroke pass produces a second identical glyph set at
/// a stroked paint, which changes nothing about sizing.
pub fn measure_text_layout(
    fonts: &FontStore,
    text: &TextData,
    box_w: f32,
    box_h: f32,
    revision: u32,
) -> TextLayoutMetrics {
    let constraint = layout_width(text.auto_resize, box_w);
    let mut cached = layout_text(fonts, text, constraint, box_h, revision as u64, None);
    metrics_from_cached(fonts, &mut cached, text, revision)
}

/// Encode one measurement for the cross-host wire. All fields little-endian, in
/// the order both decoders read them:
///
/// ```text
/// u32 version (= TEXT_LAYOUT_METRICS_VERSION)
/// u32 revision
/// f32 logical_width
/// f32 logical_height
/// u32 has_first_line
/// f32 first_line_block_size
/// f32 first_line_baseline_from_top
/// u32 has_ink_bounds
/// f32 ink_x
/// f32 ink_y
/// f32 ink_width
/// f32 ink_height
/// ```
///
/// The absent-value slots are written as zero rather than left undefined, so a
/// decoder that ignores the `has_*` flag still reads a determinate number
/// instead of stale bytes from a previous call.
pub fn encode_text_layout_metrics(
    metrics: &TextLayoutMetrics,
) -> [u8; TEXT_LAYOUT_METRICS_BYTES] {
    let mut out = [0u8; TEXT_LAYOUT_METRICS_BYTES];
    out[0..4].copy_from_slice(&TEXT_LAYOUT_METRICS_VERSION.to_le_bytes());
    out[4..8].copy_from_slice(&metrics.revision.to_le_bytes());
    out[8..12].copy_from_slice(&metrics.logical_width.to_le_bytes());
    out[12..16].copy_from_slice(&metrics.logical_height.to_le_bytes());

    let first = metrics.first_line.unwrap_or(FirstLineMetrics {
        block_size: 0.0,
        baseline_from_top: 0.0,
    });
    out[16..20].copy_from_slice(&u32::from(metrics.first_line.is_some()).to_le_bytes());
    out[20..24].copy_from_slice(&first.block_size.to_le_bytes());
    out[24..28].copy_from_slice(&first.baseline_from_top.to_le_bytes());

    let ink = metrics.ink_bounds.unwrap_or(InkBounds {
        x: 0.0,
        y: 0.0,
        width: 0.0,
        height: 0.0,
    });
    out[28..32].copy_from_slice(&u32::from(metrics.ink_bounds.is_some()).to_le_bytes());
    out[32..36].copy_from_slice(&ink.x.to_le_bytes());
    out[36..40].copy_from_slice(&ink.y.to_le_bytes());
    out[40..44].copy_from_slice(&ink.width.to_le_bytes());
    out[44..48].copy_from_slice(&ink.height.to_le_bytes());
    out
}

/// Decode one TEXT delta section, measure it, and encode the result — the whole
/// job of the WASM export and the native `Msg::TextLayoutMetrics` handler, in
/// ONE place so the two hosts cannot drift.
///
/// `document` is the TEXT section bytes the existing delta encoder produces
/// (`encodeText` on the TypeScript side); it is parsed by the SAME decoder the
/// scene mirror uses, so there is no second text schema. A malformed payload
/// returns `None` — the caller reports "no measurement", and never a guess.
pub fn measure_text_layout_payload(
    fonts: &FontStore,
    document: &[u8],
    box_w: f32,
    box_h: f32,
    revision: u32,
) -> Option<[u8; TEXT_LAYOUT_METRICS_BYTES]> {
    if !box_w.is_finite() || !box_h.is_finite() {
        return None;
    }
    let text = crate::scene::apply_delta_v2::parse_text_section(document).ok()?;
    let metrics = measure_text_layout(fonts, &text, box_w, box_h, revision);
    if !metrics.logical_width.is_finite() || !metrics.logical_height.is_finite() {
        return None;
    }
    Some(encode_text_layout_metrics(&metrics))
}
