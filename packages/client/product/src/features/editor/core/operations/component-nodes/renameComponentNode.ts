import type { WorkspaceSceneContext } from '../../workspace/workspaceSceneContext';
import type { OperationResult } from '@repo/workspace/operations';
import type { NodeId } from '@repo/engine/nodes';
import { updateNode } from '@/features/editor/core/operations/updateNode';

/**
 * Rename is presentation-only. Variant identity and coordinates are explicit
 * persisted data and therefore never re-key when a user renames a layer.
 */
export async function renameComponentNode(
  input: { nodeId: NodeId; name: string },
  context?: WorkspaceSceneContext,
): Promise<OperationResult> {
  return updateNode(
    { nodeId: input.nodeId, patch: { name: input.name } },
    context,
  );
}
