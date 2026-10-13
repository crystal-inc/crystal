import type { BrowserHtmlDocument } from '@/platform/BrowserHost';
import type { CanvasSession } from '../../workspace/canvasSession';
import { useSelectionStore } from '../../stores/selection';
import { sceneSelectionNodeIds } from '../../selection/sceneSelection';
import { openNodesInBrowser } from '../openNodesInBrowser';

export async function openSelectionInBrowser(
  openPreview: (document: BrowserHtmlDocument) => boolean,
  canvas?: CanvasSession,
): Promise<void> {
  const selection = (
    canvas?.binding.state.selection ?? useSelectionStore
  ).getState().selection;
  const nodeIds = [...sceneSelectionNodeIds(selection)];
  if (nodeIds.length)
    await openNodesInBrowser({ nodeIds, openPreview }, canvas);
}
