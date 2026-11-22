import type { BaseNode } from '../nodes/types';
import type { TextDocJson } from '../nodes/text/textDocFragment';
import type { ExportDegradationCode } from '../export';
import type { TextGeometryOccurrence, TextGeometryProvider } from './types';

/**
 * Which per-element outcome a recorded degradation drains to:
 *  - `omitted`      — the feature is DROPPED from the output (default).
 *  - `approximated` — the feature is still DRAWN, but as a lossy substitute (an
 *                     inside/outside stroke centered, a squircle as a plain rounded
 *                     corner). The geometry is present; the loss is reported.
 */
export type DegradationKind = 'omitted' | 'approximated';

/**
 * The per-pass state threaded through every emit module. Kept in its own file
 * so the emit modules depend on a leaf type (no runtime cycle with `serialize`).
 *
 *  - `defs`          — accumulated `<defs>` children (gradients / filters / clipPaths).
 *  - `precision`     — coordinate decimal places.
 *  - `provider`      — optional positioned-text source.
 *  - `textOccurrence`— effective virtual occurrence for positioned Slice text.
 *  - `nextId`        — monotonic id generator, prefixed per def kind.
 *  - `addDegradation`— record a fidelity loss for the node CURRENTLY being emitted.
 *                      The serializer drains these per node into the shared
 *                      {@link import('../export').ExportReport} — one outcome each,
 *                      of the recorded `kind` (`omitted` by default, or
 *                      `approximated` for a still-drawn lossy substitute). A node
 *                      that records none is a faithful `vector` outcome.
 */
export interface SerializeContext {
  defs: string[];
  precision: number;
  image?: (hash: string) => string | null;
  paintBounds?: { readonly width: number; readonly height: number };
  provider?: TextGeometryProvider;
  textOccurrence?: TextGeometryOccurrence;
  textDocuments?: ReadonlyMap<BaseNode, TextDocJson>;
  nextId(prefix: string): string;
  addDegradation(
    code: ExportDegradationCode,
    detail?: string,
    kind?: DegradationKind,
  ): void;
}

/** A `prefix` → `prefix0`, `prefix1`, … generator, monotonic across prefixes. */
export function createIdGen(idPrefix = ''): (prefix: string) => string {
  if (idPrefix && !/^[a-zA-Z][a-zA-Z0-9_-]*$/.test(idPrefix))
    throw new Error('Invalid SVG id prefix');
  let n = 0;
  return (prefix: string) => `${idPrefix}${prefix}${n++}`;
}
