import { useSceneStore } from '@/store/scene';
import { useFrameLockStore } from '@/features/editor/locks';
import { overlapsFrame } from '@/utils/bounds';
import type { Bounds } from '@repo/engine/geometry';

/**
 * Returns the deepest frame in the scene that the dragged bounds overlap.
 * Only frames are valid drop targets — regular shapes never become parents.
 *
 * @param lockedNodeId - When provided, frames locked against this node (escape lock) are skipped.
 */
export function findDropTargetFrame(
  draggedBounds: Bounds,
  excludeIds: Set<string>,
  lockedNodeId?: string,
): string | null {
  const { nodes, rootIds } = useSceneStore.getState();
  if (draggedBounds.width * draggedBounds.height <= 0) return null;

  const lockStore = lockedNodeId ? useFrameLockStore.getState() : null;

  const search = (id: string, parentWorldX: number, parentWorldY: number): string | null => {
    const node = nodes.get(id);
    if (!node || !node.visible || excludeIds.has(id)) return null;
    if (lockedNodeId && lockStore?.isEscapeLocked(lockedNodeId, id)) return null;

    const worldX = parentWorldX + node.x;
    const worldY = parentWorldY + node.y;

    for (const childId of [...node.childrenIds].reverse()) {
      const result = search(childId, worldX, worldY);
      if (result) return result;
    }

    if (node.type !== 'frame') return null;
    return overlapsFrame(draggedBounds, { x: worldX, y: worldY, width: node.width, height: node.height })
      ? id
      : null;
  };

  for (const rootId of [...rootIds].reverse()) {
    const result = search(rootId, 0, 0);
    if (result) return result;
  }
  return null;
}
