import type { ImportSource } from '@repo/api-contracts';
import type { SourceImportIR } from '@repo/engine/import';

/** What the frame that holds a design's place shows of it. */
export interface DesignLead {
  readonly name: string;
  /** About the size it will have. */
  readonly size: { readonly width: number; readonly height: number };
}

/** A design another tool, or a code editor, put on the clipboard. */
export interface PastedDesign extends DesignLead {
  readonly source: ImportSource;
  /**
   * For a design whose name and size above are made up, since reading them takes a while: the
   * ones it has, or null when only converting it tells. Never rejects.
   */
  readonly lead?: Promise<DesignLead | null>;
  /** Throws the importer's own error for a design it cannot read. */
  convert(signal: AbortSignal): Promise<SourceImportIR>;
}
