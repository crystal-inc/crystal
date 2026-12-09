import { describe, it, expect } from 'vitest';
import { clampOffscreen } from '../../../src/overlays/drag/clampOffscreen';

const base = {
  width: 200,
  height: 100,
  viewportWidth: 1000,
  viewportHeight: 800,
  ratio: 0.8,
};

describe('clampOffscreen', () => {
  it('leaves an in-bounds position untouched', () => {
    expect(clampOffscreen({ ...base, left: 300, top: 200 })).toEqual({
      left: 300,
      top: 200,
    });
  });

  it('clamps so ≥20% stays past the right/bottom edges', () => {
    const r = clampOffscreen({ ...base, left: 5000, top: 5000 });
    // maxLeft = 1000 - 200*0.2 = 960; maxTop = 800 - 100*0.2 = 780
    expect(r).toEqual({ left: 960, top: 780 });
  });

  it('clamps so ≥20% stays past the left/top edges', () => {
    const r = clampOffscreen({ ...base, left: -5000, top: -5000 });
    // minLeft = -200*0.8 = -160; minTop = -100*0.8 = -80
    expect(r).toEqual({ left: -160, top: -80 });
  });

  it('pins an oversize element to the far edge instead of inverting the bounds', () => {
    // The inverted-bounds branch only triggers when ratio < 0.5 AND the element
    // is much larger than the viewport: min = -3000*0.3 = -900, max = 1000 -
    // 3000*0.7 = -1100, so min > max → return max.
    const r = clampOffscreen({
      left: 0,
      top: 0,
      width: 3000,
      height: 100,
      viewportWidth: 1000,
      viewportHeight: 800,
      ratio: 0.3,
    });
    expect(r.left).toBe(-1100);
  });
});
