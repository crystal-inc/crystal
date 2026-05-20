import type { InsertNodeAtPointInput, OperationResult } from '@repo/workspace/surface';
import type { NodeId } from '@repo/engine/nodes';
import { createNode } from '@repo/engine/nodes';
import { insertAtWorldPoint } from '@repo/engine/operations';
import { useSceneStore, requireGraph } from '@/features/editor/core/stores/scene';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';

/**
 * Internal logic for insertNodeAtPoint — pure work, no atomic boundary.
 * Use `insertNodeAtPoint` (without underscore) from external callers.
 */
async function _insertNodeAtPoint(input: InsertNodeAtPointInput): Promise<OperationResult<{ nodeId: NodeId }>> {
  try {
    const graph = requireGraph();
    // Realize the input spec into a fresh `BaseNode` (assigns an id, applies
    // type defaults). Carry the transient `_children` field if the caller
    // pre-built a parser-emitted subtree (SVG import).
    const realized = createNode(input.node.type, input.node.components);
    if (input.node.name) realized.name = input.node.name;
    const transient = (input.node as { _children?: unknown })._children;
    if (transient) (realized as { _children?: unknown })._children = transient;

    const nodeId = insertAtWorldPoint(graph, realized, input.worldX, input.worldY);
    // Pull the scene-store handle through to keep its derived caches in sync.
    // `graph.addNode` (called inside `insertAtWorldPoint`) is the same instance
    // backing the Zustand store, so no explicit store update is needed.
    useSceneStore.getState();
    return { ok: true, data: { nodeId: nodeId as NodeId } };
  } catch (e) {
    return { ok: false, error: { code: 'insert-at-point-failed', message: e instanceof Error ? e.message : String(e) } };
  }
}

/**
 * Coord-based insertion. Finds the frame under (worldX, worldY) and inserts
 * inside it (or at root if no frame found). Adjusts the node's position by
 * the parent frame's world offset so coordinates stay correct. Attaches any
 * transient `_children` subtree (e.g. from SVG parse) and runs the
 * post-place absorb step.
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
