import type { BaseNode } from '@repo/engine/nodes';
import type { SceneGraphLike } from '@repo/engine/scene';

/** Nested interactive frames are containers; page-level frames keep their surface. */
export function applyFramePlacementDefaults(
  node: BaseNode,
  parentId: string | null,
  graph: SceneGraphLike,
): void {
  if (node.type !== 'frame' || parentId === null) return;
  if (
    graph.getNode(parentId)?.type === 'frame' ||
    graph.getAncestors(parentId).some((ancestor) => ancestor.type === 'frame')
  )
    node.components.fills = { fills: [] };
}
