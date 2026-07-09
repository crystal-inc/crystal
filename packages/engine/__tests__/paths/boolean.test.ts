import { describe, it, expect } from 'vitest';
import { booleanUnion, booleanSubtract, booleanIntersect, booleanExclude } from '../../src/paths/boolean';
import { rectToSubPath } from '../../src/paths/conversion';
import type { SubPath } from '../../src/nodes/types';

/** Signed shoelace area of a single ring, absolute value (winding-agnostic). */
function ringArea(sp: SubPath): number {
  const v = sp.vertices;
  let sum = 0;
  for (let i = 0; i < v.length; i++) {
    const a = v[i]!;
    const b = v[(i + 1) % v.length]!;
    sum += a.x * b.y - b.x * a.y;
  }
  return Math.abs(sum) / 2;
}

/** Total absolute area across all result subpaths. */
function totalArea(subPaths: SubPath[]): number {
  return subPaths.reduce((s, sp) => s + ringArea(sp), 0);
}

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

  // ── First-principles geometry: two 100×100 rects offset by (50,50).
  //    Overlap square = [50,100]×[50,100] = 50×50 = 2500.
  //    area(rect) = 10000 each. ──────────────────────────────────────────
  describe('result geometry (area law)', () => {
    it('intersection area equals the 50×50 overlap square (2500)', () => {
      expect(totalArea(booleanIntersect([rect1, rect2]))).toBeCloseTo(2500, 3);
    });

    it('union area = A + B − overlap = 10000 + 10000 − 2500 = 17500', () => {
      expect(totalArea(booleanUnion([rect1, rect2]))).toBeCloseTo(17500, 3);
    });

    it('subtract (rect1 − rect2) area = 10000 − 2500 = 7500 (L-shape)', () => {
      expect(totalArea(booleanSubtract(rect1, rect2))).toBeCloseTo(7500, 3);
    });

    it('exclude (xor) area = union − intersection = 17500 − 2500 = 15000', () => {
      expect(totalArea(booleanExclude([rect1, rect2]))).toBeCloseTo(15000, 3);
    });

    it('union of disjoint rects conserves total area (10000 + 2500)', () => {
      const farRect = rectToSubPath({ x: 200, y: 200, width: 50, height: 50 });
      expect(totalArea(booleanUnion([rect1, farRect]))).toBeCloseTo(12500, 3);
    });

    it('intersection of disjoint rects is empty (area 0)', () => {
      const farRect = rectToSubPath({ x: 500, y: 500, width: 50, height: 50 });
      expect(totalArea(booleanIntersect([rect1, farRect]))).toBeCloseTo(0, 6);
    });
  });
});
