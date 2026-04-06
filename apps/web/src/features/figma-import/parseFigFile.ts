import { FigmaArchiveParser } from 'fig-kiwi';
import { decodeBinarySchema, compileSchema } from 'kiwi-schema';
import { inflateRaw } from 'pako';
import type { NodeChange, Blob as FigmaBlob } from 'fig-kiwi/schema-defs';

export type { NodeChange, FigmaBlob };

export interface ParsedFigFile {
  nodeChanges: NodeChange[];
  blobs: FigmaBlob[];
}

export async function parseFigFile(file: File): Promise<ParsedFigFile> {
  const buffer = await file.arrayBuffer();
  const { files } = FigmaArchiveParser.parseArchive(new Uint8Array(buffer));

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
