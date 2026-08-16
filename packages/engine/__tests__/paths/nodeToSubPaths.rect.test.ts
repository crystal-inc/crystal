/**
 * `nodeToSubPaths` is the one place a shape's outline is described, so a
 * rectangle's contour has to know what the rectangle actually looks like — its
 * corner radius and its corner smoothing — and not just where its box is.
 */
import { describe, expect, it } from 'vitest';
import { uniformValue, perCornerValue } from '@repo/shared';
import { createNode } from '../../src/nodes/factory';
import { nodeToSubPaths } from '../../src/paths/geometry';
import { rectToSubPath } from '../../src/paths/conversion';
import type { BaseNode } from '../../src/nodes/types';

function rectNode(
  width: number,
  height: number,
  components: Partial<BaseNode['components']> = {},
): BaseNode {
  const node = createNode('rect', { transform: { width, height } });
  return { ...node, components: { ...node.components, ...components } };
}

const BOX = { x: 0, y: 0, width: 200, height: 120 };

describe('nodeToSubPaths — rectangle contour', () => {
  it('is the plain box when no corner radius is set', () => {
    const subPaths = nodeToSubPaths(rectNode(200, 120));

    expect(subPaths).toHaveLength(1);
    expect(subPaths[0]!.vertices.map((v) => [v.x, v.y])).toEqual([
      [0, 0],
      [200, 0],
      [200, 120],
      [0, 120],
    ]);
  });

  it('honours a uniform corner radius', () => {
    const subPaths = nodeToSubPaths(
      rectNode(200, 120, {
        cornerRadius: { cornerRadius: uniformValue(20) },
      }),
    );

    expect(subPaths[0]).toEqual(
      rectToSubPath(BOX, {
        cornerRadii: {
          topLeft: 20,
          topRight: 20,
          bottomRight: 20,
          bottomLeft: 20,
        },
        cornerSmoothing: 0,
      }),
    );
    // Two tangent anchors per corner, 20 back along each edge from the box.
    expect(subPaths[0]!.vertices).toHaveLength(8);
    expect(subPaths[0]!.vertices.map((v) => [v.x, v.y])).toEqual([
      [0, 20],
      [20, 0],
      [180, 0],
      [200, 20],
      [200, 100],
      [180, 120],
      [20, 120],
      [0, 100],
    ]);
  });

  it('honours per-corner radii', () => {
    const subPaths = nodeToSubPaths(
      rectNode(200, 120, {
        cornerRadius: {
          cornerRadius: perCornerValue({
            topLeft: 10,
            topRight: 0,
            bottomRight: 30,
            bottomLeft: 0,
          }),
        },
      }),
    );

    // The two zero corners stay single sharp vertices; the other two round.
    expect(subPaths[0]!.vertices.map((v) => [v.x, v.y])).toEqual([
      [0, 10],
      [10, 0],
      [200, 0],
      [200, 90],
      [170, 120],
      [0, 120],
    ]);
  });

  it('honours corner smoothing, which the plain rounded box cannot express', () => {
    const rounded = nodeToSubPaths(
      rectNode(200, 120, {
        cornerRadius: { cornerRadius: uniformValue(20) },
      }),
    )[0]!;
    const smoothed = nodeToSubPaths(
      rectNode(200, 120, {
        cornerRadius: { cornerRadius: uniformValue(20) },
        cornerSmoothing: { cornerSmoothing: 0.6 },
      }),
    )[0]!;

    expect(smoothed).not.toEqual(rounded);
    // Four anchors per corner: a zero-curvature onset, the arc, and the outset.
    expect(smoothed.vertices).toHaveLength(16);
    // The corner now reaches (1 + 0.6) · 20 = 32 along each edge…
    expect(smoothed.vertices[0]!.x).toBeCloseTo(0, 9);
    expect(smoothed.vertices[0]!.y).toBeCloseTo(32, 9);
    // …and its control point next to the straight edge lies ON that edge.
    expect(
      smoothed.vertices[0]!.x + smoothed.vertices[0]!.handleOut!.x,
    ).toBeCloseTo(0, 9);
  });

  it('reduces a radius past its share of the edges rather than drawing past them', () => {
    const subPaths = nodeToSubPaths(
      rectNode(200, 120, {
        cornerRadius: { cornerRadius: uniformValue(5000) },
        cornerSmoothing: { cornerSmoothing: 1 },
      }),
    );

    // The short edge is 120, split evenly, so no corner may exceed 60 — and at
    // that radius there is no budget left over for smoothing either.
    expect(subPaths[0]!.vertices.map((v) => [v.x, v.y])).toEqual([
      [0, 60],
      [60, 0],
      [140, 0],
      [200, 60],
      [200, 60],
      [140, 120],
      [60, 120],
      [0, 60],
    ]);
  });
});
