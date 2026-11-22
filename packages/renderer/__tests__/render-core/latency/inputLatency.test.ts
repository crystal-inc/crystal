import { describe, expect, it } from 'vitest';

import {
  UNREADABLE,
  countChangedPoints,
  summariseInputLatency,
} from '../../../src/render-core/latency';

describe('input latency evidence semantics', () => {
  it('does not count unreadable to readable as a changed sampled pixel', () => {
    expect(
      countChangedPoints(
        new Float64Array([UNREADABLE]),
        new Float64Array([0xff0000ff]),
      ),
    ).toBe(0);
  });

  it('does not count readable to unreadable as a changed sampled pixel', () => {
    expect(
      countChangedPoints(
        new Float64Array([0xff0000ff]),
        new Float64Array([UNREADABLE]),
      ),
    ).toBe(0);
  });

  it('preserves pixel provenance and excludes native receipt bounds from latency stats', () => {
    const readout = summariseInputLatency([
      {
        kind: 'confirmed',
        confirmation: 'pixel',
        inputSeq: 1,
        inputMs: 1,
        sceneRevision: 2,
        viewportRevision: 3,
        gesture: 'drag',
        latencyMs: 12,
        changedPoints: 1,
        sampledPoints: 4,
        baselinePrecededInput: false,
        probeMs: 0.25,
        coalesced: 2,
        renderedFrames: 3,
        tilesRerastered: 4,
      },
      {
        kind: 'confirmed',
        confirmation: 'presented-frame',
        inputSeq: 2,
        sceneRevision: 3,
        viewportRevision: 3,
        gesture: 'drag',
        frameId: 9,
        inputMs: 100,
        nativePresentedAtMs: 5,
        receiptUpperBoundMs: 30,
        absoluteLatencyEligible: false,
      },
    ]);

    expect(readout).toMatchObject({
      confirmedTotal: 2,
      absoluteConfirmedTotal: 1,
      receiptUpperBoundTotal: 1,
      worstMs: 12,
      probeMs: 0.25,
      boundedTotal: 2,
    });
    expect(readout.gestures).toEqual([
      expect.objectContaining({
        gesture: 'drag',
        confirmed: 2,
        absoluteConfirmed: 1,
        receiptUpperBounds: 1,
        stats: expect.objectContaining({ p50: 12, p95: 12, max: 12 }),
      }),
    ]);
  });
});
