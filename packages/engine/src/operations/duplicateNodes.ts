import type { SceneGraphLike } from '../scene/SceneGraphLike';
import type { BaseNode } from '../nodes/types';
import { createInstanceNode } from '../nodes/factory';
import {
  deepCloneSubtree,
  isComponentSetVariant,
} from '../scene/componentHelpers';
import { getWorldTransform } from '../geometry';

export interface PreparedDuplicateNodes {
  /** Root ids aligned with the requested source ids. */
  readonly newIds: readonly (string | null)[];
  /** Detached roots and descendants in parent-before-child insertion order. */
  readonly nodes: readonly BaseNode[];
}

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
  const prepared = prepareDuplicateNodes(graph, nodeIds);
  addPreparedDuplicateNodes(graph, prepared);
  return [...prepared.newIds];
}

/**
 * Build duplicate snapshots without mutating the document graph. This is used
 * by interactions that need to preview copies before one terminal atomic
 * action materializes them.
 */
export function prepareDuplicateNodes(
  graph: SceneGraphLike,
  nodeIds: readonly string[],
): PreparedDuplicateNodes {
  const result: (string | null)[] = [];
  const nodes: BaseNode[] = [];
  for (const id of nodeIds) {
    const source = graph.getNode(id);
    if (!source) {
      result.push(null);
      continue;
    }
    const duplicate = isComponentSetVariant(graph, source)
      ? prepareVariantAsInstance(graph, source)
      : prepareGeneric(graph, source);
    result.push(duplicate[0]?.id ?? null);
    nodes.push(...duplicate);
  }
  return { newIds: result, nodes };
}

/**
 * Insert a previously prepared snapshot set into the supplied graph.
 * Prepared nodes are already independent snapshots; addNode serializes them
 * into fresh Yjs structures.
 */
export function addPreparedDuplicateNodes(
  graph: SceneGraphLike,
  prepared: PreparedDuplicateNodes,
): void {
  for (const node of prepared.nodes) {
    graph.addNode(node, node.parentId);
  }
}

function prepareVariantAsInstance(
  graph: SceneGraphLike,
  variant: BaseNode,
): BaseNode[] {
  const setId = variant.parentId;
  if (!setId) return [];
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
  return [{ ...instance, parentId: targetParentId }];
}

function prepareGeneric(graph: SceneGraphLike, source: BaseNode): BaseNode[] {
  const clones = deepCloneSubtree(graph, source.id);
  if (clones.length === 0) return [];
  // deepCloneSubtree returns root at index 0 with parentId=null; reparent to source's parent.
  const root: BaseNode = { ...clones[0]!, parentId: source.parentId };
  return [root, ...clones.slice(1)];
}
