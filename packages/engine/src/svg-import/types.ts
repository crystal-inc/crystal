import type { BaseNode } from '../nodes/types';

export type SkipKind =
  | 'mask'
  | 'pattern'
  | 'marker'
  | 'filter-primitive'
  | 'text'
  | 'css-complex-selector'
  | 'animate'
  | 'use-broken-ref';

export interface SkippedEntry {
  kind: SkipKind;
  count: number;
  details?: string[];
}

export interface SkipReport {
  skipped: SkippedEntry[];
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
