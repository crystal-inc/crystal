import type { InsertNodeInput, OperationResult } from '@repo/workspace/operations';
import type { NodeId } from '@repo/engine/nodes';
import { createNode, parseNodeTransformGeometry } from '@repo/engine/nodes';
import { useSceneStore, requireGraph } from '@/features/editor/core/stores/scene';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';
import { maybeAbsorbAfterPlace } from '@repo/engine/operations';

/**
 * Internal logic for insertNode — pure work, no atomic boundary.
 * Use `insertNode` (without underscore) from external callers.
 */
export async function _insertNode(
  input: InsertNodeInput,
): Promise<OperationResult<{ nodeId: NodeId }>> {
  const geometry = parseNodeTransformGeometry(input, 'complete');
  if (!geometry.ok) return { ok: false, error: geometry.error };

  try {
    const scene = useSceneStore.getState();
    const { node: inputNode, componentOverrides, transform } = geometry.value;
    const node = createNode(inputNode.type, {
      ...componentOverrides,
      transform,
    });
    if (inputNode.name !== undefined) node.name = inputNode.name;
    if (inputNode.id) node.id = inputNode.id;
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
  return runWorkspaceAction(doc, 'Insert node', () => _insertNode(input));
}
