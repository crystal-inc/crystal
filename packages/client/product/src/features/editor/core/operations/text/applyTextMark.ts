import type { WorkspaceSceneContext } from '../../workspace/workspaceSceneContext';
import type {
  ApplyTextMarkInput,
  OperationResult,
} from '@repo/workspace/operations';
import { applyMarkToYFragment } from '@repo/engine/nodes';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';
import { editLabelFor } from '@/features/editor/core/constants/editLabels';
import { captureEditedTextCreationProperties } from '@/features/editor/core/text-creation-properties/captureCurrentTextCreationProperties';

/**
 * Internal logic for applyTextMark — pure work, no atomic boundary.
 * Use `applyTextMark` (without underscore) from external callers.
 * Exported for sibling ops to compose without re-entering an atomic.
 */
export function _applyTextMark(
  input: ApplyTextMarkInput,
  context?: WorkspaceSceneContext,
): OperationResult {
  try {
    const graph = context?.graph ?? requireGraph();
    if (input.nodeIds.length === 0) return { ok: true };
    const options = { tokenRef: input.tokenRef, range: input.range };
    for (const id of input.nodeIds) {
      const node = graph.getNode(id);
      if (!node?.components.text) continue;
      applyMarkToYFragment(
        node.components.text.doc,
        input.markName,
        input.value,
        options,
      );
    }
    return { ok: true };
  } catch (e) {
    return {
      ok: false,
      error: {
        code: 'apply-text-mark-failed',
        message: e instanceof Error ? e.message : String(e),
      },
    };
  }
}

/**
 * Canonical applyTextMark — writes an inline mark (fontSize, fontFamily,
 * lineHeight, color, …) into each target text node's Y.XmlFragment. The label
 * comes from `editLabelFor(markName)` so per-property undo descriptions match
 * the rest of the property panel. Nodes without a text component are skipped
 * silently — callers needn't pre-filter.
 */
export async function applyTextMark(
  input: ApplyTextMarkInput,
  context?: WorkspaceSceneContext,
): Promise<OperationResult> {
  const doc = context?.doc ?? getCurrentDoc();
  if (!doc)
    return {
      ok: false,
      error: { code: 'no-doc', message: 'No active workspace document' },
    };
  const result = await runWorkspaceAction(
    doc,
    editLabelFor(input.markName),
    () => _applyTextMark(input, context),
    context?.captureSelection,
  );
  if (result.ok) {
    captureEditedTextCreationProperties(
      input.nodeIds,
      input.range === undefined ? 'canvas' : 'active-editor',
      context,
    );
  }
  return result;
}
