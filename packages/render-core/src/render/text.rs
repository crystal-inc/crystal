//! Production text painting (phase 5, B.1) — the SPEED MECHANISM.
//!
//! The hard invariant of this module is the LAYOUT-vs-PAINT split:
//!
//!   * `layout_text(...)` is EXPENSIVE — it builds + lays out one `SkParagraph`
//!     per logical paragraph (HarfBuzz shaping + ICU line breaking). It runs in
//!     the `render()` PRE-PASS, ONCE per node, only when that node's cache is
//!     missing or stale (its content version or its layout box width changed).
//!     The result is a `CachedText` keyed by node id in the render-side cache.
//!
//!   * `paint_text(...)` is CHEAP and runs PER DIRTY TILE — it ONLY calls
//!     `paragraph.paint()` on the already-laid-out paragraphs (reusing cached
//!     glyph blobs). It NEVER lays out. The tile clip discards off-tile parts.
//!
//! This is how Figma/Penpot stay fast: shaping is paid once, painting is paid
//! per tile but is just a blob blit. Getting this split right is foundational —
//! every later Part-B task builds on it.
//!
//! TWIN INVARIANT: the cached `Paragraph` is a Skia handle, so `CachedText`
//! lives in the render-side cache (`wasm_api.rs` `RenderState.text_layout`),
//! NEVER in `scene/` (the scene mirror stays Skia-free).

use crate::scene::paint_data::{
    AutoResize, LetterSpacingUnit, LineHeightUnit, ListStyle, TextAlign, TextCase,
    TextDecoration as Deco, TextTruncation,
};
use crate::text::doc::{TextData, TextParagraph, TextSpan};
use crate::text::fonts::{font_style, FontStore};
use skia_safe::{
    canvas::SaveLayerRec,
    font_arguments::{variation_position::Coordinate, VariationPosition},
    image_filters,
    textlayout::{
        Paragraph, ParagraphBuilder, ParagraphStyle, RectHeightStyle, RectWidthStyle,
        TextDecoration as SkDeco, TextDecorationStyle, TextStyle,
    },
    Canvas, Color, FontArguments, FourByteTag, Paint, Rect,
};

/// The single v1 text stroke (decision D15) baked into the layout cache. The
/// pre-pass extracts the FIRST visible stroke's width + color from the node's
/// `Shape.strokes` and passes it to `layout_text`; `None` when the node has no
/// visible stroke. `color` is the wire's straight-alpha `0xRRGGBBAA`. Position
/// does NOT apply — the foreground-paint mechanism is center-only (documented
/// on `stroke_paragraphs`); multiple strokes are backlog.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct TextStroke {
    /// World-unit stroke width (the wire `Stroke.width`).
    pub width: f32,
    /// Straight-alpha `0xRRGGBBAA` stroke color.
    pub color: u32,
}

/// A list marker (bullet / number) prefix for a paragraph. B.6 fills this in;
/// B.1 always leaves it `None` (no list rendering yet). The marker is laid out +
/// painted as its own tiny throwaway paragraph in `paint_text` (1–3 glyphs, only
/// for list paragraphs — the BODY text is still blitted from the cache). All
/// geometry is PARAGRAPH-LOCAL: `x` is the marker's inline origin inside the
/// indent gutter (left of the body text), `baseline_y` the body's first-line
/// baseline so the marker sits on the same baseline as the text it precedes.
pub struct ListPrefix {
    pub glyph: String,
    /// Inline (x) origin of the marker, paragraph-local (sits in the gutter).
    pub x: f32,
    /// First-line baseline of the body paragraph (paragraph-local y) — the
    /// marker is painted to land on the same baseline as the body's first line.
    pub baseline_y: f32,
    pub font_size: f32,
    /// Marker color (the paragraph's first-span color), captured at layout time
    /// so `paint_text` never reaches back into the scene `TextData`.
    pub color: u32,
}

/// One self-painted underline segment for decision D5 — a run that carries an
/// explicit `decoration_offset`. SkParagraph has no underline-offset control, so
/// for these runs we SUPPRESS Skia's underline and draw it ourselves at the
/// requested offset. The geometry is computed ONCE in `layout_text` (from the
/// run's painted rects) and only blitted as a thin rect in `paint_text` — the
/// layout-vs-paint split holds (no `get_rects_for_range` in the paint path).
/// Coordinates are PARAGRAPH-LOCAL: x0/x1 along the inline axis, `baseline_y`
/// the run's baseline within the paragraph; `paint_text` adds the node origin +
/// the paragraph's block offset. Common case (no offset) leaves the vec empty.
pub struct DecorationOverlay {
    /// Index of the owning paragraph in `CachedText.paragraphs`.
    pub paragraph: usize,
    pub x0: f32,
    pub x1: f32,
    /// Run baseline (paragraph-local y); the line sits at `baseline_y + offset`.
    pub baseline_y: f32,
    pub offset: f32,
    pub thickness: f32,
    /// Premultiplied-source ARGB color for the line.
    pub color: Color,
}

/// A text node's laid-out paragraphs + derived metrics. Built ONCE per
/// content/size change by `layout_text` (the pre-pass); `paint_text` reads it.
/// Holds Skia `Paragraph` handles → lives render-side (the scene mirror stays
/// Skia-free, per the twin invariant).
pub struct CachedText {
    /// Matches the node's text-upsert version (`ShapesPool::version_of`). The
    /// pre-pass re-lays out when the live version diverges from this.
    pub version: u64,
    /// The constraint width the paragraphs were laid out at. A change to the
    /// node's box width forces a re-layout (wrapping depends on it).
    pub box_w: f32,
    /// The box HEIGHT the paragraphs were laid out at (B.8). Only consulted for
    /// `Ending` truncation (the height-fit line budget depends on it), but stored
    /// unconditionally so the pre-pass can key staleness on it — a box-height
    /// change re-lays-out a truncated node. `f32::MAX` for non-truncated nodes.
    pub box_h: f32,
    /// One laid-out paragraph per logical paragraph, in document order.
    pub paragraphs: Vec<Paragraph>,
    /// STROKE paragraphs (B.9, decision D15 — the single v1 stroke). When the
    /// node carries a visible stroke, this is a SECOND laid-out set identical to
    /// `paragraphs` except each run's `TextStyle` foreground is a stroked
    /// `SkPaint` (Penpot's technique). Laid out at the SAME box width so glyph
    /// positions match `paragraphs` exactly; `paint_text` paints these FIRST so
    /// the stroke peeks out around the fill glyphs. `None` when no visible stroke.
    pub stroke_paragraphs: Option<Vec<Paragraph>>,
    /// Cumulative block-axis (y) offset of each paragraph's top. B.6 adds
    /// paragraph spacing; B.1 stacks paragraphs by their measured heights.
    pub block_offsets: Vec<f32>,
    /// Per-paragraph x origin. B.6 fills indent / list-marker offsets; 0.0 here.
    pub x_origins: Vec<f32>,
    /// List markers per paragraph. B.6 fills these; `None` everywhere in B.1.
    pub prefixes: Vec<Option<ListPrefix>>,
    /// Total block height of all paragraphs stacked. B.7 (vertical-align) and
    /// the textExtents read-back consume this.
    pub total_height: f32,
    /// Max intrinsic (unwrapped) content width across all paragraphs — the width
    /// the laid-out content actually occupies. Drives auto-width box sizing and
    /// the C.2 textExtents read-back.
    pub content_width: f32,
    /// Self-painted underline segments for D5 offset runs (empty in the common
    /// no-offset case — those runs use Skia's native decoration instead).
    pub decoration_overlays: Vec<DecorationOverlay>,
}

/// Read-only access to the laid-out text of a node, handed to the paint walk
/// for one frame (mirrors `ImageProvider` / `InstanceProvider`). The pre-pass in
/// `wasm_api` owns the `CachedText` map (`RenderState.text_layout`) + the layout
/// pre-pass and passes a read-only provider in; a miss (node not yet laid out /
/// greeked) paints nothing. Keeps `paint.rs` free of the wasm_api cache type.
pub trait TextLayoutProvider {
    fn layout(&self, node_id: u32) -> Option<&CachedText>;
}

/// A `TextLayoutProvider` that always misses — for tests / snapshots that don't
/// drive a layout cache (text in an instance snapshot is deferred).
pub struct EmptyTextLayoutProvider;

impl TextLayoutProvider for EmptyTextLayoutProvider {
    fn layout(&self, _node_id: u32) -> Option<&CachedText> {
        None
    }
}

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
pub fn layout_text(
    fonts: &FontStore,
    text: &TextData,
    box_w: f32,
    box_h: f32,
    version: u64,
    stroke: Option<TextStroke>,
) -> CachedText {
    // PASS 1 — lay out every paragraph at its full (unbudgeted) line count.
    let mut laid = Vec::with_capacity(text.paragraphs.len());
    for (pi, para) in text.paragraphs.iter().enumerate() {
        laid.push(lay_out_paragraph(fonts, para, pi, box_w, None, None));
    }

    // Compute the node-level line budget for Ending truncation, then re-fit any
    // paragraph that straddles / overruns the budget. `None` (no truncation) skips
    // the whole pass — the laid paragraphs from pass 1 are final.
    if matches!(text.truncation, TextTruncation::Ending) {
        apply_truncation(fonts, text, box_w, box_h, &mut laid);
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
            cached.stroke_paragraphs = Some(build_stroke_paragraphs(fonts, text, box_w, &cached, stroke));
        }
    }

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
    box_w: f32,
    cached: &CachedText,
    stroke: TextStroke,
) -> Vec<Paragraph> {
    let transform = move |base: &TextStyle| stroke_text_style(base, stroke.color, stroke.width);
    let mut out = Vec::with_capacity(cached.paragraphs.len());
    for (slot, fill_para) in cached.paragraphs.iter().enumerate() {
        let Some(src) = text.paragraphs.get(slot) else {
            break; // fill cache never has more slots than source paragraphs
        };
        // Match the fill paragraph's (possibly truncated) line count.
        let max_lines = match cached.box_h {
            _ if matches!(text.truncation, TextTruncation::Ending) => {
                Some(fill_para.get_line_metrics().len().max(1))
            }
            _ => None,
        };
        let laid = lay_out_paragraph(fonts, src, slot, box_w, max_lines, Some(&transform));
        out.push(laid.paragraph);
    }
    out
}

/// Build a stroked-foreground `TextStyle` from a fill run's `base` style: clone
/// it (so font / size / spacing / variation axes are preserved) and replace its
/// foreground paint with a Stroke-style `SkPaint`. The stroke width is doubled
/// so the VISIBLE half ≈ the requested width (the inner half is overpainted by
/// the fill glyphs drawn on top — Penpot's technique). Center-only: stroke
/// position does not apply to this mechanism in v1 (D15).
fn stroke_text_style(base: &TextStyle, stroke_color: u32, width: f32) -> TextStyle {
    let mut s = base.clone();
    let mut p = Paint::default();
    p.set_style(skia_safe::paint::Style::Stroke);
    p.set_stroke_width(width * 2.0);
    let c = stroke_color;
    p.set_color(Color::from_argb(
        (c & 0xff) as u8,
        ((c >> 24) & 0xff) as u8,
        ((c >> 16) & 0xff) as u8,
        ((c >> 8) & 0xff) as u8,
    ));
    p.set_anti_alias(true);
    s.set_foreground_paint(&p);
    s
}

/// One paragraph laid out, plus the geometry `layout_text` derives from it. Kept
/// internal — `layout_text` stacks these into the public `CachedText`.
struct LaidParagraph {
    paragraph: Paragraph,
    /// Index of the source paragraph (used by decoration overlays).
    source_index: usize,
    x_origin: f32,
    prefix: Option<ListPrefix>,
    /// Inter-paragraph gap ABOVE this paragraph (0 for the first).
    gap_above: f32,
    /// Decoration overlays measured against THIS layout (re-measured on re-fit).
    overlays: Vec<DecorationOverlay>,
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
    style_transform: Option<&dyn Fn(&TextStyle) -> TextStyle>,
) -> LaidParagraph {
    let (x_origin, avail) = paragraph_inset(para, box_w);
    let mut paragraph = build_paragraph(fonts, para, avail, max_lines, style_transform);
    paragraph.layout(avail);

    // D5: measure the self-painted offset-underline segments against THIS layout.
    let mut overlays = Vec::new();
    collect_decoration_overlays(&paragraph, para, source_index, &mut overlays);

    // Marker geometry: gutter inline x, body first-line baseline (0.7× size).
    let first_span = para.spans.first();
    let body_font_size = first_span.map(|s| s.font_size).unwrap_or(16.0);
    let body_color = first_span.map(|s| s.color).unwrap_or(0x000000FF);
    let baseline_y = paragraph
        .get_line_metrics_at(0)
        .map(|m| m.baseline as f32)
        .unwrap_or(body_font_size * 0.8);
    let li = list_indent(para);
    let indent = x_origin - li;
    let prefix = list_prefix(para).map(|glyph| ListPrefix {
        glyph,
        x: indent + li / 3.0,
        baseline_y,
        font_size: body_font_size * 0.7,
        color: body_color,
    });

    LaidParagraph {
        paragraph,
        source_index,
        x_origin,
        prefix,
        gap_above: if source_index > 0 {
            para.paragraph_spacing
        } else {
            0.0
        },
        overlays,
    }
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
    laid: &mut Vec<LaidParagraph>,
) {
    // Lines that fit in the fixed box height: walk the stacked paragraphs adding
    // each line's height (+ the gap above each paragraph) until the box is full.
    let mut lines_fit_in_height = 0usize;
    let mut acc_h = 0.0_f32;
    'outer: for lp in laid.iter() {
        acc_h += lp.gap_above;
        for m in lp.paragraph.get_line_metrics() {
            if acc_h + m.height as f32 > box_h {
                break 'outer;
            }
            acc_h += m.height as f32;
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
            let refit = lay_out_paragraph(fonts, para, lp.source_index, box_w, Some(remaining), None);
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
    let mut block_offsets = Vec::with_capacity(laid.len());
    let mut x_origins = Vec::with_capacity(laid.len());
    let mut prefixes = Vec::with_capacity(laid.len());
    let mut decoration_overlays = Vec::new();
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
        block_offsets.push(block_y);
        block_y += lp.paragraph.height();
        paragraphs.push(lp.paragraph);
    }
    // Widest unwrapped content across paragraphs — drives auto-width sizing and
    // the C.2 read-back. The paragraph's own x origin (indent + list gutter)
    // shifts the content right, so include it in the occupied width.
    let content_width = paragraphs
        .iter()
        .zip(x_origins.iter())
        .map(|(p, x)| p.max_intrinsic_width() + *x)
        .fold(0.0_f32, f32::max);
    CachedText {
        version,
        box_w,
        box_h,
        paragraphs,
        // Filled by `layout_text` after assembly when the node carries a stroke.
        stroke_paragraphs: None,
        block_offsets,
        x_origins,
        prefixes,
        total_height: block_y,
        content_width,
        decoration_overlays,
    }
}

/// Indent of a paragraph's body text past the node origin: 0 when it's not a
/// list, else a fixed gutter per nesting level (24px × (level + 1)) so deeper
/// list levels step further right. The marker sits inside this gutter.
fn list_indent(para: &TextParagraph) -> f32 {
    if matches!(para.list_style, ListStyle::None) {
        0.0
    } else {
        24.0 * (para.list_level as f32 + 1.0)
    }
}

/// The marker string for a list paragraph, or `None` when it isn't a list.
/// Ordered lists (decimal / alpha / roman) use `list_level` as the ordinal in
/// v1 — a real per-list sequence counter is a later refinement (FLAGGED): every
/// item at the same nesting level renders the SAME ordinal, so a flat ordered
/// list shows "1." on every row rather than "1." "2." "3.". `+ 1` makes it
/// 1-based for the user-facing numeral.
fn list_prefix(para: &TextParagraph) -> Option<String> {
    use ListStyle::*;
    match para.list_style {
        None => Option::None,
        Dot => Some("\u{2022}".into()),    // •
        Dash => Some("\u{2013}".into()),   // –
        Circle => Some("\u{25CB}".into()), // ○
        Decimal => Some(format!("{}.", para.list_level as u32 + 1)),
        LowerAlpha => Some(format!("{}.", to_alpha(para.list_level as u32, false))),
        UpperAlpha => Some(format!("{}.", to_alpha(para.list_level as u32, true))),
        LowerRoman => Some(format!("{}.", to_roman(para.list_level as u32 + 1, false))),
        UpperRoman => Some(format!("{}.", to_roman(para.list_level as u32 + 1, true))),
    }
}

/// Spreadsheet-style alphabetic ordinal: 0→"a", 25→"z", 26→"aa", 27→"ab", … —
/// bijective base-26 (there is no "leading zero", so 26 rolls to "aa" not "ba").
/// `upper` selects the A–Z alphabet.
fn to_alpha(n: u32, upper: bool) -> String {
    let base = if upper { b'A' } else { b'a' };
    let mut n = n;
    let mut bytes = Vec::new();
    loop {
        bytes.push(base + (n % 26) as u8);
        if n < 26 {
            break;
        }
        n = n / 26 - 1;
    }
    bytes.reverse();
    String::from_utf8(bytes).expect("ascii alphabet")
}

/// Standard Roman numerals for `n >= 1` (subtractive form: 4→iv, 9→ix, 40→xl).
/// `n == 0` returns the empty string (no Roman zero). `upper` selects I/V/X/…
fn to_roman(n: u32, upper: bool) -> String {
    const TABLE: [(u32, &str); 13] = [
        (1000, "m"),
        (900, "cm"),
        (500, "d"),
        (400, "cd"),
        (100, "c"),
        (90, "xc"),
        (50, "l"),
        (40, "xl"),
        (10, "x"),
        (9, "ix"),
        (5, "v"),
        (4, "iv"),
        (1, "i"),
    ];
    let mut n = n;
    let mut out = String::new();
    for &(value, sym) in &TABLE {
        while n >= value {
            out.push_str(sym);
            n -= value;
        }
    }
    if upper {
        out.to_uppercase()
    } else {
        out
    }
}

/// True when this run takes the D5 self-painted-underline path: it has an
/// explicit offset AND carries an underline. (Strike stays Skia's center line.)
fn has_offset_underline(span: &TextSpan) -> bool {
    span.decoration_offset != 0.0
        && matches!(span.decoration, Deco::Underline | Deco::UnderlineStrike)
}

/// Measure each D5 offset-underline run's painted x-extent + baseline against an
/// ALREADY-laid-out paragraph and push a `DecorationOverlay`. The span text is
/// added to the builder in order, so each run owns the UTF-16 code-unit range
/// `[cursor, cursor + span.text.len_utf16())` — we accumulate `cursor` as we go.
/// `get_rects_for_range` is called HERE (in the pre-pass), never in paint.
fn collect_decoration_overlays(
    paragraph: &Paragraph,
    para: &TextParagraph,
    paragraph_index: usize,
    out: &mut Vec<DecorationOverlay>,
) {
    let mut cursor = 0usize; // running UTF-16 code-unit offset within the paragraph
    for span in &para.spans {
        let len16 = span.text.encode_utf16().count();
        if has_offset_underline(span) && len16 > 0 {
            let rects = paragraph.get_rects_for_range(
                cursor..cursor + len16,
                RectHeightStyle::Max,
                RectWidthStyle::Tight,
            );
            if let (Some(first), Some(last)) = (rects.first(), rects.last()) {
                // The run's painted band: left of the first box, right of the
                // last, baseline approximated as the box bottom (Max height
                // style → glyph descent edge, where an underline naturally sits).
                let x0 = first.rect.left;
                let x1 = last.rect.right;
                let baseline_y = first.rect.bottom;
                let thickness = if span.decoration_thickness > 0.0 {
                    span.decoration_thickness
                } else {
                    (span.font_size * 0.075).max(1.0)
                };
                let dc = span.decoration_color;
                let color = if dc != 0 {
                    Color::from_argb(
                        (dc & 0xff) as u8,
                        ((dc >> 24) & 0xff) as u8,
                        ((dc >> 16) & 0xff) as u8,
                        ((dc >> 8) & 0xff) as u8,
                    )
                } else {
                    let c = span.color;
                    Color::from_argb(
                        (c & 0xff) as u8,
                        ((c >> 24) & 0xff) as u8,
                        ((c >> 16) & 0xff) as u8,
                        ((c >> 8) & 0xff) as u8,
                    )
                };
                out.push(DecorationOverlay {
                    paragraph: paragraph_index,
                    x0,
                    x1,
                    baseline_y,
                    offset: span.decoration_offset,
                    thickness,
                    color,
                });
            }
        }
        cursor += len16;
    }
}

/// PER-TILE PAINT (CHEAP): draw the already-laid-out paragraphs at node-local
/// origin `(x, y)`, shifted by the vertical-align offset `v_offset` (B.7; 0.0
/// in B.1). Reuses the cached glyph blobs — the tile clip on the canvas
/// discards the off-tile parts. Does NO layout. `fonts` is taken for the
/// list-marker prefix path (B.6); B.1 doesn't read it yet.
pub fn paint_text(
    canvas: &Canvas,
    fonts: &FontStore,
    cached: &CachedText,
    x: f32,
    y: f32,
    v_offset: f32,
) {
    // STROKE PASS (B.9): paint the stroked-foreground paragraphs FIRST, at the
    // SAME x / y / offsets as the fill, so the stroke band sits UNDER the fill
    // glyphs and peeks out around their edges (Penpot's technique). The stroke
    // set has the same slot count + box width as the fill, so `x_origins` /
    // `block_offsets` line up index-for-index. List prefixes + decoration
    // overlays are NOT stroked — they paint once, with the fill pass below.
    if let Some(stroke_paragraphs) = &cached.stroke_paragraphs {
        for (i, para) in stroke_paragraphs.iter().enumerate() {
            para.paint(
                canvas,
                (x + cached.x_origins[i], y + v_offset + cached.block_offsets[i]),
            );
        }
    }

    for (i, para) in cached.paragraphs.iter().enumerate() {
        // B.6: draw the list marker (if any) in the gutter, on the body's first-
        // line baseline. This DOES lay out the 1–3 marker glyphs, but it's
        // negligible and only runs for list paragraphs — the BODY paragraph below
        // is still blitted from the cache (no relayout).
        if let Some(prefix) = &cached.prefixes[i] {
            let block_top = y + v_offset + cached.block_offsets[i];
            draw_list_prefix(canvas, fonts, prefix, x + prefix.x, block_top);
        }
        para.paint(
            canvas,
            (x + cached.x_origins[i], y + v_offset + cached.block_offsets[i]),
        );
    }

    // D5: blit the cached self-painted underline segments (offset runs). The
    // line sits at the run's baseline + the requested offset, in the SAME space
    // the glyphs were painted (node origin + the paragraph's block offset). This
    // is pure draw — geometry was measured in `layout_text`, none here.
    for ov in &cached.decoration_overlays {
        let px = x + cached.x_origins[ov.paragraph];
        let py = y + v_offset + cached.block_offsets[ov.paragraph];
        let top = py + ov.baseline_y + ov.offset;
        let mut paint = Paint::default();
        paint.set_anti_alias(true);
        paint.set_color(ov.color);
        canvas.draw_rect(
            Rect::from_xywh(px + ov.x0, top, ov.x1 - ov.x0, ov.thickness),
            &paint,
        );
    }
}

/// PAINT a node-level drop shadow CAST BY THE TEXT GLYPHS (B.9). The generic
/// `effects::draw_drop_shadows` path can't shadow text — a text node's
/// `geometry::silhouette` is `None` (no box outline), so its drop-shadow geometry
/// short-circuits to nothing. The shadow of TEXT is the shadow of its painted
/// glyphs, so we re-paint the cached paragraphs INTO a `save_layer` whose paint
/// carries a `drop_shadow_only` image filter (the SHADOW of the layer content,
/// without the content itself) — Skia produces the blurred + offset glyph
/// silhouette, the body glyphs then paint on top in `paint_text`. σ = radius / 2
/// (the Figma rule, matching `effects::shadow_sigma`).
///
/// Called by the paint walk for `Kind::Text` BEFORE `paint_text`, so the shadow
/// lands under the fill (and stroke) glyphs. `world_opacity` folds into the
/// shadow color alpha (the same chain fills use). Shadows paint in effect-array
/// order, first one bottom-most (TS parity, matching `draw_drop_shadows`). No-op
/// when the node has no visible drop shadow.
pub fn paint_text_shadows(
    canvas: &Canvas,
    cached: &CachedText,
    x: f32,
    y: f32,
    v_offset: f32,
    effects: &[crate::scene::paint_data::Effect],
    world_opacity: f32,
) {
    use crate::scene::paint_data::EffectKind;
    for effect in effects {
        if !effect.visible || effect.kind != EffectKind::DropShadow {
            continue;
        }
        let sigma = effect.radius * 0.5;
        // Straight-alpha 0xRRGGBBAA → Skia (a, r, g, b), then fold world opacity.
        let c = effect.rgba;
        let color = Color::from_argb(
            (c & 0xff) as u8,
            ((c >> 24) & 0xff) as u8,
            ((c >> 16) & 0xff) as u8,
            ((c >> 8) & 0xff) as u8,
        );
        let Some(filter) = image_filters::drop_shadow_only(
            effect.offset,
            (sigma, sigma),
            color,
            None,
            None,
            None,
        ) else {
            continue;
        };
        let mut layer_paint = Paint::default();
        layer_paint.set_image_filter(filter);
        layer_paint.set_alpha_f(world_opacity);
        canvas.save_layer(&SaveLayerRec::default().paint(&layer_paint));
        for (i, para) in cached.paragraphs.iter().enumerate() {
            para.paint(
                canvas,
                (x + cached.x_origins[i], y + v_offset + cached.block_offsets[i]),
            );
        }
        canvas.restore();
    }
}

/// Paint one list marker as a tiny throwaway one-span paragraph. `inline_x` is
/// the marker's inline origin (node origin + gutter), `block_top` the paragraph's
/// top in the same space as the body. The marker is positioned so its OWN
/// first-line baseline lands on `prefix.baseline_y` (the body's first-line
/// baseline), keeping the marker visually on the text baseline. Laying out 1–3
/// glyphs per list paragraph is cheap — the body text is still blitted from cache.
fn draw_list_prefix(
    canvas: &Canvas,
    fonts: &FontStore,
    prefix: &ListPrefix,
    inline_x: f32,
    block_top: f32,
) {
    let mut pstyle = ParagraphStyle::new();
    pstyle.set_text_align(skia_safe::textlayout::TextAlign::Left);
    let mut builder = ParagraphBuilder::new(&pstyle, fonts.collection().clone());
    let mut style = TextStyle::new();
    style.set_font_size(prefix.font_size);
    style.set_font_families(&["inter-400-normal"]);
    let c = prefix.color;
    style.set_color(Color::from_argb(
        (c & 0xff) as u8,
        ((c >> 24) & 0xff) as u8,
        ((c >> 16) & 0xff) as u8,
        ((c >> 8) & 0xff) as u8,
    ));
    builder.push_style(&style);
    builder.add_text(&prefix.glyph);
    builder.pop();
    let mut marker = builder.build();
    marker.layout(f32::INFINITY);
    // Skia paints a paragraph from its top-left; offset so the marker's own
    // baseline aligns with the body's first-line baseline.
    let marker_baseline = marker
        .get_line_metrics_at(0)
        .map(|m| m.baseline as f32)
        .unwrap_or(prefix.font_size * 0.8);
    let top = block_top + prefix.baseline_y - marker_baseline;
    marker.paint(canvas, (inline_x, top));
}

/// Transform a run's source text per `text_case`, returning the transformed
/// string AND a glyph→source-code-unit map (each output char → its source char
/// index), so the caret read-back (C.1) can map painted positions back to PM
/// source positions even when the transform changes length (e.g. 'ß' → "SS"
/// under UPPER). SmallCaps does NOT transform the string (it's an OpenType
/// `smcp` font feature) → identity. Title/Upper/Lower are our own logic.
pub fn apply_text_case(src: &str, case: TextCase) -> (String, Vec<u32>) {
    match case {
        TextCase::None | TextCase::SmallCaps => {
            (src.to_string(), (0..src.chars().count() as u32).collect())
        }
        TextCase::Upper => map_transform(src, |c| c.to_uppercase().collect::<String>()),
        TextCase::Lower => map_transform(src, |c| c.to_lowercase().collect::<String>()),
        TextCase::Title => title_case_with_map(src),
    }
}

/// Apply a per-char transform `f` (whose output may be 0+ chars, e.g. 'ß' →
/// "SS") and build the parallel source-index map: every output char records the
/// source char index it derived from.
fn map_transform(src: &str, f: impl Fn(char) -> String) -> (String, Vec<u32>) {
    let mut out = String::new();
    let mut map = Vec::new();
    for (i, ch) in src.chars().enumerate() {
        let t = f(ch);
        for _ in t.chars() {
            map.push(i as u32);
        }
        out.push_str(&t);
    }
    (out, map)
}

/// Title case: uppercase the first letter of each whitespace-delimited word,
/// lowercase the rest — same source-index map mechanics as `map_transform`
/// (one map entry per output char). Word boundary resets on any whitespace.
fn title_case_with_map(src: &str) -> (String, Vec<u32>) {
    let mut out = String::new();
    let mut map = Vec::new();
    let mut at_word_start = true;
    for (i, ch) in src.chars().enumerate() {
        let t = if ch.is_whitespace() {
            at_word_start = true;
            ch.to_string()
        } else if at_word_start {
            at_word_start = false;
            ch.to_uppercase().collect::<String>()
        } else {
            ch.to_lowercase().collect::<String>()
        };
        for _ in t.chars() {
            map.push(i as u32);
        }
        out.push_str(&t);
    }
    (out, map)
}

/// Build (NOT lay out) one `SkParagraph` from a decoded `TextParagraph`. Each
/// span pushes its own `TextStyle` so per-run font/size/color apply. The
/// paragraph's `align` maps to the Skia `TextAlign` (B.3) so Left/Center/Right
/// position the line within `box_w` and Justify stretches inter-word slack on
/// every line but the last. When `max_lines` is `Some`, the paragraph is capped
/// at that many lines with an ellipsis ("…") on the last visible line (B.8
/// truncation) — Skia trims the overflow + appends the ellipsis at layout time.
fn build_paragraph(
    fonts: &FontStore,
    para: &TextParagraph,
    _box_w: f32,
    max_lines: Option<usize>,
    style_transform: Option<&dyn Fn(&TextStyle) -> TextStyle>,
) -> Paragraph {
    use skia_safe::textlayout::TextAlign as SkAlign;
    let mut pstyle = ParagraphStyle::new();
    pstyle.set_text_align(match para.align {
        crate::scene::paint_data::TextAlign::Left => SkAlign::Left,
        crate::scene::paint_data::TextAlign::Center => SkAlign::Center,
        crate::scene::paint_data::TextAlign::Right => SkAlign::Right,
        crate::scene::paint_data::TextAlign::Justify => SkAlign::Justify,
    });
    // B.8: cap + ellipsize. `set_max_lines` trims the laid-out lines and
    // `set_ellipsis` makes Skia place "…" on the last visible line.
    if let Some(n) = max_lines {
        pstyle.set_max_lines(n);
        pstyle.set_ellipsis("\u{2026}");
    }
    // `new` takes `impl Into<FontCollection>`; the collection is ref-counted, so
    // a clone is cheap and shares the underlying provider (spike-proven shape).
    let mut builder = ParagraphBuilder::new(&pstyle, fonts.collection().clone());
    for span in &para.spans {
        // B.9: the stroke pass swaps each run's foreground for a stroked paint
        // via `style_transform`; the fill pass (transform `None`) uses the run
        // style as-is. Everything else (font, size, spacing, axes) is identical,
        // so the stroke paragraphs lay out to the SAME glyph positions.
        let base = span_to_text_style(fonts, span);
        let style = match style_transform {
            Some(t) => t(&base),
            None => base,
        };
        builder.push_style(&style);
        // textCase: UPPER/LOWER/TITLE transform the string before shaping;
        // SMALL-CAPS leaves it untouched (handled via the `smcp` font feature in
        // `span_to_text_style`). The `_map` (glyph→source-code-unit) is for the
        // caret read-back C.1, which isn't built yet.
        // TODO(C.1): thread the case map for caret mapping (store alongside the
        // span in the layout cache once the read-back consumer lands).
        let (text, _map) = apply_text_case(&span.text, span.text_case);
        builder.add_text(&text);
        builder.pop();
    }
    builder.build()
}

/// Map a decoded `TextSpan` to a Skia `TextStyle`. Family resolves by the run's
/// `font_alias` (e.g. `inter-400-normal` for bundled Inter), the key the
/// `FontStore` registers under.
///
/// B.10 — PER-GRAPHEME FONT FALLBACK. The run's own family is the FIRST entry of
/// the family list; the `FontStore`'s registered fallback chain (Noto CJK,
/// emoji, …) is appended after it. SkParagraph resolves each grapheme's glyph
/// down this list in order (run family → fallbacks → emoji), so a single run
/// containing mixed scripts + emoji paints correctly — Inter renders the
/// Latin/Cyrillic/Greek graphemes it covers, and graphemes Inter lacks (CJK,
/// emoji) resolve to whichever registered fallback covers them. This mirrors the
/// current PixiJS renderer's coverage-split fallback.
///
/// Only Inter is BUNDLED, so for a default `FontStore::with_bundled()` the chain
/// is EMPTY and this appends nothing (the family list is just `[font_alias]`,
/// byte-identical to pre-B.10 — existing goldens don't shift). CJK + emoji
/// fonts are registered DYNAMICALLY at runtime (the A.4 `register_font` channel,
/// with `is_fallback` / `is_emoji`); once registered they appear in the chain
/// and missing glyphs resolve down it.
///
/// TOTAL-MISS NOTE (Figma parity, D6 backlog — NOT implemented here): when even
/// the fallback chain has no glyph for a grapheme, Skia paints the matched face's
/// `.notdef` (a tofu box). Figma draws NOTHING for a genuine total miss. Full
/// notdef-suppression needs a custom `FontCollection` fallback manager that
/// reports "no coverage" instead of returning a tofu glyph; that is deferred to
/// the D6 Figma-quality family. Accepted v1 behavior: a tofu box for a grapheme
/// no registered font (bundled or fallback) covers.
fn span_to_text_style(fonts: &FontStore, span: &TextSpan) -> TextStyle {
    let mut style = TextStyle::new();
    style.set_font_size(span.font_size);
    // Family list: the run's own family first, then every registered fallback
    // alias. The emoji alias is registered with `is_emoji` + `is_fallback`, so
    // it is ALREADY in `fallback_chain()`; we still ensure it's present (and not
    // duplicated) in case a future caller registers an emoji font WITHOUT the
    // `is_fallback` bit — emoji must always be reachable as a last resort.
    let mut families: Vec<&str> = Vec::with_capacity(1 + fonts.fallback_chain().len() + 1);
    families.push(span.font_alias.as_str());
    for fb in fonts.fallback_chain() {
        families.push(fb.as_str());
    }
    if let Some(emoji) = fonts.emoji_alias() {
        if !families.contains(&emoji) {
            families.push(emoji);
        }
    }
    style.set_font_families(&families);
    // Wire color is straight `0xRRGGBBAA`; Skia ARGB wants (a, r, g, b).
    let c = span.color;
    style.set_color(Color::from_argb(
        (c & 0xff) as u8,
        ((c >> 24) & 0xff) as u8,
        ((c >> 16) & 0xff) as u8,
        ((c >> 8) & 0xff) as u8,
    ));

    // Letter spacing: percent is relative to the run's font size; px is absolute.
    let letter_spacing = match span.letter_spacing_unit {
        LetterSpacingUnit::Percent => span.letter_spacing / 100.0 * span.font_size,
        LetterSpacingUnit::Px => span.letter_spacing,
    };
    style.set_letter_spacing(letter_spacing);

    // Line height (B.3). Skia's `set_height` is a MULTIPLIER of the font size,
    // so px / percent line heights are converted to a ratio. `Auto` keeps the
    // font's own metrics (no override). `set_half_leading(true)` centers the
    // glyph band within the line box — matches Figma's centered leading and the
    // current PixiJS renderer's vertical centering.
    match span.line_height_unit {
        LineHeightUnit::Auto => {
            style.set_height_override(false);
        }
        LineHeightUnit::Px => {
            style.set_height(span.line_height / span.font_size.max(1.0));
            style.set_height_override(true);
            style.set_half_leading(true);
        }
        LineHeightUnit::Percent => {
            style.set_height(span.line_height / 100.0);
            style.set_height_override(true);
            style.set_half_leading(true);
        }
    }

    // Weight + slant. For the bundled VARIABLE Inter all four weight/style
    // aliases resolve the SAME variable typeface at its default instance (≈400),
    // so `set_font_style` alone can't make 700 heavier — the real weight comes
    // from the `wght` axis below. Italic note: the bundled Inter variable TTF is
    // ROMAN (no slant/italic axis), so true italic isn't available from it;
    // `Slant::Italic` lets Skia SYNTHESIZE an oblique (skew), acceptable for v1.
    // True italic needs the dedicated italic Inter face (deferred — A.3 bundled
    // the roman face only).
    style.set_font_style(font_style(span.font_weight, span.italic));

    // Variable `wght` axis — instances the variable Inter to the run's actual
    // weight (e.g. 700), the only way bold renders heavier than regular off a
    // single variable file. `set_variation_design_position` consumes + borrows
    // the coordinate slice, and `set_font_arguments` COPIES the args' contents
    // into the style, so `coords`/`args` only need to outlive this call.
    let coords = [Coordinate {
        axis: FourByteTag::from_chars('w', 'g', 'h', 't'),
        value: span.font_weight as f32,
    }];
    let args = FontArguments::new().set_variation_design_position(VariationPosition {
        coordinates: &coords,
    });
    style.set_font_arguments(Some(&args));

    apply_decoration(&mut style, span);

    // Small-caps is the one textCase variant that is NOT a string transform —
    // it renders small-capital letterforms via the OpenType `smcp` feature where
    // the font supports it (Inter does). UPPER/LOWER/TITLE need no feature: they
    // already arrive as transformed strings (see `apply_text_case`).
    if span.text_case == TextCase::SmallCaps {
        style.add_font_feature("smcp", 1);
    }

    style
}

/// Decoration (underline / strikethrough / combined) + sub-marks (style, color,
/// thickness), the SkParagraph-native default path. D5 hybrid: when the run
/// carries an explicit `decoration_offset` (and an underline), SUPPRESS Skia's
/// underline bit here — `layout_text` records a self-painted segment instead so
/// the offset is honored — but KEEP a combined strikethrough (Skia's center
/// line, which the schema doesn't offset). No offset → fully Skia-native.
fn apply_decoration(style: &mut TextStyle, span: &TextSpan) {
    let suppress_underline = has_offset_underline(span);
    let deco = match span.decoration {
        Deco::Underline => {
            if suppress_underline {
                SkDeco::NO_DECORATION
            } else {
                SkDeco::UNDERLINE
            }
        }
        Deco::Strike => SkDeco::LINE_THROUGH,
        Deco::UnderlineStrike => {
            if suppress_underline {
                // Offset underline goes to the overlay; Skia still draws strike.
                SkDeco::LINE_THROUGH
            } else {
                SkDeco::UNDERLINE | SkDeco::LINE_THROUGH
            }
        }
        Deco::None => SkDeco::NO_DECORATION,
    };

    if deco == SkDeco::NO_DECORATION {
        return;
    }
    style.set_decoration_type(deco);

    // `decoration_color == 0` means "use the text color" — leave Skia's default
    // (it tracks the run color). A non-zero value is a straight 0xRRGGBBAA.
    if span.decoration_color != 0 {
        let c = span.decoration_color;
        style.set_decoration_color(Color::from_argb(
            (c & 0xff) as u8,
            ((c >> 24) & 0xff) as u8,
            ((c >> 16) & 0xff) as u8,
            ((c >> 8) & 0xff) as u8,
        ));
    }

    style.set_decoration_style(match span.decoration_style {
        1 => TextDecorationStyle::Wavy,
        2 => TextDecorationStyle::Dotted,
        3 => TextDecorationStyle::Dashed,
        _ => TextDecorationStyle::Solid,
    });

    // `decoration_thickness` is px; Skia wants a MULTIPLIER of the font's own
    // default decoration thickness. Approximate the font default as ~7.5% of the
    // font size (floored so tiny fonts don't divide by ~0) and map px → ratio so
    // a visibly-thick px value reads thick. `0` keeps Skia's default (1.0).
    if span.decoration_thickness > 0.0 {
        let font_default = (span.font_size * 0.075).max(0.5);
        style.set_decoration_thickness_multiplier(
            (span.decoration_thickness / font_default).max(0.1),
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::scene::paint_data::{
        LetterSpacingUnit, LineHeightUnit, ListStyle, TextAlign, TextCase, TextDecoration,
    };

    fn span(text: &str, alias: &str, size: f32, color: u32) -> TextSpan {
        TextSpan {
            font_id: 0,
            font_alias: alias.to_string(),
            pm_start: 0,
            text: text.to_string(),
            font_size: size,
            font_weight: 400,
            color,
            letter_spacing: 0.0,
            letter_spacing_unit: LetterSpacingUnit::default(),
            line_height: 0.0,
            line_height_unit: LineHeightUnit::default(),
            italic: false,
            text_case: TextCase::default(),
            decoration: TextDecoration::default(),
            decoration_style: 0,
            decoration_color: 0,
            decoration_thickness: 0.0,
            decoration_offset: 0.0,
        }
    }

    fn paragraph(spans: Vec<TextSpan>) -> TextParagraph {
        TextParagraph {
            align: TextAlign::default(),
            list_style: ListStyle::default(),
            paragraph_spacing: 0.0,
            paragraph_indent: 0.0,
            list_level: 0,
            spans,
        }
    }

    #[test]
    fn to_alpha_is_bijective_base26() {
        assert_eq!(to_alpha(0, false), "a");
        assert_eq!(to_alpha(1, false), "b");
        assert_eq!(to_alpha(25, false), "z");
        assert_eq!(to_alpha(26, false), "aa");
        assert_eq!(to_alpha(27, false), "ab");
        assert_eq!(to_alpha(0, true), "A");
        assert_eq!(to_alpha(26, true), "AA");
    }

    #[test]
    fn to_roman_uses_subtractive_form() {
        assert_eq!(to_roman(1, false), "i");
        assert_eq!(to_roman(4, false), "iv");
        assert_eq!(to_roman(9, false), "ix");
        assert_eq!(to_roman(40, false), "xl");
        assert_eq!(to_roman(49, false), "xlix");
        assert_eq!(to_roman(1994, false), "mcmxciv");
        assert_eq!(to_roman(4, true), "IV");
        assert_eq!(to_roman(0, false), "");
    }

    #[test]
    fn list_paragraph_gets_a_prefix_and_indented_origin() {
        let fonts = FontStore::with_bundled();
        let mut bullet = paragraph(vec![span("First item", "inter-400-normal", 16.0, 0x000000FF)]);
        bullet.list_style = ListStyle::Dot;
        let text = TextData {
            paragraphs: vec![bullet],
            ..Default::default()
        };
        let cached = layout_text(&fonts, &text, 400.0, f32::MAX, 1, None);
        // Body text is pushed right into the column past the gutter.
        assert_eq!(cached.x_origins[0], 24.0);
        let prefix = cached.prefixes[0].as_ref().expect("bullet prefix");
        assert_eq!(prefix.glyph, "\u{2022}");
        // Marker sits inside the gutter, left of the body text (x = 24).
        assert!(prefix.x > 0.0 && prefix.x < cached.x_origins[0]);
        assert!(prefix.baseline_y > 0.0);
    }

    #[test]
    fn paragraph_spacing_adds_gap_above_later_paragraphs() {
        let fonts = FontStore::with_bundled();
        let mut second = paragraph(vec![span("second", "inter-400-normal", 16.0, 0x000000FF)]);
        second.paragraph_spacing = 30.0;
        let text = TextData {
            paragraphs: vec![
                paragraph(vec![span("first", "inter-400-normal", 16.0, 0x000000FF)]),
                second,
            ],
            ..Default::default()
        };
        let cached = layout_text(&fonts, &text, 400.0, f32::MAX, 1, None);
        // The second paragraph's top is its first-paragraph height PLUS the gap.
        let first_height = cached.block_offsets[1] - 30.0;
        assert!(first_height > 0.0);
        assert!(cached.block_offsets[1] >= first_height + 30.0);
    }

    #[test]
    fn upper_preserves_grapheme_count_mapping() {
        let (t, map) = apply_text_case("aß", TextCase::Upper); // ß → "SS"
        assert_eq!(t, "ASS");
        assert_eq!(map, vec![0, 1, 1]); // out chars A,S,S → source idx 0,1,1
    }

    #[test]
    fn lower_and_title_and_smallcaps_map_correctly() {
        // Lower: identity-length mapping.
        let (t, map) = apply_text_case("HeLLo", TextCase::Lower);
        assert_eq!(t, "hello");
        assert_eq!(map, vec![0, 1, 2, 3, 4]);

        // Title: first letter of each whitespace word uppercased, rest lower.
        let (t, map) = apply_text_case("hello world", TextCase::Title);
        assert_eq!(t, "Hello World");
        assert_eq!(map, vec![0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);

        // SmallCaps does NOT transform the string (it's a font feature) → identity.
        let (t, map) = apply_text_case("abc", TextCase::SmallCaps);
        assert_eq!(t, "abc");
        assert_eq!(map, vec![0, 1, 2]);

        // None → identity.
        let (t, map) = apply_text_case("abc", TextCase::None);
        assert_eq!(t, "abc");
        assert_eq!(map, vec![0, 1, 2]);
    }

    #[test]
    fn layout_produces_one_paragraph_per_logical_paragraph_with_stacked_offsets() {
        let fonts = FontStore::with_bundled();
        let text = TextData {
            paragraphs: vec![
                paragraph(vec![span("The quick brown fox", "inter-400-normal", 24.0, 0x000000FF)]),
                paragraph(vec![span("jumps over", "inter-400-normal", 24.0, 0x000000FF)]),
            ],
            ..Default::default()
        };
        let cached = layout_text(&fonts, &text, 1000.0, f32::MAX, 7, None);

        assert_eq!(cached.version, 7);
        assert_eq!(cached.box_w, 1000.0);
        assert_eq!(cached.paragraphs.len(), 2);
        assert_eq!(cached.block_offsets.len(), 2);
        // First paragraph sits at the top; the second is below it.
        assert_eq!(cached.block_offsets[0], 0.0);
        assert!(cached.block_offsets[1] > 0.0);
        assert!(cached.total_height >= cached.block_offsets[1]);
        // B.1 leaves indent + list markers untouched.
        assert_eq!(cached.x_origins, vec![0.0, 0.0]);
        assert!(cached.prefixes.iter().all(|p| p.is_none()));
    }

    #[test]
    fn empty_text_lays_out_to_zero_paragraphs() {
        let fonts = FontStore::with_bundled();
        let cached = layout_text(&fonts, &TextData::default(), 500.0, f32::MAX, 1, None);
        assert!(cached.paragraphs.is_empty());
        assert_eq!(cached.total_height, 0.0);
    }

    #[test]
    fn narrower_box_wraps_to_a_taller_layout() {
        // The layout box width drives wrapping — a narrow box is taller. This
        // is exactly why a box-width change must invalidate the cache.
        let fonts = FontStore::with_bundled();
        let text = TextData {
            paragraphs: vec![paragraph(vec![span(
                "The quick brown fox jumps over the lazy dog",
                "inter-400-normal",
                24.0,
                0x000000FF,
            )])],
            ..Default::default()
        };
        let wide = layout_text(&fonts, &text, 2000.0, f32::MAX, 1, None);
        let narrow = layout_text(&fonts, &text, 120.0, f32::MAX, 1, None);
        assert!(narrow.total_height > wide.total_height);
    }

    fn long_paragraph() -> TextData {
        paragraph_text(paragraph(vec![span(
            "The quick brown fox jumps over the lazy dog and keeps running far past the box edge",
            "inter-400-normal",
            18.0,
            0x000000FF,
        )]))
    }

    fn paragraph_text(p: TextParagraph) -> TextData {
        TextData {
            paragraphs: vec![p],
            ..Default::default()
        }
    }

    fn line_count(cached: &CachedText) -> usize {
        cached
            .paragraphs
            .iter()
            .map(|p| p.get_line_metrics().len())
            .sum()
    }

    #[test]
    fn ending_truncation_caps_lines_at_max_lines() {
        let fonts = FontStore::with_bundled();
        let mut text = long_paragraph();
        text.truncation = TextTruncation::Ending;
        text.max_lines = Some(2);
        // Tall box → height never limits; the maxLines cap drives the budget.
        let cached = layout_text(&fonts, &text, 160.0, 1000.0, 1, None);
        assert_eq!(line_count(&cached), 2);
    }

    #[test]
    fn ending_truncation_caps_lines_at_box_height() {
        let fonts = FontStore::with_bundled();
        let mut text = long_paragraph();
        text.truncation = TextTruncation::Ending;
        text.max_lines = None;
        // Lay out unbounded first to learn the per-line height, then pick a box
        // height that fits exactly 3 lines and assert the cut lands there.
        let unbounded = layout_text(&fonts, &text, 160.0, f32::MAX, 1, None);
        let line_h = unbounded.total_height / line_count(&unbounded) as f32;
        assert!(line_count(&unbounded) > 3, "needs to overflow 3 lines");
        let box_h = line_h * 3.0 + line_h * 0.5; // room for 3 lines, not 4
        let cached = layout_text(&fonts, &text, 160.0, box_h, 1, None);
        assert_eq!(line_count(&cached), 3);
    }

    #[test]
    fn no_truncation_ignores_box_height() {
        // truncation == None → box_h is irrelevant; a tiny box keeps every line.
        let fonts = FontStore::with_bundled();
        let text = long_paragraph();
        let tall = layout_text(&fonts, &text, 160.0, f32::MAX, 1, None);
        let tiny = layout_text(&fonts, &text, 160.0, 1.0, 1, None);
        assert_eq!(line_count(&tall), line_count(&tiny));
    }

    #[test]
    fn ending_truncation_budget_is_at_least_one_line() {
        // A zero-height box would compute a 0-line budget; `.max(1)` keeps one
        // line (with the ellipsis) rather than dropping the text entirely.
        let fonts = FontStore::with_bundled();
        let mut text = long_paragraph();
        text.truncation = TextTruncation::Ending;
        text.max_lines = None;
        let cached = layout_text(&fonts, &text, 160.0, 0.0, 1, None);
        assert_eq!(line_count(&cached), 1);
    }

    #[test]
    fn fallback_chain_is_appended_to_run_families() {
        // B.10 wiring: register a SECOND font under a fallback alias (re-using the
        // bundled Inter bytes — we only need the chain to be NON-EMPTY, not actual
        // CJK coverage), then assert the run's family list is [run alias, fallback
        // alias]. This proves `span_to_text_style` appends `fonts.fallback_chain()`
        // after the run's own family without needing a CJK/emoji font.
        use crate::text::fonts::FontFlags;
        let mut fonts = FontStore::with_bundled();
        let inter = include_bytes!("../text/text_fonts/Inter-Regular.ttf");
        fonts.register(
            inter,
            "noto-fallback",
            FontFlags {
                is_fallback: true,
                is_emoji: false,
            },
        );
        assert!(
            !fonts.fallback_chain().is_empty(),
            "registering a fallback must populate the chain"
        );

        let s = span("Hello", "inter-400-normal", 16.0, 0x000000FF);
        let style = span_to_text_style(&fonts, &s);
        let fams = style.font_families();
        let families: Vec<&str> = fams.iter().collect();
        // Run's own family first, then the appended fallback alias.
        assert_eq!(families.first(), Some(&"inter-400-normal"));
        assert!(
            families.contains(&"noto-fallback"),
            "fallback alias must be appended to the family list, got {families:?}"
        );
    }

    #[test]
    fn empty_fallback_chain_leaves_only_the_run_family() {
        // With the default bundled store (Inter only), the chain is empty, so the
        // family list is just the run alias — byte-identical to pre-B.10 (this is
        // why existing goldens don't shift: an empty-chain append is a no-op).
        let fonts = FontStore::with_bundled();
        assert!(fonts.fallback_chain().is_empty());
        let s = span("Hello", "inter-400-normal", 16.0, 0x000000FF);
        let style = span_to_text_style(&fonts, &s);
        let fams = style.font_families();
        let families: Vec<&str> = fams.iter().collect();
        assert_eq!(families, vec!["inter-400-normal"]);
    }

    #[test]
    fn emoji_alias_is_present_in_run_families_when_registered() {
        // An emoji font registered with is_emoji + is_fallback rides the chain;
        // the run's family list must include it so emoji graphemes can resolve.
        use crate::text::fonts::FontFlags;
        let mut fonts = FontStore::with_bundled();
        let inter = include_bytes!("../text/text_fonts/Inter-Regular.ttf");
        fonts.register(
            inter,
            "emoji",
            FontFlags {
                is_fallback: true,
                is_emoji: true,
            },
        );
        let s = span("hi", "inter-400-normal", 16.0, 0x000000FF);
        let style = span_to_text_style(&fonts, &s);
        let fams = style.font_families();
        let families: Vec<&str> = fams.iter().collect();
        assert!(families.contains(&"emoji"), "got {families:?}");
        // Not duplicated even though it's both is_fallback and is_emoji.
        assert_eq!(families.iter().filter(|f| **f == "emoji").count(), 1);
    }

    #[test]
    fn layout_does_not_panic_with_a_populated_fallback_chain() {
        // The whole observable wiring: a populated chain must lay out cleanly.
        use crate::text::fonts::FontFlags;
        let mut fonts = FontStore::with_bundled();
        let inter = include_bytes!("../text/text_fonts/Inter-Regular.ttf");
        fonts.register(
            inter,
            "noto-fallback",
            FontFlags {
                is_fallback: true,
                is_emoji: false,
            },
        );
        let text = TextData {
            paragraphs: vec![paragraph(vec![span(
                "Hello Świat Привет",
                "inter-400-normal",
                24.0,
                0x000000FF,
            )])],
            ..Default::default()
        };
        let cached = layout_text(&fonts, &text, 400.0, f32::MAX, 1, None);
        assert_eq!(cached.paragraphs.len(), 1);
        assert!(cached.total_height > 0.0);
    }

    #[test]
    fn ending_truncation_distributes_budget_across_paragraphs() {
        // Three single-line paragraphs, budget of 2 → first two kept, third
        // dropped from the cache.
        let fonts = FontStore::with_bundled();
        let mut text = TextData {
            paragraphs: vec![
                paragraph(vec![span("one", "inter-400-normal", 18.0, 0x000000FF)]),
                paragraph(vec![span("two", "inter-400-normal", 18.0, 0x000000FF)]),
                paragraph(vec![span("three", "inter-400-normal", 18.0, 0x000000FF)]),
            ],
            ..Default::default()
        };
        text.truncation = TextTruncation::Ending;
        text.max_lines = Some(2);
        let cached = layout_text(&fonts, &text, 400.0, 1000.0, 1, None);
        assert_eq!(cached.paragraphs.len(), 2);
    }
}
