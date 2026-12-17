import { describe, expect, it } from 'vitest';
import {
  createTestNode,
  createStandaloneSceneGraph,
} from '@repo/engine/testing';
import {
  childrenOfSelection,
  currentScopeChildren,
  nextSibling,
  parentsOfSelection,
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

  it('Enter descends into every selected container, keeping leaves and skipping hidden or locked children', () => {
    const graph = setup();
    expect(childrenOfSelection(graph, new Set(['f1']))).toEqual([
      'a',
      'b',
      'c',
    ]);
    expect(childrenOfSelection(graph, new Set(['f1', 'root-r']))).toEqual([
      'a',
      'b',
      'c',
      'root-r',
    ]);
    graph.updateComponent('b', 'appearance', { visible: false });
    graph.updateComponent('c', 'appearance', { locked: true });
    expect(childrenOfSelection(graph, new Set(['f1']))).toEqual(['a']);
    // Nothing to descend into: the caller leaves the selection alone.
    expect(childrenOfSelection(graph, new Set(['root-r']))).toEqual([]);
    expect(childrenOfSelection(graph, new Set())).toEqual([]);
    graph.updateComponent('a', 'appearance', { visible: false });
    expect(childrenOfSelection(graph, new Set(['f1']))).toEqual([]);
  });

  it('Shift+Enter climbs to each parent once, keeping top-level nodes', () => {
    const graph = setup();
    expect(parentsOfSelection(graph, new Set(['a']))).toEqual(['f1']);
    expect(parentsOfSelection(graph, new Set(['a', 'b']))).toEqual(['f1']);
    expect(parentsOfSelection(graph, new Set(['a', 'root-r']))).toEqual([
      'f1',
      'root-r',
    ]);
    // Already at the top: nothing changes.
    expect(parentsOfSelection(graph, new Set(['root-r', 'f1']))).toEqual([]);
    expect(parentsOfSelection(graph, new Set())).toEqual([]);
  });

  it('skips hidden and locked siblings exactly like the Cmd+A scope', () => {
    const graph = setup();
    graph.updateComponent('b', 'appearance', { visible: false });
    expect(nextSibling(graph, 'a')).toEqual(['c']);
    expect(prevSibling(graph, 'c')).toEqual(['a']);

    graph.updateComponent('c', 'appearance', { locked: true });
    expect(nextSibling(graph, 'a')).toEqual([]);
    expect(prevSibling(graph, 'a')).toEqual([]);
    // A hidden layer selected from the layers panel still steps to a navigable one.
    expect(nextSibling(graph, 'b')).toEqual(['a']);
  });
});
