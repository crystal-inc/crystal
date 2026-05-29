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

// Shared AI "generation theatre" accent — rose-pink. The AI presence treatments
// (the image placeholder + the roving cursor) read from this single constant so
// the theatre stays visually unified.
export const AI_PINK = 0xec4899; // rose-500

// Generating overlay — the AI "generation theatre" treatment drawn over
// `ai/generating/*` keyed presence by `GeneratingOverlayRenderer` (UI layer),
// animated via tick(). Matching Google Stitch exactly, the ONLY treatment is the
// IMAGE placeholder (below): the screen FRAME gets no chrome, and text / buttons
// / containers reveal real with no placeholder.

/** Corner radius (screen px) of the image placeholder box. */
export const SKELETON_RADIUS = 6;
/** Corner radius (screen px) of the 'border' marker outline — small (near-sharp). */
export const SKELETON_BORDER_RADIUS = 2;

// Animated "generating" gradient border — drawn around an element's perimeter
// while it's being generated (the border→element rhythm). A cyclic gradient
// (pink → violet → indigo) travels around the outline, like the AI "thinking"
// glow-border. Drawn as short perimeter segments, each coloured from the palette
// sampled at (perimeterFraction + time*speed) so the colours flow.
// The border is NOT a full outline — it's a pink "streak" (a comet: bright in the
// middle, fading to transparent at both ends) that slowly travels AROUND the
// perimeter; the rest of the outline is transparent. Drawn per segment: each
// segment's alpha = the nearest comet's falloff at that perimeter fraction.
export const GENERATING_BORDER_COLOR = 0xd946ef; // fuchsia-pink streak
export const GENERATING_BORDER_WIDTH = 1;
/** Peak alpha at a streak's center (fades to 0 at its ends). */
export const GENERATING_BORDER_PEAK_ALPHA = 1;
/** Cycles per second the streaks travel around the perimeter — SLOW. */
export const GENERATING_BORDER_SPEED = 0.16;
/** Number of streaks, evenly spaced around the perimeter (2 → opposite edges). */
export const GENERATING_BORDER_COMETS = 2;
/** Each streak's span as a fraction of the perimeter (full bright→transparent width). */
export const GENERATING_BORDER_COMET_WIDTH = 0.3;
/** Perimeter sampling step (screen px) — smaller = smoother streak, more segments. */
export const GENERATING_BORDER_SEG_PX = 8;
// Shimmer treatment for MAIN parent frames (top-level sections): instead of the
// border streak, a soft pink band sweeps horizontally across the panel — "this
// whole section is generating". Low alpha so children building inside stay visible.
export const GENERATING_SHIMMER_COLOR = 0xec4899; // rose-pink
export const GENERATING_SHIMMER_ALPHA = 0.18; // soft (overlays the children)
export const GENERATING_SHIMMER_SPEED = 0.35; // sweeps per second
export const GENERATING_SHIMMER_BAND_FRAC = 0.3; // band width as a fraction of element width

// Placeholder FILL behind the border (leaves only): #FAFAFA on light themes (1:1
// with the reference), a near-black grey on dark.
export const GENERATING_FILL_LIGHT = 0xfafafa; // near-white grey (#FAFAFA)
export const GENERATING_FILL_DARK = 0x1f1f22; // near-black grey
export const GENERATING_FILL_ALPHA = 1;

// Stitch-style IMAGE placeholder — the ONLY generation-theatre treatment.
// A rounded rect with a FAINT theme-aware fill + a thin AI_PINK border and a
// centered "image" glyph (a mountain triangle + a small sun circle) in AI_PINK.
// Shown on image leaves until the real image arrives.
/** Faint fill behind the image glyph, theme-aware (light wash on dark bg, dark on light). */
export const SKELETON_IMAGE_FILL_DARK = 0xffffff;
export const SKELETON_IMAGE_FILL_LIGHT = 0x000000;
export const SKELETON_IMAGE_FILL_ALPHA = 0.05;
/** The accent (pink) border around the image placeholder box. */
export const SKELETON_IMAGE_BORDER_COLOR = AI_PINK;
export const SKELETON_IMAGE_BORDER_WIDTH = 1.5;
export const SKELETON_IMAGE_BORDER_ALPHA = 0.7;
/** The centered "image" glyph (mountain + sun), drawn in AI_PINK. */
export const SKELETON_IMAGE_GLYPH_COLOR = AI_PINK;
export const SKELETON_IMAGE_GLYPH_ALPHA = 0.85;
/** Glyph size as a fraction of min(box) dimension, clamped to [min, max] screen px. */
export const SKELETON_IMAGE_GLYPH_FRAC = 0.4;
export const SKELETON_IMAGE_GLYPH_MIN_PX = 14;
export const SKELETON_IMAGE_GLYPH_MAX_PX = 48;
/** Fade-IN (ms) when a marker first appears — eases the placeholder in (cosine) so it
 *  doesn't pop. Combined with the sample's stagger this gives a smooth "one in,
 *  one in, one in" cascade. */
export const GENERATING_APPEAR_FADE_MS = 300;
/** Fade-out (ms) when a marker is removed — softens the swap (the ghost dissolves
 *  over the freshly-placed real content). */
export const GENERATING_REMOVE_FADE_MS = 300;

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
