import type {
  DuplicateNodesInput,
  OperationResult,
} from '@repo/workspace/operations';
import { duplicateNodes as engineDuplicateNodes } from '@repo/engine/operations';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { nodeSceneTargets } from '@repo/engine/scene';
import { materializeSceneGeometry } from '@repo/renderer';

export interface DuplicateNodesData {
  rootIds: string[];
}

async function _duplicateNodes(
  input: DuplicateNodesInput,
): Promise<OperationResult<DuplicateNodesData>> {
  const graph = requireGraph();
  // Engine returns slots index-aligned with input (null for missing
  // sources); strip nulls for the success surface.
  const rootIds = engineDuplicateNodes(graph, input.nodeIds).filter(
    (id): id is string => id !== null,
  );
  if (rootIds.length > 0) {
    // A duplicate inserted into current Flex changes the owning island. Persist
    // its one validated fixpoint in the same atomic action as clone creation.
    materializeSceneGeometry(graph, rootIds);
    useSelectionStore.getState().setSelection(nodeSceneTargets(rootIds));
  }
  return { ok: true, data: { rootIds } };
}

/**
 * Canonical duplicateNodes — wraps engine.duplicateNodes in a single atomic
 * undo entry and updates the selection to the newly created clones.
 */
export async function duplicateNodes(
  input: DuplicateNodesInput,
): Promise<OperationResult<DuplicateNodesData>> {
  const doc = getCurrentDoc();
  if (!doc) {
    return {
      ok: false,
      error: { code: 'no-doc', message: 'No active workspace document' },
    };
  }
  try {
    return await runWorkspaceAction(doc, 'Duplicate', () =>
      _duplicateNodes(input),
    );
  } catch (e) {
    return {
      ok: false,
      error: {
        code: 'duplicate-failed',
        message: e instanceof Error ? e.message : String(e),
      },
    };
  }
}
