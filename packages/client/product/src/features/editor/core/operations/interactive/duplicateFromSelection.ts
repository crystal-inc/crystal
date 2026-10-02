import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { duplicateNodes } from '@/features/editor/core/operations/duplicateNodes';
import { eligibleSceneSelectionNodeIds } from '@/features/editor/core/selection/sceneSelection';

/** Cmd/Ctrl+D — duplicate the selection in place; the operation selects the copies. */
export async function duplicateFromSelection(): Promise<void> {
  const selectedIds = eligibleSceneSelectionNodeIds(
    useSelectionStore.getState().selection,
  );
  if (!selectedIds || selectedIds.size === 0) return;
  await duplicateNodes({ nodeIds: [...selectedIds] });
}
