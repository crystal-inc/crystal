import type { WorkspaceSceneContext } from '../workspace/workspaceSceneContext';
import type {
  OperationResult,
  UpdateNodeInput,
} from '@repo/workspace/operations';
import { createSetPropertyIntent } from '@repo/engine/operations';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { commitEditIntents } from '@/features/editor/core/workspace/semanticEdits';

export async function updateNode(
  input: UpdateNodeInput,
  context?: WorkspaceSceneContext,
): Promise<OperationResult> {
  if (input.patch.name === undefined) return { ok: true };
  try {
    await commitEditIntents(
      'Rename node',
      [
        createSetPropertyIntent(
          { kind: 'node', nodeId: input.nodeId },
          { kind: 'node-field', field: 'name' },
          input.patch.name,
        ),
      ],
      context?.graph ?? requireGraph(),
      context?.doc,
      context?.captureSelection,
      false,
      context,
    );
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      error: {
        code: 'update-node-failed',
        message: error instanceof Error ? error.message : String(error),
      },
    };
  }
}
