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
    AutoResize, LetterSpacingUnit, LineHeightUnit, ListStyle, StrokePosition, TextAlign, TextCase,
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
    BlendMode, Canvas, Color, FontArguments, FourByteTag, Paint, Rect,
};

/// The single v1 text stroke baked into the layout cache. The pre-pass extracts
/// the FIRST visible stroke's width + color + position from the node's
/// `Shape.strokes` and passes it to `layout_text`; `None` when the node has no
/// visible stroke. `color` is the wire's straight-alpha `0xRRGGBBAA`. All three
/// `position`s are honored (center / inside / outside) by `paint_text` via the
/// double-width + mask-by-fill model; multiple strokes are backlog.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct TextStroke {
    /// World-unit stroke width (the wire `Stroke.width`).
    pub width: f32,
    /// Straight-alpha `0xRRGGBBAA` stroke color.
    pub color: u32,
    /// Alignment relative to the glyph outline (center / inside / outside).
    pub position: StrokePosition,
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

/// PM-position → paragraph mapping for one cached paragraph (C.1). A text node's
/// `CachedText` holds N stacked paragraphs, but ProseMirror positions are
/// node-level (one coordinate space across all paragraphs), so the caret /
/// selection read-back must map a node-level PM position to (paragraph index,
/// paragraph-local code-unit offset) before querying the laid-out `Paragraph`.
///
/// `pm_start` is the PM position of this paragraph's FIRST source code unit (the
/// first span's `pm_start`); `code_unit_len` is the total SOURCE UTF-16 code-unit
/// length of the paragraph's text (the sum of its spans' lengths). A node PM pos
/// `p` lands in this paragraph when `pm_start <= p <= pm_start + code_unit_len`,
/// at SOURCE-local offset `p - pm_start`.
///
/// TRUNCATED-TAIL CLAMP (9b.8): `code_unit_len` stays the FULL source length so
/// the cross-paragraph PM math (`pm_start + code_unit_len` as the next
/// paragraph's boundary) is unchanged. But for a paragraph `apply_truncation`
/// re-fit with `set_max_lines`+ellipsis, the PAINTED text ends at the last
/// visible line, BEFORE the source end — so a read-back query
/// (`caret_rect_for`/`selection_rects_for`) for a PM position inside the
/// ellipsized-away tail must not index past the painted glyphs. When the
/// paragraph was ellipsized, `painted_code_unit_len` is `Some(n)` with `n` the
/// painted code-unit count of the LAST VISIBLE LINE end; the caret / selection
/// queries clamp the painted offset to it, so a caret in the hidden tail lands
/// on the visible trailing edge instead of returning empty rects / NaN. `None`
/// for non-truncated paragraphs (painted length == source length, identity).
///
/// `source_to_painted` bridges the B.5 textCase length-change caveat: UPPER /
/// TITLE can change code-unit length (e.g. 'ß' → "SS"), so the PAINTED paragraph
/// (which `get_rects_for_range` indexes over) has different code units than the
/// source PM text. When ANY span in the paragraph carries a length-changing
/// transform, this is `Some(map)` where `map[source_offset] = painted_offset`
/// (length `code_unit_len + 1`, so the trailing caret offset maps too); otherwise
/// `None` (identity — the common case, no per-paragraph allocation).
#[derive(Clone, Debug, PartialEq)]
pub struct ParagraphPmRange {
    /// PM position of this paragraph's first source code unit.
    pub pm_start: u32,
    /// Total SOURCE UTF-16 code-unit length of the paragraph's text.
    pub code_unit_len: u32,
    /// Source-offset → painted-offset map (length `code_unit_len + 1`), `None`
    /// when no span transformed the text length (identity mapping).
    pub source_to_painted: Option<Vec<u32>>,
    /// Painted code-unit count of the last visible line for an ellipsized
    /// paragraph (9b.8 truncated-tail clamp). `Some(n)` only when
    /// `apply_truncation` re-fit this paragraph with an ellipsis; the caret /
    /// selection queries clamp painted offsets to `n` so a PM pos in the hidden
    /// tail maps to the visible trailing edge. `None` (no cap) otherwise.
    pub painted_code_unit_len: Option<u32>,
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
    /// change re-lays-out a truncated node. Holds the effective box height
    /// (committed `s.h`, or the live modifier height during a resize gesture),
    /// not a sentinel.
    pub box_h: f32,
    /// One laid-out paragraph per logical paragraph, in document order.
    pub paragraphs: Vec<Paragraph>,
    /// STROKE paragraphs (the single v1 stroke). When the node carries a visible
    /// stroke, this is a SECOND laid-out set identical to `paragraphs` except each
    /// run's `TextStyle` foreground is a stroked `SkPaint` (Penpot's technique).
    /// Laid out at the SAME box width so glyph positions match `paragraphs`
    /// exactly. The stroke width baked in is `width` for center and `2×width` for
    /// inside/outside (the doubled band is masked by the fill — see `paint_text`).
    /// `None` when no visible stroke.
    pub stroke_paragraphs: Option<Vec<Paragraph>>,
    /// Alignment of `stroke_paragraphs` relative to the glyph outline. Selects the
    /// `paint_text` recipe (center over fill / outside-under-fill / inside SrcIn
    /// mask). Meaningful only when `stroke_paragraphs` is `Some`; `Center` default.
    pub stroke_position: StrokePosition,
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
    /// Per-cached-paragraph PM range + (when textCase changes length) the
    /// source→painted code-unit map, in cache-slot order (C.1). Drives the
    /// node-level PM-pos → (paragraph, painted code-unit offset) mapping the
    /// caret / selection read-back needs. One entry per slot in `paragraphs`.
    pub pm_ranges: Vec<ParagraphPmRange>,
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

/// The constraint `(box_w, box_h)` a text node lays out at, honoring an ACTIVE
/// RESIZE MODIFIER box. During a resize gesture the renderer writes a per-id box
/// override (`set_modifier_box`) every frame with the LIVE width/height — the
/// graph isn't mutated until commit. The text layout must re-wrap to that live
/// width so wrapping updates per frame (Figma/PixiJS parity); without this the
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
            cached.stroke_position = stroke.position;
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
    // Center strokes at the raw width (the stroke straddles the glyph outline).
    // Inside/outside bake a DOUBLED band that `paint_text` masks by the fill to
    // keep only the inner / outer half (the double-width + mask-by-fill model).
    let stroke_w = if matches!(stroke.position, StrokePosition::Center) {
        stroke.width
    } else {
        stroke.width * 2.0
    };
    let transform = move |base: &TextStyle| stroke_text_style(base, stroke.color, stroke_w);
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
/// foreground paint with a Stroke-style `SkPaint` of exactly `width`. The caller
/// (`build_stroke_paragraphs`) passes the position-adjusted width — raw for
/// center, doubled for inside/outside (the doubled band is masked by the fill in
/// `paint_text`). No blend mode here: `paint_text` does the per-position layering.
fn stroke_text_style(base: &TextStyle, stroke_color: u32, width: f32) -> TextStyle {
    let mut s = base.clone();
    let mut p = Paint::default();
    p.set_style(skia_safe::paint::Style::Stroke);
    p.set_stroke_width(width);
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
    /// PM range + source→painted code-unit map for the caret read-back (C.1).
    pm_range: ParagraphPmRange,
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
        pm_range: build_pm_range(para),
    }
}

/// Build the PM range + (when textCase changes length) the source→painted
/// code-unit map for one paragraph (C.1). The paragraph's PM start is its first
/// span's `pm_start`; its source length is the sum of its spans' UTF-16 lengths
/// (the wire `pmStart` accumulates `text.length`, which is JS UTF-16 code units).
///
/// The painted text that `get_rects_for_range` indexes over is each span's text
/// run through `apply_text_case`. When EVERY span is length-preserving (no
/// transform, or LOWER/SmallCaps which never change length here), the source and
/// painted code-unit spaces coincide → `source_to_painted = None` (identity). If
/// ANY span transforms length, we accumulate a per-source-code-unit map: for each
/// span we walk its char→source-char map (from `apply_text_case`), converting to
/// code-unit granularity by counting the painted UTF-16 units each output char
/// contributes, and recording the painted offset at each source code-unit
/// boundary. The map has `code_unit_len + 1` entries so the trailing caret
/// position (one past the last code unit) maps to the painted end.
fn build_pm_range(para: &TextParagraph) -> ParagraphPmRange {
    let pm_start = para.spans.first().map(|s| s.pm_start).unwrap_or(0);
    let code_unit_len: u32 = para
        .spans
        .iter()
        .map(|s| s.text.encode_utf16().count() as u32)
        .sum();

    // Fast path: no span changes length → identity mapping.
    let any_length_change = para.spans.iter().any(|s| {
        let (painted, _) = apply_text_case(&s.text, s.text_case);
        painted.encode_utf16().count() != s.text.encode_utf16().count()
    });
    if !any_length_change {
        return ParagraphPmRange {
            pm_start,
            code_unit_len,
            source_to_painted: None,
            painted_code_unit_len: None,
        };
    }

    // Slow path: build a code-unit-granular source→painted map across all spans.
    // `map[src_cu] = painted_cu`. We append per span, carrying running source +
    // painted code-unit cursors so the per-span offsets compose into the
    // paragraph-wide coordinate the read-back uses.
    let mut map: Vec<u32> = Vec::with_capacity(code_unit_len as usize + 1);
    let mut src_base = 0u32; // source code units consumed by earlier spans
    let mut painted_base = 0u32; // painted code units produced by earlier spans
    for span in &para.spans {
        let (painted, char_map) = apply_text_case(&span.text, span.text_case);
        // Painted code units contributed by each painted CHAR (1 or 2 for an
        // astral char), paired with the source CHAR index it derived from.
        let mut painted_cu_for_src_char: Vec<(usize, u32)> = Vec::new();
        for (out_char_idx, ch) in painted.chars().enumerate() {
            let src_char = char_map[out_char_idx];
            painted_cu_for_src_char.push((src_char as usize, ch.len_utf16() as u32));
        }
        // For each SOURCE code-unit boundary in this span, the painted offset is
        // painted_base + (painted code units of all painted chars whose source
        // char index lies strictly before the source char this code unit starts).
        // We walk source chars, emitting one map entry per source CODE UNIT.
        let mut painted_cursor = painted_base;
        for (src_char_idx, src_ch) in span.text.chars().enumerate() {
            // Source code-unit boundary at the START of this source char.
            map.push(painted_cursor);
            // A 2-code-unit source char (astral) needs an interior boundary too;
            // map it to the same painted cursor (the transform operates per char,
            // so an astral source char's interior code unit has no distinct
            // painted position — caret lands at the char start).
            for _extra in 1..src_ch.len_utf16() {
                map.push(painted_cursor);
            }
            // Advance the painted cursor past every painted char derived from
            // THIS source char.
            for &(s, cu) in &painted_cu_for_src_char {
                if s == src_char_idx {
                    painted_cursor += cu;
                }
            }
        }
        let span_src_cu = span.text.encode_utf16().count() as u32;
        let span_painted_cu = painted.encode_utf16().count() as u32;
        src_base += span_src_cu;
        painted_base += span_painted_cu;
        let _ = src_base; // kept for clarity; map indexing is positional
    }
    // Trailing caret position (one past the last source code unit) → painted end.
    map.push(painted_base);
    debug_assert_eq!(map.len(), code_unit_len as usize + 1);

    ParagraphPmRange {
        pm_start,
        code_unit_len,
        source_to_painted: Some(map),
        painted_code_unit_len: None,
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
            let mut refit =
                lay_out_paragraph(fonts, para, lp.source_index, box_w, Some(remaining), None);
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
    let mut block_offsets = Vec::with_capacity(laid.len());
    let mut x_origins = Vec::with_capacity(laid.len());
    let mut prefixes = Vec::with_capacity(laid.len());
    let mut pm_ranges = Vec::with_capacity(laid.len());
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
        pm_ranges.push(lp.pm_range);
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
        stroke_position: StrokePosition::Center,
        block_offsets,
        x_origins,
        prefixes,
        total_height: block_y,
        content_width,
        decoration_overlays,
        pm_ranges,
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
    // Per-paragraph painters, factored so the three stroke-alignment recipes can
    // compose them. The stroke band is already baked at the right width by
    // `build_stroke_paragraphs` (raw for center, doubled for inside/outside); here
    // we only choose the COMPOSITING recipe per position.
    //
    // `paint_fill_paras` = the glyph fill paragraphs only (no list prefixes). It
    // doubles as the SrcIn coverage mask for the inside recipe, so it must stay
    // prefix-free (a prefix would extend the mask and stroke the bullet).
    let paint_fill_paras = || {
        for (i, para) in cached.paragraphs.iter().enumerate() {
            // PAINT BREAKDOWN: one glyph run (laid-out paragraph) blitted.
            crate::metrics::with_paint(|p| p.glyph_runs = p.glyph_runs.saturating_add(1));
            para.paint(
                canvas,
                (x + cached.x_origins[i], y + v_offset + cached.block_offsets[i]),
            );
        }
    };
    // List markers (bullets / numbers) in the gutter — part of the visible fill,
    // never stroked. Painted once with the fill.
    let paint_prefixes = || {
        for (i, prefix) in cached.prefixes.iter().enumerate() {
            if let Some(prefix) = prefix {
                let block_top = y + v_offset + cached.block_offsets[i];
                draw_list_prefix(canvas, fonts, prefix, x + prefix.x, block_top);
            }
        }
    };
    let paint_stroke = |paras: &[Paragraph]| {
        for (i, para) in paras.iter().enumerate() {
            para.paint(
                canvas,
                (x + cached.x_origins[i], y + v_offset + cached.block_offsets[i]),
            );
        }
    };

    match cached.stroke_paragraphs.as_deref() {
        // CENTER: raw-width stroke straddling the outline, painted OVER the fill.
        Some(stroke_paras) if matches!(cached.stroke_position, StrokePosition::Center) => {
            paint_prefixes();
            paint_fill_paras();
            paint_stroke(stroke_paras);
        }
        // OUTSIDE: the doubled stroke UNDER the fill — the fill glyphs hide its
        // inner half, leaving the outer band. Opaque-fill correct; a translucent
        // fill would let the inner half bleed (the DstOut-knockout variant is a
        // follow-up tightening).
        Some(stroke_paras) if matches!(cached.stroke_position, StrokePosition::Outside) => {
            paint_stroke(stroke_paras);
            paint_prefixes();
            paint_fill_paras();
        }
        // INSIDE: clip the doubled stroke to the glyph silhouette with a SrcIn
        // layer, then place the fill BEHIND it with DstOver (Penpot's recipe). The
        // fill paragraphs double as the coverage mask (opaque-fill correct).
        Some(stroke_paras) => {
            canvas.save_layer(&SaveLayerRec::default()); // composite group
            canvas.save_layer(&SaveLayerRec::default()); // mask group
            paint_fill_paras(); // mask coverage (the glyph silhouette)
            let mut src_in = Paint::default();
            src_in.set_blend_mode(BlendMode::SrcIn);
            canvas.save_layer(&SaveLayerRec::default().paint(&src_in));
            paint_stroke(stroke_paras); // kept where the mask is opaque → inner half
            canvas.restore(); // SrcIn → inner-stroke band (mask consumed)
            canvas.restore(); // mask group
            let mut dst_over = Paint::default();
            dst_over.set_blend_mode(BlendMode::DstOver);
            canvas.save_layer(&SaveLayerRec::default().paint(&dst_over));
            paint_fill_paras(); // real fill, placed BEHIND the inner stroke
            canvas.restore(); // DstOver
            canvas.restore(); // composite group
            paint_prefixes();
        }
        // No visible stroke — plain fill.
        None => {
            paint_prefixes();
            paint_fill_paras();
        }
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

// ───────────────────────────── GEOMETRY READ-BACK (C.1) ────────────────────
//
// Three pure queries off a `&CachedText` — the `pos↔rect` primitive the editor
// caret/selection overlay + the native OS IME position the caret from. They are
// READS only (no relayout — the layout/paint split holds): each maps a node-level
// PM position to (paragraph, painted code-unit offset) via `pm_ranges`, queries
// the already-laid-out `Paragraph` with `get_rects_for_range` /
// `get_glyph_position_at_coordinate`, then offsets by the paragraph's
// `x_origin` + `block_offset`. Coordinates are NODE-LOCAL PAINT space — the same
// space `paint_text` draws in at origin (0,0) — WITHOUT the vertical-align shift
// (`v_offset`), which is a node-box property the caller folds in (it's computed
// from the node's box/auto-resize, identical to the paint walk).

/// Map a node-level PM position to `(slot, painted_code_unit_offset)`. Picks the
/// paragraph whose PM range contains `pm_pos` (`pm_start <= pm_pos <= pm_start +
/// code_unit_len`), preferring the LATER paragraph at a shared boundary so the
/// trailing edge of one paragraph yields to the leading edge of the next (the
/// caret sits at the start of the following line). Returns `None` when there are
/// no paragraphs. The painted offset goes through the per-paragraph
/// source→painted map for textCase length changes; identity otherwise. Clamps
/// `pm_pos` into the node's range so an out-of-range position resolves to the
/// nearest edge rather than panicking.
fn locate_pm_pos(cached: &CachedText, pm_pos: u32) -> Option<(usize, usize)> {
    if cached.pm_ranges.is_empty() {
        return None;
    }
    // Find the LAST paragraph whose start is <= pm_pos and which still contains
    // it; falling back to the first / last when out of range.
    let mut chosen = 0usize;
    for (slot, range) in cached.pm_ranges.iter().enumerate() {
        let end = range.pm_start + range.code_unit_len;
        if pm_pos >= range.pm_start && pm_pos <= end {
            chosen = slot;
            // Prefer the later paragraph at a shared boundary: keep scanning so a
            // pos equal to the next paragraph's start lands there.
        } else if pm_pos > end {
            chosen = slot; // past this paragraph — remember it as the floor
        }
    }
    let range = &cached.pm_ranges[chosen];
    let end = range.pm_start + range.code_unit_len;
    let clamped = pm_pos.clamp(range.pm_start, end);
    let src_offset = (clamped - range.pm_start) as usize;
    let mut painted_offset = match &range.source_to_painted {
        Some(map) => *map.get(src_offset).unwrap_or(&(range.code_unit_len)) as usize,
        None => src_offset,
    };
    // 9b.8 truncated-tail clamp: a PM pos inside an ellipsized paragraph's hidden
    // tail maps past the painted glyphs — cap it at the painted last-visible-line
    // end so the caret lands on the visible trailing edge (never past / NaN).
    if let Some(cap) = range.painted_code_unit_len {
        painted_offset = painted_offset.min(cap as usize);
    }
    Some((chosen, painted_offset))
}

/// pos (node-level PM code unit) → caret rect `(x, y, height)` in node-local
/// PAINT coords (the space `paint_text` draws in; the caller adds `v_offset`).
///
/// The laid-out extents of a text node — `(content_width, total_height)` — read
/// straight off the cache (no layout). Backs the C.2 `text_extents` read-back
/// that the flip-time `TextAutoResize` consumes to size auto-width / auto-height
/// boxes. `content_width` is the max intrinsic (unwrapped) width across
/// paragraphs; `total_height` the stacked block height.
pub fn text_extents(cached: &CachedText) -> (f32, f32) {
    (cached.content_width, cached.total_height)
}

/// Mirrors the spike's `caret_rect_for_pos` generalized to the production
/// multi-paragraph cache: locate the paragraph + painted offset, query the
/// leading edge of the glyph at `offset` (`offset..offset+1`, left edge), and on
/// end-of-paragraph fall back to the trailing edge of the preceding cluster
/// (`offset-1..offset`, right edge). The paragraph's `x_origin` + `block_offset`
/// shift the rect into node-local space. An empty cache returns the origin with a
/// nominal line height.
pub fn caret_rect_for(cached: &CachedText, pm_pos: u32) -> (f32, f32, f32) {
    let Some((slot, offset)) = locate_pm_pos(cached, pm_pos) else {
        return (0.0, 0.0, 0.0);
    };
    let paragraph = &cached.paragraphs[slot];
    let dx = cached.x_origins[slot];
    let dy = cached.block_offsets[slot];

    let leading =
        paragraph.get_rects_for_range(offset..offset + 1, RectHeightStyle::Max, RectWidthStyle::Tight);
    if let Some(tb) = leading.first() {
        let r = tb.rect;
        return (r.left + dx, r.top + dy, r.height());
    }

    if offset > 0 {
        let trailing = paragraph.get_rects_for_range(
            offset - 1..offset,
            RectHeightStyle::Max,
            RectWidthStyle::Tight,
        );
        if let Some(tb) = trailing.first() {
            let r = tb.rect;
            return (r.right + dx, r.top + dy, r.height());
        }
    }

    // Empty paragraph (no glyphs): caret at the paragraph origin with the line's
    // nominal height (font metrics), falling back to the paragraph's own height.
    let h = paragraph
        .get_line_metrics_at(0)
        .map(|m| m.height as f32)
        .unwrap_or_else(|| paragraph.height());
    (dx, dy, h)
}

/// range (node-level PM `from..to`) → selection rects, one per visible line
/// touched, node-local PAINT coords (`(x, y, w, h)`; the caller adds `v_offset`).
///
/// Normalizes `from`/`to`, then for each paragraph the range overlaps, intersects
/// the range with the paragraph's PM span, maps both ends to painted offsets, and
/// asks Skia for the per-line boxes (`RectHeightStyle::Max` → full line-box
/// height, so adjacent lines' selection bands meet). Each box is shifted by the
/// paragraph's `x_origin` + `block_offset`. A collapsed range (`from == to`)
/// returns no rects.
pub fn selection_rects_for(cached: &CachedText, from: u32, to: u32) -> Vec<(f32, f32, f32, f32)> {
    let (lo, hi) = if from <= to { (from, to) } else { (to, from) };
    let mut rects = Vec::new();
    if lo == hi {
        return rects;
    }
    for (slot, range) in cached.pm_ranges.iter().enumerate() {
        let para_start = range.pm_start;
        let para_end = range.pm_start + range.code_unit_len;
        // Intersect [lo, hi) with this paragraph's [para_start, para_end].
        let sel_lo = lo.max(para_start);
        let sel_hi = hi.min(para_end);
        if sel_lo >= sel_hi {
            continue;
        }
        let mut off_lo = match &range.source_to_painted {
            Some(map) => *map.get((sel_lo - para_start) as usize).unwrap_or(&0) as usize,
            None => (sel_lo - para_start) as usize,
        };
        let mut off_hi = match &range.source_to_painted {
            Some(map) => {
                *map.get((sel_hi - para_start) as usize)
                    .unwrap_or(&range.code_unit_len) as usize
            }
            None => (sel_hi - para_start) as usize,
        };
        // 9b.8 truncated-tail clamp: an ellipsized paragraph's painted text stops
        // at the last visible line — clamp both ends so a selection reaching into
        // the hidden tail bands to the visible trailing edge, not past the glyphs.
        if let Some(cap) = range.painted_code_unit_len {
            off_lo = off_lo.min(cap as usize);
            off_hi = off_hi.min(cap as usize);
        }
        if off_hi <= off_lo {
            continue;
        }
        let paragraph = &cached.paragraphs[slot];
        let dx = cached.x_origins[slot];
        let dy = cached.block_offsets[slot];
        let boxes = paragraph.get_rects_for_range(
            off_lo..off_hi,
            RectHeightStyle::Max,
            RectWidthStyle::Tight,
        );
        for tb in boxes {
            let r = tb.rect;
            rects.push((r.left + dx, r.top + dy, r.width(), r.height()));
        }
    }
    rects
}

/// node-local PAINT point `(x, y)` → nearest node-level PM position. Inverse of
/// `caret_rect_for`: the caller passes a point in the SAME node-local space
/// `caret_rect_for` returns (so it must subtract `v_offset` before calling).
///
/// Picks the paragraph whose block band the y falls in (clamped to the first /
/// last paragraph above / below the stack), subtracts the paragraph's
/// `x_origin` / `block_offset`, asks Skia for the glyph position at that local
/// coordinate (`get_glyph_position_at_coordinate`), then maps the painted offset
/// back to a SOURCE PM position via the inverse of the per-paragraph map (a
/// search, since the source→painted map isn't generally invertible 1:1 for
/// length changes — we pick the source offset whose painted offset is closest at
/// or below the hit). Identity when no transform.
pub fn pm_pos_at_point(cached: &CachedText, x: f32, y: f32) -> u32 {
    if cached.pm_ranges.is_empty() {
        return 0;
    }
    // Choose the paragraph whose [block_offset, block_offset + height) band
    // contains y; clamp to the first if above, the last if below.
    let mut slot = 0usize;
    for i in 0..cached.paragraphs.len() {
        let top = cached.block_offsets[i];
        if y >= top {
            slot = i;
        }
    }
    let paragraph = &cached.paragraphs[slot];
    let local_x = x - cached.x_origins[slot];
    let local_y = y - cached.block_offsets[slot];
    let pos = paragraph.get_glyph_position_at_coordinate(skia_safe::Point::new(local_x, local_y));
    let painted_offset = pos.position.max(0) as usize;
    let range = &cached.pm_ranges[slot];
    let src_offset = match &range.source_to_painted {
        None => painted_offset.min(range.code_unit_len as usize),
        Some(map) => {
            // Find the largest source offset whose painted offset is <= the hit.
            let mut best = 0usize;
            for (src, &painted) in map.iter().enumerate() {
                if (painted as usize) <= painted_offset {
                    best = src;
                } else {
                    break;
                }
            }
            best
        }
    };
    range.pm_start + src_offset as u32
}

/// Wire version of the layout snapshot (9b.8). Bumped from the implicit v1
/// (header-less) format when the per-run GLYPH-COMPLETE fields landed —
/// `decodeLayoutSnapshot` reads this byte first and fails fast on a mismatch, so
/// the Rust serializer and the TS decoder can never silently drift.
pub const LAYOUT_SNAPSHOT_VERSION: u8 = 2;

/// Serialize a GLYPH-COMPLETE layout snapshot for the read-back (9b.8). The
/// format is a versioned little-endian binary buffer `decodeLayoutSnapshot`
/// decodes into a TS `LayoutResult` for the caret/selection mappers. Beyond the
/// per-line geometry + per-run PM spans of v1, each run now carries the
/// glyph-level fields the mappers index BETWEEN glyphs:
///   * `glyphAdvances`  — cumulative trailing-edge x of each SOURCE code unit,
///     RUN-LOCAL (relative to the run's own left edge), so
///     `mapPMPosToLayout`/`screenPosToPMPos` position the caret mid-word, not
///     just at run boundaries.
///   * `graphemeToSourceCodeUnit` — the source code-unit offset of each step
///     (one step per source code unit → `[0, 1, 2, …]` run-local), so the caret
///     math indexes advances by source offset.
///   * `sourceText` — the run's slice of the SOURCE PM text (pre-textCase), for
///     `expandSelectionToWord`'s word-boundary scan.
///
/// One STEP per SOURCE code unit (not per grapheme): the TS helpers only require
/// `graphemeToSourceCodeUnit[i]` paired with `glyphAdvances[i]`, and per-code-unit
/// steps give the same caret precision while sidestepping a Rust grapheme
/// segmenter (and any drift from the TS `Intl.Segmenter`-based boundaries). An
/// astral source char's interior code unit maps to the cluster's painted edge
/// (its rect == the whole cluster's), so the caret never lands mid-surrogate.
///
/// Layout (all values little-endian; f32 are IEEE-754; strings are UTF-8):
/// ```text
///   u8   version (= LAYOUT_SNAPSHOT_VERSION)
///   u32  line_count
///   repeat line_count:
///     f32  block_start   (paragraph top, node-local; v_offset NOT folded in)
///     f32  baseline      (paragraph-local first-line baseline + block_start)
///     f32  height        (paragraph block height)
///     f32  x_origin      (paragraph inline origin: indent + list gutter)
///     u32  pm_start      (PM position of the paragraph's first code unit)
///     u32  pm_end        (PM position one past the paragraph's last code unit)
///     u32  run_count
///     repeat run_count:
///       u32  run_pm_start  (PM position of the run's first source code unit)
///       u32  run_pm_end    (PM position one past the run's last source code unit)
///       f32  x_offset      (run inline offset within the line, paragraph-local)
///       f32  width         (run measured inline advance, painted)
///       u32  source_text_len (UTF-8 byte length of `source_text`)
///       u8[source_text_len]  source_text bytes (pre-textCase run slice)
///       u32  step_count    (= source code-unit count of the run)
///       repeat step_count:
///         u32  source_code_unit  (run-local source offset of this step: 0,1,2,…)
///         f32  advance           (cumulative trailing-edge x, RUN-LOCAL)
/// ```
///
/// v1 SIMPLIFICATION (unchanged): ONE "line" per cached PARAGRAPH (not per
/// wrapped visual line). Per-paragraph runs are taken from the SOURCE spans
/// (their PM spans + measured widths), so a run's `x_offset`/`width` are the
/// painted run extents from `get_rects_for_range` over its painted code-unit
/// span.
pub fn serialize_layout_snapshot(cached: &CachedText, source: &TextData) -> Vec<u8> {
    let mut buf = Vec::new();
    buf.push(LAYOUT_SNAPSHOT_VERSION);
    let line_count = cached.paragraphs.len() as u32;
    buf.extend_from_slice(&line_count.to_le_bytes());
    for slot in 0..cached.paragraphs.len() {
        let paragraph = &cached.paragraphs[slot];
        let range = &cached.pm_ranges[slot];
        let block_start = cached.block_offsets[slot];
        let baseline_local = paragraph
            .get_line_metrics_at(0)
            .map(|m| m.baseline as f32)
            .unwrap_or(0.0);
        let height = paragraph.height();
        buf.extend_from_slice(&block_start.to_le_bytes());
        buf.extend_from_slice(&(block_start + baseline_local).to_le_bytes());
        buf.extend_from_slice(&height.to_le_bytes());
        buf.extend_from_slice(&cached.x_origins[slot].to_le_bytes());
        buf.extend_from_slice(&range.pm_start.to_le_bytes());
        buf.extend_from_slice(&(range.pm_start + range.code_unit_len).to_le_bytes());

        // Per-run PM spans + painted extents. The source paragraph aligned to
        // this slot is the cache-slot index (truncation only drops trailing
        // paragraphs, so slots line up 1:1 with the leading source paragraphs).
        let spans = source.paragraphs.get(slot).map(|p| &p.spans);
        let runs = spans.map(|s| s.as_slice()).unwrap_or(&[]);
        buf.extend_from_slice(&(runs.len() as u32).to_le_bytes());
        // Track the running painted code-unit cursor so each run's painted span
        // is measured against the laid-out paragraph.
        let mut painted_cursor = 0usize;
        for span in runs {
            let src_cu = span.text.encode_utf16().count();
            // The painted text + source→painted code-unit map for THIS run. The
            // map (`map[src_cu] = painted_cu`, length src_cu + 1) is run-local; it
            // lets us query the painted rect for any source-code-unit prefix even
            // when textCase changed length ('ß' → "SS").
            let (painted, run_map) = run_source_to_painted_map(&span.text, span.text_case);
            let painted_cu = painted.encode_utf16().count();
            let run_pm_start = span.pm_start;
            let run_pm_end = span.pm_start + src_cu as u32;
            // Painted extent of this run from the laid-out paragraph; `run_left`
            // anchors the RUN-LOCAL glyph advances.
            let (x_offset, width, run_left) = if painted_cu > 0 {
                let boxes = paragraph.get_rects_for_range(
                    painted_cursor..painted_cursor + painted_cu,
                    RectHeightStyle::Max,
                    RectWidthStyle::Tight,
                );
                match (boxes.first(), boxes.last()) {
                    (Some(first), Some(last)) => (
                        first.rect.left,
                        last.rect.right - first.rect.left,
                        first.rect.left,
                    ),
                    _ => (0.0, 0.0, 0.0),
                }
            } else {
                (0.0, 0.0, 0.0)
            };
            buf.extend_from_slice(&run_pm_start.to_le_bytes());
            buf.extend_from_slice(&run_pm_end.to_le_bytes());
            buf.extend_from_slice(&x_offset.to_le_bytes());
            buf.extend_from_slice(&width.to_le_bytes());

            // sourceText (pre-textCase) for the word-boundary scan.
            let src_bytes = span.text.as_bytes();
            buf.extend_from_slice(&(src_bytes.len() as u32).to_le_bytes());
            buf.extend_from_slice(src_bytes);

            // One step per SOURCE code unit: its run-local source offset + the
            // cumulative trailing-edge x of the painted glyphs it produced. The
            // step's painted prefix end is `run_map[src_cu + 1]`; query the rect
            // of `[painted_cursor, painted_cursor + that)` and take its right edge
            // minus `run_left` for a run-local advance.
            buf.extend_from_slice(&(src_cu as u32).to_le_bytes());
            for i in 0..src_cu {
                let painted_prefix = run_map.get(i + 1).copied().unwrap_or(painted_cu as u32) as usize;
                let advance = if painted_prefix > 0 {
                    let boxes = paragraph.get_rects_for_range(
                        painted_cursor..painted_cursor + painted_prefix,
                        RectHeightStyle::Max,
                        RectWidthStyle::Tight,
                    );
                    boxes.last().map(|b| b.rect.right - run_left).unwrap_or(0.0)
                } else {
                    0.0
                };
                buf.extend_from_slice(&(i as u32).to_le_bytes());
                buf.extend_from_slice(&advance.to_le_bytes());
            }

            painted_cursor += painted_cu;
        }
    }
    buf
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

/// Build a RUN-LOCAL source-code-unit → painted-code-unit map for one span's
/// text under `case` (9b.8 snapshot enrichment). Returns the painted string plus
/// `map` where `map[src_cu] = painted_cu` (length `src_code_units + 1`, so the
/// trailing offset one past the last source code unit maps to the painted end).
/// Identity when the transform preserves length. Mirrors `build_pm_range`'s
/// per-span accumulation but scoped to a single run (paragraph base offsets are
/// the caller's running `painted_cursor`).
fn run_source_to_painted_map(src: &str, case: TextCase) -> (String, Vec<u32>) {
    let (painted, char_map) = apply_text_case(src, case);
    // Painted code units contributed by each painted CHAR, paired with the
    // source CHAR index it derived from.
    let mut painted_cu_for_src_char: Vec<(usize, u32)> = Vec::new();
    for (out_char_idx, ch) in painted.chars().enumerate() {
        let src_char = char_map[out_char_idx];
        painted_cu_for_src_char.push((src_char as usize, ch.len_utf16() as u32));
    }
    let src_cu = src.encode_utf16().count();
    let mut map: Vec<u32> = Vec::with_capacity(src_cu + 1);
    let mut painted_cursor = 0u32;
    for (src_char_idx, src_ch) in src.chars().enumerate() {
        // Source code-unit boundary at the START of this source char.
        map.push(painted_cursor);
        // An astral source char's interior code unit maps to the same painted
        // cursor (the transform operates per char — no distinct painted position).
        for _extra in 1..src_ch.len_utf16() {
            map.push(painted_cursor);
        }
        for &(s, cu) in &painted_cu_for_src_char {
            if s == src_char_idx {
                painted_cursor += cu;
            }
        }
    }
    map.push(painted_cursor); // trailing (one past the last source code unit)
    (painted, map)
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
        // `span_to_text_style`). The case map (glyph→source-code-unit) drives the
        // caret read-back's source→painted offset mapping — C.1 builds it
        // per-paragraph in `build_pm_range` (it re-derives the same transform), so
        // we discard it here.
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
    fn effective_layout_box_uses_modifier_width_when_active() {
        // No active modifier → the committed box is used verbatim (fixed mode).
        assert_eq!(
            effective_layout_box(AutoResize::Fixed, (200.0, 80.0), None),
            (200.0, 80.0),
        );
        // Active resize modifier → its live width/height win over the committed box.
        assert_eq!(
            effective_layout_box(AutoResize::Fixed, (200.0, 80.0), Some((90.0, 50.0))),
            (90.0, 50.0),
        );
        // Auto-width hugs content regardless of modifier (lays out unbounded), so the
        // modifier width does NOT clamp wrapping — it only changes the box height.
        let (w, h) = effective_layout_box(AutoResize::AutoWidth, (200.0, 80.0), Some((90.0, 50.0)));
        assert_eq!(w, f32::MAX);
        assert_eq!(h, 50.0);
    }

    #[test]
    fn narrower_modifier_width_wraps_into_more_lines() {
        // Resizing a text box NARROWER must re-wrap the paragraph into MORE lines
        // live (the live-resize bug): the layout honors the active modifier width.
        let fonts = FontStore::with_bundled();
        let text = TextData {
            paragraphs: vec![paragraph(vec![span(
                "The quick brown fox jumps over the lazy dog",
                "inter-400-normal",
                20.0,
                0x000000FF,
            )])],
            ..Default::default()
        };

        // Committed (wide) box — derive the constraint with NO modifier.
        let (cw, ch) = effective_layout_box(AutoResize::Fixed, (400.0, 100.0), None);
        let wide = layout_text(&fonts, &text, cw, ch, 1, None);
        let wide_lines: usize = wide.paragraphs[0].get_line_metrics().len();

        // Active resize modifier shrinks the width — same node, same content.
        let (nw, nh) = effective_layout_box(AutoResize::Fixed, (400.0, 100.0), Some((120.0, 100.0)));
        let narrow = layout_text(&fonts, &text, nw, nh, 1, None);
        let narrow_lines: usize = narrow.paragraphs[0].get_line_metrics().len();

        assert!(
            narrow_lines > wide_lines,
            "narrow modifier ({nw}) should wrap into more lines than committed ({cw}): \
             narrow={narrow_lines} wide={wide_lines}",
        );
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
    fn text_extents_returns_content_width_and_total_height() {
        let fonts = FontStore::with_bundled();
        let text = TextData {
            paragraphs: vec![paragraph(vec![span(
                "The quick brown fox",
                "inter-400-normal",
                24.0,
                0x000000FF,
            )])],
            ..Default::default()
        };
        let cached = layout_text(&fonts, &text, 1000.0, f32::MAX, 1, None);
        let (w, h) = text_extents(&cached);
        assert_eq!(w, cached.content_width);
        assert_eq!(h, cached.total_height);
        // A laid-out non-empty single line has positive extents.
        assert!(w > 0.0);
        assert!(h > 0.0);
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

    // ─────────────────────── GEOMETRY READ-BACK (C.1) ──────────────────────

    /// Build a two-paragraph node where each span's `pm_start` follows PM's
    /// position model (position 0 inside `doc`; +1 to enter each paragraph block;
    /// text contributes `text.length`). Paragraph 1 = "Hello" (pm 1..6), close +1
    /// (pm 6), open next +1 → "World" at pm 7..12.
    fn two_paragraph_node() -> TextData {
        let mut p1 = span("Hello", "inter-400-normal", 24.0, 0x000000FF);
        p1.pm_start = 1;
        let mut p2 = span("World", "inter-400-normal", 24.0, 0x000000FF);
        p2.pm_start = 7;
        TextData {
            paragraphs: vec![paragraph(vec![p1]), paragraph(vec![p2])],
            ..Default::default()
        }
    }

    #[test]
    fn pm_ranges_track_each_paragraphs_pm_span() {
        let fonts = FontStore::with_bundled();
        let cached = layout_text(&fonts, &two_paragraph_node(), 1000.0, f32::MAX, 1, None);
        assert_eq!(cached.pm_ranges.len(), 2);
        assert_eq!(cached.pm_ranges[0].pm_start, 1);
        assert_eq!(cached.pm_ranges[0].code_unit_len, 5);
        assert_eq!(cached.pm_ranges[1].pm_start, 7);
        assert_eq!(cached.pm_ranges[1].code_unit_len, 5);
        // No textCase transform → identity mapping (no per-paragraph map).
        assert!(cached.pm_ranges[0].source_to_painted.is_none());
        assert!(cached.pm_ranges[1].source_to_painted.is_none());
    }

    #[test]
    fn caret_advances_within_and_across_paragraphs() {
        let fonts = FontStore::with_bundled();
        let cached = layout_text(&fonts, &two_paragraph_node(), 1000.0, f32::MAX, 1, None);
        // Within paragraph 1: caret advances left-to-right.
        let (x0, y0, h0) = caret_rect_for(&cached, 1); // before 'H'
        let (x1, _, _) = caret_rect_for(&cached, 2); // before 'e'
        assert!(x1 > x0, "caret should advance within a paragraph: {x0} -> {x1}");
        assert!(h0 > 0.0, "caret height should be positive");
        // Paragraph 2's caret sits BELOW paragraph 1 (stacked block offset).
        let (_, y_p2, _) = caret_rect_for(&cached, 7); // before 'W'
        assert!(y_p2 > y0, "second paragraph caret is below the first: {y0} -> {y_p2}");
        // The second paragraph's first-char y matches its block offset region.
        assert!(y_p2 >= cached.block_offsets[1] - 1.0);
    }

    #[test]
    fn caret_at_paragraph_boundary_prefers_the_following_paragraph() {
        let fonts = FontStore::with_bundled();
        let cached = layout_text(&fonts, &two_paragraph_node(), 1000.0, f32::MAX, 1, None);
        // pm 7 is the start of paragraph 2 — the caret lands on paragraph 2's
        // leading edge, not paragraph 1's trailing edge (different y).
        let (_, y_p1_end, _) = caret_rect_for(&cached, 6); // end of paragraph 1
        let (_, y_p2_start, _) = caret_rect_for(&cached, 7); // start of paragraph 2
        assert!(y_p2_start > y_p1_end, "boundary yields to the next line");
    }

    #[test]
    fn selection_spans_lines_across_paragraphs() {
        let fonts = FontStore::with_bundled();
        let cached = layout_text(&fonts, &two_paragraph_node(), 1000.0, f32::MAX, 1, None);
        // Select from inside paragraph 1 (pm 3) through inside paragraph 2 (pm 9).
        let rects = selection_rects_for(&cached, 3, 9);
        assert!(rects.len() >= 2, "selection touches both paragraphs: {rects:?}");
        // Rects on different lines have different y (one per paragraph here).
        let ys: Vec<f32> = rects.iter().map(|r| r.1).collect();
        assert!(
            ys.windows(2).any(|w| (w[0] - w[1]).abs() > 0.5),
            "selection rects span more than one line: {ys:?}"
        );
        // Every rect has positive extent.
        assert!(rects.iter().all(|r| r.2 > 0.0 && r.3 > 0.0));
    }

    #[test]
    fn collapsed_selection_yields_no_rects() {
        let fonts = FontStore::with_bundled();
        let cached = layout_text(&fonts, &two_paragraph_node(), 1000.0, f32::MAX, 1, None);
        assert!(selection_rects_for(&cached, 4, 4).is_empty());
    }

    #[test]
    fn point_to_pos_round_trips_against_caret_rect() {
        let fonts = FontStore::with_bundled();
        let cached = layout_text(&fonts, &two_paragraph_node(), 1000.0, f32::MAX, 1, None);
        // For several PM positions, the caret rect's point maps back to the pos.
        for pm in [1u32, 2, 3, 4, 7, 8, 9] {
            let (x, y, h) = caret_rect_for(&cached, pm);
            // Probe slightly to the RIGHT of the caret + mid-height so we land
            // squarely inside the following glyph's cell, not on the boundary.
            let probe_x = x + 1.0;
            let probe_y = y + h * 0.5;
            let got = pm_pos_at_point(&cached, probe_x, probe_y);
            assert_eq!(got, pm, "point round-trip for pm {pm}: got {got}");
        }
    }

    #[test]
    fn point_above_first_line_clamps_to_first_paragraph() {
        let fonts = FontStore::with_bundled();
        let cached = layout_text(&fonts, &two_paragraph_node(), 1000.0, f32::MAX, 1, None);
        // A point well above the text resolves into paragraph 1 (pm 1..6).
        let pos = pm_pos_at_point(&cached, 0.0, -100.0);
        assert!((1..=6).contains(&pos), "clamped into paragraph 1: {pos}");
    }

    #[test]
    fn caret_maps_through_upper_textcase_length_change() {
        // 'ß' → "SS" under UPPER: source 1 code unit, painted 2. The source→painted
        // map must let the caret land correctly past the transformed run.
        let fonts = FontStore::with_bundled();
        let mut s = span("aßb", "inter-400-normal", 24.0, 0x000000FF);
        s.pm_start = 1;
        s.text_case = TextCase::Upper;
        let text = TextData {
            paragraphs: vec![paragraph(vec![s])],
            ..Default::default()
        };
        let cached = layout_text(&fonts, &text, 1000.0, f32::MAX, 1, None);
        // A length-changing transform builds the per-paragraph source→painted map.
        let range = &cached.pm_ranges[0];
        assert_eq!(range.code_unit_len, 3, "source is 3 code units: a ß b");
        let map = range.source_to_painted.as_ref().expect("transform map");
        // source offsets: 0(a) 1(ß) 2(b) 3(end) → painted: 0 1 3 4 ('A' 'SS' 'B').
        assert_eq!(map, &vec![0, 1, 3, 4]);
        // Caret before 'b' (source pm 3) must sit AFTER the painted "SS" (2 units).
        let (x_before_ss, _, _) = caret_rect_for(&cached, 2); // before ß → after 'A'
        let (x_before_b, _, _) = caret_rect_for(&cached, 3); // before b → after "SS"
        assert!(
            x_before_b > x_before_ss,
            "caret advances across the 2-unit painted 'SS': {x_before_ss} -> {x_before_b}"
        );
    }

    #[test]
    fn snapshot_serializes_per_paragraph_lines_and_runs() {
        let fonts = FontStore::with_bundled();
        let text = two_paragraph_node();
        let cached = layout_text(&fonts, &text, 1000.0, f32::MAX, 1, None);
        let buf = serialize_layout_snapshot(&cached, &text);
        // Header: version byte then line_count == 2.
        assert_eq!(buf[0], LAYOUT_SNAPSHOT_VERSION);
        let line_count = u32::from_le_bytes(buf[1..5].try_into().unwrap());
        assert_eq!(line_count, 2);
        // First line: read block_start, baseline, height, x_origin, pm_start,
        // pm_end, run_count (offset starts after the version byte).
        let mut off = 5usize;
        let read_f32 = |b: &[u8], o: usize| f32::from_le_bytes(b[o..o + 4].try_into().unwrap());
        let read_u32 = |b: &[u8], o: usize| u32::from_le_bytes(b[o..o + 4].try_into().unwrap());
        let block_start = read_f32(&buf, off);
        let baseline = read_f32(&buf, off + 4);
        let height = read_f32(&buf, off + 8);
        let _x_origin = read_f32(&buf, off + 12);
        let pm_start = read_u32(&buf, off + 16);
        let pm_end = read_u32(&buf, off + 20);
        let run_count = read_u32(&buf, off + 24);
        assert_eq!(block_start, 0.0, "first paragraph at the top");
        assert!(baseline > 0.0 && height > 0.0);
        assert_eq!(pm_start, 1);
        assert_eq!(pm_end, 6);
        assert_eq!(run_count, 1);
        off += 28;
        // First (only) run of line 0: pm 1..6, positive width.
        let run_pm_start = read_u32(&buf, off);
        let run_pm_end = read_u32(&buf, off + 4);
        let _x_offset = read_f32(&buf, off + 8);
        let width = read_f32(&buf, off + 12);
        assert_eq!(run_pm_start, 1);
        assert_eq!(run_pm_end, 6);
        assert!(width > 0.0, "run has a measured width");
        off += 16;
        // sourceText: "Hello" (5 bytes, pre-textCase).
        let src_len = read_u32(&buf, off) as usize;
        off += 4;
        assert_eq!(src_len, 5);
        assert_eq!(&buf[off..off + src_len], b"Hello");
        off += src_len;
        // step_count == source code units == 5; advances strictly increasing,
        // run-local (relative to the run's own left edge, first ~ width of 'H').
        let step_count = read_u32(&buf, off) as usize;
        off += 4;
        assert_eq!(step_count, 5);
        let mut prev_advance = 0.0_f32;
        for i in 0..step_count {
            let src_cu = read_u32(&buf, off);
            let advance = read_f32(&buf, off + 4);
            off += 8;
            assert_eq!(src_cu, i as u32, "step source offset is its index");
            assert!(
                advance > prev_advance,
                "glyph advances increase: {prev_advance} -> {advance}"
            );
            prev_advance = advance;
        }
        // The last step's advance ≈ the run width (cumulative trailing edge).
        assert!((prev_advance - width).abs() < 0.5);
    }

    #[test]
    fn snapshot_advances_position_caret_mid_word() {
        // The glyph-complete snapshot must let a caret land BETWEEN glyphs of a
        // word — the precision the editor needs after the flip. We decode the
        // run's advances and check the mid-word offset matches what the discrete
        // `caret_rect_for` query reports for the same PM position (same SkParagraph
        // layout, so they must agree within sub-pixel).
        let fonts = FontStore::with_bundled();
        let mut s = span("Hello", "inter-400-normal", 24.0, 0x000000FF);
        s.pm_start = 1;
        let text = TextData {
            paragraphs: vec![paragraph(vec![s])],
            ..Default::default()
        };
        let cached = layout_text(&fonts, &text, 1000.0, f32::MAX, 1, None);
        let buf = serialize_layout_snapshot(&cached, &text);

        // Walk to the run's advances (header + line header + run header + source).
        let read_f32 = |b: &[u8], o: usize| f32::from_le_bytes(b[o..o + 4].try_into().unwrap());
        let read_u32 = |b: &[u8], o: usize| u32::from_le_bytes(b[o..o + 4].try_into().unwrap());
        let mut off = 5usize + 24 + 4; // version+count, line geom, run_count
        off += 16; // run pm_start/pm_end/x_offset/width
        let x_offset = read_f32(&buf, off - 8);
        let src_len = read_u32(&buf, off) as usize;
        off += 4 + src_len;
        let step_count = read_u32(&buf, off) as usize;
        off += 4;
        let mut advances = Vec::with_capacity(step_count);
        for _ in 0..step_count {
            advances.push(read_f32(&buf, off + 4));
            off += 8;
        }

        // Caret before 'l' (the 3rd char, pm 3 → run-local source offset 2): the
        // run-local x is advances[2 - 1] (trailing edge of source unit 1, 'e').
        // The discrete caret query for pm 3 reports the same paragraph-local x.
        let mid_local = x_offset + advances[1];
        let (caret_x, _, _) = caret_rect_for(&cached, 3);
        assert!(
            (mid_local - caret_x).abs() < 0.5,
            "snapshot advance positions caret mid-word: {mid_local} vs query {caret_x}"
        );
    }

    #[test]
    fn snapshot_advances_track_multi_run_line() {
        // Two runs on one paragraph (regular + bold). The second run's advances
        // are RUN-LOCAL (start near 0), and the second run's x_offset accounts for
        // the first run's width — so a caret across the run boundary is precise.
        let fonts = FontStore::with_bundled();
        let mut r0 = span("Hello ", "inter-400-normal", 24.0, 0x000000FF);
        r0.pm_start = 1;
        let mut r1 = span("World", "inter-700-normal", 24.0, 0x000000FF);
        r1.pm_start = 7;
        r1.font_weight = 700;
        let text = TextData {
            paragraphs: vec![paragraph(vec![r0, r1])],
            ..Default::default()
        };
        let cached = layout_text(&fonts, &text, 1000.0, f32::MAX, 1, None);
        let buf = serialize_layout_snapshot(&cached, &text);

        let read_f32 = |b: &[u8], o: usize| f32::from_le_bytes(b[o..o + 4].try_into().unwrap());
        let read_u32 = |b: &[u8], o: usize| u32::from_le_bytes(b[o..o + 4].try_into().unwrap());
        // Skip version + line_count + line geom (24) → run_count.
        let mut off = 5usize + 24;
        let run_count = read_u32(&buf, off);
        off += 4;
        assert_eq!(run_count, 2);
        // Run 0.
        let r0_x_offset = read_f32(&buf, off + 8);
        let r0_width = read_f32(&buf, off + 12);
        off += 16;
        let r0_src_len = read_u32(&buf, off) as usize;
        off += 4 + r0_src_len;
        let r0_steps = read_u32(&buf, off) as usize;
        off += 4 + r0_steps * 8;
        assert!(r0_x_offset.abs() < 0.5, "first run starts at the line left");
        // Run 1: x_offset ≈ run 0's right edge; its advances are run-local.
        let r1_x_offset = read_f32(&buf, off + 8);
        off += 16;
        let r1_src_len = read_u32(&buf, off) as usize;
        assert_eq!(&buf[off + 4..off + 4 + r1_src_len], b"World");
        off += 4 + r1_src_len;
        let r1_steps = read_u32(&buf, off) as usize;
        off += 4;
        let first_advance = read_f32(&buf, off + 4);
        assert!(
            r1_x_offset >= r0_x_offset + r0_width - 0.5,
            "second run is offset past the first: {r1_x_offset} vs {}",
            r0_x_offset + r0_width
        );
        assert!(r1_steps == 5 && first_advance > 0.0, "run-local advances start near 0");
        // Caret at the run boundary (pm 7, start of "World"): the snapshot places
        // it at run1.x_offset, matching the discrete query.
        let (caret_x, _, _) = caret_rect_for(&cached, 7);
        assert!(
            (r1_x_offset - caret_x).abs() < 1.0,
            "run-boundary caret matches: snapshot {r1_x_offset} vs query {caret_x}"
        );
    }

    #[test]
    fn truncated_tail_caret_clamps_to_visible_edge() {
        // A single-line-budget ellipsized paragraph: a caret PM pos in the HIDDEN
        // tail must clamp to the visible trailing edge (not index past the painted
        // glyphs → empty rect / NaN). With max_lines = 1 the wrapped text past the
        // first visible line is ellipsized away.
        let fonts = FontStore::with_bundled();
        let mut s = span(
            "The quick brown fox jumps over the lazy dog again and again",
            "inter-400-normal",
            24.0,
            0x000000FF,
        );
        s.pm_start = 1;
        let text = TextData {
            paragraphs: vec![paragraph(vec![s])],
            truncation: TextTruncation::Ending,
            max_lines: Some(1),
            ..Default::default()
        };
        // Narrow box forces wrapping; box height irrelevant (max_lines caps it).
        let cached = layout_text(&fonts, &text, 160.0, f32::MAX, 1, None);
        // The paragraph was ellipsized → a painted cap is recorded.
        let cap = cached.pm_ranges[0]
            .painted_code_unit_len
            .expect("ellipsized paragraph records a painted cap");
        assert!(cap > 0, "painted cap is positive");

        // A caret deep in the hidden tail (near the source end) resolves to a
        // finite rect on the first visible line, at-or-before the visible edge.
        let (x_edge, _, _) = caret_rect_for(&cached, cached.pm_ranges[0].pm_start + cap);
        let tail_pos = cached.pm_ranges[0].pm_start + cached.pm_ranges[0].code_unit_len;
        let (x_tail, y_tail, h_tail) = caret_rect_for(&cached, tail_pos);
        assert!(x_tail.is_finite() && y_tail.is_finite() && h_tail.is_finite());
        assert!(
            x_tail <= x_edge + 0.5,
            "hidden-tail caret clamps to the visible edge: tail {x_tail} <= edge {x_edge}"
        );
        // A selection reaching into the hidden tail still yields finite rects.
        let rects = selection_rects_for(&cached, cached.pm_ranges[0].pm_start, tail_pos);
        assert!(!rects.is_empty(), "selection into the tail still bands the visible text");
        assert!(rects.iter().all(|r| r.0.is_finite() && r.2.is_finite()));
    }

    // ───────────── NUMERIC-FONT-ID PUSH PATH (9b.6) ─────────────
    //
    // The flip bug: the TS serializer writes each span's font as a NUMERIC id
    // (`fontIdFor` → 1, 2, …), so a wire span resolves its family to the alias
    // `{id}-{weight}-{style}` (see `apply_delta_v2::font_alias`). The font push
    // registers Inter's bytes via `register_font(id, bytes, weight, style)`,
    // which keys the face under the SAME alias. These tests prove a span carrying
    // the numeric alias resolves to the REAL Inter face (not the fallback), so
    // real document text renders as Inter once the push lands.

    /// The canonical run→alias the wire span resolves to AND `register_font`
    /// keys on — `{id}-{weight}-{style}`, kept in lockstep with the three Rust
    /// copies + the TS `fontAlias`.
    fn numeric_alias(id: u32, weight: u32, italic: bool) -> String {
        format!("{id}-{weight}-{}", if italic { "italic" } else { "normal" })
    }

    #[test]
    fn font_pushed_under_numeric_id_renders_as_real_inter() {
        // Push Inter under the SERIALIZER's numeric id (id=7) — what the bootstrap
        // font-push does via `register_font(7, inter_bytes, 400, normal)`. The wire
        // span carries `font_id=7` → family alias "7-400-normal".
        use crate::text::fonts::FontFlags;
        let inter = include_bytes!("../text/text_fonts/Inter-Regular.ttf");

        let mut pushed = FontStore::new();
        let alias = numeric_alias(7, 400, false);
        assert!(
            pushed.register(inter, &alias, FontFlags::default()),
            "numeric-id Inter registration must decode"
        );

        // A span carrying the numeric alias (id=7) lays out with positive width:
        // the face resolved + shaped glyphs.
        let text = TextData {
            paragraphs: vec![paragraph(vec![span(
                "The quick brown fox",
                &alias,
                24.0,
                0x000000FF,
            )])],
            ..Default::default()
        };
        let cached = layout_text(&pushed, &text, 1000.0, f32::MAX, 1, None);
        let (w, _h) = text_extents(&cached);
        assert!(w > 0.0, "numeric-id Inter must shape glyphs");

        // CROSS-CHECK: the numeric-aliased face IS Inter — its content width
        // matches the SAME text laid out against the bundled literal-alias Inter
        // (same bytes → same face → identical metrics). A fallback/tofu face
        // would measure differently.
        let bundled = FontStore::with_bundled();
        let bundled_text = TextData {
            paragraphs: vec![paragraph(vec![span(
                "The quick brown fox",
                "inter-400-normal",
                24.0,
                0x000000FF,
            )])],
            ..Default::default()
        };
        let bundled_cached = layout_text(&bundled, &bundled_text, 1000.0, f32::MAX, 1, None);
        let (bw, _bh) = text_extents(&bundled_cached);
        assert!(
            (w - bw).abs() < 0.5,
            "numeric-id face must be Inter (width {w} vs bundled Inter {bw})"
        );
    }

    #[test]
    fn span_weight_and_style_select_the_matching_numeric_face() {
        // Each (weight, style) slot pushes under its own numeric alias. The span's
        // weight/style build the alias it resolves to — proving the push must use
        // the face whose weight/style match the id's tuple (the cross-check the TS
        // round-trip test asserts on the write side).
        use crate::text::fonts::FontFlags;
        let inter = include_bytes!("../text/text_fonts/Inter-Regular.ttf");

        let mut fonts = FontStore::new();
        // The four bundled slots, registered under the numeric scheme (ids the
        // serializer would assign to Inter's four tuples).
        for (id, weight, italic) in [
            (1u32, 400u32, false),
            (2, 700, false),
            (3, 400, true),
            (4, 700, true),
        ] {
            let alias = numeric_alias(id, weight, italic);
            assert!(fonts.register(inter, &alias, FontFlags::default()));
            assert!(fonts.uses_family(&alias));
        }

        // A bold-italic span (id=4) resolves its own numeric alias, not another
        // slot's — `span_to_text_style` puts the run's own family first.
        let mut s = span("Bold italic", &numeric_alias(4, 700, true), 22.0, 0x000000FF);
        s.font_weight = 700;
        s.italic = true;
        let style = span_to_text_style(&fonts, &s);
        let fams = style.font_families();
        let families: Vec<&str> = fams.iter().collect();
        assert_eq!(families.first(), Some(&"4-700-italic"));
    }
}
