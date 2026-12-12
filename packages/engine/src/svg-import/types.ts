import type { BaseNode } from '../nodes/types';

export type SkipKind =
  | 'mask'
  | 'pattern'
  | 'marker'
  | 'filter-primitive'
  // An SVG `<text>` sub-feature the engine text model can't represent
  // (e.g. `textLength`, per-glyph `rotate`, `<textPath>`). The text itself
  // still imports; the `details` name the dropped feature. `<textPath>` is
  // deferred program-wide, so it is reported here rather than implemented.
  | 'text-feature'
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

export interface ParseSvgOptions {
  /**
   * Override the root frame's outer size. When set (and positive on both axes),
   * the SVG's declared `width`/`height` are ignored and viewBox geometry is
   * scaled to THIS size instead: used by importers that place an SVG at a
   * captured on-page rect rather than its intrinsic size. An SVG with no viewBox
   * gets its intrinsic size treated AS the viewBox, so content still scales to
   * the override instead of rendering at raw coords in a resized frame.
   */
  size?: { width: number; height: number };
}

export interface ParseSvgResult {
  /**
   * The root frame node for the imported SVG. May carry a transient
   * `_children: BaseNode[]` field (not part of `BaseNode`) carrying the
   * full subtree. Callers must walk and attach via `attachTransientChildren`
   * before persisting: the field is intentionally invisible to the type.
   */
  tree: BaseNode;
  skipReport: SkipReport;
  /** The size the SVG declares for itself (`width`/`height`, else its viewBox's size, else a 100×100 default). */
  intrinsicSize: { width: number; height: number };
  /** The root's parsed `viewBox`, or `null` when it states none (or an unusable one). */
  viewBox: { x: number; y: number; width: number; height: number } | null;
}
