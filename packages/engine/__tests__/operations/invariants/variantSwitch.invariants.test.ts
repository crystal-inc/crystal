import { fc, it } from '@fast-check/vitest';
import { describe, expect } from 'vitest';
import { createInstanceNode } from '@repo/engine/nodes';
import {
  createSwitchVariantIntent,
  planEditIntent,
} from '@repo/engine/operations';
import { componentLayerId } from '@repo/engine/scene';
import {
  createStandaloneSceneGraph,
  createTestComponentIndex,
  createTestNode,
} from '@repo/engine/testing';

describe('variant switch invariants', () => {
  it.prop([
    fc.record({
      overrideIds: fc.uniqueArray(fc.integer({ min: 0, max: 12 }), {
        minLength: 1,
        maxLength: 8,
      }),
      incomingIds: fc.uniqueArray(fc.integer({ min: 0, max: 12 }), {
        maxLength: 8,
      }),
    }),
  ])(
    'keeps exactly the descendant overrides whose complete logical paths survive',
    ({ overrideIds, incomingIds }) => {
      const graph = createStandaloneSceneGraph();
      const set = createTestNode('frame', {
        componentSet: { defaultVariantId: 'outgoing', variantAxes: [] },
      });
      set.id = 'set';
      graph.addNode(set);
      const outgoing = createTestNode('frame', {
        componentVariant: { coordinates: {} },
      });
      outgoing.id = 'outgoing';
      graph.addNode(outgoing, set.id);
      const incoming = createTestNode('frame', {
        componentVariant: { coordinates: {} },
        transform: { width: 240, height: 120 },
      });
      incoming.id = 'incoming';
      graph.addNode(incoming, set.id);

      for (const id of overrideIds) {
        const logicalId = componentLayerId(`layer-${id}`);
        const layer = createTestNode('rect', {
          componentLayer: { id: logicalId },
        });
        layer.id = `outgoing-${id}`;
        graph.addNode(layer, outgoing.id);
      }
      for (const id of incomingIds) {
        const logicalId = componentLayerId(`layer-${id}`);
        const layer = createTestNode('rect', {
          componentLayer: { id: logicalId },
        });
        layer.id = `incoming-${id}`;
        graph.addNode(layer, incoming.id);
      }

      const overrides = overrideIds.map((id) => ({
        layerPath: [componentLayerId(`layer-${id}`)],
        property: { kind: 'node-field' as const, field: 'name' as const },
        value: { kind: 'value' as const, value: `Override ${id}` },
      }));
      const instance = createInstanceNode({
        transform: {
          x: 640,
          y: 480,
          width: 100,
          height: 100,
          rotation: 15,
        },
        componentSetId: set.id,
        variantId: outgoing.id,
      });
      graph.addNode(instance);
      graph.updateComponent(instance.id, 'instanceOverrides', {
        properties: overrides,
      });

      const result = planEditIntent(
        {
          pageId: 'page',
          graph,
          components: createTestComponentIndex(graph),
        },
        createSwitchVariantIntent(
          { kind: 'node', nodeId: instance.id },
          incoming.id,
        ),
      );

      if (!result.ok || result.plan === null) {
        throw new Error('expected an instance-source-switch plan');
      }
      if (result.plan.write.kind !== 'instance-source-switch') {
        throw new Error('expected an instance-source-switch write');
      }
      const incomingSet = new Set(incomingIds);
      // Overrides are state keyed by address; stored order is canonical.
      expect(
        result.plan.write.overrides.map(({ layerPath }) => layerPath[0]).sort(),
      ).toEqual(
        overrideIds
          .filter((id) => incomingSet.has(id))
          .map((id) => componentLayerId(`layer-${id}`))
          .sort(),
      );
      expect(result.plan.effectiveNode.components.transform).toMatchObject({
        x: 640,
        y: 480,
        width: 240,
        height: 120,
        rotation: 15,
      });
    },
  );
});
