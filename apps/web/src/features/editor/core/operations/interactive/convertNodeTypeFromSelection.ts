import type { BaseNode, NodeId } from '@repo/engine/nodes';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { convertNodeType } from '@/features/editor/core/operations/convertNodeType';

/**
 * Interactive "Convert" behavior — reads from the selection store, converts
 * every selected node to `targetType`, wraps the batch in a single
 * `labeledTransact('Convert to <type>', …)`. Caller (canvas context menu)
 * gates eligibility per-node via the engine's `canConvertNodeType` upstream.
 *
 * Used by both "Convert to frame" and "Convert to section" menu items —
 * each passes its own target type.
 */
export function convertNodeTypeFromSelection(targetType: BaseNode['type']): void {
  const { selectedIds } = useSelectionStore.getState();
  if (selectedIds.size === 0) return;
  const doc = getCurrentDoc();
  if (!doc) return;

  doc.labeledTransact(`Convert to ${targetType}`, async () => {
    await convertNodeType({ nodeIds: [...selectedIds] as NodeId[], targetType });
  });
}
