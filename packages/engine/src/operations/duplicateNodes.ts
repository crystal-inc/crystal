import type { SceneGraphLike } from '../scene/SceneGraphLike';
import type { BaseNode } from '../nodes/types';
import { createInstanceNode } from '../nodes/factory';
import {
  deepCloneSubtree,
  isComponentSetVariant,
} from '../scene/componentHelpers';
import {
  concatAffine,
  IDENTITY_AFFINE,
  invertAffine,
  nodeWorldAffine,
  transformComponentFromAffine,
  type Affine2D,
} from '../geometry';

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

  // The variant is local to the Component Set, while its instance is a sibling
  // of that set. Bring the complete world affine into the sibling parent's
  // space, then reconstruct every stored model field from that one matrix.
  const variantWorld = nodeWorldAffine(graph, variant.id);
  const parentWorld = targetParentId
    ? nodeWorldAffine(graph, targetParentId)
    : IDENTITY_AFFINE;
  let inTargetParent: Affine2D;
  try {
    inTargetParent = concatAffine(invertAffine(parentWorld), variantWorld);
  } catch {
    // A singular parent affine has no inverse, so there is no finite placement the
    // sibling instance can use. Reject it before affine reconstruction.
    return [];
  }
  const transform = transformComponentFromAffine(
    variant.components.transform,
    inTargetParent,
  );
  if (!transform) return [];

  const instance = createInstanceNode({
    transform,
    componentSetId: setId,
    variantId: variant.id,
  });
  return [{ ...instance, parentId: targetParentId }];
}

function prepareGeneric(graph: SceneGraphLike, source: BaseNode): BaseNode[] {
  const clones = deepCloneSubtree(graph, source.id, 'independent');
  if (clones.length === 0) return [];
  // deepCloneSubtree returns root at index 0 with parentId=null; reparent to source's parent.
  const root: BaseNode = { ...clones[0]!, parentId: source.parentId };
  return [root, ...clones.slice(1)];
}
