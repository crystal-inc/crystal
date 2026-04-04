import { useSceneStore } from '@/features/editor/core/stores/scene';
import { hasComponent } from '@repo/engine/nodes';
import { deepCloneSubtree } from '@repo/engine/scene';
import { computeCombinedBounds } from '@repo/engine/geometry';

export function addVariant(componentSetId: string): void {
  const scene = useSceneStore.getState();
  const graph = scene.graph;
  const setNode = graph.getNode(componentSetId);
  if (!setNode || !hasComponent(setNode, 'componentSet') || !hasComponent(setNode, 'children')) return;

  const variantIds = setNode.components.children.childrenIds;
  const lastVariantId = variantIds[variantIds.length - 1];
  if (!lastVariantId) return;

  const clones = deepCloneSubtree(graph, lastVariantId);
  if (clones.length === 0) return;

  const clonedVariant = clones[0]!;
  const variantNumber = variantIds.length + 1;
  clonedVariant.name = `Variant ${variantNumber}`;

  const lastVariant = graph.getNode(lastVariantId);
  if (lastVariant) {
    const lastT = lastVariant.components.transform;
    clonedVariant.components.transform = {
      ...clonedVariant.components.transform,
      x: lastT.x + lastT.width + 20,
      y: lastT.y,
    };
  }

  scene.addNode(clonedVariant, componentSetId);
  for (let i = 1; i < clones.length; i++) {
    scene.addNode(clones[i]!, clones[i]!.parentId);
  }

  // Resize ComponentSet to fit all variants
  const updatedSet = graph.getNode(componentSetId)!;
  const allVariantIds = updatedSet.components.children!.childrenIds;
  const bounds = computeCombinedBounds(graph, new Set(allVariantIds));
  scene.updateComponent(componentSetId, 'transform', {
    x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height,
  });
}
