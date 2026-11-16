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
  imageSize?(
    source: string,
  ): { readonly width: number; readonly height: number } | null;
  font?(tuple: HtmlFontTuple): readonly HtmlFontSource[];
  /**
   * A program fill as a still picture (a `data:` URL) of the node's box,
   * keyed by the node and the fill's position in its fills; `null` when the
   * host has none. A browser cannot run the program, so without it the fill
   * is omitted with a `program-unsupported` warning.
   */
  programFill?(nodeId: string, fillIndex: number): string | null;
}

export interface HtmlExportWarning {
  readonly nodeId: string;
  readonly code: string;
  readonly detail: string;
}

/** Interaction entries authored on nodes (`NodeComponents.behavior`). */
export interface HtmlBehaviorOptions {
  /** Default true; false emits nothing behavioral. */
  readonly enabled?: boolean;
  /** The live twin always carries a behavior style, manifest and runtime. */
  readonly host: 'twin' | 'standalone';
  readonly additionalRoots?: readonly string[];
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
  /** Absent behaves as `{ host: 'standalone' }`. */
  readonly behavior?: HtmlBehaviorOptions;
}

export type HtmlSerializationResult =
  | {
      readonly ok: true;
      readonly html: string;
      /** Initial page size after selection normalization, before responsive reflow. */
      readonly viewport: { readonly width: number; readonly height: number };
      readonly warnings: readonly HtmlExportWarning[];
    }
  | {
      readonly ok: false;
      readonly html: '';
      readonly error: ExportError;
      readonly warnings: readonly HtmlExportWarning[];
    };
