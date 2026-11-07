import type { CanvasSession } from '../../workspace/canvasSession';
import { readCanvasSelectionOperation } from './canvasSelectionOperation';
import { eligibleSceneSelectionNodeIds } from '../../selection/sceneSelection';
import { reorderLayers, type LayerOrderDirection } from '../reorderLayers';

/** Shared entry point for the canvas context menu and keyboard shortcuts. */
export async function reorderLayersFromSelection(
  direction: LayerOrderDirection,
  canvas?: CanvasSession,
): Promise<void> {
  const source = readCanvasSelectionOperation(canvas);
  if (!source) return;
  const ids = eligibleSceneSelectionNodeIds(source.selection);
  if (!ids || ids.size === 0) return;
  await reorderLayers({ nodeIds: [...ids], direction }, source.context);
}
