import type { PerfResult, PerfUnit } from '../metrics/result';

/**
 * One (script, scene, phase, metric) row of a `--compare` before/after diff.
 * `before`/`after` are `null` when that side's record is `unavailable` (the
 * closed set's four structurally-unmeasurable metrics — see `collect.ts`'s
 * `UNAVAILABLE_METRICS`) OR when that side has no record at all for this key
 * (see `presence`). `delta`/`percent` are `null` whenever either side is —
 * there is no such thing as "half a diff".
 */
export interface ComparisonRow {
  /** The `PerfResult.target` this row was measured under — part of the
   *  match key so two targets are never cross-matched. */
  target: string;
  script: string;
  scene: string;
  phase: string;
  metric: string;
  label: string;
  unit: PerfUnit;
  /** Whether this (script, scene, phase, metric) key was reported by both
   *  runs, or only one — a script/scene pair or phase that exists on only
   *  one side of the comparison (a different `--script`/`--scene` selection,
   *  or a phase a code change added/removed) rather than a metric that
   *  moved. */
  presence: 'both' | 'before-only' | 'after-only';
  before: number | null;
  after: number | null;
  beforeUnavailable: boolean;
  afterUnavailable: boolean;
  delta: number | null;
  /** `(delta / before) * 100`. `null` when `delta` is `null`, or when
   *  `before` is exactly `0` (a percentage of zero is not a number a reader
   *  should trust — `delta` alone already says "0 -> N" in that case). */
  percent: number | null;
}

// A plain "|" delimiter — deliberately not a raw control character. None of
// script/scene/phase/metric ever contains "|" (they are committed ids and
// PERF_METRICS identifiers), so this stays an exact, collision-free key.
const KEY_DELIMITER = '|';

/** Exported for `diffResults.test.ts`: pins `target` into the key without
 *  needing a second `PerfResult.target` value to exist. */
export function rowKey(r: PerfResult): string {
  return [r.target, r.script, r.scene, r.phase, r.metric].join(KEY_DELIMITER);
}

/**
 * Pure diff between two `runScenario`/`runAll` result sets, matched by
 * (script, scene, phase, metric). No I/O, no git, no process — the impure
 * half (getting a `before` set from a real other commit) is `compare.ts`'s
 * `compareAgainstRef`.
 *
 * Row order follows first appearance in `before` then any keys unique to
 * `after` — both `Map` and `Set` preserve insertion order in JS, and
 * `before`/`after` are themselves ordered by `runScenario`'s phase-of-
 * occurrence × `PERF_METRICS`'s declared order, so a paired comparison (the
 * common case — same scripts, same scenes on both sides) reads in that same
 * familiar order with no extra sort needed.
 */
export function diffResults(before: PerfResult[], after: PerfResult[]): ComparisonRow[] {
  const beforeByKey = new Map(before.map((r) => [rowKey(r), r]));
  const afterByKey = new Map(after.map((r) => [rowKey(r), r]));

  const rows: ComparisonRow[] = [];
  const seen = new Set<string>();
  for (const r of [...before, ...after]) {
    const key = rowKey(r);
    if (seen.has(key)) continue;
    seen.add(key);

    const b = beforeByKey.get(key);
    const a = afterByKey.get(key);
    const sample = a ?? b!;
    const presence: ComparisonRow['presence'] = b && a ? 'both' : b ? 'before-only' : 'after-only';

    const beforeValue = b && !b.unavailable ? b.value : null;
    const afterValue = a && !a.unavailable ? a.value : null;
    const delta = beforeValue !== null && afterValue !== null ? afterValue - beforeValue : null;
    const percent = delta !== null && beforeValue !== null && beforeValue !== 0 ? (delta / beforeValue) * 100 : null;

    rows.push({
      target: sample.target,
      script: sample.script,
      scene: sample.scene,
      phase: sample.phase,
      metric: sample.metric,
      label: sample.label,
      unit: sample.unit,
      presence,
      before: beforeValue,
      after: afterValue,
      beforeUnavailable: b ? b.unavailable : true,
      afterUnavailable: a ? a.unavailable : true,
      delta,
      percent,
    });
  }

  return rows;
}
