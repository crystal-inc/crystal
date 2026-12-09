import type { PerfResult, PerfUnit } from '../metrics/result';

/**
 * One (script, scene, phase, metric) row of a `--compare` before/after diff. `before`/`after`
 * are `null` when that side is `unavailable` OR has no record at all for this key (see
 * `presence`). `delta`/`percent` are `null` whenever either side is.
 */
export interface ComparisonRow {
  /** Part of the match key so two targets are never cross-matched. */
  target: string;
  script: string;
  scene: string;
  phase: string;
  metric: string;
  label: string;
  unit: PerfUnit;
  /** Whether this key was reported by both runs or only one — a different `--script`/`--scene`
   *  selection or an added/removed phase, rather than a metric that moved. */
  presence: 'both' | 'before-only' | 'after-only';
  before: number | null;
  after: number | null;
  beforeUnavailable: boolean;
  afterUnavailable: boolean;
  delta: number | null;
  /** `(delta / before) * 100`. `null` when `delta` is `null`, or `before` is exactly `0`
   *  (a percentage of zero isn't trustworthy — `delta` alone already says "0 -> N"). */
  percent: number | null;
}

// Deliberately not a raw control character: none of script/scene/phase/metric ever contains
// "|", so this stays an exact, collision-free key.
const KEY_DELIMITER = '|';

/** Exported for `diffResults.test.ts`: pins `target` into the key without
 *  needing a second `PerfResult.target` value to exist. */
export function rowKey(r: PerfResult): string {
  return [r.target, r.script, r.scene, r.phase, r.metric].join(KEY_DELIMITER);
}

/**
 * Pure diff between two result sets, matched by (script, scene, phase, metric). No I/O — the
 * impure half (getting `before` from a real other commit) is `compare.ts`'s
 * `compareAgainstRef`. Row order follows first appearance in `before` then `after`; since both
 * `Map`/`Set` preserve insertion order and the inputs are already ordered by phase × metric,
 * the common paired case needs no extra sort.
 */
export function diffResults(
  before: PerfResult[],
  after: PerfResult[],
): ComparisonRow[] {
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
    const presence: ComparisonRow['presence'] =
      b && a ? 'both' : b ? 'before-only' : 'after-only';

    const beforeValue = b && !b.unavailable ? b.value : null;
    const afterValue = a && !a.unavailable ? a.value : null;
    const delta =
      beforeValue !== null && afterValue !== null
        ? afterValue - beforeValue
        : null;
    const percent =
      delta !== null && beforeValue !== null && beforeValue !== 0
        ? (delta / beforeValue) * 100
        : null;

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
