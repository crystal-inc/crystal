import type { InsertNodeInput, OperationResult } from '@repo/workspace/surface';
import type { NodeId } from '@repo/engine/nodes';
import { createNode } from '@repo/engine/nodes';
import { useSceneStore, requireGraph } from '@/features/editor/core/stores/scene';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { maybeAbsorbAfterPlace } from '@repo/engine/operations';

/**
 * Internal logic for insertNode — pure work, no atomic boundary.
 * Use `insertNode` (without underscore) from external callers.
 */
export async function _insertNode(
  input: InsertNodeInput,
): Promise<OperationResult<{ nodeId: NodeId }>> {
  try {
    const scene = useSceneStore.getState();
    const tx = input.node.components?.transform;
    const node = createNode(input.node.type, {
      x: tx?.x,
      y: tx?.y,
      width: tx?.width,
      height: tx?.height,
    });
    if (input.node.name) node.name = input.node.name;
    if (input.node.components) {
      for (const [key, val] of Object.entries(input.node.components)) {
        if (key === 'transform' || key === 'appearance') continue;
        (node.components as unknown as Record<string, unknown>)[key] = val;
      }
    }
    scene.addNode(node, input.parentId ?? undefined, input.index);
    maybeAbsorbAfterPlace(requireGraph(), node.id);
    return { ok: true, data: { nodeId: node.id as NodeId } };
  } catch (e) {
    return {
      ok: false,
      error: { code: 'insert-failed', message: e instanceof Error ? e.message : String(e) },
    };
  }
}

/**
 * Canonical insertNode — explicit typed input, OperationResult envelope.
 * Reads no app state (no coord-based parent finding). For drag/click flows
 * that need coord-based parent finding, use
 * `core/operations/insertNodeAtPoint`.
 */
export async function insertNode(
  input: InsertNodeInput,
): Promise<OperationResult<{ nodeId: NodeId }>> {
  const doc = getCurrentDoc();
  if (!doc) {
    return { ok: false, error: { code: 'no-doc', message: 'No active workspace document' } };
  }
  return doc.atomic('Insert node', () => _insertNode(input));
}
