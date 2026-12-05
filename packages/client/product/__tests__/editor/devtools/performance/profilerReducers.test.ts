import { describe, it, expect } from 'vitest';
import type { FrameMetricsSnapshot, PaintBreakdown } from '@repo/renderer';
import { PAINT_BREAKDOWN_ZERO } from '@repo/renderer';
import type { TsEngineTiming } from '@repo/renderer/render-core/RenderCoreCanvasEngine';
import type { WorkerLaneSnapshot } from '@repo/renderer/render-core/instrumentation/renderInstrumentation';
import type { InputLatencySample } from '@repo/renderer';
import {
  FRAME_BUDGET_MS,
  PASS_DESCRIPTORS,
  TS_STAGE_DESCRIPTORS,
  computePassBreakdown,
  computeFrameTimeStats,
  computePresentedFrameTimeStats,
  captureSpike,
  pushBounded,
  serializeNdjson,
  partitionLoafForFrame,
  computeGeometryReadout,
  computeGeometryStageBreakdown,
  computeSystemBreakdown,
  latencySpikeMs,
  windowLatencySamples,
  computeFrameBudgetSplit,
  computeAvgBudgetSplit,
  EMPTY_BUDGET_SPLIT,
  computeTsStageBreakdown,
  computeCurrentFrameSummary,
  computeGpuReadout,
  summarizePaintBreakdown,
  isLaneBackedUp,
  laneReadout,
  type ProfilerFrame,
} from '@/features/editor/devtools/tabs/performance/profilerReducers';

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
    tilePaintUs: 0,
    blitVisibleUs: 0,
    blitChromeUs: 0,
    flushSubmitUs: 0,
    totalFrameUs: 0,
    imageUploads: 0,
    blankVisibleTiles: 0,
    blitStretchMilli: 0,
    snapshotVariantCount: 0,
    effectNodeCount: 0,
    tilesBlitted: 0,
    staleTilesBlitted: 0,
    ghostsPruned: 0,
    bakeScaleMilli: 0,
    liveScaleMilli: 0,
    staleContentTiles: 0,
    visibleCachedTiles: 0,
    phantomPixels: 0,
    phantomChecked: 0,
    phantomUs: 0,
    textNodesScanned: 0,
    textNodesLaidOut: 0,
    retainedTiles: 0,
    overrideTextUs: 0,
    assetUpgradeUs: 0,
    evictionUs: 0,
    housekeepingUs: 0,
    stalenessUs: 0,
    unattributedFrameUs: 0,
    programLiveVisible: 0,
    programCompiles: 0,
    programEffectBakes: 0,
    programEffectDensityReductions: 0,
    programPointerLiveVisible: 0,
    paint: { ...PAINT_BREAKDOWN_ZERO },
  } satisfies FrameMetricsSnapshot;
  return { ...zero, ...over };
}

/** A `PaintBreakdown` from per-field overrides, the rest zero — keeps tests terse. */
function paint(over: Partial<PaintBreakdown> = {}): PaintBreakdown {
  return { ...PAINT_BREAKDOWN_ZERO, ...over };
}

function frame(
  over: Partial<FrameMetricsSnapshot>,
  timestampMs = 0,
  deltaMs = 0,
): ProfilerFrame {
  return { snapshot: snap(over), timestampMs, deltaMs };
}

it('labels native frame brackets as an upper bound and web timer queries as GPU work', () => {
  expect(
    computeGpuReadout([
      frame({
        nativeGpu: {
          state: 2,
          gpuMs: 50,
          frameId: 1,
          lagFrames: 1,
          sampledFrames: 1,
          droppedSamples: 0,
        },
      }),
    ]),
  ).toMatchObject({ gpuMs: 50, measured: false });
  expect(
    computeGpuReadout([
      {
        ...frame({}),
        gpu: [
          {
            kind: 'measured',
            method: 'timer-query',
            gpuMs: 5,
            frameId: 1,
            lagFrames: 1,
          },
        ],
      },
    ]),
  ).toMatchObject({ gpuMs: 5, measured: true });
});

/** A `TsEngineTiming` from per-stage overrides; `totalMs` defaults to the Σ. */
function ts(over: Partial<TsEngineTiming> = {}): TsEngineTiming {
  const serializeMs = over.serializeMs ?? 0;
  const viewportMs = over.viewportMs ?? 0;
  const chromeMs = over.chromeMs ?? 0;
  const presenceMs = over.presenceMs ?? 0;
  const backgroundMs = over.backgroundMs ?? 0;
  const graphBindMs = over.graphBindMs ?? 0;
  const pollMs = over.pollMs ?? 0;
  const flushMs = over.flushMs ?? 0;
  const systems = over.systems ?? [];
  const systemsMs =
    over.systemsMs ?? systems.reduce((total, s) => total + s.ms, 0);
  const sum =
    graphBindMs +
    pollMs +
    flushMs +
    systemsMs +
    serializeMs +
    viewportMs +
    chromeMs +
    presenceMs +
    backgroundMs;
  return {
    graphBindMs,
    pollMs,
    flushMs,
    systemsMs,
    systems,
    geometryStages: over.geometryStages ?? [],
    serializeMs,
    viewportMs,
    chromeMs,
    presenceMs,
    backgroundMs,
    totalMs: over.totalMs ?? sum,
  };
}

/** A frame carrying a `tsEngine` timing + an explicit `dt`. */
function frameTs(
  over: Partial<FrameMetricsSnapshot>,
  tsEngine: TsEngineTiming,
  deltaMs = 0,
  timestampMs = 0,
): ProfilerFrame {
  return { snapshot: snap(over), timestampMs, deltaMs, tsEngine };
}

/** A `WorkerLaneSnapshot` from overrides (zeros elsewhere). */
function lane(over: Partial<WorkerLaneSnapshot> = {}): WorkerLaneSnapshot {
  return {
    active: 0,
    peakActive: 0,
    completed: 0,
    lastDurationMs: 0,
    maxDurationMs: 0,
    ...over,
  };
}

describe('computePassBreakdown', () => {
  it('sums exact render pass and delta timings across frames with one shared denominator', () => {
    const breakdown = computePassBreakdown([
      snap({ tilePaintUs: 3_000, blitVisibleUs: 2_000, totalFrameUs: 80_000 }),
      snap({ tilePaintUs: 3_000, reindexUs: 500, deltaApplyUs: 1_500 }),
    ]);
    expect(breakdown.totalMicros).toBe(10_000);
    for (const [label, micros, fraction] of [
      ['tile_paint', 6_000, 0.6],
      ['blit_visible', 2_000, 0.2],
      ['reindex', 500, 0.05],
      ['delta_apply', 1_500, 0.15],
    ] as const) {
      const segment = breakdown.segments.find((entry) => entry.label === label);
      expect(segment?.micros, label).toBe(micros);
      expect(segment?.fraction, label).toBeCloseTo(fraction, 5);
    }
    expect(
      breakdown.segments.reduce((sum, segment) => sum + segment.fraction, 0),
    ).toBeCloseTo(1, 5);
  });

  it('returns zero fractions (no NaN) for an all-zero / empty input', () => {
    const bd = computePassBreakdown([]);
    expect(bd.totalMicros).toBe(0);
    expect(bd.segments.every((seg) => seg.fraction === 0)).toBe(true);
    const bd2 = computePassBreakdown([snap()]);
    expect(bd2.segments.every((seg) => seg.fraction === 0)).toBe(true);
  });

});

describe('computeFrameTimeStats', () => {
  it('counts fresh native work on an idle shell tick and ignores repeated reads on rendering ticks', () => {
    const sample = frame({ tilePaintUs: 22000 });
    const received = { ...sample, rendered: false, nativeObservation: { core: true, gpu: false, missed: 0 } };
    const repeated = { ...sample, rendered: true, nativeObservation: { core: false, gpu: false, missed: 0 } };
    expect(computeFrameTimeStats([received, repeated, repeated]).frameMs).toEqual([22]);
    expect(captureSpike(received, 0)).not.toBeNull();
    expect(captureSpike(repeated, 0)).toBeNull();
  });

  it('reports the measured render cost distribution and counts only frames above 16.7ms', () => {
    expect(FRAME_BUDGET_MS).toBe(16.7);
    const frames = [
      frame({ tilePaintUs: 5_000, totalFrameUs: 120_000 }),
      frame({ tilePaintUs: 16_700 }),
      frame({ tilePaintUs: 16_701 }),
      frame({ tilePaintUs: 33_000 }),
      frame({ tilePaintUs: 99_000 }),
    ];
    const stats = computeFrameTimeStats(frames);
    expect(stats.frameMs).toEqual([5, 16.7, 16.701, 33, 99]);
    expect(stats.stats.p50).toBeCloseTo(16.701, 5);
    expect(stats.stats.p95).toBeCloseTo(85.8, 5);
    expect(stats.stats.min).toBe(5);
    expect(stats.stats.max).toBe(99);
    expect(stats.overBudgetCount).toBe(3);
  });

  it('ignores an idle-wake frame (huge totalFrameUs, zero render cost)', () => {
    // A render-on-demand wake: 700ms wall-clock but ~0 real work → NOT over budget.
    const frames = [frame({ totalFrameUs: 700_000 })];
    expect(computeFrameTimeStats(frames).overBudgetCount).toBe(0);
  });

  it('respects a custom budget', () => {
    const frames = [
      frame({ tilePaintUs: 9_000 }),
      frame({ tilePaintUs: 12_000 }),
    ];
    expect(computeFrameTimeStats(frames, 10).overBudgetCount).toBe(1);
  });

  it('is empty-safe', () => {
    const ft = computeFrameTimeStats([]);
    expect(ft.frameMs).toEqual([]);
    expect(ft.stats.count).toBe(0);
    expect(ft.overBudgetCount).toBe(0);
  });
});

describe('computePresentedFrameTimeStats', () => {
  const nativePresent = (
    presentedFrames: number,
    presentToPresentMs: number,
  ) => ({
    presentToPresentMs,
    betweenFramesMs: 0,
    nextDrawableMs: 0,
    renderMs: 0,
    presentMs: 0,
    presentedFrames,
    missedDrawables: 0,
  });

  it('reports native presentation cadence without duplicating a second read of a frame', () => {
    const presented = nativePresent(2, 120);
    const stats = computePresentedFrameTimeStats([
      frame({ nativePresent: nativePresent(1, 16) }),
      frame({ nativePresent: presented }),
      frame({ nativePresent: presented }),
      frame({ nativePresent: nativePresent(3, 20) }),
    ]);

    expect(stats.frameMs).toEqual([16, 120, 20]);
    expect(stats.stats.p95).toBeCloseTo(110, 5);
    expect(stats.overBudgetCount).toBe(2);
    expect(stats.renderedCount).toBe(3);
    expect(stats.tickCount).toBe(4);
  });

  it('does not turn an unsupported host or first native frame into a zero-cost sample', () => {
    const stats = computePresentedFrameTimeStats([
      frame({}),
      frame({ nativePresent: nativePresent(1, 0) }),
    ]);

    expect(stats.frameMs).toEqual([]);
    expect(stats.stats.count).toBe(0);
  });
});

describe('captureSpike', () => {
  it('returns null for an on-budget frame', () => {
    expect(captureSpike(frame({ tilePaintUs: 10_000 }, 100), 0)).toBeNull();
  });

  it('returns null for an idle-wake frame (huge totalFrameUs, ~0 render cost)', () => {
    // A 700ms wall-clock wake that did no work must NOT be pinned as a spike.
    expect(captureSpike(frame({ totalFrameUs: 700_000 }, 100), 0)).toBeNull();
  });

  it('captures an over-budget frame with relative seconds + dominant passes', () => {
    const f = frame(
      {
        totalFrameUs: 98_400,
        tilePaintUs: 70_000,
        blitVisibleUs: 12_000,
        decodeUs: 9_000,
        reindexUs: 5_000,
      },
      12_300, // 12.3s after origin 0
    );
    const cap = captureSpike(f, 0);
    expect(cap).not.toBeNull();
    // frameMs is the RENDER COST (Σ passes = 70+12+9+5 = 96), not totalFrameUs (98.4).
    expect(cap!.frameMs).toBeCloseTo(96.0, 3);
    expect(cap!.relativeSeconds).toBeCloseTo(12.3, 3);
    // Top passes sorted descending by µs.
    expect(cap!.topPasses.map((p) => p.label)).toEqual([
      'tile_paint',
      'blit_visible',
      'decode',
      'reindex',
    ]);
    expect(cap!.topPasses[0]!.micros).toBe(70_000);
  });

  it('respects a custom threshold + topN', () => {
    const f = frame({
      totalFrameUs: 25_000,
      tilePaintUs: 10_000,
      blitVisibleUs: 8_000,
      flushSubmitUs: 5_000,
    });
    // Below 30ms threshold → null.
    expect(captureSpike(f, 0, 30)).toBeNull();
    // Above 20ms threshold, topN = 2 → only the two biggest passes.
    const cap = captureSpike(f, 0, 20, 2);
    expect(cap!.topPasses).toHaveLength(2);
    expect(cap!.topPasses.map((p) => p.label)).toEqual([
      'tile_paint',
      'blit_visible',
    ]);
  });

  it('clamps relativeSeconds to 0 for a frame before the origin', () => {
    const cap = captureSpike(frame({ tilePaintUs: 50_000 }, 5), 100);
    expect(cap!.relativeSeconds).toBe(0);
  });
});

describe('pushBounded', () => {
  it('appends below capacity and drops only the oldest item on overflow', () => {
    const first = pushBounded([1, 2], 3, 5);
    expect(first).toEqual({ buffer: [1, 2, 3], dropped: 0 });
    expect(pushBounded(first.buffer, 4, 3)).toEqual({
      buffer: [2, 3, 4],
      dropped: 1,
    });
  });

  it('treats a zero/negative cap as drop-everything', () => {
    const r = pushBounded([1, 2], 3, 0);
    expect(r.buffer).toEqual([]);
    expect(r.dropped).toBe(1);
  });
});

describe('whole-frame ts timing', () => {
  it('splits the systems pass by system, descending', () => {
    const frames = [
      frameTs(
        {},
        ts({
          systems: [
            { name: 'spatialIndex', ms: 1 },
            { name: 'sceneGeometry', ms: 8 },
            { name: 'lod', ms: 0.5 },
          ],
        }),
      ),
      frameTs({}, ts({ systems: [{ name: 'sceneGeometry', ms: 2 }] })),
    ];

    const rows = computeSystemBreakdown(frames);

    expect(rows.map((r) => r.name)).toEqual([
      'sceneGeometry',
      'spatialIndex',
      'lod',
    ]);
    expect(rows[0]!.ms).toBe(10);
    expect(rows[0]!.fraction).toBeCloseTo(10 / 11.5, 10);
  });

  it('splits geometry time by fixpoint stage without charging it twice in the TS frame', () => {
    const withStages = frameTs(
      {},
      ts({
        systems: [{ name: 'sceneGeometry', ms: 6 }],
        geometryStages: [
          { name: 'text-intrinsic', ms: 5 },
          { name: 'auto-fit', ms: 1 },
        ],
      }),
    );
    const stages = computeGeometryStageBreakdown([withStages]);
    expect(stages.map(({ name, ms }) => [name, ms])).toEqual([
      ['text-intrinsic', 5],
      ['auto-fit', 1],
    ]);
    expect(computeGeometryStageBreakdown([frameTs({}, ts({}))])).toEqual([]);
    expect(computeTsStageBreakdown([withStages]).totalMs).toBe(6);
  });
});

describe('serializeNdjson', () => {
  // Populate renderer, timing, counter and LoAF fields to detect omitted data.
  const populated: ProfilerFrame = {
    snapshot: snap({
      totalFrameUs: 18_000,
      tilePaintUs: 9_000,
      textLayoutUs: 2_500,
      deltaApplyUs: 400,
      cacheHits: 12,
      cacheMisses: 3,
      blankVisibleTiles: 1,
      blitStretchMilli: 1_400,
      paint: { ...PAINT_BREAKDOWN_ZERO, rect: 7, solidFills: 9 },
    }),
    timestampMs: 4_242,
    deltaMs: 21,
    rendered: true,
    tsEngine: ts({ serializeMs: 1.5, chromeMs: 0.75, presenceMs: 0.25 }),
    tsCounters: {
      geometryPatches: 4,
      geometryPasses: 2,
      geometryNonConvergence: 0,
    },
    loaf: [{ startTimeMs: 4_200, durationMs: 60, blockingDurationMs: 10 }],
  };

  it('exports each complete frame as its own versioned NDJSON line', () => {
    const next: ProfilerFrame = {
      ...frame({ totalFrameUs: 20_000, tilePaintUs: 9_000 }, 116, 17),
      tsCounters: {
        geometryPatches: 0,
        geometryPasses: 3,
        geometryNonConvergence: 1,
      },
    };
    const lines = serializeNdjson([populated, next]).split('\n');
    expect(lines).toHaveLength(2);
    const records = lines.map((line) => JSON.parse(line));
    expect(records).toEqual([
      { v: 2, ...populated },
      { v: 2, ...next },
    ]);
    expect(computeGeometryReadout(records)).toEqual({
      patches: 0,
      passes: 3,
      nonConvergence: 1,
      patchFrames: 1,
      frames: 2,
    });
  });

  it('writes no record or blank line for an empty export', () => {
    expect(serializeNdjson([])).toBe('');
  });
});

describe('idle ticks', () => {
  it('counts an idle tick without charging or pinning the retained costly frame', () => {
    const painted = frame({ totalFrameUs: 98_000, tilePaintUs: 90_000 }, 100, 16);
    const idle = { ...painted, timestampMs: 116, rendered: false };

    expect(computeFrameTimeStats([painted, idle])).toMatchObject({
      tickCount: 2,
      renderedCount: 1,
      frameMs: [90],
    });
    expect(computeFrameBudgetSplit(idle)).toMatchObject({
      wasmRenderMs: 0,
      browserGapMs: 16,
    });
    expect(computeCurrentFrameSummary(idle)).toMatchObject({
      renderCostMs: 0,
      rendered: false,
    });
    expect(captureSpike(idle, 0, 16.7)).toBeNull();
  });
});

describe('a host that does not measure the renderer', () => {
  /** The IPC host: `render()` posts a frame to a thread that paints elsewhere. */
  const ipc = {
    rendererCostMeasured: false,
    frameIntervalMeaning: 'commit-cadence',
  } as const;

  it('reports unmeasured renderer work as absent and attributes the host interval correctly', () => {
    const sample: ProfilerFrame = {
      ...frameTs(
        { totalFrameUs: 10_000, tilePaintUs: 9_000 },
        ts({ serializeMs: 2 }),
        16,
      ),
      frameMetrics: ipc,
    };

    expect(computeFrameBudgetSplit(sample)).toMatchObject({
      wasmRenderMs: null,
      // dt 16 - ts 2 leaves unmeasured renderer cost inside the remainder.
      browserGapMs: 14,
      intervalMeaning: 'commit-cadence',
    });
    expect(computeCurrentFrameSummary(sample)).toMatchObject({
      renderCostMs: null,
      totalFrameMs: null,
    });
    expect(computeFrameBudgetSplit(frame({}, 0, 16)).intervalMeaning).toBe(
      'paint-interval',
    );
  });

  it('keeps a window average unmeasured rather than averaging a null as zero', () => {
    const frames: ProfilerFrame[] = [
      {
        ...frameTs({ totalFrameUs: 10_000 }, ts({ serializeMs: 2 }), 16),
        frameMetrics: ipc,
      },
      {
        ...frameTs({ totalFrameUs: 12_000 }, ts({ serializeMs: 3 }), 16),
        frameMetrics: ipc,
      },
    ];

    expect(computeAvgBudgetSplit(frames).wasmRenderMs).toBeNull();
    expect(computeAvgBudgetSplit(frames).intervalMeaning).toBe(
      'commit-cadence',
    );
  });
});

describe('input→paint latency', () => {
  const confirmed = (latencyMs: number, gesture = 'drag' as const) =>
    ({
      kind: 'pixel-confirmed' as const,
      gesture,
      latencyMs,
      coalesced: 0,
      renderedFrames: 1,
      probeMs: 0.1,
      bounded: false,
      tilesRerastered: 1,
    }) as unknown as InputLatencySample;

  const unconfirmed = (gesture = 'drag' as const) =>
    ({
      kind: 'unconfirmed' as const,
      gesture,
      reason: 'unreadable' as const,
      waitedMs: 500,
      coalesced: 0,
      renderedFrames: 3,
      probeMs: 0.1,
    }) as unknown as InputLatencySample;

  it('collects a window\u2019s samples in order', () => {
    const frames = [
      { ...frame({}, 0, 16), latency: [confirmed(20)] },
      { ...frame({}, 16, 16), latency: [] },
      { ...frame({}, 32, 16), latency: [confirmed(40), unconfirmed()] },
    ];

    expect(windowLatencySamples(frames)).toHaveLength(3);
  });

  it('reports the highest confirmed latency only when it crosses the threshold', () => {
    const single = { ...frame({}, 0, 16), latency: [confirmed(140)] };
    expect(latencySpikeMs(single, 100)).toBe(140);
    expect(latencySpikeMs(single, 200)).toBeNull();

    const f = {
      ...frame({}, 0, 16),
      latency: [confirmed(120), confirmed(260)],
    };

    expect(latencySpikeMs(f, 100)).toBe(260);
    expect(latencySpikeMs(f, 300)).toBeNull();
  });

  it('never arms on an unconfirmed sample', () => {
    // An unconfirmed sample says the PROBE could not read the screen. Retaining
    // a window around it would fill the recording with the instrument\u2019s own
    // failures rather than the tool being slow.
    const f = { ...frame({}, 0, 16), latency: [unconfirmed()] };

    expect(latencySpikeMs(f, 1)).toBeNull();
  });

  it('is quiet on a frame that resolved nothing', () => {
    expect(latencySpikeMs(frame({}, 0, 16), 1)).toBeNull();
    expect(windowLatencySamples([frame({}, 0, 16)])).toEqual([]);
  });
});

describe('partitionLoafForFrame', () => {
  it('attributes entries that started by the sample, and holds back the rest', () => {
    const pending = [
      { startTimeMs: 90, durationMs: 55, blockingDurationMs: 5 },
      { startTimeMs: 100, durationMs: 60, blockingDurationMs: 10 },
      { startTimeMs: 130, durationMs: 70, blockingDurationMs: 20 },
    ];

    const { attributed, remaining } = partitionLoafForFrame(pending, 100);

    expect(attributed.map((e) => e.startTimeMs)).toEqual([90, 100]);
    expect(remaining.map((e) => e.startTimeMs)).toEqual([130]);
  });

  it('is empty-safe', () => {
    expect(partitionLoafForFrame([], 10)).toEqual({
      attributed: [],
      remaining: [],
    });
  });
});

describe('PASS_DESCRIPTORS', () => {
  it('names a distinct measured field for every pass, with no duplicates', () => {
    // The property that matters is coverage without collision: two descriptors
    // sharing a key would silently plot one pass twice and hide another. A bare
    // length assertion pins a number that changes whenever the renderer gains or
    // retires a pass, without saying anything about correctness.
    const keys = PASS_DESCRIPTORS.map((pass) => pass.key);
    expect(new Set(keys).size).toBe(keys.length);

    const snapshot = snap();
    for (const pass of PASS_DESCRIPTORS) {
      const field = pass.key === 'delta_apply' ? 'deltaApplyUs' : pass.key;
      expect(Number.isFinite(snapshot[field]), pass.label).toBe(true);
    }
  });

});

describe('computeFrameBudgetSplit', () => {
  it('splits dt into wasm + ts + gap, all summing back to dt', () => {
    // dt = 16, wasm = 10 (10_000µs), ts = 3 → gap = 3.
    const f = frameTs(
      { totalFrameUs: 10_000 },
      ts({ serializeMs: 2, chromeMs: 1 }),
      16,
    );
    const split = computeFrameBudgetSplit(f);
    expect(split.dtMs).toBe(16);
    expect(split.wasmRenderMs).toBe(10);
    expect(split.tsEngineMs).toBe(3);
    expect(split.browserGapMs).toBe(3);
    expect(
      (split.wasmRenderMs ?? 0) + split.tsEngineMs + split.browserGapMs,
    ).toBeCloseTo(split.dtMs, 5);
  });

  it('clamps the browser gap at 0 when wasm + ts exceed dt (measurement slop)', () => {
    // wasm 12ms + ts 6ms = 18ms > dt 16ms → gap clamps to 0.
    const f = frameTs({ totalFrameUs: 12_000 }, ts({ serializeMs: 6 }), 16);
    const split = computeFrameBudgetSplit(f);
    expect(split.browserGapMs).toBe(0);
  });

  it('defaults ts-engine to 0 when the frame carries no tsEngine', () => {
    const f = frame({ totalFrameUs: 5_000 }, 0, 16);
    const split = computeFrameBudgetSplit(f);
    expect(split.tsEngineMs).toBe(0);
    expect(split.wasmRenderMs).toBe(5);
    expect(split.browserGapMs).toBe(11);
  });

  it('is zero across the board for a dt-less first frame', () => {
    const f = frameTs({ totalFrameUs: 10_000 }, ts({ serializeMs: 2 }), 0);
    const split = computeFrameBudgetSplit(f);
    expect(split.dtMs).toBe(0);
    expect(split.browserGapMs).toBe(0);
  });
});

describe('computeAvgBudgetSplit', () => {
  it('averages each bucket across the window', () => {
    const frames = [
      frameTs({ totalFrameUs: 10_000 }, ts({ serializeMs: 2 }), 16), // wasm10 ts2 gap4
      frameTs({ totalFrameUs: 20_000 }, ts({ serializeMs: 4 }), 30), // wasm20 ts4 gap6
    ];
    const avg = computeAvgBudgetSplit(frames);
    expect(avg.dtMs).toBe(23);
    expect(avg.wasmRenderMs).toBe(15);
    expect(avg.tsEngineMs).toBe(3);
    expect(avg.browserGapMs).toBe(5);
  });

  it('is empty-safe', () => {
    const avg = computeAvgBudgetSplit([]);
    expect(avg).toEqual(EMPTY_BUDGET_SPLIT);
  });
});

describe('computeTsStageBreakdown', () => {
  it('covers each TS phase exactly once and reports summed stage costs and fractions', () => {
    const keys = TS_STAGE_DESCRIPTORS.map((stage) => stage.key);
    expect(new Set(keys).size).toBe(keys.length);
    const first = ts({
      graphBindMs: 0.1,
      pollMs: 0.2,
      flushMs: 0.3,
      systems: [{ name: 'sceneGeometry', ms: 4 }],
      serializeMs: 6,
      viewportMs: 1,
      chromeMs: 3,
      presenceMs: 1,
      backgroundMs: 0.4,
    });
    const second = ts({ viewportMs: 4 });
    const breakdown = computeTsStageBreakdown([
      frameTs({}, first, 16),
      frameTs({}, second, 16),
    ]);
    expect(breakdown.totalMs).toBeCloseTo(20, 10);
    expect(breakdown.totalMs).toBeCloseTo(first.totalMs + second.totalMs, 10);
    for (const [label, ms] of [
      ['graph-bind', 0.1],
      ['poll', 0.2],
      ['flush', 0.3],
      ['systems', 4],
      ['serialize', 6],
      ['viewport', 5],
      ['chrome', 3],
      ['presence', 1],
      ['background', 0.4],
    ] as const) {
      const segment = breakdown.segments.find((entry) => entry.label === label);
      expect(segment?.ms, label).toBe(ms);
      expect(segment?.fraction, label).toBeCloseTo(ms / 20, 5);
    }
    expect(
      breakdown.segments.reduce((sum, segment) => sum + segment.fraction, 0),
    ).toBeCloseTo(1, 5);
  });

  it('returns zero fractions for an empty window or a frame without TS timing', () => {
    const empty = computeTsStageBreakdown([]);
    expect(empty.totalMs).toBe(0);
    expect(empty.segments.every((s) => s.fraction === 0)).toBe(true);
    // A frame with no tsEngine contributes zero, no NaN.
    const noTs = computeTsStageBreakdown([frame({}, 0, 16)]);
    expect(noTs.segments.every((s) => s.fraction === 0)).toBe(true);
  });
});

describe('computeCurrentFrameSummary', () => {
  it('reports dt, total render ms, ts ms, and the dominant pass', () => {
    const f = frameTs(
      { totalFrameUs: 22_000, tilePaintUs: 15_000, blitVisibleUs: 4_000 },
      ts({ serializeMs: 2 }),
      18,
    );
    const summary = computeCurrentFrameSummary(f);
    expect(summary.dtMs).toBe(18);
    expect(summary.totalFrameMs).toBe(22); // wall-clock timer
    expect(summary.renderCostMs).toBe(19); // Σ passes (15 + 4) — the honest cost
    expect(summary.tsEngineMs).toBe(2);
    expect(summary.dominant.label).toBe('tile_paint');
    expect(summary.dominant.ms).toBe(15);
  });

  it('reports a placeholder dominant pass when every pass is zero', () => {
    const summary = computeCurrentFrameSummary(
      frame({ totalFrameUs: 1_000 }, 0, 16),
    );
    expect(summary.dominant).toEqual({ label: '—', ms: 0 });
  });
});

describe('isLaneBackedUp / laneReadout', () => {
  it('respects a custom threshold', () => {
    expect(isLaneBackedUp(lane({ active: 1 }), 1)).toBe(true);
    expect(isLaneBackedUp(lane({ active: 3 }), 4)).toBe(false);
  });

  it('returns the lane data and marks the default queue threshold', () => {
    const label = 'image-decode';
    const atCapacity = lane({ active: 2, lastDurationMs: 12 });
    expect(laneReadout(label, atCapacity)).toEqual({
      label,
      lane: atCapacity,
      backedUp: true,
    });
    expect(laneReadout(label, lane({ active: 0 })).backedUp).toBe(false);
    expect(laneReadout(label, lane({ active: 1 })).backedUp).toBe(false);
    expect(laneReadout(label, lane({ active: 5 })).backedUp).toBe(true);
  });
});

describe('summarizePaintBreakdown', () => {
  it('sums paint across frames and orders non-zero shape and operation counts', () => {
    const summary = summarizePaintBreakdown([
      snap({ paint: paint({ rect: 2, text: 5, solidFills: 2, glyphRuns: 5 }) }),
      snap({
        paint: paint({ rect: 1, ellipse: 2, frame: 1, solidFills: 2, strokes: 3 }),
      }),
    ]);
    expect(summary).toEqual({
      kinds: [
        { label: 'text', count: 5 },
        { label: 'rect', count: 3 },
        { label: 'ellipse', count: 2 },
        { label: 'frame', count: 1 },
      ],
      ops: [
        { label: 'glyph_runs', count: 5 },
        { label: 'solid_fills', count: 4 },
        { label: 'strokes', count: 3 },
      ],
      totalShapes: 11,
      totalOps: 12,
    });
  });

  it('returns empty rows + zero totals for an all-zero paint block', () => {
    const summary = summarizePaintBreakdown([snap()]);
    expect(summary.kinds).toEqual([]);
    expect(summary.ops).toEqual([]);
    expect(summary.totalShapes).toBe(0);
    expect(summary.totalOps).toBe(0);
  });
});
