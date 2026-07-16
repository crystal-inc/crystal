import type { ExportDegradationCode } from '../export';
import type { TextGeometryProvider } from './types';

/**
 * The per-pass state threaded through every emit module. Kept in its own file
 * so the emit modules depend on a leaf type (no runtime cycle with `serialize`).
 *
 *  - `defs`          — accumulated `<defs>` children (gradients / filters / clipPaths).
 *  - `precision`     — coordinate decimal places.
 *  - `provider`      — optional positioned-text source.
 *  - `nextId`        — monotonic id generator, prefixed per def kind.
 *  - `addDegradation`— record a fidelity loss for the node CURRENTLY being emitted.
 *                      The serializer drains these per node into the shared
 *                      {@link import('../export').ExportReport} (one `omitted`
 *                      outcome each); a node that records none is a faithful
 *                      `vector` outcome.
 */
export interface SerializeContext {
  defs: string[];
  precision: number;
  provider?: TextGeometryProvider;
  nextId(prefix: string): string;
  addDegradation(code: ExportDegradationCode, detail?: string): void;
}

/** A `prefix` → `prefix0`, `prefix1`, … generator, monotonic across prefixes. */
export function createIdGen(): (prefix: string) => string {
  let n = 0;
  return (prefix: string) => `${prefix}${n++}`;
}
