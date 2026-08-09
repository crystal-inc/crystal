import { hasComponent, type BaseNode } from '@repo/engine/nodes';
import type { SceneGraphLike } from '@repo/engine/scene';

export function nodeUsesComponentAccent(node: BaseNode): boolean {
  return hasComponent(node, 'component') || hasComponent(node, 'instance');
}

export function selectionUsesComponentAccent(
  graph: SceneGraphLike,
  selectedIds: ReadonlySet<string>,
): boolean {
  if (selectedIds.size === 0) return false;
  for (const id of selectedIds) {
    const node = graph.getNode(id);
    if (!node || !nodeUsesComponentAccent(node)) return false;
  }
  return true;
}
