import { describe, expect, it } from 'vitest';
import type { NativeInvokeTimingSample } from '@/platform';
import {
  EMPTY_NATIVE_QUEUE_READOUT,
  nativeQueueReadout,
} from '@/features/editor/devtools/tabs/performance/nativeQueueReadout';

function sample(
  sequence: number,
  wait: number,
  service: number,
  coalescedTotal = 0,
): NativeInvokeTimingSample {
  return {
    command: 'frame_commit',
    invocationSeq: sequence,
    phase: 'fulfilled',
    queueWaitMs: wait,
    survivorWaitMs: wait,
    serviceMs: service,
    totalMs: wait + service,
    backlogAtEnqueue: 0,
    pendingAtDispatch: sequence,
    coalescedTotal,
  };
}

describe('nativeQueueReadout', () => {
  it('reports the state-visible wait and native service separately', () => {
    const readout = nativeQueueReadout([
      sample(1, 1, 4),
      sample(2, 2, 8, 3),
      sample(3, 20, 40, 2),
    ]);

    // Type-7 quantiles: p95 of [1, 2, 20] is 2 + 0.9 · 18.
    expect(readout).toMatchObject({
      count: 3,
      waitP50: 2,
      waitP95: expect.closeTo(18.2, 10),
      serviceP50: 8,
      serviceP95: expect.closeTo(36.8, 10),
      totalP50: 10,
      totalP95: expect.closeTo(55, 10),
      latestBacklog: 3,
      coalescedTotal: 5,
    });
  });

  it('reports active, rejected and closed frame commits', () => {
    const dispatch = {
      ...sample(1, 1, 1),
      phase: 'dispatch' as const,
      serviceMs: undefined,
    };
    const readout = nativeQueueReadout([
      dispatch,
      { ...sample(2, 2, 2), phase: 'rejected' },
      { ...sample(3, 3, 3), phase: 'closed' },
      { ...sample(4, 4, 4), command: 'read_frame_metrics' },
    ]);

    expect(readout).toMatchObject({
      count: 0,
      inFlightCount: 1,
      rejectedCount: 1,
      closedCount: 1,
    });
  });

  it('removes a dispatch when its invocation reaches a terminal phase', () => {
    const dispatch = {
      ...sample(1, 1, 1),
      phase: 'dispatch' as const,
      serviceMs: undefined,
    };

    expect(nativeQueueReadout([dispatch, sample(1, 1, 1)])).toMatchObject({
      count: 1,
      inFlightCount: 0,
      rejectedCount: 0,
      closedCount: 0,
    });
  });

  it('returns the shared empty value for unrelated native commands', () => {
    expect(
      nativeQueueReadout([
        { ...sample(2, 2, 2), command: 'read_frame_metrics' },
      ]),
    ).toBe(EMPTY_NATIVE_QUEUE_READOUT);
  });
});
