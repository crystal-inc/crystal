import { describe, expect, it } from 'vitest';
import {
  analyzeNativeFrameDiagnostics,
  type NativeDiagnosticMetric,
} from '../../../src/render-core/trace/analyzer/nativeFrameDiagnostics';

const catalog: readonly NativeDiagnosticMetric[] = Array.from(
  { length: 18 },
  (_, index) => ({ id: index + 1, name: `phase-${index + 1}`, unit: 'us' }),
);

function detail(
  frame: number,
  shard: number,
  samples: readonly { subjectId: number; score: number }[],
  overrides: Readonly<Record<string, unknown>> = {},
) {
  return {
    v: 2,
    kind: 'canvas-event',
    sessionId: 'session-a',
    producerId: 2,
    producerSeq: frame * 10 + shard,
    nativeFrameId: frame,
    siteId: 19,
    count: shard,
    sampleTotal: catalog.length,
    samples,
    ...overrides,
  };
}

const samples = (start: number, end: number, offset = 0) =>
  Array.from({ length: end - start + 1 }, (_, index) => ({
    subjectId: start + index,
    score: start + index + offset,
  }));

describe('analyzeNativeFrameDiagnostics', () => {
  it('accepts a sparse catalog without inventing zeros for retired metrics', () => {
    const sparse = [
      { id: 68, name: 'text.base.instances_visited', unit: 'count' },
      { id: 71, name: 'text.base.candidates', unit: 'count' },
      { id: 97, name: 'text.overrides.layouts', unit: 'count' },
      { id: 105, name: 'text.overrides.layout_us', unit: 'us' },
    ];
    const result = analyzeNativeFrameDiagnostics(
      [
        detail(
          1,
          1,
          sparse.map(({ id }) => ({ subjectId: id, score: id })),
          {
            sampleTotal: sparse.length,
          },
        ),
      ],
      sparse,
    );
    expect(result.frames[0]).toMatchObject({
      complete: true,
      issues: [],
      metrics: {
        'text.base.instances_visited': 68,
        'text.base.candidates': 71,
        'text.overrides.layouts': 97,
        'text.overrides.layout_us': 105,
      },
    });
    expect(result.frames[0]?.metrics).not.toHaveProperty(
      'text.overrides.cache_hits',
    );
    expect(result.phasePercentiles).not.toHaveProperty(
      'text.overrides.cache_hits',
    );
  });

  it('assembles fixed shards by session, producer and native frame, and reports raw native duration separately', () => {
    const result = analyzeNativeFrameDiagnostics(
      [
        detail(7, 1, samples(1, 16)),
        detail(7, 2, samples(17, 18)),
        {
          v: 2,
          kind: 'frame-summary',
          sessionId: 'session-a',
          producerId: 2,
          producerSeq: 73,
          nativeFrameId: 7,
          durationUs: 900,
        },
        // A legacy React record must not be folded into native phase totals.
        { v: 1, kind: 'react-commit', durationMs: 50 },
      ],
      catalog,
    );

    expect(result.frames).toEqual([
      expect.objectContaining({
        key: 'session-a:2:7',
        complete: true,
        issues: [],
        metrics: expect.objectContaining({ 'phase-1': 1, 'phase-18': 18 }),
      }),
    ]);
    expect(result.nativeDurations).toEqual([
      { key: 'session-a:2:7', durationUs: 900 },
    ]);
    expect(result.phasePercentiles['phase-1']).toEqual({
      unit: 'us',
      samples: 1,
      p50: 1,
      p95: 1,
      p99: 1,
    });
  });

  it('marks a frame incomplete when a shard is missing', () => {
    const result = analyzeNativeFrameDiagnostics(
      [detail(8, 1, samples(1, 16))],
      catalog,
    );

    expect(result.frames[0]).toMatchObject({
      complete: false,
      issues: [
        'missing diagnostic shard 2',
        'missing diagnostic metric id 17',
        'missing diagnostic metric id 18',
      ],
    });
    expect(result.phasePercentiles).toEqual({});
  });

  it('rejects duplicate shards, duplicate metric ids and unknown metric ids explicitly', () => {
    const result = analyzeNativeFrameDiagnostics(
      [
        detail(9, 1, samples(1, 16)),
        detail(9, 1, samples(1, 16)),
        detail(9, 2, [
          { subjectId: 17, score: 17 },
          { subjectId: 17, score: 18 },
          { subjectId: 999, score: 1 },
        ]),
      ],
      catalog,
    );

    expect(result.frames[0]?.complete).toBe(false);
    expect(result.frames[0]?.issues).toEqual([
      'duplicate diagnostic shard 1',
      'diagnostic shard 2 has 3 samples; expected 2',
      'duplicate diagnostic metric id 17',
      'unknown diagnostic metric id 999',
      'missing diagnostic metric id 18',
    ]);
  });

  it('keeps equal native frame ids from different sessions and producers separate', () => {
    const records = [
      detail(1, 1, samples(1, 16)),
      detail(1, 2, samples(17, 18)),
      detail(1, 1, samples(1, 16, 100), { sessionId: 'session-b' }),
      detail(1, 2, samples(17, 18, 100), { sessionId: 'session-b' }),
      detail(1, 1, samples(1, 16, 200), { producerId: 3 }),
      detail(1, 2, samples(17, 18, 200), { producerId: 3 }),
    ];

    const result = analyzeNativeFrameDiagnostics(records, catalog);
    expect(result.frames.map((frame) => frame.key)).toEqual([
      'session-a:2:1',
      'session-a:3:1',
      'session-b:2:1',
    ]);
  });

  it('decodes queue timing facts without adding them to render phase percentiles', () => {
    const queue = {
      v: 2,
      kind: 'canvas-event',
      sessionId: 'session-a',
      producerId: 1,
      producerSeq: 44,
      siteId: 18,
      samples: Array.from({ length: 10 }, (_, index) => ({
        subjectId: index + 1,
        score: index === 0 ? 2 : index * 10,
      })),
    };

    const result = analyzeNativeFrameDiagnostics([queue], catalog);
    expect(result.queueEvents).toEqual([
      {
        sessionId: 'session-a',
        producerId: 1,
        producerSeq: 44,
        phase: 2,
        originalWaitMs: 10,
        survivingWaitMs: 20,
        ipcServiceMs: 30,
        totalAgeMs: 40,
        backlogAtEnqueue: 50,
        pendingAtDispatch: 60,
        coalescedTotal: 70,
        commandClass: 80,
        queueSequence: 90,
      },
    ]);
    expect(result.phasePercentiles).toEqual({});
  });

  it('keeps dispatch queue events whose IPC service duration is not available yet', () => {
    const queue = {
      kind: 'canvas-event',
      sessionId: 'session-a',
      producerId: 1,
      siteId: 18,
      samples: [1, 2, 3, 5, 6, 7, 8, 9, 10].map((subjectId) => ({
        subjectId,
        score: subjectId,
      })),
    };

    expect(
      analyzeNativeFrameDiagnostics([queue], catalog).queueEvents[0],
    ).toMatchObject({
      phase: 1,
      pendingAtDispatch: 7,
    });
    expect(
      analyzeNativeFrameDiagnostics([queue], catalog).queueEvents[0],
    ).not.toHaveProperty('ipcServiceMs');
  });

  it('decodes the actual host queue payload facts shape', () => {
    const queue = {
      v: 2,
      kind: 'canvas-event',
      sessionId: 'session-a',
      producerId: 1,
      producerSeq: 55,
      siteId: 18,
      payload: {
        kind: 'metrics',
        facts: [1, 2, 3, 5, 6, 7, 8, 9, 10].map((metricId) => ({
          kind: 'number',
          metricId,
          value: metricId * 2,
        })),
      },
    };

    expect(
      analyzeNativeFrameDiagnostics([queue], catalog).queueEvents[0],
    ).toMatchObject({
      producerSeq: 55,
      phase: 2,
      originalWaitMs: 4,
      queueSequence: 20,
    });
  });

  it('deduplicates repeated native duration summaries and reports conflicts', () => {
    const summary = {
      kind: 'frame-summary',
      sessionId: 'session-a',
      producerId: 2,
      nativeFrameId: 1,
      durationUs: 100,
    };
    const result = analyzeNativeFrameDiagnostics(
      [summary, { ...summary }, { ...summary, durationUs: 120 }],
      catalog,
    );

    expect(result.nativeDurations).toEqual([
      { key: 'session-a:2:1', durationUs: 100 },
    ]);
    expect(result.issues).toEqual([
      'conflicting native duration for session-a:2:1: 100us and 120us',
    ]);
  });

  it('marks summary frames with zero detail shards incomplete once that producer emits deep details', () => {
    const result = analyzeNativeFrameDiagnostics(
      [
        detail(1, 1, samples(1, 16)),
        detail(1, 2, samples(17, 18)),
        {
          kind: 'frame-summary',
          sessionId: 'session-a',
          producerId: 2,
          nativeFrameId: 2,
          durationUs: 50,
        },
      ],
      catalog,
    );

    expect(result.frames[1]).toMatchObject({
      key: 'session-a:2:2',
      complete: false,
      issues: ['missing diagnostic shard 1', 'missing diagnostic shard 2'],
    });
  });

  it('validates every shard total and exact shard size', () => {
    const result = analyzeNativeFrameDiagnostics(
      [
        detail(3, 1, samples(1, 15)),
        detail(3, 2, samples(16, 18), { sampleTotal: 17 }),
      ],
      catalog,
    );

    expect(result.frames[0]?.issues).toEqual(
      expect.arrayContaining([
        'diagnostic shard 1 has 15 samples; expected 16',
        'diagnostic shard 2 sampleTotal is 17; expected 18',
        'diagnostic shard 2 has 3 samples; expected 2',
      ]),
    );
  });

  it('rejects unsafe or ambiguous metric catalogs', () => {
    expect(() =>
      analyzeNativeFrameDiagnostics(
        [],
        [
          { id: 1, name: 'phase', unit: 'us' },
          { id: 2, name: 'phase', unit: 'count' },
        ],
      ),
    ).toThrow('native diagnostic metric catalog is invalid');
    expect(() =>
      analyzeNativeFrameDiagnostics(
        [],
        [{ id: Number.MAX_SAFE_INTEGER + 1, name: 'phase', unit: 'us' }],
      ),
    ).toThrow('native diagnostic metric catalog is invalid');
  });
});
