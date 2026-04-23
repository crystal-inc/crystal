import { describe, it, expect } from 'vitest';
import * as Y from 'yjs';
import { VariableBindingIndex } from '../src/indexes/BindingIndex';
import { SceneGraph } from '../src/scene/SceneGraph';
import type { BaseNode } from '@repo/engine/nodes';

const ORIGIN = Symbol('test-origin');

function freshGraph() {
  const ydoc = new Y.Doc();
  const yNodes = ydoc.getMap<Y.Map<unknown>>('nodes');
  const graph = new SceneGraph(ydoc, yNodes, ORIGIN);
  return { ydoc, yNodes, graph };
}

function binding(path: string) {
  return { variablePath: path, expectedType: 'color' };
}

function rectWithBindings(
  id: string,
  bindings: Record<string, { variablePath: string; expectedType: string }>,
): BaseNode {
  return {
    id,
    type: 'rect',
    name: 'Rect',
    parentId: null,
    components: {
      transform: { x: 0, y: 0, width: 100, height: 50, rotation: 0 },
      appearance: { opacity: 1, visible: true, locked: false, blendMode: 'normal' },
      variableBindings: { bindings },
    },
  };
}

describe('VariableBindingIndex', () => {
  describe('track / untrack', () => {
    it('round-trips a single binding', () => {
      const index = new VariableBindingIndex();
      index.track('color.primary', 'p1', 'n1');
      expect(index.getNodesForVariable('color.primary')).toEqual([
        { pageId: 'p1', nodeId: 'n1' },
      ]);
      index.untrack('color.primary', 'p1', 'n1');
      expect(index.getNodesForVariable('color.primary')).toEqual([]);
    });

    it('untrackNode wipes all paths for one node in O(paths)', () => {
      const index = new VariableBindingIndex();
      index.track('a', 'p1', 'n1');
      index.track('b', 'p1', 'n1');
      index.track('a', 'p1', 'n2');
      index.untrackNode('p1', 'n1');
      expect(index.getNodesForVariable('a')).toEqual([{ pageId: 'p1', nodeId: 'n2' }]);
      expect(index.getNodesForVariable('b')).toEqual([]);
    });

    it('ignores duplicate track calls', () => {
      const index = new VariableBindingIndex();
      index.track('a', 'p1', 'n1');
      index.track('a', 'p1', 'n1');
      expect(index.getNodesForVariable('a')).toHaveLength(1);
    });
  });

  describe('hooks diff-update', () => {
    it('onNodeAdded tracks every binding on the new node', () => {
      const { graph } = freshGraph();
      const index = new VariableBindingIndex();
      graph.setHooks(index.createHooksForPage('p1', () => graph));
      graph.addNode(rectWithBindings('n1', { fill: binding('color.primary') }));
      expect(index.getNodesForVariable('color.primary')).toEqual([
        { pageId: 'p1', nodeId: 'n1' },
      ]);
    });

    it('onComponentChanged updates only the delta (old path gone, new path added)', () => {
      const { graph } = freshGraph();
      const index = new VariableBindingIndex();
      graph.setHooks(index.createHooksForPage('p1', () => graph));
      graph.addNode(rectWithBindings('n1', { fill: binding('a') }));
      expect(index.getNodesForVariable('a')).toHaveLength(1);
      graph.updateComponent('n1', 'variableBindings', {
        bindings: { fill: binding('b') },
      });
      expect(index.getNodesForVariable('a')).toEqual([]);
      expect(index.getNodesForVariable('b')).toEqual([{ pageId: 'p1', nodeId: 'n1' }]);
    });

    it('onNodeRemoved wipes all bindings for that node', () => {
      const { graph } = freshGraph();
      const index = new VariableBindingIndex();
      graph.setHooks(index.createHooksForPage('p1', () => graph));
      graph.addNode(
        rectWithBindings('n1', {
          fill: binding('a'),
          stroke: binding('b'),
        }),
      );
      graph.removeNode('n1');
      expect(index.getNodesForVariable('a')).toEqual([]);
      expect(index.getNodesForVariable('b')).toEqual([]);
    });
  });

  describe('removePage', () => {
    it('wipes only entries for the removed page; other pages untouched', () => {
      const index = new VariableBindingIndex();
      index.track('color.primary', 'p1', 'n1');
      index.track('color.primary', 'p2', 'n2');
      index.removePage('p1');
      expect(index.getNodesForVariable('color.primary')).toEqual([
        { pageId: 'p2', nodeId: 'n2' },
      ]);
    });
  });

  describe('rebuildPage', () => {
    it('scans the graph and seeds the index', () => {
      const { graph } = freshGraph();
      graph.addNode(rectWithBindings('n1', { fill: binding('a') }));
      const index = new VariableBindingIndex();
      index.rebuildPage('p1', graph);
      expect(index.getNodesForVariable('a')).toEqual([{ pageId: 'p1', nodeId: 'n1' }]);
    });
  });
});
