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
 * placeholder bar. Set just above the ladder floor (0.1, which equals
 * `MIN_SCALE`) so text hides ONLY in the deepest zoom band — at any practical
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
/** Layer-blur `Effect.radius` → PixiJS `BlurFilter` strength. Our radius follows
 * Figma's blur semantics (the product's reference behavior), which over-diffuses
 * through Pixi's strength 1:1 — this factor matches Figma's softness. Visually
 * tuned. Used for the filter strength AND the bake padding (kept in lockstep so
 * bake frames stay as tight as possible). */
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

// Shared AI "generation theatre" accent — matches the AI icon in the input (the
// `--ai` theme token, #DC8FE8 orchid). EVERY AI presence treatment (animated
// streak border, plain child border, image placeholder, cursor) reads from this
// single constant so the theatre is ONE unified AI colour.
export const AI_PINK = 0xdc8fe8; // --ai (AI icon orchid)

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
export const GENERATING_BORDER_COLOR = AI_PINK; // unified AI colour (was a separate fuchsia)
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
// Plain (static) border for CHILDREN: a thin, ordinary pink rounded outline — no
// animation, no travelling streak. The animated streak border is reserved for the
// MAIN parent section frames now.
export const GENERATING_PLAIN_BORDER_COLOR = AI_PINK; // rose-500
export const GENERATING_PLAIN_BORDER_WIDTH = 1;
export const GENERATING_PLAIN_BORDER_ALPHA = 0.9;

// Placeholder FILL behind the border (leaves only): #FAFAFA on light themes (1:1
// with the reference), a near-black grey on dark.
export const GENERATING_FILL_LIGHT = 0xfafafa; // near-white grey (#FAFAFA)
export const GENERATING_FILL_DARK = 0x1f1f22; // near-black grey
export const GENERATING_FILL_ALPHA = 1;

// ── Ghost skeleton body (skeleton-screen reveal) ──
// Opaque grey box drawn over every committed node until it reveals real.
// Theme-aware: #F7F7F7 on light backgrounds, near-black grey on dark.
export const GENERATING_GHOST_FILL_LIGHT = 0xf7f7f7;
export const GENERATING_GHOST_FILL_DARK = 0x1f1f22;
export const GENERATING_GHOST_FILL_ALPHA = 1;
export const GENERATING_GHOST_RADIUS = 6;

// ── Active-element border (the single moving pink outline) ──
export const GENERATING_ACTIVE_BORDER_COLOR = AI_PINK;
export const GENERATING_ACTIVE_BORDER_WIDTH = 1.5;
export const GENERATING_ACTIVE_BORDER_ALPHA = 1;

// ── Frame pulse (phase-1 "thinking" glow inside the screen frame) ──
// A soft pink inset glow at the frame's inner edges, fading to a clear centre,
// breathing with a gentle SPRING curve (quick ease-out attack with a slight
// overshoot, soft release). Drawn as 4 edge gradient bands, clipped to the frame.
export const GENERATION_PULSE_COLOR = AI_PINK;
/** How far inward (screen px) the glow band reaches from the frame edge. */
export const GENERATION_PULSE_DEPTH_PX = 120;
/** Peak edge alpha at the brightest point of the pulse — kept low for a delicate glow. */
export const GENERATION_PULSE_MAX_ALPHA = 0.3;
/** Trough multiplier — the pulse breathes between this and ~1.0 of max alpha. */
export const GENERATION_PULSE_MIN_FACTOR = 0.5;
/** One full breathe cycle, ms. */
export const GENERATION_PULSE_PERIOD_MS = 1800;
/** Fraction of the cycle spent on the springy attack (rest is the soft release). */
export const GENERATION_PULSE_ATTACK = 0.32;
/** Spring overshoot strength for the attack (0 = none; ~1.7 = classic easeOutBack). */
export const GENERATION_PULSE_OVERSHOOT = 1.1;

// ── Generation status overlay (header + 3-dot loader, above the frame) ──
export const GENERATION_STATUS_FONT_PX = 12;
export const GENERATION_STATUS_LABEL_COLOR_LIGHT = 0x6b6b70;
export const GENERATION_STATUS_LABEL_COLOR_DARK = 0xb8b8be;
/** Vertical gap (screen px) between the frame's top edge and the status row.
 *  Sits ABOVE the container-name label (which anchors ~CONTAINER_LABEL_GAP_PX
 *  above the frame) so "Generating …" and the frame name don't collide. */
export const GENERATION_STATUS_OFFSET_PX = 30;
export const GENERATION_LOADER_DOT_RADIUS = 3;
export const GENERATION_LOADER_DOT_GAP = 5; // center-to-center spacing minus radius
export const GENERATION_LOADER_DOT_COUNT = 3;
/** ms each cycle step holds before the AI-coloured dot advances. */
export const GENERATION_LOADER_STEP_MS = 150;
export const GENERATION_LOADER_DOT_ACTIVE_COLOR = AI_PINK; // #DC8FE8
export const GENERATION_LOADER_DOT_IDLE_COLOR = 0xffb6fa;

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
