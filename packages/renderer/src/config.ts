// packages/renderer/src/config.ts

// Background
export const DOT_SPACING = 1;
export const DOT_RADIUS = 1;
export const DOT_LOD_THRESHOLD = 24;
export const DOT_MIN_SPACING = 4;
export const PIXEL_GRID_MIN_SPACING = 8;

// Selection
export const SELECTION_HANDLE_SIZE = 8;
export const SELECTION_ROTATE_ZONE = 20;

/** Screen-space tolerance (px) for hit-testing a slice's dashed outline. */
export const SLICE_OUTLINE_HIT_PX = 6;

/**
 * Screen-space padding (px) applied around EVERY grabbable surface — element
 * bodies AND container name labels — when resolving a grab (select / drag /
 * hover). A pointer within this reach still grabs the surface, so thin strokes,
 * small shapes and short labels stay easy to hit at any zoom. THE single grab
 * affordance knob: the body resolver (`hitTestGrab`) applies it in world units
 * (÷ scale); the label resolver (`hitTestLabel`) in screen px (labels are
 * screen-space). One constant, every surface.
 */
export const GRAB_HIT_PADDING = 5;

// Hover outline — same color as selection, just thicker and no handles.
export const HOVER_OUTLINE_WIDTH = 1;
export const HOVER_OUTLINE_ALPHA = 1;

// Corner radius
export const CORNER_RADIUS_HANDLE_RADIUS = 3.5;
export const CORNER_RADIUS_HANDLE_HIT = 6;
export const CORNER_RADIUS_MIN_SIZE = 40;

// Navigation — wheel/pinch zoom INPUT tuning. The zoom bounds + ladder are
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
 *  trackpad (pinch deltas seen here max ~12) nothing is ever clipped — set well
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
 * but that tool also adds inertia/momentum after the gesture — which we don't yet —
 * so 1.6 is tuned lower: faster than 1:1 without overshooting its reach. Pointer-drag
 * panning (space / hand / middle-button) is unaffected: a grab follows the cursor 1:1.
 */
export const PAN_SPEED = 1.6;

// Level-of-detail (LOD) — far-zoom-out savings. Each threshold is a viewport
// `scale` boundary; flags are computed off a QUANTIZED zoom with hysteresis
// (see `core/lod.ts`) so they never thrash at the boundary. Defaults are
// deliberately CONSERVATIVE: normal-zoom appearance (scale ~0.5–2) is unchanged
// — LOD only kicks in when zoomed well out.
//
// At/above the threshold the expensive work is kept; below it, it's skipped.
/** Shadows/blur render at >= this scale; below, effects are skipped. */
export const LOD_SHADOWS = 0.25;
/**
 * Text renders at >= this scale; below (VERY far out) glyphs are replaced by a
 * placeholder bar. Sits in the deep zoom band (between the 1% floor `MIN_ZOOM`
 * and ~12%) so text hides ONLY when extremely zoomed out — at any practical
 * zoom text is always rendered.
 */
export const LOD_HIDE_TEXT = 0.12;
/** Below this scale, gradient/pattern fills flatten to a representative solid. */
export const LOD_SOLID_FILLS = 0.35;
/** Container labels show at >= this scale; below, they're hidden. */
export const LOD_MIN_LABEL = 0.2;

// Effect-texture cache (shapes/applyEffects.ts) — leaf shapes with visible
// effects are baked to a flat Sprite so the filter pass runs once, not per frame.
/** Master switch: false = fully-live effects (debug/perf-comparison escape hatch). */
export const EFFECT_CACHE_ENABLED = true;
/** Hard cap on a baked texture's pixel dimension (PixiJS clamps/fails above ~4096²). */
export const MAX_CACHE_TEXTURE_PX = 4096;
/** Upper bound on the zoom-stepped bake resolution multiplier. The real limiter is
 * the texture pixel cap (clamped per element by its padded size); this just stops a
 * tiny element from demanding an absurd resolution at extreme zoom. */
export const MAX_CACHE_RESOLUTION = 16;
/** Layer-blur `Effect.radius` → PixiJS `BlurFilter` strength. Our blur radius
 * over-diffuses when fed to Pixi's strength 1:1, so this factor scales it back to
 * the intended softness. Visually tuned. Used for the filter strength AND the bake
 * padding (kept in lockstep so bake frames stay as tight as possible). */
export const LAYER_BLUR_TO_PIXI_STRENGTH = 0.32;

// Interaction
export const MIN_SIZE = 1;
export const MIN_DRAG_THRESHOLD = 1;
export const FRAME_ENTER_DELAY = 40;
export { DROP_OVERLAP_THRESHOLD } from '@repo/engine/geometry';

// Snapping
export const SNAP_GUIDE_COLOR = 0xff3366;
export const SNAP_GUIDE_WIDTH = 1;

// Size label
export const SIZE_LABEL_OFFSET_Y = 8;
export const SIZE_LABEL_FONT_SIZE = 10;
export const SIZE_LABEL_BG_PADDING_X = 6;
export const SIZE_LABEL_BG_PADDING_Y = 2;
export const SIZE_LABEL_BG_RADIUS = 3;

export const MASK_FILL_COLOR = 0xffffff;

// Container labels — screen-space, rendered by `ContainerLabelRenderer` in
// the UI layer (one Text per eligible container, sized in pixels, hover and
// selection aware, ellipsis truncation, collision avoidance).
export const CONTAINER_LABEL_GAP_PX = 6;
export const CONTAINER_LABEL_MIN_WIDTH_PX = 16;
export const CONTAINER_LABEL_COLOR_LIGHT = 0x555555;
export const CONTAINER_LABEL_COLOR_DARK = 0xb3b3b3;
export const CONTAINER_LABEL_HOVER_ALPHA = 0.7;
// The component purple (`#9747FF`) as a 24-bit PixiJS fill — the container
// label color for component / component-set nodes. The render-core chrome pass
// mirrors this as the wire-RGBA `0x9747FFFF` (Rust's `COMPONENT_PURPLE`).
export const CONTAINER_LABEL_COMPONENT_COLOR = 0x9747ff;

// Components
export const COMPONENT_SET_PADDING = 20;

// Layout
export const PANEL_WIDTH = 300;

// Text editing
export const CURSOR_BLINK_INTERVAL = 530;
export const DOUBLE_CLICK_THRESHOLD = 300;
