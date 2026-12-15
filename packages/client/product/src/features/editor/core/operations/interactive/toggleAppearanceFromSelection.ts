import { nodeSceneTarget } from '@repo/engine/scene';
import type { CanvasSession } from '../../workspace/canvasSession';
import { readCanvasSelectionOperation } from './canvasSelectionOperation';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { eligibleSceneSelectionNodeIds } from '@/features/editor/core/selection/sceneSelection';
import {
  toggleLayerAppearance,
  type AppearanceToggle,
} from '@/features/editor/core/operations/toggleLayerAppearance';

/**
 * Show/hide (Shift+Cmd/Ctrl+H) or lock/unlock (Shift+Cmd/Ctrl+L) the
 * selection: the same toggle the Layers row's eye and padlock commit
 * (`toggleLayerAppearance`), applied to every selected layer.
 */
export async function toggleAppearanceFromSelection(
  field: AppearanceToggle,
  canvas?: CanvasSession,
): Promise<void> {
  const source = readCanvasSelectionOperation(canvas);
  const graph = source?.graph;
  if (!source || !graph) return;
  const selectedIds = eligibleSceneSelectionNodeIds(source.selection);
  if (!selectedIds || selectedIds.size === 0) return;
  const doc = source.context?.doc ?? getCurrentDoc();
  if (!doc) return;
  const layers = [...selectedIds].flatMap((id) => {
    const node = graph.getNode(id);
    return node ? [{ target: nodeSceneTarget(id), node }] : [];
  });
  await toggleLayerAppearance(field, layers, {
    graph,
    doc,
    subject: 'selection',
    captureSelection: source.context?.captureSelection,
    context: source.context,
  });
}
