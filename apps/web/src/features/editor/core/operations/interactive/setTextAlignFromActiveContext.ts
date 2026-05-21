import type { NodeId } from '@repo/engine/nodes';
import { setTextAlign as setTextAlignCommand } from '@repo/engine/nodes/text/commands';
import { getActiveTextEditingContext } from '@/features/text-editor/activeContext';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { applyParagraphAttr } from '@/features/editor/core/operations/text/applyParagraphAttr';
import { EDIT_LABEL } from '@/features/editor/core/constants';

type HAlign = 'left' | 'center' | 'right';

/**
 * Selection-aware textAlign behavior shared by the property-panel alignment
 * button and (in principle) the keymap. When the user is actively editing the
 * text node, routes through the engine's `setTextAlign` PM command against
 * the live view + Y fragment so the panel applies only to selected paragraphs
 * (same range semantics as the Cmd+L/E/R/Shift+J shortcut). When not editing,
 * falls back to the canonical `applyParagraphAttr` op that fans out to every
 * paragraph in the fragment.
 *
 * Both paths land in `doc.atomic(EDIT_LABEL.textAlign, …)` so the resulting
 * mutation is one labeled undo entry.
 */
export async function setTextAlignFromActiveContext(
  nodeId: NodeId,
  value: HAlign,
): Promise<void> {
  const ctx = getActiveTextEditingContext();
  if (ctx) {
    const doc = getCurrentDoc();
    if (doc) {
      await doc.atomic(EDIT_LABEL.textAlign, () => {
        setTextAlignCommand(() => ctx.fragment, value)(ctx.view.state, ctx.view.dispatch);
      });
      return;
    }
  }
  await applyParagraphAttr({ nodeIds: [nodeId], attrName: 'textAlign', value });
}
