import type { NodeId } from '@repo/engine/nodes';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { moveSelection } from '@/features/editor/core/operations/moveSelection';

/**
 * Interactive layer-drag reparent behavior — reads the current selection
 * from the store and delegates to the canonical moveSelection op. The
 * canonical op wraps itself in one labeled workspace action so the whole reparent collapses
 * to one undo step. No-op when nothing is selected.
 */
export async function moveFromSelection(
  anchorId: NodeId,
  targetParentId: NodeId | null,
  dropIndex: number,
): Promise<void> {
  const { selectedIds } = useSelectionStore.getState();
  if (selectedIds.size === 0) return;
  await moveSelection({
    nodeIds: [...selectedIds] as NodeId[],
    anchorId,
    targetParentId,
    dropIndex,
  });
}
