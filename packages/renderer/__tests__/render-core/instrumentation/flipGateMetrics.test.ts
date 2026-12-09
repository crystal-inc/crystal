import { describe, expect, it } from 'vitest';
import {
  percentile,
  latencyStats,
  pacingStats,
  loafStats,
  imeAxis,
  assembleScorecard,
  type FrameSample,
  type ImePathResult,
  type ScorecardInput,
} from '@repo/renderer/render-core/instrumentation/flipGateMetrics';

const emptyLatency = {
  count: 0,
  p50: 0,
  p95: 0,
  p99: 0,
  min: 0,
  max: 0,
  mean: 0,
};

describe('latency report', () => {
  it('handles empty and singleton samples across the reported percentiles', () => {
    expect(percentile([], 0.5)).toBe(0);
    expect(latencyStats([])).toEqual(emptyLatency);
    expect(latencyStats([42])).toEqual({
      count: 1,
      p50: 42,
      p95: 42,
      p99: 42,
      min: 42,
      max: 42,
      mean: 42,
    });
  });

  it('interpolates unsorted samples and clamps the range', () => {
    expect(percentile([4, 1, 3, 2], 0.5)).toBe(2.5);
    const samples = [5, 1, 9, 3];
    for (const [percent, value] of [
      [-1, 1],
      [0, 1],
      [1, 9],
      [2, 9],
    ] as const) {
      expect(percentile(samples, percent), `percentile ${percent}`).toBe(value);
    }
    const ramp = Array.from({ length: 100 }, (_, i) => i + 1);
    expect(percentile(ramp, 0.95)).toBeCloseTo(95.05, 5);
  });

  it('reports exact count, range, mean and percentiles', () => {
    const stats = latencyStats([40, 10, 30, 20]);
    expect(stats).toMatchObject({
      count: 4,
      min: 10,
      max: 40,
      mean: 25,
      p50: 25,
    });
    expect(stats.p95).toBeCloseTo(38.5, 8);
    expect(stats.p99).toBeCloseTo(39.7, 8);
  });
});

const frame = (
  deltaMs: number,
  frameType: number | null,
  instanceRebakes = 0,
): FrameSample => ({ deltaMs, frameType, instanceRebakes });

describe('pacing and blocking report', () => {
  it('separates Full and null frames from Partial frames while retaining cache and worst-frame counters', () => {
    const stats = pacingStats([
      frame(10, 0, 3),
      frame(16.7, 0, 7),
      frame(30, 0),
      frame(8, null),
      frame(40, 1, 2),
      frame(18, 1),
      frame(120, 1),
    ]);
    expect(stats).toMatchObject({
      totalFrames: 7,
      partialFrames: 3,
      partialRatio: 3 / 7,
      pacedFrames: 4,
      onTimeFrames: 3,
      onTimeRatio: 3 / 4,
      maxInstanceRebakes: 7,
      totalInstanceRebakes: 12,
      maxPartialDeltaMs: 120,
    });
  });

  it('keeps empty, all-Partial and no-Partial reports distinct', () => {
    expect(pacingStats([])).toMatchObject({
      totalFrames: 0,
      partialRatio: 0,
      onTimeRatio: 1,
      maxPartialDeltaMs: 0,
    });
    expect(pacingStats([frame(100, 1), frame(100, 1)])).toMatchObject({
      pacedFrames: 0,
      partialRatio: 1,
      onTimeRatio: 1,
      maxPartialDeltaMs: 100,
    });
    expect(pacingStats([frame(10, 0), frame(8, null)])).toMatchObject({
      partialRatio: 0,
      maxPartialDeltaMs: 0,
    });
  });

  it('uses the supplied frame budget', () => {
    const samples = [frame(27, 0), frame(30, 0)];
    expect(pacingStats(samples).onTimeRatio).toBe(0);
    expect(pacingStats(samples, 33.4).onTimeRatio).toBe(1);
  });

  it('reports the empty and populated long-animation-frame aggregates', () => {
    expect(loafStats([])).toEqual({
      count: 0,
      maxDurationMs: 0,
      totalBlockingMs: 0,
    });
    expect(
      loafStats([
        { durationMs: 80, blockingDurationMs: 30 },
        { durationMs: 120, blockingDurationMs: 70 },
      ]),
    ).toEqual({ count: 2, maxDurationMs: 120, totalBlockingMs: 100 });
  });
});

const path = (
  label: string,
  pass = true,
  glyphChecked = false,
): ImePathResult => ({
  path: label,
  pass,
  committed: pass ? 'x' : 'y',
  expected: 'x',
  simulated: true,
  glyphChecked,
});
const passingPaths = [path('cjk'), path('emoji'), path('dead-key')];

describe('IME report', () => {
  it('requires a nonempty all-passing pipeline and independently requires every glyph check', () => {
    expect(imeAxis([])).toMatchObject({
      pass: false,
      glyphCorrectnessAsserted: false,
    });
    expect(imeAxis([path('cjk'), path('emoji', false)]).pass).toBe(false);
    expect(imeAxis(passingPaths)).toMatchObject({
      pass: true,
      glyphCorrectnessAsserted: false,
    });
    expect(
      imeAxis([path('cjk', true, true), path('emoji', true, true)]),
    ).toMatchObject({
      pass: true,
      glyphCorrectnessAsserted: true,
    });
    expect(imeAxis([path('cjk', true, true), path('emoji')])).toMatchObject({
      pass: true,
      glyphCorrectnessAsserted: false,
    });
  });
});

describe('flip gate scorecard', () => {
  const clean: ScorecardInput = {
    caretLatencies: [5, 5, 5],
    caretFirstFrameCorrect: true,
    gestureLatencies: [5, 6, 7],
    frames: Array.from({ length: 100 }, () => frame(10, 0)),
    loaf: [],
    idleFrames: 0,
    imePaths: passingPaths,
  };

  it('passes a complete capture and exposes the declared report thresholds', () => {
    const card = assembleScorecard(clean);
    expect(card.pass).toBe(true);
    expect(card.caret).toMatchObject({ pass: true, gateMs: 20 });
    expect(card.pacing).toMatchObject({
      pass: true,
      passRatioGate: 0.95,
      partialRatioCeiling: 0.5,
      partialMaxDeltaGateMs: 40,
    });
    expect(card.ime.pass).toBe(true);
  });

  it('fails each independent caret condition while leaving pacing and IME passing', () => {
    const probes = [
      [
        'slow tail',
        {
          caretLatencies: Array.from({ length: 100 }, (_, i) =>
            i < 90 ? 5 : 25,
          ),
        },
      ],
      ['exact gate', { caretLatencies: [20] }],
      ['incorrect first frame', { caretFirstFrameCorrect: false }],
      ['no samples', { caretLatencies: [] }],
    ] as const;
    for (const [name, overrides] of probes) {
      const card = assembleScorecard({ ...clean, ...overrides });
      expect(card.caret.pass, name).toBe(false);
      expect(card.pacing.pass, name).toBe(true);
      expect(card.ime.pass, name).toBe(true);
      expect(card.pass, name).toBe(false);
    }
  });

  it('does not pass on idle output, dropped Full frames or a failed IME pipeline', () => {
    const idle = assembleScorecard({ ...clean, idleFrames: 3 });
    expect(idle.pacing.pass).toBe(false);
    expect(idle.pass).toBe(false);

    const overBudget = assembleScorecard({
      ...clean,
      frames: Array.from({ length: 100 }, (_, i) => frame(i < 90 ? 30 : 10, 0)),
    });
    expect(overBudget.pacing.pass).toBe(false);
    expect(overBudget.pass).toBe(false);

    const failedIme = assembleScorecard({
      ...clean,
      imePaths: [path('cjk', false)],
    });
    expect(failedIme.ime.pass).toBe(false);
    expect(failedIme.pass).toBe(false);
  });

  it('gates Partial-frame ratio and the worst Partial delta independently', () => {
    const ratio = (count: number) => [
      ...Array.from({ length: count }, () => frame(12, 1)),
      ...Array.from({ length: 100 - count }, () => frame(8, 0)),
    ];
    const moderate = assembleScorecard({ ...clean, frames: ratio(40) });
    expect(moderate.pacing.stats.partialRatio).toBeCloseTo(0.4, 5);
    expect(moderate.pacing.pass).toBe(true);

    const mostlyPartial = assembleScorecard({ ...clean, frames: ratio(95) });
    expect(mostlyPartial.pacing.stats.partialRatio).toBeCloseTo(0.95, 5);
    expect(mostlyPartial.pacing.pass).toBe(false);

    const longPartial = assembleScorecard({
      ...clean,
      frames: [
        ...Array.from({ length: 97 }, () => frame(8, 0)),
        frame(14, 1),
        frame(50, 1),
      ],
    });
    expect(longPartial.pacing.stats.partialRatio).toBeLessThan(0.05);
    expect(longPartial.pacing.stats.maxPartialDeltaMs).toBe(50);
    expect(longPartial.pacing.pass).toBe(false);
  });
});
