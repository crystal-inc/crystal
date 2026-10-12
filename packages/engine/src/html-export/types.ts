import type { ComponentIndexReader } from '../scene/ComponentIndexReader';
import type { ExportError } from '../export';

export interface HtmlFontTuple {
  readonly family: string;
  readonly weight: number;
  readonly italic: boolean;
}

export interface HtmlFontSource {
  readonly dataUrl: string;
  readonly unicodeRange?: string;
}

/** Resolvers read local bytes only. Non-data URLs are rejected by the emitter. */
export interface HtmlExportResources {
  image?(source: string): string | null;
  font?(tuple: HtmlFontTuple): readonly HtmlFontSource[];
}

export interface HtmlExportWarning {
  readonly nodeId: string;
  readonly code: string;
  readonly detail: string;
}

export interface SerializeHtmlOptions {
  /** Snapshot preserves captured geometry; responsive reflows with the native layout solver. */
  readonly layout?: 'snapshot' | 'responsive';
  readonly title?: string;
  readonly resources?: HtmlExportResources;
  readonly scene?: {
    readonly pageId: string;
    readonly components: ComponentIndexReader;
  };
  /** Encoded HTML ceiling, including embedded assets. Default 32 MiB. */
  readonly maxBytes?: number;
  /** Visible physical/virtual nodes. Default 100,000. */
  readonly maxNodes?: number;
}

export type HtmlSerializationResult =
  | {
      readonly ok: true;
      readonly html: string;
      readonly warnings: readonly HtmlExportWarning[];
    }
  | {
      readonly ok: false;
      readonly html: '';
      readonly error: ExportError;
      readonly warnings: readonly HtmlExportWarning[];
    };
