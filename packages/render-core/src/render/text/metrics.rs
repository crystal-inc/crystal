//! Canonical text-layout metrics produced by the same SkParagraph
//! implementation used for painting.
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
//!   * **ink bounds** — where the node's marks actually LAND, node-local. Legal
//!     overhang (a swash, an accent at a small line height, a synthesized
//!     oblique, an authored underline offset) sits OUTSIDE the logical box:
//!     `x`/`y` may be negative and the extent may exceed the logical size. That
//!     is not a bug to clamp — it is what paint invalidation, culling, and
//!     export attribution need in order to not clip a mark the node
//!     legitimately draws outside itself.
//!
//! ## Ink is measured ONCE, at layout time, in `ink.rs`
//!
//! This module does not compute ink; it reports `CachedText::paint_ink`. The
//! measurement lives with the layout because its primitives
//! (`Paragraph::extended_visit` for glyphs, `get_rects_for_range` for the
//! decoration bands) are pre-pass primitives, and because the tile index, the
//! per-tile cull and the export framing need the same number without being able
//! to lay anything out. One measurement, four consumers — see `ink.rs` for what
//! it covers (glyphs plus authored decorations) and what it deliberately leaves
//! to the caller (the text stroke, which is already a painted outset).
//!
//! ## Letter-spacing edges (spec invariant 6)
//!
//! SkParagraph distributes letter spacing as a half-gap on EACH side of every
//! glyph cluster, so an N-cluster line is widened by N full spacings and its
//! first glyph is pushed right by half a spacing. The product contract — and
//! the reference tool — puts spacing only at the N−1 INTERNAL boundaries, with
//! no leading and no trailing gap.
//!
//! Reference measurements at 100 px Inter:
//!
//! | payload | Skia delta | reference delta |
//! | --- | ---: | ---: |
//! | 13-cluster string at +20 % | +260 (13 gaps) | +240 (12 gaps) |
//! | 13-cluster string at −10 % | −130 (13 gaps) | −120 (12 gaps) |
//! | single cluster `é` at +20 % | +20.00 | 0.00 |
//!
//! Canonical layout removes the leading and trailing half-gaps once when it
//! builds `CachedText`. Metrics, paint, ink, caret/selection readback and exports
//! therefore consume the same corrected origin and width.
//!
//! The correction does not touch heights. Auto line height for the bundled
//! Inter at 100 px measures exactly the reference tool's 121 px, and an explicit
//! 150 px line height measures exactly 150 — those are already right and must
//! stay bit-for-bit unchanged.

use crate::text::doc::{TextData, TextParagraph};
use crate::text::fonts::FontStore;

use super::ink::{text_vertical_offset, InkBounds};
use super::layout::{layout_paragraphs, layout_text, layout_width};
use super::outlines::{encode_text_outlines, text_outlines};
use super::snapshot::serialize_layout_snapshot;
use super::style::build_paragraph;
use super::CachedText;

/// Wire version of the encoded metrics record. A decoder that does not know
/// this version MUST reject the buffer rather than guess at its fields.
pub const TEXT_LAYOUT_METRICS_VERSION: u32 = 1;

/// Encoded size of one metrics record: seven little-endian 4-byte fields.
pub const TEXT_LAYOUT_METRICS_BYTES: usize = 28;

/// Largest TEXT section allowed through the same-frame synchronous measurement
/// path. The wire itself accounts for every expensive shape: 16 bytes per
/// paragraph, 52 bytes per span, and every UTF-8 byte. A single byte ceiling
/// therefore bounds text, spans and paragraphs without three drifting limits.
///
/// Why 4 KiB: the checked-in 20-case layout corpus tops out at 316 encoded
/// bytes. On the reference Apple-Silicon release build a worst-case 4,095-byte
/// single span wrapped at 600 px measured in 6.5 ms; 2,125 bytes took 1.7 ms,
/// while 16,460 bytes took 125 ms. The 4 KiB boundary leaves headroom inside a
/// 16 ms frame and is still about 13x the largest reference-corpus payload.
pub const MAX_SYNC_TEXT_MEASUREMENT_BYTES: usize = 4 * 1024;

/// Largest TEXT section an export outlines. An export lays out each text node
/// once, off the frame loop, so its bound is memory rather than a frame: 256 KiB
/// of payload is roughly 250 pages of plain prose.
pub const MAX_EXPORT_TEXT_OUTLINE_BYTES: usize = 256 * 1024;

/// A synchronous measurement failure, kept typed at the canonical Rust seam so
/// an admission rejection can never be mistaken for a zero-sized measurement.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum TextLayoutMeasurementError {
    InvalidInput,
    LimitExceeded {
        actual_bytes: usize,
        max_bytes: usize,
    },
}

/// First-line metrics, node-local. `baseline_from_top` is measured from the top
/// of the first line box, so a caller aligning to the baseline never has to
/// re-derive ascent/descent from the font.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct FirstLineMetrics {
    pub block_size: f32,
    pub baseline_from_top: f32,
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
fn empty_paragraph_first_line(fonts: &FontStore, para: &TextParagraph) -> Option<FirstLineMetrics> {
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

/// Extract the canonical metrics from an ALREADY laid-out `CachedText`.
///
/// `text` supplies the style an empty paragraph's line box is measured in.
fn metrics_from_cached(
    fonts: &FontStore,
    cached: &CachedText,
    text: &TextData,
    revision: u32,
) -> TextLayoutMetrics {
    let first_line = first_line_metrics(
        fonts,
        text,
        cached.paragraphs.first(),
        cached
            .fractional_paragraphs
            .first()
            .and_then(Option::as_ref)
            .map(|p| p.lines[0].height),
    );
    TextLayoutMetrics {
        revision,
        logical_width: cached.content_width,
        logical_height: cached.total_height,
        first_line,
        // Measured once, at layout time, and read here — the SAME number the
        // tile index, the tile cull and the export framing cover.
        ink_bounds: cached.paint_ink,
    }
}

/// A blank first paragraph measures its typed line in the same style as paint.
fn first_line_metrics(
    fonts: &FontStore,
    text: &TextData,
    paragraph: Option<&skia_safe::textlayout::Paragraph>,
    fractional_height: Option<f32>,
) -> Option<FirstLineMetrics> {
    let mut first = paragraph
        .and_then(|p| p.get_line_metrics_at(0))
        .map(|line| FirstLineMetrics {
            block_size: line.height as f32,
            baseline_from_top: line.baseline as f32,
        })
        .or_else(|| empty_paragraph_first_line(fonts, text.paragraphs.first()?))?;
    if let Some(height) = fractional_height {
        first.block_size = height;
    }
    Some(first)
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
    let cached = layout_text(fonts, text, constraint, box_h, revision as u64, None);
    metrics_from_cached(fonts, &cached, text, revision)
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
/// ```
///
/// The absent-value slots are written as zero rather than left undefined, so a
/// decoder that ignores the `has_*` flag still reads a determinate number
/// instead of stale bytes from a previous call.
pub fn encode_text_layout_metrics(metrics: &TextLayoutMetrics) -> [u8; TEXT_LAYOUT_METRICS_BYTES] {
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

    out
}

/// This record carries logical extents and a baseline. Paint ink, decoration
/// overlays, list marker glyphs and ProseMirror ranges belong to a painted or
/// read-back paragraph and do not affect any of the seven wire fields.
pub(super) fn logical_metrics(
    fonts: &FontStore,
    text: &TextData,
    box_w: f32,
    box_h: f32,
    revision: u32,
) -> TextLayoutMetrics {
    let laid = layout_paragraphs(fonts, text, layout_width(text.auto_resize, box_w), box_h);
    let mut width = 0.0_f32;
    let mut height = 0.0_f32;
    for paragraph in &laid {
        width = width.max(paragraph.logical_width());
        height += paragraph.gap_above;
        height += paragraph.logical_height();
    }
    let first = laid.first();
    TextLayoutMetrics {
        revision,
        logical_width: width,
        logical_height: height,
        first_line: first_line_metrics(
            fonts,
            text,
            first.map(|p| &p.paragraph),
            first
                .and_then(|p| p.fractional.as_ref())
                .map(|p| p.lines[0].height),
        ),
        ink_bounds: None,
    }
}

/// Decode one TEXT delta section, measure it, and encode the result — the whole
/// job of both the painting and measurement-only WASM exports, in one place so
/// the two instances cannot drift.
///
/// `document` is the TEXT section bytes the existing delta encoder produces
/// (`encodeText` on the TypeScript side); it is parsed by the SAME decoder the
/// scene mirror uses, so there is no second text schema. A malformed payload or
/// one beyond synchronous admission returns a typed failure — the caller
/// reports "no measurement", and never a guess.
pub fn measure_text_layout_payload(
    fonts: &FontStore,
    document: &[u8],
    box_w: f32,
    box_h: f32,
    revision: u32,
) -> Result<[u8; TEXT_LAYOUT_METRICS_BYTES], TextLayoutMeasurementError> {
    let text = parse_text_layout_payload(document, box_w, box_h, MAX_SYNC_TEXT_MEASUREMENT_BYTES)?;
    let metrics = logical_metrics(fonts, &text, box_w, box_h, revision);
    if !metrics.logical_width.is_finite() || !metrics.logical_height.is_finite() {
        return Err(TextLayoutMeasurementError::InvalidInput);
    }
    Ok(encode_text_layout_metrics(&metrics))
}

/// Decode one current TEXT payload and return the glyph-complete positions
/// snapshot produced by the same SkParagraph layout used by measurement and
/// paint. This is the occurrence path: the effective node payload travels in,
/// so no retained source-node cache can be borrowed accidentally.
pub fn snapshot_text_layout_payload(
    fonts: &FontStore,
    document: &[u8],
    box_w: f32,
    box_h: f32,
    revision: u32,
) -> Result<Vec<u8>, TextLayoutMeasurementError> {
    let text = parse_text_layout_payload(document, box_w, box_h, MAX_SYNC_TEXT_MEASUREMENT_BYTES)?;
    let (cached, v_offset) = lay_out_payload(fonts, &text, box_w, box_h, revision);
    Ok(serialize_layout_snapshot(
        &cached,
        &text,
        v_offset,
        revision as u64,
    ))
}

/// Decode one current TEXT payload and return every mark paint would draw for
/// it as outlines (`encode_text_outlines`), laid out by the same SkParagraph
/// path as the snapshot above. Admits payloads up to the export bound.
pub fn outline_text_layout_payload(
    fonts: &FontStore,
    document: &[u8],
    box_w: f32,
    box_h: f32,
    revision: u32,
) -> Result<Vec<u8>, TextLayoutMeasurementError> {
    let text = parse_text_layout_payload(document, box_w, box_h, MAX_EXPORT_TEXT_OUTLINE_BYTES)?;
    let (mut cached, v_offset) = lay_out_payload(fonts, &text, box_w, box_h, revision);
    Ok(encode_text_outlines(
        &text_outlines(&mut cached, &text, v_offset),
        revision,
    ))
}

/// Lay a decoded payload out as paint would, with its vertical-align shift.
fn lay_out_payload(
    fonts: &FontStore,
    text: &TextData,
    box_w: f32,
    box_h: f32,
    revision: u32,
) -> (CachedText, f32) {
    let constraint = layout_width(text.auto_resize, box_w);
    let cached = layout_text(fonts, text, constraint, box_h, revision as u64, None);
    let v_offset = text_vertical_offset(Some(text), box_h, cached.total_height);
    (cached, v_offset)
}

fn parse_text_layout_payload(
    document: &[u8],
    box_w: f32,
    box_h: f32,
    max_bytes: usize,
) -> Result<TextData, TextLayoutMeasurementError> {
    if document.len() > max_bytes {
        return Err(TextLayoutMeasurementError::LimitExceeded {
            actual_bytes: document.len(),
            max_bytes,
        });
    }
    if !box_w.is_finite() || !box_h.is_finite() {
        return Err(TextLayoutMeasurementError::InvalidInput);
    }
    let text = crate::scene::apply_delta_v2::parse_text_section(document)
        .map_err(|_| TextLayoutMeasurementError::InvalidInput)?;
    Ok(text)
}
