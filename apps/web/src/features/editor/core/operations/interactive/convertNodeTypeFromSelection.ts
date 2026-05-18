import type { BaseNode, NodeId } from '@repo/engine/nodes';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { convertNodeType } from '@/features/editor/core/operations/convertNodeType';

/**
 * Interactive "Convert" behavior — reads from the selection store, converts
 * every selected node to `targetType`. Caller (canvas context menu) gates
 * eligibility per-node via the engine's `canConvertNodeType` upstream.
 *
 * Used by both "Convert to frame" and "Convert to section" menu items —
 * each passes its own target type.
 *
 * Note: not wrapped in `doc.labeledTransact` — see toggleAutoLayoutFromSelection
 * for the labeledTransact + async-fn limitation. Pre-existing pattern.
 */
export async function convertNodeTypeFromSelection(targetType: BaseNode['type']): Promise<void> {
  const { selectedIds } = useSelectionStore.getState();
  if (selectedIds.size === 0) return;

  await convertNodeType({ nodeIds: [...selectedIds] as NodeId[], targetType });
}
