import { describe, it, expect } from 'vitest';
import {
  OPS,
  POSITION_RECORD_SIZE,
  POSITION_OFFSETS,
  HEADER_SIZE,
  DELTA_V2_VERSION,
  RECORD_TAG_V2_SIZE,
  UPSERT_CORE_SIZE,
  CORE_OFFSETS,
  KINDS_V2,
  PAINT_TYPES,
  EFFECT_TYPES,
  BLEND_MODES,
  SECTION_BITS,
  CORE_FLAGS,
  STROKE_POSITIONS,
  STROKE_CAPS,
  ENDPOINTS,
  VERTEX_TYPES,
  FILL_RULES,
  IMAGE_FITS,
  TEXT_ALIGNS,
  TEXT_CASES,
  TEXT_DECORATIONS,
  LINE_HEIGHT_UNITS,
  LETTER_SPACING_UNITS,
  VERTICAL_ALIGNS,
  TEXT_TRUNCATIONS,
  AUTO_RESIZE_MODES,
  LIST_STYLES,
  TEXT_CONTAINER_HEADER_SIZE,
  TEXT_PARAGRAPH_HEADER_SIZE,
  TEXT_SPAN_RECORD_SIZE,
  TEXT_CONTAINER_OFFSETS,
  TEXT_PARAGRAPH_OFFSETS,
  TEXT_SPAN_OFFSETS,
  CHROME_THEMES,
  SNAP_AXES,
  CHROME_HEADER_SIZE,
  CHROME_SELECTION_RECORD_SIZE,
  CHROME_SNAP_LINE_RECORD_SIZE,
  CHROME_MARQUEE_RECT_SIZE,
  CHROME_FOCUS_DIM_OFFSETS,
  CHROME_FOCUS_DIM_RECORD_SIZE,
  CHROME_HOVER_VERTEX_RECORD_SIZE,
  CHROME_LABEL_RECORD_SIZE,
  CHROME_CURSOR_RECORD_SIZE,
  CHROME_CORNER_HANDLE_RECORD_SIZE,
  CHROME_PATH_VERTEX_RECORD_SIZE,
  CHROME_MEASURE_LINE_RECORD_SIZE,
  CHROME_REMOTE_SELECTION_RECORD_SIZE,
  CHROME_PEN_GUIDE_RECORD_SIZE,
  CHROME_HEADER_OFFSETS,
  CHROME_SELECTION_OFFSETS,
  CHROME_HOVER_VERTEX_OFFSETS,
  CHROME_HOVER_VERTEX_FLAGS,
  CHROME_SNAP_LINE_OFFSETS,
  CHROME_LABEL_OFFSETS,
  CHROME_CURSOR_OFFSETS,
  CHROME_CORNER_HANDLE_OFFSETS,
  CHROME_MEASURE_LINE_OFFSETS,
  CHROME_REMOTE_SELECTION_OFFSETS,
  CHROME_PEN_GUIDE_OFFSETS,
  CHROME_HEADER_FLAGS,
  CHROME_SELECTION_FLAGS,
  CHROME_LABEL_ALIGNS,
  CHROME_MEASURE_LINE_FLAGS,
  CHROME_PEN_GUIDE_FLAGS,
  HANDLE_FLAG_IN,
  HANDLE_FLAG_OUT,
  ZOOM_LADDER,
  LOD_SHADOWS as GENERATED_LOD_SHADOWS,
  LOD_SOLID_FILLS as GENERATED_LOD_SOLID_FILLS,
  LOD_HIDE_TEXT as GENERATED_LOD_HIDE_TEXT,
  LOD_MIN_LABEL as GENERATED_LOD_MIN_LABEL,
  RADIAL_RECORD_SIZE,
  RADIAL_OFFSETS,
  RADIAL_FLAG_HAS_INNER_RATIO,
} from '../../../src/render-core/generated/deltaLayoutV2';
// Local alias: the live renderer module still names its ladder LOD_LADDER;
// the drift guard compares it against the generated (Rust-symmetric) ZOOM_LADDER.
import { LOD_LADDER } from '../../../src/core/lod';
import {
  LOD_SHADOWS,
  LOD_SOLID_FILLS,
  LOD_HIDE_TEXT,
  LOD_MIN_LABEL,
} from '../../../src/config';

describe('delta layout v2', () => {
  it('pins core layout constants', () => {
    expect(DELTA_V2_VERSION).toBe(18);
    expect(OPS.POSITION).toBe(4);
    expect(OPS.FILLS).toBe(5);
    expect(POSITION_RECORD_SIZE).toBe(12);
    expect(POSITION_OFFSETS).toEqual({ id: 0, x: 4, y: 8 });
    expect(HEADER_SIZE).toBe(12);
    expect(RECORD_TAG_V2_SIZE).toBe(8); // op u8 + pad3 + bodyLen u32
    // The CORE record size is the TS↔Rust layout contract: the Rust reader
    // slices every UPSERT body with its own copy of this number
    // (`generated_layout_v2.rs`'s `layout_constants_v2` pins the same 68), so a
    // schema edit that lands on only one side turns this red instead of
    // shifting every section read by a few bytes at runtime.
    expect(UPSERT_CORE_SIZE).toBe(68);
    expect(CORE_OFFSETS.id).toBe(0);
    expect(CORE_OFFSETS.kind).toBe(8);
    expect(CORE_OFFSETS.blendMode).toBe(10);
    expect(CORE_OFFSETS.x).toBe(12);
    expect(CORE_OFFSETS.rotation).toBe(28);
    expect(CORE_OFFSETS.skew).toBe(32);
    expect(CORE_OFFSETS.cornerRadius).toBe(40);
    expect(CORE_OFFSETS.cornerSmoothing).toBe(56);
    expect(CORE_OFFSETS.sectionMask).toBe(60);
    expect(KINDS_V2.section).toBe(8);
    expect(KINDS_V2.text).toBe(10);
    expect(KINDS_V2.instance).toBe(11);
    // C.7: the instance's interned variantId rides in the CORE _reserved
    // u32 slot; pinned so a CORE-layout reshuffle can't silently move it.
    expect(CORE_OFFSETS._reserved).toBe(64);
    expect(PAINT_TYPES.diamond).toBe(5);
    expect(PAINT_TYPES.image).toBe(6);
    expect(EFFECT_TYPES.backgroundBlur).toBe(4);
    expect(SECTION_BITS.fills).toBe(1);
    expect(SECTION_BITS.image).toBe(32);
    expect(SECTION_BITS.text).toBe(64);
    expect(SECTION_BITS.componentProps).toBe(128);
    expect(SECTION_BITS.radial).toBe(256);
    expect(CORE_FLAGS.FLIP_HORIZONTAL).toBe(4);
    expect(BLEND_MODES['pass-through']).toBe(0);
    expect(BLEND_MODES.normal).toBe(1);
  });

  it('pins the schema-generated RADIAL record layout shared with Rust', () => {
    expect(RADIAL_RECORD_SIZE).toBe(8);
    expect(RADIAL_OFFSETS.pointCount).toBe(0);
    expect(RADIAL_OFFSETS.flags).toBe(2);
    expect(RADIAL_OFFSETS._pad).toBe(3);
    expect(RADIAL_OFFSETS.innerRatio).toBe(4);
    expect(RADIAL_FLAG_HAS_INNER_RATIO).toBe(0x01);
  });

  it('pins the section sub-enums (schema-generated, mirrored by Rust)', () => {
    expect(STROKE_POSITIONS).toEqual({ center: 0, inside: 1, outside: 2 });
    expect(STROKE_CAPS).toEqual({ butt: 0, round: 1, square: 2 });
    expect(ENDPOINTS).toEqual({ none: 0, arrow: 1, circle: 2, round: 3 });
    expect(VERTEX_TYPES).toEqual({
      straight: 0,
      mirrored: 1,
      asymmetric: 2,
      disconnected: 3,
    });
    expect(FILL_RULES).toEqual({ nonzero: 0, evenodd: 1 });
    expect(IMAGE_FITS).toEqual({
      fill: 0,
      contain: 1,
      cover: 2,
      crop: 3,
      tile: 4,
    });
    expect(HANDLE_FLAG_IN).toBe(0b01);
    expect(HANDLE_FLAG_OUT).toBe(0b10);
  });

  it('pins the TEXT section sub-enums + fixed-record layout (mirrored by Rust)', () => {
    expect(TEXT_ALIGNS).toEqual({ left: 0, center: 1, right: 2, justify: 3 });
    expect(TEXT_CASES).toEqual({
      none: 0,
      upper: 1,
      lower: 2,
      title: 3,
      'small-caps': 4,
    });
    expect(TEXT_DECORATIONS).toEqual({
      none: 0,
      underline: 1,
      strike: 2,
      'underline-strike': 3,
    });
    expect(LINE_HEIGHT_UNITS).toEqual({ auto: 0, px: 1, percent: 2 });
    expect(LETTER_SPACING_UNITS).toEqual({ px: 0, percent: 1 });
    expect(VERTICAL_ALIGNS).toEqual({ top: 0, middle: 1, bottom: 2 });
    expect(TEXT_TRUNCATIONS).toEqual({ none: 0, ending: 1 });
    expect(AUTO_RESIZE_MODES).toEqual({
      fixed: 0,
      'auto-height': 1,
      'auto-width': 2,
      'auto-both': 3,
    });
    expect(LIST_STYLES).toEqual({
      none: 0,
      dot: 1,
      dash: 2,
      circle: 3,
      decimal: 4,
      'lower-alpha': 5,
      'upper-alpha': 6,
      'lower-roman': 7,
      'upper-roman': 8,
    });
    // Fixed-record sizes: the trailing UTF-8 blob is variable and hand-walked.
    expect(TEXT_CONTAINER_HEADER_SIZE).toBe(12);
    expect(TEXT_PARAGRAPH_HEADER_SIZE).toBe(16);
    expect(TEXT_SPAN_RECORD_SIZE).toBe(52);
    expect(TEXT_CONTAINER_OFFSETS.maxLines).toBe(4);
    expect(TEXT_CONTAINER_OFFSETS.paragraphCount).toBe(8);
    expect(TEXT_PARAGRAPH_OFFSETS.paragraphSpacing).toBe(4);
    expect(TEXT_PARAGRAPH_OFFSETS.listLevel).toBe(12);
    expect(TEXT_SPAN_OFFSETS.byteLen).toBe(8);
    expect(TEXT_SPAN_OFFSETS.decorationColor).toBe(40);
    expect(TEXT_SPAN_OFFSETS.decorationOffset).toBe(48);
  });

  it('pins the CHROME channel enums + fixed-record layout (mirrored by Rust)', () => {
    expect(CHROME_THEMES).toEqual({ light: 0, dark: 1 });
    expect(SNAP_AXES).toEqual({ x: 0, y: 1 });
    // Fixed-record sizes: the trailing UTF-8 blob (label texts + cursor names)
    // is variable and hand-walked, indexed by each record's *ByteLen.
    expect(CHROME_HEADER_SIZE).toBe(44);
    expect(CHROME_SELECTION_RECORD_SIZE).toBe(28);
    expect(CHROME_SNAP_LINE_RECORD_SIZE).toBe(16);
    expect(CHROME_MARQUEE_RECT_SIZE).toBe(16);
    // Historical overlay framing remains fixed for compatibility.
    expect(CHROME_FOCUS_DIM_RECORD_SIZE).toBe(28);
    expect(CHROME_FOCUS_DIM_OFFSETS.rotation).toBe(16);
    expect(CHROME_FOCUS_DIM_OFFSETS.skew).toBe(20);
    expect(CHROME_FOCUS_DIM_OFFSETS.alpha).toBe(24);
    expect(CHROME_HOVER_VERTEX_RECORD_SIZE).toBe(28);
    expect(CHROME_LABEL_RECORD_SIZE).toBe(64);
    expect(CHROME_CURSOR_RECORD_SIZE).toBe(16);
    expect(CHROME_CORNER_HANDLE_RECORD_SIZE).toBe(40);
    expect(CHROME_PATH_VERTEX_RECORD_SIZE).toBe(28);
    expect(CHROME_MEASURE_LINE_RECORD_SIZE).toBe(20);
    expect(CHROME_REMOTE_SELECTION_RECORD_SIZE).toBe(24);
    expect(CHROME_PEN_GUIDE_RECORD_SIZE).toBe(20);
    expect(CHROME_HEADER_OFFSETS.flags).toBe(8);
    expect(CHROME_HEADER_OFFSETS.selectionColor).toBe(12);
    expect(CHROME_HEADER_OFFSETS.componentSelectionColor).toBe(16);
    expect(CHROME_HEADER_OFFSETS.cornerHandleCount).toBe(20);
    expect(CHROME_HEADER_OFFSETS.pathVertexCount).toBe(22);
    expect(CHROME_HEADER_OFFSETS.measureLineCount).toBe(24);
    expect(CHROME_HEADER_OFFSETS.remoteSelectionCount).toBe(26);
    expect(CHROME_HEADER_OFFSETS.penGuideCount).toBe(28);
    // The hover outline is a variable-length CONTOUR now, so its length rides
    // the header rather than its geometry riding a fixed record.
    expect(CHROME_HEADER_OFFSETS.hoverVertexCount).toBe(34);
    expect(CHROME_PEN_GUIDE_OFFSETS.x1).toBe(0);
    expect(CHROME_PEN_GUIDE_OFFSETS.x2).toBe(8);
    expect(CHROME_PEN_GUIDE_OFFSETS.flags).toBe(16);
    expect(CHROME_PEN_GUIDE_FLAGS).toEqual({
      IS_RUBBER_BAND: 0x01,
      IS_HINT: 0x02,
      IS_CONNECT: 0x04,
    });
    expect(CHROME_REMOTE_SELECTION_OFFSETS.rotation).toBe(16);
    expect(CHROME_REMOTE_SELECTION_OFFSETS.color).toBe(20);
    expect(CHROME_MEASURE_LINE_OFFSETS.x1).toBe(0);
    expect(CHROME_MEASURE_LINE_OFFSETS.x2).toBe(8);
    expect(CHROME_MEASURE_LINE_OFFSETS.flags).toBe(16);
    expect(CHROME_MEASURE_LINE_FLAGS).toEqual({
      START_TICK: 0x01,
      END_TICK: 0x02,
      EQUAL_MARK: 0x04,
    });
    expect(CHROME_CORNER_HANDLE_OFFSETS.rotation).toBe(16);
    expect(CHROME_CORNER_HANDLE_OFFSETS.skew).toBe(20);
    expect(CHROME_CORNER_HANDLE_OFFSETS.r0).toBe(24);
    expect(CHROME_CORNER_HANDLE_OFFSETS.r3).toBe(36);
    expect(CHROME_SELECTION_OFFSETS.rotation).toBe(16);
    // The shear sits between the two angles and the flag byte: a node outline
    // is a parallelogram, so the record carries both.
    expect(CHROME_SELECTION_OFFSETS.skew).toBe(20);
    expect(CHROME_SELECTION_OFFSETS.flags).toBe(24);
    expect(CHROME_SELECTION_OFFSETS.handleMask).toBe(25);
    expect(CHROME_HOVER_VERTEX_OFFSETS.ax).toBe(0);
    expect(CHROME_HOVER_VERTEX_OFFSETS.inX).toBe(8);
    expect(CHROME_HOVER_VERTEX_OFFSETS.outY).toBe(20);
    expect(CHROME_HOVER_VERTEX_OFFSETS.flags).toBe(24);
    expect(CHROME_HOVER_VERTEX_FLAGS).toEqual({
      HAS_IN: 0x01,
      HAS_OUT: 0x02,
      STARTS_SUB_PATH: 0x04,
    });
    expect(CHROME_SNAP_LINE_OFFSETS.value).toBe(4);
    // The label record is a resolved placement: anchor, readable tangent,
    // outward normal, CSS-px gap, then the presentation.
    expect(CHROME_LABEL_OFFSETS.anchorX).toBe(0);
    expect(CHROME_LABEL_OFFSETS.tangentX).toBe(8);
    expect(CHROME_LABEL_OFFSETS.normalX).toBe(16);
    expect(CHROME_LABEL_OFFSETS.gapPx).toBe(24);
    expect(CHROME_LABEL_OFFSETS.color).toBe(32);
    expect(CHROME_LABEL_OFFSETS.align).toBe(37);
    // 38 is _pad1, where the retired presentation kind used to sit.
    expect(CHROME_LABEL_OFFSETS.textByteLen).toBe(40);
    expect(CHROME_CURSOR_OFFSETS.color).toBe(8);
    expect(CHROME_CURSOR_OFFSETS.nameByteLen).toBe(12);
    // Flag-mask bits derived from each record's `bits` declaration.
    expect(CHROME_HEADER_FLAGS).toEqual({
      HAS_MARQUEE: 0x01,
      HAS_HOVER: 0x02,
      HOVER_USES_COMPONENT_ACCENT: 0x04,
      HAS_FOCUS_DIM: 0x08,
      HAS_FRAME_GROWTH: 0x10,
    });
    expect(CHROME_SELECTION_FLAGS).toEqual({
      USES_COMPONENT_ACCENT: 0x01,
      IS_PRIMARY: 0x02,
      SHOW_HANDLES: 0x04,
      IS_DROP_TARGET: 0x08,
    });
    // Where a label sits along its edge, and which presentation it takes:
    // both selectors the Rust reader mirrors from this one schema.
    expect(CHROME_LABEL_ALIGNS).toEqual({ start: 0, center: 1, end: 2 });
  });

  it('generated view constants match the live LOD ladder + thresholds (drift guard)', () => {
    expect([...ZOOM_LADDER]).toEqual([...LOD_LADDER]);
    expect(GENERATED_LOD_SHADOWS).toBe(LOD_SHADOWS);
    expect(GENERATED_LOD_SOLID_FILLS).toBe(LOD_SOLID_FILLS);
    expect(GENERATED_LOD_HIDE_TEXT).toBe(LOD_HIDE_TEXT);
    expect(GENERATED_LOD_MIN_LABEL).toBe(LOD_MIN_LABEL);
  });
});
