import type { InsertNodeInput, OperationResult } from '@repo/workspace/surface';
import type { NodeId } from '@repo/engine/nodes';
import { findFrameAtPoint } from '@repo/engine/scene';
import { getParentWorldOffset } from '@repo/engine/geometry';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import { insertNode } from '../insertNode';

/**
 * Coord-based insertion. Finds the frame under (worldX, worldY) and inserts
 * inside it (or at root if no frame found). Adjusts the node's position by
 * the parent frame's world offset so coordinates stay correct.
 * Used by drag-and-drop, click-to-create, paste-at-cursor flows.
 */
export async function insertNodeAtCursor(input: {
  worldX: number;
  worldY: number;
  node: InsertNodeInput['node'];
}): Promise<OperationResult<{ nodeId: NodeId }>> {
  const graph = useSceneStore.getState().graph;
  if (!graph) {
    return { ok: false, error: { code: 'no-scene', message: 'no scene graph available' } };
  }
  const frameId = findFrameAtPoint(graph, input.worldX, input.worldY);

  if (frameId) {
    const offset = getParentWorldOffset(graph, frameId);
    const tx = input.node.components?.transform;
    const adjustedTransform = tx
      ? { ...tx, x: (tx.x ?? 0) - offset.x, y: (tx.y ?? 0) - offset.y }
      : { x: input.worldX - offset.x, y: input.worldY - offset.y, width: 0, height: 0, rotation: 0 };
    const adjustedNode: InsertNodeInput['node'] = {
      ...input.node,
      components: {
        ...input.node.components,
        transform: adjustedTransform,
      } as InsertNodeInput['node']['components'],
    };
    return insertNode({ parentId: frameId, node: adjustedNode });
  }

  return insertNode({ parentId: null, node: input.node });
}
