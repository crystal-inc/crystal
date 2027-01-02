// GENERATED: edit schema/delta-v2.json
#![allow(dead_code)]

// Magic 'GLZD' bytes read little-endian as a u32.
pub const DELTA_MAGIC_LE: u32 = 0x445a4c47;
pub const DELTA_MAGIC_BYTES: [u8; 4] = [0x47, 0x4c, 0x5a, 0x44];
pub const DELTA_V2_VERSION: u16 = 18;

pub const HEADER_SIZE: usize = 12;
pub const RECORD_TAG_V2_SIZE: usize = 8;
pub const UPSERT_CORE_SIZE: usize = 68;
pub const REMOVE_SIZE: usize = 4;

// Absolute x/y patch for an existing node in an incremental buffer.
pub const POSITION_RECORD_SIZE: usize = 12;
pub const POSITION_OFFSET_ID: usize = 0;
pub const POSITION_OFFSET_X: usize = 4;
pub const POSITION_OFFSET_Y: usize = 8;

// Fixed RADIAL section record: polygon/star parametric shape data.
pub const RADIAL_RECORD_SIZE: usize = 8;
pub const RADIAL_OFFSET_POINT_COUNT: usize = 0;
pub const RADIAL_OFFSET_FLAGS: usize = 2;
pub const RADIAL_OFFSET__PAD: usize = 3;
pub const RADIAL_OFFSET_INNER_RATIO: usize = 4;
pub const RADIAL_FLAG_HAS_INNER_RATIO: u8 = 0x01;

// Fixed normalized instance-override section records.
pub const INSTANCE_OVERRIDE_HEADER_SIZE: usize = 10;
pub const INSTANCE_OVERRIDE_HEADER_OFFSET_HASH_HIGH: usize = 0;
pub const INSTANCE_OVERRIDE_HEADER_OFFSET_HASH_LOW: usize = 4;
pub const INSTANCE_OVERRIDE_HEADER_OFFSET_COUNT: usize = 8;
pub const INSTANCE_OVERRIDE_RECORD_SIZE: usize = 60;
pub const INSTANCE_OVERRIDE_RECORD_OFFSET_SOURCE_ID: usize = 0;
pub const INSTANCE_OVERRIDE_RECORD_OFFSET_CORE_MASK: usize = 4;
pub const INSTANCE_OVERRIDE_RECORD_OFFSET_SECTION_MASK: usize = 6;
pub const INSTANCE_OVERRIDE_RECORD_OFFSET_SCOPE_COUNT: usize = 8;
pub const INSTANCE_OVERRIDE_RECORD_OFFSET__SCOPE_PAD: usize = 10;
pub const INSTANCE_OVERRIDE_RECORD_OFFSET_OPACITY: usize = 12;
pub const INSTANCE_OVERRIDE_RECORD_OFFSET_VISIBLE: usize = 16;
pub const INSTANCE_OVERRIDE_RECORD_OFFSET_CLIP_CONTENT: usize = 17;
pub const INSTANCE_OVERRIDE_RECORD_OFFSET_BLEND_MODE: usize = 18;
pub const INSTANCE_OVERRIDE_RECORD_OFFSET__PAD: usize = 19;
pub const INSTANCE_OVERRIDE_RECORD_OFFSET_INSTANCE_VARIANT: usize = 20;
pub const INSTANCE_OVERRIDE_RECORD_OFFSET_CORNER_RADIUS: usize = 24;
pub const INSTANCE_OVERRIDE_RECORD_OFFSET_CORNER_SMOOTHING: usize = 40;
pub const INSTANCE_OVERRIDE_RECORD_OFFSET_WIDTH: usize = 44;
pub const INSTANCE_OVERRIDE_RECORD_OFFSET_HEIGHT: usize = 48;
pub const INSTANCE_OVERRIDE_RECORD_OFFSET_X: usize = 52;
pub const INSTANCE_OVERRIDE_RECORD_OFFSET_Y: usize = 56;
pub const INSTANCE_OVERRIDE_CORE_FLAG_OPACITY: u16 = 0x01;
pub const INSTANCE_OVERRIDE_CORE_FLAG_VISIBLE: u16 = 0x02;
pub const INSTANCE_OVERRIDE_CORE_FLAG_CLIP_CONTENT: u16 = 0x04;
pub const INSTANCE_OVERRIDE_CORE_FLAG_BLEND_MODE: u16 = 0x08;
pub const INSTANCE_OVERRIDE_CORE_FLAG_INSTANCE_VARIANT: u16 = 0x10;
pub const INSTANCE_OVERRIDE_CORE_FLAG_CORNER_RADIUS: u16 = 0x20;
pub const INSTANCE_OVERRIDE_CORE_FLAG_CORNER_SMOOTHING: u16 = 0x40;
pub const INSTANCE_OVERRIDE_CORE_FLAG_WIDTH: u16 = 0x80;
pub const INSTANCE_OVERRIDE_CORE_FLAG_HEIGHT: u16 = 0x100;
pub const INSTANCE_OVERRIDE_CORE_FLAG_X: u16 = 0x200;
pub const INSTANCE_OVERRIDE_CORE_FLAG_Y: u16 = 0x400;

pub const OP_UPSERT: u8 = 1;
pub const OP_REMOVE: u8 = 2;
pub const OP_REORDER: u8 = 3;
pub const OP_POSITION: u8 = 4;
pub const OP_FILLS: u8 = 5;

pub const KIND_RECT: u8 = 1;
pub const KIND_FRAME: u8 = 2;
pub const KIND_ELLIPSE: u8 = 3;
pub const KIND_LINE: u8 = 4;
pub const KIND_ARROW: u8 = 5;
pub const KIND_PATH: u8 = 6;
pub const KIND_SLICE: u8 = 7;
pub const KIND_SECTION: u8 = 8;
pub const KIND_IMAGE: u8 = 9;
pub const KIND_TEXT: u8 = 10;
pub const KIND_INSTANCE: u8 = 11;
pub const KIND_GROUP: u8 = 12;
pub const KIND_POLYGON: u8 = 13;
pub const KIND_STAR: u8 = 14;

pub const PAINT_SOLID: u8 = 1;
pub const PAINT_LINEAR: u8 = 2;
pub const PAINT_RADIAL: u8 = 3;
pub const PAINT_ANGULAR: u8 = 4;
pub const PAINT_DIAMOND: u8 = 5;
pub const PAINT_IMAGE: u8 = 6;
pub const PAINT_PROGRAM: u8 = 7;

pub const EFFECT_DROP_SHADOW: u8 = 1;
pub const EFFECT_INNER_SHADOW: u8 = 2;
pub const EFFECT_BLUR: u8 = 3;
pub const EFFECT_BACKGROUND_BLUR: u8 = 4;
pub const EFFECT_PROGRAM: u8 = 5;

pub const BLEND_PASS_THROUGH: u8 = 0;
pub const BLEND_NORMAL: u8 = 1;
pub const BLEND_MULTIPLY: u8 = 2;
pub const BLEND_SCREEN: u8 = 3;
pub const BLEND_OVERLAY: u8 = 4;
pub const BLEND_DARKEN: u8 = 5;
pub const BLEND_LIGHTEN: u8 = 6;
pub const BLEND_COLOR_DODGE: u8 = 7;
pub const BLEND_COLOR_BURN: u8 = 8;
pub const BLEND_HARD_LIGHT: u8 = 9;
pub const BLEND_SOFT_LIGHT: u8 = 10;
pub const BLEND_DIFFERENCE: u8 = 11;
pub const BLEND_EXCLUSION: u8 = 12;
pub const BLEND_HUE: u8 = 13;
pub const BLEND_SATURATION: u8 = 14;
pub const BLEND_COLOR: u8 = 15;
pub const BLEND_LUMINOSITY: u8 = 16;
pub const BLEND_LINEAR_DODGE: u8 = 17;
pub const BLEND_LINEAR_BURN: u8 = 18;

// UPSERT v2 sectionMask bits, which variable sections follow the CORE block.
pub const SECTION_BIT_FILLS: u16 = 1;
pub const SECTION_BIT_STROKES: u16 = 2;
pub const SECTION_BIT_EFFECTS: u16 = 4;
pub const SECTION_BIT_POINTS: u16 = 8;
pub const SECTION_BIT_PATH: u16 = 16;
pub const SECTION_BIT_IMAGE: u16 = 32;
pub const SECTION_BIT_TEXT: u16 = 64;
pub const SECTION_BIT_COMPONENT_PROPS: u16 = 128;
pub const SECTION_BIT_RADIAL: u16 = 256;
pub const SECTION_BIT_INSTANCE_OVERRIDES: u16 = 512;

// Section sub-enums (stroke alignment, endpoints, path vertex types, fill
// rules, image fits): shared with the TS writer through this one schema.
pub const STROKE_POSITION_CENTER: u8 = 0;
pub const STROKE_POSITION_INSIDE: u8 = 1;
pub const STROKE_POSITION_OUTSIDE: u8 = 2;

pub const STROKE_CAP_BUTT: u8 = 0;
pub const STROKE_CAP_ROUND: u8 = 1;
pub const STROKE_CAP_SQUARE: u8 = 2;

pub const ENDPOINT_NONE: u8 = 0;
pub const ENDPOINT_ARROW: u8 = 1;
pub const ENDPOINT_CIRCLE: u8 = 2;
pub const ENDPOINT_ROUND: u8 = 3;

pub const VERTEX_STRAIGHT: u8 = 0;
pub const VERTEX_MIRRORED: u8 = 1;
pub const VERTEX_ASYMMETRIC: u8 = 2;
pub const VERTEX_DISCONNECTED: u8 = 3;

pub const FILL_RULE_NONZERO: u8 = 0;
pub const FILL_RULE_EVENODD: u8 = 1;

pub const IMAGE_FIT_FILL: u8 = 0;
pub const IMAGE_FIT_CONTAIN: u8 = 1;
pub const IMAGE_FIT_COVER: u8 = 2;
pub const IMAGE_FIT_CROP: u8 = 3;
pub const IMAGE_FIT_TILE: u8 = 4;

// TEXT section sub-enums (mirror the engine text-schema unions). Shared with
// the TS writer through this one schema.
pub const TEXT_ALIGN_LEFT: u8 = 0;
pub const TEXT_ALIGN_CENTER: u8 = 1;
pub const TEXT_ALIGN_RIGHT: u8 = 2;
pub const TEXT_ALIGN_JUSTIFY: u8 = 3;

pub const TEXT_CASE_NONE: u8 = 0;
pub const TEXT_CASE_UPPER: u8 = 1;
pub const TEXT_CASE_LOWER: u8 = 2;
pub const TEXT_CASE_TITLE: u8 = 3;
pub const TEXT_CASE_SMALL_CAPS: u8 = 4;

pub const TEXT_DECORATION_NONE: u8 = 0;
pub const TEXT_DECORATION_UNDERLINE: u8 = 1;
pub const TEXT_DECORATION_STRIKE: u8 = 2;
pub const TEXT_DECORATION_UNDERLINE_STRIKE: u8 = 3;

pub const LINE_HEIGHT_UNIT_AUTO: u8 = 0;
pub const LINE_HEIGHT_UNIT_PX: u8 = 1;
pub const LINE_HEIGHT_UNIT_PERCENT: u8 = 2;

pub const LETTER_SPACING_UNIT_PX: u8 = 0;
pub const LETTER_SPACING_UNIT_PERCENT: u8 = 1;

pub const VERTICAL_ALIGN_TOP: u8 = 0;
pub const VERTICAL_ALIGN_MIDDLE: u8 = 1;
pub const VERTICAL_ALIGN_BOTTOM: u8 = 2;

pub const TEXT_TRUNCATION_NONE: u8 = 0;
pub const TEXT_TRUNCATION_ENDING: u8 = 1;

pub const AUTO_RESIZE_FIXED: u8 = 0;
pub const AUTO_RESIZE_AUTO_HEIGHT: u8 = 1;
pub const AUTO_RESIZE_AUTO_WIDTH: u8 = 2;
pub const AUTO_RESIZE_AUTO_BOTH: u8 = 3;

pub const LIST_STYLE_NONE: u8 = 0;
pub const LIST_STYLE_DOT: u8 = 1;
pub const LIST_STYLE_DASH: u8 = 2;
pub const LIST_STYLE_CIRCLE: u8 = 3;
pub const LIST_STYLE_DECIMAL: u8 = 4;
pub const LIST_STYLE_LOWER_ALPHA: u8 = 5;
pub const LIST_STYLE_UPPER_ALPHA: u8 = 6;
pub const LIST_STYLE_LOWER_ROMAN: u8 = 7;
pub const LIST_STYLE_UPPER_ROMAN: u8 = 8;

// TEXT section fixed-record sizes + field offsets. The section is a container
// header, then paragraphCount paragraphs (each a header + spanCount spans),
// then ONE trailing UTF-8 blob the spans index into via [runningOffset, +byteLen).
pub const TEXT_CONTAINER_HEADER_SIZE: usize = 12;
pub const TEXT_PARAGRAPH_HEADER_SIZE: usize = 16;
pub const TEXT_SPAN_RECORD_SIZE: usize = 52;

pub const TEXT_CONTAINER_OFFSET_AUTORESIZE: usize = 0;
pub const TEXT_CONTAINER_OFFSET_VERTICALALIGN: usize = 1;
pub const TEXT_CONTAINER_OFFSET_TEXTTRUNCATION: usize = 2;
pub const TEXT_CONTAINER_OFFSET__PAD: usize = 3;
pub const TEXT_CONTAINER_OFFSET_MAXLINES: usize = 4;
pub const TEXT_CONTAINER_OFFSET_PARAGRAPHCOUNT: usize = 8;
pub const TEXT_CONTAINER_OFFSET__PAD2: usize = 10;

pub const TEXT_PARAGRAPH_OFFSET_SPANCOUNT: usize = 0;
pub const TEXT_PARAGRAPH_OFFSET_TEXTALIGN: usize = 2;
pub const TEXT_PARAGRAPH_OFFSET_LISTSTYLE: usize = 3;
pub const TEXT_PARAGRAPH_OFFSET_PARAGRAPHSPACING: usize = 4;
pub const TEXT_PARAGRAPH_OFFSET_PARAGRAPHINDENT: usize = 8;
pub const TEXT_PARAGRAPH_OFFSET_LISTLEVEL: usize = 12;
pub const TEXT_PARAGRAPH_OFFSET_FLAGS: usize = 14;

pub const TEXT_SPAN_OFFSET_FONTID: usize = 0;
pub const TEXT_SPAN_OFFSET_PMSTART: usize = 4;
pub const TEXT_SPAN_OFFSET_BYTELEN: usize = 8;
pub const TEXT_SPAN_OFFSET_FONTSIZE: usize = 12;
pub const TEXT_SPAN_OFFSET_FONTWEIGHT: usize = 16;
pub const TEXT_SPAN_OFFSET_FILLSBYTELENGTH: usize = 20;
pub const TEXT_SPAN_OFFSET_LETTERSPACING: usize = 24;
pub const TEXT_SPAN_OFFSET_LINEHEIGHT: usize = 28;
pub const TEXT_SPAN_OFFSET_LINEHEIGHTUNIT: usize = 32;
pub const TEXT_SPAN_OFFSET_LETTERSPACINGUNIT: usize = 33;
pub const TEXT_SPAN_OFFSET_FONTSTYLE: usize = 34;
pub const TEXT_SPAN_OFFSET_TEXTCASE: usize = 35;
pub const TEXT_SPAN_OFFSET_TEXTDECORATION: usize = 36;
pub const TEXT_SPAN_OFFSET_DECORATIONSTYLE: usize = 37;
pub const TEXT_SPAN_OFFSET__PAD: usize = 38;
pub const TEXT_SPAN_OFFSET_DECORATIONCOLOR: usize = 40;
pub const TEXT_SPAN_OFFSET_DECORATIONTHICKNESS: usize = 44;
pub const TEXT_SPAN_OFFSET_DECORATIONOFFSET: usize = 48;

// CHROME channel enums (mirror the renderer chrome theme + snap axes). Shared
// with the TS writer through this one schema.
pub const CHROME_THEME_LIGHT: u8 = 0;
pub const CHROME_THEME_DARK: u8 = 1;

pub const SNAP_AXIS_X: u8 = 0;
pub const SNAP_AXIS_Y: u8 = 1;

// Where a chrome label sits along its edge.
pub const CHROME_LABEL_ALIGN_START: u8 = 0;
pub const CHROME_LABEL_ALIGN_CENTER: u8 = 1;
pub const CHROME_LABEL_ALIGN_END: u8 = 2;

// How a chrome label is drawn: plain glyphs, or glyphs inside a bordered pill.
pub const CHROME_LABEL_STYLE_PLAIN: u8 = 0;
pub const CHROME_LABEL_STYLE_PILL: u8 = 1;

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
pub const CHROME_AUTO_LAYOUT_MARK_KIND_CONTENT_DASH: u8 = 0;
pub const CHROME_AUTO_LAYOUT_MARK_KIND_GAP_BAND: u8 = 1;
pub const CHROME_AUTO_LAYOUT_MARK_KIND_GAP_HANDLE: u8 = 2;
pub const CHROME_AUTO_LAYOUT_MARK_KIND_PADDING_HANDLE: u8 = 3;
pub const CHROME_AUTO_LAYOUT_MARK_KIND_INSERTION_SLOT: u8 = 4;
pub const CHROME_AUTO_LAYOUT_MARK_STATE_QUIET: u8 = 0;
pub const CHROME_AUTO_LAYOUT_MARK_STATE_EMPHASIZED: u8 = 1;
pub const CHROME_SCENE_REVEAL_RECORD_SIZE: usize = 12;
pub const CHROME_SCENE_REVEAL_OFFSET_ID: usize = 0;
pub const CHROME_SCENE_REVEAL_OFFSET_CLIP: usize = 4;
pub const CHROME_SCENE_REVEAL_OFFSET_OPACITY: usize = 8;
pub const CHROME_AUTO_LAYOUT_MARK_RECORD_SIZE: usize = 40;
pub const CHROME_AUTO_LAYOUT_MARK_OFFSET_X1: usize = 0;
pub const CHROME_AUTO_LAYOUT_MARK_OFFSET_Y1: usize = 4;
pub const CHROME_AUTO_LAYOUT_MARK_OFFSET_X2: usize = 8;
pub const CHROME_AUTO_LAYOUT_MARK_OFFSET_Y2: usize = 12;
pub const CHROME_AUTO_LAYOUT_MARK_OFFSET_X3: usize = 16;
pub const CHROME_AUTO_LAYOUT_MARK_OFFSET_Y3: usize = 20;
pub const CHROME_AUTO_LAYOUT_MARK_OFFSET_X4: usize = 24;
pub const CHROME_AUTO_LAYOUT_MARK_OFFSET_Y4: usize = 28;
pub const CHROME_AUTO_LAYOUT_MARK_OFFSET_COLOR: usize = 32;
pub const CHROME_AUTO_LAYOUT_MARK_OFFSET_KIND: usize = 36;
pub const CHROME_AUTO_LAYOUT_MARK_OFFSET_STATE: usize = 37;
pub const CHROME_AUTO_LAYOUT_MARK_OFFSET__PAD: usize = 38;
pub const CHROME_HEADER_SIZE: usize = 44;
pub const CHROME_SELECTION_RECORD_SIZE: usize = 28;
pub const CHROME_SNAP_LINE_RECORD_SIZE: usize = 16;
pub const CHROME_SNAP_CONTACT_RECORD_SIZE: usize = 8;
pub const CHROME_MARQUEE_RECT_SIZE: usize = 16;
pub const CHROME_FOCUS_DIM_RECORD_SIZE: usize = 28;
pub const CHROME_HOVER_VERTEX_RECORD_SIZE: usize = 28;
pub const CHROME_LABEL_RECORD_SIZE: usize = 64;
pub const CHROME_CURSOR_RECORD_SIZE: usize = 16;
pub const CHROME_CORNER_HANDLE_RECORD_SIZE: usize = 40;
pub const CHROME_PATH_VERTEX_RECORD_SIZE: usize = 28;
pub const CHROME_MEASURE_LINE_RECORD_SIZE: usize = 20;
pub const CHROME_REMOTE_SELECTION_RECORD_SIZE: usize = 24;
pub const CHROME_PEN_GUIDE_RECORD_SIZE: usize = 20;
pub const CHROME_LAYOUT_GRID_RECORD_SIZE: usize = 20;
pub const CHROME_COMPONENT_SET_OUTLINE_RECORD_SIZE: usize = 16;

pub const CHROME_HEADER_OFFSET_SELECTIONCOUNT: usize = 0;
pub const CHROME_HEADER_OFFSET_SNAPLINECOUNT: usize = 2;
pub const CHROME_HEADER_OFFSET_LABELCOUNT: usize = 4;
pub const CHROME_HEADER_OFFSET_CURSORCOUNT: usize = 6;
pub const CHROME_HEADER_OFFSET_FLAGS: usize = 8;
pub const CHROME_HEADER_OFFSET_THEME: usize = 10;
pub const CHROME_HEADER_OFFSET__PAD: usize = 11;
pub const CHROME_HEADER_OFFSET_SELECTIONCOLOR: usize = 12;
pub const CHROME_HEADER_OFFSET_COMPONENTSELECTIONCOLOR: usize = 16;
pub const CHROME_HEADER_OFFSET_CORNERHANDLECOUNT: usize = 20;
pub const CHROME_HEADER_OFFSET_PATHVERTEXCOUNT: usize = 22;
pub const CHROME_HEADER_OFFSET_MEASURELINECOUNT: usize = 24;
pub const CHROME_HEADER_OFFSET_REMOTESELECTIONCOUNT: usize = 26;
pub const CHROME_HEADER_OFFSET_PENGUIDECOUNT: usize = 28;
pub const CHROME_HEADER_OFFSET_LAYOUTGRIDCOUNT: usize = 30;
pub const CHROME_HEADER_OFFSET_COMPONENTSETOUTLINECOUNT: usize = 32;
pub const CHROME_HEADER_OFFSET_HOVERVERTEXCOUNT: usize = 34;
pub const CHROME_HEADER_OFFSET_AUTOLAYOUTMARKCOUNT: usize = 36;
pub const CHROME_HEADER_OFFSET_SCENEREVEALCOUNT: usize = 38;
pub const CHROME_HEADER_OFFSET_ANIMATIONCOUNT: usize = 40;
pub const CHROME_HEADER_OFFSET_ANIMATIONVERSION: usize = 42;

pub const CHROME_SELECTION_OFFSET_X: usize = 0;
pub const CHROME_SELECTION_OFFSET_Y: usize = 4;
pub const CHROME_SELECTION_OFFSET_W: usize = 8;
pub const CHROME_SELECTION_OFFSET_H: usize = 12;
pub const CHROME_SELECTION_OFFSET_ROTATION: usize = 16;
pub const CHROME_SELECTION_OFFSET_SKEW: usize = 20;
pub const CHROME_SELECTION_OFFSET_FLAGS: usize = 24;
pub const CHROME_SELECTION_OFFSET_HANDLEMASK: usize = 25;
pub const CHROME_SELECTION_OFFSET_CONTOURVERTEXCOUNT: usize = 26;

pub const CHROME_SNAP_LINE_OFFSET_AXIS: usize = 0;
pub const CHROME_SNAP_LINE_OFFSET__PAD: usize = 1;
pub const CHROME_SNAP_LINE_OFFSET_CONTACTCOUNT: usize = 2;
pub const CHROME_SNAP_LINE_OFFSET_VALUE: usize = 4;
pub const CHROME_SNAP_LINE_OFFSET_FROM: usize = 8;
pub const CHROME_SNAP_LINE_OFFSET_TO: usize = 12;
pub const CHROME_SNAP_CONTACT_OFFSET_X: usize = 0;
pub const CHROME_SNAP_CONTACT_OFFSET_Y: usize = 4;

pub const CHROME_MARQUEE_OFFSET_X: usize = 0;
pub const CHROME_MARQUEE_OFFSET_Y: usize = 4;
pub const CHROME_MARQUEE_OFFSET_W: usize = 8;
pub const CHROME_MARQUEE_OFFSET_H: usize = 12;

pub const CHROME_FOCUS_DIM_OFFSET_X: usize = 0;
pub const CHROME_FOCUS_DIM_OFFSET_Y: usize = 4;
pub const CHROME_FOCUS_DIM_OFFSET_W: usize = 8;
pub const CHROME_FOCUS_DIM_OFFSET_H: usize = 12;
pub const CHROME_FOCUS_DIM_OFFSET_ROTATION: usize = 16;
pub const CHROME_FOCUS_DIM_OFFSET_SKEW: usize = 20;
pub const CHROME_FOCUS_DIM_OFFSET_ALPHA: usize = 24;

pub const CHROME_HOVER_VERTEX_OFFSET_AX: usize = 0;
pub const CHROME_HOVER_VERTEX_OFFSET_AY: usize = 4;
pub const CHROME_HOVER_VERTEX_OFFSET_INX: usize = 8;
pub const CHROME_HOVER_VERTEX_OFFSET_INY: usize = 12;
pub const CHROME_HOVER_VERTEX_OFFSET_OUTX: usize = 16;
pub const CHROME_HOVER_VERTEX_OFFSET_OUTY: usize = 20;
pub const CHROME_HOVER_VERTEX_OFFSET_FLAGS: usize = 24;
pub const CHROME_HOVER_VERTEX_OFFSET__PAD: usize = 25;

pub const CHROME_LABEL_OFFSET_ANCHORX: usize = 0;
pub const CHROME_LABEL_OFFSET_ANCHORY: usize = 4;
pub const CHROME_LABEL_OFFSET_TANGENTX: usize = 8;
pub const CHROME_LABEL_OFFSET_TANGENTY: usize = 12;
pub const CHROME_LABEL_OFFSET_NORMALX: usize = 16;
pub const CHROME_LABEL_OFFSET_NORMALY: usize = 20;
pub const CHROME_LABEL_OFFSET_GAPPX: usize = 24;
pub const CHROME_LABEL_OFFSET_FONTSIZEPX: usize = 28;
pub const CHROME_LABEL_OFFSET_COLOR: usize = 32;
pub const CHROME_LABEL_OFFSET_FITBASEDVISIBILITY: usize = 36;
pub const CHROME_LABEL_OFFSET_ALIGN: usize = 37;
pub const CHROME_LABEL_OFFSET_STYLE: usize = 38;
pub const CHROME_LABEL_OFFSET__PAD: usize = 39;
pub const CHROME_LABEL_OFFSET_TEXTBYTELEN: usize = 40;
pub const CHROME_LABEL_OFFSET__PAD2: usize = 42;
pub const CHROME_LABEL_OFFSET_PILLBACKGROUND: usize = 44;
pub const CHROME_LABEL_OFFSET_PILLBORDER: usize = 48;
pub const CHROME_LABEL_OFFSET_PILLPADXPX: usize = 52;
pub const CHROME_LABEL_OFFSET_PILLPADYPX: usize = 56;
pub const CHROME_LABEL_OFFSET_PILLRADIUSPX: usize = 60;

pub const CHROME_CURSOR_OFFSET_X: usize = 0;
pub const CHROME_CURSOR_OFFSET_Y: usize = 4;
pub const CHROME_CURSOR_OFFSET_COLOR: usize = 8;
pub const CHROME_CURSOR_OFFSET_NAMEBYTELEN: usize = 12;
pub const CHROME_CURSOR_OFFSET__PAD: usize = 14;

pub const CHROME_CORNER_HANDLE_OFFSET_X: usize = 0;
pub const CHROME_CORNER_HANDLE_OFFSET_Y: usize = 4;
pub const CHROME_CORNER_HANDLE_OFFSET_W: usize = 8;
pub const CHROME_CORNER_HANDLE_OFFSET_H: usize = 12;
pub const CHROME_CORNER_HANDLE_OFFSET_ROTATION: usize = 16;
pub const CHROME_CORNER_HANDLE_OFFSET_SKEW: usize = 20;
pub const CHROME_CORNER_HANDLE_OFFSET_R0: usize = 24;
pub const CHROME_CORNER_HANDLE_OFFSET_R1: usize = 28;
pub const CHROME_CORNER_HANDLE_OFFSET_R2: usize = 32;
pub const CHROME_CORNER_HANDLE_OFFSET_R3: usize = 36;

pub const CHROME_PATH_VERTEX_OFFSET_AX: usize = 0;
pub const CHROME_PATH_VERTEX_OFFSET_AY: usize = 4;
pub const CHROME_PATH_VERTEX_OFFSET_INX: usize = 8;
pub const CHROME_PATH_VERTEX_OFFSET_INY: usize = 12;
pub const CHROME_PATH_VERTEX_OFFSET_OUTX: usize = 16;
pub const CHROME_PATH_VERTEX_OFFSET_OUTY: usize = 20;
pub const CHROME_PATH_VERTEX_OFFSET_FLAGS: usize = 24;
pub const CHROME_PATH_VERTEX_OFFSET__PAD: usize = 25;

pub const CHROME_MEASURE_LINE_OFFSET_X1: usize = 0;
pub const CHROME_MEASURE_LINE_OFFSET_Y1: usize = 4;
pub const CHROME_MEASURE_LINE_OFFSET_X2: usize = 8;
pub const CHROME_MEASURE_LINE_OFFSET_Y2: usize = 12;
pub const CHROME_MEASURE_LINE_OFFSET_FLAGS: usize = 16;
pub const CHROME_MEASURE_LINE_OFFSET__PAD: usize = 17;

pub const CHROME_REMOTE_SELECTION_OFFSET_X: usize = 0;
pub const CHROME_REMOTE_SELECTION_OFFSET_Y: usize = 4;
pub const CHROME_REMOTE_SELECTION_OFFSET_W: usize = 8;
pub const CHROME_REMOTE_SELECTION_OFFSET_H: usize = 12;
pub const CHROME_REMOTE_SELECTION_OFFSET_ROTATION: usize = 16;
pub const CHROME_REMOTE_SELECTION_OFFSET_COLOR: usize = 20;

pub const CHROME_PEN_GUIDE_OFFSET_X1: usize = 0;
pub const CHROME_PEN_GUIDE_OFFSET_Y1: usize = 4;
pub const CHROME_PEN_GUIDE_OFFSET_X2: usize = 8;
pub const CHROME_PEN_GUIDE_OFFSET_Y2: usize = 12;
pub const CHROME_PEN_GUIDE_OFFSET_FLAGS: usize = 16;
pub const CHROME_PEN_GUIDE_OFFSET__PAD: usize = 17;

pub const CHROME_LAYOUT_GRID_OFFSET_X: usize = 0;
pub const CHROME_LAYOUT_GRID_OFFSET_Y: usize = 4;
pub const CHROME_LAYOUT_GRID_OFFSET_W: usize = 8;
pub const CHROME_LAYOUT_GRID_OFFSET_H: usize = 12;
pub const CHROME_LAYOUT_GRID_OFFSET_COLOR: usize = 16;

pub const CHROME_COMPONENT_SET_OUTLINE_OFFSET_X: usize = 0;
pub const CHROME_COMPONENT_SET_OUTLINE_OFFSET_Y: usize = 4;
pub const CHROME_COMPONENT_SET_OUTLINE_OFFSET_W: usize = 8;
pub const CHROME_COMPONENT_SET_OUTLINE_OFFSET_H: usize = 12;

// CHROME flag-mask bits, derived from each record's `bits` declaration.
pub const CHROME_HEADER_FLAG_HAS_MARQUEE: u16 = 0x01;
pub const CHROME_HEADER_FLAG_HAS_HOVER: u16 = 0x02;
pub const CHROME_HEADER_FLAG_HOVER_USES_COMPONENT_ACCENT: u16 = 0x04;
pub const CHROME_HEADER_FLAG_HAS_FOCUS_DIM: u16 = 0x08;
pub const CHROME_HEADER_FLAG_HAS_FRAME_GROWTH: u16 = 0x10;
pub const CHROME_SELECTION_FLAG_USES_COMPONENT_ACCENT: u8 = 0x01;
pub const CHROME_SELECTION_FLAG_IS_PRIMARY: u8 = 0x02;
pub const CHROME_SELECTION_FLAG_SHOW_HANDLES: u8 = 0x04;
pub const CHROME_SELECTION_FLAG_IS_DROP_TARGET: u8 = 0x08;

pub const CHROME_HOVER_VERTEX_FLAG_HAS_IN: u8 = 0x01;
pub const CHROME_HOVER_VERTEX_FLAG_HAS_OUT: u8 = 0x02;
pub const CHROME_HOVER_VERTEX_FLAG_STARTS_SUB_PATH: u8 = 0x04;
pub const CHROME_PATH_VERTEX_FLAG_HAS_IN: u8 = 0x01;
pub const CHROME_PATH_VERTEX_FLAG_HAS_OUT: u8 = 0x02;
pub const CHROME_MEASURE_LINE_FLAG_START_TICK: u8 = 0x01;
pub const CHROME_MEASURE_LINE_FLAG_END_TICK: u8 = 0x02;
pub const CHROME_MEASURE_LINE_FLAG_EQUAL_MARK: u8 = 0x04;
pub const CHROME_PEN_GUIDE_FLAG_IS_RUBBER_BAND: u8 = 0x01;
pub const CHROME_PEN_GUIDE_FLAG_IS_HINT: u8 = 0x02;
pub const CHROME_PEN_GUIDE_FLAG_IS_CONNECT: u8 = 0x04;

// PATH vertex handleFlags bits (handleIn / handleOut present).
pub const HANDLE_FLAG_IN: u8 = 1;
pub const HANDLE_FLAG_OUT: u8 = 2;

// In the u16 count of a line's points, a path's outlines, an outline's vertices, a
// text's paragraphs and a paragraph's spans: the count follows the header as a u32.
pub const LONG_COUNT: u16 = 65535;

// Flag-mask bits, derived from the schema's `bits` declarations (1 << index).
pub const HEADER_FLAG_BULK: u16 = 0x01;
pub const CORE_FLAG_VISIBLE: u8 = 0x01;
pub const CORE_FLAG_CLIP_CONTENT: u8 = 0x02;
pub const CORE_FLAG_FLIP_HORIZONTAL: u8 = 0x04;
pub const CORE_FLAG_COMPONENT_SET: u8 = 0x08;
pub const CORE_FLAG_COMPONENT_VARIANT: u8 = 0x10;

// Offsets relative to the start of the UPSERT CORE block (after the 8 B tag).
pub const OFFSET_ID: usize = 0;
pub const OFFSET_PARENT: usize = 4;
pub const OFFSET_KIND: usize = 8;
pub const OFFSET_FLAGS: usize = 9;
pub const OFFSET_BLENDMODE: usize = 10;
pub const OFFSET__PAD: usize = 11;
pub const OFFSET_X: usize = 12;
pub const OFFSET_Y: usize = 16;
pub const OFFSET_W: usize = 20;
pub const OFFSET_H: usize = 24;
pub const OFFSET_ROTATION: usize = 28;
pub const OFFSET_SKEW: usize = 32;
pub const OFFSET_OPACITY: usize = 36;
pub const OFFSET_CORNERRADIUS: usize = 40;
pub const OFFSET_CORNERSMOOTHING: usize = 56;
pub const OFFSET_SECTIONMASK: usize = 60;
pub const OFFSET__PAD2: usize = 62;
pub const OFFSET__RESERVED: usize = 64;

// View constants shared with the TS shell (zoom ladder + LOD thresholds).
pub const ZOOM_LADDER: [f32; 7] = [0.1, 0.25, 0.5, 1.0, 2.0, 4.0, 8.0];
pub const LOD_SHADOWS: f32 = 0.25;
pub const LOD_SOLID_FILLS: f32 = 0.35;
pub const LOD_HIDE_TEXT: f32 = 0.12;
pub const LOD_MIN_LABEL: f32 = 0.2;

// Immutable animation resource protocol.
pub const ANIMATION_VERSION: u32 = 2;
pub const ANIMATION_MAGIC: u32 = 1296649793;
pub const ANIMATION_MAX_BYTES: usize = 16777216;
pub const ANIMATION_MAX_PRIMITIVES: usize = 256;
pub const ANIMATION_MAX_VARIANTS: usize = 16;
pub const ANIMATION_MAX_SAMPLES: usize = 100000;
pub const ANIMATION_MAX_FRAMES: usize = 100000;
pub const ANIMATION_MAX_POINTS: usize = 65536;
pub const ANIMATION_MAX_CLIPS: usize = 1024;
pub const ANIMATION_MAX_INSTANCES: usize = 4096;
pub const ANIMATION_MAX_TINTS: usize = 256;
pub const ANIMATION_MAX_FRAME_GROWTH_TRACKS: usize = 32;
pub const ANIMATION_INSTANCE_FLAG_SCREEN: u32 = 1;
pub const ANIMATION_INSTANCE_FLAG_REDUCED_MOTION: u32 = 2;
pub const ANIMATION_INSTANCE_FLAG_LABELS: u32 = 4;
pub const ANIMATION_INSTANCE_FLAG_PLACEMENT_TRANSITION: u32 = 8;
pub const ANIMATION_INSTANCE_FLAG_TINT_FADE: u32 = 16;
pub const ANIMATION_INSTANCE_FLAG_FOLLOW_NODE: u32 = 32;
pub const ANIMATION_EASING_LINEAR: u32 = 0;
pub const ANIMATION_EASING_EASE_OUT_CUBIC: u32 = 1;
pub const ANIMATION_FRAME_GROWTH_HEADER_SIZE: usize = 4;
pub const ANIMATION_FRAME_GROWTH_HEADER_OFFSET_TRACKS: usize = 0;
pub const ANIMATION_FRAME_GROWTH_HEADER_OFFSET_PLACEMENTS: usize = 2;
pub const ANIMATION_FRAME_GROWTH_TRACK_SIZE: usize = 44;
pub const ANIMATION_FRAME_GROWTH_TRACK_OFFSET_NODE_ID: usize = 0;
pub const ANIMATION_FRAME_GROWTH_TRACK_OFFSET_GENERATION: usize = 4;
pub const ANIMATION_FRAME_GROWTH_TRACK_OFFSET_PREVIOUS_GENERATION: usize = 8;
pub const ANIMATION_FRAME_GROWTH_TRACK_OFFSET_FROM_HEIGHT: usize = 12;
pub const ANIMATION_FRAME_GROWTH_TRACK_OFFSET_TO_HEIGHT: usize = 20;
pub const ANIMATION_FRAME_GROWTH_TRACK_OFFSET_ELAPSED_MS: usize = 28;
pub const ANIMATION_FRAME_GROWTH_TRACK_OFFSET_DURATION_MS: usize = 36;
pub const ANIMATION_FRAME_GROWTH_PLACEMENT_SIZE: usize = 72;
pub const ANIMATION_FRAME_GROWTH_PLACEMENT_OFFSET_INSTANCE_ID: usize = 0;
pub const ANIMATION_FRAME_GROWTH_PLACEMENT_OFFSET_NODE_ID: usize = 4;
pub const ANIMATION_FRAME_GROWTH_PLACEMENT_OFFSET_QUAD: usize = 8;
pub const ANIMATION_PLACEMENT_TRANSITION_SIZE: usize = 40;
pub const ANIMATION_PLACEMENT_TRANSITION_OFFSET_START_MS: usize = 0;
pub const ANIMATION_PLACEMENT_TRANSITION_OFFSET_DURATION_MS: usize = 4;
pub const ANIMATION_PLACEMENT_TRANSITION_OFFSET_FROM0: usize = 8;
pub const ANIMATION_PLACEMENT_TRANSITION_OFFSET_FROM1: usize = 24;
pub const ANIMATION_FOLLOW_NODE_SIZE: usize = 4;
pub const ANIMATION_FOLLOW_NODE_OFFSET_NODE_ID: usize = 0;
pub const ANIMATION_TINT_FADE_SIZE: usize = 16;
pub const ANIMATION_TINT_FADE_OFFSET_START_MS: usize = 0;
pub const ANIMATION_TINT_FADE_OFFSET_DURATION_MS: usize = 4;
pub const ANIMATION_TINT_FADE_OFFSET_OPACITY: usize = 8;
pub const ANIMATION_TINT_FADE_OFFSET_EASING: usize = 12;
pub const ANIMATION_INSTANCE_SIZE: usize = 56;
pub const ANIMATION_INSTANCE_OFFSET_ID: usize = 0;
pub const ANIMATION_INSTANCE_OFFSET_GENERATION: usize = 4;
pub const ANIMATION_INSTANCE_OFFSET_CLIP_ID: usize = 8;
pub const ANIMATION_INSTANCE_OFFSET_ELAPSED_MS: usize = 12;
pub const ANIMATION_INSTANCE_OFFSET_FLAGS: usize = 16;
pub const ANIMATION_INSTANCE_OFFSET_PLACEMENT0: usize = 20;
pub const ANIMATION_INSTANCE_OFFSET_PLACEMENT1: usize = 36;
pub const ANIMATION_INSTANCE_OFFSET_TINT_COUNT: usize = 52;
pub const ANIMATION_HEADER_SIZE: usize = 64;
pub const ANIMATION_HEADER_OFFSET_MAGIC: usize = 0;
pub const ANIMATION_HEADER_OFFSET_VERSION: usize = 4;
pub const ANIMATION_HEADER_OFFSET_BYTE_LENGTH: usize = 8;
pub const ANIMATION_HEADER_OFFSET_DURATION_MS: usize = 12;
pub const ANIMATION_HEADER_OFFSET_INTRO_DURATION_MS: usize = 16;
pub const ANIMATION_HEADER_OFFSET_FLAGS: usize = 20;
pub const ANIMATION_HEADER_OFFSET_BOUNDS: usize = 24;
pub const ANIMATION_HEADER_OFFSET_CLIP: usize = 40;
pub const ANIMATION_HEADER_OFFSET_PRIMITIVE_COUNT: usize = 56;
pub const ANIMATION_HEADER_OFFSET_REDUCED_PRIMITIVE_COUNT: usize = 60;
pub const ANIMATION_PRIMITIVE_SIZE: usize = 48;
pub const ANIMATION_PRIMITIVE_OFFSET_KIND: usize = 0;
pub const ANIMATION_PRIMITIVE_OFFSET_TINT_SLOT: usize = 4;
pub const ANIMATION_PRIMITIVE_OFFSET_BOUNDS: usize = 8;
pub const ANIMATION_PRIMITIVE_OFFSET_SAMPLE_COUNT: usize = 24;
pub const ANIMATION_PRIMITIVE_OFFSET_VARIANT_COUNT: usize = 28;
pub const ANIMATION_PRIMITIVE_OFFSET_POINT_COUNT: usize = 32;
pub const ANIMATION_PRIMITIVE_OFFSET_CLOSED: usize = 36;
pub const ANIMATION_PRIMITIVE_OFFSET_WIDTH_CSS_PX: usize = 40;
pub const ANIMATION_PRIMITIVE_OFFSET_RADIUS: usize = 44;
pub const ANIMATION_SAMPLE_SIZE: usize = 32;
pub const ANIMATION_SAMPLE_OFFSET_TIME_MS: usize = 0;
pub const ANIMATION_SAMPLE_OFFSET_A: usize = 4;
pub const ANIMATION_SAMPLE_OFFSET_B: usize = 8;
pub const ANIMATION_SAMPLE_OFFSET_C: usize = 12;
pub const ANIMATION_SAMPLE_OFFSET_D: usize = 16;
pub const ANIMATION_SAMPLE_OFFSET_E: usize = 20;
pub const ANIMATION_SAMPLE_OFFSET_F: usize = 24;
pub const ANIMATION_SAMPLE_OFFSET_OPACITY: usize = 28;
pub const ANIMATION_VARIANT_SIZE: usize = 24;
pub const ANIMATION_VARIANT_OFFSET_DENSITY: usize = 0;
pub const ANIMATION_VARIANT_OFFSET_ASSET_ID: usize = 4;
pub const ANIMATION_VARIANT_OFFSET_WIDTH: usize = 8;
pub const ANIMATION_VARIANT_OFFSET_HEIGHT: usize = 12;
pub const ANIMATION_VARIANT_OFFSET_PADDING: usize = 16;
pub const ANIMATION_VARIANT_OFFSET_FRAME_COUNT: usize = 20;
pub const ANIMATION_FRAME_SIZE: usize = 20;
pub const ANIMATION_FRAME_OFFSET_TIME_MS: usize = 0;
pub const ANIMATION_FRAME_OFFSET_RECT: usize = 4;
pub const ANIMATION_POINT_SIZE: usize = 8;
pub const ANIMATION_POINT_OFFSET_X: usize = 0;
pub const ANIMATION_POINT_OFFSET_Y: usize = 4;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn layout_constants_v2() {
        assert_eq!(DELTA_MAGIC_LE, 0x445a4c47);
        assert_eq!(DELTA_V2_VERSION, 18);
        assert_eq!(HEADER_SIZE, 12);
        assert_eq!(RECORD_TAG_V2_SIZE, 8);
        // The CORE record size is the TS↔Rust layout contract: the TS writer
        // sizes every UPSERT body with its own copy of this number
        // (deltaLayoutV2.test.ts pins the same 68), so a schema edit that lands
        // on only one side turns this red instead of shifting every section
        // read by a few bytes at runtime.
        assert_eq!(UPSERT_CORE_SIZE, 68);
        assert_eq!(REMOVE_SIZE, 4);
        assert_eq!(POSITION_RECORD_SIZE, 12);
        assert_eq!(POSITION_OFFSET_ID, 0);
        assert_eq!(POSITION_OFFSET_X, 4);
        assert_eq!(POSITION_OFFSET_Y, 8);
        assert_eq!(OFFSET_ID, 0);
        assert_eq!(OFFSET_KIND, 8);
        assert_eq!(OFFSET_BLENDMODE, 10);
        assert_eq!(OFFSET_X, 12);
        assert_eq!(OFFSET_ROTATION, 28);
        assert_eq!(OFFSET_SKEW, 32);
        assert_eq!(OFFSET_CORNERRADIUS, 40);
        assert_eq!(OFFSET_CORNERSMOOTHING, 56);
        assert_eq!(OFFSET_SECTIONMASK, 60);
        assert_eq!(OP_UPSERT, 1);
        assert_eq!(OP_REMOVE, 2);
        assert_eq!(OP_REORDER, 3);
        assert_eq!(OP_POSITION, 4);
        assert_eq!(OP_FILLS, 5);
        assert_eq!(KIND_SECTION, 8);
        assert_eq!(KIND_TEXT, 10);
        assert_eq!(KIND_INSTANCE, 11);
        assert_eq!(PAINT_DIAMOND, 5);
        assert_eq!(EFFECT_BACKGROUND_BLUR, 4);
        assert_eq!(BLEND_PASS_THROUGH, 0);
        assert_eq!(BLEND_NORMAL, 1);
        assert_eq!(BLEND_MULTIPLY, 2);
        assert_eq!(BLEND_LUMINOSITY, 16);
        assert_eq!(SECTION_BIT_FILLS, 1);
        assert_eq!(SECTION_BIT_IMAGE, 32);
        assert_eq!(SECTION_BIT_TEXT, 64);
        assert_eq!(SECTION_BIT_COMPONENT_PROPS, 128);
        assert_eq!(SECTION_BIT_RADIAL, 256);
        assert_eq!(RADIAL_RECORD_SIZE, 8);
        assert_eq!(RADIAL_OFFSET_POINT_COUNT, 0);
        assert_eq!(RADIAL_OFFSET_FLAGS, 2);
        assert_eq!(RADIAL_OFFSET__PAD, 3);
        assert_eq!(RADIAL_OFFSET_INNER_RATIO, 4);
        assert_eq!(RADIAL_FLAG_HAS_INNER_RATIO, 0x01);
        assert_eq!(TEXT_ALIGN_JUSTIFY, 3);
        assert_eq!(TEXT_CASE_SMALL_CAPS, 4);
        assert_eq!(TEXT_DECORATION_UNDERLINE_STRIKE, 3);
        assert_eq!(LINE_HEIGHT_UNIT_PERCENT, 2);
        assert_eq!(LETTER_SPACING_UNIT_PERCENT, 1);
        assert_eq!(VERTICAL_ALIGN_BOTTOM, 2);
        assert_eq!(TEXT_TRUNCATION_ENDING, 1);
        assert_eq!(AUTO_RESIZE_AUTO_BOTH, 3);
        assert_eq!(LIST_STYLE_UPPER_ROMAN, 8);
        assert_eq!(TEXT_CONTAINER_HEADER_SIZE, 12);
        assert_eq!(TEXT_PARAGRAPH_HEADER_SIZE, 16);
        assert_eq!(TEXT_SPAN_RECORD_SIZE, 52);
        assert_eq!(TEXT_CONTAINER_OFFSET_PARAGRAPHCOUNT, 8);
        assert_eq!(TEXT_PARAGRAPH_OFFSET_PARAGRAPHSPACING, 4);
        assert_eq!(TEXT_SPAN_OFFSET_BYTELEN, 8);
        assert_eq!(TEXT_SPAN_OFFSET_DECORATIONCOLOR, 40);
        assert_eq!(TEXT_SPAN_OFFSET_DECORATIONOFFSET, 48);
        // CHROME channel: fixed-record sizes + key offsets + flag bits.
        assert_eq!(CHROME_HEADER_SIZE, 44);
        assert_eq!(CHROME_HEADER_OFFSET_AUTOLAYOUTMARKCOUNT, 36);
        assert_eq!(CHROME_AUTO_LAYOUT_MARK_RECORD_SIZE, 40);
        assert_eq!(CHROME_AUTO_LAYOUT_MARK_OFFSET_COLOR, 32);
        assert_eq!(CHROME_SELECTION_RECORD_SIZE, 28);
        assert_eq!(CHROME_SNAP_LINE_RECORD_SIZE, 16);
        assert_eq!(CHROME_SNAP_CONTACT_RECORD_SIZE, 8);
        assert_eq!(CHROME_MARQUEE_RECT_SIZE, 16);
        assert_eq!(CHROME_HOVER_VERTEX_RECORD_SIZE, 28);
        assert_eq!(CHROME_LABEL_RECORD_SIZE, 64);
        assert_eq!(CHROME_CURSOR_RECORD_SIZE, 16);
        assert_eq!(CHROME_CORNER_HANDLE_RECORD_SIZE, 40);
        assert_eq!(CHROME_PATH_VERTEX_RECORD_SIZE, 28);
        assert_eq!(CHROME_MEASURE_LINE_RECORD_SIZE, 20);
        assert_eq!(CHROME_REMOTE_SELECTION_RECORD_SIZE, 24);
        assert_eq!(CHROME_PEN_GUIDE_RECORD_SIZE, 20);
        assert_eq!(CHROME_LAYOUT_GRID_RECORD_SIZE, 20);
        assert_eq!(CHROME_COMPONENT_SET_OUTLINE_RECORD_SIZE, 16);
        // layoutGridCount retains its existing offset; the new Component Set
        // outline count extends the header by one u16 at offset 32.
        assert_eq!(CHROME_HEADER_OFFSET_LAYOUTGRIDCOUNT, 30);
        assert_eq!(CHROME_LAYOUT_GRID_OFFSET_X, 0);
        assert_eq!(CHROME_LAYOUT_GRID_OFFSET_COLOR, 16);
        assert_eq!(CHROME_HEADER_OFFSET_COMPONENTSETOUTLINECOUNT, 32);
        assert_eq!(CHROME_COMPONENT_SET_OUTLINE_OFFSET_X, 0);
        assert_eq!(CHROME_COMPONENT_SET_OUTLINE_OFFSET_H, 12);
        assert_eq!(CHROME_HEADER_OFFSET_PENGUIDECOUNT, 28);
        assert_eq!(CHROME_PEN_GUIDE_OFFSET_FLAGS, 16);
        assert_eq!(CHROME_PEN_GUIDE_FLAG_IS_RUBBER_BAND, 0x01);
        assert_eq!(CHROME_PEN_GUIDE_FLAG_IS_HINT, 0x02);
        assert_eq!(CHROME_PEN_GUIDE_FLAG_IS_CONNECT, 0x04);
        assert_eq!(CHROME_HEADER_OFFSET_FLAGS, 8);
        assert_eq!(CHROME_HEADER_OFFSET_SELECTIONCOLOR, 12);
        assert_eq!(CHROME_HEADER_OFFSET_COMPONENTSELECTIONCOLOR, 16);
        assert_eq!(CHROME_HEADER_OFFSET_CORNERHANDLECOUNT, 20);
        assert_eq!(CHROME_HEADER_OFFSET_PATHVERTEXCOUNT, 22);
        assert_eq!(CHROME_HEADER_OFFSET_MEASURELINECOUNT, 24);
        assert_eq!(CHROME_HEADER_OFFSET_REMOTESELECTIONCOUNT, 26);
        assert_eq!(CHROME_REMOTE_SELECTION_OFFSET_ROTATION, 16);
        assert_eq!(CHROME_REMOTE_SELECTION_OFFSET_COLOR, 20);
        assert_eq!(CHROME_MEASURE_LINE_OFFSET_X1, 0);
        assert_eq!(CHROME_MEASURE_LINE_OFFSET_X2, 8);
        assert_eq!(CHROME_MEASURE_LINE_OFFSET_FLAGS, 16);
        assert_eq!(CHROME_MEASURE_LINE_FLAG_START_TICK, 0x01);
        assert_eq!(CHROME_MEASURE_LINE_FLAG_END_TICK, 0x02);
        assert_eq!(CHROME_CORNER_HANDLE_OFFSET_ROTATION, 16);
        assert_eq!(CHROME_CORNER_HANDLE_OFFSET_SKEW, 20);
        assert_eq!(CHROME_CORNER_HANDLE_OFFSET_R0, 24);
        assert_eq!(CHROME_CORNER_HANDLE_OFFSET_R3, 36);
        assert_eq!(CHROME_SELECTION_OFFSET_ROTATION, 16);
        assert_eq!(CHROME_SELECTION_OFFSET_SKEW, 20);
        assert_eq!(CHROME_SELECTION_OFFSET_FLAGS, 24);
        assert_eq!(CHROME_SELECTION_OFFSET_HANDLEMASK, 25);
        // The hover outline is a variable-length CONTOUR: one vertex record
        // per anchor, its count appended to the header at offset 34.
        assert_eq!(CHROME_HEADER_OFFSET_HOVERVERTEXCOUNT, 34);
        assert_eq!(CHROME_HOVER_VERTEX_OFFSET_AX, 0);
        assert_eq!(CHROME_HOVER_VERTEX_OFFSET_OUTY, 20);
        assert_eq!(CHROME_HOVER_VERTEX_OFFSET_FLAGS, 24);
        assert_eq!(CHROME_HOVER_VERTEX_FLAG_HAS_IN, 0x01);
        assert_eq!(CHROME_HOVER_VERTEX_FLAG_HAS_OUT, 0x02);
        assert_eq!(CHROME_HOVER_VERTEX_FLAG_STARTS_SUB_PATH, 0x04);
        assert_eq!(CHROME_SNAP_LINE_OFFSET_VALUE, 4);
        assert_eq!(CHROME_LABEL_OFFSET_ANCHORX, 0);
        assert_eq!(CHROME_LABEL_OFFSET_TANGENTX, 8);
        assert_eq!(CHROME_LABEL_OFFSET_NORMALX, 16);
        assert_eq!(CHROME_LABEL_OFFSET_GAPPX, 24);
        assert_eq!(CHROME_LABEL_OFFSET_COLOR, 32);
        assert_eq!(CHROME_LABEL_OFFSET_ALIGN, 37);
        assert_eq!(CHROME_LABEL_OFFSET_TEXTBYTELEN, 40);
        assert_eq!(CHROME_LABEL_ALIGN_START, 0);
        assert_eq!(CHROME_LABEL_ALIGN_CENTER, 1);
        assert_eq!(CHROME_LABEL_ALIGN_END, 2);
        assert_eq!(CHROME_LABEL_STYLE_PLAIN, 0);
        assert_eq!(CHROME_LABEL_STYLE_PILL, 1);
        assert_eq!(CHROME_CURSOR_OFFSET_COLOR, 8);
        assert_eq!(CHROME_CURSOR_OFFSET_NAMEBYTELEN, 12);
        assert_eq!(CHROME_THEME_LIGHT, 0);
        assert_eq!(CHROME_THEME_DARK, 1);
        assert_eq!(SNAP_AXIS_X, 0);
        assert_eq!(SNAP_AXIS_Y, 1);
        assert_eq!(CHROME_HEADER_FLAG_HAS_MARQUEE, 0x01);
        assert_eq!(CHROME_HEADER_FLAG_HAS_HOVER, 0x02);
        // Retired optional overlay framing stays readable by shipped clients.
        assert_eq!(CHROME_HEADER_FLAG_HAS_FOCUS_DIM, 0x08);
        assert_eq!(CHROME_FOCUS_DIM_RECORD_SIZE, 28);
        assert_eq!(CHROME_FOCUS_DIM_OFFSET_ALPHA, 24);
        assert_eq!(CHROME_SELECTION_FLAG_USES_COMPONENT_ACCENT, 0x01);
        assert_eq!(CHROME_SELECTION_FLAG_IS_DROP_TARGET, 0x08);
        assert_eq!(STROKE_POSITION_CENTER, 0);
        assert_eq!(STROKE_POSITION_INSIDE, 1);
        assert_eq!(STROKE_POSITION_OUTSIDE, 2);
        assert_eq!(STROKE_CAP_BUTT, 0);
        assert_eq!(STROKE_CAP_ROUND, 1);
        assert_eq!(STROKE_CAP_SQUARE, 2);
        assert_eq!(ENDPOINT_NONE, 0);
        assert_eq!(ENDPOINT_ARROW, 1);
        assert_eq!(ENDPOINT_CIRCLE, 2);
        assert_eq!(ENDPOINT_ROUND, 3);
        assert_eq!(VERTEX_STRAIGHT, 0);
        assert_eq!(VERTEX_MIRRORED, 1);
        assert_eq!(VERTEX_ASYMMETRIC, 2);
        assert_eq!(VERTEX_DISCONNECTED, 3);
        assert_eq!(FILL_RULE_NONZERO, 0);
        assert_eq!(FILL_RULE_EVENODD, 1);
        assert_eq!(IMAGE_FIT_FILL, 0);
        assert_eq!(IMAGE_FIT_CONTAIN, 1);
        assert_eq!(IMAGE_FIT_COVER, 2);
        assert_eq!(HANDLE_FLAG_IN, 0b01);
        assert_eq!(HANDLE_FLAG_OUT, 0b10);
        assert_eq!(CORE_FLAG_VISIBLE, 0x01);
        assert_eq!(CORE_FLAG_CLIP_CONTENT, 0x02);
        assert_eq!(CORE_FLAG_FLIP_HORIZONTAL, 0x04);
        assert_eq!(ZOOM_LADDER.len(), 7);
        assert_eq!(ZOOM_LADDER[0], 0.1);
        assert_eq!(ZOOM_LADDER[6], 8.0);
        assert_eq!(LOD_SHADOWS, 0.25);
        assert_eq!(LOD_SOLID_FILLS, 0.35);
        assert_eq!(LOD_HIDE_TEXT, 0.12);
        assert_eq!(LOD_MIN_LABEL, 0.2);
    }
}
