/**
 * CI policy on top of `diffResults` — decides what counts as "moved" for a
 * pull-request comment. `diffResults` does the matching/unavailable-handling;
 * this module only adds the threshold, `flagged`, and the unchanged count.
 */
import { diffResults, type ComparisonRow } from '../cli/diffResults';
import type { PerfResult } from '../metrics/result';

/** Counters are deterministic (no timing noise), so the band can be tight —
 *  contrast Figma's 20% margin on noisy GPU CI. */
export const COUNTER_THRESHOLD = 0.02;

export interface Delta {
  key: string;
  target: string;
  scene: string;
  script: string;
  phase: string;
  metric: string;
  label: string;
  /** `null` when unavailable on either side or absent from `base`. */
  before: number | null;
  /** `null` when unavailable on either side or absent from `head`. */
  after: number | null;
  /** `after / before`. `null` when either side is `null`, or `before` is `0`. */
  ratio: number | null;
  flagged: boolean;
}

export interface Comparison {
  deltas: Delta[];
  unchanged: number;
  /** Unavailable on BOTH sides — nothing was measured either time, so there
   *  is nothing to have changed. Neither a delta nor `unchanged`. */
  notMeasured: number;
}

/** Exported for `compare.test.ts`: asserts `target` is part of the key
 *  without needing a second `PerfResult.target` value to exist. */
export function deltaKey(row: ComparisonRow): string {
  return [row.target, row.scene, row.script, row.phase, row.metric].join(' · ');
}

function toDelta(row: ComparisonRow): Delta {
  const { before, after } = row;
  const ratio = before !== null && after !== null && before !== 0 ? after / before : null;
  // 0 -> positive is a real regression even though ratio/percent are undefined there.
  const grewFromZero = before === 0 && after !== null && after > 0;
  const flagged = grewFromZero || (ratio !== null && ratio > 1 + COUNTER_THRESHOLD);

  return {
    key: deltaKey(row),
    target: row.target,
    scene: row.scene,
    script: row.script,
    phase: row.phase,
    metric: row.metric,
    label: row.label,
    before,
    after,
    ratio,
    flagged,
  };
}

/**
 * Threshold/flag policy over `diffResults(base, head)`. Unavailable on both
 * sides carries no information (`notMeasured`, never listed); an exact match
 * is `unchanged`; anything else is a `Delta`, flagged past `COUNTER_THRESHOLD`.
 */
export function compare(base: PerfResult[], head: PerfResult[]): Comparison {
  const rows = diffResults(base, head);

  const deltas: Delta[] = [];
  let unchanged = 0;
  let notMeasured = 0;
  for (const row of rows) {
    if (row.beforeUnavailable && row.afterUnavailable) {
      notMeasured += 1;
      continue;
    }
    if (row.before !== null && row.after !== null && row.before === row.after) {
      unchanged += 1;
      continue;
    }
    deltas.push(toDelta(row));
  }

  return { deltas, unchanged, notMeasured };
}
