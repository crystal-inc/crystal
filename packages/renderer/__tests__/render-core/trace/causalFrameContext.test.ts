import { describe, expect, it } from 'vitest';

import { CanvasTraceRecorder } from '../../../src/render-core/trace/CanvasTraceRecorder';
import { CausalContextStore } from '../../../src/render-core/trace/causalFrameContext';
import {
  decodeTraceMetricId,
  decodeTraceProducerId,
  decodeTraceScopeId,
  makeTraceRef,
  type TraceRecordV2,
} from '../../../src/render-core/trace/traceTypes';

const SIZE_METRIC_ID = decodeTraceMetricId(1);
const EXISTING_HEALTH_SCOPE_ID = decodeTraceScopeId(10);
const AFTER_COMMIT_SCOPE_ID = decodeTraceScopeId(11);
const FRAME_COMMIT_SCOPE_ID = decodeTraceScopeId(2);

function encodedBytesFact(value: number) {
  return { kind: 'number', metricId: SIZE_METRIC_ID, value } as const;
}

function requestedEncodedBytes(record: TraceRecordV2): number {
  if (record.payload.kind === 'records-dropped') return 10;
  if (record.payload.kind !== 'metrics') return 20;
  for (const fact of record.payload.facts) {
    if (fact.kind === 'number' && fact.metricId === SIZE_METRIC_ID) {
      return fact.value;
    }
  }
  return 20;
}

function recorderHarness(lightMaxBytes = 1_024) {
  let now = 0;
  const recorder = new CanvasTraceRecorder({
    producerId: decodeTraceProducerId(1),
    nowMonotonicMs: () => now,
    encodeRecord: (record) => new Uint8Array(requestedEncodedBytes(record)),
    lightMaxBytes,
  });
  recorder.startLight({ sessionId: 'session-context' });
  return {
    recorder,
    advance(milliseconds: number) {
      now += milliseconds;
    },
  };
}

describe('CausalContextStore', () => {
  it('commits one complete input visual identity without mixing revisions', () => {
    const { recorder } = recorderHarness();
    const contexts = new CausalContextStore();

    expect(
      contexts.commitVisual(recorder, {
        inputSeq: 7,
        sceneRevision: 12,
        viewportRevision: 3,
      }),
    ).toMatchObject({
      inputSeq: 7,
      sceneRevision: 12,
      viewportRevision: 3,
    });
  });

  it('resolves the trace seam through the @repo/renderer package boundary', async () => {
    const trace = await import('@repo/renderer/render-core/trace');

    expect(trace.CanvasTraceRecorder).toBe(CanvasTraceRecorder);
    expect(trace.CausalContextStore).toBe(CausalContextStore);
  });

  it('rejects out-of-order token release without corrupting the stack', () => {
    const contexts = new CausalContextStore();
    const outer = contexts.enter({ sceneRevision: 1 });
    const inner = contexts.enter({ viewportRevision: 2 });

    expect(() => contexts.leave(outer)).toThrow(/out of order/i);
    expect(contexts.current()).toEqual({
      sceneRevision: 1,
      viewportRevision: 2,
    });
    contexts.leave(inner);
    expect(contexts.current()).toEqual({ sceneRevision: 1 });
    contexts.leave(outer);
    expect(contexts.current()).toEqual({});
  });

  it('atomically records a commit breadcrumb and preserves the immediate causeRef exactly', () => {
    const { recorder } = recorderHarness();
    const contexts = new CausalContextStore();
    const causeRef = makeTraceRef(7, 41);
    const token = contexts.enter({
      causeRef,
      sceneRevision: 11,
      viewportRevision: 12,
      inputSeq: 13,
      gestureSeq: 14,
    });

    const frame = contexts.commit(recorder, {
      facts: [encodedBytesFact(20)],
    });
    contexts.leave(token);
    const drain = recorder.stop();
    const evidence = drain.records.filter(
      (record) =>
        record.kind !== 'trace-capabilities' && record.kind !== 'session-stop',
    );

    expect(frame).toEqual({
      commitRef: makeTraceRef(1, 2),
      causeRef,
      sceneRevision: 11,
      viewportRevision: 12,
      inputSeq: 13,
      gestureSeq: 14,
    });
    expect(evidence).toHaveLength(1);
    expect(evidence[0]).toMatchObject({
      kind: 'trace-context',
      priority: 'correctness',
      producerSeq: 2,
      causeRef,
      sceneRevision: 11,
      viewportRevision: 12,
      inputSeq: 13,
      gestureSeq: 14,
    });
  });

  it('returns null for a rejected commit, reuses its tentative sequence, and reports the exact drop', () => {
    const { recorder, advance } = recorderHarness(50);
    const contexts = new CausalContextStore();
    recorder.record({
      kind: 'profiler-health',
      priority: 'health',
      scopeId: EXISTING_HEALTH_SCOPE_ID,
      facts: [encodedBytesFact(50)],
    });

    expect(
      contexts.commit(recorder, { facts: [encodedBytesFact(60)] }),
    ).toBeNull();
    advance(2_001);
    const next = recorder.record({
      kind: 'profiler-health',
      priority: 'health',
      scopeId: AFTER_COMMIT_SCOPE_ID,
      facts: [encodedBytesFact(5)],
    });
    const drain = recorder.stop();
    const evidence = drain.records.filter(
      (record) =>
        record.kind !== 'trace-capabilities' && record.kind !== 'session-stop',
    );

    expect(next?.producerSeq).toBe(4);
    expect(evidence.map((record) => [record.kind, record.producerSeq])).toEqual(
      [
        ['records-dropped', 3],
        ['profiler-health', 4],
      ],
    );
    expect(evidence[0]?.payload).toMatchObject({
      kind: 'records-dropped',
      drops: [
        {
          count: 1,
          priority: 'correctness',
          scopeId: FRAME_COMMIT_SCOPE_ID,
        },
      ],
    });
  });
});
