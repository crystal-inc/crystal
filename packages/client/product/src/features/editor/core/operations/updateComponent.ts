import type { WorkspaceOperationContext } from '@/features/editor/core/workspace/workspaceOperationContext';
import type {
  UpdateComponentInput,
  OperationResult,
} from '@repo/workspace/operations';
import { componentPatchEditIntents } from '@repo/engine/operations';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { commitEditIntents } from '@/features/editor/core/workspace/semanticEdits';

/**
 * Canonical updateComponent: merges a partial onto a node's scalar component
 * (`transform` / `appearance` / `cornerRadius` / `cornerSmoothing` /
 * `layoutChild` / …). Collection components (fills / strokes / effects) are
 * NOT handled here: `SceneGraph.updateComponent` is a no-op for those; route
 * paint edits through the collection-item op instead. Returns failure when the
 * node id does not exist.
 */
export async function updateComponent(
  input: UpdateComponentInput,
  context?: WorkspaceOperationContext,
): Promise<OperationResult> {
  try {
    const projected = componentPatchEditIntents(
      { kind: 'node', nodeId: input.nodeId },
      input.key,
      input.patch,
    );
    if (!projected.ok) {
      return {
        ok: false,
        error: {
          code: 'update-failed',
          message: `Component patch requires a dedicated operation: ${projected.path.join('.')}`,
        },
      };
    }
    await commitEditIntents(
      'Update component',
      projected.intents,
      context?.graph ?? requireGraph(),
      context,
    );
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      error: {
        code: 'update-failed',
        message: error instanceof Error ? error.message : String(error),
      },
    };
  }
}
