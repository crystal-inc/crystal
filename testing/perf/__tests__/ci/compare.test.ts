import { describe, expect, it } from 'vitest';

import { compare, deltaKey } from '../../src/ci/compare';
import type { ComparisonRow } from '../../src/cli/diffResults';
import type {
  MeasuredPerfResult,
  UnavailablePerfResult,
} from '../../src/metrics/result';

const rec = (over: Partial<MeasuredPerfResult> = {}): MeasuredPerfResult => ({
  target: 'node-headless',
  scene: 'mixed-1506',
  script: 'marquee',
  phase: 'cold',
  metric: 'deltaBytes',
  label: 'data sent to the renderer',
  value: 100,
  unit: 'bytes',
  lowerIsBetter: true,
  unavailable: false,
  ...over,
});

const unavailableRec = (
  over: Partial<UnavailablePerfResult> = {},
): UnavailablePerfResult => ({
  target: 'node-headless',
  scene: 'mixed-1506',
  script: 'marquee',
  phase: 'cold',
  metric: 'dirtyNodes',
  label: 'elements considered changed',
  unit: 'count',
  lowerIsBetter: true,
  value: null,
  unavailable: true,
  reason: 'not readable from outside the engine',
  ...over,
});

describe('compare', () => {
  it('computes the ratio for a counter that grew', () => {
    const out = compare([rec()], [rec({ value: 110 })]);
    expect(out.deltas[0]!.ratio).toBeCloseTo(1.1, 5);
  });

  // No threshold band: these counters are deterministic, so any increase —
  // even one count — is a real regression, with nothing left to absorb it.
  it('lists a one-count increase as a delta rather than folding it into unchanged', () => {
    const out = compare([rec()], [rec({ value: 101 })]);
    expect(out.deltas).toHaveLength(1);
    expect(out.deltas[0]!.after).toBeGreaterThan(out.deltas[0]!.before!);
  });

  it('counts unchanged rows instead of listing them', () => {
    const out = compare([rec()], [rec()]);
    expect(out.deltas).toHaveLength(0);
    expect(out.unchanged).toBe(1);
  });

  // A real cross-target case needs a second `PerfResult.target` value, which
  // doesn't exist yet, so this pins the key mechanism instead.
  it('composes the row key with target leading', () => {
    const row: ComparisonRow = {
      target: 'node-headless',
      scene: 'mixed-1506',
      script: 'marquee',
      phase: 'cold',
      metric: 'deltaBytes',
      label: 'data sent to the renderer',
      unit: 'bytes',
      presence: 'both',
      before: 100,
      after: 110,
      beforeUnavailable: false,
      afterUnavailable: false,
      delta: 10,
      percent: 10,
    };
    expect(deltaKey(row)).toBe(
      'node-headless · mixed-1506 · marquee · cold · deltaBytes',
    );
  });

  it('reports a new metric rather than dropping it', () => {
    const out = compare([], [rec({ metric: 'chromeBytes' })]);
    expect(out.deltas[0]!.before).toBeNull();
    expect(out.deltas[0]!.after).toBe(100);
  });

  // R-E: a percentage of zero is undefined, but 0 -> positive is exactly the
  // shape of an accidental O(n) this harness exists to catch — the loudest
  // signal this harness can produce (a real one was 15006 -> 0, the other
  // direction). Its `null` ratio must not let it fall through a null check
  // and vanish: it is a `Delta`, not `unchanged`, and `after > before` holds.
  it('reports a counter that grew from exactly zero as a delta with a null ratio', () => {
    const out = compare([rec({ value: 0 })], [rec({ value: 500 })]);
    const delta = out.deltas[0]!;
    expect(delta.before).toBe(0);
    expect(delta.after).toBe(500);
    expect(delta.ratio).toBeNull();
    expect(out.unchanged).toBe(0);
  });

  it('does not flag or count unchanged a counter that stays at zero', () => {
    const out = compare([rec({ value: 0 })], [rec({ value: 0 })]);
    expect(out.deltas).toHaveLength(0);
    expect(out.unchanged).toBe(1);
  });

  // Both sides unavailable = nothing to compare — left as a delta, this was
  // 140 "unavailable" rows per real PR comment (4 metrics x 35 phases).
  it('does not list or count a metric unavailable on both sides — nothing to compare', () => {
    const out = compare([unavailableRec()], [unavailableRec()]);
    expect(out.deltas).toHaveLength(0);
    expect(out.unchanged).toBe(0);
    expect(out.notMeasured).toBe(1);
  });

  it('still lists a metric unavailable on exactly one side — that is real information', () => {
    const out = compare(
      [unavailableRec()],
      [rec({ metric: 'dirtyNodes', value: 12 })],
    );
    expect(out.deltas).toHaveLength(1);
    expect(out.deltas[0]).toMatchObject({ before: null, after: 12 });
    expect(out.notMeasured).toBe(0);
  });

  it('keeps unchanged and notMeasured as distinct counts — neither absorbs the other', () => {
    const out = compare(
      [rec({ value: 5 }), unavailableRec()],
      [rec({ value: 5 }), unavailableRec()],
    );
    expect(out.deltas).toHaveLength(0);
    expect(out.unchanged).toBe(1);
    expect(out.notMeasured).toBe(1);
  });

  it('reports a metric that went unavailable this run as a delta, not unchanged', () => {
    const out = compare(
      [rec({ metric: 'dirtyNodes', value: 7 })],
      [unavailableRec({ metric: 'dirtyNodes' })],
    );
    expect(out.deltas).toHaveLength(1);
    expect(out.deltas[0]).toMatchObject({
      before: 7,
      after: null,
      ratio: null,
    });
    expect(out.unchanged).toBe(0);
  });
});
