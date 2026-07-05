import { describe, it, expect } from 'vitest';
import { panPosition, zoomScale } from '@/features/editor/bench/scenarios';

describe('camera path', () => {
  it('pan: sine returns to start after a full period', () => {
    const a = panPosition(0);
    const b = panPosition(10_000); // 10s period
    expect(b.x).toBeCloseTo(a.x, 3);
    expect(b.y).toBeCloseTo(a.y, 3);
  });
  it('zoom: sweep 0.1→4→0.1 (monotonic to the midpoint)', () => {
    expect(zoomScale(0)).toBeCloseTo(0.1, 3);
    expect(zoomScale(5_000)).toBeCloseTo(4, 3);
    expect(zoomScale(10_000)).toBeCloseTo(0.1, 3);
  });
});
