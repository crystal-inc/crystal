import { describe, it, expect } from 'vitest';
import * as Y from 'yjs';
import { ComponentRegistry } from '../src/indexes/ComponentRegistry';
import { SceneGraph } from '@repo/engine/scene';
import type { BaseNode } from '@repo/engine/nodes';
import { componentLayerId } from '@repo/engine/scene';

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
      appearance: {
        opacity: 1,
        visible: true,
        locked: false,
        blendMode: 'normal',
      },
      children: { clipContent: false, layout: null },
      componentSet: { defaultVariantId, variantAxes: [] },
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
      appearance: {
        opacity: 1,
        visible: true,
        locked: false,
        blendMode: 'normal',
      },
    },
  };
}

function componentVariant(id: string): BaseNode {
  return {
    ...frameWithComponentSet(id, ''),
    name: 'Variant',
    components: {
      ...frameWithComponentSet(id, '').components,
      componentSet: undefined,
      componentVariant: { coordinates: {} },
    },
  };
}

function componentLayer(id: string, logicalId: string): BaseNode {
  return {
    ...plainRect(id),
    components: {
      ...plainRect(id).components,
      componentLayer: { id: componentLayerId(logicalId) },
    },
  };
}

function instance(
  id: string,
  componentSetId: string,
  variantId: string,
): BaseNode {
  return {
    ...frameWithComponentSet(id, ''),
    name: 'Instance',
    components: {
      ...frameWithComponentSet(id, '').components,
      componentSet: undefined,
      instance: { componentSetId, variantId },
      instanceOverrides: { properties: [] },
    },
  };
}

function addFamily(
  graph: SceneGraph,
  setId: string,
  variantId: string,
  logicalId = 'layer',
): string {
  graph.addNode(frameWithComponentSet(setId, variantId));
  graph.addNode(componentVariant(variantId), setId);
  const layerId = `${variantId}-layer`;
  graph.addNode(componentLayer(layerId, logicalId), variantId);
  return layerId;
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

    it('rebuildPages clears pages absent from the hydrated page set', () => {
      const registry = new ComponentRegistry();
      const { graph: stale } = freshGraph();
      const { graph: current } = freshGraph();
      stale.addNode(frameWithComponentSet('stale', 'stale-variant'));
      current.addNode(frameWithComponentSet('current', 'current-variant'));
      registry.rebuildPages([
        { pageId: 'stale-page', graph: stale },
        { pageId: 'current-page', graph: current },
      ]);

      registry.rebuildPages([{ pageId: 'current-page', graph: current }]);

      expect(registry.getComponentSetIds('stale-page')).toEqual(new Set());
      expect([...registry.getComponentSetIds('current-page')]).toEqual([
        'current',
      ]);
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

  describe('Engine component reader', () => {
    it('resolves set, variant, logical path, and reverse instance references without a scene scan', () => {
      const { graph } = freshGraph();
      const registry = new ComponentRegistry();
      graph.setHooks(registry.createHooksForPage('p1', () => graph));
      const layerId = addFamily(graph, 'set', 'variant');
      graph.addNode(instance('instance', 'set', 'variant'));

      const getAllNodes = graph.getAllNodes.bind(graph);
      registry.rebuildPage('p1', graph);
      graph.getAllNodes = () => {
        throw new Error('reader must not scan after hydration');
      };

      expect(
        registry.getComponentSet({ pageId: 'p1', nodeId: 'set' })?.id,
      ).toBe('set');
      expect(
        registry.getVariant({
          pageId: 'p1',
          componentSetId: 'set',
          variantId: 'variant',
        })?.id,
      ).toBe('variant');
      expect(
        registry
          .getVariants({ pageId: 'p1', nodeId: 'set' })
          .map(({ id }) => id),
      ).toEqual(['variant']);
      expect(
        registry.getVariantLayer({
          pageId: 'p1',
          componentSetId: 'set',
          variantId: 'variant',
          layerPath: [componentLayerId('layer')],
        })?.id,
      ).toBe(layerId);
      expect(registry.getInstances({ pageId: 'p1', nodeId: 'set' })).toEqual([
        { pageId: 'p1', nodeId: 'instance' },
      ]);

      graph.getAllNodes = getAllNodes;
    });

    it('updates logical paths after layer id changes and subtree reparenting', () => {
      const { graph } = freshGraph();
      const registry = new ComponentRegistry();
      graph.setHooks(registry.createHooksForPage('p1', () => graph));
      graph.addNode(frameWithComponentSet('set', 'variant'));
      graph.addNode(componentVariant('variant'), 'set');
      graph.addNode(componentLayer('left', 'left'), 'variant');
      graph.addNode(componentLayer('right', 'right'), 'variant');
      graph.addNode(componentLayer('leaf', 'leaf'), 'left');

      graph.updateComponent('leaf', 'componentLayer', {
        id: componentLayerId('renamed'),
      });
      expect(
        registry.getVariantLayer({
          pageId: 'p1',
          componentSetId: 'set',
          variantId: 'variant',
          layerPath: [componentLayerId('left'), componentLayerId('leaf')],
        }),
      ).toBeUndefined();

      graph.moveNode('leaf', 'right');
      expect(
        registry.getVariantLayer({
          pageId: 'p1',
          componentSetId: 'set',
          variantId: 'variant',
          layerPath: [componentLayerId('right'), componentLayerId('renamed')],
        })?.id,
      ).toBe('leaf');
    });

    it('keeps equal logical ids isolated by page and component set', () => {
      const registry = new ComponentRegistry();
      const { graph: first } = freshGraph();
      const { graph: second } = freshGraph();
      first.setHooks(registry.createHooksForPage('p1', () => first));
      second.setHooks(registry.createHooksForPage('p2', () => second));
      addFamily(first, 'set-1', 'variant-1', 'shared');
      addFamily(first, 'set-1b', 'variant-1b', 'shared');
      addFamily(second, 'set-2', 'variant-2', 'shared');

      expect(
        registry.getVariantLayer({
          pageId: 'p1',
          componentSetId: 'set-1',
          variantId: 'variant-1',
          layerPath: [componentLayerId('shared')],
        })?.id,
      ).toBe('variant-1-layer');
      expect(
        registry.getVariantLayer({
          pageId: 'p1',
          componentSetId: 'set-1b',
          variantId: 'variant-1b',
          layerPath: [componentLayerId('shared')],
        })?.id,
      ).toBe('variant-1b-layer');
      expect(
        registry.getVariantLayer({
          pageId: 'p2',
          componentSetId: 'set-2',
          variantId: 'variant-2',
          layerPath: [componentLayerId('shared')],
        })?.id,
      ).toBe('variant-2-layer');
      expect(
        registry.getAllComponentSets().map(({ address }) => address),
      ).toEqual([
        { pageId: 'p1', nodeId: 'set-1' },
        { pageId: 'p1', nodeId: 'set-1b' },
        { pageId: 'p2', nodeId: 'set-2' },
      ]);
    });

    it('drops variant, reverse-instance, and path entries with their page', () => {
      const registry = new ComponentRegistry();
      const { graph } = freshGraph();
      graph.setHooks(registry.createHooksForPage('p1', () => graph));
      addFamily(graph, 'set', 'variant');
      graph.addNode(instance('instance', 'set', 'variant'));
      graph.removeNode('variant');

      expect(
        registry.getVariant({
          pageId: 'p1',
          componentSetId: 'set',
          variantId: 'variant',
        }),
      ).toBeUndefined();
      expect(
        registry.getVariantLayer({
          pageId: 'p1',
          componentSetId: 'set',
          variantId: 'variant',
          layerPath: [componentLayerId('layer')],
        }),
      ).toBeUndefined();
      registry.removePage('p1');
      expect(registry.getInstances({ pageId: 'p1', nodeId: 'set' })).toEqual(
        [],
      );
    });

    it('tracks cross-page reverse instance references against the source page', () => {
      const registry = new ComponentRegistry();
      const { graph: source } = freshGraph();
      const { graph: consumer } = freshGraph();
      source.setHooks(registry.createHooksForPage('source', () => source));
      consumer.setHooks(
        registry.createHooksForPage('consumer', () => consumer),
      );
      consumer.addNode(instance('instance', 'set', 'variant'));
      addFamily(source, 'set', 'variant');

      expect(
        registry.getInstances({ pageId: 'source', nodeId: 'set' }),
      ).toEqual([{ pageId: 'consumer', nodeId: 'instance' }]);

      consumer.removeComponent('instance', 'instance');
      expect(
        registry.getInstances({ pageId: 'source', nodeId: 'set' }),
      ).toEqual([]);
    });
  });
});
