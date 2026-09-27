//! Chrome visual constants shared across draw passes. Most dimensions are
//! screen-space CSS pixels converted to device pixels via `* dpr`; explicitly
//! named world-unit values instead follow the full viewport factor.

// ── Constants; mirror config.ts discipline where applicable ────────────────
/// Handle side length in CSS px. Constant regardless of zoom.
pub(super) const HANDLE_PX: f32 = 8.0;
/// Hairline stroke width in CSS px — a 1px line at any zoom.
pub(super) const HAIRLINE_PX: f32 = 1.0;
/// Hover outline width in CSS px. Kept independent from the shared hairline so
/// hover reads more clearly without thickening selection or other chrome.
pub(super) const HOVER_STROKE_PX: f32 = 1.5;
/// Auto Layout content-boundary dash width in CSS px, independent of zoom.
pub(super) const AUTO_LAYOUT_CONTENT_DASH_STROKE_PX: f32 = 0.7;
/// Snap-guide accent (skia ARGB), the pink-red `#FF3366` snap line.
pub(super) const SNAP_GUIDE_RED: u32 = 0xFFFF3366;
/// Live-measurement accent (skia ARGB) — distance red `#FF0000`. Used by
/// the measurement dimension lines.
pub(super) const SNAP_RED: u32 = 0xFFFF0000;
/// Equal-distribution accent (skia ARGB) — equal-spacing magenta `#FF00FF`.
/// Equal-spacing markers (segment + `=` glyph) draw in this instead of `SNAP_RED`
/// so they read distinctly from plain red distance measurements.
pub(super) const MEASURE_MAGENTA: u32 = 0xFFFF00FF;
/// Marquee fill alpha (over the selection color).
pub(super) const MARQUEE_FILL_ALPHA: u8 = 0x1A; // ~0.1
/// Drop-target outline stroke multiplier — reads thicker than a plain selection.
pub(super) const DROP_TARGET_STROKE_MUL: f32 = 2.0;
/// Per-node outline alpha in a MULTI-selection (the non-primary, handle-less
/// boxes), so the primary, handle-bearing box (or boxes — the producer draws one
/// per transform scope) reads as the main chrome.
pub(super) const SECONDARY_BOX_ALPHA: u8 = 0x80; // ~0.5
/// Persistent Component Set wrapper style in world units. These values belong
/// to this call site; the shared rounded-dash primitive intentionally has none.
pub(super) const COMPONENT_SET_OUTLINE_CORNER_RADIUS_WORLD: f32 = 8.0;
pub(super) const COMPONENT_SET_OUTLINE_DASH_WORLD: f32 = 8.0;
pub(super) const COMPONENT_SET_OUTLINE_GAP_WORLD: f32 = 4.0;
pub(super) const COMPONENT_SET_OUTLINE_STROKE_WORLD: f32 = 1.0;
/// Cursor arrow length in CSS px (× dpr). A small pointer triangle.
pub(super) const CURSOR_ARROW_PX: f32 = 14.0;
/// Remote-collaborator selection outline width in CSS px (× dpr). Drawn a touch
/// thicker than a 1px hairline so the colored box reads as a peer's selection.
pub(super) const REMOTE_SELECTION_STROKE_PX: f32 = 1.5;
/// Cursor-name text gap from the arrow tip, CSS px (× dpr). A label's own gap
/// is not this: it rides the chrome wire, because how far a label sits off its
/// edge is part of where it was placed, and TypeScript places it.
pub(super) const TEXT_GAP_PX: f32 = 4.0;

/// The selection size badge's own presentation: the pill's horizontal and
/// vertical insets around its text, and its corner radius. All three are CSS px
/// multiplied by `dpr`, so the badge keeps its size at every zoom.
///
/// These live here because they are PAINT — how a badge looks once it has been
/// told where to go. The two numbers that decide where it goes, its gap off the
/// edge and its font size, deliberately do NOT: they arrive on the wire,
/// because placement is resolved TypeScript-side and this pass never re-derives
/// any part of it.
/// Corner-radius handle circle radius in CSS px (× dpr). Mirrors the TS
/// `CORNER_RADIUS_HANDLE_RADIUS`.
pub(super) const CORNER_HANDLE_RADIUS_PX: f32 = 3.5;
/// Minimum inset of a corner handle from its corner, in SCREEN/CSS px. Mirrors
/// the TS `MIN_HANDLE_OFFSET` (16) — converted to world units via `/ scale`, so a
/// near-zero-radius corner still shows a draggable handle a constant 16px inside.
pub(super) const CORNER_HANDLE_MIN_OFFSET_PX: f32 = 16.0;
/// Path-edit anchor square side in CSS px (× dpr). Mirrors the TS `VERTEX_SIZE`.
pub(super) const PATH_VERTEX_PX: f32 = 6.0;
/// Path-edit anchor stroke width in CSS px (× dpr).
pub(super) const PATH_VERTEX_STROKE_PX: f32 = 1.5;
/// Path-edit bezier control-handle circle radius in CSS px (× dpr). Mirrors the
/// TS `HANDLE_RADIUS`.
pub(super) const PATH_HANDLE_RADIUS_PX: f32 = 3.0;
/// Live-measurement dimension-line perpendicular end-tick half-length in CSS px
/// (× dpr). A short cap at each measured edge.
pub(super) const MEASURE_TICK_PX: f32 = 4.0;
/// Equal-spacing `=` marker: each of the two parallel ticks is `2 *
/// EQUAL_MARK_HALF_PX` long (CSS px × dpr), running ALONG the segment.
pub(super) const EQUAL_MARK_HALF_PX: f32 = 3.0;
/// Equal-spacing `=` marker: the perpendicular offset of each of the two ticks
/// from the segment center (CSS px × dpr) — so the two ticks sit `2 *
/// EQUAL_MARK_GAP_PX` apart.
pub(super) const EQUAL_MARK_GAP_PX: f32 = 2.0;
/// Pen-creation rubber-band segment alpha (over the selection color).
pub(super) const PEN_RUBBER_BAND_ALPHA: u8 = 0x66; // ~0.4
/// Pen-creation vertex hint-ring radius in CSS px (× dpr):
/// `VERTEX_SIZE / 2 + 2` (6/2 + 2 = 5).
pub(super) const PEN_HINT_RING_RADIUS_PX: f32 = 5.0;
/// Pen-creation hint-ring stroke width in CSS px (× dpr).
pub(super) const PEN_HINT_RING_STROKE_PX: f32 = 2.0;
/// Pen-creation connect `×` half-arm length in CSS px (× dpr).
pub(super) const PEN_CONNECT_CROSS_HALF_PX: f32 = 2.5;
/// Pen-creation connect `×` stroke width in CSS px (× dpr).
pub(super) const PEN_CONNECT_CROSS_STROKE_PX: f32 = 1.5;
/// Pen-creation connect `×` accent (skia ARGB) — amber/orange close cue
/// `#F59E0B` at 0.8 alpha.
pub(super) const PEN_CONNECT_AMBER: u32 = 0xCCF59E0B; // 0.8 alpha, #F59E0B

/// Per-corner inward diagonal directions: TL, TR, BR, BL. Mirrors the TS
/// `INWARD_DIRS`.
pub(super) const CORNER_INWARD_DIRS: [(f32, f32); 4] =
    [(1.0, 1.0), (-1.0, 1.0), (-1.0, -1.0), (1.0, -1.0)];
/// Per-corner positions as fractions of (width, height): TL, TR, BR, BL. Mirrors
/// the TS `CORNER_FRACS`.
pub(super) const CORNER_FRACS: [(f32, f32); 4] = [(0.0, 0.0), (1.0, 0.0), (1.0, 1.0), (0.0, 1.0)];

/// Snap contacts are 0.3 CSS px smaller than selection squares, at every zoom.
pub(super) const SNAP_CONTACT_HALF_PX: f32 = (HANDLE_PX - 0.3) * 0.5;
