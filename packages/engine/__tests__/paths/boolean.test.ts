import { describe, it, expect } from 'vitest';
import { booleanUnion, booleanSubtract, booleanIntersect, booleanExclude } from '../../src/paths/boolean';
import { rectToSubPath } from '../../src/paths/conversion';

describe('boolean operations', () => {
  const rect1 = rectToSubPath({ x: 0, y: 0, width: 100, height: 100 });
  const rect2 = rectToSubPath({ x: 50, y: 50, width: 100, height: 100 });

  it('union of overlapping rects produces result', () => {
    const result = booleanUnion([rect1, rect2]);
    expect(result.length).toBeGreaterThanOrEqual(1);
    expect(result[0]!.closed).toBe(true);
  });

  it('subtract produces result', () => {
    const result = booleanSubtract(rect1, rect2);
    expect(result.length).toBeGreaterThanOrEqual(1);
  });

  it('intersect of overlapping rects produces result', () => {
    const result = booleanIntersect([rect1, rect2]);
    expect(result.length).toBeGreaterThanOrEqual(1);
  });

  it('exclude of overlapping rects produces result', () => {
    const result = booleanExclude([rect1, rect2]);
    expect(result.length).toBeGreaterThanOrEqual(1);
  });

  it('union of non-overlapping rects produces two subpaths', () => {
    const farRect = rectToSubPath({ x: 200, y: 200, width: 50, height: 50 });
    const result = booleanUnion([rect1, farRect]);
    expect(result.length).toBe(2);
  });
});
