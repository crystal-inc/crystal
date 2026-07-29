import type { ApplyParagraphAttrInput, OperationResult } from '@repo/workspace/operations';
import { applyParagraphAttrToYFragment } from '@repo/engine/nodes';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';
import { editLabelFor } from '@/features/editor/core/constants/editLabels';
import { captureEditedTextCreationDefaults } from '@/features/editor/core/text-creation-defaults/captureCurrentTextCreationDefaults';

/**
 * Internal logic for applyParagraphAttr — pure work, no atomic boundary.
 * Use `applyParagraphAttr` (without underscore) from external callers.
 */
function _applyParagraphAttr(input: ApplyParagraphAttrInput): OperationResult {
  try {
    const graph = requireGraph();
    if (input.nodeIds.length === 0) return { ok: true };
    const options = { range: input.range };
    for (const id of input.nodeIds) {
      const node = graph.getNode(id);
      if (!node?.components.text) continue;
      applyParagraphAttrToYFragment(node.components.text.doc, input.attrName, input.value, options);
    }
    return { ok: true };
  } catch (e) {
    return {
      ok: false,
      error: { code: 'apply-paragraph-attr-failed', message: e instanceof Error ? e.message : String(e) },
    };
  }
}

/**
 * Canonical applyParagraphAttr — writes a paragraph-level attribute
 * (textAlign, paragraphSpacing, paragraphIndent) into each target text node's
 * Y.XmlFragment. Label comes from `editLabelFor(attrName)`. Nodes without a
 * text component are skipped silently.
 *
 * Note: this writes the attr across every paragraph in the fragment. For
 * selection-scoped paragraph attr writes (when the user is actively editing
 * the text and the panel should apply only to selected paragraphs), use the
 * engine's PM command primitives (e.g. `setTextAlign`) against the live view
 * — see `setTextAlignFromActiveContext` for the dual-path wrapper.
 */
export async function applyParagraphAttr(input: ApplyParagraphAttrInput): Promise<OperationResult> {
  const doc = getCurrentDoc();
  if (!doc) return { ok: false, error: { code: 'no-doc', message: 'No active workspace document' } };
  return runWorkspaceAction(doc, editLabelFor(input.attrName), () => {
    const result = _applyParagraphAttr(input);
    if (result.ok) {
      captureEditedTextCreationDefaults(
        input.nodeIds,
        input.range === undefined ? 'canvas' : 'active-editor',
      );
    }
    return result;
  });
}
