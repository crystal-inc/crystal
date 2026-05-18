import type { SceneGraphLike } from '../scene/SceneGraphLike';
import type { NodeType } from '../nodes/types';
import { canAcceptChildInGraph } from '../nodes/typeConfig/accessors';

/**
 * Returns true when `node` can legally be retyped to `newType` without
 * violating its current parent's `canAcceptChild` rules — e.g. a frame
 * nested inside another frame cannot become a section, because section's
 * `allowedParentTypes: ['section']` restricts the parent.
 *
 * Reading at a glance: same node, same parent, hypothetical new type.
 */
export function canConvertNodeType(
  graph: SceneGraphLike,
  id: string,
  newType: NodeType,
): boolean {
  const node = graph.getNode(id);
  if (!node) return false;
  if (node.type === newType) return false;
  if (node.parentId == null) return true; // root: no parent constraints
  const parent = graph.getNode(node.parentId);
  if (!parent) return false;
  const hypothetical = { ...node, type: newType };
  return canAcceptChildInGraph(graph, parent, hypothetical);
}

/**
 * Change a node's `type` in-place. All components (fills, strokes, transform,
 * children, …) are preserved — only the `type` field flips. Used by the
 * "Convert to section" / "Convert to frame" canvas actions, where the user
 * wants to swap container semantics (e.g. section's `scalesDescendants: false`
 * vs frame's `true`) without touching the node's visual settings.
 *
 * Returns true on success, false when the conversion would violate parent
 * constraints (see `canConvertNodeType`).
 */
export function convertNodeType(
  graph: SceneGraphLike,
  id: string,
  newType: NodeType,
): boolean {
  if (!canConvertNodeType(graph, id, newType)) return false;
  graph.updateNode(id, { type: newType });
  return true;
}
