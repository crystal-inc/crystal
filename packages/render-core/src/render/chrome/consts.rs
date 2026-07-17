//! Screen-space chrome constants (CSS px → device px via `* dpr`); mirror
//! config.ts discipline. Every value here is a CSS-pixel size or a skia ARGB
//! accent shared across the chrome draw passes.

// ── Constants (CSS px → device px via `* dpr`); mirror config.ts discipline ──
/// Handle side length in CSS px. Constant regardless of zoom. Mirrors the
/// PixiJS `SELECTION_HANDLE_SIZE` (8) so render-core's resize handles read the
/// same on-screen size as the legacy renderer.
pub(super) const HANDLE_PX: f32 = 8.0;
/// Hairline stroke width in CSS px — a 1px line at any zoom.
pub(super) const HAIRLINE_PX: f32 = 1.0;
/// Component-selection accent (skia ARGB) — component purple `#9747FF`.
pub(super) const COMPONENT_PURPLE: u32 = 0xFF9747FF;
/// Snap-guide accent (skia ARGB) — mirrors the PixiJS `SNAP_GUIDE_COLOR`
/// (`0xff3366`, the pink-red snap line) so the snap guides read the SAME
/// color as the legacy renderer (was a flat `#FF0000`, which read harsher).
pub(super) const SNAP_GUIDE_RED: u32 = 0xFFFF3366;
/// Live-measurement accent (skia ARGB) — distance red `#FF0000`. Used by
/// the measurement dimension lines (no live PixiJS producer to mirror).
pub(super) const SNAP_RED: u32 = 0xFFFF0000;
/// Equal-distribution accent (skia ARGB) — equal-spacing magenta `#FF00FF`.
/// Equal-spacing markers (segment + `=` glyph) draw in this instead of `SNAP_RED`
/// so they read distinctly from plain red distance measurements.
pub(super) const MEASURE_MAGENTA: u32 = 0xFFFF00FF;
/// Marquee fill alpha (over the selection color).
pub(super) const MARQUEE_FILL_ALPHA: u8 = 0x1A; // ~0.1
/// Drop-target outline stroke multiplier — reads thicker than a plain selection.
/// Mirrors the PixiJS `drawDropTarget` (`width: 2` solid).
pub(super) const DROP_TARGET_STROKE_MUL: f32 = 2.0;
/// Per-node outline alpha in a MULTI-selection (the non-primary, handle-less
/// boxes), so the primary combined bbox reads as the main chrome. Mirrors the
/// PixiJS `SelectionRenderer`'s `alpha: 0.5` on per-node outlines.
pub(super) const SECONDARY_BOX_ALPHA: u8 = 0x80; // ~0.5
/// Cursor arrow length in CSS px (× dpr). A small pointer triangle.
pub(super) const CURSOR_ARROW_PX: f32 = 14.0;
/// Remote-collaborator selection outline width in CSS px (× dpr). Drawn a touch
/// thicker than a 1px hairline so the colored box reads as a peer's selection.
pub(super) const REMOTE_SELECTION_STROKE_PX: f32 = 1.5;
/// Label / cursor-name text gap from its anchor, CSS px (× dpr).
pub(super) const TEXT_GAP_PX: f32 = 4.0;

/// Gap between a container label's TEXT BOTTOM and the node's top edge, in CSS
/// px — MUST equal the TS `CONTAINER_LABEL_GAP_PX` (renderer `config.ts`): the
/// shared layout pass (`layoutContainerLabels`) computes pixi's anchors with
/// it, and the wire ships only the node box, so this pass re-derives the same
/// anchor. Drift here = every label sits offset vs the PixiJS twin (the SSIM
/// corpus caught exactly that as roaming label-band divergences).
pub(super) const CONTAINER_LABEL_GAP_PX: f32 = 6.0;
/// Corner-radius handle circle radius in CSS px (× dpr). Mirrors the TS
/// `CORNER_RADIUS_HANDLE_RADIUS`.
pub(super) const CORNER_HANDLE_RADIUS_PX: f32 = 3.5;
/// Minimum inset of a corner handle from its corner, in SCREEN/CSS px. Mirrors
/// the TS `MIN_HANDLE_OFFSET` (16) — converted to world units via `/ scale`, so a
/// near-zero-radius corner still shows a draggable handle a constant 16px inside.
pub(super) const CORNER_HANDLE_MIN_OFFSET_PX: f32 = 16.0;
/// Path-edit anchor square side in CSS px (× dpr). Mirrors the TS `VERTEX_SIZE`.
pub(super) const PATH_VERTEX_PX: f32 = 6.0;
/// Path-edit anchor stroke width in CSS px (× dpr). Mirrors the PixiJS `1.5`.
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
/// Pen-creation rubber-band segment alpha (over the selection color). Mirrors the
/// PixiJS `PenPreviewRenderer`'s `alpha: 0.4` preview line.
pub(super) const PEN_RUBBER_BAND_ALPHA: u8 = 0x66; // ~0.4
/// Pen-creation vertex hint-ring radius in CSS px (× dpr). Mirrors the PixiJS
/// `VERTEX_SIZE / 2 + 2` (6/2 + 2 = 5).
pub(super) const PEN_HINT_RING_RADIUS_PX: f32 = 5.0;
/// Pen-creation hint-ring stroke width in CSS px (× dpr). Mirrors the PixiJS `2`.
pub(super) const PEN_HINT_RING_STROKE_PX: f32 = 2.0;
/// Pen-creation connect `×` half-arm length in CSS px (× dpr). Mirrors the PixiJS
/// `crossSize` (2.5).
pub(super) const PEN_CONNECT_CROSS_HALF_PX: f32 = 2.5;
/// Pen-creation connect `×` stroke width in CSS px (× dpr). Mirrors the PixiJS `1.5`.
pub(super) const PEN_CONNECT_CROSS_STROKE_PX: f32 = 1.5;
/// Pen-creation connect `×` accent (skia ARGB) — amber/orange close cue,
/// matching the PixiJS `CONNECT_COLOR` `0xf59e0b` at `alpha: 0.8`.
pub(super) const PEN_CONNECT_AMBER: u32 = 0xCCF59E0B; // 0.8 alpha, #F59E0B

/// Per-corner inward diagonal directions: TL, TR, BR, BL. Mirrors the TS
/// `INWARD_DIRS`.
pub(super) const CORNER_INWARD_DIRS: [(f32, f32); 4] =
    [(1.0, 1.0), (-1.0, 1.0), (-1.0, -1.0), (1.0, -1.0)];
/// Per-corner positions as fractions of (width, height): TL, TR, BR, BL. Mirrors
/// the TS `CORNER_FRACS`.
pub(super) const CORNER_FRACS: [(f32, f32); 4] = [(0.0, 0.0), (1.0, 0.0), (1.0, 1.0), (0.0, 1.0)];
