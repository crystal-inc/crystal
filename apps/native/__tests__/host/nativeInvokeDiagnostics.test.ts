import { describe, expect, it, vi } from 'vitest';
import {
  CanvasTraceRecorder,
  decodeTraceProducerId,
} from '@repo/renderer/render-core/trace';
import { nativeInvokeDiagnostics } from '../../src/host/render-core/nativeInvokeDiagnostics';
import type { NativeInvokeTimingEvent } from '../../src/host/render-core/NativeInvokeQueue';

const fulfilled: NativeInvokeTimingEvent = {
  command: 'frame_commit',
  invocationSeq: 1,
  phase: 'fulfilled',
  queueWaitMs: 2,
  survivorWaitMs: 1,
  serviceMs: 4,
  totalMs: 6,
  backlogAtEnqueue: 1,
  pendingAtDispatch: 0,
  coalescedTotal: 3,
  recordable: true,
};

describe('nativeInvokeDiagnostics', () => {
  it('keeps live development timing active outside a recording', () => {
    const recorder = new CanvasTraceRecorder({
      producerId: decodeTraceProducerId(1),
      nowMonotonicMs: () => 1,
      encodeRecord: (record) =>
        new TextEncoder().encode(JSON.stringify(record)),
    });
    const listener = vi.fn();
    const diagnostics = nativeInvokeDiagnostics(recorder, listener);
    const record = vi.spyOn(recorder, 'record');

    const idleToken = diagnostics.recordingToken();
    expect(idleToken).not.toBeNull();
    expect(diagnostics.recordingToken()).toBe(idleToken);
    diagnostics.onTiming(fulfilled);
    expect(listener).toHaveBeenCalledWith(fulfilled);
    expect(record).not.toHaveBeenCalled();

    recorder.startLight({ sessionId: 'native-invoke-diagnostics-test' });
    expect(diagnostics.recordingToken()).not.toBe(idleToken);
    diagnostics.onTiming(fulfilled);
    expect(record).toHaveBeenCalledOnce();
    const records = recorder.stop().records;
    expect(records.some((record) => record.siteId === 18)).toBe(true);
    expect(diagnostics.recordingToken()).toBe(idleToken);
  });
});
