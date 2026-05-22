import { describe, expect, it } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createNode } from '@repo/engine/nodes';
import {
  currentScopeChildren,
  nextSibling,
  prevSibling,
  uniqueParentOrClear,
} from '@/features/editor/core/utils/selectionNavigation';

function setup() {
  const graph = createStandaloneSceneGraph();
  graph.addNode({ ...createNode('frame'), id: 'f1' });
  graph.addNode({ ...createNode('rect'), id: 'a' }, 'f1');
  graph.addNode({ ...createNode('rect'), id: 'b' }, 'f1');
  graph.addNode({ ...createNode('rect'), id: 'c' }, 'f1');
  graph.addNode({ ...createNode('rect'), id: 'root-r' });
  return graph;
}

describe('selectionNavigation', () => {
  describe('currentScopeChildren', () => {
    it('returns root ids when nothing is selected', () => {
      const graph = setup();
      const result = currentScopeChildren(graph, new Set());
      expect([...result]).toEqual(['f1', 'root-r']);
    });

    it('returns siblings of a single selected node', () => {
      const graph = setup();
      const result = currentScopeChildren(graph, new Set(['a']));
      expect([...result]).toEqual(['a', 'b', 'c']);
    });

    it('returns siblings when the whole shared-parent group is selected', () => {
      const graph = setup();
      const result = currentScopeChildren(graph, new Set(['a', 'b']));
      expect([...result]).toEqual(['a', 'b', 'c']);
    });

    it('falls back to root when selection crosses parents', () => {
      const graph = setup();
      const result = currentScopeChildren(graph, new Set(['a', 'root-r']));
      expect([...result]).toEqual(['f1', 'root-r']);
    });

    it('skips hidden and locked nodes', () => {
      const graph = setup();
      graph.updateComponent('b', 'appearance', { visible: false });
      graph.updateComponent('c', 'appearance', { locked: true });
      const result = currentScopeChildren(graph, new Set(['a']));
      expect([...result]).toEqual(['a']);
    });
  });

  describe('nextSibling / prevSibling', () => {
    it('cycles forward and back through siblings', () => {
      const graph = setup();
      expect(nextSibling(graph, 'a')).toEqual(['b']);
      expect(nextSibling(graph, 'b')).toEqual(['c']);
      expect(nextSibling(graph, 'c')).toEqual(['a']); // wraps
      expect(prevSibling(graph, 'a')).toEqual(['c']); // wraps
      expect(prevSibling(graph, 'b')).toEqual(['a']);
    });

    it('returns empty when the node is alone in its parent', () => {
      const graph = createStandaloneSceneGraph();
      graph.addNode({ ...createNode('frame'), id: 'f' });
      graph.addNode({ ...createNode('rect'), id: 'only' }, 'f');
      expect(nextSibling(graph, 'only')).toEqual([]);
      expect(prevSibling(graph, 'only')).toEqual([]);
    });

    it('returns empty for unknown ids', () => {
      const graph = setup();
      expect(nextSibling(graph, 'missing')).toEqual([]);
      expect(prevSibling(graph, 'missing')).toEqual([]);
    });
  });

  describe('uniqueParentOrClear', () => {
    it('returns the shared parent id when every node shares one', () => {
      const graph = setup();
      expect([...uniqueParentOrClear(graph, ['a', 'b'])]).toEqual(['f1']);
    });

    it('returns empty when the shared parent is root', () => {
      const graph = setup();
      expect(uniqueParentOrClear(graph, ['f1', 'root-r'])).toEqual([]);
    });

    it('returns empty when selection crosses parents', () => {
      const graph = setup();
      expect(uniqueParentOrClear(graph, ['a', 'root-r'])).toEqual([]);
    });

    it('returns empty for empty input', () => {
      const graph = setup();
      expect(uniqueParentOrClear(graph, [])).toEqual([]);
    });
  });
});
