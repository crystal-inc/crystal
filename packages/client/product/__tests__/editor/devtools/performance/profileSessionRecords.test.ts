import {
  PAINT_BREAKDOWN_ZERO,
  type FrameMetricsSnapshot,
} from '@repo/renderer';
import {
  decodeTraceProducerId,
  decodeTraceProducerSeq,
  decodeTraceScopeId,
} from '@repo/renderer/render-core/trace';
import { describe, expect, it } from 'vitest';
import {
  measurementRecord,
  serializeMeasurementBatch,
  serializeTraceV2Batch,
} from '@/features/editor/devtools/tabs/performance/profileSessionRecords';
import {
  profilerFrameRecord,
  type ProfilerFrame,
} from '@/features/editor/devtools/tabs/performance/profilerReducers';

function populatedSnapshot(): FrameMetricsSnapshot {
  return {
    frameType: 1,
    tilesPainted: 12,
    tilesPendingRemaining: 3,
    cacheHits: 40,
    cacheMisses: 5,
    tilesRerastered: 5,
    evictions: 2,
    saveLayers: 7,
    effectRebakes: 4,
    instanceRebakes: 11,
    paintWalkNodes: 9_000,
    reindexActive: 1,
    imageDecodes: 6,
    deltaApplyUs: 1_234,
    vramResourceCount: 88,
    vramResourceBytes: 134_217_728,
    vramPurgeableBytes: 67_108_864,
    vramTileEst: 1_048_576,
    vramInstanceEst: 524_288,
    vramImageEst: 262_144,
    vramTextAtlasResidual: 130_000,
    reindexUs: 21,
    decodeUs: 22,
    instanceSnapshotUs: 23,
    textLayoutUs: 24,
    overrideTextUs: 25,
    tilePaintUs: 26,
    blitVisibleUs: 27,
    blitChromeUs: 29,
    flushSubmitUs: 30,
    assetUpgradeUs: 31,
    housekeepingUs: 32,
    evictionUs: 33,
    stalenessUs: 34,
    totalFrameUs: 310,
    unattributedFrameUs: 35,
    programLiveVisible: 0,
    programCompiles: 0,
    programEffectBakes: 0,
    programEffectDensityReductions: 0,
    programPointerLiveVisible: 0,
    imageUploads: 13,
    blankVisibleTiles: 99,
    blitStretchMilli: 1_400,
    snapshotVariantCount: 3,
    effectNodeCount: 9,
    tilesBlitted: 101,
    staleTilesBlitted: 17,
    ghostsPruned: 3,
    bakeScaleMilli: 250,
    liveScaleMilli: 1_000,
    staleContentTiles: 5,
    visibleCachedTiles: 28,
    phantomPixels: 40_000,
    phantomChecked: 1,
    phantomUs: 60_000,
    paint: { ...PAINT_BREAKDOWN_ZERO, rect: 401, text: 411, blurLayers: 420 },
    textNodesScanned: 501,
    textNodesLaidOut: 502,
    retainedTiles: 503,
  };
}

describe('profile session records', () => {
  it('serializes v2 causal records without adding legacy global coordinates', () => {
    // This catches a migration serializer that renumbers producer-local trace
    // records or adds the v1 global seq field.
    const ndjson = serializeTraceV2Batch([
      {
        v: 2,
        kind: 'profiler-health',
        sessionId: 'session-v2',
        producerId: decodeTraceProducerId(1),
        producerSeq: decodeTraceProducerSeq(9),
        monotonicMs: 250,
        priority: 'health',
        mode: 'light',
        scopeId: decodeTraceScopeId(1),
        payload: { kind: 'none' },
      },
    ]);

    expect(JSON.parse(ndjson.trimEnd())).toEqual({
      v: 2,
      kind: 'profiler-health',
      sessionId: 'session-v2',
      producerId: 1,
      producerSeq: 9,
      monotonicMs: 250,
      priority: 'health',
      mode: 'light',
      scopeId: 1,
      payload: { kind: 'none' },
    });
    expect(ndjson.endsWith('\n')).toBe(true);
  });

  it('assigns the exact v1 React commit discriminant and session coordinates', () => {
    // This catches a record builder that changes the schema discriminant or
    // loses one of React Profiler's fixed callback measurements.
    expect(
      measurementRecord('session-1', 4, {
        kind: 'react-commit',
        timestampMs: 12,
        boundaryId: 'toolbar',
        phase: 'update',
        actualDurationMs: 8,
        baseDurationMs: 30,
        startTimeMs: 4,
        commitTimeMs: 12,
      }),
    ).toEqual({
      v: 1,
      kind: 'react-commit',
      sessionId: 'session-1',
      seq: 4,
      timestampMs: 12,
      boundaryId: 'toolbar',
      phase: 'update',
      actualDurationMs: 8,
      baseDurationMs: 30,
      startTimeMs: 4,
      commitTimeMs: 12,
    });
  });

  it('serializes the complete profiler frame record without selecting fields', () => {
    // This catches a render-frame serializer that hand-picks today's fields and
    // silently drops present or future profiler evidence.
    const frame: ProfilerFrame = {
      workTiming: {
        dropped: 2,
        spans: [
          {
            id: 42,
            parentId: 40,
            stage: 'drag.plan',
            startedMs: 100,
            durationMs: 19,
            outcome: 'completed',
            details: { roots: 400 },
          },
        ],
      },
      snapshot: populatedSnapshot(),
      timestampMs: 125.5,
      deltaMs: 16.7,
      rendered: true,
      frameMetrics: {
        rendererCostMeasured: false,
        frameIntervalMeaning: 'commit-cadence',
      },
      tsEngine: {
        graphBindMs: 1,
        pollMs: 2,
        flushMs: 3,
        systemsMs: 4,
        systems: [],
        geometryStages: [],
        serializeMs: 5,
        viewportMs: 6,
        chromeMs: 7,
        presenceMs: 8,
        backgroundMs: 9,
        totalMs: 45,
      },
    };

    const record = measurementRecord('session-1', 5, {
      kind: 'render-frame',
      timestampMs: frame.timestampMs,
      frame,
    });
    const ndjson = serializeMeasurementBatch([record]);
    const [line, trailing] = ndjson.split('\n');
    const parsed = JSON.parse(line!);

    expect(trailing).toBe('');
    expect(parsed).toMatchObject({
      v: 1,
      kind: 'render-frame',
      sessionId: 'session-1',
      seq: 5,
      timestampMs: 125.5,
    });
    expect(parsed.frame).toEqual(profilerFrameRecord(frame));
  });

  it('writes every batched record as an independently parseable NDJSON line', () => {
    // This catches batch concatenation that omits line boundaries between
    // records or append calls.
    const ndjson = serializeMeasurementBatch([
      measurementRecord('session-1', 1, {
        kind: 'records-dropped',
        timestampMs: 20,
        source: 'pending-queue',
        count: 2,
      }),
      measurementRecord('session-1', 2, {
        kind: 'react-commit',
        timestampMs: 21,
        boundaryId: 'product',
        phase: 'mount',
        actualDurationMs: 1,
        baseDurationMs: 2,
        startTimeMs: 20,
        commitTimeMs: 21,
      }),
    ]);

    expect(ndjson.endsWith('\n')).toBe(true);
    expect(
      ndjson
        .trimEnd()
        .split('\n')
        .map((line) => JSON.parse(line)),
    ).toEqual([
      {
        v: 1,
        kind: 'records-dropped',
        sessionId: 'session-1',
        seq: 1,
        timestampMs: 20,
        source: 'pending-queue',
        count: 2,
      },
      {
        v: 1,
        kind: 'react-commit',
        sessionId: 'session-1',
        seq: 2,
        timestampMs: 21,
        boundaryId: 'product',
        phase: 'mount',
        actualDurationMs: 1,
        baseDurationMs: 2,
        startTimeMs: 20,
        commitTimeMs: 21,
      },
    ]);
  });
});
