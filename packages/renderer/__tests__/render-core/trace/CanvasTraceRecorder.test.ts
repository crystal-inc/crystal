import { describe, expect, it } from 'vitest';

import {
  CanvasTraceRecorder,
  type TraceRecordInput,
} from '../../../src/render-core/trace/CanvasTraceRecorder';
import { decodeTraceProducerId } from '../../../src/render-core/trace/traceTypes';

const MIB = 1024 * 1024;

function createHarness(options: { readonly lightMaxBytes?: number } = {}) {
  let now = 0;
  const recorder = new CanvasTraceRecorder({
    producerId: decodeTraceProducerId(1),
    nowMonotonicMs: () => now,
    encodeRecord: (record) =>
      new Uint8Array(
        record.kind === 'records-dropped'
          ? 10
          : record.kind === 'incident-start'
            ? 1
            : typeof record.payload.encodedBytes === 'number'
              ? record.payload.encodedBytes
              : 32,
      ),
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
  return { kind, priority, scope: kind, payload: { encodedBytes } };
}

describe('CanvasTraceRecorder', () => {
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

    expect(first?.producerSeq).toBe(1);
    expect(rejected).toBeNull();
    expect(afterDrop?.producerSeq).toBe(3);
    expect(
      drain.records.map((record) => [record.kind, record.producerSeq]),
    ).toEqual([
      ['profiler-health', 1],
      ['records-dropped', 2],
      ['profiler-health', 3],
    ]);
    expect(drain.records[1]?.payload).toMatchObject({
      drops: [{ count: 1, priority: 'performance', scope: 'canvas-event' }],
    });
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
      expect(drain.records.map((record) => record.kind)).toEqual([
        'frame-summary',
        'incident-start',
        'canvas-event',
      ]);
      expect(
        drain.records.slice(1).every((record) => record.mode === 'deep'),
      ).toBe(true);
      expect(
        drain.records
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

  it('admits a deterministic top eight subjects by score then key', () => {
    const { recorder } = createHarness();
    recorder.startLight({ sessionId: 'session-top-eight' });
    recorder.record({
      kind: 'frame-summary',
      priority: 'performance',
      scope: 'tiles',
      subjects: [
        { key: 'z', score: 7 },
        { key: 'a', score: 7 },
        { key: 'b', score: 10 },
        { key: 'c', score: 9 },
        { key: 'd', score: 8 },
        { key: 'e', score: 6 },
        { key: 'f', score: 5 },
        { key: 'g', score: 4 },
        { key: 'h', score: 3 },
        { key: 'i', score: 2 },
      ],
    });

    expect(
      recorder.stop().records[0]?.subjects?.map((subject) => subject.key),
    ).toEqual(['b', 'c', 'd', 'a', 'z', 'e', 'f', 'g']);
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
      scope: 'nodes',
      nodeIds: [...ids, ids[0]!],
    });
    const forward = forwardHarness.recorder.stop().records[0]?.nodeSample;
    const reverseHarness = createHarness();
    reverseHarness.recorder.startLight({ sessionId: 'session-nodes-reverse' });
    reverseHarness.recorder.record({
      kind: 'canvas-event',
      priority: 'performance',
      scope: 'nodes',
      nodeIds: [...ids].reverse(),
    });
    const reversed = reverseHarness.recorder.stop().records[0]?.nodeSample;

    expect(forward?.ids).toHaveLength(16);
    expect(forward?.total).toBe(20);
    expect(forward?.ids).toEqual(ids.slice(0, 16));
    expect(forward?.digest).toMatch(/^fnv1a32:[0-9a-f]{8}$/);
    expect(reversed?.digest).toBe(forward?.digest);
  });
});
