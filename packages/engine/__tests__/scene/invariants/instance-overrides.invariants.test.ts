import { expect } from 'vitest';
import { it } from '@fast-check/vitest';
import { clearInstanceOverride, listInstanceOverrides } from '@repo/engine/scene';
import { divergedInstance } from './_instanceOverrideArbitraries';

it.prop([divergedInstance])(
  'clearing everything the enumeration lists leaves nothing to reset',
  ({ graph, instanceId }) => {
    // The invariant the whole feature rests on: what the menu OFFERS and what
    // the code can UNDO are the same set. A reset that runs and leaves
    // something behind is exactly the defect this catches.
    for (const override of listInstanceOverrides(graph, graph.getNode(instanceId)!)) {
      clearInstanceOverride(graph, instanceId, override);
    }

    expect(listInstanceOverrides(graph, graph.getNode(instanceId)!)).toEqual([]);
  },
);

it.prop([divergedInstance])('never moves the instance', ({ graph, instanceId }) => {
  const before = { ...graph.getNode(instanceId)!.components.transform };

  for (const override of listInstanceOverrides(graph, graph.getNode(instanceId)!)) {
    clearInstanceOverride(graph, instanceId, override);
  }

  const after = graph.getNode(instanceId)!.components.transform;
  expect({ x: after.x, y: after.y }).toEqual({ x: before.x, y: before.y });
});
