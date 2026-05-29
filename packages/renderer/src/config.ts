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

// --- Element dot-field skeleton (ChatGPT "Creating image" look) ---------------
// The element skeleton is a UNIFORM grid of TINY, barely-visible dots filling the
// element's shape (box → its rounded-rect; bars → the bar regions), drawn with
// plain `Graphics` (one circle per grid cell, redrawn each tick). On top of that
// faint static grid, a SINGLE soft "blob" of concentration (a gaussian spotlight)
// slowly DRIFTS around the region — dots inside the blob grow larger, brighten,
// and tint toward pink at the hot center. One smooth moving concentration (NOT
// many independent perlin blobs) is what makes it read clean + premium rather
// than a busy LED matrix: at any moment there's exactly one soft light per
// element, like ChatGPT's image-generation placeholder. Per dot, with the
// gaussian intensity `v ∈ [0,1]`:
//   radius = BASE_RADIUS + (MAX_RADIUS - BASE_RADIUS) * v
//   alpha  = BASE_ALPHA  + (PEAK_ALPHA - BASE_ALPHA)  * v
//   colour = lerp(SKELETON_DOT_COLOR_LO grey → SKELETON_DOT_COLOR_HI pink) by v
// The dots ARE the skeleton (no flat grey rect underneath).
//
// Perf note: tiny dots are cheap, but at 12px spacing a 220×140 card ≈ 18×12 ≈
// 220 dots; a few elements → ~a thousand dots redrawn per tick. Acceptable. If
// heavy, bump SKELETON_DOT_SPACING.
export const SKELETON_DOT_COLOR_LO = 0x6a6a72; // dark-theme baseline grey (grid)
export const SKELETON_DOT_COLOR_LO_LIGHT = 0x9aa0a8; // light-theme baseline grey (grid)
export const SKELETON_DOT_COLOR_HI = AI_PINK; // hot center of the drifting blob (both themes)
// Ghost placeholder body drawn UNDER the dots — a faint filled rounded-rect (box)
// / bar so the skeleton reads as a solid "ghost" of the element, not loose dots
// on the bare canvas (ChatGPT's card has a light body behind its dots). Colour is
// theme-aware: a faint LIGHT wash on dark themes, a faint DARK wash on light.
export const SKELETON_GHOST_COLOR_DARK = 0xffffff;
export const SKELETON_GHOST_COLOR_LIGHT = 0x000000;
export const SKELETON_GHOST_ALPHA = 0.07;
/** Plain element placeholder ("kwadrat") — a flat neutral rounded box shown per
 *  element until it reveals to real. Theme-aware (light wash on dark, dark on
 *  light). The ONLY skeleton: square → element, square → element. */
export const SKELETON_PLAIN_ALPHA = 0.14;
/** Min region dimension (screen px) to draw the dot-blob field. Thin/short regions
 *  (text-line bars, slim elements) render as a clean ghost pill instead — a
 *  cramped dot field in a ~12px-tall strip reads as a smudge, a pill reads as a
 *  proper loading bar. */
export const SKELETON_DOT_MIN_REGION_PX = 40;
/** Cell pitch (screen px) of the element dot grid — airy, tiny dots. */
export const SKELETON_DOT_SPACING = 12;
/** Dot radius (screen px) far from the blob — the faint baseline grid. */
export const SKELETON_DOT_BASE_RADIUS = 0.55;
/** Dot radius (screen px) at the blob's hot center. */
export const SKELETON_DOT_MAX_RADIUS = 2.4;
/** Dot alpha far from the blob — the faint baseline grid (subtle). */
export const SKELETON_DOT_BASE_ALPHA = 0.12;
/** Dot alpha at the blob's hot center. */
export const SKELETON_DOT_PEAK_ALPHA = 0.6;
/** Blob radius (gaussian sigma) as a fraction of the region's MIN dimension. */
export const SKELETON_BLOB_SIGMA_FRAC = 0.34;
/** How far the blob center wanders from the region center (fraction of region). */
export const SKELETON_BLOB_DRIFT_FRAC = 0.22;
/** Blob drift speed (radians/sec on the Lissajous-ish path) — slow + calm. */
export const SKELETON_BLOB_SPEED = 0.55;
/** Corner radius (screen px) used to clip the box dot-field to a rounded rect. */
export const SKELETON_RADIUS = 6;

// Stitch-style IMAGE placeholder — the ONLY skeleton kind in the sample flow.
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
/** Text-bar skeleton geometry (screen px) — where the bar dot-fields sit. */
export const SKELETON_BAR_HEIGHT = 12;
export const SKELETON_BAR_GAP = 8;
export const SKELETON_BAR_MAX = 3;
/** Fade-IN (ms) when a marker first appears — eases the ghost in (cosine) so it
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
