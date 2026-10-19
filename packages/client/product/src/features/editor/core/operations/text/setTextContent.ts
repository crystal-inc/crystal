import type {
  SetTextContentInput,
  OperationResult,
} from '@repo/workspace/operations';
import { setPlainTextOnYFragment } from '@repo/engine/nodes';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import {
  executeOperationAction,
  type WorkspaceOperationContext,
} from '@/features/editor/core/workspace/workspaceOperationContext';

/**
 * Internal logic for setTextContent — pure work, no atomic boundary.
 * Use `setTextContent` (without underscore) from external callers.
 * Exported for sibling ops to compose without re-entering an atomic.
 */
export function _setTextContent(input: SetTextContentInput): OperationResult {
  try {
    const graph = requireGraph();
    const node = graph.getNode(input.nodeId);
    if (!node?.components.text) {
      return {
        ok: false,
        error: {
          code: 'set-text-failed',
          message: `Node ${input.nodeId} is not a text node`,
        },
      };
    }
    setPlainTextOnYFragment(node.components.text.doc, input.text);
    return { ok: true };
  } catch (e) {
    return {
      ok: false,
      error: {
        code: 'set-text-failed',
        message: e instanceof Error ? e.message : String(e),
      },
    };
  }
}

/**
 * Canonical setTextContent — replaces a text node's content with a single
 * paragraph of plain text via the engine's `setPlainTextOnYFragment` helper
 * (the same headless-PM-state → write-back path the mark/paragraph ops use).
 * Marks, lists, and paragraph attrs are dropped — formatting edits go through
 * their own ops. Fails when the node is missing or has no `text` component.
 */
export async function setTextContent(
  input: SetTextContentInput,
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
    'Set text',
    () => _setTextContent(input),
    context,
  );
}
