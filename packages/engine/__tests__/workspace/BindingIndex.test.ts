import { describe, it, expect, beforeEach } from 'vitest';
import { VariableBindingIndex } from '../../src/workspace/components/BindingIndex';
import { SceneGraph } from '../../src/scene/SceneGraph';
import { createNode } from '../../src/nodes/factory';
import { setIdGenerator } from '@repo/shared/utils/id';

let counter = 0;
beforeEach(() => {
  counter = 0;
  setIdGenerator(() => `id_${++counter}`);
});

describe('VariableBindingIndex', () => {
  describe('track / untrack', () => {
    it('tracks a binding and returns it via getNodesForVariable', () => {
      const idx = new VariableBindingIndex();
      idx.track('color.primary', 'page1', 'node1');

      const refs = idx.getNodesForVariable('color.primary');
      expect(refs).toEqual([{ pageId: 'page1', nodeId: 'node1' }]);
    });

    it('deduplicates identical track calls', () => {
      const idx = new VariableBindingIndex();
      idx.track('color.primary', 'page1', 'node1');
      idx.track('color.primary', 'page1', 'node1');

      expect(idx.getNodesForVariable('color.primary')).toHaveLength(1);
    });

    it('tracks multiple nodes for the same variable', () => {
      const idx = new VariableBindingIndex();
      idx.track('color.primary', 'page1', 'node1');
      idx.track('color.primary', 'page1', 'node2');
      idx.track('color.primary', 'page2', 'node3');

      const refs = idx.getNodesForVariable('color.primary');
      expect(refs).toHaveLength(3);
    });

    it('untracks a specific binding', () => {
      const idx = new VariableBindingIndex();
      idx.track('color.primary', 'page1', 'node1');
      idx.track('color.primary', 'page1', 'node2');

      idx.untrack('color.primary', 'page1', 'node1');

      const refs = idx.getNodesForVariable('color.primary');
      expect(refs).toEqual([{ pageId: 'page1', nodeId: 'node2' }]);
    });

    it('removes the variablePath key when last ref is untracked', () => {
      const idx = new VariableBindingIndex();
      idx.track('color.primary', 'page1', 'node1');
      idx.untrack('color.primary', 'page1', 'node1');

      expect(idx.getNodesForVariable('color.primary')).toHaveLength(0);
    });

    it('untrack is a no-op for non-existent paths', () => {
      const idx = new VariableBindingIndex();
      idx.untrack('nonexistent', 'page1', 'node1');
      expect(idx.getNodesForVariable('nonexistent')).toHaveLength(0);
    });
  });

  describe('untrackNode', () => {
    it('removes all bindings for a specific node across all paths', () => {
      const idx = new VariableBindingIndex();
      idx.track('color.primary', 'page1', 'node1');
      idx.track('size.large', 'page1', 'node1');
      idx.track('color.primary', 'page1', 'node2');

      idx.untrackNode('page1', 'node1');

      expect(idx.getNodesForVariable('color.primary')).toEqual([
        { pageId: 'page1', nodeId: 'node2' },
      ]);
      expect(idx.getNodesForVariable('size.large')).toHaveLength(0);
    });

    it('only removes matching pageId + nodeId pair', () => {
      const idx = new VariableBindingIndex();
      idx.track('color.primary', 'page1', 'node1');
      idx.track('color.primary', 'page2', 'node1');

      idx.untrackNode('page1', 'node1');

      const refs = idx.getNodesForVariable('color.primary');
      expect(refs).toEqual([{ pageId: 'page2', nodeId: 'node1' }]);
    });
  });

  describe('clear', () => {
    it('removes all entries', () => {
      const idx = new VariableBindingIndex();
      idx.track('color.primary', 'page1', 'node1');
      idx.track('size.large', 'page2', 'node2');

      idx.clear();

      expect(idx.getNodesForVariable('color.primary')).toHaveLength(0);
      expect(idx.getNodesForVariable('size.large')).toHaveLength(0);
    });
  });

  describe('getNodesForVariable', () => {
    it('returns empty array for unknown variable', () => {
      const idx = new VariableBindingIndex();
      expect(idx.getNodesForVariable('unknown.path')).toHaveLength(0);
    });
  });

  describe('removePage', () => {
    it('removes all entries for a specific page', () => {
      const idx = new VariableBindingIndex();
      idx.track('color.primary', 'page1', 'node1');
      idx.track('color.primary', 'page2', 'node2');
      idx.track('size.large', 'page1', 'node3');

      idx.removePage('page1');

      expect(idx.getNodesForVariable('color.primary')).toEqual([
        { pageId: 'page2', nodeId: 'node2' },
      ]);
      expect(idx.getNodesForVariable('size.large')).toHaveLength(0);
    });
  });

  describe('rebuildPage', () => {
    it('rebuilds index from graph nodes with variableBindings', () => {
      const idx = new VariableBindingIndex();
      const graph = new SceneGraph();

      const node = createNode('rect');
      graph.addNode(node);
      graph.updateComponent(node.id, 'variableBindings', {
        bindings: {
          'fill:0:paint': { variablePath: 'color.primary', expectedType: 'color' },
          'transform:width': { variablePath: 'size.width', expectedType: 'number' },
        },
      });

      idx.rebuildPage('page1', graph);

      expect(idx.getNodesForVariable('color.primary')).toEqual([
        { pageId: 'page1', nodeId: node.id },
      ]);
      expect(idx.getNodesForVariable('size.width')).toEqual([
        { pageId: 'page1', nodeId: node.id },
      ]);
    });

    it('clears previous page entries before rebuilding', () => {
      const idx = new VariableBindingIndex();
      idx.track('old.path', 'page1', 'old-node');

      const graph = new SceneGraph();
      const node = createNode('rect');
      graph.addNode(node);
      graph.updateComponent(node.id, 'variableBindings', {
        bindings: {
          'fill:0:paint': { variablePath: 'new.path', expectedType: 'color' },
        },
      });

      idx.rebuildPage('page1', graph);

      expect(idx.getNodesForVariable('old.path')).toHaveLength(0);
      expect(idx.getNodesForVariable('new.path')).toHaveLength(1);
    });

    it('preserves entries from other pages', () => {
      const idx = new VariableBindingIndex();
      idx.track('color.primary', 'page2', 'node-on-page2');

      const graph = new SceneGraph();
      idx.rebuildPage('page1', graph);

      expect(idx.getNodesForVariable('color.primary')).toEqual([
        { pageId: 'page2', nodeId: 'node-on-page2' },
      ]);
    });

    it('handles empty graph', () => {
      const idx = new VariableBindingIndex();
      idx.track('color.primary', 'page1', 'old-node');

      const graph = new SceneGraph();
      idx.rebuildPage('page1', graph);

      expect(idx.getNodesForVariable('color.primary')).toHaveLength(0);
    });
  });

  describe('createHooksForPage', () => {
    it('tracks bindings when node with variableBindings is added', () => {
      const idx = new VariableBindingIndex();
      const graph = new SceneGraph();
      const hooks = idx.createHooksForPage('page1', () => graph);
      graph.setHooks(hooks);

      const node = createNode('rect');
      node.components.variableBindings = {
        bindings: {
          'fill:0:paint': { variablePath: 'color.primary', expectedType: 'color' },
        },
      };
      graph.addNode(node);

      expect(idx.getNodesForVariable('color.primary')).toEqual([
        { pageId: 'page1', nodeId: node.id },
      ]);
    });

    it('untracks bindings when node is removed', () => {
      const idx = new VariableBindingIndex();
      const graph = new SceneGraph();
      const hooks = idx.createHooksForPage('page1', () => graph);
      graph.setHooks(hooks);

      const node = createNode('rect');
      node.components.variableBindings = {
        bindings: {
          'fill:0:paint': { variablePath: 'color.primary', expectedType: 'color' },
        },
      };
      graph.addNode(node);
      graph.removeNode(node.id);

      expect(idx.getNodesForVariable('color.primary')).toHaveLength(0);
    });

    it('updates tracking when variableBindings component changes', () => {
      const idx = new VariableBindingIndex();
      const graph = new SceneGraph();
      const hooks = idx.createHooksForPage('page1', () => graph);
      graph.setHooks(hooks);

      const node = createNode('rect');
      graph.addNode(node);

      // Add variableBindings
      graph.updateComponent(node.id, 'variableBindings', {
        bindings: {
          'fill:0:paint': { variablePath: 'color.primary', expectedType: 'color' },
        },
      });

      expect(idx.getNodesForVariable('color.primary')).toEqual([
        { pageId: 'page1', nodeId: node.id },
      ]);

      // Change binding to a different variable
      graph.updateComponent(node.id, 'variableBindings', {
        bindings: {
          'fill:0:paint': { variablePath: 'color.secondary', expectedType: 'color' },
        },
      });

      expect(idx.getNodesForVariable('color.primary')).toHaveLength(0);
      expect(idx.getNodesForVariable('color.secondary')).toEqual([
        { pageId: 'page1', nodeId: node.id },
      ]);
    });

    it('does not track for unrelated component changes', () => {
      const idx = new VariableBindingIndex();
      const graph = new SceneGraph();
      const hooks = idx.createHooksForPage('page1', () => graph);
      graph.setHooks(hooks);

      const node = createNode('rect');
      graph.addNode(node);
      graph.updateComponent(node.id, 'transform', { x: 100 });

      expect(idx.getNodesForVariable('anything')).toHaveLength(0);
    });
  });
});
