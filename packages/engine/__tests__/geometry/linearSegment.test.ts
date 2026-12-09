import { describe, expect, it } from 'vitest';
import { createNode } from '../../src/nodes/factory';
import {
  canonicalLinearSegment,
  getNodePointBoundsInParent,
  mapAffinePoint,
  nodeLocalAffine,
  type Point,
} from '../../src/geometry';

const cases: {
  name: string;
  start: Point;
  end: Point;
  expectedLength: number;
  expectedRotation: number;
}[] = [
  {
    name: 'horizontal',
    start: { x: 100.25, y: 40.75 },
    end: { x: 200.25, y: 40.75 },
    expectedLength: 100,
    expectedRotation: 0,
  },
  {
    name: 'vertical',
    start: { x: 10, y: 20 },
    end: { x: 10, y: 70 },
    expectedLength: 50,
    expectedRotation: 90,
  },
  {
    name: 'reverse diagonal',
    start: { x: 50, y: 50 },
    end: { x: 20, y: 10 },
    expectedLength: 50,
    expectedRotation: -126.86989764584402,
  },
];

describe('canonicalLinearSegment', () => {
  it('reports a westward segment as -180°', () => {
    expect(
      canonicalLinearSegment({ x: 20, y: 10 }, { x: 10, y: 10 }).transform
        .rotation,
    ).toBe(-180);
  });

  it.each(cases)(
    'represents a $name segment as a rotated horizontal local line',
    ({ start, end, expectedLength, expectedRotation }) => {
      const geometry = canonicalLinearSegment(start, end);

      expect(geometry.transform.width).toBeCloseTo(expectedLength, 12);
      expect(geometry.transform.height).toBe(1);
      expect(geometry.transform.rotation).toBeCloseTo(expectedRotation, 12);
      expect(geometry.points).toEqual([
        [0, 0.5],
        [geometry.transform.width, 0.5],
      ]);

      const node = createNode('line', {
        transform: geometry.transform,
        points: { points: geometry.points },
      });
      node.components.transform = geometry.transform;
      const affine = nodeLocalAffine(node);
      const mappedStart = mapAffinePoint(affine, {
        x: geometry.points[0][0],
        y: geometry.points[0][1],
      });
      const mappedEnd = mapAffinePoint(affine, {
        x: geometry.points[1][0],
        y: geometry.points[1][1],
      });

      expect(mappedStart.x).toBeCloseTo(start.x, 12);
      expect(mappedStart.y).toBeCloseTo(start.y, 12);
      expect(mappedEnd.x).toBeCloseTo(end.x, 12);
      expect(mappedEnd.y).toBeCloseTo(end.y, 12);
      const bounds = getNodePointBoundsInParent(node, geometry.points);
      expect(bounds.x).toBeCloseTo(Math.min(start.x, end.x), 12);
      expect(bounds.y).toBeCloseTo(Math.min(start.y, end.y), 12);
    },
  );
});
