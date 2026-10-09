import type {
  DuplicateNodesInput,
  OperationResult,
} from '@repo/workspace/operations';
import {
  prepareDuplicateForest,
  type DuplicateForestFailure,
} from '@repo/engine/operations';
import { nodeSceneTargets } from '@repo/engine/scene';
import { materializeSceneGeometry } from '@repo/renderer';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import {
  executeOperationAction,
  type WorkspaceOperationContext,
} from '@/features/editor/core/workspace/workspaceOperationContext';
import { useSelectionStore } from '@/features/editor/core/stores/selection';

export interface DuplicateNodesData {
  rootIds: string[];
}

/** Map the engine's typed duplicate-forest failure to a `duplicate-failed` error. */
function duplicateFailure(
  error: DuplicateForestFailure,
): OperationResult<DuplicateNodesData> {
  return {
    ok: false,
    error: {
      code: 'duplicate-failed',
      message: duplicateFailureMessage(error),
    },
  };
}

function duplicateFailureMessage(error: DuplicateForestFailure): string {
  switch (error.kind) {
    case 'missing-source':
      return `Duplicate failed: source node "${error.sourceId}" does not exist.`;
    case 'invalid-root-set':
      return error.sourceIds.length === 0
        ? 'Duplicate failed: no nodes were selected.'
        : `Duplicate failed: "${error.sourceIds.join(', ')}" is not part of this duplicate.`;
    case 'singular-placement':
      return `Duplicate failed: "${error.sourceId}" has no finite placement to duplicate into.`;
    case 'stale-source':
      return `Duplicate failed: source "${error.sourceId}" changed before the duplicate could be applied.`;
    case 'already-materialized':
      // Unreachable here: each call prepares a fresh forest and materializes it once.
      return 'Duplicate failed: this duplicate was already applied.';
    default: {
      const exhaustive: never = error;
      throw new Error(
        `Unhandled duplicate forest failure: ${(exhaustive as DuplicateForestFailure).kind}`,
      );
    }
  }
}

/**
 * Canonical duplicateNodes: prepare outside the action, materialize inside it as
 * one `Duplicate` undo step. Every failure, thrown or typed, resolves to
 * `{ ok: false }`; no placement is passed, so copies land under their source's parent.
 */
export async function duplicateNodes(
  input: DuplicateNodesInput,
  context?: WorkspaceOperationContext,
): Promise<OperationResult<DuplicateNodesData>> {
  const doc = getCurrentDoc();
  if (!doc) {
    return {
      ok: false,
      error: { code: 'no-doc', message: 'No active workspace document' },
    };
  }

  try {
    const prepared = prepareDuplicateForest(requireGraph(), input.nodeIds);
    if (!prepared.ok) return duplicateFailure(prepared.error);
    return await executeOperationAction(
      doc,
      'Duplicate',
      (): OperationResult<DuplicateNodesData> => {
        const graph = requireGraph();
        const materialized = prepared.prepared.materialize(graph, new Map());
        if (!materialized.ok) return duplicateFailure(materialized.error);
        // A duplicate inserted into current Flex changes the owning island.
        // Persist its one validated fixpoint in the same atomic action.
        materializeSceneGeometry(graph, materialized.rootIds);
        useSelectionStore
          .getState()
          .setSelection(nodeSceneTargets(materialized.rootIds));
        return { ok: true, data: { rootIds: [...materialized.rootIds] } };
      },
      context,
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
