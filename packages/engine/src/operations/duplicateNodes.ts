import type { SceneGraphLike } from '../scene/SceneGraphLike';
import type { BaseNode } from '../nodes/types';
import { createInstanceNode } from '../nodes/factory';
import {
  deepCloneSubtree,
  isComponentSetVariant,
} from '../scene/componentHelpers';
import { getWorldTransform } from '../geometry';

/**
 * Duplicate one or more nodes in the scene.
 *
 * Per id:
 *  - If the source is a variant inside a ComponentSet, create a frame
 *    instance pointing at the set + variant (matches user expectation:
 *    dragging a variant out doesn't deep-clone the variant subtree).
 *  - Otherwise deep-clone the subtree with regenerated ids and add the
 *    clones to the same parent as the source.
 *
 * Returns an array index-aligned with `nodeIds`: each slot holds the new
 * root id, or `null` when the source was missing / the duplication failed.
 * Callers that need a primary-id lookup can rely on positional alignment.
 *
 * Does NOT wrap in any atomic transaction — callers are responsible for
 * grouping mutations into a single undo entry if desired.
 */
export function duplicateNodes(
  graph: SceneGraphLike,
  nodeIds: readonly string[],
): (string | null)[] {
  const result: (string | null)[] = [];
  for (const id of nodeIds) {
    const source = graph.getNode(id);
    if (!source) {
      result.push(null);
      continue;
    }
    const newRootId = isComponentSetVariant(graph, source)
      ? duplicateVariantAsInstance(graph, source)
      : duplicateGeneric(graph, source);
    result.push(newRootId);
  }
  return result;
}

function duplicateVariantAsInstance(graph: SceneGraphLike, variant: BaseNode): string | null {
  const setId = variant.parentId;
  if (!setId) return null;
  const setNode = graph.getNode(setId);
  const targetParentId = setNode?.parentId ?? null;

  // Variant's local transform is relative to its ComponentSet, but the new
  // instance is parented as a sibling of the ComponentSet — a different
  // coordinate space. Use the variant's world transform end-to-end (position
  // AND rotation), then subtract the target parent's world offset / rotation
  // so the instance lands at the same on-screen pose as the source variant.
  // Mirrors `moveNodePreservingWorldPosition` semantics.
  const variantWorld = getWorldTransform(graph, variant.id);
  const targetParentWorld = targetParentId
    ? getWorldTransform(graph, targetParentId)
    : { x: 0, y: 0, rotation: 0 };

  const t = variant.components.transform;
  const instance = createInstanceNode({
    transform: {
      x: variantWorld.x - targetParentWorld.x,
      y: variantWorld.y - targetParentWorld.y,
      width: t.width,
      height: t.height,
      rotation: variantWorld.rotation - targetParentWorld.rotation,
    },
    mainComponentId: setId,
    activeVariantId: variant.id,
  });
  graph.addNode({ ...instance, parentId: targetParentId }, targetParentId);
  return instance.id;
}

function duplicateGeneric(graph: SceneGraphLike, source: BaseNode): string | null {
  const clones = deepCloneSubtree(graph, source.id);
  if (clones.length === 0) return null;
  // deepCloneSubtree returns root at index 0 with parentId=null; reparent to source's parent.
  const root: BaseNode = { ...clones[0]!, parentId: source.parentId };
  graph.addNode(root, root.parentId);
  for (let i = 1; i < clones.length; i++) {
    graph.addNode(clones[i]!, clones[i]!.parentId);
  }
  return root.id;
}
