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
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';
import { useSelectionStore } from '@/features/editor/core/stores/selection';

export interface DuplicateNodesData {
  rootIds: string[];
}

/**
 * Convert the engine's typed duplicate-forest failure into the operation's
 * `duplicate-failed` error, with enough detail to identify the offending
 * source id. Anything thrown (no active graph, a failed geometry projection)
 * is caught by `duplicateNodes` — after rollback when inside the action.
 */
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
      // Unreachable through this command — it prepares a fresh forest per call
      // and materializes it once. Stated rather than folded into the default so
      // the union stays exhaustively answered.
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
 * Canonical duplicateNodes — the strict duplicate forest end to end.
 *
 * Preparation runs BEFORE `runWorkspaceAction` opens the mutation: a
 * preparation failure (missing source, empty selection, an unreconstructable
 * variant placement) never opens an undo entry at all. Materialization runs
 * INSIDE the action so the whole forest lands as exactly one `Duplicate`
 * step, or — on a concurrently-stale source caught by the forest's own
 * preflight — nothing at all (no graph write means no undo entry, matching
 * every other all-or-nothing surface op in this file).
 *
 * Every root's placement is omitted (`new Map()`), so each copy lands under
 * its own source's parent — a destination `canAcceptChild` already accepted
 * for the source, and therefore legal for the copy by construction. See
 * `DuplicateRootPlacement.parentId`'s documented precondition: an EXPLICIT
 * placement would owe its own `canAcceptChildInGraph` check, but "no
 * placement" carries none to owe.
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
    const prepared = prepareDuplicateForest(requireGraph(), input.nodeIds);
    if (!prepared.ok) return duplicateFailure(prepared.error);
    return await runWorkspaceAction(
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
