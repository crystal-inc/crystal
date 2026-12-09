import { describe, expect, it } from 'vitest';
import { createStandaloneSceneGraph } from '../../src/testing';
import { distributeNodes } from '../../src/operations/distributeNodes';
import { createNode } from '../../src/nodes/factory';

describe('distributeNodes', () => {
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
});
