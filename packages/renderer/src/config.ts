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

// Hover outline — same color as selection, just thicker and no handles.
export const HOVER_OUTLINE_WIDTH = 1;
export const HOVER_OUTLINE_ALPHA = 1;

// Corner radius
export const CORNER_RADIUS_HANDLE_RADIUS = 3.5;
export const CORNER_RADIUS_HANDLE_HIT = 6;
export const CORNER_RADIUS_MIN_SIZE = 40;

// Navigation
export const MIN_SCALE = 0.1;
export const MAX_SCALE = 100;
export const ZOOM_SENSITIVITY = 1.05;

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

// Shared AI "generation theatre" accent — rose-pink. All AI presence treatments
// (generating overlay border + shimmer, element skeletons, roving cursor) read
// from this single constant so the theatre stays visually unified.
export const AI_PINK = 0xec4899; // rose-500

// Generating overlay — the AI "generation theatre" treatment drawn over
// `ai/generating/*` keyed presence by `GeneratingOverlayRenderer` (UI layer),
// animated via tick(). Two parts:
//   - FRAME marker → a dreamy breathing PINK AURORA inside the frame's bounds
//     (the hero AI signal) + a SUBTLE sharp pink accent border.
//   - ELEMENT marker → a CLEAN theme-aware GREY skeleton (box or stacked bars)
//     with a gentle opacity breathe. No pink on elements.
//
// The frame border is SHARP-cornered (radius 0) — the frame itself has sharp
// corners, so a rounded overlay border would read as a mismatch. It's a quiet
// accent now (thin, low pulse); the aurora is the hero.
export const GENERATING_BORDER_COLOR = AI_PINK;
export const GENERATING_BORDER_WIDTH = 1.5;
/** Border-alpha pulse: ~1.2s period, oscillating between these bounds (subtle). */
export const GENERATING_PULSE_PERIOD_MS = 1200;
export const GENERATING_PULSE_MIN_ALPHA = 0.18;
export const GENERATING_PULSE_MAX_ALPHA = 0.4;

// --- Frame aurora (the hero) -------------------------------------------------
// A dreamy pink aurora drawn INSIDE the generating frame: a few soft pink radial
// blobs that drift + breathe, heavily blurred so they melt into a smooth glow,
// clipped to the frame bounds. Reads strongest in the empty/dark areas of the
// frame. The aurora is the primary AI signal — these are the dials to taste.
export const AURORA_COLOR = AI_PINK;
/** How many soft pink blobs make up the aurora. */
export const AURORA_BLOB_COUNT = 3;
/** Peak alpha of the aurora glow (soft — not a wash). */
export const AURORA_PEAK_ALPHA = 0.38;
/** Blur strength (screen px) applied to the aurora Graphics so blobs melt into
 *  a smooth gradient. Created once + reused (BlurFilter is expensive to rebuild). */
export const AURORA_BLUR = 60;
/** Each blob's base radius as a fraction of min(frame width, height). */
export const AURORA_BLOB_RADIUS_FRAC = 0.45;
/** Blobs drift on a slow sine; this is the BASE period (each blob offsets it). */
export const AURORA_DRIFT_PERIOD_MS = 4500;
/** Drift amplitude as a fraction of the frame's smaller dimension. */
export const AURORA_DRIFT_AMP_FRAC = 0.18;
/** The whole aurora breathes (alpha + radius) on this period. */
export const AURORA_BREATHE_PERIOD_MS = 2600;
/** Breathe alpha floor as a fraction of peak (peak × this … peak). */
export const AURORA_BREATHE_MIN_FRAC = 0.55;
/** Breathe radius swing as a fraction of base radius (±). */
export const AURORA_BREATHE_RADIUS_FRAC = 0.12;

// --- Element skeletons (clean grey, no pink) ---------------------------------
// A clean theme-aware GREY base shape (box for image-ish, stacked bars for
// text-ish) with a gentle global-opacity BREATHE so it reads as "loading"
// without any pink. On removal it quick-fades out (the driver swaps the
// placeholder node for the real one, so the skeleton just vanishes).
//
// Theme-aware neutral grey base. Light theme → light grey; dark theme → dark grey.
export const SKELETON_BASE_LIGHT = 0xe2e2e2;
export const SKELETON_BASE_DARK = 0x3a3a3a;
/** Corner radius (screen px) for skeleton box shapes + bars. */
export const SKELETON_RADIUS = 6;
/** Gentle opacity breathe so the grey reads as "loading". Alpha oscillates
 *  between MIN and MAX on a sine over PERIOD. */
export const SKELETON_BREATHE_MIN_ALPHA = 0.85;
export const SKELETON_BREATHE_MAX_ALPHA = 1.0;
export const SKELETON_BREATHE_PERIOD_MS = 1400;
/** Text-bar skeleton geometry (screen px). */
export const SKELETON_BAR_HEIGHT = 12;
export const SKELETON_BAR_GAP = 8;
export const SKELETON_BAR_MAX = 3;
/** Quick fade-out (ms) when a skeleton marker is removed — softens the pop. */
export const GENERATING_REMOVE_FADE_MS = 120;

// AI cursor — a roving pointer drawn over `ai/cursor/*` keyed presence by
// `AiCursorRenderer` (UI layer). Eases toward the SCREEN center of the node the
// agent is currently placing; idle (no target) → hidden.
export const AI_CURSOR_TWEEN_HALF_LIFE_MS = 120; // remaining distance halves every ~120ms
export const AI_CURSOR_SNAP_DISTANCE_PX = 0.5; // close enough → snap exactly, stop tweening
export const AI_CURSOR_COLOR = AI_PINK; // matches the generating overlay
export const AI_CURSOR_SIZE_PX = 14; // arrow pointer length in screen px
export const AI_CURSOR_BUBBLE_OFFSET_PX = 6; // gap between the pointer tip and the "…" bubble
export const AI_CURSOR_BUBBLE_RADIUS_PX = 9; // pulsing "…" bubble radius
export const AI_CURSOR_BUBBLE_ALPHA = 0.9;
/** "…" bubble pulse period — the dots breathe to read as "working". */
export const AI_CURSOR_PULSE_PERIOD_MS = 900;
export const AI_CURSOR_PULSE_MIN_SCALE = 0.82;
export const AI_CURSOR_PULSE_MAX_SCALE = 1;

// Components
export const COMPONENT_SET_PADDING = 20;

// Layout
export const PANEL_WIDTH = 300;

// Text editing
export const CURSOR_BLINK_INTERVAL = 530;
export const DOUBLE_CLICK_THRESHOLD = 300;
