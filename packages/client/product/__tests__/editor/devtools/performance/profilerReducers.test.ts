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
  LANE_BACKED_UP_THRESHOLD,
  passMicros,
  computePassBreakdown,
  computeFrameTimeStats,
  computePresentedFrameTimeStats,
  captureSpike,
  pushBounded,
  serializeNdjson,
  PROFILER_RECORD_VERSION,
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
  loafStats,
  type ProfilerFrame,
  type LoafEntry,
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

describe('passMicros', () => {
  it('reads a render-pass µs field', () => {
    expect(
      passMicros(
        snap({ tilePaintUs: 1234 }),
        PASS_DESCRIPTORS.find((p) => p.label === 'tile_paint')!,
      ),
    ).toBe(1234);
  });

  it('maps the synthetic delta_apply key to deltaApplyUs', () => {
    const deltaPass = PASS_DESCRIPTORS.find((p) => p.label === 'delta_apply')!;
    expect(passMicros(snap({ deltaApplyUs: 77 }), deltaPass)).toBe(77);
  });
});

describe('computePassBreakdown', () => {
  it('computes per-pass µs + fraction summing to 1 over a single frame', () => {
    const s = snap({ tilePaintUs: 7000, blitVisibleUs: 2000, reindexUs: 1000 });
    const bd = computePassBreakdown([s]);
    expect(bd.totalMicros).toBe(10000);
    const tile = bd.segments.find((seg) => seg.label === 'tile_paint')!;
    const blit = bd.segments.find((seg) => seg.label === 'blit_visible')!;
    const reindex = bd.segments.find((seg) => seg.label === 'reindex')!;
    expect(tile.fraction).toBeCloseTo(0.7, 5);
    expect(blit.fraction).toBeCloseTo(0.2, 5);
    expect(reindex.fraction).toBeCloseTo(0.1, 5);
    const sumFraction = bd.segments.reduce((a, seg) => a + seg.fraction, 0);
    expect(sumFraction).toBeCloseTo(1, 5);
  });

  it('sums µs across multiple frames (rolling average input)', () => {
    const bd = computePassBreakdown([
      snap({ tilePaintUs: 1000 }),
      snap({ tilePaintUs: 3000 }),
    ]);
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
    const bd = computePassBreakdown([
      snap({ tilePaintUs: 1000, deltaApplyUs: 1000 }),
    ]);
    const delta = bd.segments.find((seg) => seg.label === 'delta_apply')!;
    expect(delta.micros).toBe(1000);
    expect(delta.fraction).toBeCloseTo(0.5, 5);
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

  // The series is RENDER COST (Σ passes), not `totalFrameUs` (which counts the idle
  // gap before a render-on-demand wake). A single pass stands in for the cost here.
  it('converts render cost (Σ passes) → ms series and reports p50/p95/max', () => {
    const frames = [
      frame({ tilePaintUs: 10_000 }), // 10ms
      frame({ tilePaintUs: 20_000 }), // 20ms
      frame({ tilePaintUs: 30_000 }), // 30ms
    ];
    const ft = computeFrameTimeStats(frames);
    expect(ft.frameMs).toEqual([10, 20, 30]);
    expect(ft.stats.p50).toBeCloseTo(20, 5);
    expect(ft.stats.max).toBe(30);
    expect(ft.stats.min).toBe(10);
  });

  it('counts over-budget frames against the default 16.7ms budget', () => {
    const frames = [
      frame({ tilePaintUs: 5_000 }), // 5ms — ok
      frame({ tilePaintUs: 16_700 }), // 16.7ms — exactly budget, NOT over
      frame({ tilePaintUs: 33_000 }), // 33ms — over
      frame({ tilePaintUs: 99_000 }), // 99ms — over
    ];
    const ft = computeFrameTimeStats(frames);
    expect(ft.overBudgetCount).toBe(2);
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

  it('reports the cadence of frames actually presented by the native canvas', () => {
    const frames = [
      frame({ nativePresent: nativePresent(1, 16) }),
      frame({ nativePresent: nativePresent(2, 120) }),
      frame({ nativePresent: nativePresent(3, 20) }),
    ];

    const stats = computePresentedFrameTimeStats(frames);

    expect(stats.frameMs).toEqual([16, 120, 20]);
    expect(stats.stats.p95).toBeCloseTo(110, 5);
    expect(stats.overBudgetCount).toBe(2);
  });

  it('deduplicates one presented frame observed by multiple shell ticks', () => {
    const presented = nativePresent(7, 80);
    const stats = computePresentedFrameTimeStats([
      frame({ nativePresent: presented }),
      frame({ nativePresent: presented }),
    ]);

    expect(stats.frameMs).toEqual([80]);
    expect(stats.renderedCount).toBe(1);
    expect(stats.tickCount).toBe(2);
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
  it('emits one whole frame per line, versioned', () => {
    const frames = [
      frame({ totalFrameUs: 10_000, tilePaintUs: 5_000 }, 100, 16),
      frame({ totalFrameUs: 20_000, tilePaintUs: 9_000 }, 116, 17),
    ];
    const lines = serializeNdjson(frames).split('\n');
    expect(lines).toHaveLength(2);
    const first = JSON.parse(lines[0]!);
    expect(first.v).toBe(PROFILER_RECORD_VERSION);
    expect(first.timestampMs).toBe(100);
    expect(first.deltaMs).toBe(16);
    expect(first.snapshot.tilePaintUs).toBe(5_000);
    expect(JSON.parse(lines[1]!).snapshot.totalFrameUs).toBe(20_000);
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

describe('whole-frame ts timing', () => {
  it('names every stage the bar can paint, resolves each, and never lists one twice', () => {
    const keys = TS_STAGE_DESCRIPTORS.map((stage) => stage.key);
    expect(new Set(keys).size).toBe(keys.length);

    const timing = ts({
      graphBindMs: 0.1,
      pollMs: 0.2,
      flushMs: 0.3,
      systems: [{ name: 'sceneGeometry', ms: 4 }],
      serializeMs: 1,
    });
    const breakdown = computeTsStageBreakdown([frameTs({}, timing)]);

    // The bar decomposes the WHOLE ts frame: its total is `totalMs`, not the
    // push sequence alone. That equality is the defect this closes.
    expect(breakdown.totalMs).toBeCloseTo(timing.totalMs, 10);
    expect(breakdown.segments.map((s) => s.label)).toContain('systems');
    expect(breakdown.segments.map((s) => s.label)).toContain('poll');
  });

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

  it('splits the fixpoint by stage, and says nothing when it did not run', () => {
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

    expect(
      computeGeometryStageBreakdown([withStages]).map((r) => r.name),
    ).toEqual(['text-intrinsic', 'auto-fit']);
    expect(computeGeometryStageBreakdown([frameTs({}, ts({}))])).toEqual([]);
  });

  it('treats the fixpoint stages as a split of a system, never an addition', () => {
    // Adding them to the total would double-count the fixpoint against itself.
    const timing = ts({
      systems: [{ name: 'sceneGeometry', ms: 6 }],
      geometryStages: [{ name: 'text-intrinsic', ms: 6 }],
    });

    expect(timing.totalMs).toBe(6);
  });
});

describe('export/overlay parity', () => {
  /**
   * A frame carrying something in EVERY field the overlay can read. If a field
   * is added to `ProfilerFrame` without being added here, the structural
   * assertion below still holds — the record is the frame — and the derived-view
   * assertion still compares every view the overlay computes.
   */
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

  it('exports the frame itself, so no field can be dropped on the way out', () => {
    const [line] = serializeNdjson([populated]).split('\n');
    const parsed = JSON.parse(line!);

    const { v, ...frameFields } = parsed;
    expect(v).toBe(PROFILER_RECORD_VERSION);
    expect(frameFields).toEqual(populated);
  });

  it('reproduces every number the overlay displays from an exported line', () => {
    const [line] = serializeNdjson([populated]).split('\n');
    const restored = JSON.parse(line!) as ProfilerFrame;

    // Each of these is a view the Performance tab paints. Computing them from
    // the round-tripped record must give the same answers as the live frame —
    // that equality is what "the export answers what the overlay answers" means.
    expect(computeCurrentFrameSummary(restored)).toEqual(
      computeCurrentFrameSummary(populated),
    );
    expect(computeFrameBudgetSplit(restored)).toEqual(
      computeFrameBudgetSplit(populated),
    );
    expect(computePassBreakdown([restored.snapshot])).toEqual(
      computePassBreakdown([populated.snapshot]),
    );
    expect(computeTsStageBreakdown([restored])).toEqual(
      computeTsStageBreakdown([populated]),
    );
    expect(computeGeometryReadout([restored])).toEqual(
      computeGeometryReadout([populated]),
    );
    expect(computeFrameTimeStats([restored])).toEqual(
      computeFrameTimeStats([populated]),
    );
    expect(summarizePaintBreakdown([restored.snapshot])).toEqual(
      summarizePaintBreakdown([populated.snapshot]),
    );
    expect(loafStats(restored.loaf ?? [])).toEqual(
      loafStats(populated.loaf ?? []),
    );
  });
});

describe('idle ticks', () => {
  it('are counted, but never charged with the frame whose snapshot they carry', () => {
    const painted = frame({ totalFrameUs: 8_000, tilePaintUs: 8_000 }, 100, 16);
    // The same snapshot, one tick later, having rendered nothing.
    const idle: ProfilerFrame = {
      ...painted,
      timestampMs: 116,
      rendered: false,
    };

    const stats = computeFrameTimeStats([painted, idle]);

    expect(stats.tickCount).toBe(2);
    expect(stats.renderedCount).toBe(1);
    expect(stats.frameMs).toEqual([8]);
  });

  it('report no render cost of their own', () => {
    const idle: ProfilerFrame = {
      ...frame({ totalFrameUs: 8_000, tilePaintUs: 8_000 }, 116, 16),
      rendered: false,
    };

    expect(computeFrameBudgetSplit(idle).wasmRenderMs).toBe(0);
    expect(computeCurrentFrameSummary(idle).renderCostMs).toBe(0);
    expect(computeCurrentFrameSummary(idle).rendered).toBe(false);
    // The tick still spent wall-clock time, and it is not the renderer's.
    expect(computeFrameBudgetSplit(idle).browserGapMs).toBe(16);
  });

  it('are never pinned as spikes', () => {
    const idle: ProfilerFrame = {
      ...frame({ tilePaintUs: 90_000 }, 200, 16),
      rendered: false,
    };

    expect(captureSpike(idle, 0, 16.7)).toBeNull();
  });
});

describe('a host that does not measure the renderer', () => {
  /** The IPC host: `render()` posts a frame to a thread that paints elsewhere. */
  const ipc = {
    rendererCostMeasured: false,
    frameIntervalMeaning: 'commit-cadence',
  } as const;

  it('reports the renderer cost as absent, never as zero', () => {
    const f: ProfilerFrame = {
      ...frameTs(
        { totalFrameUs: 10_000, tilePaintUs: 9_000 },
        ts({ serializeMs: 2 }),
        16,
      ),
      frameMetrics: ipc,
    };

    expect(computeFrameBudgetSplit(f).wasmRenderMs).toBeNull();
    expect(computeCurrentFrameSummary(f).renderCostMs).toBeNull();
    expect(computeCurrentFrameSummary(f).totalFrameMs).toBeNull();
  });

  it('leaves the unmeasured renderer inside the remainder rather than deducting it', () => {
    const f: ProfilerFrame = {
      ...frameTs({ totalFrameUs: 10_000 }, ts({ serializeMs: 2 }), 16),
      frameMetrics: ipc,
    };

    // dt 16 − ts 2 = 14, with the renderer still somewhere inside it.
    expect(computeFrameBudgetSplit(f).browserGapMs).toBe(14);
  });

  it('says what the frame interval means on this host', () => {
    const f: ProfilerFrame = { ...frame({}, 0, 16), frameMetrics: ipc };

    expect(computeFrameBudgetSplit(f).intervalMeaning).toBe('commit-cadence');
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

  it('arms a capture on a confirmed latency over the threshold', () => {
    const f = { ...frame({}, 0, 16), latency: [confirmed(140)] };

    expect(latencySpikeMs(f, 100)).toBe(140);
    expect(latencySpikeMs(f, 200)).toBeNull();
  });

  it('reports the WORST crossing on a frame that resolved several', () => {
    const f = {
      ...frame({}, 0, 16),
      latency: [confirmed(120), confirmed(260)],
    };

    expect(latencySpikeMs(f, 100)).toBe(260);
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

    // Every descriptor must also RESOLVE — a key naming a field the snapshot
    // does not carry reads as a permanently empty pass, which looks exactly like
    // a pass that costs nothing.
    const measured = snap({ tilePaintUs: 1_234 });
    for (const pass of PASS_DESCRIPTORS) {
      expect(Number.isFinite(passMicros(measured, pass))).toBe(true);
    }
    expect(
      passMicros(
        measured,
        PASS_DESCRIPTORS.find((p) => p.key === 'tilePaintUs')!,
      ),
    ).toBe(1_234);
  });

  it('exposes the budget constant', () => {
    expect(FRAME_BUDGET_MS).toBeCloseTo(16.7, 5);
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
  it('covers every timed phase of the ts frame, each exactly once', () => {
    // A length assertion would pin a number that moves whenever the frame gains
    // or retires a phase, while saying nothing about coverage. What matters is
    // that the bar decomposes the WHOLE frame: a phase missing from this list
    // is time the overlay charges to the browser.
    const keys = TS_STAGE_DESCRIPTORS.map((stage) => stage.key);
    expect(new Set(keys).size).toBe(keys.length);

    const everyPhaseCosts = ts({
      graphBindMs: 1,
      pollMs: 1,
      flushMs: 1,
      systemsMs: 1,
      serializeMs: 1,
      viewportMs: 1,
      chromeMs: 1,
      presenceMs: 1,
      backgroundMs: 1,
    });
    const bd = computeTsStageBreakdown([frameTs({}, everyPhaseCosts)]);
    expect(bd.totalMs).toBe(everyPhaseCosts.totalMs);
    expect(bd.segments.every((segment) => segment.ms > 0)).toBe(true);
  });

  it('computes per-stage ms + fractions summing to 1', () => {
    const f = frameTs(
      {},
      ts({ serializeMs: 6, chromeMs: 3, presenceMs: 1 }),
      16,
    );
    const bd = computeTsStageBreakdown([f]);
    expect(bd.totalMs).toBe(10);
    const serialize = bd.segments.find((s) => s.label === 'serialize')!;
    const chrome = bd.segments.find((s) => s.label === 'chrome')!;
    expect(serialize.fraction).toBeCloseTo(0.6, 5);
    expect(chrome.fraction).toBeCloseTo(0.3, 5);
    expect(bd.segments.reduce((a, s) => a + s.fraction, 0)).toBeCloseTo(1, 5);
  });

  it('sums stages across frames + is zero-safe', () => {
    const bd = computeTsStageBreakdown([
      frameTs({}, ts({ viewportMs: 1 }), 16),
      frameTs({}, ts({ viewportMs: 3 }), 16),
    ]);
    expect(bd.segments.find((s) => s.label === 'viewport')!.ms).toBe(4);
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
  it('flags backed up at or above the threshold', () => {
    expect(isLaneBackedUp(lane({ active: 0 }))).toBe(false);
    expect(isLaneBackedUp(lane({ active: 1 }))).toBe(false);
    expect(isLaneBackedUp(lane({ active: LANE_BACKED_UP_THRESHOLD }))).toBe(
      true,
    );
    expect(isLaneBackedUp(lane({ active: 5 }))).toBe(true);
  });

  it('respects a custom threshold', () => {
    expect(isLaneBackedUp(lane({ active: 1 }), 1)).toBe(true);
    expect(isLaneBackedUp(lane({ active: 3 }), 4)).toBe(false);
  });

  it('builds a readout with the backed-up flag', () => {
    const ro = laneReadout(
      'image-decode',
      lane({ active: 3, lastDurationMs: 12 }),
    );
    expect(ro.label).toBe('image-decode');
    expect(ro.lane.lastDurationMs).toBe(12);
    expect(ro.backedUp).toBe(true);
  });
});

describe('loafStats (re-exported v2)', () => {
  it('aggregates count, worst duration, and total blocking', () => {
    const entries: LoafEntry[] = [
      { durationMs: 60, blockingDurationMs: 10 },
      { durationMs: 120, blockingDurationMs: 70 },
      { durationMs: 55, blockingDurationMs: 5 },
    ];
    const stats = loafStats(entries);
    expect(stats.count).toBe(3);
    expect(stats.maxDurationMs).toBe(120);
    expect(stats.totalBlockingMs).toBe(85);
  });

  it('is empty-safe', () => {
    const stats = loafStats([]);
    expect(stats).toEqual({ count: 0, maxDurationMs: 0, totalBlockingMs: 0 });
  });
});

describe('summarizePaintBreakdown', () => {
  it('lists only non-zero per-kind + per-op rows, descending, with totals', () => {
    const s = snap({
      paint: paint({
        rect: 3,
        text: 5,
        frame: 1,
        solidFills: 4,
        glyphRuns: 5,
        strokes: 2,
      }),
    });
    const summary = summarizePaintBreakdown([s]);
    // Per-kind: text(5) > rect(3) > frame(1); zeros (ellipse, line, …) dropped.
    expect(summary.kinds).toEqual([
      { label: 'text', count: 5 },
      { label: 'rect', count: 3 },
      { label: 'frame', count: 1 },
    ]);
    // Per-op: glyph_runs(5) > solid_fills(4) > strokes(2); zeros dropped.
    expect(summary.ops).toEqual([
      { label: 'glyph_runs', count: 5 },
      { label: 'solid_fills', count: 4 },
      { label: 'strokes', count: 2 },
    ]);
    expect(summary.totalShapes).toBe(9); // 3 + 5 + 1
    expect(summary.totalOps).toBe(11); // 4 + 5 + 2
  });

  it('sums the paint blocks across a window of frames', () => {
    const a = snap({ paint: paint({ rect: 2, solidFills: 2 }) });
    const b = snap({ paint: paint({ rect: 3, ellipse: 1, solidFills: 4 }) });
    const summary = summarizePaintBreakdown([a, b]);
    expect(summary.kinds).toEqual([
      { label: 'rect', count: 5 },
      { label: 'ellipse', count: 1 },
    ]);
    expect(summary.ops).toEqual([{ label: 'solid_fills', count: 6 }]);
    expect(summary.totalShapes).toBe(6);
    expect(summary.totalOps).toBe(6);
  });

  it('returns empty rows + zero totals for an all-zero paint block', () => {
    const summary = summarizePaintBreakdown([snap()]);
    expect(summary.kinds).toEqual([]);
    expect(summary.ops).toEqual([]);
    expect(summary.totalShapes).toBe(0);
    expect(summary.totalOps).toBe(0);
  });
});
