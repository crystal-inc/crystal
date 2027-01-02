import { describe, it, expect, vi } from 'vitest';
import * as Y from 'yjs';
import { ComponentRegistry } from '../src/indexes/ComponentRegistry';
import { SceneGraph } from '@repo/engine/scene';
import type { BaseNode } from '@repo/engine/nodes';
import { componentLayerId, variantAxisId } from '@repo/engine/scene';
import { resolveSetInstancePropertyIntent } from '../src/operations/resolveSetInstancePropertyIntent';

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
      children: { clipContent: false },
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
  it('keeps the remaining physical layer under a shared logical address after moves and removals', () => {
    const { graph, ydoc } = freshGraph();
    const registry = new ComponentRegistry();
    graph.setHooks(registry.createHooksForPage('page', () => graph));
    const first = addFamily(graph, 'set', 'variant');
    graph.addNode(componentVariant('other'), 'set');
    graph.addNode(componentLayer('second', 'layer'), 'variant');
    graph.addNode(componentLayer('third', 'layer'), 'variant');
    const address = {
      pageId: 'page',
      componentSetId: 'set',
      variantId: 'variant',
      layerPath: [componentLayerId('layer')],
    };
    const snapshot = registry.captureReader();
    expect(registry.getVariantLayer(address)?.id).toBe('third');
    expect(
      [
        ...(registry.alternateVariantLayers(address)?.(address.layerPath) ??
          []),
      ].map((node) => node.id),
    ).toEqual([first, 'second']);
    graph.moveNode('third', 'other');
    expect(registry.getVariantLayer(address)?.id).toBe('second');
    graph.removeNode('second');
    expect(registry.getVariantLayer(address)?.id).toBe(first);
    expect([
      ...(registry.alternateVariantLayers(address)?.(address.layerPath) ?? []),
    ]).toEqual([]);
    expect(snapshot.getVariantLayer(address)?.id).toBe('third');
    expect(
      [...snapshot.alternateVariantLayers!(address)!(address.layerPath)].map(
        (node) => node.id,
      ),
    ).toEqual([first, 'second']);
    graph.destroy();
    ydoc.destroy();
  });

  it('uses the settled hierarchy snapshot after an unrelated insertion', () => {
    const { graph, ydoc } = freshGraph();
    const registry = new ComponentRegistry();
    graph.setHooks(registry.createHooksForPage('page', () => graph));
    for (let i = 0; i < 100; i++) addFamily(graph, 'set-' + i, 'variant-' + i);
    const before = registry.captureReader();
    graph.addNode(plainRect('new-child'), 'variant-1');
    const children = vi.spyOn(graph, 'getChildIds');
    const after = registry.captureReader();
    expect(children).not.toHaveBeenCalled();
    const root = { pageId: 'page', nodeId: 'set-1' };
    expect(
      before.resolveComponentSet(root)!.scene.getChildIds('variant-1'),
    ).not.toContain('new-child');
    expect(
      after.resolveComponentSet(root)!.scene.getChildIds('variant-1'),
    ).toContain('new-child');
    children.mockRestore();
    graph.destroy();
    ydoc.destroy();
  });

  it('captures source qualification, variant layers and hierarchy across pages without following later edits', () => {
    const source = freshGraph();
    const consumer = freshGraph();
    const registry = new ComponentRegistry();
    source.graph.setHooks(
      registry.createHooksForPage('source', () => source.graph),
    );
    consumer.graph.setHooks(
      registry.createHooksForPage('consumer', () => consumer.graph),
    );
    const layerId = addFamily(source.graph, 'set', 'variant', 'layer');
    consumer.graph.addNode(instance('instance', 'set', 'variant'));
    const snapshot = registry.captureReader();
    const resolved = snapshot.resolveComponentSet({
      pageId: 'consumer',
      nodeId: 'set',
    })!;
    expect(resolved.address).toEqual({ pageId: 'source', nodeId: 'set' });
    expect(resolved.scene.getChildIds('variant')).toEqual([layerId]);
    const address = {
      pageId: 'source',
      componentSetId: 'set',
      variantId: 'variant',
    };
    const old = snapshot.getVariant(address);
    source.graph.updateComponent('variant', 'transform', { width: 240 });
    source.graph.removeNode('set');
    consumer.graph.removeNode('instance');
    expect(snapshot.getVariant(address)).toEqual(old);
    expect(
      snapshot.resolveComponentSet({ pageId: 'consumer', nodeId: 'set' })
        ?.address,
    ).toEqual(resolved.address);
    expect(
      snapshot.getVariantLayer({
        ...address,
        layerPath: [componentLayerId('layer')],
      }),
    ).toEqual(resolved.scene.getNode(layerId));
    expect(snapshot.getInstances({ pageId: 'source', nodeId: 'set' })).toEqual([
      { pageId: 'consumer', nodeId: 'instance' },
    ]);
    source.graph.destroy();
    source.ydoc.destroy();
    consumer.graph.destroy();
    consumer.ydoc.destroy();
  });

  it('finds transitive consumers when a changed component is nested inside another source variant', () => {
    const source = freshGraph();
    const consumer = freshGraph();
    const registry = new ComponentRegistry();
    source.graph.setHooks(
      registry.createHooksForPage('source', () => source.graph),
    );
    consumer.graph.setHooks(
      registry.createHooksForPage('consumer', () => consumer.graph),
    );
    addFamily(source.graph, 'B', 'variant-B');
    addFamily(source.graph, 'A', 'variant-A');
    source.graph.addNode(instance('nested-B', 'B', 'variant-B'), 'variant-A');
    consumer.graph.addNode(instance('visible-A', 'A', 'variant-A'));
    const change = {
      pageId: 'source',
      nodeIds: new Set(['variant-B']),
      componentSetIds: new Set(['B']),
    };
    const nested = { pageId: 'source', nodeId: 'nested-B' };
    const visible = { pageId: 'consumer', nodeId: 'visible-A' };
    expect(registry.affectedInstances(change)).toEqual([nested, visible]);
    expect(registry.getEnclosingComponentSets([nested, visible])).toEqual([
      { pageId: 'source', nodeId: 'A' },
    ]);
    expect(
      registry.affectedInstances(change, {
        maxInstances: 1,
        maxAncestorVisits: 50,
      }),
    ).toEqual([nested]);
    expect(
      registry.affectedInstances(change, {
        maxInstances: 50,
        maxAncestorVisits: 1,
      }),
    ).toEqual([nested]);
    source.graph.destroy();
    source.ydoc.destroy();
    consumer.graph.destroy();
    consumer.ydoc.destroy();
  });

  describe('hook lifecycle', () => {
    it('publishes source XY changes without invalidating existing consumers, but keeps content changes significant', () => {
      const { graph, ydoc } = freshGraph();
      const registry = new ComponentRegistry();
      graph.setHooks(registry.createHooksForPage('source', () => graph));
      graph.addNode(frameWithComponentSet('set', 'variant'));
      graph.addNode(componentVariant('variant'), 'set');
      graph.addNode(componentLayer('content', 'content'), 'variant');
      const listener = vi.fn();
      registry.subscribeComponentIndex(listener);
      graph.updateComponent('variant', 'transform', { x: 30, y: 40 });
      expect(listener.mock.calls.at(-1)?.[0]).toMatchObject({
        nodeIds: new Set(['variant']),
        componentSetIds: new Set(),
      });
      graph.updateComponent('set', 'transform', { x: 100, y: 200 });
      expect(listener.mock.calls.at(-1)?.[0].componentSetIds).toEqual(
        new Set(),
      );
      graph.updateComponent('variant', 'transform', { width: 180 });
      expect(listener.mock.calls.at(-1)?.[0].componentSetIds).toContain('set');
      graph.updateComponent('content', 'transform', { x: 20 });
      expect(listener.mock.calls.at(-1)?.[0].componentSetIds).toContain('set');
      graph.batchUpdate(() => {
        graph.updateComponent('variant', 'transform', { x: 31 });
        graph.updateComponent('variant', 'appearance', { opacity: 0.5 });
      });
      expect(listener.mock.calls.at(-1)?.[0].componentSetIds).toContain('set');
      graph.destroy();
      ydoc.destroy();
    });

    it('publishes page-qualified source changes and stops after unsubscribe', () => {
      const { graph } = freshGraph();
      const registry = new ComponentRegistry();
      graph.setHooks(registry.createHooksForPage('source', () => graph));
      const listener = vi.fn();
      const unsubscribe = registry.subscribeComponentIndex(listener);

      graph.addNode(plainRect('layer'));
      graph.updateComponent('layer', 'transform', { width: 240 });
      graph.removeNode('layer');

      expect(listener.mock.calls.map(([change]) => change)).toEqual([
        {
          pageId: 'source',
          nodeIds: new Set(['layer']),
          componentSetIds: new Set(),
        },
        {
          pageId: 'source',
          nodeIds: new Set(['layer']),
          componentSetIds: new Set(),
          touched: new Map([['layer', new Set(['transform'])]]),
        },
        {
          pageId: 'source',
          nodeIds: new Set(['layer']),
          componentSetIds: new Set(),
        },
      ]);

      unsubscribe();
      graph.addNode(plainRect('ignored'));
      expect(listener).toHaveBeenCalledTimes(3);
    });

    it('publishes the source set for a changed descendant', () => {
      const { graph } = freshGraph();
      const registry = new ComponentRegistry();
      graph.setHooks(registry.createHooksForPage('source', () => graph));
      addFamily(graph, 'set', 'variant');
      const listener = vi.fn();
      registry.subscribeComponentIndex(listener);

      graph.updateComponent('variant-layer', 'transform', { width: 240 });

      expect(listener).toHaveBeenCalledWith({
        pageId: 'source',
        nodeIds: new Set(['variant-layer']),
        componentSetIds: new Set(['set']),
        touched: new Map([['variant-layer', new Set(['transform'])]]),
      });
    });

    it('follows component sets through node addition, component edits and deletion', () => {
      const { graph } = freshGraph();
      const registry = new ComponentRegistry();
      graph.setHooks(registry.createHooksForPage('p1', () => graph));
      graph.addNode(plainRect('n1'));
      expect([...registry.getComponentSetIds('p1')]).toEqual([]);

      graph.addNode(frameWithComponentSet('set1', 'v1'));
      expect([...registry.getComponentSetIds('p1')]).toEqual(['set1']);
      graph.removeComponent('set1', 'componentSet');
      expect([...registry.getComponentSetIds('p1')]).toEqual([]);

      graph.updateComponent('n1', 'componentSet', { defaultVariantId: 'v1' });
      expect([...registry.getComponentSetIds('p1')]).toEqual(['n1']);
      graph.addNode(frameWithComponentSet('set2', 'v2'));
      expect(registry.getComponentSetIds('p1')).toEqual(
        new Set(['n1', 'set2']),
      );
      graph.removeNode('set2');
      expect([...registry.getComponentSetIds('p1')]).toEqual(['n1']);
    });

    it('keeps the place of a component that is edited or moved', () => {
      const { graph } = freshGraph();
      const registry = new ComponentRegistry();
      graph.setHooks(registry.createHooksForPage('page', () => graph));
      for (const id of ['first', 'second', 'third'])
        graph.addNode(frameWithComponentSet(id, `${id}-variant`));
      graph.addNode({ ...plainRect('frame'), type: 'frame' });

      graph.updateComponent('first', 'componentSet', {
        defaultVariantId: 'another',
      });
      graph.moveNode('second', 'frame');

      expect([...registry.getComponentSetIds('page')]).toEqual([
        'first',
        'second',
        'third',
      ]);
    });

    it('indexes one added node without rescanning every added subtree or rebuilding reverse lookups repeatedly', () => {
      const { graph } = freshGraph();
      const registry = new ComponentRegistry();
      graph.setHooks(registry.createHooksForPage('p1', () => graph));
      const getDescendants = graph.getDescendants.bind(graph);
      let descendantVisits = 0;
      vi.spyOn(graph, 'getDescendants').mockImplementation((nodeId) => {
        const descendants = getDescendants(nodeId);
        descendantVisits += descendants.length;
        return descendants;
      });
      const reverseRebuilds = vi.spyOn(
        registry as unknown as { rebuildReverseInstances(): void },
        'rebuildReverseInstances',
      );
      const nodeCount = 40;

      graph.batchUpdate(() => {
        graph.addNode(frameWithComponentSet('set', 'variant'));
        graph.addNode(componentVariant('variant'), 'set');
        let parentId = 'variant';
        for (let index = 0; index < nodeCount; index++) {
          const id = `layer-${index}`;
          graph.addNode(componentLayer(id, id), parentId);
          parentId = id;
        }
        for (let index = 0; index < nodeCount; index++) {
          graph.addNode(instance(`instance-${index}`, 'set', 'variant'));
        }
      });

      expect(descendantVisits).toBeLessThanOrEqual(nodeCount);
      expect(reverseRebuilds).toHaveBeenCalledTimes(0);
      expect(
        registry.getInstances({ pageId: 'p1', nodeId: 'set' }),
      ).toHaveLength(nodeCount);
      expect(reverseRebuilds).toHaveBeenCalledTimes(1);
    });
  });

  describe('observer batch publication', () => {
    it('isolates a failing observer after publishing final indexes and releases the next batch', () => {
      const { graph, ydoc } = freshGraph();
      const registry = new ComponentRegistry();
      graph.setHooks(registry.createHooksForPage('source', () => graph));
      addFamily(graph, 'set', 'variant');
      const error = vi.spyOn(console, 'error').mockImplementation(() => {});
      const bad = registry.subscribeComponentIndex(() => {
        throw new Error('broken observer');
      });
      const reads: (string | undefined)[] = [];
      registry.subscribeComponentIndex(() =>
        reads.push(
          registry.getVariantLayer({
            pageId: 'source',
            componentSetId: 'set',
            variantId: 'variant',
            layerPath: [componentLayerId('renamed')],
          })?.id,
        ),
      );
      try {
        graph.updateComponent('variant-layer', 'componentLayer', {
          id: componentLayerId('renamed'),
        });
        bad();
        graph.updateComponent('variant-layer', 'transform', { x: 42 });
        expect(reads).toEqual(['variant-layer', 'variant-layer']);
        expect(error).toHaveBeenCalledTimes(1);
      } finally {
        error.mockRestore();
        graph.destroy();
        ydoc.destroy();
      }
    });

    it('keeps full-page removal snapshots and live consumers when scopes are nested', () => {
      const { graph: source, ydoc: sourceDoc } = freshGraph();
      const { graph: consumer, ydoc: consumerDoc } = freshGraph();
      const registry = new ComponentRegistry();
      const hooks = registry.createHooksForPage('source', () => source);
      source.setHooks(hooks);
      consumer.setHooks(
        registry.createHooksForPage('consumer', () => consumer),
      );
      addFamily(source, 'set', 'variant');
      consumer.addNode(instance('old', 'set', 'variant'));
      const listener = vi.fn();
      registry.subscribeComponentIndex(listener);
      hooks.withBatch?.(() => {
        registry.removePage('source');
        consumer.removeNode('old');
        registry.rebuildPage('source', source);
        consumer.addNode(instance('new', 'set', 'variant'));
        source.updateComponent('variant-layer', 'transform', { x: 12 });
      });
      const sourceChanges = listener.mock.calls
        .map(([change]) => change)
        .filter((change) => change.pageId === 'source');
      expect(sourceChanges).toEqual([
        {
          pageId: 'source',
          componentSetIds: new Set(['set']),
          dependentInstances: [
            { pageId: 'consumer', nodeId: 'old' },
            { pageId: 'consumer', nodeId: 'new' },
          ],
        },
      ]);
      expect(
        registry.getInstances({ pageId: 'source', nodeId: 'set' }),
      ).toEqual([{ pageId: 'consumer', nodeId: 'new' }]);
      source.destroy();
      consumer.destroy();
      sourceDoc.destroy();
      consumerDoc.destroy();
    });

    it('preserves remove-before-add indexing, selective undo and concurrent position fields', () => {
      const { graph, ydoc, yNodes } = freshGraph();
      const registry = new ComponentRegistry();
      graph.setHooks(registry.createHooksForPage('source', () => graph));
      addFamily(graph, 'set', 'variant');
      const undo = new Y.UndoManager(yNodes, {
        trackedOrigins: new Set([ORIGIN]),
        captureTimeout: 0,
      });
      const seed = Y.encodeStateAsUpdate(ydoc);
      const remoteX = new Y.Doc(),
        remoteY = new Y.Doc();
      Y.applyUpdate(remoteX, seed);
      Y.applyUpdate(remoteY, seed);
      const vectorX = Y.encodeStateVector(remoteX),
        vectorY = Y.encodeStateVector(remoteY);
      remoteX
        .getMap<Y.Map<unknown>>('nodes')
        .get('variant-layer')
        ?.set('transform:x', 100);
      remoteY
        .getMap<Y.Map<unknown>>('nodes')
        .get('variant-layer')
        ?.set('transform:y', 200);
      Y.applyUpdate(
        ydoc,
        Y.encodeStateAsUpdate(remoteX, vectorX),
        Symbol('remote'),
      );
      Y.applyUpdate(
        ydoc,
        Y.encodeStateAsUpdate(remoteY, vectorY),
        Symbol('remote'),
      );
      graph.updateComponent('variant-layer', 'transform', { x: 300, y: 400 });
      undo.undo();
      expect(
        graph.getNode('variant-layer')?.components.transform,
      ).toMatchObject({ x: 100, y: 200 });
      undo.redo();
      expect(
        graph.getNode('variant-layer')?.components.transform,
      ).toMatchObject({ x: 300, y: 400 });
      graph.batchUpdate(() => {
        graph.removeNode('variant-layer');
        graph.addNode(
          componentLayer('variant-layer', 'replacement'),
          'variant',
        );
      });
      expect(
        registry.getVariantLayer({
          pageId: 'source',
          componentSetId: 'set',
          variantId: 'variant',
          layerPath: [componentLayerId('replacement')],
        })?.id,
      ).toBe('variant-layer');
      expect(
        registry.getVariantLayer({
          pageId: 'source',
          componentSetId: 'set',
          variantId: 'variant',
          layerPath: [componentLayerId('layer')],
        }),
      ).toBeUndefined();
      undo.destroy();
      remoteX.destroy();
      remoteY.destroy();
      graph.destroy();
      ydoc.destroy();
    });

    it('publishes one coherent union after indexing and before graph subscribers', () => {
      const { graph, ydoc } = freshGraph();
      const registry = new ComponentRegistry();
      graph.setHooks(registry.createHooksForPage('source', () => graph));
      addFamily(graph, 'left-set', 'left-variant');
      addFamily(graph, 'right-set', 'right-variant');
      const changes = vi.fn();
      const reads: (string | undefined)[] = [];
      registry.subscribeComponentIndex((change) => {
        changes(change);
        reads.push(
          registry.getVariantLayer({
            pageId: 'source',
            componentSetId: 'right-set',
            variantId: 'right-variant',
            layerPath: [componentLayerId('renamed')],
          })?.id,
        );
      });
      const publicationCountsAtGraph: number[] = [];
      const graphSubscriber = vi.fn(() =>
        publicationCountsAtGraph.push(changes.mock.calls.length),
      );
      graph.subscribeAll(graphSubscriber);
      const revision = registry.getRevision();
      graph.batchUpdate(() => {
        graph.updateComponent('left-variant-layer', 'componentLayer', {
          id: componentLayerId('renamed'),
        });
        graph.moveNode('left-variant-layer', 'right-variant');
        graph.updateComponent('right-variant-layer', 'transform', {
          x: 90,
          y: 50,
        });
      });
      expect(changes).toHaveBeenCalledTimes(1);
      expect(changes).toHaveBeenCalledWith({
        pageId: 'source',
        nodeIds: new Set(['left-variant-layer', 'right-variant-layer']),
        componentSetIds: new Set(['left-set', 'right-set']),
        touched: new Map([['right-variant-layer', new Set(['transform'])]]),
      });
      expect(reads).toEqual(['left-variant-layer']);
      expect(registry.getRevision()).toBe(revision + 1);
      expect(graphSubscriber).toHaveBeenCalledTimes(1);
      expect(publicationCountsAtGraph).toEqual([1]);
      graph.destroy();
      ydoc.destroy();
    });

    it('names every component a batch changed of a layer, but not of one it moved', () => {
      const { graph, ydoc } = freshGraph();
      const registry = new ComponentRegistry();
      graph.setHooks(registry.createHooksForPage('source', () => graph));
      addFamily(graph, 'left-set', 'left-variant');
      addFamily(graph, 'right-set', 'right-variant');
      const changes = vi.fn();
      registry.subscribeComponentIndex(changes);
      const resize = (id: string) =>
        graph.updateComponent(id, 'transform', { width: 90 });
      graph.batchUpdate(() => {
        resize('right-variant-layer');
        graph.updateComponent('right-variant-layer', 'appearance', {
          opacity: 0.5,
        });
        graph.moveNode('left-variant-layer', 'right-variant');
        resize('left-variant-layer');
      });
      expect(changes).toHaveBeenCalledTimes(1);
      expect(changes.mock.calls[0]![0].touched).toEqual(
        new Map([
          ['right-variant-layer', new Set(['transform', 'appearance'])],
        ]),
      );
      graph.destroy();
      ydoc.destroy();
    });
  });

  describe('variant order', () => {
    it('follows authoritative child order after reorder and insert at zero', () => {
      const { graph } = freshGraph();
      const registry = new ComponentRegistry();
      graph.setHooks(registry.createHooksForPage('p1', () => graph));
      graph.addNode(frameWithComponentSet('set', 'red'));
      graph.addNode(componentVariant('red'), 'set');
      graph.addNode(componentVariant('blue'), 'set');
      graph.reorderChildren('set', ['blue', 'red']);

      expect(
        registry
          .getVariants({ pageId: 'p1', nodeId: 'set' })
          .map(({ id }) => id),
      ).toEqual(['blue', 'red']);

      graph.addNode(componentVariant('green'), 'set', 0);
      expect(
        registry
          .getVariants({ pageId: 'p1', nodeId: 'set' })
          .map(({ id }) => id),
      ).toEqual(['green', 'blue', 'red']);
    });
  });

  describe('rebuildPage', () => {
    it('seeds a populated graph and clears rebuilt and hook-added entries on an empty rebuild', () => {
      const { graph } = freshGraph();
      graph.addNode(frameWithComponentSet('set1', 'v1'));
      graph.addNode(plainRect('n1'));
      const registry = new ComponentRegistry();
      registry.rebuildPage('p1', graph);
      expect([...registry.getComponentSetIds('p1')]).toEqual(['set1']);

      graph.setHooks(registry.createHooksForPage('p1', () => graph));
      graph.addNode(frameWithComponentSet('stale', 'v2'));
      expect(registry.getComponentSetIds('p1')).toEqual(
        new Set(['set1', 'stale']),
      );
      // An external authoritative rebuild has no nodes for this page.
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

  describe('a component that moves to another page', () => {
    it.each(['arrives first', 'leaves first'])(
      'names every instance of it when it %s',
      (order) => {
        const registry = new ComponentRegistry();
        const [from, to, other] = ['from', 'to', 'other'].map((pageId) => {
          const { graph } = freshGraph();
          graph.setHooks(registry.createHooksForPage(pageId, () => graph));
          return graph;
        }) as [SceneGraph, SceneGraph, SceneGraph];
        addFamily(from, 'set', 'variant');
        addFamily(from, 'kept', 'kept-variant');
        from.addNode(instance('beside', 'set', 'variant'));
        from.addNode(instance('unrelated', 'kept', 'kept-variant'));
        other.addNode(instance('elsewhere', 'set', 'variant'));
        const named = new Set<string>();
        registry.subscribeComponentIndex((change) => {
          for (const { nodeId } of registry.affectedInstances(change))
            if (
              registry.resolveComponentSet({
                pageId: nodeId === 'beside' ? 'from' : 'other',
                nodeId: 'set',
              })?.address.pageId === 'to'
            )
              named.add(nodeId);
        });

        if (order === 'leaves first') from.removeNode('set');
        addFamily(to, 'set', 'variant');
        if (order === 'arrives first') from.removeNode('set');

        expect(named).toEqual(new Set(['beside', 'elsewhere']));
      },
    );
  });

  describe('removePage', () => {
    it('publishes page-qualified dependent instances before their source page disappears', () => {
      const registry = new ComponentRegistry();
      const { graph: source } = freshGraph();
      const { graph: consumer } = freshGraph();
      source.setHooks(registry.createHooksForPage('source', () => source));
      consumer.setHooks(
        registry.createHooksForPage('consumer', () => consumer),
      );
      addFamily(source, 'set', 'variant');
      addFamily(consumer, 'kept-set', 'kept-variant');
      consumer.addNode(instance('instance', 'set', 'variant'));
      const listener = vi.fn();
      registry.subscribeComponentIndex(listener);

      registry.removePage('source');

      expect(registry.getComponentSetIds('source').size).toBe(0);
      expect([...registry.getComponentSetIds('consumer')]).toEqual([
        'kept-set',
      ]);
      expect(listener).toHaveBeenCalledWith({
        pageId: 'source',
        componentSetIds: new Set(['set']),
        dependentInstances: [{ pageId: 'consumer', nodeId: 'instance' }],
      });
    });

    it('does not retarget an orphaned foreign reference to a colliding source page', () => {
      const registry = new ComponentRegistry();
      const { graph: source } = freshGraph();
      const { graph: collision } = freshGraph();
      const { graph: consumer } = freshGraph();
      source.setHooks(registry.createHooksForPage('source', () => source));
      collision.setHooks(
        registry.createHooksForPage('collision', () => collision),
      );
      consumer.setHooks(
        registry.createHooksForPage('consumer', () => consumer),
      );
      addFamily(source, 'set', 'variant');
      consumer.addNode(instance('instance', 'set', 'variant'));
      expect(
        registry.resolveComponentSet({ pageId: 'consumer', nodeId: 'set' })
          ?.address,
      ).toEqual({ pageId: 'source', nodeId: 'set' });

      registry.removePage('source');
      addFamily(collision, 'set', 'collision-variant');

      expect(
        registry.resolveComponentSet({ pageId: 'consumer', nodeId: 'set' }),
      ).toBeUndefined();

      consumer.updateComponent('instance', 'instance', {
        variantId: 'collision-variant',
      });
      expect(
        registry.resolveComponentSet({ pageId: 'consumer', nodeId: 'set' })
          ?.address,
      ).toEqual({ pageId: 'collision', nodeId: 'set' });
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

    it('resolves a cross-page component reference without treating ids as global', () => {
      const registry = new ComponentRegistry();
      const { graph: source } = freshGraph();
      const { graph: consumer } = freshGraph();
      source.setHooks(registry.createHooksForPage('source', () => source));
      consumer.setHooks(
        registry.createHooksForPage('consumer', () => consumer),
      );
      addFamily(source, 'set', 'variant');

      expect(
        registry.resolveComponentSet({ pageId: 'consumer', nodeId: 'set' }),
      ).toMatchObject({
        address: { pageId: 'source', nodeId: 'set' },
        node: source.getNode('set'),
      });
      expect(
        registry
          .resolveComponentSet({ pageId: 'consumer', nodeId: 'set' })
          ?.scene.getChildren('variant')
          .map(({ id }) => id),
      ).toEqual(['variant-layer']);

      const { graph: ambiguous } = freshGraph();
      ambiguous.setHooks(
        registry.createHooksForPage('ambiguous', () => ambiguous),
      );
      addFamily(ambiguous, 'set', 'variant');

      expect(
        registry.resolveComponentSet({ pageId: 'consumer', nodeId: 'set' }),
      ).toBeUndefined();
      expect(
        registry.resolveComponentSet({ pageId: 'source', nodeId: 'set' }),
      ).toMatchObject({
        address: { pageId: 'source', nodeId: 'set' },
        node: source.getNode('set'),
      });
    });

    it('resolves a cross-page instance axis against the source page', () => {
      const registry = new ComponentRegistry();
      const { graph: source } = freshGraph();
      const { graph: consumer } = freshGraph();
      source.setHooks(registry.createHooksForPage('source', () => source));
      consumer.setHooks(
        registry.createHooksForPage('consumer', () => consumer),
      );
      const sizeAxisId = variantAxisId('size');
      source.addNode(frameWithComponentSet('set', 'small'));
      source.updateComponent('set', 'componentSet', {
        variantAxes: [
          {
            id: sizeAxisId,
            name: 'Size',
            values: ['small', 'large'],
            defaultValue: 'small',
          },
        ],
      });
      source.addNode(componentVariant('small'), 'set');
      source.updateComponent('small', 'componentVariant', {
        coordinates: { [sizeAxisId]: 'small' },
      });
      source.addNode(componentVariant('large'), 'set');
      source.updateComponent('large', 'componentVariant', {
        coordinates: { [sizeAxisId]: 'large' },
      });
      consumer.addNode(instance('instance', 'set', 'small'));

      expect(
        resolveSetInstancePropertyIntent(consumer, registry, 'consumer', {
          instanceId: 'instance',
          defId: sizeAxisId,
          value: 'large',
        }),
      ).toEqual({
        kind: 'switch-variant',
        target: { kind: 'node', nodeId: 'instance' },
        variantId: 'large',
      });
    });
  });
});

describe('Theme references', () => {
  it('follows the Theme overrides a node names, its own or for an instance layer', () => {
    const { graph } = freshGraph();
    const registry = new ComponentRegistry();
    graph.setHooks(registry.createHooksForPage('page', () => graph));
    const named = (themeId: string) =>
      registry
        .getThemeReferences(themeId)
        .map(({ nodeId }) => nodeId)
        .sort();
    graph.addNode({
      ...plainRect('own'),
      components: {
        ...plainRect('own').components,
        themeOverrides: { overrides: { scheme: 'dark' } },
      },
    });
    graph.addNode({
      ...plainRect('carrier'),
      components: {
        ...plainRect('carrier').components,
        instanceOverrides: {
          properties: [
            {
              layerPath: [componentLayerId('layer')],
              property: {
                kind: 'component-field',
                component: 'themeOverrides',
                path: ['overrides'],
              },
              value: { kind: 'value', value: { brand: 'dark' } },
            },
          ],
        },
      },
    } as BaseNode);
    expect(named('dark')).toEqual(['carrier', 'own']);

    graph.updateComponent('own', 'themeOverrides', {
      overrides: { scheme: 'light' },
    });
    expect(named('dark')).toEqual(['carrier']);
    expect(named('light')).toEqual(['own']);
    graph.removeComponent('own', 'themeOverrides');
    graph.removeNode('carrier');
    expect(named('dark')).toEqual([]);
    expect(named('light')).toEqual([]);
  });
});
