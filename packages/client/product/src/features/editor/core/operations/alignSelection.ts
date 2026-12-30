import type { WorkspaceSceneContext } from '../workspace/workspaceSceneContext';
import type {
  AlignSelectionInput,
  OperationResult,
} from '@repo/workspace/operations';
import {
  alignNodes,
  type AlignAxis,
  type AlignAnchor,
} from '@repo/engine/operations';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { executeOperationAction } from '@/features/editor/core/workspace/workspaceOperationContext';

const ANCHOR_LABELS: Record<AlignAxis, Record<AlignAnchor, string>> = {
  horizontal: {
    start: 'Align left',
    center: 'Align center H',
    end: 'Align right',
  },
  vertical: {
    start: 'Align top',
    center: 'Align center V',
    end: 'Align bottom',
  },
};

/**
 * Internal logic for alignSelection: pure work, no atomic boundary.
 * Use `alignSelection` (without underscore) from external callers.
 */
export async function _alignSelection(
  input: AlignSelectionInput,
  context?: WorkspaceSceneContext,
): Promise<OperationResult> {
  try {
    const graph = context?.graph ?? requireGraph();
    const deltas = alignNodes(
      graph,
      [...input.nodeIds],
      input.axis,
      input.anchor,
      input.target,
    );
    if (deltas.size === 0) return { ok: true };
    graph.batchUpdate(() => {
      for (const [id, partial] of deltas)
        graph.updateComponent(id, 'transform', partial);
    });
    return { ok: true };
  } catch (e) {
    return {
      ok: false,
      error: {
        code: 'align-failed',
        message: e instanceof Error ? e.message : String(e),
      },
    };
  }
}

/**
 * Canonical alignSelection: explicit typed input, OperationResult envelope.
 * Delegates to the engine `alignNodes` primitive; this orchestrator's only
 * job is typed-input → engine call → batched-write → OperationResult.
 */
export async function alignSelection(
  input: AlignSelectionInput,
  context?: WorkspaceSceneContext,
): Promise<OperationResult> {
  const doc = context?.doc ?? getCurrentDoc();
  if (!doc)
    return {
      ok: false,
      error: { code: 'no-doc', message: 'No active workspace document' },
    };
  return executeOperationAction(
    doc,
    ANCHOR_LABELS[input.axis][input.anchor],
    () => _alignSelection(input, context),
    context,
  );
}
