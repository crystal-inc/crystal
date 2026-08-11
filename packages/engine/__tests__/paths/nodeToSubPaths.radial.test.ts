import { uniformValue } from '@repo/shared';
import { describe, it, expect } from 'vitest';
import { createNode } from '../../src/nodes/factory';
import { nodeToSubPaths } from '../../src/paths/geometry';
import { buildRadialContour } from '../../src/geometry/radialShape';

describe('nodeToSubPaths — radial primitive (derived via the 4.1 kernel)', () => {
  it('retains non-radial primitive conversion for export and boolean consumers', () => {
    const rect = createNode('rect', {
      transform: { x: 0, y: 0, width: 80, height: 40, rotation: 0 },
    });
    const ellipse = createNode('ellipse', {
      transform: { x: 0, y: 0, width: 80, height: 40, rotation: 0 },
    });
    const line = createNode('line', {
      transform: { x: 0, y: 0, width: 80, height: 40, rotation: 0 },
      points: {
        points: [
          [0, 0],
          [80, 40],
        ],
      },
    });
    const authored = {
      closed: true,
      vertices: [
        {
          x: 0,
          y: 0,
          handleIn: null,
          handleOut: null,
          vertexType: 'straight' as const,
        },
        {
          x: 80,
          y: 0,
          handleIn: null,
          handleOut: null,
          vertexType: 'straight' as const,
        },
        {
          x: 0,
          y: 40,
          handleIn: null,
          handleOut: null,
          vertexType: 'straight' as const,
        },
      ],
    };
    const path = createNode('path', {
      transform: { x: 0, y: 0, width: 80, height: 40, rotation: 0 },
      path: { fillRule: 'nonzero', subPaths: [authored] },
    });

    expect(nodeToSubPaths(rect)[0]).toMatchObject({
      closed: true,
      vertices: [
        { x: 0, y: 0 },
        { x: 80, y: 0 },
        { x: 80, y: 40 },
        { x: 0, y: 40 },
      ],
    });
    expect(nodeToSubPaths(ellipse)[0]).toMatchObject({
      closed: true,
      vertices: [
        { x: 40, y: 0 },
        { x: 80, y: 20 },
        { x: 40, y: 40 },
        { x: 0, y: 20 },
      ],
    });
    expect(nodeToSubPaths(line)[0]).toMatchObject({
      closed: false,
      vertices: [
        { x: 0, y: 0 },
        { x: 80, y: 40 },
      ],
    });
    expect(nodeToSubPaths(path)).toEqual([authored]);
  });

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

  // Engine-only consumers (SVG/export/boolean/flatten) derive this contour from
  // the shared kernel. Renderer transport instead carries RADIAL parameters.
  it('equals buildRadialContour exactly for a rounded, non-square star', () => {
    const node = createNode('star', {
      transform: { x: 0, y: 0, width: 160, height: 90, rotation: 0 },
      radialShape: { pointCount: 6, innerRatio: 0.45 },
      cornerRadius: { cornerRadius: uniformValue(10) },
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
