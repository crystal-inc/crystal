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
  /** Optional font resolver for <text> outlining. If absent, <text> elements are skipped. */
  fontResolver?: (family: string) => Promise<ArrayBuffer | null>;
}

export interface ParseSvgResult {
  tree: BaseNode;
  skipReport: SkipReport;
}
