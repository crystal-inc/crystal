import { describe, it, expect } from 'vitest';
import {
  sizeBucketFor,
  viewportScaleBucketFor,
} from '../../../../src/shapes/text/render/textShapeHelpers';

describe('sizeBucketFor', () => {
  it('with viewportScale=1 (default), snaps to nearest ladder rung (effective ≥ 16)', () => {
    // Ladder rungs near 20: 15, 18, 23. Each input snaps to the closest in
    // log space (= geometric-mean midpoint between rungs). Threshold is
    // effective < 16 → integer-snap band; effective ≥ 16 → ladder.
    expect(sizeBucketFor(16)).toBe(15);
    expect(sizeBucketFor(18)).toBe(18);
    expect(sizeBucketFor(20)).toBe(18);
    expect(sizeBucketFor(22)).toBe(23);
    expect(sizeBucketFor(28)).toBe(28);
    expect(sizeBucketFor(40)).toBe(44);
  });

  it('integer-snaps in the small-size band (effective 8-15)', () => {
    // Below INTEGER_SNAP_BELOW_PX=16, every integer effective value gets
    // its own bucket — closes the 12% bilinear blur worst-case at small
    // sizes where the eye is most sensitive to stem softening. Worst-case
    // ratio drops from ~1.12× (ladder rung 9 ↔ effective 10) to ~1.0×.
    expect(sizeBucketFor(8)).toBe(8);
    expect(sizeBucketFor(9)).toBe(9);
    expect(sizeBucketFor(10)).toBe(10);
    expect(sizeBucketFor(11)).toBe(11);
    expect(sizeBucketFor(12)).toBe(12);
    expect(sizeBucketFor(13)).toBe(13);
    expect(sizeBucketFor(14)).toBe(14);
    expect(sizeBucketFor(15)).toBe(15);
    // Fractional values round to nearest integer.
    expect(sizeBucketFor(10.4)).toBe(10);
    expect(sizeBucketFor(10.6)).toBe(11);
    expect(sizeBucketFor(15.49)).toBe(15);
    // 15.5 is still in the integer-snap band (< 16); rounds up to 16.
    // bucket=16 is a "new" rung that doesn't exist in the ladder — adjacent
    // ladder rungs are 15 and 18. No discontinuity issue: 15.5→16 is a
    // tighter fit (ratio 1.03) than ladder would give (15, ratio 1.03 too,
    // but for a 15.6+ value ladder gives 15 with ratio 1.04+).
    expect(sizeBucketFor(15.5)).toBe(16);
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

  it('caps at MAX_BUCKET_PX (1700) above the maximum so extreme zooms cannot blow the atlas', () => {
    expect(sizeBucketFor(40, 50)).toBe(1700);
    expect(sizeBucketFor(100, 100)).toBe(1700);
    // Regression: snapped ladder rung near the cap can overshoot.
    // Without an output clamp the documented atlas pressure budget is
    // silently exceeded.
    expect(sizeBucketFor(100, 20)).toBeLessThanOrEqual(1700);
    expect(sizeBucketFor(40, 45)).toBeLessThanOrEqual(1700);
    expect(sizeBucketFor(200, 10)).toBeLessThanOrEqual(1700);
  });

  it('extreme-zoom range stays sharp with 1700 cap — covers ~5300% picker zoom for 16px on Retina', () => {
    // 16px font at 50× effective (25× CSS zoom on Retina): effective = 800.
    // Snapped rung is 819 → 800/819 = 0.97 → near-1:1.
    const bucket16at50 = sizeBucketFor(16, 50);
    expect(bucket16at50).toBeGreaterThanOrEqual(800);
    expect(bucket16at50).toBeLessThanOrEqual(1024);
    // 16px on Retina at 53× CSS zoom (~5300%): effective 1700 → bucket
    // near 1700 → near-1:1. The 1024 cap upsampled 1.66× here — the
    // soft-curves-on-O case the user flagged.
    const bucket16at100 = sizeBucketFor(16, 100);
    expect(bucket16at100).toBeGreaterThanOrEqual(1200);
    expect(bucket16at100).toBeLessThanOrEqual(1700);
  });

  it('factors viewport scale into the bucket — effective size drives quality', () => {
    // 16px logical at 2× zoom paints 32 screen px on screen — atlas tile
    // must match → rasterize at effective ≈ 32px → bucket 36. (Same model
    // for "viewport scale = 1× on Retina" — the renderer's DPR factor
    // gets folded into the effective scale before this call.)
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
        if (effective >= 1700) {
          expect(bucket).toBe(1700);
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
