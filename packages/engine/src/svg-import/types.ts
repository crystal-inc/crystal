import type { BaseNode } from '../nodes/types';

export type SkipKind =
  | 'mask'
  | 'pattern'
  | 'marker'
  | 'filter-primitive'
  | 'text-without-font'
  | 'css-complex-selector'
  | 'animate'
  | 'use-broken-ref'
  | 'unknown-element';

export interface SkippedEntry {
  kind: SkipKind;
  count: number;
  details?: string[];
}

export interface SkipReport {
  skipped: SkippedEntry[];
}

export interface ParseSvgOptions {
  /** Optional font resolver for <text> outlining. If absent, <text> elements are skipped. */
  fontResolver?: (family: string) => Promise<ArrayBuffer | null>;
}

export interface ParseSvgResult {
  tree: BaseNode;
  skipReport: SkipReport;
}
