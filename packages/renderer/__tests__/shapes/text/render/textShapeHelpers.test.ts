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

  it('clamps to MIN_BUCKET_PX (8) so the rasterizer always has enough pixels for clean AA', () => {
    // At zoom-out where effective size drops below the rasterizer's clean-AA
    // threshold, hold the tile at 8 px and let bilinear downsampling cover
    // the gap. Without this clamp, glyphs at small effective sizes thin
    // out and the AA washes the strokes.
    expect(sizeBucketFor(0)).toBe(8);
    expect(sizeBucketFor(-3)).toBe(8);
    expect(sizeBucketFor(0.4)).toBe(8);
    expect(sizeBucketFor(16, 0.3)).toBe(8);  // effective 4.8 → clamped
    expect(sizeBucketFor(16, 0.5)).toBe(8);  // effective 8 → at clamp
  });

  it('caps at 512 above the maximum so extreme zooms cannot blow the atlas', () => {
    expect(sizeBucketFor(40, 20)).toBe(512);
    expect(sizeBucketFor(100, 100)).toBe(512);
    // Regression: snapped ladder rung near 500 can overshoot the cap
    // (1.25^28 ≈ 652) — without an output clamp the documented atlas
    // pressure budget is silently exceeded.
    expect(sizeBucketFor(100, 4.8)).toBeLessThanOrEqual(512);
    expect(sizeBucketFor(40, 12)).toBeLessThanOrEqual(512);
    expect(sizeBucketFor(80, 6)).toBeLessThanOrEqual(512);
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

  it('worst-case bucket-vs-effective ratio stays under 14% in the sharp-1:1 range', () => {
    // Theoretical bound is sqrt(1.25) ≈ 1.118 in pure log space; rounding
    // bucket to whole pixels adds a small extra error. 14% caps the
    // visible blur from bilinear sampling. Excludes the MIN_BUCKET clamp
    // range (effective < 8 px) where we INTENTIONALLY oversample for
    // small-text AA quality.
    for (let logical = 8; logical <= 200; logical += 7) {
      for (let scale = 0.5; scale <= 8; scale *= 1.3) {
        const effective = logical * scale;
        const bucket = sizeBucketFor(logical, scale);
        if (effective >= 512) {
          expect(bucket).toBe(512);
          continue;
        }
        if (effective < 8) {
          // Clamped to MIN_BUCKET — texture is oversized vs screen, OK.
          expect(bucket).toBe(8);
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
