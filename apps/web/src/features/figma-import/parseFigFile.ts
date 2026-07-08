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

export interface FigmaTextData {
  characters?: string;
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

export interface FigmaNodeChange {
  guid?: FigmaGUID;
  componentID?: FigmaGUID;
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
  vectorData?: FigmaVectorData;
  // Instance → main-component link. Figma stores it on `symbolData.symbolID`
  // (Sketch-era "symbol" naming), NOT a top-level `componentID`.
  symbolData?: {
    symbolID?: FigmaGUID;
    // Per-descendant overrides applied on this instance. `guidPath.guids` is the
    // path of source guids to the overridden node; we match the deepest.
    symbolOverrides?: Array<{ guidPath?: { guids?: FigmaGUID[] }; fillPaints?: FigmaPaint[] }>;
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
