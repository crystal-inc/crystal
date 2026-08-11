import type { OperationResult } from '@repo/workspace/operations';
import type { NodeId } from '@repo/engine/nodes';
import { useSceneStore, requireGraph } from '@/features/editor/core/stores/scene';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';

/**
 * Rename is presentation-only. Variant identity and coordinates are explicit
 * persisted data and therefore never re-key when a user renames a layer.
 */
async function _renameComponentNode(input: { nodeId: NodeId; name: string }): Promise<OperationResult> {
  try {
    const scene = useSceneStore.getState();
    const graph = requireGraph();
    const node = graph.getNode(input.nodeId);
    if (!node) {
      return { ok: false, error: { code: 'not-found', message: 'node not found' } };
    }

    scene.updateNode(input.nodeId, { name: input.name });

    return { ok: true };
  } catch (e) {
    return {
      ok: false,
      error: { code: 'rename-failed', message: e instanceof Error ? e.message : String(e) },
    };
  }
}

export async function renameComponentNode(input: { nodeId: NodeId; name: string }): Promise<OperationResult> {
  const doc = getCurrentDoc();
  if (!doc) {
    return { ok: false, error: { code: 'no-doc', message: 'No active workspace document' } };
  }
  return runWorkspaceAction(doc, 'Rename', () => _renameComponentNode(input));
}
