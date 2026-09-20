import { describe, expect, it } from 'vitest';

import { compare, deltaKey } from '../../src/ci/compare';
import type { ComparisonRow } from '../../src/cli/diffResults';
import type { MeasuredPerfResult, UnavailablePerfResult } from '../../src/metrics/result';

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

const unavailableRec = (over: Partial<UnavailablePerfResult> = {}): UnavailablePerfResult => ({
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
  it('flags growth beyond the threshold', () => {
    const out = compare([rec()], [rec({ value: 110 })]);
    expect(out.deltas[0]!.flagged).toBe(true);
    expect(out.deltas[0]!.ratio).toBeCloseTo(1.1, 5);
  });

  it('does not flag movement within the threshold', () => {
    const out = compare([rec()], [rec({ value: 101 })]);
    expect(out.deltas[0]!.flagged).toBe(false);
  });

  it('counts unchanged rows instead of listing them', () => {
    const out = compare([rec()], [rec()]);
    expect(out.deltas).toHaveLength(0);
    expect(out.unchanged).toBe(1);
  });

  // A real cross-target case needs a second `PerfResult.target` value, which
  // doesn't exist yet — this pins the key mechanism instead (see R-B).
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
    expect(deltaKey(row)).toBe('node-headless · mixed-1506 · marquee · cold · deltaBytes');
  });

  it('reports a new metric rather than dropping it', () => {
    const out = compare([], [rec({ metric: 'chromeBytes' })]);
    expect(out.deltas[0]!.before).toBeNull();
    expect(out.deltas[0]!.after).toBe(100);
  });

  // R-E: a percentage of zero is undefined, but 0 -> positive is exactly the
  // shape of an accidental O(n) this harness exists to catch — must flag.
  it('flags a counter that grew from exactly zero', () => {
    const out = compare([rec({ value: 0 })], [rec({ value: 500 })]);
    const delta = out.deltas[0]!;
    expect(delta.ratio).toBeNull();
    expect(delta.flagged).toBe(true);
  });

  it('does not flag or count unchanged a counter that stays at zero', () => {
    const out = compare([rec({ value: 0 })], [rec({ value: 0 })]);
    expect(out.deltas).toHaveLength(0);
    expect(out.unchanged).toBe(1);
  });

  it('reports a metric unavailable on both sides without flagging or counting it unchanged', () => {
    const out = compare([unavailableRec()], [unavailableRec()]);
    expect(out.deltas).toHaveLength(1);
    expect(out.deltas[0]).toMatchObject({ before: null, after: null, ratio: null, flagged: false });
    expect(out.unchanged).toBe(0);
  });

  it('reports a metric that went unavailable this run without flagging or counting it unchanged', () => {
    const out = compare(
      [rec({ metric: 'dirtyNodes', value: 7 })],
      [unavailableRec({ metric: 'dirtyNodes' })],
    );
    expect(out.deltas).toHaveLength(1);
    expect(out.deltas[0]).toMatchObject({ before: 7, after: null, ratio: null, flagged: false });
    expect(out.unchanged).toBe(0);
  });
});
