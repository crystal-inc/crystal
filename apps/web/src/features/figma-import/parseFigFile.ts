import JSZip from 'jszip';
import type { NodeChange, Blob as FigmaBlob } from 'fig-kiwi/schema-defs';

export type { NodeChange, FigmaBlob };

export interface ParsedFigFile {
  nodeChanges: NodeChange[];
  blobs: FigmaBlob[];
}

const FIG_KIWI_PRELUDE = 'fig-kiwi';
const ZIP_SIGNATURE = 0x504b; // "PK"

async function extractArchiveBytes(buffer: ArrayBuffer): Promise<Uint8Array> {
  const bytes = new Uint8Array(buffer);

  if (bytes.length >= 2 && (bytes[0] << 8 | bytes[1]) === ZIP_SIGNATURE) {
    const zip = await JSZip.loadAsync(buffer);
    const figEntry = zip.file('canvas.fig') ?? zip.file(/\.fig$/i)[0];
    if (!figEntry) {
      throw new Error('Invalid .fig file: no canvas data found in ZIP archive');
    }
    return figEntry.async('uint8array');
  }

  const prelude = String.fromCharCode(...bytes.slice(0, FIG_KIWI_PRELUDE.length));
  if (prelude === FIG_KIWI_PRELUDE) {
    return bytes;
  }

  throw new Error('Invalid .fig file: unrecognized format');
}

// Helper to unwrap CJS default exports from dynamic imports
function unwrapDefault<T>(mod: T & { default?: T }): T {
  return (mod.default ?? mod) as T;
}

export async function parseFigFile(file: File): Promise<ParsedFigFile> {
  const buffer = await file.arrayBuffer();
  const archiveBytes = await extractArchiveBytes(buffer);

  // Dynamic imports — CJS modules may wrap exports in .default
  const [figKiwiRaw, pakoRaw, kiwiRaw] = await Promise.all([
    import('fig-kiwi'),
    import('pako'),
    import('kiwi-schema'),
  ]);

  const figKiwi = unwrapDefault(figKiwiRaw);
  const pako = unwrapDefault(pakoRaw);
  const kiwiSchema = unwrapDefault(kiwiRaw);

  const { files } = figKiwi.FigmaArchiveParser.parseArchive(archiveBytes);

  if (files.length < 2) {
    throw new Error('Invalid .fig file: expected schema and data chunks');
  }

  const [schemaCompressed, dataCompressed] = files;
  const schema = kiwiSchema.decodeBinarySchema(pako.inflateRaw(schemaCompressed));
  const compiledSchema = kiwiSchema.compileSchema(schema);
  const message = compiledSchema.decodeMessage(pako.inflateRaw(dataCompressed));

  return {
    nodeChanges: message.nodeChanges ?? [],
    blobs: message.blobs ?? [],
  };
}
