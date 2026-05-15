import { describe, it, expect } from 'vitest';
import {
  overlapsFrame,
  getIntersectionArea,
  marqueeOverlapsOutline,
} from '../../src/geometry/bounds';

describe('overlapsFrame', () => {
  it('returns true when overlap exceeds threshold', () => {
    const item = { x: 0, y: 0, width: 100, height: 100 };
    const frame = { x: 10, y: 10, width: 200, height: 200 };
    expect(overlapsFrame(item, frame, 0.55)).toBe(true);
  });

  it('returns false when overlap is insufficient', () => {
    const item = { x: 0, y: 0, width: 100, height: 100 };
    const frame = { x: 90, y: 90, width: 200, height: 200 };
    expect(overlapsFrame(item, frame, 0.55)).toBe(false);
  });

  it('returns false for zero-size items', () => {
    expect(
      overlapsFrame(
        { x: 0, y: 0, width: 0, height: 0 },
        { x: 0, y: 0, width: 100, height: 100 },
        0.55,
      ),
    ).toBe(false);
  });
});

describe('getIntersectionArea', () => {
  it('calculates overlap area', () => {
    const a = { x: 0, y: 0, width: 100, height: 100 };
    const b = { x: 50, y: 50, width: 100, height: 100 };
    expect(getIntersectionArea(a, b)).toBe(2500);
  });

  it('returns 0 for non-overlapping bounds', () => {
    const a = { x: 0, y: 0, width: 50, height: 50 };
    const b = { x: 100, y: 100, width: 50, height: 50 };
    expect(getIntersectionArea(a, b)).toBe(0);
  });
});

describe('marqueeOverlapsOutline', () => {
  const slice = { x: 0, y: 0, width: 100, height: 100 };

  it('returns false when marquee does not overlap at all', () => {
    expect(marqueeOverlapsOutline(slice, { x: 200, y: 200, width: 10, height: 10 })).toBe(false);
  });

  it('returns false when marquee is strictly inside the slice interior', () => {
    expect(marqueeOverlapsOutline(slice, { x: 10, y: 10, width: 50, height: 50 })).toBe(false);
  });

  it('returns true when marquee crosses an edge', () => {
    expect(marqueeOverlapsOutline(slice, { x: -10, y: 40, width: 50, height: 20 })).toBe(true);
  });

  it('returns true when marquee fully contains the slice', () => {
    expect(marqueeOverlapsOutline(slice, { x: -10, y: -10, width: 200, height: 200 })).toBe(true);
  });

  it('returns true when marquee touches an edge exactly (not strictly inside)', () => {
    // Marquee left edge sits on slice's left edge — outline touched
    expect(marqueeOverlapsOutline(slice, { x: 0, y: 10, width: 50, height: 50 })).toBe(true);
  });
});
