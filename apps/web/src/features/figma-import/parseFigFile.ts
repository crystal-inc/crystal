import { decodeBinarySchema, compileSchema } from 'kiwi-schema';
import { inflate, inflateRaw } from 'pako';
import { decompress as zstdDecompress } from 'fzstd';
import JSZip from 'jszip';

export interface ParsedFigFile {
  nodeChanges: FigmaNodeChange[];
  blobs: FigmaBlob[];
  zipImages: Map<string, Uint8Array>; // hash → image bytes from ZIP images/ folder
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
 *  axes are derived from variant child names). `COLOR` has no glaze equivalent. */
export type FigmaComponentPropType = 'BOOL' | 'TEXT' | 'COLOR' | 'INSTANCE_SWAP';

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
  stackSpacing?: number;
  stackPadding?: number;
  stackHorizontalPadding?: number;
  stackVerticalPadding?: number;
  stackPaddingRight?: number;
  stackPaddingBottom?: number;
  stackPrimaryAlignItems?: string;
  stackCounterAlignItems?: string;
  stackAlign?: string;
  stackJustify?: string;
  stackReverseZIndex?: boolean;
  stackPositioning?: string;
  stackChildPrimaryGrow?: number;
  stackChildAlignSelf?: string;
  // Per-child ABSOLUTE min/max clamps (auto-layout children). Figma: `number |
  // null`, positive; null ⇒ no clamp. Map 1:1 onto our LayoutChildConfig.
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
  fillGeometry?: Array<{ commandsBlob?: number; windingRule?: string; styleID?: number }>;
  // Outlined stroke region — present on stroke-only vectors (outline icons).
  strokeGeometry?: Array<{ commandsBlob?: number; windingRule?: string; styleID?: number }>;
  // Arc/donut parameters on ellipses. Full disc = { 0, 2π, 0 }; a ring has
  // innerRadius > 0 and/or a partial angular sweep (progress indicators).
  arcData?: { startingAngle: number; endingAngle: number; innerRadius: number };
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

// ---- Figma Archive Parser (ported from fig-kiwi) ----

const FIG_KIWI_PRELUDE = 'fig-kiwi';
const ZIP_SIGNATURE = 0x504b; // "PK"

function parseFigKiwiArchive(buffer: Uint8Array): Uint8Array[] {
  const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  let offset = 0;

  // Read prelude
  const prelude = String.fromCharCode(...buffer.slice(0, FIG_KIWI_PRELUDE.length));
  if (prelude !== FIG_KIWI_PRELUDE) {
    throw new Error(`Invalid fig-kiwi prelude: "${prelude}"`);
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

async function extractFromFile(buffer: ArrayBuffer): Promise<ExtractResult> {
  const bytes = new Uint8Array(buffer);
  const zipImages = new Map<string, Uint8Array>();

  // Check if ZIP (modern .fig format)
  if (bytes.length >= 2 && (bytes[0] << 8 | bytes[1]) === ZIP_SIGNATURE) {
    const zip = await JSZip.loadAsync(buffer);

    // Extract images from images/ folder
    for (const [name, entry] of Object.entries(zip.files)) {
      if (name.startsWith('images/') && !entry.dir) {
        const hash = name.replace('images/', '');
        const data = await entry.async('uint8array');
        zipImages.set(hash, data);
      }
    }

    // Try canvas.fig first
    const figEntry = zip.file('canvas.fig');
    if (figEntry) {
      return { archiveBytes: await figEntry.async('uint8array'), zipImages };
    }

    // Try any file with fig-kiwi prelude
    for (const name of Object.keys(zip.files)) {
      if (zip.files[name].dir) continue;
      const data = await zip.files[name].async('uint8array');
      const pre = String.fromCharCode(...data.slice(0, FIG_KIWI_PRELUDE.length));
      if (pre === FIG_KIWI_PRELUDE) {
        return { archiveBytes: data, zipImages };
      }
    }

    throw new Error('Invalid .fig file: no canvas data found in ZIP');
  }

  // Check if direct fig-kiwi format
  const prelude = String.fromCharCode(...bytes.slice(0, FIG_KIWI_PRELUDE.length));
  if (prelude === FIG_KIWI_PRELUDE) {
    return { archiveBytes: bytes, zipImages };
  }

  throw new Error('Invalid .fig file: unrecognized format');
}

export async function parseFigFile(file: File): Promise<ParsedFigFile> {
  const buffer = await file.arrayBuffer();
  const { archiveBytes, zipImages } = await extractFromFile(buffer);
  const files = parseFigKiwiArchive(archiveBytes);

  if (files.length < 2) {
    throw new Error('Invalid .fig file: expected schema and data chunks');
  }

  const [schemaCompressed, dataCompressed] = files;

  // Detect compression format and decompress
  function decompress(data: Uint8Array): Uint8Array {
    // Zstandard: magic bytes 28 b5 2f fd
    if (data.length >= 4 && data[0] === 0x28 && data[1] === 0xb5 && data[2] === 0x2f && data[3] === 0xfd) {
      return zstdDecompress(data);
    }
    // Zlib: first byte 78 (deflate with zlib header)
    if (data.length >= 2 && data[0] === 0x78) {
      return inflate(data);
    }
    // Raw deflate
    try {
      return inflateRaw(data);
    } catch {
      // Not compressed — return as-is
      return data;
    }
  }

  const schemaInflated = decompress(schemaCompressed);
  const dataInflated = decompress(dataCompressed);

  const schema = decodeBinarySchema(schemaInflated);
  const compiledSchema = compileSchema(schema);
  const message = compiledSchema.decodeMessage(dataInflated);

  return {
    nodeChanges: message.nodeChanges ?? [],
    blobs: message.blobs ?? [],
    zipImages,
  };
}
