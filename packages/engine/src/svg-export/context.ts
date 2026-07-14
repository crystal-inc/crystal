import type { SvgLossyReportBuilder } from './lossyReport';
import type { TextGeometryProvider } from './types';

/**
 * The per-pass state threaded through every emit module. Kept in its own file
 * so the emit modules depend on a leaf type (no runtime cycle with `serialize`).
 *
 *  - `defs`      — accumulated `<defs>` children (gradients / filters / clipPaths).
 *  - `report`    — the lossy-conversion accumulator.
 *  - `precision` — coordinate decimal places.
 *  - `provider`  — optional positioned-text source.
 *  - `nextId`    — monotonic id generator, prefixed per def kind.
 */
export interface SerializeContext {
  defs: string[];
  report: SvgLossyReportBuilder;
  precision: number;
  provider?: TextGeometryProvider;
  nextId(prefix: string): string;
}

/** A `prefix` → `prefix0`, `prefix1`, … generator, monotonic across prefixes. */
export function createIdGen(): (prefix: string) => string {
  let n = 0;
  return (prefix: string) => `${prefix}${n++}`;
}
