import fc from 'fast-check';
import { describe, expect, expectTypeOf, it } from 'vitest';

import {
  CanvasTraceRecorder,
  type TraceRecordInput,
} from '../../../src/render-core/trace/CanvasTraceRecorder';
import {
  decodeTraceMetricId,
  decodeTraceProducerId,
  decodeTraceProducerSeq,
  decodeTraceScopeId,
  decodeTraceSubjectSampleId,
  makeTraceRef,
  type TraceSubject,
  type TraceSubjectSampleV2,
  type TraceProducerSeq,
  type TraceLossSummaryV2,
  type TraceRecordV2,
} from '../../../src/render-core/trace/traceTypes';

const MIB = 1024 * 1024;
const SIZE_METRIC_ID = decodeTraceMetricId(1);
const TEST_SCOPE_ID = decodeTraceScopeId(100);

function requestedEncodedBytes(record: TraceRecordV2): number {
  if (record.payload.kind === 'records-dropped') return 10;
  if (record.payload.kind === 'incident-trigger') return 1;
  if (record.payload.kind !== 'metrics') return 32;
  for (const fact of record.payload.facts) {
    if (fact.kind === 'number' && fact.metricId === SIZE_METRIC_ID) {
      return fact.value;
    }
  }
  return 32;
}

function createHarness(options: { readonly lightMaxBytes?: number } = {}) {
  let now = 0;
  const recorder = new CanvasTraceRecorder({
    producerId: decodeTraceProducerId(1),
    nowMonotonicMs: () => now,
    encodeRecord: (record) => new Uint8Array(requestedEncodedBytes(record)),
    ...(options.lightMaxBytes === undefined
      ? {}
      : { lightMaxBytes: options.lightMaxBytes }),
  });
  return {
    recorder,
    advance(milliseconds: number) {
      now += milliseconds;
    },
  };
}

function input(
  kind: TraceRecordInput['kind'],
  priority: TraceRecordInput['priority'],
  encodedBytes = 32,
): TraceRecordInput {
  return {
    kind,
    priority,
    scopeId: TEST_SCOPE_ID,
    facts: [{ kind: 'number', metricId: SIZE_METRIC_ID, value: encodedBytes }],
  };
}

function evidenceRecords(records: readonly TraceRecordV2[]) {
  return records.filter(
    (record) =>
      record.kind !== 'trace-capabilities' && record.kind !== 'session-stop',
  );
}

describe('CanvasTraceRecorder', () => {
  it('exposes capability and terminal records as a discriminated envelope union', () => {
    const assertDiscriminated = (record: TraceRecordV2): void => {
      if (record.kind === 'trace-capabilities') {
        const subjects: readonly TraceSubject[] = record.subjects;
        const sequenceBase: TraceProducerSeq = record.sequenceBase;
        void subjects;
        void sequenceBase;
        expectTypeOf(record.subjects).toEqualTypeOf<readonly TraceSubject[]>();
        expectTypeOf(record.sequenceBase).toEqualTypeOf<TraceProducerSeq>();
        return;
      }
      if (record.kind === 'session-stop') {
        const losses: readonly TraceLossSummaryV2[] = record.losses;
        void losses;
        expectTypeOf(record.losses).toEqualTypeOf<
          readonly TraceLossSummaryV2[]
        >();
        return;
      }
      expectTypeOf(record.subjects).toEqualTypeOf<
        readonly TraceSubjectSampleV2[] | undefined
      >();
    };

    const { recorder } = createHarness();
    recorder.startLight({ sessionId: 'discriminated-envelope' });
    recorder.record(input('frame-summary', 'performance'));
    for (const record of recorder.stop().records) assertDiscriminated(record);
  });

  it('includes the mandatory capability encoding in retained byte health', () => {
    const capabilityBytes = 73;
    const recorder = new CanvasTraceRecorder({
      producerId: decodeTraceProducerId(1),
      nowMonotonicMs: () => 1,
      encodeRecord: (record) =>
        new Uint8Array(
          record.kind === 'trace-capabilities' ? capabilityBytes : 11,
        ),
    });

    recorder.startLight({ sessionId: 'session-capability-bytes' });

    expect(recorder.snapshotHealth()).toMatchObject({
      lightRetainedRecords: 1,
      lightRetainedBytes: capabilityBytes,
    });
  });

  it('advertises the restored producer sequence base before any performance record', () => {
    // This catches assuming every producer starts at one or allowing the first
    // admitted performance record to precede the producer capability.
    const recorder = new CanvasTraceRecorder({
      producerId: decodeTraceProducerId(2),
      nowMonotonicMs: () => 7,
      encodeRecord: () => new Uint8Array(32),
      ...({
        initialProducerSeq: decodeTraceProducerSeq(41),
      } as Record<string, unknown>),
    });

    recorder.startLight({ sessionId: 'session-restored-base' });
    recorder.record(input('frame-summary', 'performance'));
    const drain = recorder.stop();

    expect(drain.records[0]).toMatchObject({
      kind: 'trace-capabilities',
      producerId: 2,
      producerSeq: 41,
      sequenceBase: 41,
    });
    expect(drain.records[1]).toMatchObject({
      kind: 'frame-summary',
      producerSeq: 42,
    });
  });

  it('carries an immediately unwriteable drop-health delta to the terminal ledger', () => {
    // This catches advancing reported before the matching health record is
    // admitted, or dropping the pending delta when stop follows immediately.
    const { recorder } = createHarness({ lightMaxBytes: 40 });
    recorder.startLight({ sessionId: 'session-failed-drop-health' });
    recorder.record(input('profiler-health', 'health', 40));
    expect(recorder.record(input('canvas-event', 'performance', 1))).toBeNull();

    const drain = recorder.stop();

    expect(
      (drain as unknown as { sessionStop: { losses: unknown } }).sessionStop
        .losses,
    ).toEqual([{ source: 'ts-pending-queue', count: 2, reported: 0 }]);
  });

  it('snapshots admitted records incrementally and resets the latest causal view per session', () => {
    // This catches a heartbeat cursor that mutates the recorder, duplicates
    // already-persisted records, or leaks the previous session's last ref.
    const { recorder } = createHarness();
    recorder.startLight({
      sessionId: 'session-cursor-a',
      sceneRevision: 10,
      viewportRevision: 11,
    });
    recorder.record({
      kind: 'trace-context',
      priority: 'health',
      scopeId: TEST_SCOPE_ID,
      inputSeq: 12,
      gestureSeq: 13,
    });
    recorder.record({
      kind: 'profiler-health',
      priority: 'health',
      scopeId: TEST_SCOPE_ID,
      scenarioStepSeq: 14,
    });

    const first = recorder.snapshotSince(0);
    expect(first.records.map((record) => record.producerSeq)).toEqual([1, 2, 3]);
    expect(first.cursor).toBe(3);
    expect(first.latest).toEqual({
      ref: { producerId: 1, producerSeq: 3 },
      context: {
        sceneRevision: 10,
        viewportRevision: 11,
        scenarioStepSeq: 14,
      },
    });
    expect(recorder.snapshotSince(first.cursor)).toEqual({
      cursor: 3,
      records: [],
      latest: first.latest,
    });
    expect(recorder.snapshotSince(0).records).toHaveLength(3);

    recorder.stop();
    recorder.startLight({ sessionId: 'session-cursor-b' });
    recorder.record({
      kind: 'trace-capabilities',
      priority: 'health',
      scopeId: TEST_SCOPE_ID,
    });
    expect(recorder.snapshotSince(0)).toMatchObject({
      cursor: 1,
      records: [{ producerSeq: 1, sessionId: 'session-cursor-b' }],
      latest: {
        ref: { producerId: 1, producerSeq: 1 },
        context: {},
      },
    });
  });

  it('OFF returns null without encoding or retaining records', () => {
    const recorder = new CanvasTraceRecorder({
      producerId: decodeTraceProducerId(1),
      nowMonotonicMs: () => 0,
      encodeRecord: () => {
        throw new Error('OFF must not encode');
      },
    });

    expect(recorder.mode()).toBe('off');
    expect(recorder.record(input('canvas-event', 'performance'))).toBeNull();
    expect(recorder.trigger({ source: 'manual', reason: 'manual' })).toBeNull();
    expect(recorder.stop().records).toEqual([]);
  });

  it('LIGHT admits records and allocates producer sequences only after admission', () => {
    const { recorder } = createHarness({ lightMaxBytes: 100 });
    recorder.startLight({ sessionId: 'session-a' });

    const first = recorder.record(input('profiler-health', 'health', 80));
    const rejected = recorder.record(input('canvas-event', 'performance', 30));
    const afterDrop = recorder.record(input('profiler-health', 'health', 5));
    const drain = recorder.stop();

    expect(first?.producerSeq).toBe(2);
    expect(rejected).toBeNull();
    expect(afterDrop?.producerSeq).toBe(4);
    expect(
      evidenceRecords(drain.records).map((record) => [
        record.kind,
        record.producerSeq,
      ]),
    ).toEqual([
      ['profiler-health', 2],
      ['records-dropped', 3],
      ['profiler-health', 4],
    ]);
    expect(evidenceRecords(drain.records)[1]?.payload).toMatchObject({
      kind: 'records-dropped',
      drops: [{ count: 1, priority: 'performance', scopeId: TEST_SCOPE_ID }],
    });
  });

  it('counts and emits identical scoped drops before and after a completed incident', () => {
    const { recorder, advance } = createHarness({ lightMaxBytes: 40 });
    recorder.startLight({ sessionId: 'session-repeated-drop' });

    recorder.record(input('profiler-health', 'health', 40));
    expect(recorder.record(input('canvas-event', 'performance', 1))).toBeNull();
    advance(2_001);
    recorder.record(input('profiler-health', 'health', 20));

    recorder.trigger({ source: 'manual', reason: 'manual' });
    advance(1_000);
    expect(recorder.mode()).toBe('light');

    recorder.record(input('profiler-health', 'health', 40));
    expect(recorder.record(input('canvas-event', 'performance', 1))).toBeNull();
    advance(2_001);
    recorder.record(input('profiler-health', 'health', 5));

    const drain = recorder.stop();
    const dropRecords = drain.records.filter(
      (record) => record.kind === 'records-dropped',
    );
    expect(dropRecords).toHaveLength(2);
    expect(dropRecords.map((record) => record.payload)).toEqual([
      {
        kind: 'records-dropped',
        drops: [{ count: 1, priority: 'performance', scopeId: TEST_SCOPE_ID }],
      },
      {
        kind: 'records-dropped',
        drops: [{ count: 1, priority: 'performance', scopeId: TEST_SCOPE_ID }],
      },
    ]);
    expect(drain.health.dropped).toEqual({ performance: 2 });
  });

  it.each(['manual', 'automatic'] as const)(
    '%s trigger promotes the rolling LIGHT pre-window into one DEEP incident',
    (source) => {
      const { recorder } = createHarness();
      recorder.startLight({ sessionId: `session-${source}` });
      recorder.record(input('frame-summary', 'performance'));

      const incidentId = recorder.trigger({ source, reason: 'manual' });
      const deepRef = recorder.record(input('canvas-event', 'performance'));
      const drain = recorder.stop();

      expect(incidentId).not.toBeNull();
      expect(recorder.mode()).toBe('off');
      expect(deepRef).not.toBeNull();
      const evidence = evidenceRecords(drain.records);
      expect(evidence.map((record) => record.kind)).toEqual([
        'frame-summary',
        'incident-start',
        'canvas-event',
      ]);
      expect(
        evidence.slice(1).every((record) => record.mode === 'deep'),
      ).toBe(true);
      expect(
        evidence
          .slice(1)
          .every((record) => record.incidentId === incidentId),
      ).toBe(true);
    },
  );

  it('captures for one second after a trigger', () => {
    const { recorder, advance } = createHarness();
    recorder.startLight({ sessionId: 'session-window' });
    recorder.trigger({ source: 'manual', reason: 'manual' });

    advance(999);
    expect(recorder.mode()).toBe('deep');
    advance(1);
    expect(recorder.mode()).toBe('light');
  });

  it('repeated triggers extend the incident but never beyond five seconds total', () => {
    const { recorder, advance } = createHarness();
    recorder.startLight({ sessionId: 'session-extension' });
    const incidentId = recorder.trigger({
      source: 'automatic',
      reason: 'deadline-miss',
    });

    for (let elapsed = 900; elapsed <= 4_500; elapsed += 900) {
      advance(900);
      expect(
        recorder.trigger({ source: 'automatic', reason: 'deadline-miss' }),
      ).toBe(incidentId);
    }
    advance(499);
    expect(recorder.mode()).toBe('deep');
    advance(1);
    expect(recorder.mode()).toBe('light');
  });

  it('caps persisted incident detail at exactly 32 MiB and reports the rejected detail', () => {
    const { recorder } = createHarness();
    recorder.startLight({ sessionId: 'session-cap' });
    recorder.trigger({ source: 'manual', reason: 'manual' });

    expect(
      recorder.record(input('canvas-event', 'performance', 32 * MIB - 1)),
    ).not.toBeNull();
    expect(
      recorder.record(input('frame-summary', 'performance', 1)),
    ).toBeNull();

    expect(recorder.snapshotHealth()).toMatchObject({
      dropped: { performance: 1 },
      incidentBytes: 32 * MIB,
    });
  });

  it('admits a deterministic top eight subjects by score then numeric ID', () => {
    const { recorder } = createHarness();
    recorder.startLight({ sessionId: 'session-top-eight' });
    recorder.record({
      kind: 'frame-summary',
      priority: 'performance',
      scopeId: TEST_SCOPE_ID,
      subjects: [
        { subjectId: decodeTraceSubjectSampleId(26), score: 7 },
        { subjectId: decodeTraceSubjectSampleId(1), score: 7 },
        { subjectId: decodeTraceSubjectSampleId(2), score: 10 },
        { subjectId: decodeTraceSubjectSampleId(3), score: 9 },
        { subjectId: decodeTraceSubjectSampleId(4), score: 8 },
        { subjectId: decodeTraceSubjectSampleId(5), score: 6 },
        { subjectId: decodeTraceSubjectSampleId(6), score: 5 },
        { subjectId: decodeTraceSubjectSampleId(7), score: 4 },
        { subjectId: decodeTraceSubjectSampleId(8), score: 3 },
        { subjectId: decodeTraceSubjectSampleId(9), score: 2 },
      ],
    });

    expect(
      evidenceRecords(recorder.stop().records)[0]?.subjects?.map(
        (subject) => subject.subjectId,
      ),
    ).toEqual([2, 3, 4, 1, 26, 5, 6, 7]);
  });

  it('rejects arbitrary or unsafe public facts before invoking the encoder', () => {
    const cyclic: { self?: unknown } = {};
    cyclic.self = cyclic;
    const invalidInputs: readonly unknown[] = [
      {
        kind: 'canvas-event',
        priority: 'performance',
        scopeId: 1,
        payload: { text: 'private document text' },
      },
      {
        kind: 'canvas-event',
        priority: 'performance',
        scopeId: 1,
        facts: [
          {
            kind: 'number',
            metricId: 1,
            value: '/Users/person/private.crystal',
          },
        ],
      },
      {
        kind: 'canvas-event',
        priority: 'performance',
        scopeId: 1,
        facts: [
          { kind: 'number', metricId: 1, value: new Uint8Array([1, 2, 3]) },
        ],
      },
      {
        kind: 'canvas-event',
        priority: 'performance',
        scopeId: 1,
        facts: [
          { kind: 'number', metricId: 1, value: { fontBytes: [1, 2, 3] } },
        ],
      },
      {
        kind: 'canvas-event',
        priority: 'performance',
        scopeId: 1,
        facts: [
          {
            kind: 'number',
            metricId: 1,
            value: { imageBytes: new Uint8Array([4, 5, 6]) },
          },
        ],
      },
      {
        kind: 'canvas-event',
        priority: 'performance',
        scopeId: 1,
        facts: [{ kind: 'number', metricId: 1, value: cyclic }],
      },
      {
        kind: 'canvas-event',
        priority: 'performance',
        scopeId: 1,
        facts: [{ kind: 'number', metricId: 1, value: Number.NaN }],
      },
      {
        kind: 'canvas-event',
        priority: 'performance',
        scopeId: 1,
        facts: [
          { kind: 'number', metricId: 1, value: Number.POSITIVE_INFINITY },
        ],
      },
      {
        kind: 'canvas-event',
        priority: 'performance',
        scopeId: 1,
        document: { title: 'private title' },
      },
    ];

    for (const candidate of invalidInputs) {
      const recorder = new CanvasTraceRecorder({
        producerId: decodeTraceProducerId(1),
        nowMonotonicMs: () => 0,
        encodeRecord: (record) => {
          if (record.kind === 'trace-capabilities') return new Uint8Array(1);
          throw new Error('encoder invoked before public input validation');
        },
      });
      recorder.startLight({ sessionId: 'session-privacy' });
      expect(() => recorder.record(candidate as TraceRecordInput)).toThrow(
        /trace record input|metric fact|finite safe|finite number/,
      );
    }
  });

  it('rejects non-closed trace refs from metric facts and causeRef before invoking the encoder', () => {
    const cyclicRef: Record<PropertyKey, unknown> = {
      producerId: 1,
      producerSeq: 2,
    };
    cyclicRef.self = cyclicRef;
    const nullPrototypeRef = Object.assign(Object.create(null), {
      producerId: 1,
      producerSeq: 2,
    });
    const pathRef = {
      producerId: 1,
      producerSeq: 2,
      secret: '/Users/person/private.crystal',
    };
    const nonEnumerableRef = { producerId: 1, producerSeq: 2 };
    Object.defineProperty(nonEnumerableRef, 'secret', {
      value: '/Users/person/private.crystal',
    });
    const symbolRef = { producerId: 1, producerSeq: 2 };
    Object.defineProperty(symbolRef, Symbol('secret'), {
      value: '/Users/person/private.crystal',
      enumerable: true,
    });

    const invalidRefs: readonly unknown[] = [
      cyclicRef,
      nullPrototypeRef,
      pathRef,
      nonEnumerableRef,
      symbolRef,
    ];
    const publicInputs = invalidRefs.flatMap((ref) => [
      {
        kind: 'canvas-event',
        priority: 'performance',
        scopeId: 1,
        facts: [{ kind: 'ref', metricId: 1, value: ref }],
      },
      {
        kind: 'canvas-event',
        priority: 'performance',
        scopeId: 1,
        causeRef: ref,
      },
    ]);

    for (const candidate of publicInputs) {
      let encoderInvoked = false;
      const recorder = new CanvasTraceRecorder({
        producerId: decodeTraceProducerId(1),
        nowMonotonicMs: () => 0,
        encodeRecord: () => {
          encoderInvoked = true;
          return new Uint8Array(1);
        },
      });
      recorder.startLight({ sessionId: 'session-ref-privacy' });
      encoderInvoked = false;
      expect(() =>
        recorder.record(candidate as unknown as TraceRecordInput),
      ).toThrow(/trace ref/);
      expect(encoderInvoked).toBe(false);
    }
  });

  it('rejects sparse or extended public arrays before invoking the encoder', () => {
    const sparseFacts = new Array(1);
    const sparseSubjects = new Array(1);
    const sparseNodeIds = new Array(1);
    const namedFacts: unknown[] = [{ kind: 'number', metricId: 1, value: 1 }];
    Object.defineProperty(namedFacts, 'secret', {
      value: '/Users/person/private.crystal',
      enumerable: true,
    });
    const symbolSubjects: unknown[] = [{ subjectId: 1, score: 1 }];
    Object.defineProperty(symbolSubjects, Symbol('secret'), {
      value: '/Users/person/private.crystal',
      enumerable: true,
    });
    const nonEnumerableNodeIds: unknown[] = ['node-1'];
    Object.defineProperty(nonEnumerableNodeIds, 'secret', {
      value: '/Users/person/private.crystal',
    });

    const invalidArrays = [
      ['facts', sparseFacts],
      ['subjects', sparseSubjects],
      ['nodeIds', sparseNodeIds],
      ['facts', namedFacts],
      ['subjects', symbolSubjects],
      ['nodeIds', nonEnumerableNodeIds],
    ] as const;

    for (const [field, value] of invalidArrays) {
      let encoderInvoked = false;
      const recorder = new CanvasTraceRecorder({
        producerId: decodeTraceProducerId(1),
        nowMonotonicMs: () => 0,
        encodeRecord: () => {
          encoderInvoked = true;
          return new Uint8Array(1);
        },
      });
      recorder.startLight({ sessionId: 'session-array-privacy' });
      encoderInvoked = false;
      expect(() =>
        recorder.record({
          kind: 'canvas-event',
          priority: 'performance',
          scopeId: TEST_SCOPE_ID,
          [field]: value,
        } as unknown as TraceRecordInput),
      ).toThrow(/array/);
      expect(encoderInvoked).toBe(false);
    }
  });

  it('accepts an ordinary trace ref and dense closed public arrays', () => {
    const { recorder } = createHarness();
    const causeRef = makeTraceRef(7, 8);
    recorder.startLight({ sessionId: 'session-closed-inputs' });

    expect(
      recorder.record({
        kind: 'canvas-event',
        priority: 'performance',
        scopeId: TEST_SCOPE_ID,
        causeRef,
        facts: [
          { kind: 'number', metricId: SIZE_METRIC_ID, value: 12 },
          { kind: 'ref', metricId: decodeTraceMetricId(2), value: causeRef },
        ],
        subjects: [
          {
            subjectId: decodeTraceSubjectSampleId(3),
            score: 4,
            nodeIds: ['node-2', 'node-1'],
          },
        ],
        nodeIds: ['node-2', 'node-1'],
      }),
    ).not.toBeNull();

    const record = evidenceRecords(recorder.stop().records)[0];
    expect(record?.causeRef).toEqual(causeRef);
    expect(record?.payload).toMatchObject({
      kind: 'metrics',
      facts: [
        { kind: 'number', value: 12 },
        { kind: 'ref', value: causeRef },
      ],
    });
    expect(record?.subjects?.[0]?.nodeSample?.ids).toEqual([
      'node-1',
      'node-2',
    ]);
    expect(record?.nodeSample?.ids).toEqual(['node-1', 'node-2']);
  });

  it('compile-time: arbitrary payloads and unsafe metric facts are outside the public seam', () => {
    const { recorder } = createHarness();
    recorder.startLight({ sessionId: 'session-compile-contract' });

    const assertCompileContract = () => {
      recorder.record({
        kind: 'canvas-event',
        priority: 'performance',
        scopeId: TEST_SCOPE_ID,
        // @ts-expect-error Public instrumentation cannot provide arbitrary payload objects.
        payload: { text: 'private document text' },
      });
      recorder.record({
        kind: 'canvas-event',
        priority: 'performance',
        scopeId: TEST_SCOPE_ID,
        facts: [
          {
            kind: 'number',
            metricId: SIZE_METRIC_ID,
            // @ts-expect-error Metric facts do not accept string values or paths.
            value: '/Users/person/private.crystal',
          },
          {
            kind: 'number',
            metricId: SIZE_METRIC_ID,
            // @ts-expect-error Metric facts do not accept bytes.
            value: new Uint8Array([1]),
          },
          {
            kind: 'number',
            metricId: SIZE_METRIC_ID,
            // @ts-expect-error Metric facts do not accept nested document objects.
            value: { title: 'private' },
          },
          {
            kind: 'number',
            metricId: SIZE_METRIC_ID,
            // @ts-expect-error Metric facts do not accept nested image bytes.
            value: { imageBytes: new Uint8Array([1]) },
          },
        ],
      });
    };
    void assertCompileContract;

    expect(evidenceRecords(recorder.stop().records)).toEqual([]);
  });

  it.each([
    [
      'metric facts',
      {
        kind: 'canvas-event',
        priority: 'performance',
        scopeId: 1,
        facts: Array.from({ length: 33 }, (_, metricId) => ({
          kind: 'number',
          metricId,
          value: metricId,
        })),
      },
      /at most/,
    ],
    [
      'subjects',
      {
        kind: 'canvas-event',
        priority: 'performance',
        scopeId: 1,
        subjects: Array.from({ length: 65 }, (_, index) => ({
          subjectId: index,
          score: index,
        })),
      },
      /at most/,
    ],
    [
      'node IDs',
      {
        kind: 'canvas-event',
        priority: 'performance',
        scopeId: 1,
        nodeIds: Array.from({ length: 257 }, (_, index) => `node-${index}`),
      },
      /at most/,
    ],
    [
      'node ID characters',
      {
        kind: 'canvas-event',
        priority: 'performance',
        scopeId: 1,
        nodeIds: ['x'.repeat(129)],
      },
      /node ID.*characters/,
    ],
    [
      'node ID encoded bytes',
      {
        kind: 'canvas-event',
        priority: 'performance',
        scopeId: 1,
        nodeIds: ['€'.repeat(100)],
      },
      /node ID.*encoded bytes/,
    ],
  ] as const)(
    'rejects oversized %s before invoking the encoder',
    (_label, candidate, error) => {
      const recorder = new CanvasTraceRecorder({
        producerId: decodeTraceProducerId(1),
        nowMonotonicMs: () => 0,
        encodeRecord: (record) => {
          if (record.kind === 'trace-capabilities') return new Uint8Array(1);
          throw new Error('encoder invoked before bounded input validation');
        },
      });
      recorder.startLight({ sessionId: 'session-bounds' });

      expect(() =>
        recorder.record(candidate as unknown as TraceRecordInput),
      ).toThrow(error);
    },
  );

  it('property: bounded subject admission is deterministic by score then numeric ID', () => {
    const subject = fc.record({
      subjectId: fc.integer({ min: 0, max: 1_000 }),
      score: fc.integer({ min: -1_000, max: 1_000 }),
    });

    fc.assert(
      fc.property(
        fc
          .uniqueArray(subject, {
            selector: (value) => value.subjectId,
            maxLength: 64,
          })
          .map((subjects) =>
            subjects.map((value) => ({
              subjectId: decodeTraceSubjectSampleId(value.subjectId),
              score: value.score,
            })),
          ),
        (subjects) => {
          const { recorder } = createHarness();
          recorder.startLight({ sessionId: 'session-subject-property' });
          recorder.record({
            kind: 'frame-summary',
            priority: 'performance',
            scopeId: TEST_SCOPE_ID,
            subjects,
          });

          const admitted =
            evidenceRecords(recorder.stop().records)[0]?.subjects ?? [];
          const expected = [...subjects]
            .sort(
              (left, right) =>
                right.score - left.score || left.subjectId - right.subjectId,
            )
            .slice(0, 8);
          expect(
            admitted.map((value) => ({
              subjectId: value.subjectId,
              score: value.score,
            })),
          ).toEqual(expected);
        },
      ),
      { numRuns: 100 },
    );
  });

  it('bounds node samples to 16 IDs with the unique total and an order-stable digest', () => {
    const ids = Array.from(
      { length: 20 },
      (_, index) => `node-${String(index).padStart(2, '0')}`,
    );
    const forwardHarness = createHarness();
    forwardHarness.recorder.startLight({ sessionId: 'session-nodes-forward' });
    forwardHarness.recorder.record({
      kind: 'canvas-event',
      priority: 'performance',
      scopeId: TEST_SCOPE_ID,
      nodeIds: [...ids, ids[0]!],
    });
    const forward = evidenceRecords(
      forwardHarness.recorder.stop().records,
    )[0]?.nodeSample;
    const reverseHarness = createHarness();
    reverseHarness.recorder.startLight({ sessionId: 'session-nodes-reverse' });
    reverseHarness.recorder.record({
      kind: 'canvas-event',
      priority: 'performance',
      scopeId: TEST_SCOPE_ID,
      nodeIds: [...ids].reverse(),
    });
    const reversed = evidenceRecords(
      reverseHarness.recorder.stop().records,
    )[0]?.nodeSample;

    expect(forward?.ids).toHaveLength(16);
    expect(forward?.total).toBe(20);
    expect(forward?.ids).toEqual(ids.slice(0, 16));
    expect(forward?.digest).toMatch(/^fnv1a32:[0-9a-f]{8}$/);
    expect(reversed?.digest).toBe(forward?.digest);
  });
});
