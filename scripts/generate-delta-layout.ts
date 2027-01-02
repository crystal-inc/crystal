/**
 * Generates the delta-boundary binary layout from the single schema source
 * (packages/render-core/schema/delta-v2.json) into BOTH a TS writer module and
 * a Rust reader module. Field offsets/sizes are DERIVED from the field types so
 * a schema change re-flows the layout on both sides: the TS and Rust readers
 * can never drift because they share one computed table.
 *
 * Emission scope: CORE offsets + wire enums (kinds, paints, effects, blends,
 * stroke positions, endpoints, vertex types, fill rules, image fits, handle
 * flags) + view constants. No read/write functions are emitted: the
 * variable-section writer (TS `encodeSections.ts`) and reader (Rust
 * `apply_delta_v2.rs`) are hand-written against these constants.
 *
 * Run: pnpm gen:delta  (tsx scripts/generate-delta-layout.ts)
 */

import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const schemaV2Path = join(
  root,
  'packages',
  'render-core',
  'schema',
  'delta-v2.json',
);
const tsV2Out = join(
  root,
  'packages',
  'renderer',
  'src',
  'render-core',
  'generated',
  'deltaLayoutV2.ts',
);
const rustV2Out = join(
  root,
  'packages',
  'render-core',
  'src',
  'delta',
  'generated_layout_v2.rs',
);

const HEADER_V2 = '// GENERATED: edit schema/delta-v2.json';

// ---------------------------------------------------------------------------
// Schema types
// ---------------------------------------------------------------------------

type FieldType =
  | 'u8'
  | 'u16'
  | 'u32'
  | 'i32'
  | 'f64'
  | 'f64x8'
  | 'f32'
  | 'u8x3'
  | 'u8x4'
  | 'f32x4';

interface Field {
  name: string;
  type: FieldType;
  bits?: string[];
}

// Byte size per field type. Single source: offset derivation branches on this.
const TYPE_SIZE: Record<FieldType, number> = {
  u8: 1,
  u16: 2,
  u32: 4,
  i32: 4,
  f32: 4,
  f64: 8,
  f64x8: 64,
  u8x3: 3,
  u8x4: 4,
  f32x4: 16,
};

// ---------------------------------------------------------------------------
// Offset derivation
// ---------------------------------------------------------------------------

interface LaidOutField extends Field {
  offset: number;
  size: number;
}

/** Lay fields out back-to-back from offset 0; returns fields + total size. */
function layout(fields: Field[]): { fields: LaidOutField[]; size: number } {
  let off = 0;
  const out: LaidOutField[] = fields.map((f) => {
    const size = TYPE_SIZE[f.type];
    if (size === undefined) {
      throw new Error(
        `delta schema: field "${f.name}" has unknown type "${f.type}"`,
      );
    }
    const laid: LaidOutField = { ...f, offset: off, size };
    off += size;
    return laid;
  });
  return { fields: out, size: off };
}

/** camelCase bit name → UPPER_SNAKE for a flag-mask constant key. */
function upperSnake(name: string): string {
  return name.replace(/([A-Z])/g, (_, c: string) => `_${c}`).toUpperCase();
}

interface FlagEntry {
  name: string;
  value: string;
}

/** Derive flag names and masks once for every language-specific emitter. */
function flagEntries(
  fields: Field[],
): { type: FieldType; entries: FlagEntry[] } | undefined {
  const flagsField = fields.find((field) => field.bits?.length);
  if (!flagsField?.bits) return undefined;
  return {
    type: flagsField.type,
    entries: flagsField.bits.map((bit, index) => ({
      name: upperSnake(bit),
      value: `0x${(1 << index).toString(16).padStart(2, '0')}`,
    })),
  };
}

/**
 * Emit a TS flag-mask object for a record's `flags` field (if it declares
 * `bits`), e.g. `export const CORE_FLAGS = { VISIBLE: 0x01, ... } as const;`.
 * Each bit's value is `1 << index` in declaration order. Returns "" when the
 * record has no `bits`-bearing flags field.
 */
function tsFlagConsts(recordName: string, fields: Field[]): string {
  const flags = flagEntries(fields);
  if (!flags) return '';
  const entries = flags.entries
    .map(({ name, value }) => `  ${name}: ${value},`)
    .join('\n');
  return `export const ${recordName}_FLAGS = {
${entries}
} as const;`;
}

/** Emit standalone TS flag constants for readers/writers that need one bit. */
function tsIndividualFlagConsts(recordName: string, fields: Field[]): string {
  const flags = flagEntries(fields);
  if (!flags) return '';
  return flags.entries
    .map(
      ({ name, value }) =>
        `export const ${recordName}_FLAG_${name} = ${value};`,
    )
    .join('\n');
}

/**
 * Emit Rust flag-mask consts for a record's `flags` field (if it declares
 * `bits`), e.g. `pub const CORE_FLAG_VISIBLE: u8 = 0x01;`. The const type is
 * the flags field's own width. Returns "" when there's no `bits` flags field.
 */
function rustFlagConsts(recordName: string, fields: Field[]): string {
  const flags = flagEntries(fields);
  if (!flags) return '';
  return flags.entries
    .map(
      ({ name, value }) =>
        `pub const ${recordName}_FLAG_${name}: ${flags.type} = ${value};`,
    )
    .join('\n');
}

// ---------------------------------------------------------------------------
// Schema v2: CORE offsets + wire enums + view constants ONLY. No writer or
// reader functions are emitted: the variable-section writer (TS) and reader
// (Rust) are hand-written against these constants.
// ---------------------------------------------------------------------------

interface SchemaV2 {
  animationVersion: number;
  animationMagic: number;
  animationLimits: Record<string, number>;
  animationLayout: Record<string, Field[]>;
  animationInstanceFlags: Record<string, number>;
  animationEasing: Record<string, number>;
  magic: string;
  version: number;
  header: Field[];
  ops: Record<string, number>;
  recordTag: Field[];
  removeRecord: Field[];
  positionRecord: Field[];
  upsertCore: Field[];
  radialRecord: Field[];
  instanceOverrideHeader: Field[];
  instanceOverrideRecord: Field[];
  kinds: Record<string, number>;
  paintTypes: Record<string, number>;
  effectTypes: Record<string, number>;
  blendModes: Record<string, number>;
  sectionBits: Record<string, number>;
  strokePositions: Record<string, number>;
  strokeCaps: Record<string, number>;
  endpoints: Record<string, number>;
  vertexTypes: Record<string, number>;
  fillRules: Record<string, number>;
  imageFits: Record<string, number>;
  handleFlags: Record<string, number>;
  longCount: number;
  textAligns: Record<string, number>;
  textCases: Record<string, number>;
  textDecorations: Record<string, number>;
  lineHeightUnits: Record<string, number>;
  letterSpacingUnits: Record<string, number>;
  verticalAligns: Record<string, number>;
  textTruncations: Record<string, number>;
  autoResizeModes: Record<string, number>;
  listStyles: Record<string, number>;
  chromeTheme: Record<string, number>;
  snapAxes: Record<string, number>;
  chromeLabelAlign: Record<string, number>;
  chromeLabelStyle: Record<string, number>;
  chromeAutoLayoutMarkKind: Record<string, number>;
  chromeAutoLayoutMarkState: Record<string, number>;
  chromeLayout: {
    chromeHeader: Field[];
    selectionRecord: Field[];
    snapLineRecord: Field[];
    snapContactRecord: Field[];
    marqueeRect: Field[];
    focusDimRecord: Field[];
    hoverVertexRecord: Field[];
    labelRecord: Field[];
    cursorRecord: Field[];
    cornerHandleRecord: Field[];
    pathVertexRecord: Field[];
    measureLineRecord: Field[];
    remoteSelectionRecord: Field[];
    penGuideRecord: Field[];
    layoutGridRecord: Field[];
    componentSetOutlineRecord: Field[];
    autoLayoutMarkRecord: Field[];
    sceneRevealRecord: Field[];
  };
  textLayout: {
    containerHeader: Field[];
    paragraphHeader: Field[];
    spanRecord: Field[];
  };
  viewConstants: {
    zoomLadder: number[];
    lodShadows: number;
    lodSolidFills: number;
    lodHideText: number;
    lodMinLabel: number;
  };
}

const schemaV2: SchemaV2 = JSON.parse(readFileSync(schemaV2Path, 'utf-8'));

const headerV2 = layout(schemaV2.header);
const recordTagV2 = layout(schemaV2.recordTag);
const upsertCoreV2 = layout(schemaV2.upsertCore);
const removeV2 = layout(schemaV2.removeRecord);
const positionV2 = layout(schemaV2.positionRecord);
const radialRecord = layout(schemaV2.radialRecord);
const instanceOverrideHeader = layout(schemaV2.instanceOverrideHeader);
const instanceOverrideRecord = layout(schemaV2.instanceOverrideRecord);

const HEADER_V2_SIZE = headerV2.size;
const RECORD_TAG_V2_SIZE = recordTagV2.size;
const UPSERT_CORE_SIZE = upsertCoreV2.size;
const REMOVE_V2_SIZE = removeV2.size;
const POSITION_RECORD_SIZE = positionV2.size;
const RADIAL_RECORD_SIZE = radialRecord.size;
const INSTANCE_OVERRIDE_HEADER_SIZE = instanceOverrideHeader.size;
const INSTANCE_OVERRIDE_RECORD_SIZE = instanceOverrideRecord.size;

// TEXT section sub-records: fixed layouts (the trailing UTF-8 blob is variable
// and hand-walked by the reader). Each lays out back-to-back from offset 0.
const textContainerHeader = layout(schemaV2.textLayout.containerHeader);
const textParagraphHeader = layout(schemaV2.textLayout.paragraphHeader);
const textSpanRecord = layout(schemaV2.textLayout.spanRecord);

const TEXT_CONTAINER_HEADER_SIZE = textContainerHeader.size;
const TEXT_PARAGRAPH_HEADER_SIZE = textParagraphHeader.size;
const TEXT_SPAN_RECORD_SIZE = textSpanRecord.size;

// CHROME channel sub-records: fixed layouts (the trailing UTF-8 blob holding
// label texts + cursor names is variable and hand-walked by the reader, indexed
// by each record's *ByteLen). Each lays out back-to-back from offset 0.
const chromeHeader = layout(schemaV2.chromeLayout.chromeHeader);
const chromeSelectionRecord = layout(schemaV2.chromeLayout.selectionRecord);
const chromeSnapLineRecord = layout(schemaV2.chromeLayout.snapLineRecord);
const chromeSnapContactRecord = layout(schemaV2.chromeLayout.snapContactRecord);
const chromeMarqueeRect = layout(schemaV2.chromeLayout.marqueeRect);
const chromeFocusDimRecord = layout(schemaV2.chromeLayout.focusDimRecord);
const chromeHoverVertexRecord = layout(schemaV2.chromeLayout.hoverVertexRecord);
const chromeLabelRecord = layout(schemaV2.chromeLayout.labelRecord);
const chromeCursorRecord = layout(schemaV2.chromeLayout.cursorRecord);
const chromeCornerHandleRecord = layout(
  schemaV2.chromeLayout.cornerHandleRecord,
);
const chromePathVertexRecord = layout(schemaV2.chromeLayout.pathVertexRecord);
const chromeMeasureLineRecord = layout(schemaV2.chromeLayout.measureLineRecord);
const chromeRemoteSelectionRecord = layout(
  schemaV2.chromeLayout.remoteSelectionRecord,
);
const chromePenGuideRecord = layout(schemaV2.chromeLayout.penGuideRecord);
const chromeLayoutGridRecord = layout(schemaV2.chromeLayout.layoutGridRecord);
const chromeComponentSetOutlineRecord = layout(
  schemaV2.chromeLayout.componentSetOutlineRecord,
);

const chromeSceneRevealRecord = layout(schemaV2.chromeLayout.sceneRevealRecord);
const CHROME_SCENE_REVEAL_RECORD_SIZE = chromeSceneRevealRecord.size;
const chromeAutoLayoutMarkRecord = layout(
  schemaV2.chromeLayout.autoLayoutMarkRecord,
);
const CHROME_AUTO_LAYOUT_MARK_RECORD_SIZE = chromeAutoLayoutMarkRecord.size;

const CHROME_HEADER_SIZE = chromeHeader.size;
const CHROME_SELECTION_RECORD_SIZE = chromeSelectionRecord.size;
const CHROME_SNAP_LINE_RECORD_SIZE = chromeSnapLineRecord.size;
const CHROME_SNAP_CONTACT_RECORD_SIZE = chromeSnapContactRecord.size;
const CHROME_MARQUEE_RECT_SIZE = chromeMarqueeRect.size;
const CHROME_FOCUS_DIM_RECORD_SIZE = chromeFocusDimRecord.size;
const CHROME_HOVER_VERTEX_RECORD_SIZE = chromeHoverVertexRecord.size;
const CHROME_LABEL_RECORD_SIZE = chromeLabelRecord.size;
const CHROME_CURSOR_RECORD_SIZE = chromeCursorRecord.size;
const CHROME_CORNER_HANDLE_RECORD_SIZE = chromeCornerHandleRecord.size;
const CHROME_PATH_VERTEX_RECORD_SIZE = chromePathVertexRecord.size;
const CHROME_MEASURE_LINE_RECORD_SIZE = chromeMeasureLineRecord.size;
const CHROME_REMOTE_SELECTION_RECORD_SIZE = chromeRemoteSelectionRecord.size;
const CHROME_PEN_GUIDE_RECORD_SIZE = chromePenGuideRecord.size;
const CHROME_LAYOUT_GRID_RECORD_SIZE = chromeLayoutGridRecord.size;
const CHROME_COMPONENT_SET_OUTLINE_RECORD_SIZE =
  chromeComponentSetOutlineRecord.size;

const magicBytesV2 = [...schemaV2.magic].map((c) => c.charCodeAt(0));
const MAGIC_V2_LE =
  (magicBytesV2[0] |
    (magicBytesV2[1] << 8) |
    (magicBytesV2[2] << 16) |
    (magicBytesV2[3] << 24)) >>>
  0;

/** TS object key: quoted when not a valid identifier (e.g. 'pass-through'). */
function tsKey(name: string): string {
  return /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name) ? name : `'${name}'`;
}

/** Emit a `{ key: value, ... }` body for a plain TS dictionary const. */
function tsDictEntries(dict: Record<string, number>): string {
  return Object.entries(dict)
    .map(([k, v]) => `  ${tsKey(k)}: ${v},`)
    .join('\n');
}

/** Enum key (camelCase and/or kebab-case) → UPPER_SNAKE Rust const suffix. */
function rustConstSuffix(name: string): string {
  return name
    .replace(/-/g, '_')
    .replace(/([A-Z])/g, (_, c: string) => `_${c}`)
    .toUpperCase();
}

/** Emit `pub const PREFIX_KEY: type = value;` lines for an enum dictionary. */
function rustDictConsts(
  prefix: string,
  dict: Record<string, number>,
  type: string,
): string {
  return Object.entries(dict)
    .map(
      ([k, v]) => `pub const ${prefix}_${rustConstSuffix(k)}: ${type} = ${v};`,
    )
    .join('\n');
}

/** Format a JSON number as a Rust f32 literal (`1` → `1.0`). */
function rustF32(n: number): string {
  return Number.isInteger(n) ? `${n}.0` : `${n}`;
}

function emitTsV2(): string {
  const headerOffsetEntries = headerV2.fields
    .map((f) => `  ${f.name}: ${f.offset},`)
    .join('\n');
  const positionOffsetEntries = positionV2.fields
    .map((f) => `  ${f.name}: ${f.offset},`)
    .join('\n');
  const coreOffsetEntries = upsertCoreV2.fields
    .map((f) => `  ${f.name}: ${f.offset},`)
    .join('\n');

  const headerFlagConsts = tsFlagConsts('HEADER', schemaV2.header);
  const coreFlagConsts = tsFlagConsts('CORE', schemaV2.upsertCore);
  const radialFlagConsts = tsIndividualFlagConsts(
    'RADIAL',
    schemaV2.radialRecord,
  );
  const radialOffsetEntries = radialRecord.fields
    .map((f) => `  ${f.name}: ${f.offset},`)
    .join('\n');
  const instanceOverrideHeaderOffsetEntries = instanceOverrideHeader.fields
    .map((f) => `  ${f.name}: ${f.offset},`)
    .join('\n');
  const instanceOverrideRecordOffsetEntries = instanceOverrideRecord.fields
    .map((f) => `  ${f.name}: ${f.offset},`)
    .join('\n');
  const instanceOverrideCoreFlags = tsFlagConsts(
    'INSTANCE_OVERRIDE_CORE',
    schemaV2.instanceOverrideRecord,
  );

  const magicLiteral = magicBytesV2
    .map((b) => `0x${b.toString(16)}`)
    .join(', ');
  const vc = schemaV2.viewConstants;

  const handleFlagConsts = Object.entries(schemaV2.handleFlags)
    .map(([k, v]) => `export const HANDLE_FLAG_${upperSnake(k)} = ${v};`)
    .join('\n');

  const textContainerOffsets = textContainerHeader.fields
    .map((f) => `  ${tsKey(f.name)}: ${f.offset},`)
    .join('\n');
  const textParagraphOffsets = textParagraphHeader.fields
    .map((f) => `  ${tsKey(f.name)}: ${f.offset},`)
    .join('\n');
  const textSpanOffsets = textSpanRecord.fields
    .map((f) => `  ${tsKey(f.name)}: ${f.offset},`)
    .join('\n');

  const chromeOffsetsBlock = (laid: { fields: LaidOutField[] }): string =>
    laid.fields.map((f) => `  ${tsKey(f.name)}: ${f.offset},`).join('\n');
  const chromeHeaderOffsets = chromeOffsetsBlock(chromeHeader);
  const chromeSelectionOffsets = chromeOffsetsBlock(chromeSelectionRecord);
  const chromeSnapLineOffsets = chromeOffsetsBlock(chromeSnapLineRecord);
  const chromeSnapContactOffsets = chromeOffsetsBlock(chromeSnapContactRecord);
  const chromeMarqueeOffsets = chromeOffsetsBlock(chromeMarqueeRect);
  const chromeFocusDimOffsets = chromeOffsetsBlock(chromeFocusDimRecord);
  const chromeHoverVertexOffsets = chromeOffsetsBlock(chromeHoverVertexRecord);
  const chromeLabelOffsets = chromeOffsetsBlock(chromeLabelRecord);
  const chromeCursorOffsets = chromeOffsetsBlock(chromeCursorRecord);
  const chromeCornerHandleOffsets = chromeOffsetsBlock(
    chromeCornerHandleRecord,
  );
  const chromePathVertexOffsets = chromeOffsetsBlock(chromePathVertexRecord);
  const chromeMeasureLineOffsets = chromeOffsetsBlock(chromeMeasureLineRecord);
  const chromeRemoteSelectionOffsets = chromeOffsetsBlock(
    chromeRemoteSelectionRecord,
  );
  const chromePenGuideOffsets = chromeOffsetsBlock(chromePenGuideRecord);
  const chromeLayoutGridOffsets = chromeOffsetsBlock(chromeLayoutGridRecord);
  const chromeComponentSetOutlineOffsets = chromeOffsetsBlock(
    chromeComponentSetOutlineRecord,
  );

  const chromeSceneRevealOffsets = chromeOffsetsBlock(chromeSceneRevealRecord);
  const chromeAutoLayoutMarkOffsets = chromeOffsetsBlock(
    chromeAutoLayoutMarkRecord,
  );

  const chromeHeaderFlagConsts = tsFlagConsts(
    'CHROME_HEADER',
    schemaV2.chromeLayout.chromeHeader,
  );
  const chromeSelectionFlagConsts = tsFlagConsts(
    'CHROME_SELECTION',
    schemaV2.chromeLayout.selectionRecord,
  );
  const chromeLabelFlagConsts = tsFlagConsts(
    'CHROME_LABEL',
    schemaV2.chromeLayout.labelRecord,
  );
  const chromeHoverVertexFlagConsts = tsFlagConsts(
    'CHROME_HOVER_VERTEX',
    schemaV2.chromeLayout.hoverVertexRecord,
  );
  const chromePathVertexFlagConsts = tsFlagConsts(
    'CHROME_PATH_VERTEX',
    schemaV2.chromeLayout.pathVertexRecord,
  );
  const chromeMeasureLineFlagConsts = tsFlagConsts(
    'CHROME_MEASURE_LINE',
    schemaV2.chromeLayout.measureLineRecord,
  );
  const chromePenGuideFlagConsts = tsFlagConsts(
    'CHROME_PEN_GUIDE',
    schemaV2.chromeLayout.penGuideRecord,
  );

  return `${HEADER_V2}

// Magic '${schemaV2.magic}' bytes read little-endian as a u32.
export const DELTA_MAGIC_LE = 0x${MAGIC_V2_LE.toString(16)};
export const DELTA_MAGIC_BYTES: readonly number[] = [${magicLiteral}];
export const DELTA_V2_VERSION = ${schemaV2.version};

export const HEADER_SIZE = ${HEADER_V2_SIZE};
export const HEADER_OFFSETS = {
${headerOffsetEntries}
} as const;
export const RECORD_TAG_V2_SIZE = ${RECORD_TAG_V2_SIZE};
export const UPSERT_CORE_SIZE = ${UPSERT_CORE_SIZE};
export const REMOVE_SIZE = ${REMOVE_V2_SIZE};

// Absolute x/y patch for an existing node in an incremental buffer.
export const POSITION_RECORD_SIZE = ${POSITION_RECORD_SIZE};
export const POSITION_OFFSETS = {
${positionOffsetEntries}
} as const;

// Fixed RADIAL section record: polygon/star parametric shape data.
export const RADIAL_RECORD_SIZE = ${RADIAL_RECORD_SIZE};
export const RADIAL_OFFSETS = {
${radialOffsetEntries}
} as const;
${radialFlagConsts}

// Fixed normalized instance-override section records.
export const INSTANCE_OVERRIDE_HEADER_SIZE = ${INSTANCE_OVERRIDE_HEADER_SIZE};
export const INSTANCE_OVERRIDE_HEADER_OFFSETS = {
${instanceOverrideHeaderOffsetEntries}
} as const;
export const INSTANCE_OVERRIDE_RECORD_SIZE = ${INSTANCE_OVERRIDE_RECORD_SIZE};
export const INSTANCE_OVERRIDE_RECORD_OFFSETS = {
${instanceOverrideRecordOffsetEntries}
} as const;
${instanceOverrideCoreFlags}

export const OPS = {
${tsDictEntries(schemaV2.ops)}
} as const;

export const KINDS_V2 = {
${tsDictEntries(schemaV2.kinds)}
} as const;

export const PAINT_TYPES = {
${tsDictEntries(schemaV2.paintTypes)}
} as const;

export const EFFECT_TYPES = {
${tsDictEntries(schemaV2.effectTypes)}
} as const;

export const BLEND_MODES = {
${tsDictEntries(schemaV2.blendModes)}
} as const;

// UPSERT v2 sectionMask bits, which variable sections follow the CORE block.
export const SECTION_BITS = {
${tsDictEntries(schemaV2.sectionBits)}
} as const;

// Section sub-enums (stroke alignment, endpoints, path vertex types, fill
// rules, image fits): shared with the Rust reader through this one schema.
export const STROKE_POSITIONS = {
${tsDictEntries(schemaV2.strokePositions)}
} as const;

export const STROKE_CAPS = {
${tsDictEntries(schemaV2.strokeCaps)}
} as const;

export const ENDPOINTS = {
${tsDictEntries(schemaV2.endpoints)}
} as const;

export const VERTEX_TYPES = {
${tsDictEntries(schemaV2.vertexTypes)}
} as const;

export const FILL_RULES = {
${tsDictEntries(schemaV2.fillRules)}
} as const;

export const IMAGE_FITS = {
${tsDictEntries(schemaV2.imageFits)}
} as const;

// TEXT section sub-enums (mirror the engine text-schema unions). Shared with
// the Rust reader through this one schema.
export const TEXT_ALIGNS = {
${tsDictEntries(schemaV2.textAligns)}
} as const;

export const TEXT_CASES = {
${tsDictEntries(schemaV2.textCases)}
} as const;

export const TEXT_DECORATIONS = {
${tsDictEntries(schemaV2.textDecorations)}
} as const;

export const LINE_HEIGHT_UNITS = {
${tsDictEntries(schemaV2.lineHeightUnits)}
} as const;

export const LETTER_SPACING_UNITS = {
${tsDictEntries(schemaV2.letterSpacingUnits)}
} as const;

export const VERTICAL_ALIGNS = {
${tsDictEntries(schemaV2.verticalAligns)}
} as const;

export const TEXT_TRUNCATIONS = {
${tsDictEntries(schemaV2.textTruncations)}
} as const;

export const AUTO_RESIZE_MODES = {
${tsDictEntries(schemaV2.autoResizeModes)}
} as const;

export const LIST_STYLES = {
${tsDictEntries(schemaV2.listStyles)}
} as const;

// TEXT section fixed-record sizes + field offsets. The section is a container
// header, then paragraphCount paragraphs (each a header + spanCount spans),
// then ONE trailing UTF-8 blob the spans index into via [runningOffset, +byteLen).
export const TEXT_CONTAINER_HEADER_SIZE = ${TEXT_CONTAINER_HEADER_SIZE};
export const TEXT_PARAGRAPH_HEADER_SIZE = ${TEXT_PARAGRAPH_HEADER_SIZE};
export const TEXT_SPAN_RECORD_SIZE = ${TEXT_SPAN_RECORD_SIZE};

export const TEXT_CONTAINER_OFFSETS = {
${textContainerOffsets}
} as const;

export const TEXT_PARAGRAPH_OFFSETS = {
${textParagraphOffsets}
} as const;

export const TEXT_SPAN_OFFSETS = {
${textSpanOffsets}
} as const;

// CHROME channel enums (mirror the renderer chrome theme + snap axes). Shared
// with the Rust reader through this one schema.
export const CHROME_THEMES = {
${tsDictEntries(schemaV2.chromeTheme)}
} as const;

export const SNAP_AXES = {
${tsDictEntries(schemaV2.snapAxes)}
} as const;

// Where a chrome label sits along its edge.
export const CHROME_LABEL_ALIGNS = {
${tsDictEntries(schemaV2.chromeLabelAlign)}
} as const;

// How a chrome label is drawn: plain glyphs, or glyphs inside a bordered pill.
export const CHROME_LABEL_STYLES = {
${tsDictEntries(schemaV2.chromeLabelStyle)}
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
${tsDictEntries(schemaV2.chromeAutoLayoutMarkKind)}
} as const;
export const CHROME_AUTO_LAYOUT_MARK_STATES = {
${tsDictEntries(schemaV2.chromeAutoLayoutMarkState)}
} as const;
export const CHROME_SCENE_REVEAL_RECORD_SIZE = ${CHROME_SCENE_REVEAL_RECORD_SIZE};
export const CHROME_SCENE_REVEAL_OFFSETS = {
${chromeSceneRevealOffsets}
} as const;
export const CHROME_AUTO_LAYOUT_MARK_RECORD_SIZE = ${CHROME_AUTO_LAYOUT_MARK_RECORD_SIZE};
export const CHROME_AUTO_LAYOUT_MARK_OFFSETS = {
${chromeAutoLayoutMarkOffsets}
} as const;
export const CHROME_HEADER_SIZE = ${CHROME_HEADER_SIZE};
export const CHROME_SELECTION_RECORD_SIZE = ${CHROME_SELECTION_RECORD_SIZE};
export const CHROME_SNAP_LINE_RECORD_SIZE = ${CHROME_SNAP_LINE_RECORD_SIZE};
export const CHROME_SNAP_CONTACT_RECORD_SIZE = ${CHROME_SNAP_CONTACT_RECORD_SIZE};
export const CHROME_MARQUEE_RECT_SIZE = ${CHROME_MARQUEE_RECT_SIZE};
export const CHROME_FOCUS_DIM_RECORD_SIZE = ${CHROME_FOCUS_DIM_RECORD_SIZE};
export const CHROME_HOVER_VERTEX_RECORD_SIZE = ${CHROME_HOVER_VERTEX_RECORD_SIZE};
export const CHROME_LABEL_RECORD_SIZE = ${CHROME_LABEL_RECORD_SIZE};
export const CHROME_CURSOR_RECORD_SIZE = ${CHROME_CURSOR_RECORD_SIZE};
export const CHROME_CORNER_HANDLE_RECORD_SIZE = ${CHROME_CORNER_HANDLE_RECORD_SIZE};
export const CHROME_PATH_VERTEX_RECORD_SIZE = ${CHROME_PATH_VERTEX_RECORD_SIZE};
export const CHROME_MEASURE_LINE_RECORD_SIZE = ${CHROME_MEASURE_LINE_RECORD_SIZE};
export const CHROME_REMOTE_SELECTION_RECORD_SIZE = ${CHROME_REMOTE_SELECTION_RECORD_SIZE};
export const CHROME_PEN_GUIDE_RECORD_SIZE = ${CHROME_PEN_GUIDE_RECORD_SIZE};
export const CHROME_LAYOUT_GRID_RECORD_SIZE = ${CHROME_LAYOUT_GRID_RECORD_SIZE};
export const CHROME_COMPONENT_SET_OUTLINE_RECORD_SIZE = ${CHROME_COMPONENT_SET_OUTLINE_RECORD_SIZE};

export const CHROME_HEADER_OFFSETS = {
${chromeHeaderOffsets}
} as const;

export const CHROME_SELECTION_OFFSETS = {
${chromeSelectionOffsets}
} as const;

export const CHROME_SNAP_CONTACT_OFFSETS = {
${chromeSnapContactOffsets}
} as const;

export const CHROME_SNAP_LINE_OFFSETS = {
${chromeSnapLineOffsets}
} as const;

export const CHROME_MARQUEE_OFFSETS = {
${chromeMarqueeOffsets}
} as const;

export const CHROME_FOCUS_DIM_OFFSETS = {
${chromeFocusDimOffsets}
} as const;

export const CHROME_HOVER_VERTEX_OFFSETS = {
${chromeHoverVertexOffsets}
} as const;

export const CHROME_LABEL_OFFSETS = {
${chromeLabelOffsets}
} as const;

export const CHROME_CURSOR_OFFSETS = {
${chromeCursorOffsets}
} as const;

export const CHROME_CORNER_HANDLE_OFFSETS = {
${chromeCornerHandleOffsets}
} as const;

export const CHROME_PATH_VERTEX_OFFSETS = {
${chromePathVertexOffsets}
} as const;

export const CHROME_MEASURE_LINE_OFFSETS = {
${chromeMeasureLineOffsets}
} as const;

export const CHROME_REMOTE_SELECTION_OFFSETS = {
${chromeRemoteSelectionOffsets}
} as const;

export const CHROME_PEN_GUIDE_OFFSETS = {
${chromePenGuideOffsets}
} as const;

export const CHROME_LAYOUT_GRID_OFFSETS = {
${chromeLayoutGridOffsets}
} as const;

export const CHROME_COMPONENT_SET_OUTLINE_OFFSETS = {
${chromeComponentSetOutlineOffsets}
} as const;

// CHROME flag-mask bits, derived from each record's \`bits\` declaration.
${chromeHeaderFlagConsts}
${chromeSelectionFlagConsts}
${chromeLabelFlagConsts}
${chromeHoverVertexFlagConsts}
${chromePathVertexFlagConsts}
${chromeMeasureLineFlagConsts}
${chromePenGuideFlagConsts}

// PATH vertex handleFlags bits (handleIn / handleOut present).
${handleFlagConsts}

// In the u16 count of a line's points, a path's outlines, an outline's vertices, a
// text's paragraphs and a paragraph's spans: the count follows the header as a u32.
export const LONG_COUNT = ${schemaV2.longCount};

// Flag-mask bits, derived from the schema's \`bits\` declarations (1 << index).
${headerFlagConsts}
${coreFlagConsts}

// Offsets relative to the start of the UPSERT CORE block (after the ${RECORD_TAG_V2_SIZE} B tag).
export const CORE_OFFSETS = {
${coreOffsetEntries}
} as const;

// View constants shared with the Rust core (zoom ladder + LOD thresholds).
// Drift-guarded against src/core/lod.ts + src/config.ts by deltaLayoutV2.test.ts.
export const ZOOM_LADDER = [${vc.zoomLadder.join(', ')}] as const;
export const LOD_SHADOWS = ${vc.lodShadows};
export const LOD_SOLID_FILLS = ${vc.lodSolidFills};
export const LOD_HIDE_TEXT = ${vc.lodHideText};
export const LOD_MIN_LABEL = ${vc.lodMinLabel};
`;
}

/** `items` is emitted after the generated layout and before its tests, so the
 *  test module stays last in the file. */
function emitRustV2(items = ''): string {
  const positionOffsetConsts = positionV2.fields
    .map(
      (f) =>
        `pub const POSITION_OFFSET_${upperSnake(f.name)}: usize = ${f.offset};`,
    )
    .join('\n');
  const coreOffsetConsts = upsertCoreV2.fields
    .map(
      (f) => `pub const OFFSET_${f.name.toUpperCase()}: usize = ${f.offset};`,
    )
    .join('\n');

  const opConsts = Object.entries(schemaV2.ops)
    .map(([k, v]) => `pub const OP_${k}: u8 = ${v};`)
    .join('\n');

  const headerFlagConsts = rustFlagConsts('HEADER', schemaV2.header);
  const coreFlagConsts = rustFlagConsts('CORE', schemaV2.upsertCore);
  const radialFlagConsts = rustFlagConsts('RADIAL', schemaV2.radialRecord);
  const radialOffsetConsts = radialRecord.fields
    .map(
      (f) =>
        `pub const RADIAL_OFFSET_${upperSnake(f.name)}: usize = ${f.offset};`,
    )
    .join('\n');
  const instanceOverrideHeaderOffsetConsts = instanceOverrideHeader.fields
    .map(
      (f) =>
        `pub const INSTANCE_OVERRIDE_HEADER_OFFSET_${upperSnake(f.name)}: usize = ${f.offset};`,
    )
    .join('\n');
  const instanceOverrideRecordOffsetConsts = instanceOverrideRecord.fields
    .map(
      (f) =>
        `pub const INSTANCE_OVERRIDE_RECORD_OFFSET_${upperSnake(f.name)}: usize = ${f.offset};`,
    )
    .join('\n');
  const instanceOverrideCoreFlagConsts = rustFlagConsts(
    'INSTANCE_OVERRIDE_CORE',
    schemaV2.instanceOverrideRecord,
  );

  const magicLiteral = magicBytesV2
    .map((b) => `0x${b.toString(16)}`)
    .join(', ');
  const vc = schemaV2.viewConstants;
  const ladder = vc.zoomLadder.map(rustF32).join(', ');

  const textContainerOffsetConsts = textContainerHeader.fields
    .map(
      (f) =>
        `pub const TEXT_CONTAINER_OFFSET_${f.name.toUpperCase()}: usize = ${f.offset};`,
    )
    .join('\n');
  const textParagraphOffsetConsts = textParagraphHeader.fields
    .map(
      (f) =>
        `pub const TEXT_PARAGRAPH_OFFSET_${f.name.toUpperCase()}: usize = ${f.offset};`,
    )
    .join('\n');
  const textSpanOffsetConsts = textSpanRecord.fields
    .map(
      (f) =>
        `pub const TEXT_SPAN_OFFSET_${f.name.toUpperCase()}: usize = ${f.offset};`,
    )
    .join('\n');

  const chromeOffsetConsts = (
    prefix: string,
    laid: { fields: LaidOutField[] },
  ): string =>
    laid.fields
      .map(
        (f) =>
          `pub const CHROME_${prefix}_OFFSET_${f.name.toUpperCase()}: usize = ${f.offset};`,
      )
      .join('\n');
  const chromeHeaderOffsetConsts = chromeOffsetConsts('HEADER', chromeHeader);
  const chromeSelectionOffsetConsts = chromeOffsetConsts(
    'SELECTION',
    chromeSelectionRecord,
  );
  const chromeSnapContactOffsetConsts = chromeOffsetConsts(
    'SNAP_CONTACT',
    chromeSnapContactRecord,
  );
  const chromeSnapLineOffsetConsts = chromeOffsetConsts(
    'SNAP_LINE',
    chromeSnapLineRecord,
  );
  const chromeMarqueeOffsetConsts = chromeOffsetConsts(
    'MARQUEE',
    chromeMarqueeRect,
  );
  const chromeFocusDimOffsetConsts = chromeOffsetConsts(
    'FOCUS_DIM',
    chromeFocusDimRecord,
  );
  const chromeHoverVertexOffsetConsts = chromeOffsetConsts(
    'HOVER_VERTEX',
    chromeHoverVertexRecord,
  );
  const chromeLabelOffsetConsts = chromeOffsetConsts(
    'LABEL',
    chromeLabelRecord,
  );
  const chromeCursorOffsetConsts = chromeOffsetConsts(
    'CURSOR',
    chromeCursorRecord,
  );
  const chromeCornerHandleOffsetConsts = chromeOffsetConsts(
    'CORNER_HANDLE',
    chromeCornerHandleRecord,
  );
  const chromePathVertexOffsetConsts = chromeOffsetConsts(
    'PATH_VERTEX',
    chromePathVertexRecord,
  );
  const chromeMeasureLineOffsetConsts = chromeOffsetConsts(
    'MEASURE_LINE',
    chromeMeasureLineRecord,
  );
  const chromeRemoteSelectionOffsetConsts = chromeOffsetConsts(
    'REMOTE_SELECTION',
    chromeRemoteSelectionRecord,
  );
  const chromePenGuideOffsetConsts = chromeOffsetConsts(
    'PEN_GUIDE',
    chromePenGuideRecord,
  );
  const chromeLayoutGridOffsetConsts = chromeOffsetConsts(
    'LAYOUT_GRID',
    chromeLayoutGridRecord,
  );
  const chromeComponentSetOutlineOffsetConsts = chromeOffsetConsts(
    'COMPONENT_SET_OUTLINE',
    chromeComponentSetOutlineRecord,
  );

  const chromeSceneRevealOffsetConsts = chromeOffsetConsts(
    'SCENE_REVEAL',
    chromeSceneRevealRecord,
  );
  const chromeAutoLayoutMarkOffsetConsts = chromeOffsetConsts(
    'AUTO_LAYOUT_MARK',
    chromeAutoLayoutMarkRecord,
  );

  const chromeHeaderFlagConsts = rustFlagConsts(
    'CHROME_HEADER',
    schemaV2.chromeLayout.chromeHeader,
  );
  const chromeSelectionFlagConsts = rustFlagConsts(
    'CHROME_SELECTION',
    schemaV2.chromeLayout.selectionRecord,
  );
  const chromeLabelFlagConsts = rustFlagConsts(
    'CHROME_LABEL',
    schemaV2.chromeLayout.labelRecord,
  );
  const chromeHoverVertexFlagConsts = rustFlagConsts(
    'CHROME_HOVER_VERTEX',
    schemaV2.chromeLayout.hoverVertexRecord,
  );
  const chromePathVertexFlagConsts = rustFlagConsts(
    'CHROME_PATH_VERTEX',
    schemaV2.chromeLayout.pathVertexRecord,
  );
  const chromeMeasureLineFlagConsts = rustFlagConsts(
    'CHROME_MEASURE_LINE',
    schemaV2.chromeLayout.measureLineRecord,
  );
  const chromePenGuideFlagConsts = rustFlagConsts(
    'CHROME_PEN_GUIDE',
    schemaV2.chromeLayout.penGuideRecord,
  );

  return `${HEADER_V2}
#![allow(dead_code)]

// Magic '${schemaV2.magic}' bytes read little-endian as a u32.
pub const DELTA_MAGIC_LE: u32 = 0x${MAGIC_V2_LE.toString(16)};
pub const DELTA_MAGIC_BYTES: [u8; 4] = [${magicLiteral}];
pub const DELTA_V2_VERSION: u16 = ${schemaV2.version};

pub const HEADER_SIZE: usize = ${HEADER_V2_SIZE};
pub const RECORD_TAG_V2_SIZE: usize = ${RECORD_TAG_V2_SIZE};
pub const UPSERT_CORE_SIZE: usize = ${UPSERT_CORE_SIZE};
pub const REMOVE_SIZE: usize = ${REMOVE_V2_SIZE};

// Absolute x/y patch for an existing node in an incremental buffer.
pub const POSITION_RECORD_SIZE: usize = ${POSITION_RECORD_SIZE};
${positionOffsetConsts}

// Fixed RADIAL section record: polygon/star parametric shape data.
pub const RADIAL_RECORD_SIZE: usize = ${RADIAL_RECORD_SIZE};
${radialOffsetConsts}
${radialFlagConsts}

// Fixed normalized instance-override section records.
pub const INSTANCE_OVERRIDE_HEADER_SIZE: usize = ${INSTANCE_OVERRIDE_HEADER_SIZE};
${instanceOverrideHeaderOffsetConsts}
pub const INSTANCE_OVERRIDE_RECORD_SIZE: usize = ${INSTANCE_OVERRIDE_RECORD_SIZE};
${instanceOverrideRecordOffsetConsts}
${instanceOverrideCoreFlagConsts}

${opConsts}

${rustDictConsts('KIND', schemaV2.kinds, 'u8')}

${rustDictConsts('PAINT', schemaV2.paintTypes, 'u8')}

${rustDictConsts('EFFECT', schemaV2.effectTypes, 'u8')}

${rustDictConsts('BLEND', schemaV2.blendModes, 'u8')}

// UPSERT v2 sectionMask bits, which variable sections follow the CORE block.
${rustDictConsts('SECTION_BIT', schemaV2.sectionBits, 'u16')}

// Section sub-enums (stroke alignment, endpoints, path vertex types, fill
// rules, image fits): shared with the TS writer through this one schema.
${rustDictConsts('STROKE_POSITION', schemaV2.strokePositions, 'u8')}

${rustDictConsts('STROKE_CAP', schemaV2.strokeCaps, 'u8')}

${rustDictConsts('ENDPOINT', schemaV2.endpoints, 'u8')}

${rustDictConsts('VERTEX', schemaV2.vertexTypes, 'u8')}

${rustDictConsts('FILL_RULE', schemaV2.fillRules, 'u8')}

${rustDictConsts('IMAGE_FIT', schemaV2.imageFits, 'u8')}

// TEXT section sub-enums (mirror the engine text-schema unions). Shared with
// the TS writer through this one schema.
${rustDictConsts('TEXT_ALIGN', schemaV2.textAligns, 'u8')}

${rustDictConsts('TEXT_CASE', schemaV2.textCases, 'u8')}

${rustDictConsts('TEXT_DECORATION', schemaV2.textDecorations, 'u8')}

${rustDictConsts('LINE_HEIGHT_UNIT', schemaV2.lineHeightUnits, 'u8')}

${rustDictConsts('LETTER_SPACING_UNIT', schemaV2.letterSpacingUnits, 'u8')}

${rustDictConsts('VERTICAL_ALIGN', schemaV2.verticalAligns, 'u8')}

${rustDictConsts('TEXT_TRUNCATION', schemaV2.textTruncations, 'u8')}

${rustDictConsts('AUTO_RESIZE', schemaV2.autoResizeModes, 'u8')}

${rustDictConsts('LIST_STYLE', schemaV2.listStyles, 'u8')}

// TEXT section fixed-record sizes + field offsets. The section is a container
// header, then paragraphCount paragraphs (each a header + spanCount spans),
// then ONE trailing UTF-8 blob the spans index into via [runningOffset, +byteLen).
pub const TEXT_CONTAINER_HEADER_SIZE: usize = ${TEXT_CONTAINER_HEADER_SIZE};
pub const TEXT_PARAGRAPH_HEADER_SIZE: usize = ${TEXT_PARAGRAPH_HEADER_SIZE};
pub const TEXT_SPAN_RECORD_SIZE: usize = ${TEXT_SPAN_RECORD_SIZE};

${textContainerOffsetConsts}

${textParagraphOffsetConsts}

${textSpanOffsetConsts}

// CHROME channel enums (mirror the renderer chrome theme + snap axes). Shared
// with the TS writer through this one schema.
${rustDictConsts('CHROME_THEME', schemaV2.chromeTheme, 'u8')}

${rustDictConsts('SNAP_AXIS', schemaV2.snapAxes, 'u8')}

// Where a chrome label sits along its edge.
${rustDictConsts('CHROME_LABEL_ALIGN', schemaV2.chromeLabelAlign, 'u8')}

// How a chrome label is drawn: plain glyphs, or glyphs inside a bordered pill.
${rustDictConsts('CHROME_LABEL_STYLE', schemaV2.chromeLabelStyle, 'u8')}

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
${rustDictConsts('CHROME_AUTO_LAYOUT_MARK_KIND', schemaV2.chromeAutoLayoutMarkKind, 'u8')}
${rustDictConsts('CHROME_AUTO_LAYOUT_MARK_STATE', schemaV2.chromeAutoLayoutMarkState, 'u8')}
pub const CHROME_SCENE_REVEAL_RECORD_SIZE: usize = ${CHROME_SCENE_REVEAL_RECORD_SIZE};
${chromeSceneRevealOffsetConsts}
pub const CHROME_AUTO_LAYOUT_MARK_RECORD_SIZE: usize = ${CHROME_AUTO_LAYOUT_MARK_RECORD_SIZE};
${chromeAutoLayoutMarkOffsetConsts}
pub const CHROME_HEADER_SIZE: usize = ${CHROME_HEADER_SIZE};
pub const CHROME_SELECTION_RECORD_SIZE: usize = ${CHROME_SELECTION_RECORD_SIZE};
pub const CHROME_SNAP_LINE_RECORD_SIZE: usize = ${CHROME_SNAP_LINE_RECORD_SIZE};
pub const CHROME_SNAP_CONTACT_RECORD_SIZE: usize = ${CHROME_SNAP_CONTACT_RECORD_SIZE};
pub const CHROME_MARQUEE_RECT_SIZE: usize = ${CHROME_MARQUEE_RECT_SIZE};
pub const CHROME_FOCUS_DIM_RECORD_SIZE: usize = ${CHROME_FOCUS_DIM_RECORD_SIZE};
pub const CHROME_HOVER_VERTEX_RECORD_SIZE: usize = ${CHROME_HOVER_VERTEX_RECORD_SIZE};
pub const CHROME_LABEL_RECORD_SIZE: usize = ${CHROME_LABEL_RECORD_SIZE};
pub const CHROME_CURSOR_RECORD_SIZE: usize = ${CHROME_CURSOR_RECORD_SIZE};
pub const CHROME_CORNER_HANDLE_RECORD_SIZE: usize = ${CHROME_CORNER_HANDLE_RECORD_SIZE};
pub const CHROME_PATH_VERTEX_RECORD_SIZE: usize = ${CHROME_PATH_VERTEX_RECORD_SIZE};
pub const CHROME_MEASURE_LINE_RECORD_SIZE: usize = ${CHROME_MEASURE_LINE_RECORD_SIZE};
pub const CHROME_REMOTE_SELECTION_RECORD_SIZE: usize = ${CHROME_REMOTE_SELECTION_RECORD_SIZE};
pub const CHROME_PEN_GUIDE_RECORD_SIZE: usize = ${CHROME_PEN_GUIDE_RECORD_SIZE};
pub const CHROME_LAYOUT_GRID_RECORD_SIZE: usize = ${CHROME_LAYOUT_GRID_RECORD_SIZE};
pub const CHROME_COMPONENT_SET_OUTLINE_RECORD_SIZE: usize = ${CHROME_COMPONENT_SET_OUTLINE_RECORD_SIZE};

${chromeHeaderOffsetConsts}

${chromeSelectionOffsetConsts}

${chromeSnapLineOffsetConsts}
${chromeSnapContactOffsetConsts}

${chromeMarqueeOffsetConsts}

${chromeFocusDimOffsetConsts}

${chromeHoverVertexOffsetConsts}

${chromeLabelOffsetConsts}

${chromeCursorOffsetConsts}

${chromeCornerHandleOffsetConsts}

${chromePathVertexOffsetConsts}

${chromeMeasureLineOffsetConsts}

${chromeRemoteSelectionOffsetConsts}

${chromePenGuideOffsetConsts}

${chromeLayoutGridOffsetConsts}

${chromeComponentSetOutlineOffsetConsts}

// CHROME flag-mask bits, derived from each record's \`bits\` declaration.
${chromeHeaderFlagConsts}
${chromeSelectionFlagConsts}
${chromeLabelFlagConsts}
${chromeHoverVertexFlagConsts}
${chromePathVertexFlagConsts}
${chromeMeasureLineFlagConsts}
${chromePenGuideFlagConsts}

// PATH vertex handleFlags bits (handleIn / handleOut present).
${rustDictConsts('HANDLE_FLAG', schemaV2.handleFlags, 'u8')}

// In the u16 count of a line's points, a path's outlines, an outline's vertices, a
// text's paragraphs and a paragraph's spans: the count follows the header as a u32.
pub const LONG_COUNT: u16 = ${schemaV2.longCount};

// Flag-mask bits, derived from the schema's \`bits\` declarations (1 << index).
${headerFlagConsts}
${coreFlagConsts}

// Offsets relative to the start of the UPSERT CORE block (after the ${RECORD_TAG_V2_SIZE} B tag).
${coreOffsetConsts}

// View constants shared with the TS shell (zoom ladder + LOD thresholds).
pub const ZOOM_LADDER: [f32; ${vc.zoomLadder.length}] = [${ladder}];
pub const LOD_SHADOWS: f32 = ${rustF32(vc.lodShadows)};
pub const LOD_SOLID_FILLS: f32 = ${rustF32(vc.lodSolidFills)};
pub const LOD_HIDE_TEXT: f32 = ${rustF32(vc.lodHideText)};
pub const LOD_MIN_LABEL: f32 = ${rustF32(vc.lodMinLabel)};
${items}
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn layout_constants_v2() {
        assert_eq!(DELTA_MAGIC_LE, 0x445a4c47);
        assert_eq!(DELTA_V2_VERSION, ${schemaV2.version});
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
`;
}

// ---------------------------------------------------------------------------
// Write all generated files (deterministic: idempotent output).
// ---------------------------------------------------------------------------

function writeGenerated(path: string, contents: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, contents, 'utf-8');
}

writeGenerated(tsV2Out, emitTsV2() + emitAnimationLayout('ts'));
writeGenerated(rustV2Out, emitRustV2(emitAnimationLayout('rs')));

console.log(`generated ${tsV2Out}`);
console.log(`generated ${rustV2Out}`);

function emitAnimationLayout(language: 'ts' | 'rs'): string {
  const constant = (name: string, value: number, type = 'usize') =>
    language === 'ts'
      ? `export const ${name} = ${value};`
      : `pub const ${name}: ${type} = ${value};`;
  const lines = [
    '\n// Immutable animation resource protocol.',
    constant('ANIMATION_VERSION', schemaV2.animationVersion, 'u32'),
    constant('ANIMATION_MAGIC', schemaV2.animationMagic, 'u32'),
  ];
  for (const [name, value] of Object.entries(schemaV2.animationLimits))
    lines.push(constant(`ANIMATION_MAX_${name}`, value));
  for (const [name, value] of Object.entries(schemaV2.animationInstanceFlags))
    lines.push(
      constant(`ANIMATION_INSTANCE_FLAG_${upperSnake(name)}`, value, 'u32'),
    );
  for (const [name, value] of Object.entries(schemaV2.animationEasing))
    lines.push(constant(`ANIMATION_EASING_${upperSnake(name)}`, value, 'u32'));
  for (const [name, fields] of Object.entries(schemaV2.animationLayout)) {
    const record = layout(fields);
    const prefix = `ANIMATION_${upperSnake(name)}`;
    lines.push(constant(`${prefix}_SIZE`, record.size));
    for (const field of record.fields)
      lines.push(
        constant(`${prefix}_OFFSET_${upperSnake(field.name)}`, field.offset),
      );
  }
  return lines.join('\n') + '\n';
}
