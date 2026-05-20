import type { InsertNodeAtPointInput, OperationResult } from '@repo/workspace/surface';
import type { NodeId, BaseNode } from '@repo/engine/nodes';
import type { SceneGraph } from '@repo/engine/scene';
import { findFrameAtPoint } from '@repo/engine/scene';
import { getParentWorldOffset } from '@repo/engine/geometry';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { _insertNode } from './insertNode';

/**
 * Recursively attach transient `_children` emitted by the SVG parser.
 * Each child is added directly to the graph (preserving its id), then
 * its own `_children` are walked the same way. The `_children` field is
 * deleted after processing so it doesn't leak into the persisted graph.
 */
function attachTransientChildren(
  graph: SceneGraph,
  parentNode: Partial<BaseNode> & { type: BaseNode['type'] },
  parentId: string,
): void {
  const transient = (parentNode as { _children?: BaseNode[] })._children;
  if (!transient || transient.length === 0) return;
  for (const child of transient) {
    graph.addNode(child, parentId);
    attachTransientChildren(graph, child, child.id);
  }
  delete (parentNode as { _children?: unknown })._children;
}

/**
 * Internal logic for insertNodeAtPoint — pure work, no atomic boundary.
 * Use `insertNodeAtPoint` (without underscore) from external callers.
 */
async function _insertNodeAtPoint(input: InsertNodeAtPointInput): Promise<OperationResult<{ nodeId: NodeId }>> {
  try {
    const graph = requireGraph();
    const frameId = findFrameAtPoint(graph, input.worldX, input.worldY);

    if (frameId) {
      const offset = getParentWorldOffset(graph, frameId);
      const tx = input.node.components?.transform;
      const adjustedTransform = tx
        ? { ...tx, x: (tx.x ?? 0) - offset.x, y: (tx.y ?? 0) - offset.y }
        : { x: input.worldX - offset.x, y: input.worldY - offset.y, width: 0, height: 0, rotation: 0 };
      const adjustedNode: InsertNodeAtPointInput['node'] = {
        ...input.node,
        components: {
          ...input.node.components,
          transform: adjustedTransform,
        } as InsertNodeAtPointInput['node']['components'],
      };
      const result = await _insertNode({ parentId: frameId, node: adjustedNode });
      if (result.ok) {
        attachTransientChildren(graph, input.node, result.data!.nodeId);
      }
      return result;
    }

    const result = await _insertNode({ parentId: null, node: input.node });
    if (result.ok) {
      attachTransientChildren(graph, input.node, result.data!.nodeId);
    }
    return result;
  } catch (e) {
    return { ok: false, error: { code: 'insert-at-point-failed', message: e instanceof Error ? e.message : String(e) } };
  }
}

/**
 * Coord-based insertion. Finds the frame under (worldX, worldY) and inserts
 * inside it (or at root if no frame found). Adjusts the node's position by
 * the parent frame's world offset so coordinates stay correct.
 *
 * Surface op — callable from UI flows (drag-and-drop, click-to-create,
 * paste-at-cursor) and from the AI bridge (e.g. AI-driven inserts at a
 * specific world point).
 */
export async function insertNodeAtPoint(input: InsertNodeAtPointInput): Promise<OperationResult<{ nodeId: NodeId }>> {
  const doc = getCurrentDoc();
  if (!doc) {
    return { ok: false, error: { code: 'no-doc', message: 'No active workspace document' } };
  }
  return doc.atomic('Insert node', () => _insertNodeAtPoint(input));
}
