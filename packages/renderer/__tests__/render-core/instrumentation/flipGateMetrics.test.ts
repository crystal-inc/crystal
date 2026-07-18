import { describe, it, expect } from 'vitest';
import {
  percentile,
  latencyStats,
  pacingStats,
  loafStats,
  imeAxis,
  assembleScorecard,
  CARET_P95_GATE_MS,
  PACING_PASS_RATIO,
  FRAME_BUDGET_MS,
  type FrameSample,
  type ImePathResult,
} from '@repo/renderer/render-core/instrumentation/flipGateMetrics';

describe('percentile', () => {
  it('returns 0 for an empty sample', () => {
    expect(percentile([], 0.5)).toBe(0);
  });

  it('returns the single element for any percentile on a 1-element sample', () => {
    expect(percentile([42], 0.5)).toBe(42);
    expect(percentile([42], 0.95)).toBe(42);
    expect(percentile([42], 0.99)).toBe(42);
  });

  it('computes the median of a sorted even sample by interpolation', () => {
    // [1,2,3,4] → rank = 0.5 * 3 = 1.5 → between idx1(2) and idx2(3) → 2.5
    expect(percentile([1, 2, 3, 4], 0.5)).toBe(2.5);
  });

  it('is order-independent (sorts internally)', () => {
    expect(percentile([4, 1, 3, 2], 0.5)).toBe(2.5);
  });

  it('reports the max for p=1 and min for p=0', () => {
    expect(percentile([5, 1, 9, 3], 1)).toBe(9);
    expect(percentile([5, 1, 9, 3], 0)).toBe(1);
  });

  it('computes p95 on a known 100-element ramp', () => {
    // 1..100 → rank = 0.95 * 99 = 94.05 → idx94(value 95) + 0.05*(96-95) = 95.05
    const samples = Array.from({ length: 100 }, (_, i) => i + 1);
    expect(percentile(samples, 0.95)).toBeCloseTo(95.05, 5);
  });

  it('clamps p outside [0,1]', () => {
    expect(percentile([1, 2, 3], -1)).toBe(1);
    expect(percentile([1, 2, 3], 2)).toBe(3);
  });
});

describe('latencyStats', () => {
  it('returns zeros for an empty sample', () => {
    expect(latencyStats([])).toEqual({
      count: 0,
      p50: 0,
      p95: 0,
      p99: 0,
      min: 0,
      max: 0,
      mean: 0,
    });
  });

  it('computes count/min/max/mean and the percentiles', () => {
    const s = latencyStats([10, 20, 30, 40]);
    expect(s.count).toBe(4);
    expect(s.min).toBe(10);
    expect(s.max).toBe(40);
    expect(s.mean).toBe(25);
    expect(s.p50).toBe(25); // rank 1.5 → (20+30)/2
  });
});

describe('pacingStats — Partial carve-out', () => {
  const frame = (deltaMs: number, frameType: number | null, instanceRebakes = 0): FrameSample => ({
    deltaMs,
    frameType,
    instanceRebakes,
  });

  it('counts Full/null frames toward pacing and excludes Partial frames', () => {
    const samples: FrameSample[] = [
      frame(10, 0), // Full, on-time
      frame(12, 0), // Full, on-time
      frame(40, 1), // Partial — carved out (long delta is legit timeslice)
      frame(40, 1), // Partial — carved out
      frame(8, null), // no render-core render, on-time
    ];
    const p = pacingStats(samples);
    expect(p.totalFrames).toBe(5);
    expect(p.partialFrames).toBe(2);
    expect(p.partialRatio).toBeCloseTo(2 / 5, 5);
    expect(p.pacedFrames).toBe(3); // 2 Full + 1 null
    expect(p.onTimeFrames).toBe(3); // all 3 paced frames are ≤ 16.7
    expect(p.onTimeRatio).toBe(1);
  });

  it('a Full frame OVER budget counts as a dropped (not on-time) frame', () => {
    const samples: FrameSample[] = [
      frame(10, 0),
      frame(30, 0), // Full but over budget → dropped, NOT carved out
    ];
    const p = pacingStats(samples);
    expect(p.pacedFrames).toBe(2);
    expect(p.onTimeFrames).toBe(1);
    expect(p.onTimeRatio).toBe(0.5);
  });

  it('uses a strict-LE budget boundary (a frame exactly at budget is on-time)', () => {
    const p = pacingStats([frame(FRAME_BUDGET_MS, 0)]);
    expect(p.onTimeFrames).toBe(1);
    expect(p.onTimeRatio).toBe(1);
  });

  it('reports an all-Partial run as vacuously on-time (no paced frames)', () => {
    const p = pacingStats([frame(100, 1), frame(100, 1)]);
    expect(p.pacedFrames).toBe(0);
    expect(p.onTimeRatio).toBe(1); // no evidence of jank
    expect(p.partialRatio).toBe(1);
  });

  it('returns onTimeRatio 1 for an empty sample', () => {
    const p = pacingStats([]);
    expect(p.totalFrames).toBe(0);
    expect(p.onTimeRatio).toBe(1);
    expect(p.partialRatio).toBe(0);
  });

  it('tracks max + total instance rebakes across frames', () => {
    const p = pacingStats([frame(10, 0, 3), frame(10, 0, 7), frame(10, 1, 2)]);
    expect(p.maxInstanceRebakes).toBe(7);
    expect(p.totalInstanceRebakes).toBe(12);
  });

  it('honors a custom budget', () => {
    const p = pacingStats([frame(20, 0), frame(20, 0)], 33.4);
    expect(p.onTimeRatio).toBe(1); // both under 33.4
  });

  describe('B#7 — Partial-frame ceilings', () => {
    it('reports the worst (max) Partial-frame inter-frame delta', () => {
      const p = pacingStats([
        frame(40, 1),
        frame(18, 1),
        frame(120, 1), // worst Partial frame
        frame(8, 0),
      ]);
      expect(p.maxPartialDeltaMs).toBe(120);
    });

    it('reports 0 maxPartialDeltaMs when there are no Partial frames', () => {
      const p = pacingStats([frame(10, 0), frame(8, null)]);
      expect(p.maxPartialDeltaMs).toBe(0);
    });

    it('partialRatio still reflects the carve-out fraction', () => {
      const p = pacingStats([frame(40, 1), frame(40, 1), frame(8, 0)]);
      expect(p.partialRatio).toBeCloseTo(2 / 3, 5);
    });
  });
});

describe('loafStats', () => {
  it('returns zeros for no entries', () => {
    expect(loafStats([])).toEqual({ count: 0, maxDurationMs: 0, totalBlockingMs: 0 });
  });

  it('aggregates count, worst duration, and total blocking', () => {
    const s = loafStats([
      { durationMs: 80, blockingDurationMs: 30 },
      { durationMs: 120, blockingDurationMs: 70 },
    ]);
    expect(s.count).toBe(2);
    expect(s.maxDurationMs).toBe(120);
    expect(s.totalBlockingMs).toBe(100);
  });
});

describe('imeAxis', () => {
  const path = (label: string, pass: boolean, glyphChecked = false): ImePathResult => ({
    path: label,
    pass,
    committed: pass ? 'x' : 'y',
    expected: 'x',
    simulated: true,
    glyphChecked,
  });

  it('fails on an empty path list', () => {
    expect(imeAxis([]).pass).toBe(false);
  });

  it('passes only when every path passes', () => {
    expect(imeAxis([path('cjk', true), path('emoji', true)]).pass).toBe(true);
    expect(imeAxis([path('cjk', true), path('emoji', false)]).pass).toBe(false);
  });

  describe('B#6 — pipeline-pass never overstates glyph-correctness', () => {
    it('a pipeline PASS with glyphChecked=false reports glyphCorrectnessAsserted=false', () => {
      // The 9R-2 tofu finding: CJK with no bundled font commits to the doc + a tile
      // re-rasters (tofu IS ink), so the PIPELINE passes — but the glyph is WRONG.
      // The axis must NOT claim glyph-correctness for this headless PASS.
      const result = imeAxis([path('cjk', true), path('emoji', true), path('dead-key', true)]);
      expect(result.pass).toBe(true); // pipeline verified
      expect(result.glyphCorrectnessAsserted).toBe(false); // glyphs NOT verified
    });

    it('glyphCorrectnessAsserted is true only when EVERY path verified glyphs', () => {
      expect(
        imeAxis([path('cjk', true, true), path('emoji', true, true)]).glyphCorrectnessAsserted,
      ).toBe(true);
      // One unverified path drops the whole-axis glyph claim.
      expect(
        imeAxis([path('cjk', true, true), path('emoji', true, false)]).glyphCorrectnessAsserted,
      ).toBe(false);
    });

    it('an empty path list asserts neither pipeline nor glyph-correctness', () => {
      const result = imeAxis([]);
      expect(result.pass).toBe(false);
      expect(result.glyphCorrectnessAsserted).toBe(false);
    });
  });
});

describe('assembleScorecard', () => {
  const okFrames: FrameSample[] = Array.from({ length: 100 }, () => ({
    deltaMs: 10,
    frameType: 0,
    instanceRebakes: 0,
  }));
  const okIme: ImePathResult[] = [
    { path: 'cjk', pass: true, committed: '中', expected: '中', simulated: true, glyphChecked: false },
    { path: 'dead-key', pass: true, committed: 'é', expected: 'é', simulated: true, glyphChecked: false },
    { path: 'emoji', pass: true, committed: '😀', expected: '😀', simulated: true, glyphChecked: false },
  ];

  it('passes all axes when every threshold is met', () => {
    const card = assembleScorecard({
      caretLatencies: Array.from({ length: 50 }, () => 8), // p95 = 8 < 20
      caretFirstFrameCorrect: true,
      gestureLatencies: [5, 6, 7],
      frames: okFrames,
      loaf: [],
      idleFrames: 0,
      imePaths: okIme,
    });
    expect(card.caret.pass).toBe(true);
    expect(card.pacing.pass).toBe(true);
    expect(card.ime.pass).toBe(true);
    expect(card.pass).toBe(true);
    expect(card.caret.gateMs).toBe(CARET_P95_GATE_MS);
    expect(card.pacing.passRatioGate).toBe(PACING_PASS_RATIO);
  });

  it('fails the caret axis when p95 ≥ 20ms', () => {
    // 90 fast + 10 slow → p95 rank = 0.95*99 = 94.05, well inside the slow tail.
    const card = assembleScorecard({
      caretLatencies: Array.from({ length: 100 }, (_, i) => (i < 90 ? 5 : 25)), // p95 spikes
      caretFirstFrameCorrect: true,
      gestureLatencies: [],
      frames: okFrames,
      loaf: [],
      idleFrames: 0,
      imePaths: okIme,
    });
    expect(card.caret.pass).toBe(false);
    expect(card.pass).toBe(false);
  });

  it('fails the caret axis when the first frame is incorrect even with low latency', () => {
    const card = assembleScorecard({
      caretLatencies: Array.from({ length: 50 }, () => 5),
      caretFirstFrameCorrect: false, // first-frame correctness is a hard gate
      gestureLatencies: [],
      frames: okFrames,
      loaf: [],
      idleFrames: 0,
      imePaths: okIme,
    });
    expect(card.caret.pass).toBe(false);
  });

  it('fails the pacing axis when the idle window produced frames', () => {
    const card = assembleScorecard({
      caretLatencies: [5],
      caretFirstFrameCorrect: true,
      gestureLatencies: [],
      frames: okFrames,
      loaf: [],
      idleFrames: 3, // busy-loop regression
      imePaths: okIme,
    });
    expect(card.pacing.pass).toBe(false);
    expect(card.pass).toBe(false);
  });

  it('fails the pacing axis when too many paced frames miss budget', () => {
    const janky: FrameSample[] = Array.from({ length: 100 }, (_, i) => ({
      deltaMs: i < 90 ? 30 : 10, // 90% over budget
      frameType: 0,
      instanceRebakes: 0,
    }));
    const card = assembleScorecard({
      caretLatencies: [5],
      caretFirstFrameCorrect: true,
      gestureLatencies: [],
      frames: janky,
      loaf: [],
      idleFrames: 0,
      imePaths: okIme,
    });
    expect(card.pacing.pass).toBe(false);
  });

  it('tolerates a MODERATE Partial ratio of short Partial frames (legit timeslice)', () => {
    // 40 short Partial (each well under budget) + 60 on-time Full frames →
    // partialRatio = 0.4 (under the ceiling) and no Partial frame is janky-long.
    const moderatePartial: FrameSample[] = [
      ...Array.from({ length: 40 }, () => ({ deltaMs: 12, frameType: 1, instanceRebakes: 0 })),
      ...Array.from({ length: 60 }, () => ({ deltaMs: 8, frameType: 0, instanceRebakes: 0 })),
    ];
    const card = assembleScorecard({
      caretLatencies: [5],
      caretFirstFrameCorrect: true,
      gestureLatencies: [],
      frames: moderatePartial,
      loaf: [],
      idleFrames: 0,
      imePaths: okIme,
    });
    expect(card.pacing.stats.partialRatio).toBeCloseTo(0.4, 5);
    expect(card.pacing.pass).toBe(true);
  });

  describe('B#7 — Partial-ratio ceiling + Partial-frame max-delta gate', () => {
    it('FAILS pacing when the run is mostly Partial during interaction', () => {
      // 95 Partial + 5 on-time Full frames. The old carve-out exempted ALL
      // Partial frames so this passed — but a 95%-Partial run IS jank (the
      // renderer never finished a frame during interaction). The ceiling FAILS it.
      const mostlyPartial: FrameSample[] = [
        ...Array.from({ length: 95 }, () => ({ deltaMs: 12, frameType: 1, instanceRebakes: 0 })),
        ...Array.from({ length: 5 }, () => ({ deltaMs: 8, frameType: 0, instanceRebakes: 0 })),
      ];
      const card = assembleScorecard({
        caretLatencies: [5],
        caretFirstFrameCorrect: true,
        gestureLatencies: [],
        frames: mostlyPartial,
        loaf: [],
        idleFrames: 0,
        imePaths: okIme,
      });
      expect(card.pacing.stats.partialRatio).toBeCloseTo(0.95, 5);
      expect(card.pacing.pass).toBe(false); // ceiling exceeded
    });

    it('FAILS pacing when a Partial frame is perceptibly long (40ms+) even at a low ratio', () => {
      // Only 2 Partial frames (ratio 0.02, well under the ceiling) but one is a
      // 50ms Partial frame — perceptible jank. A long Partial frame fails the gate.
      const longPartial: FrameSample[] = [
        ...Array.from({ length: 97 }, () => ({ deltaMs: 8, frameType: 0, instanceRebakes: 0 })),
        { deltaMs: 14, frameType: 1, instanceRebakes: 0 },
        { deltaMs: 50, frameType: 1, instanceRebakes: 0 }, // janky Partial frame
      ];
      const card = assembleScorecard({
        caretLatencies: [5],
        caretFirstFrameCorrect: true,
        gestureLatencies: [],
        frames: longPartial,
        loaf: [],
        idleFrames: 0,
        imePaths: okIme,
      });
      expect(card.pacing.stats.partialRatio).toBeLessThan(0.05);
      expect(card.pacing.stats.maxPartialDeltaMs).toBe(50);
      expect(card.pacing.pass).toBe(false); // max-delta gate
    });

    it('the partial-ratio + max-delta gates are surfaced on the pacing axis', () => {
      const okPartial: FrameSample[] = [
        ...Array.from({ length: 20 }, () => ({ deltaMs: 12, frameType: 1, instanceRebakes: 0 })),
        ...Array.from({ length: 80 }, () => ({ deltaMs: 8, frameType: 0, instanceRebakes: 0 })),
      ];
      const card = assembleScorecard({
        caretLatencies: [5],
        caretFirstFrameCorrect: true,
        gestureLatencies: [],
        frames: okPartial,
        loaf: [],
        idleFrames: 0,
        imePaths: okIme,
      });
      expect(card.pacing.partialRatioCeiling).toBeGreaterThan(0);
      expect(card.pacing.partialMaxDeltaGateMs).toBeGreaterThan(0);
      expect(card.pacing.pass).toBe(true);
    });
  });

  it('fails the ime axis when any path fails', () => {
    const card = assembleScorecard({
      caretLatencies: [5],
      caretFirstFrameCorrect: true,
      gestureLatencies: [],
      frames: okFrames,
      loaf: [],
      idleFrames: 0,
      imePaths: [{ path: 'cjk', pass: false, committed: '', expected: '中', simulated: true, glyphChecked: false }],
    });
    expect(card.ime.pass).toBe(false);
    expect(card.pass).toBe(false);
  });

  it('fails caret when there are no latency samples at all', () => {
    const card = assembleScorecard({
      caretLatencies: [],
      caretFirstFrameCorrect: true,
      gestureLatencies: [],
      frames: okFrames,
      loaf: [],
      idleFrames: 0,
      imePaths: okIme,
    });
    expect(card.caret.pass).toBe(false);
  });
});
