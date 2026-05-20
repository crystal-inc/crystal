import type { BaseNode } from '../nodes/types';

export type SkipKind =
  | 'mask'
  | 'pattern'
  | 'marker'
  | 'filter-primitive'
  | 'text-without-font'
  | 'css-complex-selector' // reserved for future use: complex <style> selectors
  | 'animate'
  | 'use-broken-ref'
  | 'unknown-element'; // reserved for future use: unrecognised SVG elements

export interface SkippedEntry {
  kind: SkipKind;
  count: number;
  details?: string[];
}

export interface SkipReport {
  skipped: SkippedEntry[];
}

export interface ParseSvgOptions {
  /**
   * Optional font resolver for `<text>` outlining. Receives the SVG's
   * `font-family` value, returns an ArrayBuffer of the font's binary (TTF/WOFF/...).
   *
   * If absent or returns `null`, the corresponding `<text>` element emits an
   * empty placeholder `frame` node into the tree (and a `'text-without-font'`
   * entry into the skip report). Callers that don't pass a resolver and don't
   * want empty placeholder frames must filter them out before persisting.
   */
  fontResolver?: (family: string) => Promise<ArrayBuffer | null>;
}

export interface ParseSvgResult {
  /**
   * The root frame node for the imported SVG. May carry a transient
   * `_children: BaseNode[]` field (not part of `BaseNode`) carrying the
   * full subtree. Callers must walk and attach via `attachTransientChildren`
   * before persisting — the field is intentionally invisible to the type.
   */
  tree: BaseNode;
  skipReport: SkipReport;
}
