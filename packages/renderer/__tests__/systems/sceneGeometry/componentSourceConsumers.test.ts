import { expect, it } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import {
  createStandaloneSceneGraph,
  createTestComponentIndex,
} from '@repo/engine/testing';
import { componentSourceConsumers } from '../../../src/systems/sceneGeometry/componentSourceConsumers';

it('keeps the last local instance when a nested source has many consumers', () => {
  const pageId = 'canvas';
  const graph = createStandaloneSceneGraph();
  const variant = createNode('frame', {
    componentVariant: { coordinates: {} },
    children: {},
  });
  const outer = createNode('frame', {
    componentSet: { defaultVariantId: variant.id, variantAxes: [] },
    children: {},
  });
  const inner = createNode('frame', {
    instance: { componentSetId: 'inner', variantId: 'variant' },
  });
  const local = createNode('frame', {
    instance: { componentSetId: outer.id, variantId: variant.id },
  });
  graph.addNode(outer);
  graph.addNode(variant, outer.id);
  graph.addNode(inner, variant.id);
  graph.addNode(local);

  const many = Array.from({ length: 150_000 }, (_, i) => ({
    pageId: 'other-page',
    nodeId: String(i),
  }));
  many.push({ pageId, nodeId: local.id });
  const components = {
    ...createTestComponentIndex(graph, pageId),
    getInstances: ({ nodeId }: { nodeId: string }) =>
      nodeId === outer.id ? many : [{ pageId, nodeId: inner.id }],
  };
  expect(
    componentSourceConsumers({ pageId, graph, components }, ['inner']),
  ).toEqual(new Set([inner.id, local.id]));
});
