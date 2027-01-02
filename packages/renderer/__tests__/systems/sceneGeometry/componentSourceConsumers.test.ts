import { expect, it } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import type { ComponentNodeAddress } from '@repo/engine/scene';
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

it('reaches an instance through a component of another page that holds the changed one', () => {
  const pages = {
    canvas: createStandaloneSceneGraph(),
    library: createStandaloneSceneGraph(),
  };
  const add = (
    page: keyof typeof pages,
    id: string,
    parentId: string | null,
    components: Parameters<typeof createNode>[1],
  ) =>
    pages[page].addNode({ ...createNode('frame', components), id }, parentId);
  for (const [page, name] of [
    ['canvas', 'icon'],
    ['library', 'button'],
  ] as const) {
    add(page, `${name}Set`, null, {
      componentSet: { defaultVariantId: `${name}Variant`, variantAxes: [] },
      children: {},
    });
    add(page, `${name}Variant`, `${name}Set`, {
      componentVariant: { coordinates: {} },
      children: {},
    });
  }
  add('library', 'icon', 'buttonVariant', {
    instance: { componentSetId: 'iconSet', variantId: 'iconVariant' },
  });
  add('canvas', 'placed', null, {
    instance: { componentSetId: 'buttonSet', variantId: 'buttonVariant' },
  });
  const readers = Object.entries(pages).map(([pageId, graph]) =>
    createTestComponentIndex(graph, pageId),
  );
  const components = {
    ...readers[0]!,
    getInstances: ({ nodeId }: { nodeId: string }) =>
      Object.keys(pages).flatMap((pageId, index) => [
        ...readers[index]!.getInstances({ pageId, nodeId }),
      ]),
    getEnclosingComponentSets: (instances: readonly ComponentNodeAddress[]) =>
      readers.flatMap((reader) => [
        ...reader.getEnclosingComponentSets!(instances),
      ]),
  };
  const elsewhere: ComponentNodeAddress[] = [];
  expect(
    componentSourceConsumers(
      { pageId: 'canvas', graph: pages.canvas, components },
      ['iconSet'],
      elsewhere,
    ),
  ).toEqual(new Set(['placed']));
  expect(elsewhere).toEqual([{ pageId: 'library', nodeId: 'buttonSet' }]);
});
