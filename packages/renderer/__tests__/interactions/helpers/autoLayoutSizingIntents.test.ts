import { expect, it } from 'vitest';
import {
  DEFAULT_FLEX_ITEM_LAYOUT,
  DEFAULT_FLEX_LAYOUT,
} from '@repo/engine/layout';
import { createInstanceNode } from '@repo/engine/nodes';
import { componentLayerId, resolveSceneTarget } from '@repo/engine/scene';
import {
  createStandaloneSceneGraph,
  createTestComponentIndex,
  createTestNode,
} from '@repo/engine/testing';
import { autoLayoutSizingIntents } from '../../../src/interactions/helpers/autoLayoutSizingIntents';

it('switching an occurrence to Hug fixes Fill children in every frame addressed by its override', () => {
  const graph = createStandaloneSceneGraph();
  const variant = createTestNode('frame', {
    componentVariant: { coordinates: {} },
  });
  const set = createTestNode('frame', {
    componentSet: { defaultVariantId: variant.id, variantAxes: [] },
  });
  graph.addNode(set);
  graph.addNode(variant, set.id);
  const shared = componentLayerId('shared');
  const addFrame = () => {
    const frame = createTestNode('frame', {
      componentLayer: { id: shared },
      children: {
        flexLayout: { ...DEFAULT_FLEX_LAYOUT, direction: 'horizontal' },
      },
    });
    graph.addNode(frame, variant.id);
    return frame;
  };
  // Moving a frame from a sibling variant keeps its logical identity.
  addFrame();
  const moved = addFrame();
  const unique = componentLayerId('unique');
  const leaf = createTestNode('rect', {
    componentLayer: { id: unique },
    layoutChild: {
      ...DEFAULT_FLEX_ITEM_LAYOUT,
      sizing: { horizontal: 'fill', vertical: 'fixed' },
    },
  });
  graph.addNode(leaf, moved.id);
  const instance = createInstanceNode({
    componentSetId: set.id,
    variantId: variant.id,
    transform: variant.components.transform,
  });
  graph.addNode(instance);
  const read = {
    pageId: 'page',
    graph,
    components: createTestComponentIndex(graph),
  };
  const target = {
    kind: 'instance-layer' as const,
    instanceId: instance.id,
    layerPath: [shared],
  };
  const parent = resolveSceneTarget({ ...read, target })!;
  expect(
    autoLayoutSizingIntents(read, parent, {
      kind: 'container-sizing',
      axis: 'horizontal',
      value: 'hug',
    }),
  ).toContainEqual({
    kind: 'set-property',
    target: { ...target, layerPath: [shared, unique] },
    property: {
      kind: 'component-field',
      component: 'layoutChild',
      path: ['sizing', 'horizontal'],
    },
    value: 'fixed',
  });
});
