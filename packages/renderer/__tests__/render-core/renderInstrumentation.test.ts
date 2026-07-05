import { describe, it, expect, beforeEach } from 'vitest';
import {
  reportFontBakeEnqueued,
  reportFontBakeComplete,
  reportImageDecodeEnqueued,
  reportImageDecodeComplete,
  reportDeltaApplyError,
  readInstrumentation,
  resetInstrumentation,
} from '@repo/renderer/render-core/renderInstrumentation';

beforeEach(() => {
  // Drain any in-flight from a prior test by completing-to-empty, then reset.
  // Each test starts from a known-empty state.
  let snap = readInstrumentation();
  while (snap.fontWorker.active > 0) {
    reportFontBakeComplete(0);
    snap = readInstrumentation();
  }
  while (snap.imageDecode.active > 0) {
    reportImageDecodeComplete(0);
    snap = readInstrumentation();
  }
  resetInstrumentation();
});

describe('renderInstrumentation', () => {
  it('starts empty', () => {
    const s = readInstrumentation();
    expect(s.fontWorker).toEqual({
      active: 0,
      peakActive: 0,
      completed: 0,
      lastDurationMs: 0,
      maxDurationMs: 0,
    });
    expect(s.imageDecode.active).toBe(0);
  });

  it('tracks active count + peak across enqueue/complete', () => {
    reportFontBakeEnqueued();
    reportFontBakeEnqueued();
    reportFontBakeEnqueued();
    expect(readInstrumentation().fontWorker.active).toBe(3);
    expect(readInstrumentation().fontWorker.peakActive).toBe(3);

    reportFontBakeComplete(5);
    const s = readInstrumentation();
    expect(s.fontWorker.active).toBe(2);
    // Peak stays at the high-water mark even after one completes.
    expect(s.fontWorker.peakActive).toBe(3);
    expect(s.fontWorker.completed).toBe(1);
  });

  it('records last + max duration on completion', () => {
    reportFontBakeEnqueued();
    reportFontBakeEnqueued();
    reportFontBakeComplete(12);
    reportFontBakeComplete(4);
    const s = readInstrumentation();
    expect(s.fontWorker.lastDurationMs).toBe(4);
    expect(s.fontWorker.maxDurationMs).toBe(12);
    expect(s.fontWorker.completed).toBe(2);
  });

  it('clamps active at 0 on an unmatched completion', () => {
    reportImageDecodeComplete(8);
    expect(readInstrumentation().imageDecode.active).toBe(0);
    expect(readInstrumentation().imageDecode.completed).toBe(1);
  });

  it('treats negative / non-finite durations as 0', () => {
    reportImageDecodeEnqueued();
    reportImageDecodeComplete(-5);
    reportImageDecodeEnqueued();
    reportImageDecodeComplete(Number.NaN);
    const s = readInstrumentation();
    expect(s.imageDecode.lastDurationMs).toBe(0);
    expect(s.imageDecode.maxDurationMs).toBe(0);
  });

  it('lanes are independent', () => {
    reportFontBakeEnqueued();
    reportImageDecodeEnqueued();
    reportImageDecodeComplete(7);
    const s = readInstrumentation();
    expect(s.fontWorker.active).toBe(1);
    expect(s.fontWorker.completed).toBe(0);
    expect(s.imageDecode.active).toBe(0);
    expect(s.imageDecode.completed).toBe(1);
    // drain font for cleanup
    reportFontBakeComplete(0);
  });

  it('reset zeroes counters/peaks/durations but keeps live active', () => {
    reportFontBakeEnqueued();
    reportFontBakeEnqueued();
    reportFontBakeComplete(20);
    // 1 still active, 1 completed, peak 2, max 20.
    resetInstrumentation();
    const s = readInstrumentation();
    expect(s.fontWorker.active).toBe(1); // live in-flight survives
    expect(s.fontWorker.peakActive).toBe(1); // peak re-baselined to current active
    expect(s.fontWorker.completed).toBe(0);
    expect(s.fontWorker.maxDurationMs).toBe(0);
    // drain
    reportFontBakeComplete(0);
  });

  it('reset can target a single lane', () => {
    reportFontBakeEnqueued();
    reportFontBakeComplete(9);
    reportImageDecodeEnqueued();
    reportImageDecodeComplete(3);
    resetInstrumentation('imageDecode');
    const s = readInstrumentation();
    expect(s.fontWorker.completed).toBe(1); // untouched
    expect(s.imageDecode.completed).toBe(0); // reset
  });

  describe('deltaErrors (render-core-audit P0 #19)', () => {
    // `deltaErrors.count` is a SESSION-LIFETIME tally (mirrors the Rust-side
    // `metrics::delta_error_count`, also never reset) — deliberately never
    // zeroed by `resetInstrumentation` or a test helper, so these assertions
    // are RELATIVE to a captured baseline rather than an absolute `0`, to stay
    // order-independent within this module.

    it('tracks count + the most recent rejection context', () => {
      const before = readInstrumentation().deltaErrors.count;

      reportDeltaApplyError(-5, 'Truncated', false);
      let s = readInstrumentation();
      expect(s.deltaErrors.count).toBe(before + 1);
      expect(s.deltaErrors.lastCode).toBe(-5);
      expect(s.deltaErrors.lastReason).toBe('Truncated');
      expect(s.deltaErrors.lastWasBulk).toBe(false);

      reportDeltaApplyError(-2, 'Version', true);
      s = readInstrumentation();
      expect(s.deltaErrors.count).toBe(before + 2);
      expect(s.deltaErrors.lastCode).toBe(-2);
      expect(s.deltaErrors.lastReason).toBe('Version');
      expect(s.deltaErrors.lastWasBulk).toBe(true);
    });

    it('is NOT cleared by resetInstrumentation (a correctness event, not a per-window perf stat)', () => {
      const before = readInstrumentation().deltaErrors.count;
      reportDeltaApplyError(-5, 'Truncated', false);
      resetInstrumentation();
      expect(readInstrumentation().deltaErrors.count).toBe(before + 1);
    });
  });
});
