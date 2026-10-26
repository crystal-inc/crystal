import { useSelectionStore } from '../../stores/selection';
import { eligibleSceneSelectionNodeIds } from '../../selection/sceneSelection';
import { reorderLayers, type LayerOrderDirection } from '../reorderLayers';

/** Shared entry point for the canvas context menu and keyboard shortcuts. */
export async function reorderLayersFromSelection(
  direction: LayerOrderDirection,
): Promise<void> {
  const ids = eligibleSceneSelectionNodeIds(
    useSelectionStore.getState().selection,
  );
  if (!ids || ids.size === 0) return;
  await reorderLayers({ nodeIds: [...ids], direction });
}
