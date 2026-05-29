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

// Generating overlay — pink border + shimmer drawn over `ai/generating/*`
// ghost frames by `GeneratingOverlayRenderer` (UI layer), animated via tick().
// The frame border is SHARP-cornered (radius 0) — the frame itself has sharp
// corners, so a rounded overlay border would read as a mismatch.
export const GENERATING_BORDER_COLOR = AI_PINK;
export const GENERATING_BORDER_WIDTH = 2;
export const GENERATING_SHIMMER_COLOR = AI_PINK;
export const GENERATING_SHIMMER_ALPHA = 0.1;
/** Border-alpha pulse: ~1.2s period, oscillating between these bounds. */
export const GENERATING_PULSE_PERIOD_MS = 1200;
export const GENERATING_PULSE_MIN_ALPHA = 0.25;
export const GENERATING_PULSE_MAX_ALPHA = 0.55;
/** Shimmer scroll wraps once per this period (also drives the skeleton sweep).
 *  ~1.2s reads as a clearly-moving highlight without feeling frantic. */
export const GENERATING_SHIMMER_PERIOD_MS = 1200;

// Per-element skeleton overlay — a classic skeleton-loader look drawn over each
// `ai/generating/*` ELEMENT marker (kind: 'element'). A neutral GREY base shape
// (theme-aware) shaped to the element kind — a box for image-ish elements, or
// stacked bars for text-ish elements — with a diagonal pink shimmer band that
// SWEEPS across right→left in a loop. The skeleton shows while the marker
// exists; on removal it quick-fades out (no settle phase — the driver swaps the
// placeholder node for the real one, so the skeleton just vanishes).
//
// Theme-aware neutral grey base. Light theme → light grey; dark theme → dark grey.
export const SKELETON_BASE_LIGHT = 0xe2e2e2;
export const SKELETON_BASE_DARK = 0x3a3a3a;
/** Corner radius (screen px) for skeleton box shapes + bars. */
export const SKELETON_RADIUS = 6;
// Pink shimmer-sweep band — a SOFT, thin moving highlight (NOT a hard fat
// stripe). The band is drawn as a stack of slanted sub-strips whose alpha rises
// then falls across the band width, faking a feathered transparent → pink →
// transparent gradient (PixiJS `FillGradient` has no clean per-stop alpha here,
// and a moving gradient would need re-creation every frame — stacked strips give
// the same soft look while reusing the pure `sweepBandX` math).
/** Band width as a fraction of shape width — thin (~0.18) so it reads as a sweep. */
export const SKELETON_SWEEP_WIDTH_FRAC = 0.18;
/** Minimum band width (screen px) so the sweep stays visible on narrow shapes. */
export const SKELETON_SWEEP_MIN_WIDTH = 80;
/** Peak alpha of the soft highlight at the band centre (fades to 0 at both edges). */
export const SKELETON_SWEEP_ALPHA = 0.22;
/** Number of slanted sub-strips used to fake the alpha falloff. Odd = sharp peak. */
export const SKELETON_SWEEP_STRIPS = 7;
/** Diagonal slant as a fraction of shape width, clamped to the shape height —
 *  keeps the slant a moderate diagonal on very wide boxes (not near-vertical). */
export const SKELETON_SWEEP_SLANT_FRAC = 0.3;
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
