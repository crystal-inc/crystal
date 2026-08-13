import type { NodeId } from '@repo/engine/nodes';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { renameSelection } from '@/features/editor/core/operations/renameSelection';
import { eligibleSceneSelectionNodeIds } from '@/features/editor/core/selection/sceneSelection';

/**
 * Interactive layer-row rename behavior — reads the current selection from
 * the store and delegates to the canonical renameSelection op. The canonical
 * op wraps itself in one labeled workspace action so the resulting mutation lands as a
 * single undo entry. No-op when nothing is selected.
 */
export async function renameFromSelection(pattern: string): Promise<void> {
  const selectedIds = eligibleSceneSelectionNodeIds(
    useSelectionStore.getState().selection,
  );
  if (!selectedIds || selectedIds.size === 0) return;
  await renameSelection({ nodeIds: [...selectedIds] as NodeId[], pattern });
}
