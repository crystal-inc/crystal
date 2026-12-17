import { describe, expect, it } from 'vitest';
import { createStandaloneSceneGraph } from '../../src/testing';
import {
  canDistributeNodes,
  distributeNodes,
} from '../../src/operations/distributeNodes';
import { createNode } from '../../src/nodes/factory';
import { getNodeWorldBounds } from '../../src/geometry';

describe('distributeNodes', () => {
  it('moves a layer selected with its ancestor only once, with that ancestor', () => {
    const graph = createStandaloneSceneGraph();
    for (const [id, x] of [
      ['a', 0],
      ['b', 30],
      ['c', 100],
    ] as const) {
      graph.addNode({
        ...createNode('frame', {
          transform: { x, y: 0, width: 10, height: 10, rotation: 0 },
        }),
        id,
      });
    }
    graph.addNode(
      {
        ...createNode('rect', {
          transform: { x: 2, y: 2, width: 4, height: 4, rotation: 0 },
        }),
        id: 'inside-b',
      },
      'b',
    );
    const r = distributeNodes(graph, ['a', 'b', 'inside-b', 'c'], 'horizontal');
    expect(r.get('b')).toEqual({ x: 50 });
    expect(r.has('inside-b')).toBe(false);

    // A descendant does not count towards the three a distribute needs.
    expect(canDistributeNodes(graph, ['a', 'b', 'inside-b'])).toBe(false);
    expect(
      distributeNodes(graph, ['a', 'b', 'inside-b'], 'horizontal').size,
    ).toBe(0);
    expect(canDistributeNodes(graph, ['a', 'b', 'inside-b', 'c'])).toBe(true);
  });

  it('returns empty map when ids.length < 3', () => {
    const graph = createStandaloneSceneGraph();
    expect(distributeNodes(graph, [], 'horizontal').size).toBe(0);
    expect(distributeNodes(graph, ['a'], 'horizontal').size).toBe(0);
    expect(distributeNodes(graph, ['a', 'b'], 'horizontal').size).toBe(0);
  });

  it('equalises horizontal gaps between three nodes', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode({
      ...createNode('rect', {
        transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
      }),
      id: 'a',
    });
    graph.addNode({
      ...createNode('rect', {
        transform: { x: 30, y: 0, width: 10, height: 10, rotation: 0 },
      }),
      id: 'b',
    });
    graph.addNode({
      ...createNode('rect', {
        transform: { x: 100, y: 0, width: 10, height: 10, rotation: 0 },
      }),
      id: 'c',
    });
    const r = distributeNodes(graph, ['a', 'b', 'c'], 'horizontal');
    // total span = 110 - 0 = 110, total width = 30, total gap = 80, per gap = 40
    // a stays at x=0; c stays at x=100; b → x = 0 + 10 + 40 = 50
    expect(r.get('a')).toBeUndefined();
    expect(r.get('c')).toBeUndefined();
    expect(r.get('b')!.x).toBe(50);
  });

  it('is a no-op when total span is zero', () => {
    const graph = createStandaloneSceneGraph();
    for (const id of ['a', 'b', 'c']) {
      graph.addNode({
        ...createNode('rect', {
          transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
        }),
        id,
      });
    }
    expect(distributeNodes(graph, ['a', 'b', 'c'], 'horizontal').size).toBe(0);
  });

  it('distributes nodes inside a frame at (100,100) in world space', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode({
      ...createNode('frame', {
        transform: { x: 100, y: 100, width: 400, height: 400, rotation: 0 },
      }),
      id: 'f',
    });
    graph.addNode({
      ...createNode('rect', {
        transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
      }),
      id: 'a',
    });
    for (const [id, x] of [
      ['b', 30],
      ['c', 100],
    ] as const) {
      graph.addNode(
        {
          ...createNode('rect', {
            transform: { x, y: 0, width: 10, height: 10, rotation: 0 },
          }),
          id,
        },
        'f',
      );
    }
    // World starts: a = 0, b = 130, c = 200. Span 210, sizes 30, gap 90.
    const r = distributeNodes(graph, ['a', 'b', 'c'], 'horizontal');
    expect(r.get('b')).toEqual({ x: 0 });
    for (const [id, partial] of r)
      graph.updateComponent(id, 'transform', partial);
    expect(getNodeWorldBounds(graph, 'b').x).toBe(100);
  });
});
