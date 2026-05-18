import type { NodeId } from '@repo/engine/nodes';
import type { SceneGraphLike } from '@repo/engine/scene';

/**
 * Filter `ids` down to the "top-level" subset — those whose `parentId` is
 * either null (document root) or NOT also in the input set.
 *
 * Used by multi-target ops (applyAutoLayout, toggleAutoLayout, createComponent)
 * to drop descendants of selected ancestors so the op acts only on the
 * outermost nodes of the selection.
 *
 * Empty input → empty output.
 */
export function filterToTopLevel(
  graph: SceneGraphLike,
  ids: Iterable<NodeId>,
): NodeId[] {
  const set = new Set(ids);
  return [...set].filter((id) => {
    const node = graph.getNode(id);
    if (!node || !node.parentId) return true;
    return !set.has(node.parentId as NodeId);
  });
}
