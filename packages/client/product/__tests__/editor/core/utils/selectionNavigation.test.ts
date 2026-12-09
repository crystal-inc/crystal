import { describe, expect, it } from 'vitest';
import {
  createTestNode,
  createStandaloneSceneGraph,
} from '@repo/engine/testing';
import {
  currentScopeChildren,
  nextSibling,
  prevSibling,
} from '@/features/editor/core/utils/selectionNavigation';

function setup() {
  const graph = createStandaloneSceneGraph();
  graph.addNode({ ...createTestNode('frame'), id: 'f1' });
  graph.addNode({ ...createTestNode('rect'), id: 'a' }, 'f1');
  graph.addNode({ ...createTestNode('rect'), id: 'b' }, 'f1');
  graph.addNode({ ...createTestNode('rect'), id: 'c' }, 'f1');
  graph.addNode({ ...createTestNode('rect'), id: 'root-r' });
  return graph;
}

describe('selectionNavigation', () => {
  it('chooses the exact ordered root or child scope and filters hidden and locked members', () => {
    const graph = setup();
    for (const [selection, expected] of [
      [[], ['f1', 'root-r']],
      [['a'], ['a', 'b', 'c']],
      [
        ['a', 'b'],
        ['a', 'b', 'c'],
      ],
      [
        ['a', 'root-r'],
        ['f1', 'root-r'],
      ],
    ] as const) {
      expect([
        ...currentScopeChildren(graph, new Set<string>(selection)),
      ]).toEqual(expected);
    }

    graph.updateComponent('b', 'appearance', { visible: false });
    graph.updateComponent('c', 'appearance', { locked: true });
    expect([...currentScopeChildren(graph, new Set(['a']))]).toEqual(['a']);
  });

  it('wraps sibling traversal in both directions and refuses missing or lone siblings', () => {
    const graph = setup();
    expect(nextSibling(graph, 'a')).toEqual(['b']);
    expect(nextSibling(graph, 'b')).toEqual(['c']);
    expect(nextSibling(graph, 'c')).toEqual(['a']);
    expect(prevSibling(graph, 'a')).toEqual(['c']);
    expect(prevSibling(graph, 'b')).toEqual(['a']);
    expect(nextSibling(graph, 'missing')).toEqual([]);
    expect(prevSibling(graph, 'missing')).toEqual([]);

    graph.addNode({ ...createTestNode('frame'), id: 'single-parent' });
    graph.addNode({ ...createTestNode('rect'), id: 'only' }, 'single-parent');
    expect(nextSibling(graph, 'only')).toEqual([]);
    expect(prevSibling(graph, 'only')).toEqual([]);
  });
});
