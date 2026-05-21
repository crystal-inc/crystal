import type { OperationResult } from '@repo/workspace/surface';
import type { NodeId } from '@repo/engine/nodes';
import { applyParagraphAttrToYFragment } from '@repo/engine/nodes/text/markOps';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { editLabelFor } from '@/features/editor/core/constants/editLabels';

export interface ApplyParagraphAttrInput {
  readonly nodeIds: readonly NodeId[];
  readonly attrName: string;
  readonly value: unknown;
  readonly range?: { from: number; to: number };
}

/**
 * Internal logic for applyParagraphAttr — pure work, no atomic boundary.
 * Use `applyParagraphAttr` (without underscore) from external callers.
 */
async function _applyParagraphAttr(input: ApplyParagraphAttrInput): Promise<OperationResult> {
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
  return doc.atomic(editLabelFor(input.attrName), () => _applyParagraphAttr(input));
}
