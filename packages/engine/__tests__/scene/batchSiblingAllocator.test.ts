import { expect, it } from 'vitest';
import * as Y from 'yjs';
import { SceneGraph } from '../../src/scene/SceneGraph';
import { createStandaloneSceneGraph, createTestNode } from '../../src/testing';
import { SYS_PARENT_ID } from '../../src/scene/keys';

it.each(['reparent', 'recreate'] as const)(
  'removes stale destination membership after raw %s in the same transaction',
  (kind) => {
    const ydoc = new Y.Doc();
    const yNodes = ydoc.getMap<Y.Map<unknown>>('nodes');
    const graph = new SceneGraph(ydoc, yNodes, Symbol('test'));
    const add = (
      type: 'frame' | 'rect',
      id: string,
      parent?: string,
      index?: number,
    ) => {
      const node = createTestNode(type);
      node.id = id;
      graph.addNode(node, parent, index);
    };
    try {
      add('frame', 'a');
      add('frame', 'b');
      add('rect', 'x', 'b');
      add('rect', 'y', 'b');
      graph.batchUpdate(() => {
        add('rect', 'seed');
        if (kind === 'reparent') yNodes.get('x')!.set(SYS_PARENT_ID, 'a');
        else {
          yNodes.delete('x');
          add('rect', 'x', 'b');
        }
        graph.moveNode('x', 'b');
        add('rect', 'z', 'b', 1);
      });
      expect(graph.getChildIds('b')).toEqual(['y', 'z', 'x']);
    } finally {
      graph.destroy();
      ydoc.destroy();
    }
  },
);

it('drops old incarnations through repeated moves and reuses the allocator after a failed batch', () => {
  const graph = createStandaloneSceneGraph();
  try {
    for (const id of ['a', 'b', 'c']) {
      const node = createTestNode('rect');
      node.id = id;
      graph.addNode(node);
    }
    expect(() =>
      graph.batchUpdate(() => {
        for (let index = 0; index < 200; index++) graph.moveNode('b', null, 1);
        throw new Error('caller failed');
      }),
    ).toThrow('caller failed');
    graph.batchUpdate(() => {
      graph.moveNode('b', null);
      const node = createTestNode('rect');
      node.id = 'd';
      graph.addNode(node, null, 1);
    });
    expect(graph.getChildIds(null)).toEqual(['a', 'd', 'c', 'b']);
  } finally {
    graph.destroy();
  }
});
