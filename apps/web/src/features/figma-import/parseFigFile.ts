import { FigmaArchiveParser } from 'fig-kiwi';
import { decodeBinarySchema, compileSchema } from 'kiwi-schema';
import { inflateRaw } from 'pako';
import JSZip from 'jszip';
import type { NodeChange, Blob as FigmaBlob } from 'fig-kiwi/schema-defs';

export type { NodeChange, FigmaBlob };

export interface ParsedFigFile {
  nodeChanges: NodeChange[];
  blobs: FigmaBlob[];
}

const FIG_KIWI_PRELUDE = 'fig-kiwi';
const ZIP_SIGNATURE = 0x504b; // "PK"

/**
 * Extracts the raw figma archive bytes from a .fig file.
 * Modern .fig files are ZIP archives containing a `canvas.fig` entry.
 * Older .fig files use the fig-kiwi binary format directly.
 */
async function extractArchiveBytes(buffer: ArrayBuffer): Promise<Uint8Array> {
  const bytes = new Uint8Array(buffer);

  // Check if it's a ZIP file (starts with "PK")
  if (bytes.length >= 2 && (bytes[0] << 8 | bytes[1]) === ZIP_SIGNATURE) {
    const zip = await JSZip.loadAsync(buffer);

    // Look for the figma data file inside the ZIP
    const figEntry = zip.file('canvas.fig') ?? zip.file(/\.fig$/i)[0];
    if (!figEntry) {
      throw new Error('Invalid .fig file: no canvas data found in ZIP archive');
    }

    return figEntry.async('uint8array');
  }

  // Check if it's a direct fig-kiwi archive
  const prelude = String.fromCharCode(...bytes.slice(0, FIG_KIWI_PRELUDE.length));
  if (prelude === FIG_KIWI_PRELUDE) {
    return bytes;
  }

  throw new Error('Invalid .fig file: unrecognized format');
}

export async function parseFigFile(file: File): Promise<ParsedFigFile> {
  const buffer = await file.arrayBuffer();
  const archiveBytes = await extractArchiveBytes(buffer);

  const { files } = FigmaArchiveParser.parseArchive(archiveBytes);

  if (files.length < 2) {
    throw new Error('Invalid .fig file: expected schema and data chunks');
  }

  const [schemaCompressed, dataCompressed] = files;
  const schema = decodeBinarySchema(inflateRaw(schemaCompressed));
  const compiledSchema = compileSchema(schema);
  const message = compiledSchema.decodeMessage(inflateRaw(dataCompressed));

  return {
    nodeChanges: message.nodeChanges ?? [],
    blobs: message.blobs ?? [],
  };
}
