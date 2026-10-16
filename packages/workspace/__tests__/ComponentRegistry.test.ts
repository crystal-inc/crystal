import { describe, it, expect, vi } from 'vitest';
import * as Y from 'yjs';
import { ComponentRegistry } from '../src/indexes/ComponentRegistry';
import {
  SceneGraph,
  SYS_ID,
  SYS_PARENT_ID,
  componentLayerId,
  variantAxisId,
} from '@repo/engine/scene';
import { HookEnclosingComponentSets } from '../src/indexes/HookEnclosingComponentSets';
import type { BaseNode } from '@repo/engine/nodes';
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
    expect(
      registry.affectedInstances({
        pageId: 'source',
        nodeIds: new Set(['variant-B']),
        componentSetIds: new Set(['B']),
      }),
    ).toEqual([
      { pageId: 'source', nodeId: 'nested-B' },
      { pageId: 'consumer', nodeId: 'visible-A' },
    ]);
    source.graph.destroy();
    source.ydoc.destroy();
    consumer.graph.destroy();
    consumer.ydoc.destroy();
  });

  describe('hook lifecycle', () => {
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

    it('keeps source publications complete and independent outside a hook batch', () => {
      const { graph, ydoc } = freshGraph();
      const parent = frameWithComponentSet('parent', '');
      parent.components.componentSet = undefined;
      graph.addNode(parent);
      graph.addNode(frameWithComponentSet('source', 'variant'), 'parent');
      const registry = new ComponentRegistry();
      const hooks = registry.createHooksForPage('page', () => graph);
      const source = graph.getNode('source')!;
      hooks.onNodeAdded?.(source);
      const listener = vi.fn();
      registry.subscribeComponentIndex(listener);
      const readNode = graph.getNode.bind(graph);
      const ancestor = { ...readNode('parent')! };
      const getNode = vi
        .spyOn(graph, 'getNode')
        .mockImplementation((id) =>
          id === 'parent' ? ancestor : readNode(id),
        );
      const descriptor = Object.getOwnPropertyDescriptor(ancestor, 'id');
      if (!descriptor) throw new Error('Missing parent ID descriptor');
      let reads = 0;
      Object.defineProperty(ancestor, 'id', {
        configurable: true,
        get() {
          if (++reads === 2) throw new Error('ancestor read failed');
          return 'parent';
        },
      });
      try {
        expect(() => hooks.onNodeMetadataChanged?.('source')).toThrow(
          'ancestor read failed',
        );
        expect(listener).not.toHaveBeenCalled();
        Object.defineProperty(ancestor, 'id', descriptor);
        hooks.onNodeMetadataChanged?.('source');
        hooks.onNodeMetadataChanged?.('source');
        const changes = listener.mock.calls.map(([change]) => change);
        expect(changes).toHaveLength(2);
        for (const change of changes) {
          expect(change.componentSetIds).toBeInstanceOf(Set);
          expect([...change.componentSetIds]).toEqual(['source']);
        }
        expect(changes[0].componentSetIds).not.toBe(changes[1].componentSetIds);
      } finally {
        Object.defineProperty(ancestor, 'id', descriptor);
        getNode.mockRestore();
        graph.destroy();
        ydoc.destroy();
      }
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
      });
    });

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

    it('removing an ordinary node cannot remove a variant through inherited cleanup metadata', () => {
      const { graph, ydoc } = freshGraph();
      const registry = new ComponentRegistry();
      graph.setHooks(registry.createHooksForPage('source', () => graph));
      addFamily(graph, 'set', 'variant');
      graph.addNode(plainRect('ordinary'));
      const address = {
        pageId: 'source',
        componentSetId: 'set',
        variantId: 'variant',
      };
      const keys = ['variantId', 'variantComponentSetId'];
      const descriptors = keys.map((key) =>
        Object.getOwnPropertyDescriptor(Object.prototype, key),
      );
      try {
        Object.defineProperties(Object.prototype, {
          variantId: { configurable: true, value: 'variant' },
          variantComponentSetId: { configurable: true, value: 'set' },
        });
        graph.removeNode('ordinary');
        expect(registry.getVariant(address)?.id).toBe('variant');
        expect(
          registry
            .getVariants({ pageId: 'source', nodeId: 'set' })
            .map((node) => node.id),
        ).toEqual(['variant']);
      } finally {
        keys.forEach((key, i) => {
          const descriptor = descriptors[i];
          if (descriptor)
            Object.defineProperty(Object.prototype, key, descriptor);
          else Reflect.deleteProperty(Object.prototype, key);
        });
        graph.destroy();
        ydoc.destroy();
      }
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
    it('declines a warmed tail when its scalar prefix aliases the family and releases every answer on disposal', () => {
      const { graph, ydoc, yNodes } = freshGraph();
      const ancestry = new HookEnclosingComponentSets();
      graph.batchUpdate(() => {
        graph.addNode(frameWithComponentSet('family', 'variant'));
        for (const [id, parent] of [
          ['tail', 'family'],
          ['warm-2', 'tail'],
          ['warm-1', 'warm-2'],
          ['alias-2', 'tail'],
          ['alias-1', 'alias-2'],
        ]) {
          const node = componentVariant(id!);
          node.components.componentVariant = undefined;
          graph.addNode(node, parent);
        }
      });
      yNodes.get('alias-1')!.set(SYS_ID, 'family');
      const warm: string[] = [];
      const alias: string[] = [];
      let warmAccepted: boolean | undefined;
      let aliasAccepted: boolean | undefined;
      let disposedError: unknown;
      graph.setHooks({
        onNodeAdded() {
          const tail = graph.getNode('tail')!;
          const prefix = [
            ['warm-1', graph.getNode('warm-1')!],
            ['warm-2', graph.getNode('warm-2')!],
          ] as const;
          warmAccepted = ancestry.appendTail(
            graph,
            'tail',
            tail,
            prefix,
            new Set(['warm-1', 'warm-2']),
            warm,
          );
          aliasAccepted = ancestry.appendTail(
            graph,
            'tail',
            tail,
            [
              ['alias-1', graph.getNode('alias-1')!],
              ['alias-2', graph.getNode('alias-2')!],
            ],
            new Set(['family', 'alias-2']),
            alias,
          );
          ancestry.dispose();
          try {
            ancestry.appendTail(
              graph,
              'tail',
              tail,
              prefix,
              new Set(['warm-1', 'warm-2']),
              [],
            );
          } catch (error) {
            disposedError = error;
          }
        },
      });
      try {
        graph.addNode(plainRect('trigger'));
        expect(warmAccepted).toBe(true);
        expect(warm).toEqual(['family']);
        expect(aliasAccepted).toBe(false);
        expect(alias).toEqual([]);
        expect(disposedError).toBeInstanceOf(Error);
        expect(String(disposedError)).toContain('disposed scope');
      } finally {
        ancestry.dispose();
        graph.destroy();
        ydoc.destroy();
      }
    });

    it('executes a late inherited family getter at a warmed tail before notifying its node', () => {
      const { graph, ydoc } = freshGraph();
      graph.batchUpdate(() => {
        graph.addNode(frameWithComponentSet('family', 'variant'));
        for (const [id, parent] of [
          ['tail', 'family'],
          ['middle', 'tail'],
          ['inner', 'middle'],
        ]) {
          const node = componentVariant(id!);
          node.components.componentVariant = undefined;
          graph.addNode(node, parent);
        }
      });
      const registry = new ComponentRegistry();
      registry.rebuildPage('source', graph);
      const hooks = registry.createHooksForPage('source', () => graph);
      const added = hooks.onNodeAdded!;
      const previous = Object.getOwnPropertyDescriptor(
        Object.prototype,
        'componentSet',
      );
      const tailComponents = graph.getNode('tail')!.components;
      const failure = new Error('late family getter');
      const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
      hooks.onNodeAdded = (node) => {
        added(node);
        if (node.id === 'warm')
          Object.defineProperty(Object.prototype, 'componentSet', {
            configurable: true,
            get() {
              if (this === tailComponents) throw failure;
              return undefined;
            },
          });
      };
      const restore = () => {
        if (previous)
          Object.defineProperty(Object.prototype, 'componentSet', previous);
        else Reflect.deleteProperty(Object.prototype, 'componentSet');
      };
      graph.setHooks(hooks);
      const listener = vi.fn();
      registry.subscribeComponentIndex(listener);
      try {
        graph.batchUpdate(() => {
          graph.addNode(plainRect('warm'), 'inner');
          graph.addNode(plainRect('blocked'), 'inner');
        });
        expect(errors.mock.calls).toEqual([
          ['[SceneGraph] onNodeAdded hook failed for blocked', failure],
        ]);
        expect(listener).toHaveBeenCalledTimes(1);
        expect([...listener.mock.calls[0]![0].nodeIds]).toEqual(['warm']);
        restore();
        graph.updateComponent('blocked', 'transform', { x: 12 });
        expect([...listener.mock.calls[1]![0].nodeIds]).toEqual(['blocked']);
        expect([...listener.mock.calls[1]![0].componentSetIds]).toEqual([
          'family',
        ]);
      } finally {
        restore();
        errors.mockRestore();
        graph.destroy();
        ydoc.destroy();
      }
    });

    it('keeps queued parent writes out of the current hook snapshot and uses the new family in the next publication', () => {
      const { graph, ydoc, yNodes } = freshGraph();
      graph.batchUpdate(() => {
        graph.addNode(frameWithComponentSet('old-family', 'old-variant'));
        graph.addNode(frameWithComponentSet('new-family', 'new-variant'));
        for (const [id, parent] of [
          ['outer', 'old-family'],
          ['middle', 'outer'],
          ['inner', 'middle'],
        ]) {
          const node = componentVariant(id!);
          node.components.componentVariant = undefined;
          graph.addNode(node, parent);
        }
      });
      const registry = new ComponentRegistry();
      registry.rebuildPage('source', graph);
      const hooks = registry.createHooksForPage('source', () => graph);
      const added = hooks.onNodeAdded!;
      hooks.onNodeAdded = (node) => {
        added(node);
        if (node.id === 'first')
          yNodes.get('outer')!.set(SYS_PARENT_ID, 'new-family');
      };
      graph.setHooks(hooks);
      const listener = vi.fn();
      registry.subscribeComponentIndex(listener);
      try {
        graph.batchUpdate(() => {
          graph.addNode(plainRect('first'), 'inner');
          graph.addNode(plainRect('second'), 'inner');
        });
        expect(listener).toHaveBeenCalledTimes(2);
        expect([...listener.mock.calls[0]![0].nodeIds]).toEqual([
          'first',
          'second',
        ]);
        expect([...listener.mock.calls[0]![0].componentSetIds]).toEqual([
          'old-family',
        ]);
        expect([...listener.mock.calls[1]![0].nodeIds]).toEqual(['outer']);
        expect([...listener.mock.calls[1]![0].componentSetIds]).toEqual([
          'new-family',
          'old-family',
        ]);
        expect(graph.getNode('outer')!.parentId).toBe('new-family');
      } finally {
        graph.destroy();
        ydoc.destroy();
      }
    });

    it('shares enclosing-family ancestry inside one publication without changing its payload order', () => {
      const { graph, ydoc } = freshGraph();
      const registry = new ComponentRegistry();
      graph.batchUpdate(() => {
        graph.addNode(frameWithComponentSet('family', 'variant'));
        let parentId = 'family';
        for (let depth = 0; depth < 32; depth++) {
          const node = componentVariant(`parent-${depth}`);
          node.components.componentVariant = undefined;
          graph.addNode(node, parentId);
          parentId = node.id;
        }
      });
      registry.rebuildPage('source', graph);
      const hooks = registry.createHooksForPage('source', () => graph);
      const publishBatch = hooks.withBatch!;
      let insideHooks = false;
      hooks.withBatch = (publish) => {
        const previous = insideHooks;
        insideHooks = true;
        try {
          publishBatch(publish);
        } finally {
          insideHooks = previous;
        }
      };
      graph.setHooks(hooks);
      const listener = vi.fn();
      registry.subscribeComponentIndex(listener);
      const transaction = Object.getOwnPropertyDescriptor(
        ydoc,
        '_transaction',
      )!;
      let currentTransaction = transaction.value;
      let reads = 0;
      Object.defineProperty(ydoc, '_transaction', {
        configurable: true,
        get() {
          if (insideHooks) reads++;
          return currentTransaction;
        },
        set(value) {
          currentTransaction = value;
        },
      });
      const ids = Array.from({ length: 200 }, (_, index) => `child-${index}`);
      try {
        graph.batchUpdate(() => {
          for (const id of ids) graph.addNode(plainRect(id), 'parent-31');
        });
        expect(listener).toHaveBeenCalledTimes(1);
        const change = listener.mock.calls[0]![0];
        expect([...change.nodeIds]).toEqual(ids);
        expect([...change.componentSetIds]).toEqual(['family']);
        expect(reads).toBeLessThan(ids.length * 12);
      } finally {
        Object.defineProperty(ydoc, '_transaction', transaction);
        graph.destroy();
        ydoc.destroy();
      }
    });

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
      });
      expect(reads).toEqual(['left-variant-layer']);
      expect(registry.getRevision()).toBe(revision + 1);
      expect(graphSubscriber).toHaveBeenCalledTimes(1);
      expect(publicationCountsAtGraph).toEqual([1]);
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

    it('publishes page-qualified dependent instances before their source page disappears', () => {
      const registry = new ComponentRegistry();
      const { graph: source } = freshGraph();
      const { graph: consumer } = freshGraph();
      source.setHooks(registry.createHooksForPage('source', () => source));
      consumer.setHooks(
        registry.createHooksForPage('consumer', () => consumer),
      );
      addFamily(source, 'set', 'variant');
      consumer.addNode(instance('instance', 'set', 'variant'));
      const listener = vi.fn();
      registry.subscribeComponentIndex(listener);

      registry.removePage('source');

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
