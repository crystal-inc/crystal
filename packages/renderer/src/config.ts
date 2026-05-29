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
//   - FRAME marker → an EDGE-only pink glow fading inward from the frame's
//     border (the content area stays clear) + a SUBTLE sharp pink accent line.
//     No dot field on the frame.
//   - ELEMENT marker → a field of SMALL grey↔pink dots filling the element's
//     shape, each dot driven by organic PERLIN noise. The dots ARE the skeleton.
//
// The frame border is SHARP-cornered (radius 0) — the frame itself has sharp
// corners, so a rounded overlay border would read as a mismatch.
export const GENERATING_BORDER_COLOR = AI_PINK;
export const GENERATING_BORDER_WIDTH = 1.5;
/** Border-alpha pulse: ~1.2s period, oscillating between these bounds (subtle). */
export const GENERATING_PULSE_PERIOD_MS = 1200;
export const GENERATING_PULSE_MIN_ALPHA = 0.18;
export const GENERATING_PULSE_MAX_ALPHA = 0.4;

// --- Frame edge glow (edges only — content area stays clear) ------------------
// The frame "generating" treatment is an EDGE glow: four inward linear-gradient
// strips (top / bottom / left / right) in AI_PINK, fading edge → transparent
// over FRAME_EDGE_GLOW_SIZE_PX, drawn with plain `Graphics` quad gradients.
// Strongest at the border, transparent toward the center, so the frame's content
// area reads clearly while the perimeter signals "AI is working here". The glow
// gently breathes (it shares the border-alpha pulse). NO dots on the frame.
export const FRAME_EDGE_GLOW_COLOR = AI_PINK;
/** How far the glow reaches inward from each edge (screen px). */
export const FRAME_EDGE_GLOW_SIZE_PX = 80;
/** Peak glow alpha at the very edge (fades to 0 toward the center). */
export const FRAME_EDGE_GLOW_ALPHA = 0.35;

// --- Element dot-field skeleton (small dots, perlin-animated, grey↔pink) ------
// The element skeleton is a field of SMALL, near-uniform dots filling the
// element's shape (box → its rounded-rect; bars → the bar regions), drawn with
// plain `Graphics` (one circle per grid cell, redrawn each tick). Each dot's
// value `v ∈ [0,1]` comes from organic PERLIN noise over
// (cellX*freq, cellY*freq, t*speed) — NOT a sine wave — so the field flows like a
// living grey-rose cloud. The look is tuned CLEAN + SUBTLE (Linear-like): big
// soft blobs (low freq), low contrast, muted rose, calm flow. Shimmer is carried
// mostly by COLOUR + ALPHA, not dot size (size stays near-uniform so the field
// never reads as a busy LED matrix). Per dot:
//   radius = SKELETON_DOT_MAX_RADIUS_FRAC * spacing * (0.55 + 0.45*v)   (near-uniform)
//   colour = lerp(SKELETON_DOT_COLOR_LO grey → SKELETON_DOT_COLOR_HI muted-rose) by v
//   alpha  = (0.12 + 0.40*v) * SKELETON_DOT_INTENSITY
// The dots ARE the skeleton (no flat grey rect underneath).
//
// Perf note: small dots are cheap per element, but at 11px spacing a 220×140 card
// ≈ 20×13 ≈ 260 dots; a few elements → a couple thousand dots redrawn per tick.
// Acceptable. If heavy, bump SKELETON_DOT_SPACING.
export const SKELETON_DOT_COLOR_LO = 0x3a3a40; // dim neutral grey (trough)
export const SKELETON_DOT_COLOR_HI = 0x9a5072; // muted dusty rose (peak — NOT neon AI_PINK)
/** Cell pitch (screen px) of the element dot grid — small dots, airy spacing. */
export const SKELETON_DOT_SPACING = 11;
/** Max dot radius as a fraction of the cell pitch (small). */
export const SKELETON_DOT_MAX_RADIUS_FRAC = 0.32;
/** Spatial frequency fed into perlin per cell — LOW = large, soft blobs (clean). */
export const SKELETON_DOT_NOISE_FREQ = 0.045;
/** Perlin time-axis speed (units/sec) — calm flow. */
export const SKELETON_DOT_SPEED = 0.22;
/** Overall dot-field alpha multiplier — subtle. */
export const SKELETON_DOT_INTENSITY = 0.55;
/** Corner radius (screen px) used to clip the box dot-field to a rounded rect. */
export const SKELETON_RADIUS = 6;
/** Text-bar skeleton geometry (screen px) — where the bar dot-fields sit. */
export const SKELETON_BAR_HEIGHT = 12;
export const SKELETON_BAR_GAP = 8;
export const SKELETON_BAR_MAX = 3;
/** Quick fade-out (ms) when a marker is removed — softens the pop. */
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
