import { describe, expect, it, vi } from 'vitest';
import { createNode } from '../../src/nodes/factory';
import { nodeLocalAffine, nodeWorldAffine } from '../../src/geometry';
import type { ComponentIndexReader } from '../../src/scene/ComponentIndexReader';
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
