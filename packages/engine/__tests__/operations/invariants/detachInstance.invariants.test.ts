import { fc, it } from '@fast-check/vitest';
import { describe, expect } from 'vitest';
import { createInstanceNode, hasComponent } from '@repo/engine/nodes';
import { detachInstanceInPlace } from '@repo/engine/operations';
import { componentLayerId } from '@repo/engine/scene';
import {
  createStandaloneSceneGraph,
  createTestComponentIndex,
  createTestNode,
} from '@repo/engine/testing';

describe('detach instance invariants', () => {
  it.prop([
    fc.uniqueArray(
      fc.record({
        id: fc.integer({ min: 0, max: 12 }),
        opacityPercent: fc.integer({ min: 0, max: 100 }),
      }),
      {
        selector: ({ id }) => id,
        minLength: 1,
        maxLength: 8,
      },
    ),
  ])(
    'materializes every generated descendant override and removes component ownership',
    (layers) => {
      const graph = createStandaloneSceneGraph();
      const set = createTestNode('frame', {
        componentSet: { defaultVariantId: 'variant', variantAxes: [] },
      });
      set.id = 'set';
      graph.addNode(set);
      const variant = createTestNode('frame', {
        componentVariant: { coordinates: {} },
        children: { clipContent: false },
      });
      variant.id = 'variant';
      graph.addNode(variant, set.id);

      for (const { id } of layers) {
        const layer = createTestNode('rect', {
          componentLayer: { id: componentLayerId(`layer-${id}`) },
        });
        layer.id = `source-${id}`;
        layer.name = `Layer ${id}`;
        graph.addNode(layer, variant.id);
      }
      const instance = createInstanceNode({
        transform: { x: 300, y: 200, width: 100, height: 100, rotation: 0 },
        componentSetId: set.id,
        variantId: variant.id,
      });
      graph.addNode(instance);
      graph.updateComponent(instance.id, 'instanceOverrides', {
        properties: layers.map(({ id, opacityPercent }) => ({
          layerPath: [componentLayerId(`layer-${id}`)],
          property: {
            kind: 'component-field',
            component: 'appearance',
            path: ['opacity'],
          },
          value: { kind: 'value', value: opacityPercent / 100 },
        })),
      });

      expect(
        detachInstanceInPlace({
          instancePageId: 'page',
          instanceGraph: graph,
          components: createTestComponentIndex(graph),
          instanceId: instance.id,
        }),
      ).toBeNull();

      const detached = graph.getNode(instance.id)!;
      expect(hasComponent(detached, 'instance')).toBe(false);
      expect(detached.components.instanceOverrides).toBeUndefined();
      const detachedLayers = graph.getChildren(instance.id);
      expect(detachedLayers).toHaveLength(layers.length);
      const firstCloneNumber = Math.max(...layers.map(({ id }) => id)) + 1;
      for (const [index, { id, opacityPercent }] of layers.entries()) {
        const layer = detachedLayers[index]!;
        expect(layer.name).toBe(`Layer ${firstCloneNumber + index}`);
        expect(layer.components.appearance.opacity).toBe(opacityPercent / 100);
        expect(layer.components.componentLayer).toBeUndefined();
        expect(graph.getNode(`source-${id}`)?.name).toBe(`Layer ${id}`);
        expect(
          graph.getNode(`source-${id}`)?.components.appearance.opacity,
        ).toBe(1);
      }
    },
  );
});
