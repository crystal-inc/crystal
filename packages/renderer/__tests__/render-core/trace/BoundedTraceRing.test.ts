import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  BoundedTraceRing,
  type TraceRingPriority,
} from '../../../src/render-core/trace/BoundedTraceRing';
import {
  decodeTraceIncidentId,
  decodeTraceMetricId,
  decodeTraceProducerId,
  decodeTraceProducerSeq,
  decodeTraceRef,
  decodeTraceScopeId,
  decodeTraceSiteId,
  decodeTraceSubjectSampleId,
  makeTraceRef,
} from '../../../src/render-core/trace/traceTypes';

interface TestRecord {
  readonly id: number;
  readonly priority: TraceRingPriority;
  readonly bytes: number;
  readonly admittedAtMs: number;
}

function entry(
  id: number,
  priority: TraceRingPriority,
  bytes: number,
  admittedAtMs = 0,
) {
  return {
    record: { id, priority, bytes, admittedAtMs },
    priority,
    encodedBytes: bytes,
  } as const;
}

describe('BoundedTraceRing', () => {
  it('rejects non-finite, unsafe, fractional, and negative trace identities', () => {
    const invalidValues = [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      -1,
      0.5,
      2 ** 53,
    ];
    const decoders = [
      decodeTraceProducerId,
      decodeTraceProducerSeq,
      decodeTraceSiteId,
      decodeTraceIncidentId,
      decodeTraceMetricId,
      decodeTraceScopeId,
      decodeTraceSubjectSampleId,
    ];

    for (const decoder of decoders) {
      expect(decoder(0)).toBe(0);
      expect(decoder(Number.MAX_SAFE_INTEGER)).toBe(Number.MAX_SAFE_INTEGER);
      for (const value of invalidValues)
        expect(() => decoder(value)).toThrow(/safe/);
    }
    for (const value of invalidValues) {
      expect(() => makeTraceRef(value, 0)).toThrow(/safe/);
      expect(() => makeTraceRef(0, value)).toThrow(/safe/);
      expect(() =>
        decodeTraceRef({ producerId: value, producerSeq: 0 }),
      ).toThrow(/safe/);
      expect(() =>
        decodeTraceRef({ producerId: 0, producerSeq: value }),
      ).toThrow(/safe/);
    }
  });

  it('expires records older than the rolling window without reporting a drop', () => {
    let now = 0;
    const ring = new BoundedTraceRing<TestRecord>({
      maxAgeMs: 2_000,
      maxBytes: 128,
      now: () => now,
    });

    expect(ring.push(entry(1, 'performance', 64))).toBe(true);
    now = 2_000;
    expect(ring.snapshot().records.map((record) => record.id)).toEqual([1]);

    now = 2_001;
    expect(ring.snapshot()).toEqual({ records: [], dropped: {} });
  });

  it('evicts the oldest lower-priority lane first and reports exact byte-pressure drops', () => {
    const ring = new BoundedTraceRing<TestRecord>({
      maxAgeMs: 2_000,
      maxBytes: 128,
      now: () => 0,
    });

    expect(ring.push(entry(1, 'performance', 80))).toBe(true);
    expect(ring.push(entry(2, 'health', 80))).toBe(true);

    expect(ring.snapshot()).toEqual({
      records: [{ id: 2, priority: 'health', bytes: 80, admittedAtMs: 0 }],
      dropped: { performance: 1 },
    });
  });

  it('rejects an incoming record when only equal or higher priority records remain', () => {
    const ring = new BoundedTraceRing<TestRecord>({
      maxAgeMs: 2_000,
      maxBytes: 100,
      now: () => 0,
    });

    expect(ring.push(entry(1, 'correctness', 60))).toBe(true);
    expect(ring.push(entry(2, 'performance', 50))).toBe(false);
    expect(ring.push(entry(3, 'correctness', 50))).toBe(false);

    expect(ring.snapshot()).toEqual({
      records: [{ id: 1, priority: 'correctness', bytes: 60, admittedAtMs: 0 }],
      dropped: { performance: 1, correctness: 1 },
    });
  });

  it('property: randomized pushes and time advances match the bounded priority model', () => {
    type Operation =
      | { readonly kind: 'advance'; readonly milliseconds: number }
      | {
          readonly kind: 'push';
          readonly priority: TraceRingPriority;
          readonly bytes: number;
        };

    const operation: fc.Arbitrary<Operation> = fc.oneof(
      fc.record({
        kind: fc.constant('advance' as const),
        milliseconds: fc.integer({ min: 0, max: 60 }),
      }),
      fc.record({
        kind: fc.constant('push' as const),
        priority: fc.constantFrom<TraceRingPriority>(
          'performance',
          'correctness',
          'health',
        ),
        bytes: fc.integer({ min: 1, max: 140 }),
      }),
    );

    fc.assert(
      fc.property(
        fc.array(operation, { minLength: 1, maxLength: 40 }),
        (operations) => {
          const maxAgeMs = 80;
          const maxBytes = 100;
          let now = 0;
          let nextId = 1;
          const ring = new BoundedTraceRing<TestRecord>({
            maxAgeMs,
            maxBytes,
            now: () => now,
          });
          const model: TestRecord[] = [];
          const dropped: Partial<Record<TraceRingPriority, number>> = {};
          const laneOrder: readonly TraceRingPriority[] = [
            'performance',
            'correctness',
            'health',
          ];

          const incrementDrop = (priority: TraceRingPriority) => {
            dropped[priority] = (dropped[priority] ?? 0) + 1;
          };
          const expireModel = () => {
            const cutoff = now - maxAgeMs;
            for (let index = model.length - 1; index >= 0; index -= 1) {
              if (model[index]!.admittedAtMs < cutoff) model.splice(index, 1);
            }
          };

          for (const op of operations) {
            if (op.kind === 'advance') {
              now += op.milliseconds;
              expireModel();
            } else {
              expireModel();
              const id = nextId;
              nextId += 1;
              const incoming: TestRecord = {
                id,
                priority: op.priority,
                bytes: op.bytes,
                admittedAtMs: now,
              };
              const incomingRank = laneOrder.indexOf(op.priority);

              while (
                model.reduce((sum, record) => sum + record.bytes, 0) +
                  incoming.bytes >
                maxBytes
              ) {
                let evictionIndex = -1;
                for (let laneRank = 0; laneRank < incomingRank; laneRank += 1) {
                  evictionIndex = model.findIndex(
                    (record) => record.priority === laneOrder[laneRank],
                  );
                  if (evictionIndex !== -1) break;
                }
                if (evictionIndex === -1) break;
                incrementDrop(model[evictionIndex]!.priority);
                model.splice(evictionIndex, 1);
              }

              const expectedAdmission =
                model.reduce((sum, record) => sum + record.bytes, 0) +
                  incoming.bytes <=
                maxBytes;
              if (expectedAdmission) model.push(incoming);
              else incrementDrop(incoming.priority);

              expect(
                ring.push(entry(id, op.priority, op.bytes, now)),
                `admission for record ${id}`,
              ).toBe(expectedAdmission);
            }

            const snapshot = ring.snapshot();
            expect(snapshot.records).toEqual(model);
            expect(snapshot.dropped).toEqual(dropped);
            expect(snapshot.records.map((record) => record.id)).toEqual(
              [...snapshot.records]
                .map((record) => record.id)
                .sort((left, right) => left - right),
            );
            expect(
              snapshot.records.reduce((sum, record) => sum + record.bytes, 0),
            ).toBeLessThanOrEqual(maxBytes);
            expect(
              snapshot.records.every(
                (record) => record.admittedAtMs >= now - maxAgeMs,
              ),
            ).toBe(true);
          }
        },
      ),
      { numRuns: 200 },
    );
  });
});
