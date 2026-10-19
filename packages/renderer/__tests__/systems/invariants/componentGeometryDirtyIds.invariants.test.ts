import { fc, it } from '@fast-check/vitest';
import { expect, vi } from 'vitest';
import { createNode, hasComponent } from '@repo/engine/nodes';
import {
  createStandaloneSceneGraph,
  createTestComponentIndex,
} from '@repo/engine/testing';
import { expandComponentGeometryDirtyIds } from '../../../src/systems/SpatialIndexSystem';

it.prop(
  [
    fc.array(
      fc.record({
        type: fc.constantFrom(
          'rect' as const,
          'ellipse' as const,
          'frame' as const,
          'path' as const,
          'polygon' as const,
          'star' as const,
          'line' as const,
          'arrow' as const,
          'image' as const,
          'text' as const,
          'group' as const,
          'section' as const,
        ),
        parentSeed: fc.nat(1000),
        component: fc.boolean(),
        dirty: fc.boolean(),
      }),
      { minLength: 1, maxLength: 40 },
    ),
    fc.boolean(),
  ],
  { numRuns: 120, seed: 20261004 },
)(
  'matches nearest source owners, dependency order and active instances across arbitrary physical forests',
  (inputs, reverse) => {
    const graph = createStandaloneSceneGraph();
    try {
      const containers: string[] = [],
        componentSets: string[] = [],
        dirtyIds: string[] = [];
      graph.batchUpdate(() => {
        inputs.forEach((input, i) => {
          const node = createNode(
            input.type,
            input.type === 'frame' && input.component
              ? {
                  componentSet: {
                    defaultVariantId: 'missing',
                    variantAxes: [],
                  },
                }
              : {},
          );
          node.id = `n${i}`;
          const parentIndex = input.parentSeed % (containers.length + 1);
          graph.addNode(
            node,
            parentIndex === 0 ? null : containers[parentIndex - 1],
          );
          if (['frame', 'group', 'section'].includes(input.type))
            containers.push(node.id);
          if (hasComponent(node, 'componentSet')) componentSets.push(node.id);
          if (input.dirty) dirtyIds.push(node.id);
        });
        componentSets.forEach((id, i) => {
          const instance = createNode('frame', {
            instance: { componentSetId: id, variantId: 'missing' },
            instanceOverrides: { properties: [] },
          });
          instance.id = `instance${i}`;
          graph.addNode(instance);
        });
      });
      const dirty = new Set(reverse ? [...dirtyIds].reverse() : dirtyIds);
      dirty.add('removed');
      const components = createTestComponentIndex(graph);
      // Independent original oracle: materialize every ancestor chain, then
      // select its first component set. Keep call order as well as membership.
      const owners = new Set<string>(),
        expected = new Set(dirty);
      for (const id of dirty) {
        const node = graph.getNode(id);
        if (!node) continue;
        if (hasComponent(node, 'componentSet')) owners.add(node.id);
        for (const ancestor of graph.getAncestors(id)) {
          if (hasComponent(ancestor, 'componentSet')) {
            owners.add(ancestor.id);
            break;
          }
        }
      }
      for (const id of owners)
        for (const instance of components.getInstances({
          pageId: 'page',
          nodeId: id,
        }))
          expected.add(instance.nodeId);
      const dependencies = vi.spyOn(components, 'getInstances');
      const reads = vi.spyOn(graph, 'getNode');
      expect([
        ...expandComponentGeometryDirtyIds(graph, 'page', components, dirty),
      ]).toEqual([...expected]);
      expect(dependencies.mock.calls).toEqual(
        [...owners].map((nodeId) => [{ pageId: 'page', nodeId }]),
      );
      expect(reads.mock.calls.length).toBeLessThanOrEqual(
        3 * graph.getAllNodes().size + 2,
      );
    } finally {
      graph.destroy();
    }
  },
);
