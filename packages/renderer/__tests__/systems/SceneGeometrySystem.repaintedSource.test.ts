import { expect, it } from 'vitest';
import {
  createInstanceNode,
  createNode,
  type NodeComponents,
} from '@repo/engine/nodes';
import { type ComponentIndexChange } from '@repo/engine/scene';
import { createTestComponentIndex } from '@repo/engine/testing';
import { SceneGeometrySystem } from '../../src/systems/SceneGeometryProjection';
import {
  allDirty,
  fixture,
  source,
} from './invariants/_fixedFreeGeometryFixture';

const PAGE = 'page';

it('lays instances out again for their component unless it was only repainted', () => {
  const owner = fixture(source());
  const { graph, context } = owner;
  const transform = { x: 0, y: 0, width: 40, height: 20, rotation: 0 };
  graph.addNode({
    ...createNode('frame', {
      componentSet: { defaultVariantId: 'variant', variantAxes: [] },
    }),
    id: 'set',
  });
  graph.addNode(
    {
      ...createNode('frame', {
        componentVariant: { coordinates: {} },
        transform,
      }),
      id: 'variant',
    },
    'set',
  );
  graph.addNode({
    ...createInstanceNode({
      transform,
      componentSetId: 'set',
      variantId: 'variant',
    }),
    id: 'instance',
  });
  const listeners = new Set<(change: ComponentIndexChange) => void>();
  const components = {
    ...createTestComponentIndex(graph, PAGE),
    subscribeComponentIndex: (
      listener: (change: ComponentIndexChange) => void,
    ) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  const marked: string[] = [];
  const system = new SceneGeometrySystem();
  system.init({
    ...context,
    state: {
      ...context.state,
      getActivePageId: () => PAGE,
      getComponentIndex: () => components,
    },
    dirtyTracker: { markNode: (id: string) => marked.push(id) },
  } as never);
  system.update(allDirty());
  const markedBy = (...touched: (keyof NodeComponents)[]) => {
    marked.length = 0;
    const change: ComponentIndexChange = {
      pageId: PAGE,
      nodeIds: new Set(['variant']),
      touched: new Map([['variant', new Set(touched)]]),
      componentSetIds: new Set(['set']),
    };
    for (const listener of [...listeners]) listener(change);
    return [...marked];
  };
  expect(markedBy('fills')).toEqual([]);
  expect(markedBy('fills', 'transform')).toEqual(['instance']);
  expect(markedBy('strokes')).toEqual(['instance']);
  system.destroy();
  owner.close();
});
