import { describe, expect, it, vi } from 'vitest';
import { createNode } from '../../src/nodes/factory';
import { nodeLocalAffine, nodeWorldAffine } from '../../src/geometry';
import type { ComponentIndexReader } from '../../src/scene/ComponentIndexReader';
import { componentLayerId } from '../../src/scene/componentIdentity';
import { resolveInstanceTree } from '../../src/scene/resolvedInstanceTree';
import {
  resolveSceneTarget,
  resolveSceneTargets,
} from '../../src/scene/resolveSceneTarget';
import {
  createStandaloneSceneGraph,
  createTestComponentIndex,
  createTestNode,
} from '../../src/testing';

const unusedIndex: ComponentIndexReader = {
  resolveComponentSet: () => {
    throw new Error('ordinary node resolution must not query components');
  },
  getComponentSet: () => {
    throw new Error('ordinary node resolution must not query components');
  },
  getVariant: () => {
    throw new Error('ordinary node resolution must not query components');
  },
  getVariantLayer: () => {
    throw new Error('ordinary node resolution must not query components');
  },
  getInstances: () => {
    throw new Error('ordinary node resolution must not query components');
  },
};

describe('resolveSceneTarget', () => {
  it('resolves an ordinary target directly from the active graph', () => {
    const graph = createStandaloneSceneGraph();
    const node = createNode('rect', {
      transform: { x: 1, y: 2, width: 30, height: 40, rotation: 0 },
    });
    graph.addNode(node);

    const resolved = resolveSceneTarget({
      pageId: 'page',
      graph,
      components: unusedIndex,
      target: { kind: 'node', nodeId: node.id },
    });

    expect(resolved).toEqual({
      target: { kind: 'node', nodeId: node.id },
      node: graph.getNode(node.id),
      sourceNode: graph.getNode(node.id),
      rootInstance: undefined,
      layerPath: [],
      parentTarget: null,
      worldAffine: nodeWorldAffine(graph, node.id),
      clipChain: [],
    });
  });

  it('returns undefined for a missing real node', () => {
    const graph = createStandaloneSceneGraph();
    expect(
      resolveSceneTarget({
        pageId: 'page',
        graph,
        components: unusedIndex,
        target: { kind: 'node', nodeId: 'missing' },
      }),
    ).toBeUndefined();
  });

  it('keeps an inherited instance root node and its world affine in one geometry', () => {
    const graph = createStandaloneSceneGraph();
    const set = createTestNode('frame', {
      componentSet: { defaultVariantId: 'variant', variantAxes: [] },
    });
    set.id = 'set';
    set.name = 'Button';
    graph.addNode(set);
    const variant = createTestNode('frame', {
      componentVariant: { coordinates: {} },
      transform: { x: 0, y: 0, width: 240, height: 120, rotation: 0 },
    });
    variant.id = 'variant';
    graph.addNode(variant, set.id);
    const instance = createTestNode('frame', {
      instance: { componentSetId: set.id, variantId: variant.id },
      transform: { x: 80, y: 45, width: 100, height: 60, rotation: 25 },
      instanceOverrides: { properties: [] },
    });
    instance.id = 'instance';
    graph.addNode(instance);

    const resolved = resolveSceneTarget({
      pageId: 'page',
      graph,
      components: createTestComponentIndex(graph),
      target: { kind: 'node', nodeId: instance.id },
    });

    expect(resolved?.node).toMatchObject({
      name: 'Button',
      components: { transform: { width: 240, height: 120, rotation: 25 } },
    });
    expect(resolved?.worldAffine).toEqual(nodeLocalAffine(resolved!.node));
  });

  it('resolves shared paths and preserves the order of their logical and physical children', () => {
    const graph = createStandaloneSceneGraph();
    const variant = createTestNode('frame', {
      componentVariant: { coordinates: {} },
    });
    const set = createTestNode('frame', {
      componentSet: { defaultVariantId: variant.id, variantAxes: [] },
    });
    graph.addNode(set);
    graph.addNode(variant, set.id);
    const addLayer = (parent: string, id: string) => {
      const layer = createTestNode('frame', {
        componentLayer: { id: componentLayerId(id) },
      });
      graph.addNode(layer, parent);
      return layer;
    };
    const first = addLayer(variant.id, 'shared');
    const second = addLayer(variant.id, 'shared');
    const firstLeaf = addLayer(first.id, 'leaf');
    const secondLeaf = addLayer(second.id, 'leaf');
    const unique = addLayer(second.id, 'unique');
    const instance = createNode('frame', {
      instance: { componentSetId: set.id, variantId: variant.id },
    });
    graph.addNode(instance);
    const input = {
      pageId: 'page',
      graph,
      components: createTestComponentIndex(graph),
    };
    const targets = [['shared'], ['shared', 'leaf'], ['shared', 'unique']].map(
      (layerPath) => ({
        kind: 'instance-layer' as const,
        instanceId: instance.id,
        layerPath: layerPath.map(componentLayerId),
      }),
    );
    expect(
      resolveSceneTargets({ ...input, targets }).map(
        (match) => match.sourceNode.id,
      ),
    ).toEqual([first.id, firstLeaf.id, unique.id]);
    expect(
      resolveSceneTarget({ ...input, target: targets[2]! })?.sourceNode.id,
    ).toBe(unique.id);
    const tree = resolveInstanceTree({ ...input, instanceId: instance.id })!;
    const copies = tree.hierarchy.childrenOf(tree.root);
    for (const copy of copies) {
      expect(
        tree.hierarchy
          .logicalChildrenOf(copy)
          .map((child) => child.sourceNode.id),
      ).toEqual([firstLeaf.id, secondLeaf.id, unique.id]);
    }
    expect(
      tree.hierarchy.childrenOf(copies[0]!).map((child) => child.sourceNode.id),
    ).toEqual([firstLeaf.id]);
    expect(
      tree.hierarchy.childrenOf(copies[1]!).map((child) => child.sourceNode.id),
    ).toEqual([secondLeaf.id, unique.id]);
  });

  it('shares one occurrence projection across a multi-target selection', () => {
    const graph = createStandaloneSceneGraph();
    const set = createTestNode('frame', {
      componentSet: { defaultVariantId: 'variant', variantAxes: [] },
    });
    set.id = 'set';
    graph.addNode(set);
    const variant = createTestNode('frame', {
      componentVariant: { coordinates: {} },
    });
    variant.id = 'variant';
    graph.addNode(variant, set.id);
    const instance = createTestNode('frame', {
      instance: { componentSetId: set.id, variantId: variant.id },
      instanceOverrides: { properties: [] },
    });
    instance.id = 'instance';
    graph.addNode(instance);
    const components = createTestComponentIndex(graph);
    const getVariant = vi.spyOn(components, 'getVariant');
    resolveSceneTarget({
      pageId: 'page',
      graph,
      components,
      target: { kind: 'node', nodeId: instance.id },
    });
    const callsForOneProjection = getVariant.mock.calls.length;
    getVariant.mockClear();

    const resolved = resolveSceneTargets({
      pageId: 'page',
      graph,
      components,
      targets: [
        { kind: 'node', nodeId: instance.id },
        { kind: 'node', nodeId: instance.id },
      ],
    });

    expect(resolved).toHaveLength(2);
    expect(getVariant).toHaveBeenCalledTimes(callsForOneProjection);
  });
});
