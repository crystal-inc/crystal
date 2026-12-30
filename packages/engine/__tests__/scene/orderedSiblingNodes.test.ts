import { describe, expect, it, vi } from 'vitest';
import { createNode } from '../../src/nodes/factory';
import { orderedSiblingNodes } from '../../src/scene/orderedSiblingNodes';
import { createStandaloneSceneGraph } from '../../src/testing';

function scene() {
  const graph = createStandaloneSceneGraph();
  const add = (id: string, parent?: string) =>
    graph.addNode({ ...createNode('frame'), id }, parent);
  add('back');
  add('holder');
  add('low', 'holder');
  add('group', 'holder');
  add('deep', 'group');
  add('high', 'holder');
  add('front');
  return graph;
}

describe('orderedSiblingNodes', () => {
  it.each([
    [
      ['front', 'back'],
      ['back', 'front'],
    ],
    [
      ['high', 'low'],
      ['low', 'high'],
    ],
    [
      ['back', 'front', 'high', 'deep', 'low'],
      ['back', 'low', 'deep', 'high', 'front'],
    ],
    [
      ['deep', 'high'],
      ['deep', 'high'],
    ],
    [['deep'], ['deep']],
  ])('orders %j as they lie in the tree', (ids, expected) => {
    const graph = scene();
    const nodes = ids.map((id) => graph.getNode(id)!);
    expect(orderedSiblingNodes(graph, nodes).map(({ id }) => id)).toEqual(
      expected,
    );
  });

  it('reads only the sibling lists where the paths part', () => {
    const graph = scene();
    const read = vi.spyOn(graph, 'getChildIds');
    const nodes = ['high', 'deep'].map((id) => graph.getNode(id)!);
    read.mockClear();
    orderedSiblingNodes(graph, nodes);
    expect(read.mock.calls).toEqual([['holder']]);
  });

  it('keeps a node the tree does not list', () => {
    const graph = scene();
    const nodes = ['front', 'back'].map((id) => graph.getNode(id)!);
    const lost = { ...nodes[0]!, id: 'lost' };
    expect(
      orderedSiblingNodes(graph, [lost, ...nodes]).map(({ id }) => id),
    ).toEqual(['back', 'front', 'lost']);
  });
});
