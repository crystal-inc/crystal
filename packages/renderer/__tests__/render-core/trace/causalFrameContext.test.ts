import { describe, expect, it } from 'vitest';

import { CanvasTraceRecorder } from '../../../src/render-core/trace/CanvasTraceRecorder';
import { CausalContextStore } from '../../../src/render-core/trace/causalFrameContext';
import {
  decodeTraceProducerId,
  makeTraceRef,
} from '../../../src/render-core/trace/traceTypes';

function recorderHarness(lightMaxBytes = 1_024) {
  let now = 0;
  const recorder = new CanvasTraceRecorder({
    producerId: decodeTraceProducerId(1),
    nowMonotonicMs: () => now,
    encodeRecord: (record) =>
      new Uint8Array(
        record.kind === 'records-dropped'
          ? 10
          : typeof record.payload.encodedBytes === 'number'
            ? record.payload.encodedBytes
            : 20,
      ),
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

    const frame = contexts.commit(recorder, { payload: { encodedBytes: 20 } });
    contexts.leave(token);
    const drain = recorder.stop();

    expect(frame).toEqual({
      commitRef: makeTraceRef(1, 1),
      causeRef,
      sceneRevision: 11,
      viewportRevision: 12,
      inputSeq: 13,
      gestureSeq: 14,
    });
    expect(drain.records).toHaveLength(1);
    expect(drain.records[0]).toMatchObject({
      kind: 'trace-context',
      priority: 'correctness',
      producerSeq: 1,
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
      scope: 'existing-health',
      payload: { encodedBytes: 50 },
    });

    expect(
      contexts.commit(recorder, { payload: { encodedBytes: 60 } }),
    ).toBeNull();
    advance(2_001);
    const next = recorder.record({
      kind: 'profiler-health',
      priority: 'health',
      scope: 'after-commit',
      payload: { encodedBytes: 5 },
    });
    const drain = recorder.stop();

    expect(next?.producerSeq).toBe(3);
    expect(
      drain.records.map((record) => [record.kind, record.producerSeq]),
    ).toEqual([
      ['records-dropped', 2],
      ['profiler-health', 3],
    ]);
    expect(drain.records[0]?.payload).toMatchObject({
      drops: [{ count: 1, priority: 'correctness', scope: 'frame-commit' }],
    });
  });
});
