// packages/renderer/src/config.ts

// Selection
export const SELECTION_HANDLE_SIZE = 8;
/** Screen-space reach (px) outside the selection boundary for resizing. */
export const SELECTION_RESIZE_HIT_RADIUS = 10;
/** Maximum inward resize reach, while preserving a central move surface (screen px). */
export const SELECTION_RESIZE_INSET = 6;
export const SELECTION_MOVE_MIN_SIZE = 20;
export const SELECTION_ROTATE_ZONE = 20;

/** Screen-space tolerance (px) for hit-testing a slice's dashed outline. */
export const SLICE_OUTLINE_HIT_PX = 6;

/**
 * Screen-space padding (px) applied around EVERY grabbable surface, element
 * bodies AND container name labels, when resolving a grab (select / drag /
 * hover). A pointer within this reach still grabs the surface, so thin strokes,
 * small shapes and short labels stay easy to hit at any zoom. THE single grab
 * affordance knob: the body resolver (`hitTestGrab`) applies it in world units
 * (÷ scale); the label resolver (`hitTestLabel`) in screen px (labels are
 * screen-space). One constant, every surface.
 */
export const GRAB_HIT_PADDING = 10;

// Corner radius
export const CORNER_RADIUS_HANDLE_RADIUS = 3.5;
export const CORNER_RADIUS_HANDLE_HIT = 6;
export const CORNER_RADIUS_MIN_SIZE = 40;

// Navigation: wheel/pinch zoom INPUT tuning. The zoom bounds + ladder are
// domain geometry and live in `@repo/engine/geometry` (MIN_ZOOM/MAX_ZOOM/…).
/**
 * Exponent applied to the clamped wheel delta: `factor = 2^(-clampedDelta * COEFF)`.
 * This is the zoom "speed" knob. 0.020 is MEASURED from a pro design tool by
 * driving its canvas with controlled `deltaY` and reading the resulting zoom %:
 * its effective coefficient is a rock-steady ~0.020 for deltaY up to ~100 (it only
 * saturates past that), and it does NOT clamp small deltas. So this is a direct
 * 1:1 match of that tool's pinch feel, not a guess.
 */
export const ZOOM_WHEEL_COEFF = 0.02;
/** Clamp `wheel.deltaY` to ±this. The reference tool barely clamps (~120), so on a
 *  trackpad (pinch deltas seen here max ~12) nothing is ever clipped: set well
 *  above that so trackpad pinch matches the reference exactly. A chunky mouse-wheel
 *  notch (≈100) still clamps to 25 → ~1.4× per notch, deliberately calmer than the
 *  reference's jumpy ~4×/notch. */
export const MAX_WHEEL_DELTA = 25;
/** Approx px per line, used to normalize `deltaMode === 1` (line) wheel events
 *  to pixels (for BOTH zoom-clamp and pan), so line-reporting mice/browsers
 *  behave like pixel ones instead of crawling. */
export const WHEEL_LINE_HEIGHT_PX = 16;
/**
 * Two-finger-scroll PAN speed: the (deltaMode-normalized) scroll delta is scaled
 * by this before moving the viewport (in screen px, zoom-independent). 1.0 = move
 * exactly the OS-reported scroll pixels. Pixel-tracking a pro design tool showed
 * its canvas moving ~3× the OS scroll (a `100` scroll → ~300 px, zoom-independent),
 * but that tool also adds inertia/momentum after the gesture (which we don't yet)
 * so 1.6 is tuned lower: faster than 1:1 without overshooting its reach. Pointer-drag
 * panning (space / hand / middle-button) is unaffected: a grab follows the cursor 1:1.
 */
export const PAN_SPEED = 1.6;

// Level-of-detail (LOD): far-zoom-out savings. Each threshold is a viewport
// `scale` boundary; flags are computed off a QUANTIZED zoom with hysteresis
// (see `core/lod.ts`) so they never thrash at the boundary. Defaults are
// deliberately CONSERVATIVE: normal-zoom appearance (scale ~0.5–2) is unchanged;
// LOD only kicks in when zoomed well out.
//
// At/above the threshold the expensive work is kept; below it, it's skipped.
/** Shadows/blur render at >= this scale; below, effects are skipped. */
export const LOD_SHADOWS = 0.25;
/**
 * Text renders at >= this scale; below (VERY far out) glyphs are replaced by a
 * placeholder bar. Sits in the deep zoom band (between the 1% floor `MIN_ZOOM`
 * and ~12%) so text hides ONLY when extremely zoomed out, at any practical
 * zoom text is always rendered.
 */
export const LOD_HIDE_TEXT = 0.12;
/** Below this scale, gradient/pattern fills flatten to a representative solid. */
export const LOD_SOLID_FILLS = 0.35;
/** Container labels show at >= this scale; below, they're hidden. */
export const LOD_MIN_LABEL = 0.2;

// Interaction
export const LINE_ANGLE_SNAP_DEGREES = 45;
export const MIN_SIZE = 1;
export const MIN_DRAG_THRESHOLD = 1;
/** Screen travel (CSS px) before a press becomes a drag, at any zoom. */
export const MIN_DRAG_SCREEN_PX = 5;
export const FRAME_ENTER_DELAY = 30;
export { DROP_OVERLAP_THRESHOLD } from '@repo/engine/geometry';

// Snapping
/**
 * Everything a snap shows, `0xRRGGBBAA` straight: the snap line and the
 * equal-spacing gaps it marks, numbers included. render-core paints the lines
 * in the same colour (`SNAP_GUIDE_RED`), so one snap reads as one colour.
 */
export const SNAP_GUIDE_COLOR = 0xff3366ff;
/**
 * An Option-hover measurement, `0xRRGGBBAA` straight: a different action from
 * a snap, so its own colour. render-core paints its lines in it (`SNAP_RED`).
 */
export const MEASURE_COLOR = 0xff0000ff;
/**
 * A distance number's plate: the line's colour filled behind white digits, so
 * no line or content runs through them. Inset and radius in CSS px.
 */
export const MEASURE_LABEL_INK = 0xffffffff;
export const MEASURE_LABEL_PILL_PAD_X_PX = 4;
export const MEASURE_LABEL_PILL_PAD_Y_PX = 1;
export const MEASURE_LABEL_PILL_RADIUS_PX = 3;
/**
 * Clearance, CSS px, from a dimension line to the near side of its number's
 * plate. An equal gap's line carries an `=` mark 2.5 px either side of it
 * (render-core's `EQUAL_MARK_GAP_PX` plus half a hairline), so its number sits
 * further out to leave a clear gap after the mark.
 */
export const MEASURE_LABEL_GAP_PX = 4;
export const EQUAL_SPACING_LABEL_GAP_PX = 8;

// Selection size badge: the "W × H" chrome centred outside a selected box.
//
// These two are the half of its presentation that TypeScript owns, because both
// ride the chrome wire with the resolved placement. The other half, the
// background's padding and corner radius, is pure paint and lives with the
// painting, in render-core's chrome consts; splitting them that way is what
// keeps each value stated once.
//
// One consequence worth knowing before it bites: TypeScript therefore cannot
// measure the pill. `boxLabelBounds` gives a NAME its real painted footprint,
// because a name's content is its text; a badge's content is the padded shape,
// and the padding is not on this side. Nothing needs it today (a badge is
// neither hit-tested nor collision-checked) but the first thing that does has
// to move the padding across the boundary rather than restate it here.
export const SIZE_BADGE_GAP_PX = 8;
export const SIZE_BADGE_FONT_PX = 10;

// Container labels: screen-space chrome emitted for each eligible container,
// sized in pixels, hover and
// selection aware, ellipsis truncation, collision avoidance).
export const CONTAINER_LABEL_GAP_PX = 6;
export const CONTAINER_LABEL_COLOR_LIGHT = 0x555555;
export const CONTAINER_LABEL_COLOR_DARK = 0xb3b3b3;
export const CONTAINER_LABEL_HOVER_ALPHA = 0.9;
/**
 * The line box of the one typeface chrome labels use (Inter), in em: what
 * render-core lays a label's glyphs in (`descent - ascent`). A pill is sized
 * from it rather than from the canvas ink box, so the tag the producer
 * hit-tests is the tag render-core paints.
 */
export const CONTAINER_LABEL_LINE_BOX_EM = 2478 / 2048;
/** A section's name tag (Figma-style): inset around the glyphs and corner radius, CSS px. */
export const SECTION_LABEL_PILL_PAD_X_PX = 8;
export const SECTION_LABEL_PILL_PAD_Y_PX = 4;
export const SECTION_LABEL_PILL_RADIUS_PX = 6;
/** Tag fill / hairline (`0xRRGGBBAA`) and idle name ink (`0xRRGGBB`) per theme. */
export const SECTION_LABEL_PILL_LIGHT = {
  background: 0xffffffff,
  border: 0x00000026,
  ink: 0x1f1f1f,
} as const;
export const SECTION_LABEL_PILL_DARK = {
  background: 0x2c2c2cff,
  border: 0xffffff26,
  ink: 0xebebeb,
} as const;

/** Selected ordinary frame/section name and its size badge; outlines use the theme accent. */
export const CONTAINER_LABEL_ACTIVE_COLOR = 0x0273d7;
// Component-family chrome colors in wire-straight `0xRRGGBBAA`. Selection and
// labels intentionally use separate accents; Rust receives the selection color
// through the chrome header rather than declaring a matching constant.
export const COMPONENT_SELECTION_COLOR = 0x9747ffff;
export const COMPONENT_LABEL_COLOR = 0xa66bffff;

// Text editing
export const DOUBLE_CLICK_THRESHOLD = 300;
