import { describe, it, expect } from 'vitest';
import * as Y from 'yjs';
import { ComponentRegistry } from '../src/indexes/ComponentRegistry';
import { SceneGraph } from '../src/scene/SceneGraph';
import type { BaseNode } from '@repo/engine/nodes';

const ORIGIN = Symbol('test-origin');

function freshGraph() {
  const ydoc = new Y.Doc();
  const yNodes = ydoc.getMap<Y.Map<unknown>>('nodes');
  const graph = new SceneGraph(ydoc, yNodes, ORIGIN);
  return { ydoc, yNodes, graph };
}

function frameWithComponentSet(id: string, defaultVariantId: string): BaseNode {
  return {
    id,
    type: 'frame',
    name: 'Set',
    parentId: null,
    components: {
      transform: { x: 0, y: 0, width: 100, height: 50, rotation: 0 },
      appearance: { opacity: 1, visible: true, locked: false, blendMode: 'normal' },
      children: { childrenIds: [], clipContent: false, layout: null },
      componentSet: { defaultVariantId },
    },
  };
}

function plainRect(id: string): BaseNode {
  return {
    id,
    type: 'rect',
    name: 'Rect',
    parentId: null,
    components: {
      transform: { x: 0, y: 0, width: 100, height: 50, rotation: 0 },
      appearance: { opacity: 1, visible: true, locked: false, blendMode: 'normal' },
    },
  };
}

describe('ComponentRegistry', () => {
  describe('hook lifecycle', () => {
    it('onNodeAdded indexes a componentSet node', () => {
      const { graph } = freshGraph();
      const registry = new ComponentRegistry();
      graph.setHooks(registry.createHooksForPage('p1', () => graph));
      graph.addNode(frameWithComponentSet('set1', 'v1'));
      expect([...registry.getComponentSetIds('p1')]).toEqual(['set1']);
    });

    it('ignores plain nodes (no componentSet component)', () => {
      const { graph } = freshGraph();
      const registry = new ComponentRegistry();
      graph.setHooks(registry.createHooksForPage('p1', () => graph));
      graph.addNode(plainRect('n1'));
      expect([...registry.getComponentSetIds('p1')]).toEqual([]);
    });

    it('onComponentChanged adds entry when componentSet appears on an existing node', () => {
      const { graph } = freshGraph();
      const registry = new ComponentRegistry();
      graph.setHooks(registry.createHooksForPage('p1', () => graph));
      graph.addNode(plainRect('n1'));
      expect([...registry.getComponentSetIds('p1')]).toEqual([]);
      graph.updateComponent('n1', 'componentSet', { defaultVariantId: 'v1' });
      expect([...registry.getComponentSetIds('p1')]).toEqual(['n1']);
    });

    it('onComponentChanged removes entry when componentSet is cleared', () => {
      const { graph } = freshGraph();
      const registry = new ComponentRegistry();
      graph.setHooks(registry.createHooksForPage('p1', () => graph));
      graph.addNode(frameWithComponentSet('set1', 'v1'));
      expect([...registry.getComponentSetIds('p1')]).toEqual(['set1']);
      graph.removeComponent('set1', 'componentSet');
      expect([...registry.getComponentSetIds('p1')]).toEqual([]);
    });

    it('onNodeRemoved drops the entry', () => {
      const { graph } = freshGraph();
      const registry = new ComponentRegistry();
      graph.setHooks(registry.createHooksForPage('p1', () => graph));
      graph.addNode(frameWithComponentSet('set1', 'v1'));
      graph.removeNode('set1');
      expect([...registry.getComponentSetIds('p1')]).toEqual([]);
    });
  });

  describe('rebuildPage', () => {
    it('seeds the index from graph contents', () => {
      const { graph } = freshGraph();
      graph.addNode(frameWithComponentSet('set1', 'v1'));
      graph.addNode(plainRect('n1'));
      const registry = new ComponentRegistry();
      registry.rebuildPage('p1', graph);
      expect([...registry.getComponentSetIds('p1')]).toEqual(['set1']);
    });

    it('clears stale ids when rebuild produces an empty set', () => {
      // Regression: prior to the clear-first fix, a rebuild that produced
      // no componentSet nodes silently preserved the previous set.
      const { graph } = freshGraph();
      const registry = new ComponentRegistry();
      registry.rebuildPage('p1', graph); // starts empty
      // Seed a stale id manually via the hook path, then rebuild with an
      // empty graph.
      graph.setHooks(registry.createHooksForPage('p1', () => graph));
      graph.addNode(frameWithComponentSet('stale', 'v1'));
      expect(registry.getComponentSetIds('p1').size).toBe(1);
      // Simulate external forced rebuild with an empty graph snapshot.
      const { graph: emptyGraph } = freshGraph();
      registry.rebuildPage('p1', emptyGraph);
      expect(registry.getComponentSetIds('p1').size).toBe(0);
    });
  });

  describe('removePage', () => {
    it('drops only the target page, leaves others', () => {
      const registry = new ComponentRegistry();
      const { graph: g1 } = freshGraph();
      const { graph: g2 } = freshGraph();
      g1.setHooks(registry.createHooksForPage('p1', () => g1));
      g2.setHooks(registry.createHooksForPage('p2', () => g2));
      g1.addNode(frameWithComponentSet('a', 'v'));
      g2.addNode(frameWithComponentSet('b', 'v'));
      registry.removePage('p1');
      expect(registry.getComponentSetIds('p1').size).toBe(0);
      expect([...registry.getComponentSetIds('p2')]).toEqual(['b']);
    });
  });
});
