// GENERATED — edit schema/delta-v2.json

// Magic 'GLZD' bytes read little-endian as a u32.
export const DELTA_MAGIC_LE = 0x445a4c47;
export const DELTA_MAGIC_BYTES: readonly number[] = [0x47, 0x4c, 0x5a, 0x44];
export const DELTA_V2_VERSION = 2;

export const HEADER_SIZE = 12;
export const RECORD_TAG_V2_SIZE = 8;
export const UPSERT_CORE_SIZE = 64;
export const REMOVE_SIZE = 4;

export const OPS = {
  UPSERT: 1,
  REMOVE: 2,
  REORDER: 3,
} as const;

export const KINDS_V2 = {
  rect: 1,
  frame: 2,
  ellipse: 3,
  line: 4,
  arrow: 5,
  path: 6,
  slice: 7,
  section: 8,
  image: 9,
  text: 10,
  instance: 11,
} as const;

export const PAINT_TYPES = {
  solid: 1,
  linear: 2,
  radial: 3,
  angular: 4,
  diamond: 5,
} as const;

export const EFFECT_TYPES = {
  dropShadow: 1,
  innerShadow: 2,
  blur: 3,
  backgroundBlur: 4,
} as const;

export const BLEND_MODES = {
  'pass-through': 0,
  normal: 1,
  multiply: 2,
  screen: 3,
  overlay: 4,
  darken: 5,
  lighten: 6,
  'color-dodge': 7,
  'color-burn': 8,
  'hard-light': 9,
  'soft-light': 10,
  difference: 11,
  exclusion: 12,
  hue: 13,
  saturation: 14,
  color: 15,
  luminosity: 16,
} as const;

// UPSERT v2 sectionMask bits — which variable sections follow the CORE block.
export const SECTION_BITS = {
  fills: 1,
  strokes: 2,
  effects: 4,
  points: 8,
  path: 16,
  image: 32,
} as const;

// Section sub-enums (stroke alignment, arrowheads, path vertex types, fill
// rules, image fits) — shared with the Rust reader through this one schema.
export const STROKE_POSITIONS = {
  center: 0,
  inside: 1,
  outside: 2,
} as const;

export const ARROWHEADS = {
  none: 0,
  arrow: 1,
  circle: 2,
} as const;

export const VERTEX_TYPES = {
  straight: 0,
  mirrored: 1,
  asymmetric: 2,
  disconnected: 3,
} as const;

export const FILL_RULES = {
  nonzero: 0,
  evenodd: 1,
} as const;

export const IMAGE_FITS = {
  fill: 0,
  contain: 1,
  cover: 2,
} as const;

// PATH vertex handleFlags bits (handleIn / handleOut present).
export const HANDLE_FLAG_IN = 1;
export const HANDLE_FLAG_OUT = 2;

// Flag-mask bits, derived from the schema's `bits` declarations (1 << index).
export const HEADER_FLAGS = {
  BULK: 0x01,
} as const;
export const CORE_FLAGS = {
  VISIBLE: 0x01,
  CLIP_CONTENT: 0x02,
  FLIP_HORIZONTAL: 0x04,
} as const;

// Offsets relative to the start of the UPSERT CORE block (after the 8 B tag).
export const CORE_OFFSETS = {
  id: 0,
  parent: 4,
  kind: 8,
  flags: 9,
  blendMode: 10,
  _pad: 11,
  x: 12,
  y: 16,
  w: 20,
  h: 24,
  rotation: 28,
  opacity: 32,
  cornerRadius: 36,
  cornerSmoothing: 52,
  sectionMask: 56,
  _pad2: 58,
  _reserved: 60,
} as const;

// View constants shared with the Rust core (zoom ladder + LOD thresholds).
// Drift-guarded against src/core/lod.ts + src/config.ts by deltaLayoutV2.test.ts.
export const ZOOM_LADDER = [0.1, 0.25, 0.5, 1, 2, 4, 8] as const;
export const LOD_SHADOWS = 0.25;
export const LOD_SOLID_FILLS = 0.35;
export const LOD_HIDE_TEXT = 0.12;
