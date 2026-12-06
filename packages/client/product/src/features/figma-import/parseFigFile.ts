import { FigImportError } from './FigImportError';
import { decodeBinarySchema, compileSchema } from 'kiwi-schema';
import { Inflate } from 'pako';
import { Decompress as ZstdDecompress } from 'fzstd';
import JSZip from 'jszip';

export interface ParsedFigFile {
  nodeChanges: FigmaNodeChange[];
  blobs: FigmaBlob[];
  zipImages: Map<string, Uint8Array>; // hash → image bytes from ZIP images/ folder
}

export interface FigImportLimits {
  maxInputBytes: number;
  maxEntries: number;
  maxEntryExpandedBytes: number;
  maxTotalExpandedBytes: number;
  maxCompressionRatio: number;
}

export const DEFAULT_FIG_IMPORT_LIMITS: Readonly<FigImportLimits> =
  Object.freeze({
    maxInputBytes: 256 * 1024 * 1024,
    maxEntries: 20_000,
    maxEntryExpandedBytes: 64 * 1024 * 1024,
    maxTotalExpandedBytes: 512 * 1024 * 1024,
    maxCompressionRatio: 200,
  });

export interface FigImportBudgetLedger {
  expandedBytes: number;
}

export function createFigImportBudgetLedger(): FigImportBudgetLedger {
  return { expandedBytes: 0 };
}

function budgetError(detail: string): Error {
  return new FigImportError(
    'limit-exceeded',
    `This .fig file is too large or compressed too heavily (${detail}).`,
  );
}

// Minimal types for what we use from Figma's schema (replaces fig-kiwi/schema-defs)
export interface FigmaGUID {
  sessionID: number;
  localID: number;
}

export interface FigmaParentIndex {
  guid: FigmaGUID;
  position: string;
}

export interface FigmaVector {
  x: number;
  y: number;
}

/**
 * Raw `.fig` represents optional vectors as a message wrapping `Vector` in a
 * `value` field. The direct x/y aliases are kept for older decoded fixtures and
 * source adapters that already flattened the wrapper.
 */
export interface FigmaOptionalVector {
  value?: Partial<FigmaVector>;
  x?: number;
  y?: number;
}

export interface FigmaMatrix {
  m00: number;
  m01: number;
  m02: number;
  m10: number;
  m11: number;
  m12: number;
}

export interface FigmaColor {
  r: number;
  g: number;
  b: number;
  a: number;
}

export interface FigmaColorStop {
  color: FigmaColor;
  position: number;
}

export interface FigmaImage {
  hash?: Uint8Array;
  name?: string;
  dataBlob?: number;
}

export interface FigmaPaint {
  type?: string;
  color?: FigmaColor;
  opacity?: number;
  visible?: boolean;
  blendMode?: string;
  stops?: FigmaColorStop[];
  transform?: FigmaMatrix;
  image?: FigmaImage;
  imageScaleMode?: string;
  rotation?: number;
  scale?: number;
}

export interface FigmaEffect {
  type?: string;
  color?: FigmaColor;
  offset?: FigmaVector;
  radius?: number;
  visible?: boolean;
  blendMode?: string;
  spread?: number;
}

export interface FigmaFontName {
  family: string;
  style: string;
  postscript: string;
}

/**
 * One entry of a text node's `styleOverrideTable` — a SPARSE per-run style
 * override. In the `.fig` kiwi schema each entry is itself a (partial)
 * `NodeChange` carrying a `styleID` plus ONLY the text fields that differ from
 * the node's base style; every unset field falls back to the base. `styleID`
 * matches the values stored in `characterStyleIDs`. We type only the fields we
 * read; the index signature keeps the rest of the dynamically-decoded entry
 * accessible for never-silent detection (e.g. `fontVariations`).
 *
 * Confirmed against the fig-kiwi schema (`TextData.styleOverrideTable: NodeChange[]`).
 */
export interface FigmaTextStyleOverride {
  styleID?: number;
  fontName?: FigmaFontName;
  fontSize?: number;
  textDecoration?: string;
  textCase?: string;
  letterSpacing?: FigmaNumberValue;
  lineHeight?: FigmaNumberValue;
  fillPaints?: FigmaPaint[];
  hyperlink?: unknown;
  fontVariations?: unknown[];
  [key: string]: unknown;
}

/**
 * Per-line list/paragraph metadata (`TextData.lines[]` in the kiwi schema),
 * one entry per hard-break line of `characters`. `lineType` gives the list
 * membership; `indentationLevel` gives the 0-based nesting depth (Figma
 * reconstructs the list tree from consecutive indentation, not structural
 * nesting). There is NO per-line ordered-list start offset in the schema —
 * ordered lists always begin at 1.
 */
export interface FigmaTextLineData {
  /** 'PLAIN' | 'ORDERED_LIST' | 'UNORDERED_LIST' */
  lineType?: string;
  indentationLevel?: number;
}

export interface FigmaTextData {
  characters?: string;
  /**
   * One styleID per UTF-16 code unit of `characters` (`0` = the node's base
   * style). Each value indexes `styleOverrideTable`. Length should equal
   * `characters.length` (both code-unit based).
   */
  characterStyleIDs?: number[];
  /** Sparse per-run style overrides, keyed by `styleID`. */
  styleOverrideTable?: FigmaTextStyleOverride[];
  /** Per-line list/paragraph metadata, parallel to the hard-break lines. */
  lines?: FigmaTextLineData[];
}

export interface FigmaVectorData {
  vertices?: Array<{ x: number; y: number }>;
  segments?: Array<{
    start: number;
    end: number;
    tangentStart?: { x: number; y: number };
    tangentEnd?: { x: number; y: number };
  }>;
  regions?: Array<{ loops: number[][]; windingRule?: string }>;
}

export interface FigmaNumberValue {
  value: number;
  units: string;
}

/**
 * A single entry of a node's `exportSettings` in the `.fig` kiwi schema.
 * `imageType` is the format enum (`PNG` / `JPG` / `SVG` / `PDF`), `constraint`
 * carries the size rule (`CONTENT_SCALE` / `CONTENT_WIDTH` / `CONTENT_HEIGHT`
 * + a numeric `value`). Every field is optional — Figma omits defaults.
 */
export interface FigmaExportSettings {
  suffix?: string;
  imageType?: string;
  contentsOnly?: boolean;
  constraint?: { type?: string; value?: number };
}

export interface FigmaBlob {
  bytes?: Uint8Array;
}

/**
 * A single entry of a frame's `layoutGrids` in the `.fig` kiwi schema. The
 * internal enum names mirror the plugin API (verified for constraints, which
 * share this uppercase convention): `pattern` ∈ `COLUMNS`/`ROWS`/`GRID`,
 * `alignment` ∈ `MIN`/`MAX`/`STRETCH`/`CENTER`. `sectionSize` is the band width /
 * cell edge, `gutterSize` the gap, `offset` the outer margin, `count` the number
 * of columns/rows. Every field is optional — Figma omits defaults.
 */
export interface FigmaLayoutGrid {
  pattern?: string;
  alignment?: string;
  sectionSize?: number;
  gutterSize?: number;
  offset?: number;
  count?: number;
  visible?: boolean;
  color?: FigmaColor;
}

// ---- Component properties (fig-kiwi names) ----
//
// The `.fig` kiwi schema names these `componentPropDefs` / `componentPropRefs` /
// `componentPropAssignments` (verified against the reverse-engineered kiwi
// schema — NOT the plugin-API `componentPropertyDefinitions`). A def's identity
// is a GUID; its display name may carry Figma's `#X:Y` collision suffix.

/** BOOL / TEXT / COLOR / INSTANCE_SWAP — there is NO `VARIANT` type here (variant
 *  axes are represented separately by explicit set axes and variant coordinates).
 *  `COLOR` has no crystal equivalent. */
export type FigmaComponentPropType =
  | 'BOOL'
  | 'TEXT'
  | 'COLOR'
  | 'INSTANCE_SWAP';

/** Which node field a child binds to its property. */
export type FigmaComponentPropNodeField =
  | 'VISIBLE'
  | 'TEXT_DATA'
  | 'OVERRIDDEN_SYMBOL_ID'
  | 'INHERIT_FILL_STYLE_ID';

/** A property value — exactly one of the three fields is populated per the kiwi
 *  union (bool → BOOL, text → TEXT, guid → INSTANCE_SWAP / COLOR-style). */
export interface FigmaComponentPropValue {
  boolValue?: boolean;
  textValue?: FigmaTextData;
  guidValue?: FigmaGUID;
}

/** A typed property definition, on a component set (or standalone component). */
export interface FigmaComponentPropDef {
  id?: FigmaGUID;
  name?: string;
  initialValue?: FigmaComponentPropValue;
  type?: FigmaComponentPropType;
  isDeleted?: boolean;
  preferredValues?: { stringValues?: string[] };
}

/** A child node's binding of one node field to a property def. */
export interface FigmaComponentPropRef {
  defID?: FigmaGUID;
  componentPropNodeField?: FigmaComponentPropNodeField;
  isDeleted?: boolean;
}

/** An instance's assigned value for one property def. */
export interface FigmaComponentPropAssignment {
  defID?: FigmaGUID;
  value?: FigmaComponentPropValue;
}

export interface FigmaNodeChange {
  guid?: FigmaGUID;
  componentID?: FigmaGUID;
  /** External asset key used by instance-swap preferred values. */
  componentKey?: string;
  parentIndex?: FigmaParentIndex;
  type?: string;
  name?: string;
  /** A canvas Figma keeps for itself (library component copies), hidden in its UI. */
  internalOnly?: boolean;
  visible?: boolean;
  locked?: boolean;
  opacity?: number;
  blendMode?: string;
  size?: FigmaVector;
  transform?: FigmaMatrix;
  fillPaints?: FigmaPaint[];
  backgroundPaints?: FigmaPaint[];
  strokePaints?: FigmaPaint[];
  strokeWeight?: number;
  /** Raw Kiwi/Plugin per-edge stroke widths. Present when individual sides are authored. */
  strokeTopWeight?: number;
  strokeRightWeight?: number;
  strokeBottomWeight?: number;
  strokeLeftWeight?: number;
  /** Older/raw Kiwi spelling guarded by an explicit independent-sides flag. */
  borderStrokeWeightsIndependent?: boolean;
  borderTopWeight?: number;
  borderRightWeight?: number;
  borderBottomWeight?: number;
  borderLeftWeight?: number;
  /** REST-shaped spelling accepted by the same source boundary. */
  individualStrokeWeights?: {
    top?: number;
    right?: number;
    bottom?: number;
    left?: number;
  };
  strokeAlign?: string;
  /** Node-level dash pattern (alternating on/off arc-lengths). */
  dashPattern?: number[];
  /** Node-level stroke cap: 'NONE' | 'ROUND' | 'SQUARE' | arrow caps. */
  strokeCap?: string;
  effects?: FigmaEffect[];
  cornerRadius?: number;
  rectangleTopLeftCornerRadius?: number;
  rectangleTopRightCornerRadius?: number;
  rectangleBottomLeftCornerRadius?: number;
  rectangleBottomRightCornerRadius?: number;
  rectangleCornerRadiiIndependent?: boolean;
  cornerSmoothing?: number;
  fontSize?: number;
  fontName?: FigmaFontName;
  textData?: FigmaTextData;
  textAlignHorizontal?: string;
  textAlignVertical?: string;
  textAutoResize?: string;
  lineHeight?: FigmaNumberValue;
  letterSpacing?: FigmaNumberValue;
  paragraphSpacing?: number;
  textDecoration?: string; // 'NONE' | 'UNDERLINE' | 'STRIKETHROUGH'
  textCase?: string; // 'ORIGINAL' | 'UPPER' | 'LOWER' | 'TITLE' | 'SMALL_CAPS' | 'SMALL_CAPS_FORCED'
  frameMaskDisabled?: boolean;
  // Auto-layout (stack) fields
  stackMode?: string;
  /** Current Plugin/REST-shaped aliases also emitted by some `.fig` schemas. */
  layoutMode?: string;
  stackSpacing?: number;
  itemSpacing?: number;
  /** Current raw `.fig` wrap enum: `NO_WRAP` | `WRAP`. */
  stackWrap?: string;
  layoutWrap?: string;
  /** Current raw `.fig` explicit gap between wrapped lines. */
  stackCounterSpacing?: number | null;
  counterAxisSpacing?: number | null;
  /** Current raw `.fig` wrapped-line distribution: `AUTO` | `SPACE_BETWEEN`. */
  stackCounterAlignContent?: string;
  counterAxisAlignContent?: string;
  stackPadding?: number;
  stackHorizontalPadding?: number;
  stackVerticalPadding?: number;
  /** Older raw Kiwi physical padding fields. */
  stackPaddingTop?: number;
  stackPaddingRight?: number;
  stackPaddingBottom?: number;
  stackPaddingLeft?: number;
  paddingTop?: number;
  paddingRight?: number;
  paddingBottom?: number;
  paddingLeft?: number;
  horizontalPadding?: number;
  verticalPadding?: number;
  /** Older raw Kiwi main-axis gap fields. */
  stackHorizontalGap?: number;
  stackVerticalGap?: number;
  stackPrimaryAlignItems?: string;
  stackCounterAlignItems?: string;
  /** Earliest raw Kiwi container cross-axis alignment spelling. */
  stackCounterAlign?: string;
  primaryAxisAlignItems?: string;
  counterAxisAlignItems?: string;
  /** Raw Kiwi physical container sizing (`FIXED` / `RESIZE_TO_FIT*`). */
  stackWidth?: string;
  stackHeight?: string;
  stackPrimarySizing?: string;
  stackCounterSizing?: string;
  primaryAxisSizingMode?: string;
  counterAxisSizingMode?: string;
  layoutSizingHorizontal?: string;
  layoutSizingVertical?: string;
  stackAlign?: string;
  stackJustify?: string;
  /** Public field also present in current raw/Plugin-shaped payloads. */
  strokesIncludedInLayout?: boolean;
  /** Raw Kiwi spelling of `strokesIncludedInLayout`. */
  bordersTakeSpace?: boolean;
  stackReverseZIndex?: boolean;
  itemReverseZIndex?: boolean;
  stackPositioning?: string;
  layoutPositioning?: string;
  stackChildPrimaryGrow?: number;
  layoutGrow?: number;
  stackChildAlignSelf?: string;
  layoutAlign?: string;
  /** Raw Kiwi physical min/max vectors. Missing axis means no bound. */
  minSize?: FigmaOptionalVector;
  maxSize?: FigmaOptionalVector;
  // Per-child ABSOLUTE min/max clamps (auto-layout children). Figma: `number |
  // null`, positive; null ⇒ no clamp. Canonicalize onto physical item bounds.
  minWidth?: number | null;
  maxWidth?: number | null;
  minHeight?: number | null;
  maxHeight?: number | null;
  // Constraints (pin/scale relative to the containing frame). Enum:
  // 'MIN' | 'CENTER' | 'MAX' | 'STRETCH' | 'SCALE'.
  horizontalConstraint?: string;
  verticalConstraint?: string;
  // Layout grids (columns / rows / grid overlay on a frame).
  layoutGrids?: FigmaLayoutGrid[];
  vectorData?: FigmaVectorData;
  // Instance → main-component link. Figma stores it on `symbolData.symbolID`
  // (Sketch-era "symbol" naming), NOT a top-level `componentID`.
  symbolData?: {
    symbolID?: FigmaGUID;
    // Per-descendant overrides applied on this instance. Each entry is a (sparse)
    // NodeChange keyed by `guidPath.guids` (the path of source guids to the
    // overridden node; we match the deepest). We type only the fields we read:
    // fill recolor (`fillPaints`), child visibility (`visible`), text content
    // (`textData.characters`), and a nested-instance swap (`symbolData.symbolID`).
    symbolOverrides?: Array<{
      guidPath?: { guids?: FigmaGUID[] };
      fillPaints?: FigmaPaint[];
      visible?: boolean;
      textData?: FigmaTextData;
      symbolData?: { symbolID?: FigmaGUID };
    }>;
  };
  // Figma's RESOLVED per-descendant instance content (flattened through nesting):
  // each entry shares the override `guidPath` space AND carries the same LOCAL
  // `transform` + `size` as the matching component-definition node. That makes it
  // the bridge that maps an override (derived guid space) to the flattened engine
  // node (matched by local transform + size) — see `applyInstanceOverrides`.
  derivedSymbolData?: Array<{
    guidPath?: { guids?: FigmaGUID[] };
    size?: FigmaVector;
    transform?: FigmaMatrix;
    fillGeometry?: Array<{ commandsBlob?: number; windingRule?: string }>;
    strokeGeometry?: Array<{ commandsBlob?: number; windingRule?: string }>;
  }>;
  // Flattened render geometry — Figma stores the resolved fill path (incl.
  // boolean-op results) as a command stream in a blob. `commandsBlob` indexes
  // into the parsed `blobs` array.
  fillGeometry?: Array<{
    commandsBlob?: number;
    windingRule?: string;
    styleID?: number;
  }>;
  // Outlined stroke region — present on stroke-only vectors (outline icons).
  strokeGeometry?: Array<{
    commandsBlob?: number;
    windingRule?: string;
    styleID?: number;
  }>;
  // Arc/donut parameters on ellipses. Full disc = { 0, 2π, 0 }; a ring has
  // innerRadius > 0 and/or a partial angular sweep (progress indicators).
  arcData?: { startingAngle: number; endingAngle: number; innerRadius: number };
  // Parametric radial shapes (REGULAR_POLYGON / STAR). `count` is the number of
  // outer points; `starInnerScale` (STAR only) is the inner-radius ratio in
  // [0,1]. Figma ALSO pre-flattens the shape into `fillGeometry`, so a shape
  // whose count is outside the engine's editable range falls back to that path.
  count?: number;
  starInnerScale?: number;
  startArrowhead?: string;
  endArrowhead?: string;
  // Per-node export instructions (PNG/JPG/SVG/PDF @ scale/width/height + suffix).
  exportSettings?: FigmaExportSettings[];
  // Component properties. `componentPropDefs` on a component set / standalone
  // component; `componentPropRefs` on a child that binds a node field to a def;
  // `componentPropAssignments` on an instance (its per-property values).
  componentPropDefs?: FigmaComponentPropDef[];
  componentPropRefs?: FigmaComponentPropRef[];
  componentPropAssignments?: FigmaComponentPropAssignment[];
  // Many more fields exist but we only type what we use
  [key: string]: unknown;
}

// ---- Figma archive container (fig-kiwi prelude + size-prefixed chunks) ----

const FIG_KIWI_PRELUDE = 'fig-kiwi';
const ZIP_SIGNATURE = 0x504b; // "PK"

function parseFigKiwiArchive(buffer: Uint8Array): Uint8Array[] {
  const view = new DataView(
    buffer.buffer,
    buffer.byteOffset,
    buffer.byteLength,
  );
  let offset = 0;

  // Read prelude
  const prelude = String.fromCharCode(
    ...buffer.slice(0, FIG_KIWI_PRELUDE.length),
  );
  if (prelude !== FIG_KIWI_PRELUDE) {
    throw new FigImportError(
      'invalid-archive',
      `Invalid fig-kiwi prelude: "${prelude}"`,
    );
  }
  offset += FIG_KIWI_PRELUDE.length;

  // Read version (uint32 LE)
  // const version = view.getUint32(offset, true);
  offset += 4;

  // Read chunks: [uint32 size][data bytes] repeated
  const files: Uint8Array[] = [];
  while (offset + 4 < buffer.length) {
    const size = view.getUint32(offset, true);
    offset += 4;
    files.push(buffer.slice(offset, offset + size));
    offset += size;
  }

  return files;
}

interface ExtractResult {
  archiveBytes: Uint8Array;
  zipImages: Map<string, Uint8Array>;
}

async function extractFromFile(
  buffer: ArrayBuffer,
  limits: FigImportLimits,
  ledger: FigImportBudgetLedger,
): Promise<ExtractResult> {
  const bytes = new Uint8Array(buffer);
  const zipImages = new Map<string, Uint8Array>();

  // Check if ZIP (modern .fig format)
  if (bytes.length >= 2 && ((bytes[0] << 8) | bytes[1]) === ZIP_SIGNATURE) {
    const zip = await JSZip.loadAsync(buffer).catch((cause: unknown) => {
      throw new FigImportError('invalid-archive', 'Invalid .fig ZIP archive', {
        cause,
      });
    });
    const entries = Object.values(zip.files);
    if (entries.length > limits.maxEntries)
      throw budgetError('too many ZIP entries');
    const advertisedEntries = new Set<string>();
    for (const entry of entries) {
      if (entry.dir) continue;
      const data = (
        entry as unknown as {
          _data?: { compressedSize?: number; uncompressedSize?: number };
        }
      )._data;
      const compressed = data?.compressedSize;
      const expanded = data?.uncompressedSize;
      if (typeof expanded === 'number') {
        advertisedEntries.add(entry.name);
        if (expanded > limits.maxEntryExpandedBytes)
          throw budgetError(
            `entry ${entry.name} exceeds the expanded-size limit`,
          );
        ledger.expandedBytes += expanded;
        if (ledger.expandedBytes > limits.maxTotalExpandedBytes)
          throw budgetError('ZIP expanded-size total exceeds the limit');
        if (
          typeof compressed === 'number' &&
          compressed > 0 &&
          expanded / compressed > limits.maxCompressionRatio
        ) {
          throw budgetError(
            `entry ${entry.name} exceeds the compression-ratio limit`,
          );
        }
      }
    }

    // Extract images from images/ folder
    for (const [name, entry] of Object.entries(zip.files)) {
      if (name.startsWith('images/') && !entry.dir) {
        const hash = name.replace('images/', '');
        const data = await entry.async('uint8array');
        if (!advertisedEntries.has(name))
          accountExpanded(data.length, limits, ledger, `entry ${name}`);
        zipImages.set(hash, data);
      }
    }

    // Try canvas.fig first
    const figEntry = zip.file('canvas.fig');
    if (figEntry) {
      const archiveBytes = await figEntry.async('uint8array');
      if (!advertisedEntries.has('canvas.fig'))
        accountExpanded(
          archiveBytes.length,
          limits,
          ledger,
          'entry canvas.fig',
        );
      return { archiveBytes, zipImages };
    }

    // Try any file with fig-kiwi prelude
    for (const name of Object.keys(zip.files)) {
      if (zip.files[name].dir) continue;
      const data = await zip.files[name].async('uint8array');
      if (!advertisedEntries.has(name))
        accountExpanded(data.length, limits, ledger, `entry ${name}`);
      const pre = String.fromCharCode(
        ...data.slice(0, FIG_KIWI_PRELUDE.length),
      );
      if (pre === FIG_KIWI_PRELUDE) {
        return { archiveBytes: data, zipImages };
      }
    }

    throw new FigImportError(
      'missing-canvas',
      'Invalid .fig file: no canvas data found in ZIP',
    );
  }

  // Check if direct fig-kiwi format
  const prelude = String.fromCharCode(
    ...bytes.slice(0, FIG_KIWI_PRELUDE.length),
  );
  if (prelude === FIG_KIWI_PRELUDE) {
    return { archiveBytes: bytes, zipImages };
  }

  throw new FigImportError(
    'invalid-format',
    'Invalid .fig file: unrecognized format',
  );
}

/** Refuse a `.fig` input over the size limit, before anything reads it. */
export function assertFigInputSize(
  size: number,
  limits: Pick<FigImportLimits, 'maxInputBytes'> = DEFAULT_FIG_IMPORT_LIMITS,
): void {
  if (size > limits.maxInputBytes)
    throw budgetError('input-size limit exceeded');
}

/** The input may be the file or its bytes already read (a background task gets bytes). */
export async function parseFigFile(
  file: Blob | ArrayBuffer,
  overrides: Partial<FigImportLimits> = {},
): Promise<ParsedFigFile> {
  const limits = { ...DEFAULT_FIG_IMPORT_LIMITS, ...overrides };
  const ledger = createFigImportBudgetLedger();
  assertFigInputSize(
    file instanceof ArrayBuffer ? file.byteLength : file.size,
    limits,
  );
  const buffer = file instanceof ArrayBuffer ? file : await file.arrayBuffer();
  const { archiveBytes, zipImages } = await extractFromFile(
    buffer,
    limits,
    ledger,
  );
  const files = parseFigKiwiArchive(archiveBytes);

  if (files.length < 2) {
    throw new FigImportError(
      'invalid-archive',
      'Invalid .fig file: expected schema and data chunks',
    );
  }

  const [schemaCompressed, dataCompressed] = files;

  // Detect compression format and decompress
  function decompress(data: Uint8Array): Uint8Array {
    // Zstandard: magic bytes 28 b5 2f fd
    if (
      data.length >= 4 &&
      data[0] === 0x28 &&
      data[1] === 0xb5 &&
      data[2] === 0x2f &&
      data[3] === 0xfd
    ) {
      return decompressFigChunk(data, 'zstd', limits, ledger);
    }
    // Zlib: first byte 78 (deflate with zlib header)
    if (data.length >= 2 && data[0] === 0x78) {
      return decompressFigChunk(data, 'zlib', limits, ledger);
    }
    // Raw deflate
    try {
      return decompressFigChunk(data, 'raw', limits, ledger);
    } catch (error) {
      if (error instanceof FigImportError && error.code === 'limit-exceeded')
        throw error;
      // Not compressed — return as-is
      return data;
    }
  }

  const schemaInflated = decompress(schemaCompressed);
  const dataInflated = decompress(dataCompressed);

  try {
    const schema = decodeBinarySchema(schemaInflated);
    const compiledSchema = compileSchema(schema);
    const message = compiledSchema.decodeMessage(dataInflated);
    return {
      nodeChanges: message.nodeChanges ?? [],
      blobs: message.blobs ?? [],
      zipImages,
    };
  } catch (cause) {
    throw new FigImportError(
      'invalid-archive',
      'Invalid .fig schema or design chunks',
      { cause },
    );
  }
}

export function decompressFigChunk(
  data: Uint8Array,
  format: 'zstd' | 'zlib' | 'raw',
  overrides: Partial<FigImportLimits> = {},
  ledger: FigImportBudgetLedger = createFigImportBudgetLedger(),
): Uint8Array {
  const limits = { ...DEFAULT_FIG_IMPORT_LIMITS, ...overrides };
  const chunks: Uint8Array[] = [];
  let total = 0;
  const onData = (chunk: Uint8Array) => {
    total += chunk.length;
    if (total > limits.maxEntryExpandedBytes) {
      throw budgetError('inflated chunk exceeds the expanded-size limit');
    }
    accountExpanded(chunk.length, limits, ledger, 'inflated chunks');
    if (data.length > 0 && total / data.length > limits.maxCompressionRatio) {
      throw budgetError('inflated chunk exceeds the compression-ratio limit');
    }
    chunks.push(chunk.slice());
  };
  if (format === 'zstd') {
    const decoder = new ZstdDecompress((chunk) => onData(chunk));
    try {
      decoder.push(data, true);
    } catch (error) {
      if (error instanceof FigImportError) throw error;
      throw new FigImportError(
        'invalid-compression',
        'Invalid compressed .fig data',
        { cause: error },
      );
    }
  } else {
    const decoder = new Inflate({
      raw: format === 'raw',
      chunkSize: 64 * 1024,
    });
    decoder.onData = onData;
    decoder.push(data, true);
    if (decoder.err)
      throw new FigImportError(
        'invalid-compression',
        decoder.msg || 'Invalid compressed .fig data',
      );
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

function accountExpanded(
  bytes: number,
  limits: FigImportLimits,
  ledger: FigImportBudgetLedger,
  label: string,
): void {
  ledger.expandedBytes += bytes;
  if (ledger.expandedBytes > limits.maxTotalExpandedBytes) {
    throw budgetError(`${label} exceed the cumulative expanded-size limit`);
  }
}
