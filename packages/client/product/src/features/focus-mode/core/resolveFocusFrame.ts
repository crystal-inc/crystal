import {
  getGeometryConfig,
  getParentingConfig,
  type BaseNode,
} from '@repo/engine/nodes';
import type { SceneGraphLike, SceneTarget } from '@repo/engine/scene';

/**
 * A frame that can hold children: a container that snaps as a frame. Read off
 * the type config rather than `node.type`, so a slice (holds nothing) and a
 * section (an organizational container, not a frame) both fall out.
 */
function isFocusableFrame(node: BaseNode): boolean {
  return (
    getParentingConfig(node).acceptsChildren &&
    getGeometryConfig(node).snapFrameCorners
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
