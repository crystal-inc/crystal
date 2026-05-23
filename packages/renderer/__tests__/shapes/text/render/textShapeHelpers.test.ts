import { describe, it, expect } from 'vitest';
import {
  sizeBucketFor,
  viewportScaleBucketFor,
} from '../../../../src/shapes/text/render/textShapeHelpers';

describe('sizeBucketFor', () => {
  it('with viewportScale=1 (default), snaps to nearest ladder rung', () => {
    // Ladder rungs near 20: 15, 18, 23. Each input snaps to the closest in
    // log space (= geometric-mean midpoint between rungs).
    expect(sizeBucketFor(16)).toBe(15);
    expect(sizeBucketFor(18)).toBe(18);
    expect(sizeBucketFor(20)).toBe(18);
    expect(sizeBucketFor(22)).toBe(23);
    expect(sizeBucketFor(28)).toBe(28);
    expect(sizeBucketFor(40)).toBe(44);
  });

  it('clamps to 1 below the minimum', () => {
    expect(sizeBucketFor(0)).toBe(1);
    expect(sizeBucketFor(-3)).toBe(1);
    expect(sizeBucketFor(0.4)).toBe(1);
  });

  it('caps at 512 above the maximum so extreme zooms cannot blow the atlas', () => {
    expect(sizeBucketFor(40, 20)).toBe(512);
    expect(sizeBucketFor(100, 100)).toBe(512);
  });

  it('factors viewport scale into the bucket — effective size drives quality', () => {
    // Figma model: 16px logical at 2× zoom paints 32 screen px on screen.
    // Atlas tile must match → rasterize at effective ≈ 32px → bucket 36.
    expect(sizeBucketFor(16, 2)).toBe(36);
    expect(sizeBucketFor(16, 4)).toBe(69);
    const bucket8x = sizeBucketFor(16, 8);
    expect(bucket8x).toBeGreaterThanOrEqual(115);
    expect(bucket8x).toBeLessThanOrEqual(144);
  });

  it('worst-case bucket-vs-effective ratio stays under 14% — quality guarantee', () => {
    // Theoretical bound is sqrt(1.25) ≈ 1.118 in pure log space; rounding
    // bucket to whole pixels adds a small extra error. 14% caps the
    // visible blur from bilinear sampling.
    for (let logical = 8; logical <= 200; logical += 7) {
      for (let scale = 0.5; scale <= 8; scale *= 1.3) {
        const effective = logical * scale;
        const bucket = sizeBucketFor(logical, scale);
        if (effective >= 512) {
          expect(bucket).toBe(512);
          continue;
        }
        const ratio = Math.max(bucket / effective, effective / bucket);
        expect(ratio).toBeLessThan(1.14);
      }
    }
  });
});

describe('viewportScaleBucketFor', () => {
  it('snaps a smooth zoom sweep to a stable bucket — atlas churn guard', () => {
    // Zoom from 1.00 to 1.10 stays inside a single bucket (well under the
    // ~1.118 half-step), so smooth pinch-zoom never triggers re-rasterization
    // until the user crosses a ladder boundary.
    const buckets = new Set<number>();
    for (let scale = 1.0; scale <= 1.10; scale += 0.005) {
      buckets.add(viewportScaleBucketFor(scale));
    }
    expect(buckets.size).toBe(1);
  });

  it('produces a different bucket when zoom crosses a ladder boundary', () => {
    // Crossing the geomean of two consecutive rungs flips to the next bucket.
    // Rungs near 1.0 are 1.0 and 1.25; geomean ≈ 1.118.
    expect(viewportScaleBucketFor(1.0)).not.toBe(viewportScaleBucketFor(1.3));
  });

  it('handles edge cases', () => {
    expect(viewportScaleBucketFor(0)).toBe(0);
    expect(viewportScaleBucketFor(-1)).toBe(0);
  });
});
