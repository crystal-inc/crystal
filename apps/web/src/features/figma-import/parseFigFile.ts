import { decodeBinarySchema, compileSchema } from 'kiwi-schema';
import { inflateRaw } from 'pako';
import JSZip from 'jszip';

export interface ParsedFigFile {
  nodeChanges: FigmaNodeChange[];
  blobs: FigmaBlob[];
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

export interface FigmaNumberValue {
  value: number;
  units: string;
}

export interface FigmaBlob {
  bytes?: Uint8Array;
}

export interface FigmaNodeChange {
  guid?: FigmaGUID;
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
  frameMaskDisabled?: boolean;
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

async function extractArchiveBytes(buffer: ArrayBuffer): Promise<Uint8Array> {
  const bytes = new Uint8Array(buffer);

  // Check if ZIP (modern .fig format)
  if (bytes.length >= 2 && (bytes[0] << 8 | bytes[1]) === ZIP_SIGNATURE) {
    const zip = await JSZip.loadAsync(buffer);

    // Try canvas.fig first
    const figEntry = zip.file('canvas.fig');
    if (figEntry) {
      return figEntry.async('uint8array');
    }

    // Try any file with fig-kiwi prelude
    for (const name of Object.keys(zip.files)) {
      if (zip.files[name].dir) continue;
      const data = await zip.files[name].async('uint8array');
      const pre = String.fromCharCode(...data.slice(0, FIG_KIWI_PRELUDE.length));
      if (pre === FIG_KIWI_PRELUDE) {
        return data;
      }
    }

    throw new Error('Invalid .fig file: no canvas data found in ZIP');
  }

  // Check if direct fig-kiwi format
  const prelude = String.fromCharCode(...bytes.slice(0, FIG_KIWI_PRELUDE.length));
  if (prelude === FIG_KIWI_PRELUDE) {
    return bytes;
  }

  throw new Error('Invalid .fig file: unrecognized format');
}

export async function parseFigFile(file: File): Promise<ParsedFigFile> {
  const buffer = await file.arrayBuffer();
  const archiveBytes = await extractArchiveBytes(buffer);
  const files = parseFigKiwiArchive(archiveBytes);

  if (files.length < 2) {
    throw new Error('Invalid .fig file: expected schema and data chunks');
  }

  const [schemaCompressed, dataCompressed] = files;

  // Decompress: try inflateRaw first, then inflate
  let schemaInflated: Uint8Array;
  let dataInflated: Uint8Array;

  try {
    schemaInflated = inflateRaw(schemaCompressed);
  } catch {
    const pako = await import('pako');
    schemaInflated = pako.inflate(schemaCompressed);
  }

  try {
    dataInflated = inflateRaw(dataCompressed);
  } catch {
    const pako = await import('pako');
    dataInflated = pako.inflate(dataCompressed);
  }

  const schema = decodeBinarySchema(schemaInflated);
  const compiledSchema = compileSchema(schema);
  const message = compiledSchema.decodeMessage(dataInflated);

  return {
    nodeChanges: message.nodeChanges ?? [],
    blobs: message.blobs ?? [],
  };
}
