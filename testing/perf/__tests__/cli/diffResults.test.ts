import { describe, expect, it } from 'vitest';
import { diffResults, rowKey } from '../../src/cli/diffResults';
import { METRIC_LABELS } from '../../src/metrics/labels';
import type {
  MeasuredPerfResult,
  UnavailablePerfResult,
} from '../../src/metrics/result';

function measured(
  overrides: Partial<MeasuredPerfResult> = {},
): MeasuredPerfResult {
  return {
    target: 'node-headless',
    scene: 'mixed-1506',
    script: 'hover',
    phase: 'hover',
    metric: 'resolveSceneTarget',
    label: METRIC_LABELS.resolveSceneTarget,
    unit: 'count',
    lowerIsBetter: true,
    value: 10,
    unavailable: false,
    ...overrides,
  };
}

function unavailable(
  overrides: Partial<UnavailablePerfResult> = {},
): UnavailablePerfResult {
  return {
    target: 'node-headless',
    scene: 'mixed-1506',
    script: 'hover',
    phase: 'hover',
    metric: 'dirtyNodes',
    label: 'elements considered changed',
    unit: 'count',
    lowerIsBetter: true,
    value: null,
    unavailable: true,
    reason: 'not readable from outside the engine',
    ...overrides,
  };
}

describe('diffResults', () => {
  it('reports a zero delta and zero percent for an unchanged measured metric', () => {
    const rows = diffResults([measured()], [measured()]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      presence: 'both',
      before: 10,
      after: 10,
      delta: 0,
      percent: 0,
    });
  });

  it('computes delta and percent for a metric that moved', () => {
    const rows = diffResults(
      [measured({ value: 10 })],
      [measured({ value: 15 })],
    );
    expect(rows[0]!.delta).toBe(5);
    expect(rows[0]!.percent).toBeCloseTo(50, 5);
  });

  it('marks both sides null when a metric is unavailable on both', () => {
    const rows = diffResults([unavailable()], [unavailable()]);
    expect(rows[0]).toMatchObject({
      before: null,
      after: null,
      beforeUnavailable: true,
      afterUnavailable: true,
      delta: null,
      percent: null,
    });
  });

  it('never renders a null as a zero delta when only ONE side is unavailable', () => {
    // `before` measured a real value; `after` could not measure it at all
    // (e.g. the metric became structurally unavailable in a later commit).
    // `null` must win over "0" for both `after` and `delta` — a naive
    // `after ?? 0` would silently report a false "-7" improvement here.
    const rows = diffResults(
      [measured({ metric: 'dirtyNodes', value: 7 })],
      [unavailable({ metric: 'dirtyNodes', reason: 'went dark this commit' })],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      presence: 'both',
      before: 7,
      after: null,
      beforeUnavailable: false,
      afterUnavailable: true,
      delta: null,
      percent: null,
    });
  });

  it('never renders a null as a zero delta when only the OTHER side is unavailable', () => {
    const rows = diffResults(
      [unavailable({ metric: 'dirtyNodes' })],
      [measured({ metric: 'dirtyNodes', value: 3 })],
    );
    expect(rows[0]).toMatchObject({
      before: null,
      after: 3,
      beforeUnavailable: true,
      afterUnavailable: false,
      delta: null,
      percent: null,
    });
  });

  it('does not divide by zero when before is exactly 0', () => {
    const rows = diffResults(
      [measured({ value: 0 })],
      [measured({ value: 5 })],
    );
    expect(rows[0]!.delta).toBe(5);
    expect(rows[0]!.percent).toBeNull();
  });

  it('reports a key present only in after as after-only, before null', () => {
    const rows = diffResults([], [measured({ phase: 'new-phase' })]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      presence: 'after-only',
      before: null,
      after: 10,
      delta: null,
      percent: null,
    });
  });

  it('reports a key present only in before as before-only, after null', () => {
    const rows = diffResults([measured({ phase: 'removed-phase' })], []);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      presence: 'before-only',
      before: 10,
      after: null,
      delta: null,
      percent: null,
    });
  });

  // A real cross-target case needs a second `PerfResult.target` value, which
  // doesn't exist yet, so this pins the key mechanism instead.
  it('includes target as the leading key segment', () => {
    expect(rowKey(measured())).toBe(
      'node-headless|hover|mixed-1506|hover|resolveSceneTarget',
    );
  });

  it('matches rows by the full (script, scene, phase, metric) key, not metric alone', () => {
    const rows = diffResults(
      [
        measured({ scene: 'mixed-1506', value: 10 }),
        measured({ scene: 'mixed-4506', value: 20 }),
      ],
      [
        measured({ scene: 'mixed-1506', value: 11 }),
        measured({ scene: 'mixed-4506', value: 22 }),
      ],
    );
    expect(rows).toHaveLength(2);
    const byScene = new Map(rows.map((r) => [r.scene, r]));
    expect(byScene.get('mixed-1506')!.delta).toBe(1);
    expect(byScene.get('mixed-4506')!.delta).toBe(2);
  });
});
