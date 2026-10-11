import type { CanvasSession } from '../../workspace/canvasSession';
import { useSelectionStore } from '../../stores/selection';
import { sceneSelectionNodeIds } from '../../selection/sceneSelection';
import { runHtmlExport } from '../runHtmlExport';

export async function exportSelectionAsHtml(
  canvas?: CanvasSession,
): Promise<void> {
  const selection = (
    canvas?.binding.state.selection ?? useSelectionStore
  ).getState().selection;
  const nodeIds = [...sceneSelectionNodeIds(selection)];
  if (nodeIds.length) await runHtmlExport({ nodeIds }, canvas);
}
