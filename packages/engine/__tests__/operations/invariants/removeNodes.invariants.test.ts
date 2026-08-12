import { fc, it } from '@fast-check/vitest';
import { describe, expect } from 'vitest';
import { hasComponent } from '@repo/engine/nodes';
import { removeNodesPreservingComponentInstances } from '@repo/engine/operations';
import {
  createStandaloneSceneGraph,
  createTestComponentIndex,
  createTestSceneGraphsByPage,
} from '@repo/engine/testing';
import { addInstance, addSet } from '../_removeNodesFixtures';

describe('removeNodesPreservingComponentInstances invariants', () => {
  const scenario = fc.integer({ min: 1, max: 4 }).chain((variantCount) =>
    fc.record({
      variantCount: fc.constant(variantCount),
      assignments: fc.array(fc.integer({ min: 0, max: variantCount - 1 }), {
        maxLength: 8,
      }),
      deletedIndices: fc.uniqueArray(
        fc.integer({ min: 0, max: variantCount - 1 }),
        { minLength: 1, maxLength: variantCount },
      ),
    }),
  );

  it.prop([scenario])(
    'leaves no dangling instance or ComponentSet references for generated variant deletions',
    ({ variantCount, assignments, deletedIndices }) => {
      const graph = createStandaloneSceneGraph();
      const { set, variants } = addSet(graph, variantCount);
      const instances = assignments.map((variantIndex) => ({
        node: addInstance(graph, set.id, variants[variantIndex]!.id),
        variantIndex,
      }));

      removeNodesPreservingComponentInstances({
        pageId: 'page',
        scenes: createTestSceneGraphsByPage(graph),
        components: createTestComponentIndex(graph),
        nodeIds: deletedIndices.map((index) => variants[index]!.id),
      });

      for (const { node, variantIndex } of instances) {
        const current = graph.getNode(node.id)!;
        if (deletedIndices.includes(variantIndex)) {
          expect(hasComponent(current, 'instance')).toBe(false);
          continue;
        }
        expect(hasComponent(current, 'instance')).toBe(true);
        const link = current.components.instance!;
        expect(graph.getNode(link.componentSetId)).toBeDefined();
        expect(graph.getNode(link.variantId)).toBeDefined();
      }

      const survivingVariants = variants.filter(
        (_variant, index) => !deletedIndices.includes(index),
      );
      const currentSet = graph.getNode(set.id);
      if (survivingVariants.length === 0) {
        expect(currentSet).toBeUndefined();
      } else {
        expect(currentSet).toBeDefined();
        const defaultId = currentSet!.components.componentSet!.defaultVariantId;
        expect(survivingVariants.map(({ id }) => id)).toContain(defaultId);
        expect(graph.getNode(defaultId)?.parentId).toBe(set.id);
      }
    },
  );
});
