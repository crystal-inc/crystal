//! Production text painting (phase 5, B.1): the SPEED MECHANISM.
//!
//! The hard invariant of this module is the LAYOUT-vs-PAINT split:
//!
//!   * `layout_text(...)` is EXPENSIVE: it builds + lays out one `SkParagraph`
//!     per logical paragraph (HarfBuzz shaping + ICU line breaking). It runs in
//!     the `render()` PRE-PASS, ONCE per node, only when that node's cache is
//!     missing or stale (its content version or its layout box width changed).
//!     The result is a `CachedText` keyed by node id in the render-side cache.
//!
//!   * `paint_text(...)` is CHEAP and runs PER DIRTY TILE. It ONLY calls
//!     `paragraph.paint()` on the already-laid-out paragraphs (reusing cached
//!     glyph blobs). It NEVER lays out. The tile clip discards off-tile parts.
//!
//! This split is what keeps text fast: shaping is paid once, painting is paid
//! per tile but is just a blob blit. Getting this split right is foundational:
//! every later Part-B task builds on it.
//!
//! TWIN INVARIANT: the cached `Paragraph` is a Skia handle, so `CachedText`
//! lives in the render-side cache (`RenderState.text_layout`),
//! NEVER in `scene/` (the scene mirror stays Skia-free).

use skia_safe::{textlayout::Paragraph, Color};

use crate::scene::paint_data::StrokePosition;
use crate::text::doc::{TextData, TextParagraph};

mod fills;
mod fractional;
pub use fills::{
    prepare_text_paints, release_text_paints, release_text_paints_for_image,
    text_paints_need_refresh, text_paints_ready,
};
mod ink;
mod layout;
mod lists;
mod measurement;
mod metrics;
mod outlines;
mod paint;
mod readback;
mod runs;
mod snapshot;
mod style;
mod textcase;
mod wrapping;

#[cfg(test)]
mod tests;

pub use ink::{text_paint_extent, text_vertical_offset, InkBounds};
pub use layout::{effective_layout_box, layout_text, layout_width};
pub(crate) use layout::{
    text_layout_working_bytes, TextLayoutWorkingBytesCursor, TextLayoutWorkingBytesStep,
};
pub use measurement::TextMeasurementStore;
pub use metrics::{
    encode_text_layout_metrics, measure_text_layout, measure_text_layout_payload,
    outline_text_layout_payload, snapshot_text_layout_payload, FirstLineMetrics,
    TextLayoutMeasurementError, TextLayoutMetrics, MAX_EXPORT_TEXT_OUTLINE_BYTES,
    MAX_SYNC_TEXT_MEASUREMENT_BYTES, TEXT_LAYOUT_METRICS_BYTES, TEXT_LAYOUT_METRICS_VERSION,
};
pub use outlines::{encode_text_outlines, text_outlines, TextOutline, TEXT_OUTLINES_VERSION};
pub use paint::{paint_text, paint_text_shadows};
pub use readback::{caret_rect_for, pm_pos_at_point, selection_rects_for};
pub use runs::{paragraph_text, positioned_runs, PositionedRun};
pub use snapshot::{serialize_layout_snapshot, LAYOUT_SNAPSHOT_VERSION};
pub use textcase::apply_text_case;

/// CP-D: a STABLE digest of a characters-override string, the second half of the
/// per-node override-layout cache key `(node_id, text_hash)`. Computed identically
/// in the render PRE-PASS (which bakes the override layout) and the paint walk
/// (which looks it up from `OverrideContext::resolve_text`), so the two can never
/// drift: a mismatch would be a silent cache miss (base text painted instead of
/// the override). Two instances overriding the SAME text node with the SAME string
/// therefore SHARE one override layout.
pub fn override_text_hash(s: &str) -> u64 {
    use std::hash::{Hash, Hasher};
    let mut h = std::collections::hash_map::DefaultHasher::new();
    s.hash(&mut h);
    h.finish()
}

/// Stable key for an effective text occurrence. Text content alone is not a
/// layout identity: instance overrides can change the wrapping box or glyph
/// stroke without changing `characters`. The pre-pass and paint walk both use
/// this key, so geometry-only occurrences cannot accidentally reuse base text.
#[derive(Clone, Copy, Debug, Eq, Hash, PartialEq)]
pub enum OccurrenceComponentValuesSource {
    Shape { owner: u32 },
    Record { owner: u32, record: u32 },
}

#[derive(Clone, Copy, Debug, Eq, Hash, PartialEq)]
pub enum OccurrenceTextSource {
    Base {
        node: u32,
    },
    Normalized {
        owner: u32,
        record: u32,
    },
    Component {
        values: OccurrenceComponentValuesSource,
        definition: u32,
    },
}

impl OccurrenceTextSource {
    pub(crate) fn owner(self) -> u32 {
        match self {
            Self::Base { node } => node,
            Self::Normalized { owner, .. } => owner,
            Self::Component {
                values:
                    OccurrenceComponentValuesSource::Shape { owner }
                    | OccurrenceComponentValuesSource::Record { owner, .. },
                ..
            } => owner,
        }
    }

    /// Both stamps share a monotonic source clock. Any relevant mutation is newer
    /// than BOTH prior stamps, so max is an exact dependency revision, not a hash.
    /// A pinned export uses its immutable pin for both dependencies.
    pub(crate) fn revision(
        self,
        pool: &dyn crate::scene::shapes_pool::ShapeSource,
        node: u32,
    ) -> u64 {
        pool.text_version(node).max(pool.text_version(self.owner()))
    }
}

/// Collision-safe identity of one effective text layout. The input revision and
/// source location identify the exact authored payload; geometry and stroke are
/// represented by their wire bits rather than a digest.
#[derive(Clone, Copy, Debug, Eq, Hash, PartialEq)]
pub struct OccurrenceTextLayoutKey {
    pub revision: u64,
    pub source: OccurrenceTextSource,
    pub box_w: u32,
    pub box_h: u32,
    pub paint_box_w: u32,
    pub paint_box_h: u32,
    pub stroke: Option<(u32, u32, u8)>,
}

impl OccurrenceTextLayoutKey {
    pub(crate) fn for_occurrence(
        pool: &dyn crate::scene::shapes_pool::ShapeSource,
        node: u32,
        source: OccurrenceTextSource,
        text: &crate::text::doc::TextData,
        size: (f32, f32),
        stroke: Option<TextStroke>,
    ) -> Self {
        let (width, height) = effective_layout_box(text.auto_resize, size, None);
        Self::new(source.revision(pool, node), source, width, height, stroke)
            .with_paint_box(size.0, size.1)
    }

    pub(crate) fn inputs_current(
        &self,
        pool: &dyn crate::scene::shapes_pool::ShapeSource,
        node: u32,
    ) -> bool {
        pool.get(node).is_some()
            && pool.get(self.source.owner()).is_some()
            && self.revision == self.source.revision(pool, node)
    }

    pub fn new(
        revision: u64,
        source: OccurrenceTextSource,
        box_w: f32,
        box_h: f32,
        stroke: Option<TextStroke>,
    ) -> Self {
        let stroke = stroke.map(|stroke| {
            let position = match stroke.position {
                StrokePosition::Center => 0,
                StrokePosition::Inside => 1,
                StrokePosition::Outside => 2,
            };
            (stroke.width.to_bits(), stroke.color, position)
        });
        Self {
            revision,
            source,
            box_w: box_w.to_bits(),
            box_h: box_h.to_bits(),
            paint_box_w: box_w.to_bits(),
            paint_box_h: box_h.to_bits(),
            stroke,
        }
    }

    pub fn with_paint_box(mut self, width: f32, height: f32) -> Self {
        self.paint_box_w = width.to_bits();
        self.paint_box_h = height.to_bits();
        self
    }
}

pub(crate) enum TextStrokeSelectionStep {
    Inspected,
    Complete(Option<TextStroke>),
}

pub(crate) struct TextStrokeSelectionCursor {
    index: usize,
    selected: Option<TextStroke>,
    complete: bool,
}

impl TextStrokeSelectionCursor {
    pub(crate) fn new() -> Self {
        Self {
            index: 0,
            selected: None,
            complete: false,
        }
    }

    pub(crate) fn advance(
        &mut self,
        strokes: &[crate::scene::paint_data::Stroke],
    ) -> TextStrokeSelectionStep {
        use crate::scene::paint_data::Paint;
        if self.complete {
            return TextStrokeSelectionStep::Complete(self.selected);
        }
        let Some(stroke) = strokes.get(self.index) else {
            self.complete = true;
            return TextStrokeSelectionStep::Complete(self.selected);
        };
        self.index += 1;
        if stroke.visible && stroke.width > 0.0 {
            self.selected = match &stroke.paint {
                Paint::Solid { rgba } => Some(TextStroke {
                    width: stroke.width,
                    color: *rgba,
                    position: stroke.position,
                }),
                _ => None,
            };
            self.complete = true;
        }
        TextStrokeSelectionStep::Inspected
    }
}

pub fn text_stroke(strokes: &[crate::scene::paint_data::Stroke]) -> Option<TextStroke> {
    let mut cursor = TextStrokeSelectionCursor::new();
    loop {
        match cursor.advance(strokes) {
            TextStrokeSelectionStep::Inspected => {}
            TextStrokeSelectionStep::Complete(stroke) => return stroke,
        }
    }
}

/// CP-D: build the override `TextData` a characters-overridden text node lays out
/// as: the `override_str` as ONE run in the node's BASE STYLE (the node's own first
/// paragraph's first span: font / size / weight / color / spacing / decoration),
/// keeping the node's container attrs (auto-resize / vertical-align / truncation /
/// max-lines) and its first paragraph's block attrs (align / list / indent). This is
/// the mainstream tool's TEXT-property semantic: the override replaces the WHOLE content, collapsing
/// to one styled run. Returns `None` for a node with no paragraph/span (nothing to
/// take a base style from): the walk then skips the override gracefully (renders the
/// base / nothing), never panics.
pub fn override_text_data(base: &TextData, override_str: &str) -> Option<TextData> {
    let first_para = base.paragraphs.first()?;
    let first_span = first_para.spans.first()?;
    let mut span = first_span.clone();
    span.text = override_str.to_string();
    span.pm_start = 0;
    let para = TextParagraph {
        align: first_para.align,
        list_style: first_para.list_style,
        paragraph_spacing: first_para.paragraph_spacing,
        paragraph_indent: first_para.paragraph_indent,
        list_level: first_para.list_level,
        wrap_strategy: first_para.wrap_strategy,
        spans: vec![span],
    };
    Some(TextData {
        auto_resize: base.auto_resize,
        vertical_align: base.vertical_align,
        truncation: base.truncation,
        max_lines: base.max_lines,
        paragraphs: vec![para],
    })
}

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

/// A list marker prepared with its body paragraph. Paint only replays this
/// paragraph; both handles share the same input validity and retention budget.
pub struct ListPrefix {
    pub paragraph: Paragraph,
    text: String,
    /// Paragraph-local origin inside the indent gutter, aligned to the body baseline.
    pub x: f32,
    pub y: f32,
}

/// One self-painted underline segment for decision D5: a run that carries an
/// explicit `decoration_offset`. SkParagraph has no underline-offset control, so
/// for these runs we SUPPRESS Skia's underline and draw it ourselves at the
/// requested offset. The geometry is computed ONCE in `layout_text` (from the
/// run's painted rects) and only blitted as a thin rect in `paint_text`: the
/// layout-vs-paint split holds (no `get_rects_for_range` in the paint path).
/// Coordinates are PARAGRAPH-LOCAL: x0/x1 along the inline axis, `baseline_y`
/// the run's baseline within the paragraph; `paint_text` adds the node origin +
/// the paragraph's block offset. Common case (no offset) leaves the vec empty.
pub struct DecorationOverlay {
    /// Index of the owning paragraph in `CachedText.paragraphs`.
    pub paragraph: usize,
    /// Index of the span carrying the underline in that paragraph.
    pub span: usize,
    pub x0: f32,
    pub x1: f32,
    /// Run baseline (paragraph-local y); the line sits at `baseline_y + offset`.
    pub baseline_y: f32,
    pub offset: f32,
    pub thickness: f32,
    /// Premultiplied-source ARGB color for the line.
    pub color: Color,
    inherited_span: Option<usize>,
    fill_paints: Option<Vec<skia_safe::Paint>>,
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
/// visible line, BEFORE the source end, so a read-back query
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
/// `None` (identity: the common case, no per-paragraph allocation).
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
    /// Matches the node's text-input change stamp (`ShapesPool::version_of`). The
    /// pre-pass re-lays out when the live version diverges from this.
    pub version: u64,
    /// The constraint width the paragraphs were laid out at. A change to the
    /// node's box width forces a re-layout (wrapping depends on it).
    pub box_w: f32,
    /// The box HEIGHT the paragraphs were laid out at (B.8). Only consulted for
    /// `Ending` truncation (the height-fit line budget depends on it), but stored
    /// unconditionally so the pre-pass can key staleness on it: a box-height
    /// change re-lays-out a truncated node. Holds the effective box height
    /// (committed `s.h`, or the live modifier height during a resize gesture),
    /// not a sentinel.
    pub box_h: f32,
    /// One laid-out paragraph per logical paragraph, in document order.
    pub paragraphs: Vec<Paragraph>,
    fill_layers: Vec<Vec<fills::FillParagraph>>,
    fill_paint_key: Option<fills::FillPaintKey>,
    fill_paint_simple: bool,
    fill_decorations: Vec<fills::FillDecoration>,
    fill_prefixes: Vec<Vec<Paragraph>>,
    /// Optional exact fractional line replay; owned and invalidated with this layout.
    fractional_paragraphs: Vec<Option<fractional::FractionalParagraph>>,
    fractional_stroke_paragraphs: Vec<Option<fractional::FractionalParagraph>>,
    /// STROKE paragraphs (the single v1 stroke). When the node carries a visible
    /// stroke, this is a SECOND laid-out set identical to `paragraphs` except each
    /// run's `TextStyle` foreground is a stroked `SkPaint`.
    /// Laid out at the SAME box width so glyph positions match `paragraphs`
    /// exactly. The stroke width baked in is `width` for center and `2×width` for
    /// inside/outside (the doubled band is masked by the fill; see `paint_text`).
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
    /// intrinsic geometry consume this.
    pub total_height: f32,
    /// Max intrinsic (unwrapped) content width across all paragraphs: the width
    /// the laid-out content actually occupies. Drives auto-width box sizing.
    pub content_width: f32,
    /// Self-painted underline segments for D5 offset runs (empty in the common
    /// no-offset case; those runs use Skia's native decoration instead).
    pub decoration_overlays: Vec<DecorationOverlay>,
    /// WHERE THIS NODE'S MARKS LAND: glyph ink unioned with the bands authored
    /// decorations paint, node-local, measured from the LAYOUT ORIGIN (before
    /// the vertical-align shift). `None` when nothing with area is painted
    /// (empty or whitespace-only text).
    ///
    /// Computed ONCE here, at layout time, because paragraph glyph visits and
    /// `get_rects_for_range` are pre-pass primitives: the paint walk, the tile
    /// indexer and the export framing all read it and none of them may lay out.
    /// Free to be negative and to exceed the box: legal overhang belongs outside
    /// the logical node (spec invariant 3) and this is what stops it being
    /// clipped there (invariant 4).
    pub paint_ink: Option<InkBounds>,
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
    /// Only a live frame shares bounds across calls. Exports measure against
    /// their independently prepared paragraphs, including pinned occurrences.
    fn instance_bounds(
        &self,
        _revision: (u64, u64),
        _variant: u32,
        _owner: Option<u32>,
        measure: &dyn Fn() -> Option<crate::scene::shapes_pool::Aabb>,
    ) -> Option<crate::scene::shapes_pool::Aabb> {
        measure()
    }

    fn layout(&self, node_id: u32) -> Option<&CachedText>;

    /// CP-D: the per-(node, override-string) TEXT-OVERRIDE layout, or `None` when
    /// no override was baked for `(node_id, text_hash)` this frame. Consulted by the
    /// paint walk ONLY inside an instance's variant subtree, when a text node's
    /// `characters` ref resolves an override string (`OverrideContext::resolve_text`)
    /// whose `override_text_hash` keys this lookup. A miss falls back to `layout`
    /// (the node's own base text), so an un-overridden instance is unaffected,
    /// on the tile walk and in the bake alike. Default `None` keeps
    /// `EmptyTextLayoutProvider` + every non-frame provider correct without change.
    fn layout_override(&self, _node_id: u32, _key: OccurrenceTextLayoutKey) -> Option<&CachedText> {
        None
    }
}

/// A `TextLayoutProvider` that always misses, for callers with no layout cache
/// to offer, which in production is a test surface rather than a paint path.
pub struct EmptyTextLayoutProvider;

impl TextLayoutProvider for EmptyTextLayoutProvider {
    fn layout(&self, _node_id: u32) -> Option<&CachedText> {
        None
    }
}

impl CachedText {
    /// Simple foregrounds are part of the shaped paragraph. No image or box
    /// change can require a separate refresh of their Fill paints.
    pub(super) fn has_simple_paints(&self) -> bool {
        self.fill_paint_simple
    }

    /// Translation of an authored fractional visual line, shared with vector export.
    pub fn line_translation(&self, paragraph: usize, line: usize) -> f32 {
        self.fractional_paragraphs
            .get(paragraph)
            .and_then(Option::as_ref)
            .and_then(|p| p.lines.get(line))
            .map_or(0.0, |line| line.translation)
    }

    pub(super) fn paragraph_height(&self, slot: usize) -> f32 {
        self.fractional_paragraphs[slot]
            .as_ref()
            .map_or_else(|| self.paragraphs[slot].height(), |p| p.height)
    }
}
