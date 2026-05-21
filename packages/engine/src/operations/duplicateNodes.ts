import type { SceneGraphLike } from '../scene/SceneGraphLike';
import type { BaseNode } from '../nodes/types';
import { createNode } from '../nodes/factory';
import { deepCloneSubtree } from '../scene/componentHelpers';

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
 * Returns the new root ids in input order. Source ids that don't exist
 * are silently skipped.
 *
 * Does NOT wrap in any atomic transaction — callers are responsible for
 * grouping mutations into a single undo entry if desired.
 */
export function duplicateNodes(graph: SceneGraphLike, nodeIds: readonly string[]): string[] {
  const newRootIds: string[] = [];
  for (const id of nodeIds) {
    const source = graph.getNode(id);
    if (!source) continue;

    const newRootId = isComponentSetVariant(graph, source)
      ? duplicateVariantAsInstance(graph, source)
      : duplicateGeneric(graph, source);

    if (newRootId) newRootIds.push(newRootId);
  }
  return newRootIds;
}

function isComponentSetVariant(graph: SceneGraphLike, node: BaseNode): boolean {
  if (!node.components.component) return false;
  if (!node.parentId) return false;
  const parent = graph.getNode(node.parentId);
  return !!parent?.components.componentSet;
}

function duplicateVariantAsInstance(graph: SceneGraphLike, variant: BaseNode): string | null {
  const setId = variant.parentId;
  if (!setId) return null;
  const t = variant.components.transform;
  const instance = createNode('frame', {
    transform: { x: t.x, y: t.y, width: t.width, height: t.height, rotation: t.rotation },
    instance: { mainComponentId: setId, activeVariantId: variant.id },
  });
  // Place the instance as sibling of the ComponentSet (child of set's parent)
  const setNode = graph.getNode(setId);
  const targetParentId = setNode?.parentId ?? null;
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
