/**
 * CI policy on top of `diffResults` — decides what counts as "moved" for a
 * pull-request comment. `diffResults` does the matching/unavailable-handling;
 * this module only adds the unchanged count.
 *
 * No threshold band: these counters are deterministic (no timing noise — see
 * the package README's "Why counters, not timings"), so there is no noise
 * for a threshold to absorb. Any increase, of any size, is a real regression
 * — `after > before`, callers ask that directly off `before`/`after` rather
 * than reading a precomputed judgement off `Delta`.
 */
import { diffResults, type ComparisonRow } from '../cli/diffResults';
import type { PerfResult } from '../metrics/result';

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
  /** `after / before`. `null` when either side is `null`, or `before` is `0`
   *  — a counter that grew from exactly zero has no percentage, but
   *  `after > before` still holds, so callers must not read a `null` ratio
   *  as "no change". */
  ratio: number | null;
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
  };
}

/**
 * Policy over `diffResults(base, head)`. Unavailable on both sides carries no
 * information (`notMeasured`, never listed); an exact match is `unchanged`;
 * anything else is a `Delta` — including a counter that merely moved, up or
 * down, by one.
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
