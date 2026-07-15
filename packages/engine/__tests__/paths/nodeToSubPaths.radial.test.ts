import { describe, it, expect } from 'vitest';
import { createNode } from '../../src/nodes/factory';
import { nodeToSubPaths } from '../../src/paths/geometry';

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
});
