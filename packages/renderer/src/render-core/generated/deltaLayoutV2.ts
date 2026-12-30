// GENERATED: edit schema/delta-v2.json

// Magic 'GLZD' bytes read little-endian as a u32.
export const DELTA_MAGIC_LE = 0x445a4c47;
export const DELTA_MAGIC_BYTES: readonly number[] = [0x47, 0x4c, 0x5a, 0x44];
export const DELTA_V2_VERSION = 18;

export const HEADER_SIZE = 12;
export const HEADER_OFFSETS = {
  magic: 0,
  version: 4,
  count: 6,
  flags: 10,
} as const;
export const RECORD_TAG_V2_SIZE = 8;
export const UPSERT_CORE_SIZE = 68;
export const REMOVE_SIZE = 4;

// Absolute x/y patch for an existing node in an incremental buffer.
export const POSITION_RECORD_SIZE = 12;
export const POSITION_OFFSETS = {
  id: 0,
  x: 4,
  y: 8,
} as const;

// Fixed RADIAL section record: polygon/star parametric shape data.
export const RADIAL_RECORD_SIZE = 8;
export const RADIAL_OFFSETS = {
  pointCount: 0,
  flags: 2,
  _pad: 3,
  innerRatio: 4,
} as const;
export const RADIAL_FLAG_HAS_INNER_RATIO = 0x01;

// Fixed normalized instance-override section records.
export const INSTANCE_OVERRIDE_HEADER_SIZE = 10;
export const INSTANCE_OVERRIDE_HEADER_OFFSETS = {
  hashHigh: 0,
  hashLow: 4,
  count: 8,
} as const;
export const INSTANCE_OVERRIDE_RECORD_SIZE = 60;
export const INSTANCE_OVERRIDE_RECORD_OFFSETS = {
  sourceId: 0,
  coreMask: 4,
  sectionMask: 6,
  scopeCount: 8,
  _scopePad: 10,
  opacity: 12,
  visible: 16,
  clipContent: 17,
  blendMode: 18,
  _pad: 19,
  instanceVariant: 20,
  cornerRadius: 24,
  cornerSmoothing: 40,
  width: 44,
  height: 48,
  x: 52,
  y: 56,
} as const;
export const INSTANCE_OVERRIDE_CORE_FLAGS = {
  OPACITY: 0x01,
  VISIBLE: 0x02,
  CLIP_CONTENT: 0x04,
  BLEND_MODE: 0x08,
  INSTANCE_VARIANT: 0x10,
  CORNER_RADIUS: 0x20,
  CORNER_SMOOTHING: 0x40,
  WIDTH: 0x80,
  HEIGHT: 0x100,
  X: 0x200,
  Y: 0x400,
} as const;

export const OPS = {
  UPSERT: 1,
  REMOVE: 2,
  REORDER: 3,
  POSITION: 4,
  FILLS: 5,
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
  group: 12,
  polygon: 13,
  star: 14,
} as const;

export const PAINT_TYPES = {
  solid: 1,
  linear: 2,
  radial: 3,
  angular: 4,
  diamond: 5,
  image: 6,
  program: 7,
} as const;

export const EFFECT_TYPES = {
  dropShadow: 1,
  innerShadow: 2,
  blur: 3,
  backgroundBlur: 4,
  program: 5,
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
  'linear-dodge': 17,
  'linear-burn': 18,
} as const;

// UPSERT v2 sectionMask bits, which variable sections follow the CORE block.
export const SECTION_BITS = {
  fills: 1,
  strokes: 2,
  effects: 4,
  points: 8,
  path: 16,
  image: 32,
  text: 64,
  componentProps: 128,
  radial: 256,
  instanceOverrides: 512,
} as const;

// Section sub-enums (stroke alignment, endpoints, path vertex types, fill
// rules, image fits): shared with the Rust reader through this one schema.
export const STROKE_POSITIONS = {
  center: 0,
  inside: 1,
  outside: 2,
} as const;

export const STROKE_CAPS = {
  butt: 0,
  round: 1,
  square: 2,
} as const;

export const ENDPOINTS = {
  none: 0,
  arrow: 1,
  circle: 2,
  round: 3,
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
  crop: 3,
  tile: 4,
} as const;

// TEXT section sub-enums (mirror the engine text-schema unions). Shared with
// the Rust reader through this one schema.
export const TEXT_ALIGNS = {
  left: 0,
  center: 1,
  right: 2,
  justify: 3,
} as const;

export const TEXT_CASES = {
  none: 0,
  upper: 1,
  lower: 2,
  title: 3,
  'small-caps': 4,
} as const;

export const TEXT_DECORATIONS = {
  none: 0,
  underline: 1,
  strike: 2,
  'underline-strike': 3,
} as const;

export const LINE_HEIGHT_UNITS = {
  auto: 0,
  px: 1,
  percent: 2,
} as const;

export const LETTER_SPACING_UNITS = {
  px: 0,
  percent: 1,
} as const;

export const VERTICAL_ALIGNS = {
  top: 0,
  middle: 1,
  bottom: 2,
} as const;

export const TEXT_TRUNCATIONS = {
  none: 0,
  ending: 1,
} as const;

export const AUTO_RESIZE_MODES = {
  fixed: 0,
  'auto-height': 1,
  'auto-width': 2,
  'auto-both': 3,
} as const;

export const LIST_STYLES = {
  none: 0,
  dot: 1,
  dash: 2,
  circle: 3,
  decimal: 4,
  'lower-alpha': 5,
  'upper-alpha': 6,
  'lower-roman': 7,
  'upper-roman': 8,
} as const;

// TEXT section fixed-record sizes + field offsets. The section is a container
// header, then paragraphCount paragraphs (each a header + spanCount spans),
// then ONE trailing UTF-8 blob the spans index into via [runningOffset, +byteLen).
export const TEXT_CONTAINER_HEADER_SIZE = 12;
export const TEXT_PARAGRAPH_HEADER_SIZE = 16;
export const TEXT_SPAN_RECORD_SIZE = 52;

export const TEXT_CONTAINER_OFFSETS = {
  autoResize: 0,
  verticalAlign: 1,
  textTruncation: 2,
  _pad: 3,
  maxLines: 4,
  paragraphCount: 8,
  _pad2: 10,
} as const;

export const TEXT_PARAGRAPH_OFFSETS = {
  spanCount: 0,
  textAlign: 2,
  listStyle: 3,
  paragraphSpacing: 4,
  paragraphIndent: 8,
  listLevel: 12,
  flags: 14,
} as const;

export const TEXT_SPAN_OFFSETS = {
  fontId: 0,
  pmStart: 4,
  byteLen: 8,
  fontSize: 12,
  fontWeight: 16,
  fillsByteLength: 20,
  letterSpacing: 24,
  lineHeight: 28,
  lineHeightUnit: 32,
  letterSpacingUnit: 33,
  fontStyle: 34,
  textCase: 35,
  textDecoration: 36,
  decorationStyle: 37,
  _pad: 38,
  decorationColor: 40,
  decorationThickness: 44,
  decorationOffset: 48,
} as const;

// CHROME channel enums (mirror the renderer chrome theme + snap axes). Shared
// with the Rust reader through this one schema.
export const CHROME_THEMES = {
  light: 0,
  dark: 1,
} as const;

export const SNAP_AXES = {
  x: 0,
  y: 1,
} as const;

// Where a chrome label sits along its edge.
export const CHROME_LABEL_ALIGNS = {
  start: 0,
  center: 1,
  end: 2,
} as const;

// How a chrome label is drawn: plain glyphs, or glyphs inside a bordered pill.
export const CHROME_LABEL_STYLES = {
  plain: 0,
  pill: 1,
} as const;

// CHROME channel fixed-record sizes + field offsets. The channel is a header,
// then selectionCount selection records, snapLineCount snap-line records, an
// optional marquee rect (flags.hasMarquee), a retired optional overlay record
// (historical flags.hasFocusDim; readers skip 28 bytes, writers omit it),
// hoverVertexCount hover-CONTOUR vertex records (flags.hasHover),
// labelCount label records, cursorCount cursor records,
// cornerHandleCount corner-handle records, pathVertexCount path-vertex records,
// measureLineCount measure-line records, remoteSelectionCount remote-selection
// records, penGuideCount pen-guide records, layoutGridCount layout-grid records,
// componentSetOutlineCount Component Set outline records, auto-layout mark records, then ONE trailing
// UTF-8 blob the label/cursor records index into by *ByteLen. Every record group
// after the cursors carries no blob content and sits before that trailing blob.
export const CHROME_AUTO_LAYOUT_MARK_KINDS = {
  'content-dash': 0,
  'gap-band': 1,
  'gap-handle': 2,
  'padding-handle': 3,
  'insertion-slot': 4,
} as const;
export const CHROME_AUTO_LAYOUT_MARK_STATES = {
  quiet: 0,
  emphasized: 1,
} as const;
export const CHROME_SCENE_REVEAL_RECORD_SIZE = 12;
export const CHROME_SCENE_REVEAL_OFFSETS = {
  id: 0,
  clip: 4,
  opacity: 8,
} as const;
export const CHROME_AUTO_LAYOUT_MARK_RECORD_SIZE = 40;
export const CHROME_AUTO_LAYOUT_MARK_OFFSETS = {
  x1: 0,
  y1: 4,
  x2: 8,
  y2: 12,
  x3: 16,
  y3: 20,
  x4: 24,
  y4: 28,
  color: 32,
  kind: 36,
  state: 37,
  _pad: 38,
} as const;
export const CHROME_HEADER_SIZE = 44;
export const CHROME_SELECTION_RECORD_SIZE = 28;
export const CHROME_SNAP_LINE_RECORD_SIZE = 16;
export const CHROME_SNAP_CONTACT_RECORD_SIZE = 8;
export const CHROME_MARQUEE_RECT_SIZE = 16;
export const CHROME_FOCUS_DIM_RECORD_SIZE = 28;
export const CHROME_HOVER_VERTEX_RECORD_SIZE = 28;
export const CHROME_LABEL_RECORD_SIZE = 64;
export const CHROME_CURSOR_RECORD_SIZE = 16;
export const CHROME_CORNER_HANDLE_RECORD_SIZE = 40;
export const CHROME_PATH_VERTEX_RECORD_SIZE = 28;
export const CHROME_MEASURE_LINE_RECORD_SIZE = 20;
export const CHROME_REMOTE_SELECTION_RECORD_SIZE = 24;
export const CHROME_PEN_GUIDE_RECORD_SIZE = 20;
export const CHROME_LAYOUT_GRID_RECORD_SIZE = 20;
export const CHROME_COMPONENT_SET_OUTLINE_RECORD_SIZE = 16;

export const CHROME_HEADER_OFFSETS = {
  selectionCount: 0,
  snapLineCount: 2,
  labelCount: 4,
  cursorCount: 6,
  flags: 8,
  theme: 10,
  _pad: 11,
  selectionColor: 12,
  componentSelectionColor: 16,
  cornerHandleCount: 20,
  pathVertexCount: 22,
  measureLineCount: 24,
  remoteSelectionCount: 26,
  penGuideCount: 28,
  layoutGridCount: 30,
  componentSetOutlineCount: 32,
  hoverVertexCount: 34,
  autoLayoutMarkCount: 36,
  sceneRevealCount: 38,
  animationCount: 40,
  animationVersion: 42,
} as const;

export const CHROME_SELECTION_OFFSETS = {
  x: 0,
  y: 4,
  w: 8,
  h: 12,
  rotation: 16,
  skew: 20,
  flags: 24,
  handleMask: 25,
  contourVertexCount: 26,
} as const;

export const CHROME_SNAP_CONTACT_OFFSETS = {
  x: 0,
  y: 4,
} as const;

export const CHROME_SNAP_LINE_OFFSETS = {
  axis: 0,
  _pad: 1,
  contactCount: 2,
  value: 4,
  from: 8,
  to: 12,
} as const;

export const CHROME_MARQUEE_OFFSETS = {
  x: 0,
  y: 4,
  w: 8,
  h: 12,
} as const;

export const CHROME_FOCUS_DIM_OFFSETS = {
  x: 0,
  y: 4,
  w: 8,
  h: 12,
  rotation: 16,
  skew: 20,
  alpha: 24,
} as const;

export const CHROME_HOVER_VERTEX_OFFSETS = {
  ax: 0,
  ay: 4,
  inX: 8,
  inY: 12,
  outX: 16,
  outY: 20,
  flags: 24,
  _pad: 25,
} as const;

export const CHROME_LABEL_OFFSETS = {
  anchorX: 0,
  anchorY: 4,
  tangentX: 8,
  tangentY: 12,
  normalX: 16,
  normalY: 20,
  gapPx: 24,
  fontSizePx: 28,
  color: 32,
  fitBasedVisibility: 36,
  align: 37,
  style: 38,
  _pad: 39,
  textByteLen: 40,
  _pad2: 42,
  pillBackground: 44,
  pillBorder: 48,
  pillPadXPx: 52,
  pillPadYPx: 56,
  pillRadiusPx: 60,
} as const;

export const CHROME_CURSOR_OFFSETS = {
  x: 0,
  y: 4,
  color: 8,
  nameByteLen: 12,
  _pad: 14,
} as const;

export const CHROME_CORNER_HANDLE_OFFSETS = {
  x: 0,
  y: 4,
  w: 8,
  h: 12,
  rotation: 16,
  skew: 20,
  r0: 24,
  r1: 28,
  r2: 32,
  r3: 36,
} as const;

export const CHROME_PATH_VERTEX_OFFSETS = {
  ax: 0,
  ay: 4,
  inX: 8,
  inY: 12,
  outX: 16,
  outY: 20,
  flags: 24,
  _pad: 25,
} as const;

export const CHROME_MEASURE_LINE_OFFSETS = {
  x1: 0,
  y1: 4,
  x2: 8,
  y2: 12,
  flags: 16,
  _pad: 17,
} as const;

export const CHROME_REMOTE_SELECTION_OFFSETS = {
  x: 0,
  y: 4,
  w: 8,
  h: 12,
  rotation: 16,
  color: 20,
} as const;

export const CHROME_PEN_GUIDE_OFFSETS = {
  x1: 0,
  y1: 4,
  x2: 8,
  y2: 12,
  flags: 16,
  _pad: 17,
} as const;

export const CHROME_LAYOUT_GRID_OFFSETS = {
  x: 0,
  y: 4,
  w: 8,
  h: 12,
  color: 16,
} as const;

export const CHROME_COMPONENT_SET_OUTLINE_OFFSETS = {
  x: 0,
  y: 4,
  w: 8,
  h: 12,
} as const;

// CHROME flag-mask bits, derived from each record's `bits` declaration.
export const CHROME_HEADER_FLAGS = {
  HAS_MARQUEE: 0x01,
  HAS_HOVER: 0x02,
  HOVER_USES_COMPONENT_ACCENT: 0x04,
  HAS_FOCUS_DIM: 0x08,
  HAS_FRAME_GROWTH: 0x10,
} as const;
export const CHROME_SELECTION_FLAGS = {
  USES_COMPONENT_ACCENT: 0x01,
  IS_PRIMARY: 0x02,
  SHOW_HANDLES: 0x04,
  IS_DROP_TARGET: 0x08,
} as const;

export const CHROME_HOVER_VERTEX_FLAGS = {
  HAS_IN: 0x01,
  HAS_OUT: 0x02,
  STARTS_SUB_PATH: 0x04,
} as const;
export const CHROME_PATH_VERTEX_FLAGS = {
  HAS_IN: 0x01,
  HAS_OUT: 0x02,
} as const;
export const CHROME_MEASURE_LINE_FLAGS = {
  START_TICK: 0x01,
  END_TICK: 0x02,
  EQUAL_MARK: 0x04,
} as const;
export const CHROME_PEN_GUIDE_FLAGS = {
  IS_RUBBER_BAND: 0x01,
  IS_HINT: 0x02,
  IS_CONNECT: 0x04,
} as const;

// PATH vertex handleFlags bits (handleIn / handleOut present).
export const HANDLE_FLAG_IN = 1;
export const HANDLE_FLAG_OUT = 2;

// In the u16 count of a line's points, a path's outlines, an outline's vertices, a
// text's paragraphs and a paragraph's spans: the count follows the header as a u32.
export const LONG_COUNT = 65535;

// Flag-mask bits, derived from the schema's `bits` declarations (1 << index).
export const HEADER_FLAGS = {
  BULK: 0x01,
} as const;
export const CORE_FLAGS = {
  VISIBLE: 0x01,
  CLIP_CONTENT: 0x02,
  FLIP_HORIZONTAL: 0x04,
  COMPONENT_SET: 0x08,
  COMPONENT_VARIANT: 0x10,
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
  skew: 32,
  opacity: 36,
  cornerRadius: 40,
  cornerSmoothing: 56,
  sectionMask: 60,
  _pad2: 62,
  _reserved: 64,
} as const;

// View constants shared with the Rust core (zoom ladder + LOD thresholds).
// Drift-guarded against src/core/lod.ts + src/config.ts by deltaLayoutV2.test.ts.
export const ZOOM_LADDER = [0.1, 0.25, 0.5, 1, 2, 4, 8] as const;
export const LOD_SHADOWS = 0.25;
export const LOD_SOLID_FILLS = 0.35;
export const LOD_HIDE_TEXT = 0.12;
export const LOD_MIN_LABEL = 0.2;

// Immutable animation resource protocol.
export const ANIMATION_VERSION = 2;
export const ANIMATION_MAGIC = 1296649793;
export const ANIMATION_MAX_BYTES = 16777216;
export const ANIMATION_MAX_PRIMITIVES = 256;
export const ANIMATION_MAX_VARIANTS = 16;
export const ANIMATION_MAX_SAMPLES = 100000;
export const ANIMATION_MAX_FRAMES = 100000;
export const ANIMATION_MAX_POINTS = 65536;
export const ANIMATION_MAX_CLIPS = 1024;
export const ANIMATION_MAX_INSTANCES = 4096;
export const ANIMATION_MAX_TINTS = 256;
export const ANIMATION_MAX_FRAME_GROWTH_TRACKS = 32;
export const ANIMATION_INSTANCE_FLAG_SCREEN = 1;
export const ANIMATION_INSTANCE_FLAG_REDUCED_MOTION = 2;
export const ANIMATION_INSTANCE_FLAG_LABELS = 4;
export const ANIMATION_INSTANCE_FLAG_PLACEMENT_TRANSITION = 8;
export const ANIMATION_INSTANCE_FLAG_TINT_FADE = 16;
export const ANIMATION_INSTANCE_FLAG_FOLLOW_NODE = 32;
export const ANIMATION_EASING_LINEAR = 0;
export const ANIMATION_EASING_EASE_OUT_CUBIC = 1;
export const ANIMATION_FRAME_GROWTH_HEADER_SIZE = 4;
export const ANIMATION_FRAME_GROWTH_HEADER_OFFSET_TRACKS = 0;
export const ANIMATION_FRAME_GROWTH_HEADER_OFFSET_PLACEMENTS = 2;
export const ANIMATION_FRAME_GROWTH_TRACK_SIZE = 44;
export const ANIMATION_FRAME_GROWTH_TRACK_OFFSET_NODE_ID = 0;
export const ANIMATION_FRAME_GROWTH_TRACK_OFFSET_GENERATION = 4;
export const ANIMATION_FRAME_GROWTH_TRACK_OFFSET_PREVIOUS_GENERATION = 8;
export const ANIMATION_FRAME_GROWTH_TRACK_OFFSET_FROM_HEIGHT = 12;
export const ANIMATION_FRAME_GROWTH_TRACK_OFFSET_TO_HEIGHT = 20;
export const ANIMATION_FRAME_GROWTH_TRACK_OFFSET_ELAPSED_MS = 28;
export const ANIMATION_FRAME_GROWTH_TRACK_OFFSET_DURATION_MS = 36;
export const ANIMATION_FRAME_GROWTH_PLACEMENT_SIZE = 72;
export const ANIMATION_FRAME_GROWTH_PLACEMENT_OFFSET_INSTANCE_ID = 0;
export const ANIMATION_FRAME_GROWTH_PLACEMENT_OFFSET_NODE_ID = 4;
export const ANIMATION_FRAME_GROWTH_PLACEMENT_OFFSET_QUAD = 8;
export const ANIMATION_PLACEMENT_TRANSITION_SIZE = 40;
export const ANIMATION_PLACEMENT_TRANSITION_OFFSET_START_MS = 0;
export const ANIMATION_PLACEMENT_TRANSITION_OFFSET_DURATION_MS = 4;
export const ANIMATION_PLACEMENT_TRANSITION_OFFSET_FROM0 = 8;
export const ANIMATION_PLACEMENT_TRANSITION_OFFSET_FROM1 = 24;
export const ANIMATION_FOLLOW_NODE_SIZE = 4;
export const ANIMATION_FOLLOW_NODE_OFFSET_NODE_ID = 0;
export const ANIMATION_TINT_FADE_SIZE = 16;
export const ANIMATION_TINT_FADE_OFFSET_START_MS = 0;
export const ANIMATION_TINT_FADE_OFFSET_DURATION_MS = 4;
export const ANIMATION_TINT_FADE_OFFSET_OPACITY = 8;
export const ANIMATION_TINT_FADE_OFFSET_EASING = 12;
export const ANIMATION_INSTANCE_SIZE = 56;
export const ANIMATION_INSTANCE_OFFSET_ID = 0;
export const ANIMATION_INSTANCE_OFFSET_GENERATION = 4;
export const ANIMATION_INSTANCE_OFFSET_CLIP_ID = 8;
export const ANIMATION_INSTANCE_OFFSET_ELAPSED_MS = 12;
export const ANIMATION_INSTANCE_OFFSET_FLAGS = 16;
export const ANIMATION_INSTANCE_OFFSET_PLACEMENT0 = 20;
export const ANIMATION_INSTANCE_OFFSET_PLACEMENT1 = 36;
export const ANIMATION_INSTANCE_OFFSET_TINT_COUNT = 52;
export const ANIMATION_HEADER_SIZE = 64;
export const ANIMATION_HEADER_OFFSET_MAGIC = 0;
export const ANIMATION_HEADER_OFFSET_VERSION = 4;
export const ANIMATION_HEADER_OFFSET_BYTE_LENGTH = 8;
export const ANIMATION_HEADER_OFFSET_DURATION_MS = 12;
export const ANIMATION_HEADER_OFFSET_INTRO_DURATION_MS = 16;
export const ANIMATION_HEADER_OFFSET_FLAGS = 20;
export const ANIMATION_HEADER_OFFSET_BOUNDS = 24;
export const ANIMATION_HEADER_OFFSET_CLIP = 40;
export const ANIMATION_HEADER_OFFSET_PRIMITIVE_COUNT = 56;
export const ANIMATION_HEADER_OFFSET_REDUCED_PRIMITIVE_COUNT = 60;
export const ANIMATION_PRIMITIVE_SIZE = 48;
export const ANIMATION_PRIMITIVE_OFFSET_KIND = 0;
export const ANIMATION_PRIMITIVE_OFFSET_TINT_SLOT = 4;
export const ANIMATION_PRIMITIVE_OFFSET_BOUNDS = 8;
export const ANIMATION_PRIMITIVE_OFFSET_SAMPLE_COUNT = 24;
export const ANIMATION_PRIMITIVE_OFFSET_VARIANT_COUNT = 28;
export const ANIMATION_PRIMITIVE_OFFSET_POINT_COUNT = 32;
export const ANIMATION_PRIMITIVE_OFFSET_CLOSED = 36;
export const ANIMATION_PRIMITIVE_OFFSET_WIDTH_CSS_PX = 40;
export const ANIMATION_PRIMITIVE_OFFSET_RADIUS = 44;
export const ANIMATION_SAMPLE_SIZE = 32;
export const ANIMATION_SAMPLE_OFFSET_TIME_MS = 0;
export const ANIMATION_SAMPLE_OFFSET_A = 4;
export const ANIMATION_SAMPLE_OFFSET_B = 8;
export const ANIMATION_SAMPLE_OFFSET_C = 12;
export const ANIMATION_SAMPLE_OFFSET_D = 16;
export const ANIMATION_SAMPLE_OFFSET_E = 20;
export const ANIMATION_SAMPLE_OFFSET_F = 24;
export const ANIMATION_SAMPLE_OFFSET_OPACITY = 28;
export const ANIMATION_VARIANT_SIZE = 24;
export const ANIMATION_VARIANT_OFFSET_DENSITY = 0;
export const ANIMATION_VARIANT_OFFSET_ASSET_ID = 4;
export const ANIMATION_VARIANT_OFFSET_WIDTH = 8;
export const ANIMATION_VARIANT_OFFSET_HEIGHT = 12;
export const ANIMATION_VARIANT_OFFSET_PADDING = 16;
export const ANIMATION_VARIANT_OFFSET_FRAME_COUNT = 20;
export const ANIMATION_FRAME_SIZE = 20;
export const ANIMATION_FRAME_OFFSET_TIME_MS = 0;
export const ANIMATION_FRAME_OFFSET_RECT = 4;
export const ANIMATION_POINT_SIZE = 8;
export const ANIMATION_POINT_OFFSET_X = 0;
export const ANIMATION_POINT_OFFSET_Y = 4;
