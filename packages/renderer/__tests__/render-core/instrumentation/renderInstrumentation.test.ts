import { describe, it, expect, beforeEach } from 'vitest';
import {
  reportImageDecodeEnqueued,
  reportImageDecodeComplete,
  reportDeltaApplyError,
  readInstrumentation,
  resetInstrumentation,
} from '@repo/renderer/render-core/instrumentation/renderInstrumentation';

beforeEach(() => {
  // Drain any in-flight from a prior test by completing-to-empty, then reset.
  // Each test starts from a known-empty state.
  let snap = readInstrumentation();
  while (snap.imageDecode.active > 0) {
    reportImageDecodeComplete(0);
    snap = readInstrumentation();
  }
  resetInstrumentation();
});

describe('renderInstrumentation', () => {
  it('tracks queue depth and durations and resets the observation window without losing live work', () => {
    expect(readInstrumentation().imageDecode.active).toBe(0);

    reportImageDecodeEnqueued();
    reportImageDecodeEnqueued();
    reportImageDecodeEnqueued();
    expect(readInstrumentation().imageDecode).toMatchObject({
      active: 3,
      peakActive: 3,
    });
    reportImageDecodeComplete(12);
    expect(readInstrumentation().imageDecode).toMatchObject({
      active: 2,
      peakActive: 3,
      completed: 1,
      lastDurationMs: 12,
      maxDurationMs: 12,
    });
    reportImageDecodeComplete(4);
    expect(readInstrumentation().imageDecode).toMatchObject({
      active: 1,
      peakActive: 3,
      completed: 2,
      lastDurationMs: 4,
      maxDurationMs: 12,
    });
    resetInstrumentation();
    expect(readInstrumentation().imageDecode).toMatchObject({
      active: 1,
      peakActive: 1,
      completed: 0,
      lastDurationMs: 0,
      maxDurationMs: 0,
    });
    reportImageDecodeComplete(0);
  });

  it('clamps unmatched completion and normalizes each invalid duration', () => {
    reportImageDecodeComplete(8);
    expect(readInstrumentation().imageDecode).toMatchObject({
      active: 0,
      completed: 1,
    });
    resetInstrumentation();

    for (const value of [-5, Number.NaN]) {
      reportImageDecodeEnqueued();
      reportImageDecodeComplete(value);
      expect(readInstrumentation().imageDecode).toMatchObject({
        active: 0,
        lastDurationMs: 0,
        maxDurationMs: 0,
      });
    }
  });

  it('reports each delta rejection and preserves the latest context across timing reset', () => {
    const before = readInstrumentation().deltaErrors.count;
    reportDeltaApplyError(-5, 'Truncated', false);
    expect(readInstrumentation().deltaErrors).toMatchObject({
      count: before + 1,
      lastCode: -5,
      lastReason: 'Truncated',
      lastWasBulk: false,
    });
    reportDeltaApplyError(-2, 'Version', true);
    const latest = {
      count: before + 2,
      lastCode: -2,
      lastReason: 'Version',
      lastWasBulk: true,
    };
    expect(readInstrumentation().deltaErrors).toMatchObject(latest);
    resetInstrumentation();
    expect(readInstrumentation().deltaErrors).toMatchObject(latest);
  });
});
