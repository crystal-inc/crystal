import type { NodeId } from '@repo/engine/nodes';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { convertNodeType } from '@/features/editor/core/operations/convertNodeType';

/**
 * Interactive "Convert to section" behavior — reads from the selection store,
 * converts every selected node to a section, wraps the batch in a single
 * `labeledTransact('Convert to section', …)`. Caller (canvas context menu)
 * gates eligibility via `canConvertNodeType` upstream.
 */
export function convertSelectionToSection(): void {
  const { selectedIds } = useSelectionStore.getState();
  if (selectedIds.size === 0) return;
  const doc = getCurrentDoc();
  if (!doc) return;

  doc.labeledTransact('Convert to section', async () => {
    for (const id of selectedIds) {
      await convertNodeType({ nodeId: id as NodeId, targetType: 'section' });
    }
  });
}
