import { describe, expect, it, beforeEach } from 'vitest';
import { setIdGenerator } from '@repo/shared';
import { perSideStrokeWeight } from '@repo/paint';
import { createStandaloneSceneGraph } from '../../src/testing';
import { createNode } from '../../src/nodes/factory';
import { getNodeStrokeOutset, getNodeVisualBounds } from '../../src/geometry/bounds';

let counter = 0;
beforeEach(() => {
  counter = 0;
  setIdGenerator(() => `n${++counter}`);
});

const solidBlack = { type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } } as const;

describe('per-side stroke bounds', () => {
  it('getNodeVisualBounds extends by the per-side widths (outside), not the scalar max', () => {
    const graph = createStandaloneSceneGraph();
    const node = createNode('rect', { transform: { x: 100, y: 100, width: 200, height: 200 } });
    node.components.strokes = {
      strokes: [
        {
          paint: solidBlack,
          weight: perSideStrokeWeight({ top: 10, right: 2, bottom: 4, left: 6 }),
          opacity: 1,
          position: 'outside',
          visible: true,
        },
      ],
    };
    graph.addNode(node);

    expect(getNodeVisualBounds(graph, node.id)).toEqual({
      x: 100 - 6, // left
      y: 100 - 10, // top
      width: 200 + 6 + 2, // left + right
      height: 200 + 10 + 4, // top + bottom
    });
  });

  it('center per-side stroke extends by half of each side', () => {
    const graph = createStandaloneSceneGraph();
    const node = createNode('rect', { transform: { x: 100, y: 100, width: 200, height: 200 } });
    node.components.strokes = {
      strokes: [
        {
          paint: solidBlack,
          weight: perSideStrokeWeight({ top: 10, right: 2, bottom: 4, left: 6 }),
          opacity: 1,
          position: 'center',
          visible: true,
        },
      ],
    };
    graph.addNode(node);

    expect(getNodeVisualBounds(graph, node.id)).toEqual({
      x: 100 - 3, // left/2
      y: 100 - 5, // top/2
      width: 200 + 3 + 1, // (left + right) / 2
      height: 200 + 5 + 2, // (top + bottom) / 2
    });
  });

  it('inside per-side stroke leaves the box unchanged', () => {
    const graph = createStandaloneSceneGraph();
    const node = createNode('rect', { transform: { x: 100, y: 100, width: 200, height: 200 } });
    node.components.strokes = {
      strokes: [
        {
          paint: solidBlack,
          weight: perSideStrokeWeight({ top: 10, right: 2, bottom: 4, left: 6 }),
          opacity: 1,
          position: 'inside',
          visible: true,
        },
      ],
    };
    graph.addNode(node);

    expect(getNodeVisualBounds(graph, node.id)).toEqual({ x: 100, y: 100, width: 200, height: 200 });
  });

  it('getNodeStrokeOutset (scalar) still reduces a per-side weight to its max reach', () => {
    const node = createNode('rect', { transform: { x: 0, y: 0, width: 200, height: 200 } });
    node.components.strokes = {
      strokes: [
        {
          paint: solidBlack,
          weight: perSideStrokeWeight({ top: 10, right: 2, bottom: 4, left: 6 }),
          opacity: 1,
          position: 'outside',
          visible: true,
        },
      ],
    };
    expect(getNodeStrokeOutset(node)).toBe(10);
  });
});
