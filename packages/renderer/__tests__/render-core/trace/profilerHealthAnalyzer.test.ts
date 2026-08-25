import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  TRACE_ACTIONS,
  TRACE_PROBES,
  TRACE_REASONS,
  TRACE_RECORD_KINDS,
  TRACE_SUBJECTS,
} from '../../../src/render-core/trace/generated/profilerTraceV2';
import { parseProfileTrace } from '../../../src/render-core/trace/analyzer/profileTraceParser';
import {
  analyzeProfilerHealth,
  type ProfilerHealthFinding,
} from '../../../src/render-core/trace/analyzer/profilerHealthAnalyzer';

function line(value: Readonly<Record<string, unknown>>): string {
  return `${JSON.stringify(value)}\n`;
}

function v2(
  producerId: number,
  producerSeq: number,
  overrides: Readonly<Record<string, unknown>> = {},
): Readonly<Record<string, unknown>> {
  return {
    v: 2,
    kind: 'canvas-event',
    priority: 'health',
    mode: 'light',
    sessionId: 'health-session',
    producerId,
    producerSeq,
    monotonicMs: producerSeq,
    scopeId: 2,
    siteId: 9,
    action: 'verify',
    subject: 'profiler',
    reason: 'manual',
    payload: { kind: 'none' },
    ...overrides,
  };
}

function findings(values: readonly Readonly<Record<string, unknown>>[]) {
  return analyzeProfilerHealth(parseProfileTrace(values.map(line).join('')));
}

const heartbeatProbeIds = [
  TRACE_PROBES.queue,
  TRACE_PROBES['ts-routing'],
  TRACE_PROBES['native-cpu'],
  TRACE_PROBES.present,
];

const heartbeatProbeInventory = heartbeatProbeIds.map((probeId) => ({
  probeId,
  state: 'supported',
  trusted: true,
}));

const completeCompatibilityInventories = {
  recordKinds: Object.keys(TRACE_RECORD_KINDS),
  actions: Object.keys(TRACE_ACTIONS),
  subjects: Object.keys(TRACE_SUBJECTS),
  reasons: Object.keys(TRACE_REASONS),
};

function qualificationStart(
  enabledProbes: readonly number[] = heartbeatProbeIds,
): Readonly<Record<string, unknown>> {
  return {
    v: 2,
    kind: 'session-start',
    sessionId: 'health-session',
    seq: 0,
    producerId: 4,
    producerSeq: 2,
    startedAtUnixMs: 1,
    platform: 'native',
    build: 'release',
    qualification: {
      enabledProbes,
      probes: heartbeatProbeInventory,
    },
  };
}

function finding(
  result: readonly ProfilerHealthFinding[],
  id: ProfilerHealthFinding['id'],
) {
  return result.find((candidate) => candidate.id === id);
}

describe('analyzeProfilerHealth', () => {
  it('emits only the exact seven profiler-health finding IDs', () => {
    const input = [
      {
        v: 1,
        kind: 'records-dropped',
        sessionId: 'health-session',
        seq: 1,
        timestampMs: 1,
        source: 'pending-queue',
        count: 2,
      },
      v2(1, 1, { siteId: 1 }),
      v2(1, 3, {
        causeRef: { producerId: 9, producerSeq: 9 },
        reason: 'broken-causal-lineage',
        siteId: 6,
      }),
      v2(2, 1, { kind: 'frame-summary', nativeFrameId: 7, siteId: 6 }),
      v2(3, 1, {
        kind: 'incident-start',
        incidentId: 77,
        reason: 'heartbeat-missing',
        siteId: 8,
      }),
      v2(3, 2, {
        kind: 'profiler-health',
        incidentId: 77,
        reason: 'heartbeat-missing',
        siteId: 8,
        count: 0,
        sampleTotal: 0,
      }),
      v2(3, 3, {
        reason: 'sink-degraded',
        count: 1,
        siteId: 9,
      }),
      v2(3, 4, {
        reason: 'unsupported-capability',
        subject: 'gpu',
        siteId: 8,
      }),
      {
        v: 2,
        kind: 'session-start',
        sessionId: 'health-session',
        seq: 0,
        producerId: 4,
        producerSeq: 1,
        startedAtUnixMs: 1,
        platform: 'macos',
        build: 'dev',
      },
      {
        v: 2,
        kind: 'session-stop',
        sessionId: 'health-session',
        seq: 2,
        producerId: 4,
        producerSeq: 2,
        finishedAtUnixMs: 10,
        reactCommitCount: 0,
        renderFrameCount: 1,
        droppedCount: 0,
        persistenceHealth: { degraded: true, rejectedBatches: 1 },
      },
    ];
    const parsed = parseProfileTrace(
      `${input.map(line).join('')}{"v":2,"kind":"partial"`,
    );
    const result = analyzeProfilerHealth(parsed);

    expect(result.map((candidate) => candidate.id)).toEqual([
      'profiler.records-dropped',
      'profiler.sequence-gap',
      'profiler.broken-cause-ref',
      'profiler.sink-degraded',
      'profiler.heartbeat-missing',
      'profiler.unsupported-capability',
      'profiler.interrupted-session',
    ]);
  });

  it('keeps stable ordered unique ref/line evidence without fabricating v1 refs', () => {
    const result = findings([
      {
        v: 1,
        kind: 'records-dropped',
        sessionId: 'health-session',
        seq: 1,
        timestampMs: 1,
        source: 'pending-queue',
        count: 2,
      },
      v2(1, 1, {
        kind: 'records-dropped',
        reason: 'records-dropped',
        scopeId: 9,
        payload: {
          kind: 'records-dropped',
          drops: [{ scopeId: 9, priority: 'health', count: 2 }],
        },
      }),
      v2(1, 2, {
        kind: 'records-dropped',
        reason: 'records-dropped',
        scopeId: 9,
        payload: {
          kind: 'records-dropped',
          drops: [{ scopeId: 9, priority: 'health', count: 3 }],
        },
      }),
    ]);
    const dropped = finding(result, 'profiler.records-dropped');

    expect(dropped).toMatchObject({
      severity: 'warning',
      confidence: 'confirmed',
      incidentId: null,
      evidenceRefs: [
        { producerId: 1, producerSeq: 1 },
        { producerId: 1, producerSeq: 2 },
      ],
      evidenceLines: [1],
      missingEvidence: [],
    });
    expect(dropped?.description).toMatch(/records were dropped/i);
    expect(dropped?.nextAction.length).toBeGreaterThan(0);
  });

  it('uses direct broken-lineage evidence even when no concrete ref exists', () => {
    const result = findings([
      v2(2, 1, {
        kind: 'frame-summary',
        reason: 'broken-causal-lineage',
        nativeFrameId: 1,
        siteId: 6,
      }),
    ]);

    expect(finding(result, 'profiler.broken-cause-ref')).toMatchObject({
      confidence: 'confirmed',
      evidenceRefs: [{ producerId: 2, producerSeq: 1 }],
      missingEvidence: ['concrete-cause-ref'],
      rootSite: { id: 6, key: 'rust.render.frame' },
    });
  });

  it('reports explicit persistence degradation and positive watchdog loss only', () => {
    const result = findings([
      v2(3, 1, {
        kind: 'profiler-health',
        reason: 'heartbeat-missing',
        count: 0,
        sampleTotal: 0,
        siteId: 8,
      }),
      v2(3, 2, {
        kind: 'profiler-health',
        reason: 'heartbeat-missing',
        count: 2,
        sampleTotal: 0,
        siteId: 8,
      }),
      {
        v: 2,
        kind: 'session-stop',
        sessionId: 'health-session',
        seq: 1,
        producerId: 4,
        producerSeq: 1,
        finishedAtUnixMs: 10,
        reactCommitCount: 0,
        renderFrameCount: 0,
        droppedCount: 0,
        persistenceHealth: { degraded: true, rejectedBatches: 1 },
      },
    ]);
    const degraded = finding(result, 'profiler.sink-degraded');

    expect(degraded).toMatchObject({
      confidence: 'confirmed',
      evidenceRefs: [
        { producerId: 3, producerSeq: 2 },
        { producerId: 4, producerSeq: 1 },
      ],
    });
  });

  it('grades explicit heartbeat evidence and never infers it from timestamp gaps', () => {
    const high = findings([
      v2(2, 1, { kind: 'frame-summary', nativeFrameId: 7, siteId: 6 }),
      v2(3, 1, {
        kind: 'incident-start',
        incidentId: 10,
        reason: 'heartbeat-missing',
        siteId: 8,
      }),
      v2(3, 2, {
        kind: 'profiler-health',
        incidentId: 10,
        reason: 'heartbeat-missing',
        siteId: 8,
      }),
      v2(3, 3, {
        kind: 'incident-stop',
        incidentId: 10,
        reason: 'heartbeat-missing',
        siteId: 8,
      }),
    ]);
    const suspected = findings([
      v2(3, 1, {
        kind: 'incident-start',
        incidentId: 11,
        reason: 'heartbeat-missing',
        siteId: 8,
      }),
      v2(3, 2, {
        kind: 'profiler-health',
        incidentId: 11,
        reason: 'heartbeat-missing',
        siteId: 8,
      }),
    ]);
    const unverifiable = findings([
      v2(3, 1, {
        kind: 'incident-start',
        incidentId: 12,
        reason: 'heartbeat-missing',
        siteId: 8,
      }),
    ]);
    const timestampsOnly = findings([
      v2(1, 1, { monotonicMs: 1 }),
      v2(1, 2, { monotonicMs: 1_000_000 }),
    ]);

    expect(finding(high, 'profiler.heartbeat-missing')).toMatchObject({
      confidence: 'unverifiable',
      incidentId: 10,
      missingEvidence: [
        'queue-probe',
        'transport-probe',
        'render-probe',
        'present-probe',
      ],
      rootSite: { id: 8, key: 'rust.watchdog.heartbeat-missing' },
    });
    expect(
      high.filter((candidate) => candidate.id === 'profiler.heartbeat-missing'),
    ).toHaveLength(1);
    expect(finding(suspected, 'profiler.heartbeat-missing')).toMatchObject({
      confidence: 'unverifiable',
      missingEvidence: [
        'native-render-pre-window',
        'queue-probe',
        'transport-probe',
        'render-probe',
        'present-probe',
      ],
    });
    expect(finding(unverifiable, 'profiler.heartbeat-missing')).toMatchObject({
      confidence: 'unverifiable',
      missingEvidence: [
        'native-render-pre-window',
        'watchdog-profiler-health',
        'queue-probe',
        'transport-probe',
        'render-probe',
        'present-probe',
      ],
    });
    expect(
      finding(timestampsOnly, 'profiler.heartbeat-missing'),
    ).toBeUndefined();
  });

  it('names a missed event-loop heartbeat without concluding freeze and scopes every missing probe independently', () => {
    const withoutProbeInventory = findings([
      v2(3, 1, {
        kind: 'incident-start',
        incidentId: 13,
        reason: 'heartbeat-missing',
        siteId: 8,
      }),
    ]);
    const withProbeInventory = findings([
      v2(4, 1, {
        kind: 'trace-capabilities',
        subject: 'session',
        siteId: 10,
        sequenceBase: 1,
        ...completeCompatibilityInventories,
        probes: heartbeatProbeInventory,
      }),
      qualificationStart(),
      v2(3, 1, {
        kind: 'incident-start',
        incidentId: 14,
        reason: 'heartbeat-missing',
        siteId: 8,
      }),
    ]);
    const missing = finding(
      withoutProbeInventory,
      'profiler.heartbeat-missing',
    );
    const declared = finding(withProbeInventory, 'profiler.heartbeat-missing');

    expect(missing?.description).toContain('event-loop-heartbeat-missed');
    expect(
      `${missing?.description} ${missing?.nextAction}`.toLowerCase(),
    ).not.toContain('freeze');
    expect(missing?.missingEvidence).toEqual(
      expect.arrayContaining([
        'queue-probe',
        'transport-probe',
        'render-probe',
        'present-probe',
      ]),
    );
    expect(declared?.missingEvidence).not.toEqual(
      expect.arrayContaining([
        'queue-probe',
        'transport-probe',
        'render-probe',
        'present-probe',
      ]),
    );
  });

  it('ignores probe declarations attached to arbitrary same-session records', () => {
    const result = findings([
      v2(2, 1, {
        probes: heartbeatProbeInventory,
        qualification: {
          enabledProbes: heartbeatProbeIds,
          probes: heartbeatProbeInventory,
        },
      }),
      v2(3, 1, {
        kind: 'incident-start',
        incidentId: 16,
        reason: 'heartbeat-missing',
        siteId: 8,
      }),
    ]);

    expect(
      finding(result, 'profiler.heartbeat-missing')?.missingEvidence,
    ).toEqual(
      expect.arrayContaining([
        'queue-probe',
        'transport-probe',
        'render-probe',
        'present-probe',
      ]),
    );
  });

  it('reports a supported but disabled heartbeat probe as missing evidence', () => {
    const result = findings([
      v2(4, 1, {
        kind: 'trace-capabilities',
        subject: 'session',
        siteId: 10,
        sequenceBase: 1,
        ...completeCompatibilityInventories,
        probes: heartbeatProbeInventory,
      }),
      qualificationStart(
        heartbeatProbeIds.filter((probeId) => probeId !== TRACE_PROBES.queue),
      ),
      v2(3, 1, {
        kind: 'incident-start',
        incidentId: 17,
        reason: 'heartbeat-missing',
        siteId: 8,
      }),
    ]);

    expect(
      finding(result, 'profiler.heartbeat-missing')?.missingEvidence,
    ).toEqual(expect.arrayContaining(['queue-probe']));
    expect(
      finding(result, 'profiler.heartbeat-missing')?.missingEvidence,
    ).not.toEqual(
      expect.arrayContaining([
        'transport-probe',
        'render-probe',
        'present-probe',
      ]),
    );
  });

  it('does not borrow heartbeat probe declarations from another session', () => {
    const result = findings([
      v2(4, 1, {
        kind: 'trace-capabilities',
        sessionId: 'other-session',
        subject: 'session',
        siteId: 10,
        sequenceBase: 1,
        ...completeCompatibilityInventories,
        probes: [
          TRACE_PROBES.queue,
          TRACE_PROBES['ts-routing'],
          TRACE_PROBES['native-cpu'],
          TRACE_PROBES.present,
        ].map((probeId) => ({
          probeId,
          state: 'supported',
          trusted: true,
        })),
      }),
      v2(3, 1, {
        kind: 'incident-start',
        incidentId: 15,
        reason: 'heartbeat-missing',
        siteId: 8,
      }),
    ]);

    expect(
      finding(result, 'profiler.heartbeat-missing')?.missingEvidence,
    ).toEqual(
      expect.arrayContaining([
        'queue-probe',
        'transport-probe',
        'render-probe',
        'present-probe',
      ]),
    );
  });

  it('requires a positive matching incident identity for watchdog health corroboration', () => {
    const missingIdentity = findings([
      v2(2, 1, { kind: 'frame-summary', nativeFrameId: 7, siteId: 6 }),
      v2(3, 1, {
        kind: 'incident-start',
        reason: 'heartbeat-missing',
        siteId: 8,
      }),
      v2(3, 2, {
        kind: 'profiler-health',
        reason: 'heartbeat-missing',
        siteId: 8,
      }),
    ]);
    const mismatchedIdentity = findings([
      v2(2, 1, { kind: 'frame-summary', nativeFrameId: 7, siteId: 6 }),
      v2(3, 1, {
        kind: 'incident-start',
        incidentId: 20,
        reason: 'heartbeat-missing',
        siteId: 8,
      }),
      v2(3, 2, {
        kind: 'profiler-health',
        incidentId: 21,
        reason: 'heartbeat-missing',
        siteId: 8,
      }),
    ]);

    expect(
      finding(missingIdentity, 'profiler.heartbeat-missing'),
    ).toMatchObject({
      confidence: 'unverifiable',
      incidentId: null,
      missingEvidence: [
        'incident-identity',
        'watchdog-profiler-health',
        'queue-probe',
        'transport-probe',
        'render-probe',
        'present-probe',
      ],
      evidenceRefs: [
        { producerId: 3, producerSeq: 1 },
        { producerId: 2, producerSeq: 1 },
      ],
    });
    expect(
      finding(mismatchedIdentity, 'profiler.heartbeat-missing'),
    ).toMatchObject({
      confidence: 'unverifiable',
      incidentId: 20,
      missingEvidence: [
        'watchdog-profiler-health',
        'queue-probe',
        'transport-probe',
        'render-probe',
        'present-probe',
      ],
      evidenceRefs: [
        { producerId: 3, producerSeq: 1 },
        { producerId: 2, producerSeq: 1 },
      ],
    });
  });

  it('coalesces duplicate watchdog starts for one incident with ordered unique evidence', () => {
    const result = findings([
      v2(2, 1, { kind: 'frame-summary', nativeFrameId: 7, siteId: 6 }),
      v2(3, 1, {
        kind: 'incident-start',
        incidentId: 30,
        reason: 'heartbeat-missing',
        siteId: 8,
      }),
      v2(3, 2, {
        kind: 'incident-start',
        incidentId: 30,
        reason: 'heartbeat-missing',
        siteId: 8,
      }),
      v2(3, 3, {
        kind: 'profiler-health',
        incidentId: 30,
        reason: 'heartbeat-missing',
        siteId: 8,
      }),
      v2(3, 4, {
        kind: 'incident-stop',
        incidentId: 30,
        reason: 'heartbeat-missing',
        siteId: 8,
      }),
    ]);
    const heartbeat = result.filter(
      (candidate) => candidate.id === 'profiler.heartbeat-missing',
    );

    expect(heartbeat).toHaveLength(1);
    expect(heartbeat[0]).toMatchObject({
      confidence: 'unverifiable',
      incidentId: 30,
      missingEvidence: [
        'queue-probe',
        'transport-probe',
        'render-probe',
        'present-probe',
      ],
      evidenceRefs: [
        { producerId: 3, producerSeq: 1 },
        { producerId: 3, producerSeq: 2 },
        { producerId: 2, producerSeq: 1 },
        { producerId: 3, producerSeq: 3 },
        { producerId: 3, producerSeq: 4 },
      ],
    });
  });

  it('reports explicit unsupported evidence with generated sites only', () => {
    const result = findings([
      v2(3, 1, {
        kind: 'profiler-health',
        incidentId: 5,
        reason: 'unsupported-capability',
        siteId: 8,
        samples: [
          { subjectId: 7, score: -1 },
          { subjectId: 16, score: -1 },
        ],
      }),
      v2(3, 2, {
        reason: 'unsupported-capability',
        siteId: 999,
      }),
    ]);
    const unsupported = finding(result, 'profiler.unsupported-capability');

    expect(unsupported).toMatchObject({
      confidence: 'confirmed',
      incidentId: null,
      evidenceRefs: [
        { producerId: 3, producerSeq: 1 },
        { producerId: 3, producerSeq: 2 },
      ],
      rootSite: { id: 8 },
      contributingSites: [],
    });
    expect(unsupported?.rootSite?.path.startsWith('/')).toBe(false);
  });

  it('turns only final-fragment interruption into an interruption finding', () => {
    const parsed = parseProfileTrace(
      `${line(v2(1, 1))}{"v":2,"kind":"profiler-health"`,
    );
    const interrupted = finding(
      analyzeProfilerHealth(parsed),
      'profiler.interrupted-session',
    );

    expect(interrupted).toMatchObject({
      confidence: 'confirmed',
      evidenceRefs: [],
      evidenceLines: [2],
      incidentId: null,
    });
  });

  it('matches literal checked-in fixture summaries', () => {
    const mixed = readFileSync(
      join(
        process.cwd(),
        '__tests__/render-core/trace/fixtures/mixed-v1-v2-truncated.ndjson',
      ),
    );
    const heartbeat = readFileSync(
      join(
        process.cwd(),
        '__tests__/render-core/trace/fixtures/native-heartbeat-stall.ndjson',
      ),
    );
    const mixedFindings = analyzeProfilerHealth(parseProfileTrace(mixed));
    const heartbeatFindings = analyzeProfilerHealth(
      parseProfileTrace(heartbeat),
    );
    const summary = (items: readonly ProfilerHealthFinding[]) =>
      items.map(
        ({ id, confidence, incidentId, evidenceRefs, evidenceLines }) => ({
          id,
          confidence,
          incidentId,
          evidenceRefs,
          evidenceLines,
        }),
      );

    expect(summary(mixedFindings)).toEqual([
      {
        id: 'profiler.records-dropped',
        confidence: 'confirmed',
        incidentId: null,
        evidenceRefs: [],
        evidenceLines: [11],
      },
      {
        id: 'profiler.sequence-gap',
        confidence: 'confirmed',
        incidentId: null,
        evidenceRefs: [{ producerId: 1, producerSeq: 3 }],
        evidenceLines: [],
      },
      {
        id: 'profiler.sequence-gap',
        confidence: 'confirmed',
        incidentId: null,
        evidenceRefs: [{ producerId: 2, producerSeq: 3 }],
        evidenceLines: [],
      },
      {
        id: 'profiler.broken-cause-ref',
        confidence: 'confirmed',
        incidentId: null,
        evidenceRefs: [{ producerId: 2, producerSeq: 3 }],
        evidenceLines: [],
      },
      {
        id: 'profiler.interrupted-session',
        confidence: 'confirmed',
        incidentId: null,
        evidenceRefs: [],
        evidenceLines: [12],
      },
    ]);
    expect(summary(heartbeatFindings)).toEqual([
      {
        id: 'profiler.heartbeat-missing',
        confidence: 'unverifiable',
        incidentId: 77,
        evidenceRefs: [
          { producerId: 3, producerSeq: 1 },
          { producerId: 2, producerSeq: 2 },
          { producerId: 3, producerSeq: 2 },
          { producerId: 3, producerSeq: 3 },
        ],
        evidenceLines: [],
      },
      {
        id: 'profiler.unsupported-capability',
        confidence: 'confirmed',
        incidentId: 77,
        evidenceRefs: [{ producerId: 3, producerSeq: 2 }],
        evidenceLines: [],
      },
    ]);
  });
});
