import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createNode } from '../../../src/nodes/factory';
import { componentLayerId } from '../../../src/scene/componentIdentity';
import { deepCloneSubtree } from '../../../src/scene/componentHelpers';
import { createStandaloneSceneGraph } from '../../../src/testing';

const familyShape = fc.record({
  layerIds: fc.uniqueArray(
    fc.string({ minLength: 1, maxLength: 12 }).map((id) => `layer-${id}`),
    { minLength: 1, maxLength: 8 },
  ),
  variantCount: fc.integer({ min: 1, max: 5 }),
});

function buildFamily(layerIds: readonly string[], variantCount: number) {
  const graph = createStandaloneSceneGraph();
  const set = createNode('frame', {
    transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    componentSet: { defaultVariantId: 'pending', variantAxes: [] },
  });
  graph.addNode(set);

  for (let variantIndex = 0; variantIndex < variantCount; variantIndex++) {
    const variant = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      componentVariant: { coordinates: {} },
    });
    graph.addNode(variant, set.id);
    let parentId = variant.id;
    for (const id of layerIds) {
      const layer = createNode('frame', {
        transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
        componentLayer: { id: componentLayerId(id) },
      });
      graph.addNode(layer, parentId);
      parentId = layer.id;
    }
  }
  graph.updateComponent(set.id, 'componentSet', {
    defaultVariantId: graph.getChildIds(set.id)[0]!,
    variantAxes: [],
  });
  return { graph, set };
}

function pathsByVariant(
  nodes: readonly ReturnType<typeof createNode>[],
): readonly (readonly string[])[] {
  const byParent = new Map<string | null, typeof nodes>();
  for (const node of nodes) {
    const siblings = byParent.get(node.parentId) ?? [];
    byParent.set(node.parentId, [...siblings, node]);
  }
  const set = nodes.find((node) => node.components.componentSet !== undefined)!;
  return (byParent.get(set.id) ?? []).map((variant) => {
    const path: string[] = [];
    let parentId = variant.id;
    while (true) {
      const child = byParent.get(parentId)?.[0];
      if (!child) return path;
      if (child.components.componentLayer) {
        path.push(child.components.componentLayer.id);
      }
      parentId = child.id;
    }
  });
}

describe('clone-mode invariants', () => {
  it('variant preserves logical paths; independent preserves their shape with disjoint identities', () => {
    fc.assert(
      fc.property(familyShape, ({ layerIds, variantCount }) => {
        const { graph, set } = buildFamily(layerIds, variantCount);
        const source = [
          graph.getNode(set.id)!,
          ...graph.getDescendants(set.id),
        ];
        const sourcePaths = pathsByVariant(source);
        const variantPaths = pathsByVariant(
          deepCloneSubtree(graph, set.id, 'variant'),
        );
        const independentPaths = pathsByVariant(
          deepCloneSubtree(graph, set.id, 'independent'),
        );

        expect(variantPaths).toEqual(sourcePaths);
        expect(independentPaths.map((path) => path.length)).toEqual(
          sourcePaths.map((path) => path.length),
        );
        expect(new Set(independentPaths.flat()).size).toBe(layerIds.length);
        expect(
          independentPaths.every((path) =>
            path.every((id) => !layerIds.includes(id)),
          ),
        ).toBe(true);
        for (const path of independentPaths.slice(1)) {
          expect(path).toEqual(independentPaths[0]);
        }
      }),
    );
  });
});
