import { describe, it, expect } from 'vitest';
import type { FrameMetricsSnapshot } from '@repo/renderer';
import {
  FRAME_BUDGET_MS,
  PASS_DESCRIPTORS,
  passMicros,
  computePassBreakdown,
  computeFrameTimeStats,
  captureSpike,
  pushBounded,
  serializeNdjson,
  type ProfilerFrame,
} from '@/features/editor/devtools/profiler/profilerReducers';

/** A zero-valued snapshot with the given overrides — keeps the tests terse. */
function snap(over: Partial<FrameMetricsSnapshot> = {}): FrameMetricsSnapshot {
  const zero = {
    frameType: 0,
    tilesPainted: 0,
    tilesPendingRemaining: 0,
    cacheHits: 0,
    cacheMisses: 0,
    tilesRerastered: 0,
    evictions: 0,
    saveLayers: 0,
    effectRebakes: 0,
    instanceRebakes: 0,
    paintWalkNodes: 0,
    reindexActive: 0,
    imageDecodes: 0,
    deltaApplyUs: 0,
    vramResourceCount: 0,
    vramResourceBytes: 0,
    vramPurgeableBytes: 0,
    vramTileEst: 0,
    vramInstanceEst: 0,
    vramImageEst: 0,
    vramTextAtlasResidual: 0,
    reindexUs: 0,
    decodeUs: 0,
    instanceSnapshotUs: 0,
    textLayoutUs: 0,
    effectBakeUs: 0,
    tilePaintUs: 0,
    blitVisibleUs: 0,
    blitBackdropUs: 0,
    blitChromeUs: 0,
    flushSubmitUs: 0,
    totalFrameUs: 0,
  } satisfies FrameMetricsSnapshot;
  return { ...zero, ...over };
}

function frame(over: Partial<FrameMetricsSnapshot>, timestampMs = 0, deltaMs = 0): ProfilerFrame {
  return { snapshot: snap(over), timestampMs, deltaMs };
}

describe('passMicros', () => {
  it('reads a render-pass µs field', () => {
    expect(passMicros(snap({ tilePaintUs: 1234 }), PASS_DESCRIPTORS.find((p) => p.label === 'tile_paint')!)).toBe(1234);
  });

  it('maps the synthetic delta_apply key to deltaApplyUs', () => {
    const deltaPass = PASS_DESCRIPTORS.find((p) => p.label === 'delta_apply')!;
    expect(passMicros(snap({ deltaApplyUs: 77 }), deltaPass)).toBe(77);
  });
});

describe('computePassBreakdown', () => {
  it('computes per-pass µs + fraction summing to 1 over a single frame', () => {
    const s = snap({ tilePaintUs: 7000, blitVisibleUs: 2000, effectBakeUs: 1000 });
    const bd = computePassBreakdown([s]);
    expect(bd.totalMicros).toBe(10000);
    const tile = bd.segments.find((seg) => seg.label === 'tile_paint')!;
    const blit = bd.segments.find((seg) => seg.label === 'blit_visible')!;
    const fx = bd.segments.find((seg) => seg.label === 'effect_bake')!;
    expect(tile.fraction).toBeCloseTo(0.7, 5);
    expect(blit.fraction).toBeCloseTo(0.2, 5);
    expect(fx.fraction).toBeCloseTo(0.1, 5);
    const sumFraction = bd.segments.reduce((a, seg) => a + seg.fraction, 0);
    expect(sumFraction).toBeCloseTo(1, 5);
  });

  it('sums µs across multiple frames (rolling average input)', () => {
    const bd = computePassBreakdown([snap({ tilePaintUs: 1000 }), snap({ tilePaintUs: 3000 })]);
    const tile = bd.segments.find((seg) => seg.label === 'tile_paint')!;
    expect(tile.micros).toBe(4000);
    expect(bd.totalMicros).toBe(4000);
  });

  it('returns zero fractions (no NaN) for an all-zero / empty input', () => {
    const bd = computePassBreakdown([]);
    expect(bd.totalMicros).toBe(0);
    expect(bd.segments.every((seg) => seg.fraction === 0)).toBe(true);
    const bd2 = computePassBreakdown([snap()]);
    expect(bd2.segments.every((seg) => seg.fraction === 0)).toBe(true);
  });

  it('includes delta_apply as a segment alongside the render passes', () => {
    const bd = computePassBreakdown([snap({ tilePaintUs: 1000, deltaApplyUs: 1000 })]);
    const delta = bd.segments.find((seg) => seg.label === 'delta_apply')!;
    expect(delta.micros).toBe(1000);
    expect(delta.fraction).toBeCloseTo(0.5, 5);
  });
});

describe('computeFrameTimeStats', () => {
  it('converts totalFrameUs → ms series and reports p50/p95/max', () => {
    const frames = [
      frame({ totalFrameUs: 10_000 }), // 10ms
      frame({ totalFrameUs: 20_000 }), // 20ms
      frame({ totalFrameUs: 30_000 }), // 30ms
    ];
    const ft = computeFrameTimeStats(frames);
    expect(ft.frameMs).toEqual([10, 20, 30]);
    expect(ft.stats.p50).toBeCloseTo(20, 5);
    expect(ft.stats.max).toBe(30);
    expect(ft.stats.min).toBe(10);
  });

  it('counts over-budget frames against the default 16.7ms budget', () => {
    const frames = [
      frame({ totalFrameUs: 5_000 }), // 5ms — ok
      frame({ totalFrameUs: 16_700 }), // 16.7ms — exactly budget, NOT over
      frame({ totalFrameUs: 33_000 }), // 33ms — over
      frame({ totalFrameUs: 99_000 }), // 99ms — over
    ];
    const ft = computeFrameTimeStats(frames);
    expect(ft.overBudgetCount).toBe(2);
  });

  it('respects a custom budget', () => {
    const frames = [frame({ totalFrameUs: 9_000 }), frame({ totalFrameUs: 12_000 })];
    expect(computeFrameTimeStats(frames, 10).overBudgetCount).toBe(1);
  });

  it('is empty-safe', () => {
    const ft = computeFrameTimeStats([]);
    expect(ft.frameMs).toEqual([]);
    expect(ft.stats.count).toBe(0);
    expect(ft.overBudgetCount).toBe(0);
  });
});

describe('captureSpike', () => {
  it('returns null for an on-budget frame', () => {
    expect(captureSpike(frame({ totalFrameUs: 10_000 }, 100), 0)).toBeNull();
  });

  it('captures an over-budget frame with relative seconds + dominant passes', () => {
    const f = frame(
      { totalFrameUs: 98_400, tilePaintUs: 70_000, blitVisibleUs: 12_000, effectBakeUs: 9_000, reindexUs: 5_000 },
      12_300, // 12.3s after origin 0
    );
    const cap = captureSpike(f, 0);
    expect(cap).not.toBeNull();
    expect(cap!.frameMs).toBeCloseTo(98.4, 3);
    expect(cap!.relativeSeconds).toBeCloseTo(12.3, 3);
    // Top passes sorted descending by µs.
    expect(cap!.topPasses.map((p) => p.label)).toEqual([
      'tile_paint',
      'blit_visible',
      'effect_bake',
      'reindex',
    ]);
    expect(cap!.topPasses[0]!.micros).toBe(70_000);
  });

  it('respects a custom threshold + topN', () => {
    const f = frame({ totalFrameUs: 25_000, tilePaintUs: 10_000, blitVisibleUs: 8_000, flushSubmitUs: 5_000 });
    // Below 30ms threshold → null.
    expect(captureSpike(f, 0, 30)).toBeNull();
    // Above 20ms threshold, topN = 2 → only the two biggest passes.
    const cap = captureSpike(f, 0, 20, 2);
    expect(cap!.topPasses).toHaveLength(2);
    expect(cap!.topPasses.map((p) => p.label)).toEqual(['tile_paint', 'blit_visible']);
  });

  it('clamps relativeSeconds to 0 for a frame before the origin', () => {
    const cap = captureSpike(frame({ totalFrameUs: 50_000 }, 5), 100);
    expect(cap!.relativeSeconds).toBe(0);
  });
});

describe('pushBounded', () => {
  it('appends below the cap with no drop', () => {
    const r = pushBounded([1, 2], 3, 5);
    expect(r.buffer).toEqual([1, 2, 3]);
    expect(r.dropped).toBe(0);
  });

  it('drops the oldest at the cap', () => {
    const r = pushBounded([1, 2, 3], 4, 3);
    expect(r.buffer).toEqual([2, 3, 4]);
    expect(r.dropped).toBe(1);
  });

  it('treats a zero/negative cap as drop-everything', () => {
    const r = pushBounded([1, 2], 3, 0);
    expect(r.buffer).toEqual([]);
    expect(r.dropped).toBe(1);
  });
});

describe('serializeNdjson', () => {
  it('emits one JSON object per line with flat t/dt + snapshot fields', () => {
    const frames = [
      frame({ totalFrameUs: 10_000, tilePaintUs: 5_000 }, 100, 16),
      frame({ totalFrameUs: 20_000, tilePaintUs: 9_000 }, 116, 17),
    ];
    const ndjson = serializeNdjson(frames);
    const lines = ndjson.split('\n');
    expect(lines).toHaveLength(2);
    const first = JSON.parse(lines[0]!);
    expect(first.t).toBe(100);
    expect(first.dt).toBe(16);
    expect(first.totalFrameUs).toBe(10_000);
    expect(first.tilePaintUs).toBe(5_000);
    const second = JSON.parse(lines[1]!);
    expect(second.t).toBe(116);
    expect(second.totalFrameUs).toBe(20_000);
  });

  it('is empty-safe', () => {
    expect(serializeNdjson([])).toBe('');
  });

  it('each line round-trips through JSON.parse', () => {
    const ndjson = serializeNdjson([frame({ totalFrameUs: 12_345 }, 1, 2)]);
    for (const line of ndjson.split('\n')) {
      expect(() => JSON.parse(line)).not.toThrow();
    }
  });
});

describe('PASS_DESCRIPTORS', () => {
  it('covers all 11 passes', () => {
    expect(PASS_DESCRIPTORS).toHaveLength(11);
  });

  it('exposes the budget constant', () => {
    expect(FRAME_BUDGET_MS).toBeCloseTo(16.7, 5);
  });
});
