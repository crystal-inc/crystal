import type { ImportSource } from '@repo/api-contracts';
import type { SourceImportIR } from '@repo/engine/import';

/** A design another tool, or a code editor, put on the clipboard. */
export interface PastedDesign {
  readonly source: ImportSource;
  readonly name: string;
  /** About the size it will have, for the frame that holds its place. */
  readonly size: { readonly width: number; readonly height: number };
  /** Throws the importer's own error for a design it cannot read. */
  convert(signal: AbortSignal): Promise<SourceImportIR>;
}
