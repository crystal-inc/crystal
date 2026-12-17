import type {
  OperationResult,
  ReplaceCollectionItemsInput,
} from '@repo/workspace/operations';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import {
  executeOperationAction,
  type WorkspaceOperationContext,
} from '@/features/editor/core/workspace/workspaceOperationContext';

function assertNeverReplaceInput(input: never): never {
  throw new Error(`Unhandled collection input: ${String(input)}`);
}

function _replaceCollectionItems(
  input: ReplaceCollectionItemsInput,
  context?: WorkspaceOperationContext,
): OperationResult {
  try {
    const graph = context?.graph ?? requireGraph();
    if (!graph.getNode(input.nodeId)) {
      return {
        ok: false,
        error: {
          code: 'replace-collection-items-failed',
          message: `Node ${input.nodeId} not found`,
        },
      };
    }
    switch (input.collection) {
      case 'fills':
        graph.replaceCollectionItems(
          input.nodeId,
          input.collection,
          input.items,
        );
        break;
      case 'strokes':
        graph.replaceCollectionItems(
          input.nodeId,
          input.collection,
          input.items,
        );
        break;
      case 'effects':
        graph.replaceCollectionItems(
          input.nodeId,
          input.collection,
          input.items,
        );
        break;
      default:
        return assertNeverReplaceInput(input);
    }
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      error: {
        code: 'replace-collection-items-failed',
        message: error instanceof Error ? error.message : String(error),
      },
    };
  }
}

export async function replaceCollectionItems(
  input: ReplaceCollectionItemsInput,
  context?: WorkspaceOperationContext,
): Promise<OperationResult> {
  const doc = context?.doc ?? getCurrentDoc();
  if (!doc)
    return {
      ok: false,
      error: { code: 'no-doc', message: 'No active workspace document' },
    };
  return executeOperationAction(
    doc,
    `Replace ${input.collection}`,
    () => _replaceCollectionItems(input, context),
    context,
  );
}
