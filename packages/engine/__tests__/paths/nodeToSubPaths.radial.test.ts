import { describe, it, expect } from 'vitest';
import { createNode } from '../../src/nodes/factory';
import { nodeToSubPaths } from '../../src/paths/geometry';
import { buildRadialContour } from '../../src/geometry/radialShape';
import { uniformCornerRadius } from '../../src/nodes/components/CornerRadius';

describe('nodeToSubPaths — radial primitive (derived via the 4.1 kernel)', () => {
  it('derives a closed, top-facing triangle contour for a 3-point polygon', () => {
    const node = createNode('polygon', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      radialShape: { pointCount: 3 },
    });
    const subPaths = nodeToSubPaths(node);
    expect(subPaths).toHaveLength(1);
    expect(subPaths[0]!.closed).toBe(true);
    // 3 outer vertices, sharp (cornerRadius default 0)
    expect(subPaths[0]!.vertices).toHaveLength(3);
    // top-facing: first vertex sits at the top-center of the box
    const first = subPaths[0]!.vertices[0]!;
    expect(first.x).toBeCloseTo(50, 5);
    expect(first.y).toBeCloseTo(0, 5);
  });

  it('derives a 10-vertex contour for a 5-point star', () => {
    const node = createNode('star', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      radialShape: { pointCount: 5, innerRatio: 0.382 },
    });
    const subPaths = nodeToSubPaths(node);
    expect(subPaths).toHaveLength(1);
    expect(subPaths[0]!.vertices).toHaveLength(10);
  });

  // The transported/rendered/exported contour is EXACTLY the kernel's output —
  // this is the invariant the render-core serializer and SVG export both rely on
  // (no re-derivation on any path). Covers count / ratio / transform + rounding.
  it('equals buildRadialContour exactly for a rounded, non-square star', () => {
    const node = createNode('star', {
      transform: { x: 0, y: 0, width: 160, height: 90, rotation: 0 },
      radialShape: { pointCount: 6, innerRatio: 0.45 },
      cornerRadius: { cornerRadius: uniformCornerRadius(10) },
      cornerSmoothing: { cornerSmoothing: 0.4 },
    });
    const subPaths = nodeToSubPaths(node);
    const expected = buildRadialContour({
      pointCount: 6,
      innerRatio: 0.45,
      width: 160,
      height: 90,
      cornerRadius: 10,
      cornerSmoothing: 0.4,
    });
    expect(expected).not.toBeNull();
    expect(subPaths).toHaveLength(1);
    expect(subPaths[0]).toEqual(expected);
  });

  it('reflects a transform width change in the derived contour (top-center follows the box)', () => {
    const node = createNode('polygon', {
      transform: { x: 0, y: 0, width: 240, height: 60, rotation: 0 },
      radialShape: { pointCount: 3 },
    });
    const first = nodeToSubPaths(node)[0]!.vertices[0]!;
    expect(first.x).toBeCloseTo(120, 5); // half of the new width
    expect(first.y).toBeCloseTo(0, 5);
  });
});
