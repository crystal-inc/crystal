import { getParentingConfig, type BaseNode } from '@repo/engine/nodes';
import type { SceneGraphLike, SceneTarget } from '@repo/engine/scene';

/**
 * A boxed container whose content scales with it — read off the parenting
 * config rather than `node.type`: a frame qualifies; a group (boxless), a
 * section (does not scale its content) and a slice (holds nothing) do not.
 */
function isFocusableFrame(node: BaseNode): boolean {
  const parenting = getParentingConfig(node);
  return (
    parenting.acceptsChildren &&
    !parenting.boxless &&
    parenting.scalesDescendants
  );
}

/**
 * The single top-level frame that is, or contains, the whole selection —
 * `null` for an empty selection, one spanning two roots, a missing node, or a
 * root that is not a frame (a slice, a section).
 */
export function resolveFocusFrame(
  selectedIds: readonly string[],
  graph: SceneGraphLike,
): string | null {
  let root: BaseNode | null = null;
  for (const id of selectedIds) {
    let node = graph.getNode(id);
    if (!node) return null;
    for (
      let parent = graph.getParent(node.id);
      parent;
      parent = graph.getParent(node.id)
    )
      node = parent;
    if (root === null) root = node;
    else if (root.id !== node.id) return null;
  }
  return root !== null && isFocusableFrame(root) ? root.id : null;
}

/** Node ids a selection anchors Focus with: a node target's id, an instance layer's instanceId. */
export function focusAnchorIds(targets: Iterable<SceneTarget>): string[] {
  const ids: string[] = [];
  for (const target of targets)
    ids.push(target.kind === 'node' ? target.nodeId : target.instanceId);
  return ids;
}
