import type {
  ApplyListKindInput,
  OperationResult,
} from '@repo/workspace/operations';
import { applyListKindToYFragment } from '@repo/engine/nodes';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import {
  executeOperationAction,
  type WorkspaceOperationContext,
} from '@/features/editor/core/workspace/workspaceOperationContext';
import { editLabelFor } from '@/features/editor/core/constants/editLabels';

export function _applyListKind(input: ApplyListKindInput): OperationResult {
  try {
    const graph = requireGraph();
    if (input.nodeIds.length === 0) return { ok: true };
    for (const id of input.nodeIds) {
      const node = graph.getNode(id);
      if (!node?.components.text) continue;
      applyListKindToYFragment(node.components.text.doc, input.kind, {
        range: input.range,
      });
    }
    return { ok: true };
  } catch (e) {
    return {
      ok: false,
      error: {
        code: 'apply-list-kind-failed',
        message: e instanceof Error ? e.message : String(e),
      },
    };
  }
}

export async function applyListKind(
  input: ApplyListKindInput,
  context?: WorkspaceOperationContext,
): Promise<OperationResult> {
  const doc = getCurrentDoc();
  if (!doc)
    return {
      ok: false,
      error: { code: 'no-doc', message: 'No active workspace document' },
    };
  return executeOperationAction(
    doc,
    editLabelFor('listStyle'),
    () => _applyListKind(input),
    context,
  );
}
